import type {
  ChronicleChapter,
  ChronicleVignetteKey,
  CouncilRulingFocus,
  GuildQuestKind,
  MacroDirective,
  MacroDirectorState,
  MacroDirectorStatus,
  Vec2,
  WorldEvent,
  WorldState,
} from '../types/world';

export interface WorldMacroSummary {
  day: number;
  season: string;
  year: number;
  humanPopulation: number;
  foodStock: number;
  woodStock: number;
  housesCount: number;
  completedStall: boolean;
  forgeLevel: 0 | 1 | 2;
  guildLevel: 0 | 1 | 2;
  openQuestsCount: number;
  activePartiesCount: number;
  hasUniqueSunblade: boolean;
  hasBlacksmith: boolean;
  materialsSummary: Record<string, number>;
  activeGoblinCamps: number;
  activeGoblinRaid: boolean;
  activeBossThreat: boolean;
  naturalWeather: string | null;
  clansCount: number;
  councilRulingFocus?: CouncilRulingFocus;
  topProfessions: Record<string, number>;
}

const VALID_FOCUS_GOALS: ReadonlyArray<MacroDirective['focusGoal']> = [
  'expand',
  'fortify',
  'expedition',
  'trade',
  'prepare_winter',
];

const VALID_ECONOMY_FOCUS: ReadonlyArray<NonNullable<MacroDirective['economyFocus']>> = [
  'balanced',
  'forge',
  'harvest',
  'expansion',
];

const VALID_CRAFT_PRIORITY: ReadonlyArray<NonNullable<MacroDirective['craftPriority']>> = [
  'weapons',
  'armor',
  'tools',
  'legendary',
];

const VALID_QUEST_FOCUS: ReadonlyArray<GuildQuestKind> = [
  'mining',
  'escort',
  'hunt',
  'clear_camp',
  'clear_dungeon',
  'rescue_captive',
];

export const MACRO_FOCUS_GOAL_LABELS_PT: Record<MacroDirective['focusGoal'], string> = {
  expand: 'Expandir moradias',
  fortify: 'Fortificar a vila',
  expedition: 'Expedição',
  trade: 'Comércio',
  prepare_winter: 'Preparar para o inverno',
};

export const MACRO_ECONOMY_FOCUS_LABELS_PT: Record<
  NonNullable<MacroDirective['economyFocus']>,
  string
> = {
  balanced: 'Equilibrada',
  forge: 'Forja',
  harvest: 'Colheita',
  expansion: 'Expansão',
};

export const MACRO_CRAFT_PRIORITY_LABELS_PT: Record<
  NonNullable<MacroDirective['craftPriority']>,
  string
> = {
  weapons: 'Armas',
  armor: 'Armaduras',
  tools: 'Ferramentas',
  legendary: 'Lendários',
};

export const MACRO_QUEST_FOCUS_LABELS_PT: Record<GuildQuestKind, string> = {
  mining: 'Mineração',
  escort: 'Escolta',
  hunt: 'Caça',
  clear_camp: 'Limpar acampamento',
  clear_dungeon: 'Explorar masmorra',
  rescue_captive: 'Resgatar prisioneiro',
};

export const MACRO_ERROR_REASON_LABELS_PT: Record<string, string> = {
  missing_key: 'Chave de IA não configurada no servidor',
  timeout: 'Tempo limite excedido',
  rate_limit: 'Limite de requisições atingido',
  circuit_open: 'Modelo em pausa temporária',
  api_error: 'Erro ao consultar o proxy IA',
  invalid_payload: 'Resposta inválida do proxy IA',
  network_error: 'Falha de rede',
  client_cooldown: 'Aguardando nova tentativa',
  fetch_unavailable: 'Requisição indisponível neste ambiente',
};

export function formatMacroDirectiveLabel(directive: MacroDirective): string {
  const goalLabel = MACRO_FOCUS_GOAL_LABELS_PT[directive.focusGoal] ?? directive.focusGoal;
  const parts = [goalLabel];
  if (directive.economyFocus) {
    const econLabel = MACRO_ECONOMY_FOCUS_LABELS_PT[directive.economyFocus] ?? directive.economyFocus;
    parts.push(`Foco: ${econLabel}`);
  }
  const header = parts.join(' · ');
  return directive.missionTitle ? `${header} — ${directive.missionTitle}` : header;
}

export function formatMacroErrorReason(reason: string): string {
  return MACRO_ERROR_REASON_LABELS_PT[reason] ?? reason;
}

let serverDirectiveBackoffUntil = 0;
let serverChronicleBackoffUntil = 0;
let lastChronicleFailureTransient = false;
let directiveInvalidPayloadStreak = 0;
const CLIENT_SERVER_BACKOFF_MS = 45_000;
const CLIENT_SERVER_MAX_BACKOFF_MS = 600_000;
const CLIENT_SERVER_TIMEOUT_MS = 15_000;

