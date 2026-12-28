import type {
  Agent,
  CivilizedRace,
  LifeGoalKind,
  PrayerContextKind,
  PrayerEffectType,
  PrayerReplyPayload,
  PrayerRequest,
  PrayerShortcutId,
  Village,
  WorldState,
} from '../types/world';
import { createRng } from './mapGenerator';
import { reviveOrHealAgent, pushSurfaceCombatVfxCue } from './combat';
import { addMoodMemory } from './mood';
import { addDiaryEntry } from './traits';
import {
  assignSpecificLifeGoal,
  LIFE_GOAL_META,
} from './lifeMilestones';
import {
  getCachedFogBytes,
  revealFogAroundPosition,
  uint8ArrayToBase64,
} from './fogOfWar';
import { hasVillageDiscoveredLostGod, isSacredProphet } from './lostGod';
import { emitBackstageEvent, isBackstageActive, withBackstageCause } from './backstageHistory';

export const MAX_PENDING_PRAYERS = 2;
export const PRAYER_TTL_DAYS = 2;
export const PRAYER_MIN_CADENCE_DAYS = 1;
export const PRAYER_MAX_MESSAGE_LENGTH = 180;
export const PRAYER_MAX_PROMPT_LENGTH = 92;
export const PRAYER_MAX_REPLY_LENGTH = 90;
export const PRAYER_MAX_DIARY_LENGTH = 105;

export const VALID_PRAYER_CONTEXTS: ReadonlySet<PrayerContextKind> = new Set([
  'grief',
  'famine_winter',
  'raid_threat',
  'boss_threat',
  'illness_wound',
  'goal_doubt',
  'devotion',
]);

export const VALID_PRAYER_EFFECTS: ReadonlySet<PrayerEffectType> = new Set([
  'bless_heal',
  'bless_courage',
  'guide_goal',
  'comfort',
  'omen',
]);

const RACE_DISPLAY_LABEL: Record<CivilizedRace, string> = {
  human: 'Humano',
  elf: 'Elfo',
  dwarf: 'Anão',
  orc: 'Orc',
};

const CONTEXT_DISPLAY_LABEL: Record<PrayerContextKind, string> = {
  grief: 'Luto e Saudade',
  famine_winter: 'Fome e Inverno',
  raid_threat: 'Ameaça de Invasão',
  boss_threat: 'Sombra de Chefe',
  illness_wound: 'Ferimento ou Febre',
  goal_doubt: 'Dúvida de Propósito',
  devotion: 'Prece de Devoção',
};

const CONTEXT_BASE_PRIORITY: Record<PrayerContextKind, number> = {
  boss_threat: 6,
  raid_threat: 5,
  illness_wound: 4,
  grief: 4,
  famine_winter: 3,
  goal_doubt: 2,
  devotion: 1,
};

function hashSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * RNG isolado para fila orgânica de orações — nunca consome o RNG global do mundo.
 */
function createPrayerRng(world: WorldState, salt = 0): () => number {
  const seed =
    ((world.seed >>> 0) ^
      Math.imul((world.time.totalDays | 0) + 1, 2654435761) ^
      Math.imul((world.lastPrayerDay ?? 0) + 17, 2246822519) ^
      Math.imul(salt + 1, 0x9e3779b1)) >>>
    0;
  return createRng(seed);
}

export function getPrayerRaceLabel(race: CivilizedRace): string {
  return RACE_DISPLAY_LABEL[race] ?? 'Humano';
}

export function getPrayerContextLabel(kind: PrayerContextKind): string {
  return CONTEXT_DISPLAY_LABEL[kind] ?? 'Prece ao Céu';
}

/**
 * Hook arquitetural para a Fase 7 (Anel Externo 5x5 conectado à Fé e Altares):
 * Hoje retorna 1; quando santuários/altares de fronteira estiverem ativos na vila,
 * este multiplicador escalará a recuperação de Fé Divina das respostas às orações.
 */
export function getPrayerFaithRewardMultiplier(
  _world: WorldState,
  _village?: Village | null
): number {
  return 1;
}

export function isEligiblePrayerAgent(
  agent: Agent | undefined | null,
  world: WorldState
): agent is Agent {
  if (!agent) return false;
  if (!agent.alive || agent.species !== 'human') return false;
  if (agent.lifeStage === 'child') return false;
  if (agent.inDungeonId) return false;
  if (agent.captiveInStructureId || agent.action === 'captive') return false;
  if (agent.unconscious || agent.action === 'unconscious') return false;
  if (!world.villages.some((v) => v.id === agent.villageId)) return false;
  return true;
}

/**
 * Remove orações expiradas, órfãs ou de aldeões indisponíveis (mortos, em masmorra ou cativeiro).
 */
export function pruneExpiredPrayers(world: WorldState): number {
  const list = world.pendingPrayers;
  if (!Array.isArray(list) || list.length === 0) {
    if (world.pendingPrayers && world.pendingPrayers.length === 0) {
      return 0;
    }
    return 0;
  }

  const byId = new Map<string, Agent>();
  for (let i = 0; i < world.agents.length; i++) {
    byId.set(world.agents[i].id, world.agents[i]);
  }
  const seenAgents = new Set<string>();
  const kept: PrayerRequest[] = [];

  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (!p || typeof p.id !== 'string' || typeof p.agentId !== 'string') continue;
    if (world.time.totalDays > p.expiresAtDay) continue;
    if (seenAgents.has(p.agentId)) continue;
    const agent = byId.get(p.agentId);
    if (!isEligiblePrayerAgent(agent, world)) continue;
    seenAgents.add(p.agentId);
    kept.push(p);
    if (kept.length >= MAX_PENDING_PRAYERS) break;
  }

  const removed = list.length - kept.length;
  world.pendingPrayers = kept;
  if (removed > 0 && isBackstageActive()) {
    emitBackstageEvent('faith', 'prayer_expired', {
      time: world.time,
      summary: `${removed} oração(ões) expirada(s) ou removida(s)`,
      data: { removed, remaining: kept.length },
    });
  }
  return removed;
}

function detectPrayerContext(
  agent: Agent,
  village: Village,
  world: WorldState
): { kind: PrayerContextKind; score: number } {
  const hasActiveBoss = Boolean(world.activeBossThreat);
  if (hasActiveBoss) {
    const boss = world.monsters?.find(
      (m) => m.id === world.activeBossThreat?.bossId && m.state !== 'dead' && m.hp > 0
    );
    if (boss && Math.hypot(boss.x - village.centerX, boss.y - village.centerY) <= 1350) {
      return { kind: 'boss_threat', score: 65 };
    }
  }

  const raidTargetsVillage =
    world.activeGoblinRaid && world.activeGoblinRaid.targetVillageId === village.id;
  if (raidTargetsVillage) {
    return { kind: 'raid_threat', score: 58 };
  }

  const nearbyHostile = world.agents.some(
    (other) =>
      other.alive &&
      (other.species === 'goblin' || other.species === 'bandit') &&
      Math.hypot(other.x - agent.x, other.y - agent.y) <= 340
  );
  if (nearbyHostile) {
    return { kind: 'raid_threat', score: 52 };
  }

  const hasGrief =
    agent.acquiredTraits.includes('Luto') ||
    Boolean(agent.moodMemories?.some((m) => m.kind === 'lost_loved_one'));
  if (hasGrief) {
    return { kind: 'grief', score: 46 };
  }

  const isHurtOrSick =
    Boolean(agent.condition) ||
    agent.needs.health < 60 ||
    agent.hp < agent.maxHp * 0.68;
  if (isHurtOrSick) {
    return { kind: 'illness_wound', score: 44 };
  }

  const isFamineOrWinter =
    agent.needs.hunger >= 62 ||
    (world.time.season === 'Inverno' && village.food < 16) ||
    village.food < 6;
  if (isFamineOrWinter) {
    return { kind: 'famine_winter', score: 38 };
  }

  if (agent.lifeGoal || (agent.moodScore ?? 60) < 58) {
    return { kind: 'goal_doubt', score: 26 };
  }

  const isDevout =
    agent.acquiredTraits.includes('Devoto') ||
    (world.miracleMemories?.length ?? 0) > 0;
  return {
    kind: 'devotion',
    score: isDevout ? 22 : 14,
  };
}