export function getChronicleBackoffUntilMs(): number {
  return serverChronicleBackoffUntil;
}

export function getDirectiveBackoffUntilMs(): number {
  return serverDirectiveBackoffUntil;
}

export function wasLastChronicleFailureTransient(): boolean {
  return lastChronicleFailureTransient;
}

export function resetMacroDirectorState(): void {
  serverDirectiveBackoffUntil = 0;
  serverChronicleBackoffUntil = 0;
  lastChronicleFailureTransient = false;
  directiveInvalidPayloadStreak = 0;
}

export function resetMacroDirectorBackoffForTests(): void {
  resetMacroDirectorState();
}

export function clearMacroDirectiveBackoffForManualRetry(): void {
  serverDirectiveBackoffUntil = 0;
  directiveInvalidPayloadStreak = 0;
}

function scheduleInvalidDirectiveBackoff(): void {
  const factor = Math.pow(2, Math.min(directiveInvalidPayloadStreak, 4));
  const retryMs = Math.min(CLIENT_SERVER_MAX_BACKOFF_MS, CLIENT_SERVER_BACKOFF_MS * factor);
  directiveInvalidPayloadStreak += 1;
  serverDirectiveBackoffUntil = Date.now() + retryMs;
}

/**
 * Extrai um resumo leve e serializável do estado da simulação
 * para consumo assíncrono pelo Diretor Macro via proxy server-side (/api/ai/directive).
 * Não bloqueia o loop de simulação nem a renderização do Canvas.
 */
export function extractWorldMacroSummary(world: WorldState): WorldMacroSummary {
  const villages = world.villages ?? [];
  const primaryVillage = villages[0];
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const professionsCount: Record<string, number> = {};

  for (const h of humans) {
    professionsCount[h.profession] = (professionsCount[h.profession] ?? 0) + 1;
  }

  let totalFood = 0;
  let totalWood = 0;
  const totalMaterials: Record<string, number> = {};
  for (const v of villages) {
    totalFood += v.food ?? 0;
    totalWood += v.wood ?? 0;
    if (v.materials) {
      for (const [k, qty] of Object.entries(v.materials)) {
        if (typeof qty === 'number' && qty > 0) {
          totalMaterials[k] = (totalMaterials[k] ?? 0) + qty;
        }
      }
    }
  }

  const completedHouses = world.structures.filter(
    (s) => s.kind === 'house' && s.complete
  ).length;
  const completedStall = world.structures.some(
    (s) => s.kind === 'market_stall' && s.complete
  );
  let forgeLevel: 0 | 1 | 2 = 0;
  let guildLevel: 0 | 1 | 2 = 0;
  for (const s of world.structures) {
    if (!s.complete) continue;
    if (s.kind === 'blacksmith_forge') {
      const lv: 1 | 2 = s.level >= 2 ? 2 : 1;
      if (lv > forgeLevel) forgeLevel = lv;
    } else if (s.kind === 'adventurer_guild') {
      const lv: 1 | 2 = s.level >= 2 ? 2 : 1;
      if (lv > guildLevel) guildLevel = lv;
    }
  }
  const activeCamps = (world.goblinCamps ?? []).filter((c) => c.state === 'active').length;

  return {
    day: world.time.totalDays,
    season: world.time.season,
    year: world.time.year,
    humanPopulation: humans.length,
    foodStock: totalFood,
    woodStock: totalWood,
    housesCount: completedHouses,
    completedStall,
    forgeLevel,
    guildLevel,
    openQuestsCount: (world.guildQuests ?? []).filter(
      (q) => q.status === 'open' || q.status === 'active'
    ).length,
    activePartiesCount: (world.adventurerParties ?? []).length,
    hasUniqueSunblade: (world.uniqueItemsSpawned ?? []).includes('unique_sunblade'),
    hasBlacksmith: (professionsCount.Ferreiro ?? 0) > 0,
    materialsSummary: totalMaterials,
    activeGoblinCamps: activeCamps,
    activeGoblinRaid: Boolean(world.activeGoblinRaid),
    activeBossThreat: Boolean(
      world.activeBossThreat && world.activeBossThreat.state !== 'defeated'
    ),
    naturalWeather: world.naturalWeather?.kind ?? null,
    clansCount: (world.clans ?? []).filter((c) => !c.extinct).length,
    ...(primaryVillage?.council?.rulingFocus
      ? { councilRulingFocus: primaryVillage.council.rulingFocus }
      : {}),
    topProfessions: professionsCount,
  };
}

/**
 * Cria uma diretriz macro sanitizada com prazo de validade em dias do mundo.
 */