function clampShort(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, Math.max(0, maxLen - 1)).trimEnd() + '…';
}

function buildContextualPrayerPrompt(
  agent: Agent,
  village: Village,
  contextKind: PrayerContextKind,
  race: CivilizedRace,
  rng: () => number
): string {
  const vName = clampShort(village.name, 22);
  const pick = (options: string[]) => options[Math.floor(rng() * options.length) % options.length];

  switch (contextKind) {
    case 'boss_threat':
      return clampShort(
        pick([
          `Sombra antiga ronda ${vName}. Guie nossas armas contra o terror!`,
          `Os céus escureceram sobre ${vName}. Envie força para resistirmos.`,
        ]),
        PRAYER_MAX_PROMPT_LENGTH
      );
    case 'raid_threat':
      return clampShort(
        pick([
          `Inimigos cercam ${vName}! Dai coragem a quem defende nossos lares.`,
          `Ouço tambores perto de ${vName}. Protegei nossa gente da invasão!`,
        ]),
        PRAYER_MAX_PROMPT_LENGTH
      );
    case 'grief':
      return clampShort(
        pick([
          `A saudade pesa no peito em ${vName}. Dai paz a quem partiu e alívio aqui.`,
          `Cada brasa da fogueira lembra quem se foi. Acalmai meu coração.`,
        ]),
        PRAYER_MAX_PROMPT_LENGTH
      );
    case 'illness_wound':
      return clampShort(
        pick([
          `Meu corpo fraqueja com feridas e febre. Sopro de cura sobre mim, Senhor!`,
          `As forças me faltam em ${vName}. Restaura meu fôlego para continuar.`,
        ]),
        PRAYER_MAX_PROMPT_LENGTH
      );
    case 'famine_winter':
      return clampShort(
        pick([
          `O frio e a fome apertam em ${vName}. Abençoa nossa mesa e colheita.`,
          `Os celeiros baixaram no inverno. Sustentai nossa aldeia mais um dia.`,
        ]),
        PRAYER_MAX_PROMPT_LENGTH
      );
    case 'goal_doubt': {
      const goalLabel = agent.lifeGoal ? LIFE_GOAL_META[agent.lifeGoal.k]?.label : null;
      if (goalLabel) {
        return clampShort(
          `Duvido se alcançarei "${goalLabel.toLowerCase()}". Mostrai o caminho!`,
          PRAYER_MAX_PROMPT_LENGTH
        );
      }
      return clampShort(
        `Ando sem rumo certo em ${vName}. Que destino devo seguir neste vale?`,
        PRAYER_MAX_PROMPT_LENGTH
      );
    }
    case 'devotion':
    default: {
      if (race === 'elf') {
        return clampShort(
          `Sob a copa antiga de ${vName}, erguemos prece pela harmonia do vale.`,
          PRAYER_MAX_PROMPT_LENGTH
        );
      }
      if (race === 'dwarf') {
        return clampShort(
          `Pela pedra e pela bigorna de ${vName}, abençoai nosso trabalho firme!`,
          PRAYER_MAX_PROMPT_LENGTH
        );
      }
      if (race === 'orc') {
        return clampShort(
          `Meu sangue e meu machado honram ${vName}. Concedei vigor ao clã!`,
          PRAYER_MAX_PROMPT_LENGTH
        );
      }
      return clampShort(
        pick([
          `Em ${vName}, olho para o alto e agradeço pela luz de mais um dia.`,
          `Velai pelos sonhos e pelo pão de ${vName}, Guardião do Vale.`,
        ]),
        PRAYER_MAX_PROMPT_LENGTH
      );
    }
  }
}

/**
 * Gera no máximo 1 nova oração orgânica por ciclo (~1–2 dias de jogo, nunca no sub-stepping),
 * respeitando teto de 2 orações pendentes e rotacionando entre vilas/raças do vale.
 */