export function createMacroDirective(
  focusGoal: MacroDirective['focusGoal'],
  options?: {
    economyFocus?: MacroDirective['economyFocus'];
    craftPriority?: MacroDirective['craftPriority'];
    questFocus?: MacroDirective['questFocus'];
    missionTitle?: string;
    expeditionTarget?: Vec2;
    targetChunk?: Vec2;
    riskAppetiteDelta?: number;
    narrativeHook?: string;
    expiresInDays?: number;
    currentDay?: number;
  }
): MacroDirective {
  const currentDay = options?.currentDay ?? 1;
  const expiresIn = Math.max(1, Math.min(8, Math.round(options?.expiresInDays ?? 4)));

  return {
    focusGoal,
    economyFocus: options?.economyFocus,
    craftPriority: options?.craftPriority,
    questFocus: options?.questFocus,
    missionTitle: options?.missionTitle?.slice(0, 48),
    expeditionTarget: options?.expeditionTarget,
    targetChunk: options?.targetChunk,
    riskAppetiteDelta: Math.max(-10, Math.min(10, Math.round(options?.riskAppetiteDelta ?? 0))),
    narrativeHook: options?.narrativeHook?.slice(0, 120),
    expiresDay: currentDay + expiresIn,
  };
}

/**
 * Sanitiza saída bruta de IA/fallback e aplica vetos determinísticos locais de sobrevivência:
 * - Fome crítica ou Outono sem estoque -> força prepare_winter / harvest
 * - Déficit de moradia -> força expand
 * - Expedição agressiva sem força mínima -> veta para fortify / forge
 */
export function sanitizeAndEnforceDirectiveGuardrails(
  world: WorldState,
  raw: Record<string, unknown>
): MacroDirective {
  const village = world.villages[0];
  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human');
  const currentDay = world.time.totalDays;

  let focusGoal: MacroDirective['focusGoal'] = VALID_FOCUS_GOALS.includes(
    raw.focusGoal as MacroDirective['focusGoal']
  )
    ? (raw.focusGoal as MacroDirective['focusGoal'])
    : 'expand';

  let economyFocus: MacroDirective['economyFocus'] = VALID_ECONOMY_FOCUS.includes(
    raw.economyFocus as NonNullable<MacroDirective['economyFocus']>
  )
    ? (raw.economyFocus as NonNullable<MacroDirective['economyFocus']>)
    : undefined;

  let craftPriority: MacroDirective['craftPriority'] = VALID_CRAFT_PRIORITY.includes(
    raw.craftPriority as NonNullable<MacroDirective['craftPriority']>
  )
    ? (raw.craftPriority as NonNullable<MacroDirective['craftPriority']>)
    : undefined;

  const questFocus: MacroDirective['questFocus'] = VALID_QUEST_FOCUS.includes(
    raw.questFocus as GuildQuestKind
  )
    ? (raw.questFocus as GuildQuestKind)
    : undefined;

  let riskAppetiteDelta =
    typeof raw.riskAppetiteDelta === 'number' && Number.isFinite(raw.riskAppetiteDelta)
      ? Math.max(-10, Math.min(10, Math.round(raw.riskAppetiteDelta)))
      : 0;

  let missionTitle =
    typeof raw.missionTitle === 'string' && raw.missionTitle.trim()
      ? raw.missionTitle.trim().slice(0, 48)
      : undefined;

  let narrativeHook =
    typeof raw.narrativeHook === 'string' && raw.narrativeHook.trim()
      ? raw.narrativeHook.trim().slice(0, 120)
      : undefined;

  const expiresInDays =
    typeof raw.expiresInDays === 'number' && Number.isFinite(raw.expiresInDays)
      ? Math.max(2, Math.min(6, Math.round(raw.expiresInDays)))
      : 4;

  // Guardrail 1: Fome crítica ou Outono avançado sem reserva avaliado por vila
  const villages = world.villages ?? [];
  const defaultVillageId = villages[0]?.id;
  let anyCriticalHunger = aliveHumans.some((a) => a.needs.hunger >= 75);
  let anyLateAutumnLowFood = false;
  let anyWinterFoodShortage = false;
  let anyHousingDeficit = false;

  for (const v of villages) {
    const vHumans = aliveHumans.filter((a) => (a.villageId || defaultVillageId) === v.id);
    if (vHumans.length === 0) continue;
    const food = v.food ?? 0;
    if (food < Math.max(8, Math.ceil(vHumans.length * 1.4))) {
      anyCriticalHunger = true;
    }
    if (
      world.time.season === 'Outono' &&
      world.time.dayOfSeason >= 4 &&
      food < vHumans.length * 2.5
    ) {
      anyLateAutumnLowFood = true;
    }
    if (world.time.season === 'Inverno' && food < vHumans.length * 2.2) {
      anyWinterFoodShortage = true;
    }
    const vHouseCapacity = world.structures
      .filter(
        (s) =>
          s.kind === 'house' &&
          (s.complete || s.upgrading) &&
          (s.villageId || defaultVillageId) === v.id
      )
      .reduce((acc, s) => acc + s.capacity, 0);
    if (vHumans.length > vHouseCapacity) {
      anyHousingDeficit = true;
    }
  }
  if (villages.length === 0 && aliveHumans.length > 0) {
    anyCriticalHunger = true;
  }

  if (anyCriticalHunger || anyLateAutumnLowFood || anyWinterFoodShortage) {
    focusGoal = 'prepare_winter';
    economyFocus = 'harvest';
    riskAppetiteDelta = Math.min(riskAppetiteDelta, -3);
    narrativeHook =
      'Guardrail de sobrevivência: priorizar colheita, caça e lenha antes de novas aventuras.';
  } else {
    // Guardrail 2: Déficit habitacional em qualquer vila -> força expansão residencial
    if (anyHousingDeficit && focusGoal !== 'fortify') {
      focusGoal = 'expand';
      economyFocus = 'expansion';
      narrativeHook =
        'Guardrail habitacional: ampliar casas para acolher toda a população do vale.';
    } else if (focusGoal === 'expedition') {
      // Guardrail 3: Expedição exige ao menos 2 combatentes adultos saudáveis e minimamente equipados
      const readyFighters = aliveHumans.filter(
        (a) =>
          a.lifeStage !== 'child' &&
          !a.unconscious &&
          a.needs.health >= 60 &&
          (a.equipment?.weaponTier === 'stone' ||
            a.equipment?.weaponTier === 'iron' ||
            a.guildMember)
      ).length;

      if (readyFighters < 2) {
        focusGoal = 'fortify';
        economyFocus = 'forge';
        craftPriority = 'weapons';
        riskAppetiteDelta = Math.min(riskAppetiteDelta, -1);
        missionTitle = 'Armar defensores da aldeia';
        narrativeHook =
          'Guardrail militar: equipar e fortalecer defensores antes de marchar em expedições.';
      }
    }
  }

  return createMacroDirective(focusGoal, {
    economyFocus,
    craftPriority,
    questFocus,
    missionTitle,
    riskAppetiteDelta,
    narrativeHook,
    expiresInDays,
    currentDay,
  });
}

/**
 * Camada 3 (100% determinística e offline): gera diretriz estratégica a partir do estado do vale.
 */
export function buildDeterministicMacroDirective(world: WorldState): MacroDirective {
  const summary = extractWorldMacroSummary(world);

  let raw: Record<string, unknown>;
  if (summary.activeBossThreat || summary.activeGoblinRaid) {
    raw = {
      focusGoal: 'fortify',
      economyFocus: 'forge',
      craftPriority: summary.forgeLevel >= 2 ? 'armor' : 'weapons',
      questFocus: summary.activeBossThreat ? 'hunt' : 'clear_camp',
      missionTitle: summary.activeBossThreat
        ? 'Conter a fenda necromântica'
        : 'Repelir saqueadores goblins',
      riskAppetiteDelta: 2,
      narrativeHook: 'A vila cerra fileiras e reforça aço para enfrentar a ameaça iminente.',
      expiresInDays: 3,
    };
  } else if (
    summary.season === 'Outono' ||
    summary.season === 'Inverno' ||
    summary.foodStock < summary.humanPopulation * 2
  ) {
    raw = {
      focusGoal: 'prepare_winter',
      economyFocus: 'harvest',
      craftPriority: 'tools',
      riskAppetiteDelta: -3,
      narrativeHook: 'Celeiros fartos e lareiras acesas garantem a travessia do frio.',
      expiresInDays: 4,
    };
  } else if (summary.councilRulingFocus === 'defense') {
    raw = {
      focusGoal: 'fortify',
      economyFocus: 'forge',
      craftPriority: summary.forgeLevel >= 2 ? 'armor' : 'weapons',
      questFocus: summary.activeGoblinCamps > 0 ? 'clear_camp' : 'hunt',
      missionTitle: 'Fortificar fronteiras da vila',
      riskAppetiteDelta: 1,
      narrativeHook: 'O Conselho prioriza defesa, forja de aço e patrulhas ao redor do vale.',
      expiresInDays: 4,
    };
  } else if (summary.councilRulingFocus === 'trade') {
    raw = {
      focusGoal: 'trade',
      economyFocus: 'balanced',
      craftPriority: 'armor',
      questFocus: 'mining',
      missionTitle: 'Expandir reservas e comércio',
      riskAppetiteDelta: 1,
      narrativeHook: 'O Conselho incentiva mercadores, artesãos e reservas de moedas na praça.',
      expiresInDays: 4,
    };
  } else if (summary.councilRulingFocus === 'expansion') {
    raw = {
      focusGoal: 'expand',
      economyFocus: 'expansion',
      craftPriority: 'tools',
      riskAppetiteDelta: 0,
      narrativeHook: 'O Conselho orienta novas moradias, oficinas e crescimento territorial.',
      expiresInDays: 4,
    };
  } else if (summary.guildLevel >= 1 && summary.openQuestsCount === 0) {
    raw = {
      focusGoal: 'expedition',
      economyFocus: 'forge',
      craftPriority: summary.forgeLevel >= 2 ? 'legendary' : 'weapons',
      questFocus: summary.activeGoblinCamps > 0 ? 'clear_camp' : 'clear_dungeon',
      missionTitle: 'Patrulha nas fronteiras do vale',
      riskAppetiteDelta: 3,
      narrativeHook: 'Grupos da Guilda partem para explorar ruínas e coletar minérios raros.',
      expiresInDays: 4,
    };
  } else if (summary.completedStall && summary.humanPopulation >= 7) {
    raw = {
      focusGoal: 'trade',
      economyFocus: 'balanced',
      craftPriority: 'armor',
      questFocus: 'mining',
      missionTitle: 'Caravana de suprimentos',
      riskAppetiteDelta: 1,
      narrativeHook: 'Mercadores e artesãos fazem circular moedas e equipamentos na praça.',
      expiresInDays: 4,
    };
  } else {
    raw = {
      focusGoal: 'expand',
      economyFocus: 'expansion',
      craftPriority: 'tools',
      riskAppetiteDelta: 0,
      narrativeHook: 'Novos lares e oficinas fortalecem a base da jovem comunidade.',
      expiresInDays: 4,
    };
  }

  return sanitizeAndEnforceDirectiveGuardrails(world, raw);
}