export function maybeGeneratePrayerDaily(
  world: WorldState,
  options?: { force?: boolean }
): PrayerRequest | null {
  pruneExpiredPrayers(world);
  const currentQueue = world.pendingPrayers ?? [];
  if (currentQueue.length >= MAX_PENDING_PRAYERS) return null;

  if (!options?.force) {
    if (world.time.totalDays < 2) return null;
    const daysSinceLast = world.time.totalDays - (world.lastPrayerDay ?? 0);
    if (daysSinceLast < PRAYER_MIN_CADENCE_DAYS) return null;
    const cadenceRng = createPrayerRng(world, 77);
    if (daysSinceLast === 1 && cadenceRng() >= 0.65) {
      return null;
    }
  }

  const rng = createPrayerRng(world, currentQueue.length + 13);
  const queuedAgentIds = new Set(currentQueue.map((p) => p.agentId));
  const queuedRaces = new Set(currentQueue.map((p) => p.race));
  const queuedVillages = new Set(currentQueue.map((p) => p.villageId));

  const villageById = new Map<string, Village>();
  for (let i = 0; i < world.villages.length; i++) {
    villageById.set(world.villages[i].id, world.villages[i]);
  }

  interface Candidate {
    agent: Agent;
    village: Village;
    race: CivilizedRace;
    contextKind: PrayerContextKind;
    priorityScore: number;
  }

  const candidatesByVillage = new Map<string, Candidate[]>();

  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    if (queuedAgentIds.has(ag.id)) continue;
    if (!isEligiblePrayerAgent(ag, world)) continue;
    const village = villageById.get(ag.villageId);
    if (!village) continue;
    if (!options?.force && !hasVillageDiscoveredLostGod(village, world)) continue;
    const race: CivilizedRace = ag.race ?? village.race ?? 'human';
    const ctx = detectPrayerContext(ag, village, world);
    const devotionBonus = ag.acquiredTraits.includes('Devoto') ? 6 : 0;
    const prophetBonus = isSacredProphet(ag) ? 5 : 0;
    const skepticPenalty = ag.acquiredTraits.includes('Cético') ? -10 : 0;
    const priorityScore =
      ctx.score +
      CONTEXT_BASE_PRIORITY[ctx.kind] +
      devotionBonus +
      prophetBonus +
      skepticPenalty +
      rng() * 5;

    const list = candidatesByVillage.get(village.id) ?? [];
    list.push({
      agent: ag,
      village,
      race,
      contextKind: ctx.kind,
      priorityScore,
    });
    candidatesByVillage.set(village.id, list);
  }

  if (candidatesByVillage.size === 0) return null;

  const villageBest: Candidate[] = [];
  for (const list of candidatesByVillage.values()) {
    list.sort((a, b) => b.priorityScore - a.priorityScore);
    const best = list[0];
    // Dá leve preferência a vilas/raças ainda não representadas na fila ativa
    const diversityBonus =
      (!queuedVillages.has(best.village.id) ? 14 : 0) +
      (!queuedRaces.has(best.race) ? 12 : 0);
    villageBest.push({
      ...best,
      priorityScore: best.priorityScore + diversityBonus,
    });
  }

  villageBest.sort((a, b) => b.priorityScore - a.priorityScore);
  const chosen = villageBest[0];
  if (!chosen) return null;

  const promptText = buildContextualPrayerPrompt(
    chosen.agent,
    chosen.village,
    chosen.contextKind,
    chosen.race,
    rng
  );

  const shortSeq = (hashSeed(`${chosen.agent.id}_${world.time.totalDays}`) % 900) + 100;
  const prayer: PrayerRequest = {
    id: `pry_${world.time.totalDays}_${shortSeq}`,
    agentId: chosen.agent.id,
    agentName: clampShort(chosen.agent.name, 24),
    villageId: chosen.village.id,
    villageName: clampShort(chosen.village.name, 24),
    race: chosen.race,
    contextKind: chosen.contextKind,
    promptText,
    createdDay: world.time.totalDays,
    expiresAtDay: world.time.totalDays + PRAYER_TTL_DAYS,
  };

  if (!world.pendingPrayers) world.pendingPrayers = [];
  world.pendingPrayers.push(prayer);
  world.lastPrayerDay = world.time.totalDays;
  if (isBackstageActive()) {
    emitBackstageEvent('faith', 'prayer_created', {
      actorId: prayer.agentId,
      villageId: prayer.villageId,
      time: world.time,
      summary: `${prayer.agentName} ergueu oração (${prayer.contextKind})`,
      data: { prayerId: prayer.id, contextKind: prayer.contextKind, race: prayer.race },
    });
  }
  return prayer;
}