/**
 * Avalia se o Diretor Macro deve acordar para gerar nova diretriz (somente em marcos/cooldown).
 */
export function shouldWakeMacroDirector(
  world: WorldState,
  nowMs = Date.now()
): {
  wake: boolean;
  reason: string;
} {
  const dir = world.macroDirector;
  if (dir && !dir.enabled) {
    return { wake: false, reason: 'disabled' };
  }

  const lastEval = dir?.lastEvaluatedDay ?? -999;
  const active = dir?.activeDirective ?? null;

  // Retry inteligente: se a última execução caiu em fallback/cooldown transitório,
  // reavalia assim que o cooldown vencer (sem ficar preso por 4 dias no localStorage).
  if (
    dir &&
    dir.lastStatus &&
    dir.lastStatus !== 'online' &&
    dir.lastStatus !== 'disabled' &&
    dir.lastErrorReason !== 'missing_key'
  ) {
    const cooldownUntil = Math.max(serverDirectiveBackoffUntil, dir.cooldownUntilMs ?? 0);
    if (nowMs >= cooldownUntil) {
      return { wake: true, reason: 'retry_after_fallback' };
    }
    return { wake: false, reason: 'cooldown' };
  }

  if (!active || active.expiresDay <= world.time.totalDays) {
    return { wake: true, reason: 'directive_expired_or_missing' };
  }
  if (world.activeBossThreat && world.activeBossThreat.state !== 'defeated' && world.time.totalDays - lastEval >= 2) {
    return { wake: true, reason: 'boss_threat' };
  }
  if (world.time.dayOfSeason === 1 && world.time.totalDays > lastEval) {
    return { wake: true, reason: 'season_transition' };
  }
  const hasGuild = world.structures.some(
    (s) => s.kind === 'adventurer_guild' && s.complete
  );
  const openQuests = (world.guildQuests ?? []).filter(
    (q) => q.status === 'open' || q.status === 'active'
  ).length;
  if (hasGuild && openQuests === 0 && world.time.totalDays - lastEval >= 2) {
    return { wake: true, reason: 'empty_quest_board' };
  }
  if (world.time.totalDays - lastEval >= 4) {
    return { wake: true, reason: 'periodic_macro_review' };
  }

  return { wake: false, reason: 'cooldown' };
}

/**
 * Executa a avaliação assíncrona fora do loop de 60 FPS:
 * Proxy server-side (/api/ai/directive: Gemini Cascade -> OpenAI compatível) com fallback local determinístico.
 */