const GOAL_KEYWORDS: Array<{ pattern: RegExp; goal: LifeGoalKind }> = [
  { pattern: /forja|ferreir|martelo|of[ií]cio|artesan|craft/i, goal: 'master_craft' },
  { pattern: /casa|lar|morada|constru|obra|build/i, goal: 'build_home' },
  { pattern: /fam[ií]lia|filh|casar|amor|raise/i, goal: 'raise_family' },
  { pattern: /guilda|aventura|masmorra|gl[oó]ria|her[oó]i|guild/i, goal: 'guild_glory' },
  { pattern: /defend|proteg|guerra|vigia|espada|protect/i, goal: 'protect_village' },
  { pattern: /ouro|moeda|riqueza|com[eé]rcio|mercad|wealth/i, goal: 'wealth' },
  { pattern: /sabedor|segredo|explor|antig|conhec|lore/i, goal: 'lore_seeker' },
];

export function buildOfflinePrayerReply(
  prayer: PrayerRequest,
  rawPlayerMessage: string,
  shortcutId?: PrayerShortcutId
): PrayerReplyPayload {
  const message = rawPlayerMessage.trim().slice(0, PRAYER_MAX_MESSAGE_LENGTH);
  const vName = clampShort(prayer.villageName, 22);

  if (shortcutId === 'bless') {
    return {
      villagerReply: 'Sinto um calor sagrado restaurar minhas forças!',
      effectType: 'bless_heal',
      faithDelta: 5,
      moodDelta: 10,
      diaryNote: `Recebeu bênção curativa divina em ${vName} durante prece.`,
    };
  }

  if (shortcutId === 'courage') {
    return {
      villagerReply: 'Meu braço não tremerá! Lutarei por nossa aldeia!',
      effectType: 'bless_courage',
      faithDelta: 5,
      moodDelta: 9,
      diaryNote: `Teve a coragem inflamada por uma resposta dos céus.`,
    };
  }

  if (shortcutId === 'silence') {
    return {
      villagerReply: 'O silêncio do Alto acalma a mente e aguça meus olhos...',
      effectType: 'omen',
      faithDelta: 2,
      moodDelta: 6,
      diaryNote: `Sentiu um presságio silencioso ao erguer prece em ${vName}.`,
    };
  }

  const lower = message.toLowerCase();

  let targetGoal: LifeGoalKind | undefined;
  for (const rule of GOAL_KEYWORDS) {
    if (rule.pattern.test(lower)) {
      targetGoal = rule.goal;
      break;
    }
  }

  if (/curar|cura|sa[uú]de|ferid|doen|fome|comida|p[aã]o|alento|aben[çc]o|vida|heal|bless/.test(lower)) {
    return {
      villagerReply: 'A luz divina aquece meu corpo e afasta o cansaço!',
      effectType: 'bless_heal',
      faithDelta: 5,
      moodDelta: 10,
      diaryNote: `Ouviu voz divina e recebeu bênção de cura e alento.`,
    };
  }

  if (/coragem|for[çc]a|luta|lutar|defend|batalha|brav|espada|guerra|guerreir|proteg|courage|fight/.test(lower)) {
    return {
      villagerReply: 'Com o Alto ao nosso lado, nenhum perigo nos dobrará!',
      effectType: 'bless_courage',
      faithDelta: 5,
      moodDelta: 9,
      diaryNote: `Recebeu chamado de coragem divina para defender ${vName}.`,
    };
  }

  if (targetGoal || /meta|objetivo|caminho|foco|destino|rumo|goal|guide/.test(lower)) {
    const resolvedGoal: LifeGoalKind = targetGoal ?? 'lore_seeker';
    const label = LIFE_GOAL_META[resolvedGoal].label;
    return {
      villagerReply: clampShort(`Agora vejo claro: vou ${label.toLowerCase()}!`, PRAYER_MAX_REPLY_LENGTH),
      effectType: 'guide_goal',
      targetGoal: resolvedGoal,
      faithDelta: 4,
      moodDelta: 8,
      diaryNote: clampShort(`Foi guiado pelos céus rumo a: ${label.toLowerCase()}.`, PRAYER_MAX_DIARY_LENGTH),
    };
  }

  if (/calma|paz|luto|descans|confort|esperan|amor|abra[çc]|dor|l[áa]grima|consol|peace|comfort/.test(lower)) {
    return {
      villagerReply: 'Essa paz suave enxuga o peso da alma. Obrigado, Guardião.',
      effectType: 'comfort',
      faithDelta: 4,
      moodDelta: 12,
      diaryNote: `Recebeu conforto e serenidade divina em meio à prece.`,
    };
  }

  if (/aviso|perigo|sinal|olho|revel|n[eé]voa|sombra|vigia|sil[eê]ncio|omen|watch/.test(lower)) {
    return {
      villagerReply: 'Um presságio clareou os arredores! Vejo além da névoa.',
      effectType: 'omen',
      faithDelta: 3,
      moodDelta: 7,
      diaryNote: `Recebeu um presságio divino que revelou o horizonte.`,
    };
  }

  // Fallback contextual caso a mensagem seja livre sem palavra-chave explícita
  switch (prayer.contextKind) {
    case 'illness_wound':
    case 'famine_winter':
      return {
        villagerReply: 'Vossa palavra traz alívio ao corpo e esperança à mesa!',
        effectType: 'bless_heal',
        faithDelta: 5,
        moodDelta: 9,
        diaryNote: `Sentiu alívio divino após responderem sua súplica.`,
      };
    case 'raid_threat':
    case 'boss_threat':
      return {
        villagerReply: 'Ergue-se minha lâmina! Vossa voz nos dá coragem.',
        effectType: 'bless_courage',
        faithDelta: 5,
        moodDelta: 9,
        diaryNote: `Recebeu ânimo divino diante da ameaça a ${vName}.`,
      };
    case 'grief':
      return {
        villagerReply: 'Sinto um abraço sereno no coração. Seguirei em paz.',
        effectType: 'comfort',
        faithDelta: 4,
        moodDelta: 12,
        diaryNote: `Encontrou consolo divino para seu luto em ${vName}.`,
      };
    case 'goal_doubt':
      return {
        villagerReply: 'Meu propósito se renova sob o olhar do vale!',
        effectType: 'guide_goal',
        targetGoal: 'build_home',
        faithDelta: 4,
        moodDelta: 8,
        diaryNote: `Recebeu direção divina para firmar seu caminho.`,
      };
    case 'devotion':
    default:
      return {
        villagerReply: 'A resposta dos céus brilha como sinal bom sobre o vale!',
        effectType: 'omen',
        faithDelta: 4,
        moodDelta: 8,
        diaryNote: `Teve sua devoção respondida com um sinal sereno do Alto.`,
      };
  }
}