export async function requestMacroDirectiveAsync(
  world: WorldState,
  options?: { signal?: AbortSignal }
): Promise<{
  directive: MacroDirective;
  provider: string;
  model: string;
  status: MacroDirectorStatus;
  reason?: string;
  cooldownUntilMs?: number;
}> {
  const now = Date.now();
  const summary = extractWorldMacroSummary(world);

  if (options?.signal?.aborted) {
    return {
      directive: buildDeterministicMacroDirective(world),
      provider: 'local-fallback',
      model: 'deterministic-v1',
      status: 'fallback',
      reason: 'aborted',
    };
  }

  if (typeof fetch !== 'function') {
    return {
      directive: buildDeterministicMacroDirective(world),
      provider: 'local-fallback',
      model: 'deterministic-v1',
      status: 'fallback',
      reason: 'fetch_unavailable',
    };
  }

  if (now < serverDirectiveBackoffUntil) {
    return {
      directive: buildDeterministicMacroDirective(world),
      provider: 'local-fallback',
      model: 'deterministic-v1',
      status: 'cooldown',
      reason: 'client_cooldown',
      cooldownUntilMs: serverDirectiveBackoffUntil,
    };
  }

  let failureReason = 'api_error';
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), CLIENT_SERVER_TIMEOUT_MS);
  try {
    const response = await fetch('/api/ai/directive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        summary,
        storytellerId: world.storytellerId ?? 'classic',
      }),
      signal: controller.signal,
    });

    if (options?.signal?.aborted) {
      return {
        directive: buildDeterministicMacroDirective(world),
        provider: 'local-fallback',
        model: 'deterministic-v1',
        status: 'fallback',
        reason: 'aborted',
      };
    }

    if (response.ok) {
      const payload = (await response.json()) as {
        ok?: boolean;
        provider?: string;
        model?: string;
        directive?: Record<string, unknown>;
      };
      if (options?.signal?.aborted) {
        return {
          directive: buildDeterministicMacroDirective(world),
          provider: 'local-fallback',
          model: 'deterministic-v1',
          status: 'fallback',
          reason: 'aborted',
        };
      }
      if (payload.ok && payload.directive && typeof payload.directive === 'object') {
        serverDirectiveBackoffUntil = 0;
        directiveInvalidPayloadStreak = 0;
        return {
          directive: sanitizeAndEnforceDirectiveGuardrails(world, payload.directive),
          provider: payload.provider ?? 'gemini',
          model: payload.model ?? 'gemini-4-hydrogen',
          status: 'online',
        };
      }
      failureReason = 'invalid_payload';
      scheduleInvalidDirectiveBackoff();
    } else {
      let retryMs = CLIENT_SERVER_BACKOFF_MS;
      try {
        const errPayload = (await response.json()) as {
          reason?: unknown;
          retryAfterSec?: unknown;
        };
        if (typeof errPayload?.reason === 'string' && errPayload.reason) {
          failureReason = errPayload.reason;
        } else {
          failureReason = `http_${response.status}`;
        }
        if (typeof errPayload?.retryAfterSec === 'number' && Number.isFinite(errPayload.retryAfterSec)) {
          retryMs = Math.max(15_000, Math.min(120_000, Math.round(errPayload.retryAfterSec * 1000)));
        }
      } catch {
        failureReason = `http_${response.status}`;
      }
      serverDirectiveBackoffUntil = Date.now() + retryMs;
    }
  } catch (err) {
    if (options?.signal?.aborted) {
      return {
        directive: buildDeterministicMacroDirective(world),
        provider: 'local-fallback',
        model: 'deterministic-v1',
        status: 'fallback',
        reason: 'aborted',
      };
    }
    failureReason =
      err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'network_error';
    serverDirectiveBackoffUntil = Date.now() + CLIENT_SERVER_BACKOFF_MS;
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }

  const mappedStatus: MacroDirectorStatus =
    failureReason === 'missing_key'
      ? 'disabled'
      : failureReason === 'circuit_open' || failureReason === 'rate_limit'
        ? 'cooldown'
        : 'fallback';

  return {
    directive: buildDeterministicMacroDirective(world),
    provider: 'local-fallback',
    model: 'deterministic-v1',
    status: mappedStatus,
    reason: failureReason,
    cooldownUntilMs: serverDirectiveBackoffUntil,
  };
}

export const MAX_CHRONICLE_CHAPTER_HIGHLIGHTS = 20;

function inferVignetteForYearEvents(yearEvents: WorldEvent[]): ChronicleVignetteKey {
  const hasType = (t: WorldEvent['type']) => yearEvents.some((e) => e.type === t);
  const textIncludes = (kw: string) =>
    yearEvents.some((e) => e.message.toLowerCase().includes(kw));

  if (textIncludes('lâmina solar') || textIncludes('protagonista')) return 'hero';
  if (hasType('monster') && textIncludes('lich')) return 'boss';
  if (hasType('raid') || textIncludes('declaração de guerra')) return 'raid';
  if (hasType('discovery')) return 'discovery';
  if (hasType('clan')) return 'clan';
  if (hasType('guild') || hasType('dungeon')) return 'guild';
  if (textIncludes('forja')) return 'forge';
  if (hasType('settlement')) return 'settlement';
  return 'season';
}