export interface AppliedPrayerResult {
  applied: boolean;
  prayerId: string;
  agentId: string;
  effectType: PrayerEffectType;
}

function pickNextGoalForAgent(agent: Agent, preferred?: LifeGoalKind): LifeGoalKind {
  const keys = Object.keys(LIFE_GOAL_META) as LifeGoalKind[];
  if (preferred && LIFE_GOAL_META[preferred] && agent.lifeGoal?.k !== preferred) {
    return preferred;
  }
  const current = agent.lifeGoal?.k;
  if (agent.profession === 'Ferreiro' && current !== 'master_craft') return 'master_craft';
  if (agent.profession === 'Construtor' && current !== 'build_home') return 'build_home';
  if (agent.profession === 'Mercador' && current !== 'wealth') return 'wealth';
  if (agent.guildMember && current !== 'guild_glory') return 'guild_glory';
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] !== current) return keys[i];
  }
  return preferred ?? 'lore_seeker';
}

/**
 * Aplica os efeitos mecânicos da resposta divina sobre o aldeão, fé, fala, VFX, som e 1 linha no diário.
 */
export function applyPrayerReply(
  world: WorldState,
  prayerId: string,
  rawReply: PrayerReplyPayload
): AppliedPrayerResult | null {
  const list = world.pendingPrayers ?? [];
  const idx = list.findIndex((p) => p.id === prayerId);
  if (idx < 0) return null;

  const prayer = list[idx];
  list.splice(idx, 1);
  world.pendingPrayers = list;

  const agent = world.agents.find((a) => a.id === prayer.agentId);
  const village = world.villages.find((v) => v.id === prayer.villageId) ?? null;

  const effectType: PrayerEffectType = VALID_PRAYER_EFFECTS.has(rawReply.effectType)
    ? rawReply.effectType
    : 'comfort';
  const faithDeltaRaw = Number.isFinite(rawReply.faithDelta)
    ? Math.max(-8, Math.min(12, Math.round(rawReply.faithDelta)))
    : 4;
  const moodDelta = Number.isFinite(rawReply.moodDelta)
    ? Math.max(-5, Math.min(15, Math.round(rawReply.moodDelta)))
    : 8;
  const villagerReply = clampShort(
    rawReply.villagerReply || 'Os céus nos ouviram!',
    PRAYER_MAX_REPLY_LENGTH
  );
  const diaryNote = clampShort(
    rawReply.diaryNote || 'Ouviu uma resposta divina durante sua prece.',
    PRAYER_MAX_DIARY_LENGTH
  );

  if (!agent || !agent.alive || agent.species !== 'human') {
    return {
      applied: false,
      prayerId,
      agentId: prayer.agentId,
      effectType,
    };
  }

  // Efeito mecânico por tipo
  switch (effectType) {
    case 'bless_heal': {
      const healHp = Math.max(18, Math.round(agent.maxHp * 0.45));
      reviveOrHealAgent(agent, healHp, {
        reviveAction: 'wandering',
        reviveActionLabel: 'Abençoado pelos céus',
      });
      agent.needs.health = Math.min(100, agent.needs.health + 28);
      agent.needs.hunger = Math.max(0, agent.needs.hunger - 14);
      agent.needs.energy = Math.min(100, agent.needs.energy + 12);
      addMoodMemory(agent, 'miracle_awe', world.time.totalDays, {
        label: 'Bênção curativa do Alto',
        delta: Math.max(6, moodDelta),
        durationDays: 3,
      });
      world.pendingEffects.push({
        kind: 'divine_blessing',
        x: agent.x,
        y: agent.y - 10,
      });
      world.pendingEffects.push({
        kind: 'heal_sparkle',
        x: agent.x,
        y: agent.y - 14,
      });
      pushSurfaceCombatVfxCue(world, {
        kind: 'heal_blessing',
        x: agent.x,
        y: agent.y,
        targetEntityId: agent.id,
      });
      world.pendingSounds.push('heal');
      break;
    }

    case 'bless_courage': {
      agent.needs.energy = Math.min(100, agent.needs.energy + 25);
      agent.xp = (agent.xp ?? 0) + 12;
      if (agent.hp < agent.maxHp) {
        reviveOrHealAgent(agent, Math.max(6, Math.round(agent.maxHp * 0.16)));
      }
      addMoodMemory(agent, 'miracle_awe', world.time.totalDays, {
        label: 'Coragem inflamada pelos céus',
        delta: Math.max(6, moodDelta),
        durationDays: 3,
      });
      world.pendingEffects.push({
        kind: 'divine_blessing',
        x: agent.x,
        y: agent.y - 10,
      });
      world.pendingEffects.push({
        kind: 'mastery_glow',
        x: agent.x,
        y: agent.y - 16,
      });
      world.pendingSounds.push('discovery');
      break;
    }

    case 'guide_goal': {
      const nextGoal = pickNextGoalForAgent(agent, rawReply.targetGoal);
      assignSpecificLifeGoal(agent, nextGoal);
      const goalLabel = LIFE_GOAL_META[nextGoal]?.label ?? 'novo caminho';
      addMoodMemory(agent, 'miracle_awe', world.time.totalDays, {
        label: `Rumo claro: ${goalLabel.toLowerCase()}`,
        delta: Math.max(5, moodDelta),
        durationDays: 3,
      });
      world.pendingEffects.push({
        kind: 'mastery_glow',
        x: agent.x,
        y: agent.y - 16,
      });
      world.pendingSounds.push('discovery');
      break;
    }

    case 'comfort': {
      agent.needs.energy = Math.min(100, agent.needs.energy + 18);
      agent.needs.health = Math.min(100, agent.needs.health + 10);
      if (agent.mentalBreak) {
        agent.mentalBreak = null;
      }
      addMoodMemory(agent, 'care_comfort', world.time.totalDays, {
        label: 'Consolo sereno dos céus',
        delta: Math.max(8, moodDelta),
        durationDays: 3,
      });
      world.pendingEffects.push({
        kind: 'heal_sparkle',
        x: agent.x,
        y: agent.y - 14,
      });
      world.pendingEffects.push({
        kind: 'divine_blessing',
        x: agent.x,
        y: agent.y - 10,
      });
      world.pendingSounds.push('heal');
      break;
    }

    case 'omen':
    default: {
      if (world.fogOfWar) {
        const bytes = getCachedFogBytes(world.fogOfWar);
        let changed = revealFogAroundPosition(
          bytes,
          agent.x,
          agent.y,
          320,
          world.fogOfWar.cols,
          world.fogOfWar.rows,
          world.fogOfWar.cellSize
        );
        // Se houver acampamento goblin/bandido próximo, o presságio dá um relance rápido
        const nearCamp = (world.goblinCamps ?? []).find(
          (c) => Math.hypot(c.centerX - agent.x, c.centerY - agent.y) <= 820
        );
        if (nearCamp) {
          changed =
            revealFogAroundPosition(
              bytes,
              nearCamp.centerX,
              nearCamp.centerY,
              190,
              world.fogOfWar.cols,
              world.fogOfWar.rows,
              world.fogOfWar.cellSize
            ) || changed;
        }
        if (changed) {
          world.fogOfWar.exploredData = uint8ArrayToBase64(bytes);
        }
      }
      addMoodMemory(agent, 'miracle_awe', world.time.totalDays, {
        label: 'Presságio silencioso no horizonte',
        delta: Math.max(4, moodDelta),
        durationDays: 2,
      });
      world.pendingEffects.push({
        kind: 'divine_blessing',
        x: agent.x,
        y: agent.y - 10,
      });
      world.pendingSounds.push('discovery');
      break;
    }
  }

  // Atualiza Fé Divina (respeitando teto 0..100 e hook Fase 7)
  const faithMult = getPrayerFaithRewardMultiplier(world, village);
  const scaledFaithDelta =
    faithDeltaRaw > 0 ? Math.round(faithDeltaRaw * faithMult) : faithDeltaRaw;
  world.divineFaith = Math.max(
    0,
    Math.min(100, (world.divineFaith ?? 100) + scaledFaithDelta)
  );

  // Fala prioritária e pensamento vivo
  agent.speech = {
    text: villagerReply,
    timer: 4.5,
    priority: 9,
  };
  agent.thought = villagerReply;

  // Apenas 1 linha curta no diário (sem salvar histórico de chat)
  if (isBackstageActive()) {
    withBackstageCause(
      'faith',
      'prayer_replied',
      {
        actorId: agent.id,
        villageId: village?.id,
        time: world.time,
        summary: `Resposta divina (${effectType}) para ${agent.name}`,
        data: { prayerId, effectType, faithDelta: scaledFaithDelta, moodDelta },
      },
      () => {
        addDiaryEntry(agent, world.time, diaryNote, 'milestone', `pry_dia_${prayer.id}`);
      }
    );
  } else {
    addDiaryEntry(agent, world.time, diaryNote, 'milestone', `pry_dia_${prayer.id}`);
  }

  return {
    applied: true,
    prayerId,
    agentId: agent.id,
    effectType,
  };
}