/**
 * Consolida um capítulo anual determinístico do Livro das Crônicas a partir dos marcos históricos do ano.
 * Limite estrito de caracteres (~760) para proteger a cota do localStorage e até 20 destaques por ano.
 */
export function buildDeterministicChronicleChapter(
  world: WorldState,
  yearCompleted: number
): ChronicleChapter {
  const yearEvents = world.events.filter((e) => e.year === yearCompleted);
  const milestoneEvents = yearEvents.filter((e) => e.isMilestone);
  const chosenPool = milestoneEvents.length > 0 ? milestoneEvents : yearEvents;

  const uniqueHighlights: string[] = [];
  const seenMsg = new Set<string>();
  for (const ev of chosenPool) {
    const clean = ev.message.trim();
    if (!clean || seenMsg.has(clean)) continue;
    seenMsg.add(clean);
    uniqueHighlights.push(clean.slice(0, 140));
    if (uniqueHighlights.length >= MAX_CHRONICLE_CHAPTER_HIGHLIGHTS) break;
  }

  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const houses = world.structures.filter((s) => s.kind === 'house' && s.complete).length;
  const clans = (world.clans ?? []).filter((c) => !c.extinct).length;
  const birthsOrNewcomers = yearEvents.filter(
    (e) =>
      e.type === 'birth' ||
      e.message.toLowerCase().includes('nasceu') ||
      e.message.toLowerCase().includes('juntaram') ||
      e.message.toLowerCase().includes('viajante')
  ).length;
  const deaths = yearEvents.filter((e) => e.type === 'death').length;

  const vignetteKind = inferVignetteForYearEvents(chosenPool);
  const titleByVignette: Record<ChronicleVignetteKey, string> = {
    hero: `Ano ${yearCompleted}: Ecos de Lenda`,
    boss: `Ano ${yearCompleted}: Sob a Sombra do Lich`,
    raid: `Ano ${yearCompleted}: Murmúrios de Guerra`,
    discovery: `Ano ${yearCompleted}: Despertar do Saber`,
    clan: `Ano ${yearCompleted}: Estandartes e Linhagens`,
    guild: `Ano ${yearCompleted}: A Era das Bandeiras`,
    forge: `Ano ${yearCompleted}: Fogo e Bigorna`,
    settlement: `Ano ${yearCompleted}: Raízes no Vale`,
    season: `Ano ${yearCompleted}: Estações de Sobrevivência`,
  };

  const lead =
    uniqueHighlights.length > 0
      ? uniqueHighlights.slice(0, 3).join(' ')
      : `O ${world.valleyName} atravessou as quatro estações mantendo a chama da aldeia acesa.`;

  const epilogue = ` Ao encerrar o ciclo, ${humans.length} habitantes erguiam ${houses} ${houses === 1 ? 'moradia' : 'moradias'}${clans > 0 ? ` sob ${clans} clã${clans > 1 ? 's' : ''}` : ''}.`;
  const summary = `${lead}${epilogue}`.slice(0, 760);

  return {
    id: `chron_y${yearCompleted}`,
    year: yearCompleted,
    eraLabel: world.eraLabel,
    title: titleByVignette[vignetteKind].slice(0, 58),
    summary,
    highlights: uniqueHighlights,
    vignetteKind,
    aiRefined: false,
    statsSnapshot: {
      population: humans.length,
      birthsOrNewcomers,
      deaths,
      houses,
      clans,
    },
  };
}

/**
 * Refinamento narrativo assíncrono opcional do Cronista IA (nunca bloqueia a simulação; limite estrito <= 850 chars).
 */
export async function requestChronicleRefinementAsync(
  world: WorldState,
  chapter: ChronicleChapter,
  options?: { signal?: AbortSignal }
): Promise<ChronicleChapter | null> {
  if (!world.macroDirector?.aiChronicleEnabled || options?.signal?.aborted) {
    lastChronicleFailureTransient = false;
    return null;
  }
  if (typeof fetch !== 'function') {
    lastChronicleFailureTransient = false;
    return null;
  }
  if (Date.now() < serverChronicleBackoffUntil) {
    lastChronicleFailureTransient = true;
    return null;
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), CLIENT_SERVER_TIMEOUT_MS);
  try {
    const response = await fetch('/api/ai/chronicle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        year: chapter.year,
        eraLabel: chapter.eraLabel,
        valleyName: world.valleyName,
        storytellerId: world.storytellerId ?? 'classic',
        highlights: chapter.highlights,
        stats: chapter.statsSnapshot,
      }),
      signal: controller.signal,
    });

    if (options?.signal?.aborted) {
      lastChronicleFailureTransient = false;
      return null;
    }

    if (!response.ok) {
      let retryMs = CLIENT_SERVER_BACKOFF_MS;
      let reason = `http_${response.status}`;
      try {
        const errPayload = (await response.json()) as {
          reason?: unknown;
          retryAfterSec?: unknown;
        };
        if (typeof errPayload?.reason === 'string' && errPayload.reason) {
          reason = errPayload.reason;
        }
        if (typeof errPayload?.retryAfterSec === 'number' && Number.isFinite(errPayload.retryAfterSec)) {
          retryMs = Math.max(15_000, Math.min(120_000, Math.round(errPayload.retryAfterSec * 1000)));
        }
      } catch {
        // ignore parse errors
      }
      serverChronicleBackoffUntil = Date.now() + retryMs;
      lastChronicleFailureTransient = reason !== 'missing_key';
      return null;
    }

    const payload = (await response.json()) as {
      ok?: boolean;
      chapter?: { title?: unknown; summary?: unknown };
    };
    if (options?.signal?.aborted) {
      lastChronicleFailureTransient = false;
      return null;
    }
    if (!payload.ok || !payload.chapter) {
      serverChronicleBackoffUntil = Date.now() + CLIENT_SERVER_BACKOFF_MS;
      lastChronicleFailureTransient = false;
      return null;
    }

    serverChronicleBackoffUntil = 0;
    lastChronicleFailureTransient = false;

    const title =
      typeof payload.chapter.title === 'string' && payload.chapter.title.trim()
        ? payload.chapter.title.trim().slice(0, 64)
        : chapter.title;
    const summary =
      typeof payload.chapter.summary === 'string' && payload.chapter.summary.trim()
        ? payload.chapter.summary.trim().slice(0, 850)
        : chapter.summary;

    return {
      ...chapter,
      title,
      summary,
      aiRefined: true,
    };
  } catch {
    if (options?.signal?.aborted) {
      lastChronicleFailureTransient = false;
      return null;
    }
    serverChronicleBackoffUntil = Date.now() + CLIENT_SERVER_BACKOFF_MS;
    lastChronicleFailureTransient = true;
    return null;
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Aplica uma diretriz no estado do mundo de forma atômica e segura.
 */
export function applyMacroDirective(
  world: WorldState,
  directive: MacroDirective,
  meta?: {
    provider?: string;
    model?: string;
    status?: MacroDirectorStatus;
    reason?: string;
    cooldownUntilMs?: number;
  }
): void {
  const status: MacroDirectorStatus =
    meta?.status ?? (meta?.provider === 'local-fallback' ? 'fallback' : 'online');
  if (!world.macroDirector) {
    world.macroDirector = {
      enabled: true,
      lastEvaluatedDay: world.time.totalDays,
      activeDirective: directive,
      aiChronicleEnabled: false,
      lastStatus: status,
      lastAppliedAtDay: world.time.totalDays,
      ...(meta?.provider ? { lastProvider: meta.provider } : {}),
      ...(meta?.model ? { lastModel: meta.model } : {}),
      ...(status !== 'online' && meta?.reason ? { lastErrorReason: meta.reason } : {}),
      ...(status !== 'online' && typeof meta?.cooldownUntilMs === 'number'
        ? { cooldownUntilMs: meta.cooldownUntilMs }
        : {}),
    };
  } else {
    world.macroDirector.activeDirective = directive;
    world.macroDirector.lastEvaluatedDay = world.time.totalDays;
    world.macroDirector.lastStatus = status;
    world.macroDirector.lastAppliedAtDay = world.time.totalDays;
    if (meta?.provider) world.macroDirector.lastProvider = meta.provider;
    if (meta?.model) world.macroDirector.lastModel = meta.model;
    if (status === 'online') {
      delete world.macroDirector.lastErrorReason;
      delete world.macroDirector.cooldownUntilMs;
    } else {
      if (meta?.reason) world.macroDirector.lastErrorReason = meta.reason;
      if (typeof meta?.cooldownUntilMs === 'number') {
        world.macroDirector.cooldownUntilMs = meta.cooldownUntilMs;
      }
    }
  }
}

/**
 * Remove ou expira a diretriz ativa quando seu TTL for atingido.
 */
export function clearExpiredMacroDirective(world: WorldState): void {
  if (
    world.macroDirector?.activeDirective &&
    world.macroDirector.activeDirective.expiresDay <= world.time.totalDays
  ) {
    world.macroDirector.activeDirective = null;
  }
}
