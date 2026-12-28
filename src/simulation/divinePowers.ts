import type {
  Agent,
  AgentGender,
  Animal,
  CivilizedRace,
  MiracleKind,
  MiracleMemory,
  MonsterSpecies,
  VisualEffectCue,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import { CHUNK_HEIGHT, CHUNK_WIDTH } from '../types/world';
import { createRng, isPointInWater, MOUNTAIN_BAND_Y } from './mapGenerator';
import { updateOrganicDiscoveries } from './discoveries';
import { markResourceSpatialIndexDirty } from './placement';
import { assignOrSwitchProfession, grantMasteryXp } from './professions';
import { adjustAffinity, areCloseKin, FRIEND_AFFINITY_THRESHOLD } from './social';
import { recordLedgerFlow } from './backstageHistory';
import {
  addAcquiredTrait,
  addDiaryEntry,
  grantMagicAffinity,
  hasMagicAffinity,
  removeMagicAffinity,
} from './traits';
import { checkProtagonistDanger, notifyProtagonistEvent } from './protagonists';
import {
  createSummonedCivilizedAgent,
  foundVillageFromCouple,
  getHouseDoorPosition,
} from './villages';
import {
  grantCharacterXp,
  pushSurfaceCombatVfxCue,
  reviveOrHealAgent,
  syncAgentHpFromHealthPct,
} from './combat';
import {
  createMonsterEntity,
  EMERGENCY_MAX_ALIVE_MONSTERS,
  ensureSlimeFields,
  syncActiveBossThreatPointer,
} from './monsters';
export { EMERGENCY_MAX_ALIVE_MONSTERS };
import { MONSTER_CATALOG } from './monsterCatalog';
import { NATURAL_WEATHER_DURATIONS } from './weather';
import { summonSingleDivineBandit } from './bandits';
import { summonSingleDivineGoblin } from './goblins';
import { getOrCreateDiplomaticRelation } from './diplomacy';
import { getRaceLabel } from './races';
import { getCachedFogBytes, revealFogAroundPosition, uint8ArrayToBase64 } from './fogOfWar';

export type WhisperPowerId = 'inspire' | 'comfort' | 'awaken_gift' | 'induce_meeting';
export type MapPowerId = 'earth_bounty' | 'fertile_rain' | 'controlled_storm';

export type SummonPeopleId = CivilizedRace | 'goblin' | 'bandit';
export type SummonFaunaId =
  | 'rabbit'
  | 'deer'
  | 'boar'
  | 'duck'
  | 'pheasant'
  | 'goat'
  | 'elk'
  | 'bear';

export type SummonCreatureId = SummonPeopleId | SummonFaunaId | MonsterSpecies;

export type SummonCreatureCategory = 'povos' | 'fauna' | 'monsters' | 'bosses';

export interface SummonCreatureCatalogEntry {
  id: SummonCreatureId;
  category: SummonCreatureCategory;
  label: string;
  cost: number;
  icon: string;
  dangerTier?: 1 | 2 | 3 | 4;
}

export type SummonWeatherId =
  | 'severe_storm'
  | 'passing_hurricane'
  | 'heatwave_drought';

export const MAX_MIRACLE_MEMORIES = 3;
export const DIVINE_VILLAGE_JOIN_RADIUS = 600;
export const DIVINE_VILLAGE_FOUND_PAIR_RADIUS = 350;
export const EMERGENCY_MAX_ALIVE_AGENTS = 120;
export const EMERGENCY_MAX_ALIVE_ANIMALS = 120;

const CIVILIZED_SUMMON_SET = new Set<string>(['human', 'elf', 'dwarf', 'orc']);
const FAUNA_SUMMON_SET = new Set<string>([
  'rabbit',
  'deer',
  'boar',
  'duck',
  'pheasant',
  'goat',
  'elk',
  'bear',
]);

export const BOSS_SUMMON_IDS: readonly MonsterSpecies[] = [
  'king_slime',
  'alpha_wolf',
  'spider_matriarch',
  'skeleton_knight',
  'golem',
  'lich',
  'dragon',
];

const BOSS_SUMMON_SET = new Set<string>(BOSS_SUMMON_IDS);

function computeMonsterSummonCost(species: MonsterSpecies): number {
  const fixed: Partial<Record<MonsterSpecies, number>> = {
    slime: 8,
    wolf: 12,
    skeleton: 12,
    zombie: 14,
    troll: 20,
    king_slime: 20,
    alpha_wolf: 22,
    spider_matriarch: 22,
    skeleton_knight: 24,
    golem: 25,
    dragon: 30,
    lich: 30,
  };
  if (fixed[species] !== undefined) return fixed[species]!;
  const entry = MONSTER_CATALOG[species];
  if (!entry) return 12;
  if (entry.isBoss) return entry.dangerTier >= 4 ? 26 : 22;
  if (entry.dangerTier === 1) return 10;
  if (entry.dangerTier === 2) return 14;
  return 18;
}

function buildCreatureSummonCosts(): Record<SummonCreatureId, number> {
  const costs = {
    human: 8,
    elf: 8,
    dwarf: 8,
    orc: 8,
    goblin: 10,
    bandit: 10,
    rabbit: 4,
    duck: 4,
    pheasant: 4,
    deer: 6,
    goat: 6,
    elk: 9,
    boar: 10,
    bear: 14,
  } as Record<SummonCreatureId, number>;

  for (const species of Object.keys(MONSTER_CATALOG) as MonsterSpecies[]) {
    costs[species] = computeMonsterSummonCost(species);
  }
  return costs;
}

export const CREATURE_SUMMON_COSTS: Record<SummonCreatureId, number> =
  buildCreatureSummonCosts();

function getMonsterIcon(species: MonsterSpecies): string {
  const map: Partial<Record<MonsterSpecies, string>> = {
    slime: '🟢',
    slime_fire: '🔥',
    slime_ice: '❄️',
    slime_toxic: '🧪',
    wolf: '🐺',
    spider: '🕷️',
    spiderling: '🕸️',
    skeleton: '💀',
    zombie: '🧟',
    troll: '👹',
    ghoul: '☠️',
    stirge: '🦇',
    strangler_fungus: '🍄',
    giant_wasp: '🐝',
    mimic: '🧰',
    ettercap: '🕸️',
    ankheg: '🪲',
    shadow: '👤',
    animated_armor: '🛡️',
    flameskull: '🔥',
    wraith: '👻',
    gargoyle: '🗿',
    mummy: '🩹',
    kobold: '🦎',
    magmin: '🌋',
    obsidian_gargoyle: '🪨',
    xorn: '💎',
    hell_hound: '🐕',
    earth_elemental: '⛰️',
    giant_leech: '🪱',
    mud_mephit: '🟤',
    bullywug: '🐸',
    lizardfolk: '🐊',
    gelatinous_cube: '🟩',
    king_slime: '👑',
    alpha_wolf: '🐺',
    spider_matriarch: '🕷️',
    skeleton_knight: '⚔️',
    golem: '🗿',
    lich: '🧙',
    dragon: '🐉',
  };
  return map[species] ?? '👾';
}

function buildSummonCreatureCatalog(): readonly SummonCreatureCatalogEntry[] {
  const povos: SummonCreatureCatalogEntry[] = [
    { id: 'human', category: 'povos', label: 'Humano', cost: CREATURE_SUMMON_COSTS.human, icon: '🧑' },
    { id: 'elf', category: 'povos', label: 'Elfo', cost: CREATURE_SUMMON_COSTS.elf, icon: '🧝' },
    { id: 'dwarf', category: 'povos', label: 'Anão', cost: CREATURE_SUMMON_COSTS.dwarf, icon: '🧔' },
    { id: 'orc', category: 'povos', label: 'Orc', cost: CREATURE_SUMMON_COSTS.orc, icon: '🧌' },
    { id: 'goblin', category: 'povos', label: 'Goblin', cost: CREATURE_SUMMON_COSTS.goblin, icon: '👺' },
    { id: 'bandit', category: 'povos', label: 'Bandido', cost: CREATURE_SUMMON_COSTS.bandit, icon: '🗡️' },
  ];

  const fauna: SummonCreatureCatalogEntry[] = [
    { id: 'rabbit', category: 'fauna', label: 'Coelho', cost: CREATURE_SUMMON_COSTS.rabbit, icon: '🐇' },
    { id: 'duck', category: 'fauna', label: 'Pato', cost: CREATURE_SUMMON_COSTS.duck, icon: '🦆' },
    { id: 'pheasant', category: 'fauna', label: 'Faisão', cost: CREATURE_SUMMON_COSTS.pheasant, icon: '🪶' },
    { id: 'deer', category: 'fauna', label: 'Cervo', cost: CREATURE_SUMMON_COSTS.deer, icon: '🦌' },
    { id: 'goat', category: 'fauna', label: 'Cabra', cost: CREATURE_SUMMON_COSTS.goat, icon: '🐐' },
    { id: 'boar', category: 'fauna', label: 'Javali', cost: CREATURE_SUMMON_COSTS.boar, icon: '🐗' },
    { id: 'elk', category: 'fauna', label: 'Alce', cost: CREATURE_SUMMON_COSTS.elk, icon: '🫎' },
    { id: 'bear', category: 'fauna', label: 'Urso', cost: CREATURE_SUMMON_COSTS.bear, icon: '🐻' },
  ];

  // Todos os monstros comuns do catálogo (~34), ordenados por Tier (T1 -> T2 -> T3)
  const commonMonsters: SummonCreatureCatalogEntry[] = (
    Object.values(MONSTER_CATALOG)
  )
    .filter((entry) => !entry.isBoss && !BOSS_SUMMON_SET.has(entry.species))
    .sort((a, b) => a.dangerTier - b.dangerTier || a.label.localeCompare(b.label, 'pt-BR'))
    .map((entry) => ({
      id: entry.species,
      category: 'monsters' as const,
      label: entry.label,
      cost: CREATURE_SUMMON_COSTS[entry.species],
      icon: getMonsterIcon(entry.species),
      dangerTier: entry.dangerTier,
    }));

  const bosses: SummonCreatureCatalogEntry[] = BOSS_SUMMON_IDS.map((species) => {
    const entry = MONSTER_CATALOG[species];
    return {
      id: species,
      category: 'bosses' as const,
      label: entry?.label ?? species,
      cost: CREATURE_SUMMON_COSTS[species],
      icon: getMonsterIcon(species),
      dangerTier: entry?.dangerTier ?? 4,
    };
  });

  return [...povos, ...fauna, ...commonMonsters, ...bosses];
}

export const SUMMON_CREATURE_CATALOG: readonly SummonCreatureCatalogEntry[] =
  buildSummonCreatureCatalog();

export function getSummonCreatureLabel(id: SummonCreatureId): string {
  const found = SUMMON_CREATURE_CATALOG.find((entry) => entry.id === id);
  if (found) return found.label;
  if (id in MONSTER_CATALOG) return MONSTER_CATALOG[id as MonsterSpecies].label;
  return id;
}

/**
 * Registra de forma esparsa os últimos 3 milagres ou catástrofes divinas no vale (v0.29.3).
 */
export function recordMiracleMemory(
  world: WorldState,
  kind: MiracleKind,
  x: number,
  y: number,
  positive: boolean
): MiracleMemory {
  const entry: MiracleMemory = {
    k: kind,
    x: Math.round(x),
    y: Math.round(y),
    day: Math.floor(world.time.totalDays),
    positive,
  };
  const existing = Array.isArray(world.miracleMemories) ? world.miracleMemories : [];
  world.miracleMemories = [entry, ...existing].slice(0, MAX_MIRACLE_MEMORIES);
  return entry;
}

export const WEATHER_SUMMON_COSTS: Record<SummonWeatherId, number> = {
  severe_storm: 25,
  passing_hurricane: 25,
  heatwave_drought: 30,
};

export type DivineEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget
) => void;

export interface DivinePowerResult {
  ok: boolean;
  kind: 'whisper' | 'map';
  message: string;
  blockedReason?: string;
}

export const DIVINE_COOLDOWN_MS = 1500;
export const SUMMON_CONTINUOUS_COOLDOWN_MS = 300;
export const FERTILE_RAIN_DURATION_SECONDS = 45;
export const CONTROLLED_STORM_DURATION_SECONDS = 18;
export const STORM_SAFE_HEALTH_FLOOR = 25;

export interface ContinuousSummonOutcome {
  keepArmed: boolean;
  nextCooldownUntilMs: number;
  accepted: boolean;
}

export function canTriggerContinuousSummon(
  nowMs: number,
  cooldownUntilMs: number
): boolean {
  return nowMs >= cooldownUntilMs;
}

export function resolveContinuousSummonOutcome(
  res: Pick<DivinePowerResult, 'ok' | 'blockedReason'>,
  nowMs: number,
  prevCooldownUntilMs: number
): ContinuousSummonOutcome {
  if (res.ok) {
    return {
      keepArmed: true,
      nextCooldownUntilMs: nowMs + SUMMON_CONTINUOUS_COOLDOWN_MS,
      accepted: true,
    };
  }
  if (res.blockedReason === 'insufficient_faith' || res.blockedReason === 'safety_cap') {
    return {
      keepArmed: false,
      nextCooldownUntilMs: prevCooldownUntilMs,
      accepted: false,
    };
  }
  // Falha recuperável (ex.: terreno inválido): mantém armado para novo toque
  return {
    keepArmed: true,
    nextCooldownUntilMs: prevCooldownUntilMs,
    accepted: false,
  };
}

function getDivineRng(world: WorldState, salt = 0): () => number {
  const mixed =
    (world.seed ^
      Math.imul(world.nextId + 31 + salt, 2654435761) ^
      Math.floor(world.time.totalDays * 131 + world.time.dayProgress * 100000)) >>>
    0;
  return createRng(mixed);
}

function pushVisualEffectSafe(world: WorldState, cue: VisualEffectCue): void {
  world.pendingEffects.push(cue);
  if (world.pendingEffects.length > 60) {
    world.pendingEffects.splice(0, world.pendingEffects.length - 60);
  }
}

function clampWorldPoint(world: WorldState, x: number, y: number): { x: number; y: number } {
  return {
    x: Math.max(80, Math.min(world.map.width - 80, x)),
    y: Math.max(MOUNTAIN_BAND_Y + 40, Math.min(world.map.height - 80, y)),
  };
}

/**
 * Sussurro 1: Inspirar Ideia
 * Avança a descoberta orgânica ativa (+22%) ou concede +20 XP de maestria se todas já foram concluídas.
 */
export function castWhisperInspire(
  world: WorldState,
  agentId: string,
  emitEvent?: DivineEventEmitter
): DivinePowerResult {
  const agent = world.agents.find((a) => a.id === agentId && a.alive);
  if (!agent) {
    return {
      ok: false,
      kind: 'whisper',
      blockedReason: 'dead_or_missing',
      message: 'Apenas habitantes vivos podem receber inspiração.',
    };
  }
  if (agent.inDungeonId || agent.captiveInStructureId) {
    return {
      ok: false,
      kind: 'whisper',
      blockedReason: 'unavailable',
      message: `${agent.name} está indisponível no momento.`,
    };
  }

  const disc = world.discoveries;
  const rng = getDivineRng(world, 11);
  let focusLabel = 'ofício';

  if (agent.species === 'goblin') {
    grantCharacterXp(agent, 16, world, emitEvent);
    agent.masteryXp = (agent.masteryXp ?? 0) + 18;
    focusLabel =
      agent.goblinRole === 'shaman'
        ? 'xamanismo tribal'
        : agent.goblinRole === 'warrior' || agent.goblinRole === 'archer'
          ? 'táticas de saque'
          : 'astúcia da tribo';
  } else if (!disc.fire) {
    disc.fireProgress = Math.min(100, disc.fireProgress + 22);
    focusLabel = 'Fogo';
    if (disc.fireProgress >= 100 && emitEvent) {
      updateOrganicDiscoveries(world, 0.05, emitEvent, rng);
    }
  } else if (!disc.tools) {
    disc.toolsProgress = Math.min(100, disc.toolsProgress + 22);
    focusLabel = 'Ferramentas';
    if (disc.toolsProgress >= 100 && emitEvent) {
      updateOrganicDiscoveries(world, 0.05, emitEvent, rng);
    }
  } else if (!disc.shelter) {
    disc.shelterProgress = Math.min(100, disc.shelterProgress + 22);
    focusLabel = 'Abrigos';
    if (disc.shelterProgress >= 100 && emitEvent) {
      updateOrganicDiscoveries(world, 0.05, emitEvent, rng);
    }
  } else if (!disc.agriculture) {
    disc.agricultureProgress = Math.min(100, disc.agricultureProgress + 22);
    focusLabel = 'Agricultura';
    if (disc.agricultureProgress >= 100 && emitEvent) {
      updateOrganicDiscoveries(world, 0.05, emitEvent, rng);
    }
  } else if (agent.lifeStage !== 'child') {
    if (agent.profession === 'Sobrevivente') {
      assignOrSwitchProfession(agent, world, 'unlock', emitEvent);
    }
    grantMasteryXp(agent, 20, world, emitEvent);
    grantCharacterXp(agent, 6, world, emitEvent);
    focusLabel = agent.profession;
  }

  agent.thought = `Uma centelha súbita clareou os pensamentos sobre ${focusLabel}.`;
  agent.speech = {
    text: 'Acabei de ter uma ideia brilhante!',
    timer: 3.6,
    priority: 8,
  };
  addDiaryEntry(
    agent,
    world.time,
    `Recebeu um súbito lampejo de inspiração voltado a ${focusLabel}.`,
    'milestone'
  );
  notifyProtagonistEvent(
    world,
    agent,
    'milestone',
    `${agent.name} teve uma súbita inspiração sobre ${focusLabel}.`
  );
  pushVisualEffectSafe(world, {
    kind: 'mastery_glow',
    x: agent.x,
    y: agent.y - 26,
  });
  world.pendingSounds.push('discovery');

  return {
    ok: true,
    kind: 'whisper',
    message: `${agent.name} recebeu inspiração sobre ${focusLabel}.`,
  };
}

/**
 * Sussurro 2: Alento Divino
 * Restaura saúde (+35), energia (+25) e alivia fome (-18), com chance discreta de Devoto (respeitando Cético).
 */
export function castWhisperComfort(
  world: WorldState,
  agentId: string,
  rng?: () => number,
  emitEvent?: DivineEventEmitter
): DivinePowerResult {
  const agent = world.agents.find((a) => a.id === agentId && a.alive);
  if (!agent) {
    return {
      ok: false,
      kind: 'whisper',
      blockedReason: 'dead_or_missing',
      message: 'Apenas habitantes vivos podem receber alento.',
    };
  }
  if (agent.inDungeonId || agent.captiveInStructureId) {
    return {
      ok: false,
      kind: 'whisper',
      blockedReason: 'unavailable',
      message: `${agent.name} está indisponível no momento.`,
    };
  }

  const roll = (rng ?? getDivineRng(world, 23))();
  const prevHealth = agent.needs.health;
  const prevEnergy = agent.needs.energy;

  const healAmount = Math.max(1, (agent.maxHp * 35) / 100);
  reviveOrHealAgent(agent, healAmount, {
    reviveAction: 'wandering',
    reviveActionLabel: 'Desperto por alento divino',
  });
  agent.needs.energy = Math.min(100, agent.needs.energy + 25);
  agent.needs.hunger = Math.max(0, agent.needs.hunger - 18);

  agent.thought = 'Uma serenidade acolhedora renovou as forças.';
  agent.speech = {
    text: 'Sinto um alívio inesperado no peito!',
    timer: 3.4,
    priority: 7,
  };

  pushVisualEffectSafe(world, {
    kind: 'heal_sparkle',
    x: agent.x,
    y: agent.y - 24,
  });
  pushSurfaceCombatVfxCue(world, {
    kind: 'heal_blessing',
    x: agent.x,
    y: agent.y,
    targetX: agent.x,
    targetY: agent.y,
    element: 'holy',
    color: '#FBBF24',
    targetEntityId: agent.id,
  });
  world.pendingSounds.push('heal');

  let becameDevout = false;
  if (roll < 0.28 && addAcquiredTrait(agent, 'Devoto')) {
    becameDevout = true;
    addDiaryEntry(
      agent,
      world.time,
      'Sentiu um alento sagrado no vale e tornou-se profundamente Devoto.',
      'milestone'
    );
    notifyProtagonistEvent(
      world,
      agent,
      'milestone',
      `${agent.name} despertou o traço Devoto após um alento.`
    );
    emitEvent?.(
      'divine',
      `${agent.name} sentiu uma graça silenciosa e passou a cultivar devoção.`,
      { agentId: agent.id, x: agent.x, y: agent.y }
    );
  } else if (prevHealth < 70 || prevEnergy < 45) {
    addDiaryEntry(
      agent,
      world.time,
      'Recuperou o fôlego e a saúde como se guiado por uma brisa gentil.',
      'milestone'
    );
    notifyProtagonistEvent(
      world,
      agent,
      'milestone',
      `${agent.name} recebeu um alento e recuperou o fôlego.`
    );
  }

  return {
    ok: true,
    kind: 'whisper',
    message: becameDevout
      ? `${agent.name} foi revigorado e tornou-se Devoto.`
      : `${agent.name} recebeu alento e recuperou vitalidade.`,
  };
}

/**
 * Sussurro 3: Despertar Dom
 * Concede Afinidade Mágica respeitando teto (2 inatos / 4 visíveis) e bloqueia remoção se já atuar como Curandeiro.
 */
export function castWhisperAwakenGift(
  world: WorldState,
  agentId: string,
  emitEvent?: DivineEventEmitter
): DivinePowerResult {
  const agent = world.agents.find((a) => a.id === agentId && a.alive);
  if (!agent) {
    return {
      ok: false,
      kind: 'whisper',
      blockedReason: 'dead_or_missing',
      message: 'Apenas habitantes vivos podem despertar o dom.',
    };
  }
  if (agent.inDungeonId || agent.captiveInStructureId) {
    return {
      ok: false,
      kind: 'whisper',
      blockedReason: 'unavailable',
      message: `${agent.name} está indisponível no momento.`,
    };
  }

  if (hasMagicAffinity(agent)) {
    if (agent.species === 'goblin' && agent.goblinRole === 'shaman') {
      return {
        ok: false,
        kind: 'whisper',
        blockedReason: 'healer_locked',
        message: `${agent.name} já atua como Xamã Goblin — o dom não pode ser removido.`,
      };
    }
    const removal = removeMagicAffinity(agent);
    if (removal === 'healer_locked') {
      return {
        ok: false,
        kind: 'whisper',
        blockedReason: 'healer_locked',
        message: `${agent.name} já atua como Curandeiro — o dom não pode ser removido.`,
      };
    }

    agent.thought = 'O brilho sutil adormeceu em silêncio.';
    addDiaryEntry(
      agent,
      world.time,
      'Sentiu a centelha mística recolher-se em silêncio.',
      'milestone'
    );
    return {
      ok: true,
      kind: 'whisper',
      message: `Afinidade Mágica recolhida de ${agent.name}.`,
    };
  }

  grantMagicAffinity(agent);
  agent.thought = 'Uma centelha antiga despertou em suas mãos...';
  agent.speech = {
    text: 'Sinto uma energia sutil pulsar ao meu redor!',
    timer: 3.8,
    priority: 8,
  };

  addDiaryEntry(
    agent,
    world.time,
    'Despertou uma rara Afinidade Mágica após um sussurro silencioso.',
    'milestone'
  );
  notifyProtagonistEvent(
    world,
    agent,
    'milestone',
    `${agent.name} despertou Afinidade Mágica!`
  );
  pushVisualEffectSafe(world, {
    kind: 'mastery_glow',
    x: agent.x,
    y: agent.y - 28,
  });
  world.pendingSounds.push('discovery');

  emitEvent?.(
    'divine',
    `${agent.name} despertou o dom da Afinidade Mágica sob o olhar do vale.`,
    { agentId: agent.id, x: agent.x, y: agent.y }
  );

  if (agent.species === 'goblin' && agent.lifeStage !== 'child') {
    agent.goblinRole = 'shaman';
    agent.heldItem = 'staff';
    agent.stats.ast = Math.min(10, Math.max(agent.stats.ast, 6) + 1);
    if (agent.equipment) {
      agent.equipment.hasShield = false;
    }
    addDiaryEntry(
      agent,
      world.time,
      `Assumiu o manto de Xamã Goblin da tribo após despertar o dom arcano.`,
      'profession'
    );
  } else if (
    agent.species === 'human' &&
    agent.lifeStage !== 'child' &&
    agent.profession === 'Sobrevivente' &&
    world.discoveries.fire
  ) {
    assignOrSwitchProfession(agent, world, 'unlock', emitEvent);
  }

  return {
    ok: true,
    kind: 'whisper',
    message:
      agent.species === 'goblin'
        ? `${agent.name} despertou Afinidade Mágica e tornou-se Xamã Goblin!`
        : `Afinidade Mágica despertada em ${agent.name}.`,
  };
}

/**
 * Sussurro 4: Induzir Encontro
 * Aproxima o habitante do parceiro ou de um companheiro compatível (respeitando areCloseKin e rivais extremos).
 */
export function castWhisperInduceMeeting(
  world: WorldState,
  agentId: string,
  emitEvent?: DivineEventEmitter
): DivinePowerResult {
  const agent = world.agents.find((a) => a.id === agentId && a.alive);
  if (!agent) {
    return {
      ok: false,
      kind: 'whisper',
      blockedReason: 'dead_or_missing',
      message: 'Apenas habitantes vivos podem participar de encontros.',
    };
  }
  const isUnavailableForMeeting = (ag: Agent): boolean =>
    Boolean(
      ag.inDungeonId ||
      ag.captiveInStructureId ||
      ag.action === 'captive' ||
      ag.unconscious ||
      ag.partyId ||
      ag.diplomaticMission ||
      ag.vendettaMission
    );

  if (isUnavailableForMeeting(agent)) {
    return {
      ok: false,
      kind: 'whisper',
      blockedReason: 'unavailable',
      message: `${agent.name} está indisponível no momento.`,
    };
  }

  const isExtremeRival = (a: Agent, b: Agent): boolean => {
    const affAB = a.relationships[b.id]?.affinity ?? 0;
    const affBA = b.relationships[a.id]?.affinity ?? 0;
    return affAB <= -35 || affBA <= -35;
  };

  let companion: Agent | undefined;

  if (agent.partnerId) {
    const partner = world.agents.find(
      (p) =>
        p.id === agent.partnerId &&
        p.alive &&
        p.species === agent.species &&
        !isUnavailableForMeeting(p)
    );
    if (partner && !isExtremeRival(agent, partner)) {
      companion = partner;
    }
  }

  if (!companion) {
    const candidates = world.agents.filter((other) => {
      if (other.id === agent.id || !other.alive) return false;
      if (isUnavailableForMeeting(other)) return false;
      if (other.species !== agent.species) return false;
      if (agent.species === 'goblin' && other.goblinCampId !== agent.goblinCampId) return false;
      if (isExtremeRival(agent, other)) return false;
      return true;
    });

    candidates.sort((a, b) => {
      const score = (cand: Agent): number => {
        let s = 0;
        if (!cand.isInsideHouse) s += 30;
        if (agent.lifeStage !== 'child' && cand.lifeStage !== 'child') s += 25;
        if (agent.lifeStage === 'child' && cand.lifeStage === 'child') s += 25;
        if (!areCloseKin(agent, cand)) s += 18;
        if (!agent.partnerId && !cand.partnerId) {
          s += 12;
          if (agent.lifeStage !== 'child' && cand.lifeStage !== 'child' && agent.gender !== cand.gender) {
            s += 35;
          }
        }
        const aff = agent.relationships[cand.id]?.affinity ?? 0;
        s += aff * 0.4;
        s -= Math.hypot(cand.x - agent.x, cand.y - agent.y) * 0.04;
        return s;
      };
      return score(b) - score(a);
    });

    companion = candidates[0];
  }

  if (!companion) {
    return {
      ok: false,
      kind: 'whisper',
      blockedReason: 'no_compatible_peer',
      message: 'Nenhum companheiro compatível disponível para encontro agora.',
    };
  }

  const stepOutOfHouse = (ag: Agent) => {
    if (!ag.isInsideHouse) return;
    ag.isInsideHouse = false;
    const home = ag.homeId ? world.structures.find((s) => s.id === ag.homeId) : undefined;
    if (home) {
      const door = getHouseDoorPosition(home);
      ag.x = door.x;
      ag.y = door.y + 8;
    }
  };
  stepOutOfHouse(agent);
  stepOutOfHouse(companion);

  const goblinCamp =
    agent.species === 'goblin'
      ? world.goblinCamps?.find((c) => c.id === agent.goblinCampId && c.state === 'active')
      : undefined;
  const campfire =
    agent.species === 'human'
      ? world.structures.find((s) => s.kind === 'campfire' && s.villageId === agent.villageId) ??
        world.structures.find((s) => s.kind === 'campfire')
      : undefined;
  let meetX = goblinCamp
    ? goblinCamp.centerX + 36
    : campfire
      ? campfire.x + 42
      : (agent.x + companion.x) * 0.5;
  let meetY = goblinCamp
    ? goblinCamp.centerY + 18
    : campfire
      ? campfire.y + 16
      : (agent.y + companion.y) * 0.5;
  const clamped = clampWorldPoint(world, meetX, meetY);
  meetX = clamped.x;
  meetY = clamped.y;
  if (isPointInWater(meetX, meetY, world.map, 16)) {
    const village = world.villages[0];
    meetX = village ? village.centerX + 36 : agent.x;
    meetY = village ? village.centerY + 14 : agent.y;
  }

  agent.action = 'socializing';
  agent.actionLabel = `Encontro com ${companion.name}`;
  agent.heldItem = 'none';
  agent.targetId = companion.id;
  agent.targetPos = { x: meetX - 14, y: meetY };
  agent.actionTimer = 6.5;
  agent.thoughtCooldown = 6.5;

  companion.action = 'socializing';
  companion.actionLabel = `Conversando com ${agent.name}`;
  companion.heldItem = 'none';
  companion.targetId = agent.id;
  companion.targetPos = { x: meetX + 14, y: meetY };
  companion.actionTimer = 6.5;
  companion.thoughtCooldown = 6.5;

  const prevRelation = agent.relationships[companion.id]?.relation ?? 'stranger';
  adjustAffinity(agent, companion, 14, world, 'divine');
  const updatedAff = agent.relationships[companion.id]?.affinity ?? 0;

  agent.thought = `Sentiu vontade de conversar com ${companion.name}.`;
  agent.speech = {
    text: `${companion.name}, vamos conversar um pouco!`,
    timer: 3.4,
    priority: 7,
  };
  companion.speech = {
    text: `Claro, ${agent.name}!`,
    timer: 3.0,
    priority: 6,
  };

  const showHearts =
    !areCloseKin(agent, companion) &&
    (agent.partnerId === companion.id || updatedAff >= FRIEND_AFFINITY_THRESHOLD);

  pushVisualEffectSafe(world, {
    kind: showHearts ? 'love_heart' : 'heal_sparkle',
    x: (agent.x + companion.x) * 0.5,
    y: (agent.y + companion.y) * 0.5 - 24,
  });

  if (prevRelation === 'stranger' && updatedAff >= FRIEND_AFFINITY_THRESHOLD) {
    emitEvent?.(
      'divine',
      `${agent.name} e ${companion.name} aproximaram-se em um encontro sereno.`,
      { agentId: agent.id, x: meetX, y: meetY }
    );
  }

  return {
    ok: true,
    kind: 'whisper',
    message: `${agent.name} foi guiado ao encontro de ${companion.name}.`,
  };
}

/**
 * Poder de Mapa 1: Dádiva da Terra
 * Floresce arbustos, árvores frutíferas, mudas e hortas no raio sem criar obstáculos sobre construções.
 */
export function castMapEarthBounty(
  world: WorldState,
  wx: number,
  wy: number,
  emitEvent?: DivineEventEmitter
): DivinePowerResult {
  const pos = clampWorldPoint(world, wx, wy);
  const radius = 210;
  let renewedCount = 0;

  for (const r of world.resources) {
    const dist = Math.hypot(r.x - pos.x, r.y - pos.y);
    if (dist > radius) continue;

    if (r.kind === 'berry_bush' || r.kind === 'fruit_tree') {
      if (r.amount < r.maxAmount) {
        r.amount = r.maxAmount;
        r.regenTimer = 0;
        r.shakeTimer = 0.25;
        renewedCount++;
        if (renewedCount <= 6) {
          pushVisualEffectSafe(world, { kind: 'forage_leaves', x: r.x, y: r.y - 12 });
        }
      }
    } else if (r.kind === 'tree' && r.treeStage === 'sapling') {
      r.growthProgress = Math.min(1, r.growthProgress + 0.4);
      if (r.growthProgress >= 1) {
        r.treeStage = 'adult';
        markResourceSpatialIndexDirty(world.resources);
        r.amount = r.maxAmount;
      }
      renewedCount++;
    }
  }

  for (const plot of world.farmPlots) {
    const dist = Math.hypot(plot.x - pos.x, plot.y - pos.y);
    if (dist > radius) continue;
    plot.tended = 100;
    if (plot.stage === 'empty') {
      plot.stage = 'planted';
      plot.growth = 30;
    } else {
      plot.growth = Math.min(100, plot.growth + 40);
      if (plot.growth >= 100) plot.stage = 'ripe';
      else if (plot.growth >= 45) plot.stage = 'growing';
    }
    renewedCount++;
    pushVisualEffectSafe(world, { kind: 'forage_leaves', x: plot.x, y: plot.y - 8 });
  }

  let nearestVillage = world.villages[0];
  let nearestDist = Infinity;
  for (let i = 0; i < world.villages.length; i++) {
    const v = world.villages[i];
    const d = Math.hypot(v.centerX - pos.x, v.centerY - pos.y);
    if (d < nearestDist) {
      nearestDist = d;
      nearestVillage = v;
    }
  }
  let stocked = false;
  if (nearestVillage) {
    if (nearestDist <= 260 || renewedCount === 0) {
      nearestVillage.food += 6;
      nearestVillage.wood += 4;
      recordLedgerFlow('food', 'created', 'external', 'village_stock', 6, 'divine_earth_bounty_food', {
        villageId: nearestVillage.id,
      });
      recordLedgerFlow('wood', 'created', 'external', 'village_stock', 4, 'divine_earth_bounty_wood', {
        villageId: nearestVillage.id,
      });
      stocked = true;
    }
  }

  recordMiracleMemory(world, 'earth_bounty', pos.x, pos.y, true);
  pushVisualEffectSafe(world, { kind: 'divine_blessing', x: pos.x, y: pos.y });
  world.pendingSounds.push('forage');
  world.pendingSounds.push('heal');

  emitEvent?.(
    'divine',
    stocked
      ? 'Dádiva da Terra renovou frutos e reforçou as provisões da aldeia.'
      : `Dádiva da Terra fez brotar ${renewedCount} fontes naturais no vale.`,
    { x: pos.x, y: pos.y }
  );

  return {
    ok: true,
    kind: 'map',
    message: stocked
      ? 'Dádiva da Terra renovou a região e reforçou +6 comida / +4 madeira.'
      : `Dádiva da Terra renovou ${renewedCount} recursos na área.`,
  };
}

/**
 * Poder de Mapa 2: Chuva Fértil
 * Clima temporário de ~45s que hidrata hortas e acelera floração sem alterar o calendário anual.
 */
export function castMapFertileRain(
  world: WorldState,
  wx: number,
  wy: number,
  emitEvent?: DivineEventEmitter
): DivinePowerResult {
  const pos = clampWorldPoint(world, wx, wy);

  if (world.naturalWeather?.kind === 'heatwave_drought') {
    world.naturalWeather = null;
    emitEvent?.(
      'divine',
      'A Chuva Fértil abençoada extinguiu a terrível onda de seca no vale!',
      pos
    );
  }

  world.divineWeather = {
    kind: 'fertile_rain',
    remainingSeconds: FERTILE_RAIN_DURATION_SECONDS,
    durationSeconds: FERTILE_RAIN_DURATION_SECONDS,
    epicenter: pos,
  };

  for (const plot of world.farmPlots) {
    plot.tended = Math.min(100, plot.tended + 30);
  }

  recordMiracleMemory(world, 'fertile_rain', pos.x, pos.y, true);
  pushVisualEffectSafe(world, { kind: 'divine_blessing', x: pos.x, y: pos.y });
  pushVisualEffectSafe(world, { kind: 'water_ripple', x: pos.x, y: pos.y });
  world.pendingSounds.push('splash');

  emitEvent?.(
    'divine',
    `Uma Chuva Fértil desceu sobre ${world.valleyName}, nutrindo hortas e pomares.`,
    { x: pos.x, y: pos.y }
  );

  return {
    ok: true,
    kind: 'map',
    message: `Chuva Fértil iniciada por ${FERTILE_RAIN_DURATION_SECONDS}s.`,
  };
}

/**
 * Poder de Mapa 3: Tempestade Controlada
 * Ameaça localizada segura: afugenta animais e aplica choque com piso health >= 25,
 * poupando crianças, moradores abrigados em casa e estruturas construídas.
 */
export function castMapControlledStorm(
  world: WorldState,
  wx: number,
  wy: number,
  rng?: () => number,
  emitEvent?: DivineEventEmitter
): DivinePowerResult {
  const pos = clampWorldPoint(world, wx, wy);
  const rand = rng ?? getDivineRng(world, 47);
  const radius = 195;

  world.divineWeather = {
    kind: 'controlled_storm',
    remainingSeconds: CONTROLLED_STORM_DURATION_SECONDS,
    durationSeconds: CONTROLLED_STORM_DURATION_SECONDS,
    epicenter: pos,
  };

  let scaredAnimals = 0;
  for (const animal of world.animals) {
    if (animal.state === 'dead') continue;
    const dx = animal.x - pos.x;
    const dy = animal.y - pos.y;
    const dist = Math.hypot(dx, dy);
    if (dist > radius) continue;

    const nx = dist > 1 ? dx / dist : 1;
    const ny = dist > 1 ? dy / dist : 0;
    animal.state = 'fleeing';
    animal.stateTimer = 4.5;
    animal.targetPos = clampWorldPoint(world, animal.x + nx * 160, animal.y + ny * 160);
    scaredAnimals++;
  }

  let affectedAdults = 0;
  for (const agent of world.agents) {
    if (
      !agent.alive ||
      agent.unconscious ||
      agent.isInsideHouse ||
      agent.inDungeonId ||
      agent.captiveInStructureId ||
      agent.lifeStage === 'child'
    ) {
      continue;
    }
    const dist = Math.hypot(agent.x - pos.x, agent.y - pos.y);
    if (dist > radius) continue;

    affectedAdults++;
    agent.needs.energy = Math.max(8, agent.needs.energy - 16);
    if (agent.needs.health > STORM_SAFE_HEALTH_FLOOR) {
      agent.needs.health = Math.max(
        STORM_SAFE_HEALTH_FLOOR,
        agent.needs.health - 14
      );
      syncAgentHpFromHealthPct(agent);
    }

    agent.thought = 'Assustou-se com o clarão repentino da tempestade.';
    agent.speech = {
      text: 'Que trovão repentino!',
      timer: 3.4,
      priority: 8,
    };

    if (rand() < 0.18 && addAcquiredTrait(agent, 'Traumatizado')) {
      addDiaryEntry(
        agent,
        world.time,
        'Sobreviveu a uma tempestade súbita e carrega o susto na memória.',
        'milestone'
      );
    }

    checkProtagonistDanger(world, agent);
  }

  recordMiracleMemory(world, 'controlled_storm', pos.x, pos.y, false);
  pushVisualEffectSafe(world, { kind: 'storm_bolt', x: pos.x, y: pos.y });
  world.pendingSounds.push('storm');

  emitEvent?.(
    'divine',
    affectedAdults > 0
      ? `Uma Tempestade Controlada atingiu o vale, assustando ${affectedAdults} habitante(s) ao ar livre.`
      : 'Uma Tempestade Controlada ecoou pelo vale e dispersou a fauna local.',
    { x: pos.x, y: pos.y }
  );

  return {
    ok: true,
    kind: 'map',
    message: `Tempestade Controlada lançada (${affectedAdults} adultos e ${scaredAnimals} animais alcançados).`,
  };
}

/**
 * Invocação Divina de Criaturas, Povos, Fauna e Chefes (v0.19.6b → v0.40.8 WorldBox).
 * - Respeita trava alta de emergência mobile (150 monstros / 120 habitantes / 120 fauna) sem descontar Fé.
 * - Ajusta spawn de água para terra seca próxima com aviso discreto; se impossível, não desconta Fé.
 * - Povos civilizados: alterna gênero, entra em vila <= 600 px ou inicia fundação em 2 toques (<= 350 px).
 * - Goblin e Bandido: 1 unidade no acampamento ativo mais próximo ou âncora mínima sem extras.
 * - Lich manual: exatamente 1 unidade (sem lacaios instantâneos, salvo `options.withMinions: true`).
 */
export function summonDivineCreature(
  world: WorldState,
  species: SummonCreatureId,
  wx: number,
  wy: number,
  isFreeMode?: boolean,
  rng?: () => number,
  emitEvent?: DivineEventEmitter,
  options?: { skipFaithCost?: boolean; ignoreCooldown?: boolean; withMinions?: boolean }
): DivinePowerResult {
  const effectiveFreeMode = options?.skipFaithCost || (isFreeMode ?? Boolean(world.freeFaithMode));
  const cost = effectiveFreeMode ? 0 : (CREATURE_SUMMON_COSTS[species] ?? 12);
  const currentFaith = world.divineFaith ?? 100;

  if (!options?.skipFaithCost && currentFaith < cost) {
    return {
      ok: false,
      kind: 'map',
      blockedReason: 'insufficient_faith',
      message: `Fé insuficiente (${currentFaith}/${cost} Fé necessária).`,
    };
  }

  const isPeople =
    CIVILIZED_SUMMON_SET.has(species) || species === 'goblin' || species === 'bandit';
  const isFauna = FAUNA_SUMMON_SET.has(species);

  // Trava alta de emergência anti-crash mobile (totalmente separada dos tetos automáticos)
  if (isPeople) {
    const aliveAgents = (world.agents ?? []).filter((a) => a.alive).length;
    if (aliveAgents >= EMERGENCY_MAX_ALIVE_AGENTS) {
      return {
        ok: false,
        kind: 'map',
        blockedReason: 'safety_cap',
        message: `Limite de segurança atingido (${aliveAgents}/${EMERGENCY_MAX_ALIVE_AGENTS} habitantes vivos).`,
      };
    }
  } else if (isFauna) {
    const aliveAnimals = (world.animals ?? []).filter(
      (a) => a.state !== 'dead' && a.health > 0
    ).length;
    if (aliveAnimals >= EMERGENCY_MAX_ALIVE_ANIMALS) {
      return {
        ok: false,
        kind: 'map',
        blockedReason: 'safety_cap',
        message: `Limite de segurança atingido (${aliveAnimals}/${EMERGENCY_MAX_ALIVE_ANIMALS} animais vivos).`,
      };
    }
  } else {
    const aliveMonsters = (world.monsters ?? []).filter(
      (m) => m.state !== 'dead' && m.hp > 0
    ).length;
    if (aliveMonsters >= EMERGENCY_MAX_ALIVE_MONSTERS) {
      return {
        ok: false,
        kind: 'map',
        blockedReason: 'safety_cap',
        message: `Limite de segurança atingido (${aliveMonsters}/${EMERGENCY_MAX_ALIVE_MONSTERS} monstros vivos).`,
      };
    }
  }

  const rand = rng ?? getDivineRng(world, 73);
  let pos = clampWorldPoint(world, wx, wy);
  let displacedFromWater = false;

  // Evita spawn dentro de lagos profundos ou rio buscando em raios crescentes;
  // se não encontrar terreno seco, retorna falha controlada sem gastar Fé.
  if (isPointInWater(pos.x, pos.y, world.map, 16)) {
    const radii = [64, 112, 176, 256, 352, 464];
    const angleSteps = 16;
    let foundDry = false;
    for (let ri = 0; ri < radii.length && !foundDry; ri++) {
      const r = radii[ri];
      for (let ai = 0; ai < angleSteps; ai++) {
        const a = (ai / angleSteps) * Math.PI * 2;
        const cand = clampWorldPoint(world, pos.x + Math.cos(a) * r, pos.y + Math.sin(a) * r);
        if (!isPointInWater(cand.x, cand.y, world.map, 16)) {
          pos = cand;
          foundDry = true;
          displacedFromWater = true;
          break;
        }
      }
    }
    if (!foundDry) {
      return {
        ok: false,
        kind: 'map',
        blockedReason: 'invalid_terrain',
        message: 'Não há terreno seco disponível para invocar esta criatura neste local.',
      };
    }
  }

  const waterNote = displacedFromWater ? ' (deslocado para terra seca próxima)' : '';
  const deductFaithIfNeeded = () => {
    if (!effectiveFreeMode) {
      world.divineFaith = Math.max(0, currentFaith - cost);
    }
  };

  // ── 1. Povos Civilizados (Humano, Elfo, Anão, Orc) com Auto-Fundação WorldBox ──
  if (CIVILIZED_SUMMON_SET.has(species)) {
    const race = species as CivilizedRace;
    const raceLabel = getRaceLabel(race);

    const prevGender = world.lastSummonedGenderByRace?.[race];
    const nextGender: AgentGender = prevGender === 'male' ? 'female' : 'male';
    world.lastSummonedGenderByRace = {
      ...(world.lastSummonedGenderByRace ?? {}),
      [race]: nextGender,
    };

    // Procura vila existente até 600 px
    let nearestVillage = null as WorldState['villages'][number] | null;
    let nearestVillageDist = Infinity;
    for (const v of world.villages) {
      const d = Math.hypot(v.centerX - pos.x, v.centerY - pos.y);
      if (d < nearestVillageDist) {
        nearestVillageDist = d;
        nearestVillage = v;
      }
    }

    if (nearestVillage && nearestVillageDist <= DIVINE_VILLAGE_JOIN_RADIUS) {
      const agent = createSummonedCivilizedAgent(
        world,
        race,
        pos.x,
        pos.y,
        nextGender,
        nearestVillage.id,
        false,
        rand
      );
      world.agents.push(agent);
      recordMiracleMemory(world, 'divine_creature', pos.x, pos.y, true);
      pushVisualEffectSafe(world, { kind: 'mastery_glow', x: pos.x, y: pos.y - 16 });
      world.pendingSounds.push('discovery');
      deductFaithIfNeeded();

      emitEvent?.(
        'social',
        `${agent.name} (${raceLabel}) despertou sob o olhar divino e juntou-se a ${nearestVillage.name}.`,
        { x: pos.x, y: pos.y, agentId: agent.id }
      );

      return {
        ok: true,
        kind: 'map',
        message: `${agent.name} (${raceLabel}) juntou-se a ${nearestVillage.name} (-${cost} Fé)${waterNote}.`,
      };
    }

    // Fora de 600 px de qualquer vila: verifica se há outro habitante provisório da mesma raça até 350 px
    let partnerUnsettled: Agent | null = null;
    let partnerDist = Infinity;
    for (const a of world.agents) {
      if (
        !a.alive ||
        !a.isUnsettled ||
        a.species !== 'human' ||
        (a.race ?? 'human') !== race
      ) {
        continue;
      }
      const d = Math.hypot(a.x - pos.x, a.y - pos.y);
      if (d <= DIVINE_VILLAGE_FOUND_PAIR_RADIUS && d < partnerDist) {
        partnerDist = d;
        partnerUnsettled = a;
      }
    }

    if (partnerUnsettled) {
      const founderB = createSummonedCivilizedAgent(
        world,
        race,
        pos.x,
        pos.y,
        nextGender,
        '',
        false,
        rand
      );
      world.agents.push(founderB);

      const midX = (partnerUnsettled.x + pos.x) * 0.5;
      const midY = (partnerUnsettled.y + pos.y) * 0.5;
      const center = isPointInWater(midX, midY, world.map, 24)
        ? { x: pos.x, y: pos.y }
        : clampWorldPoint(world, midX, midY);

      const { village, campfire } = foundVillageFromCouple(
        world,
        partnerUnsettled,
        founderB,
        center.x,
        center.y,
        rand
      );

      // Registra relações diplomáticas com todas as demais vilas existentes
      for (const other of world.villages) {
        if (other.id === village.id) continue;
        getOrCreateDiplomaticRelation(world, village.id, other.id);
      }

      // Garante Campo de Slimes dedicado para a nova vila
      ensureSlimeFields(world, rand);

      // Revela névoa ao redor da nova vila (se o mapa estiver com névoa ativa)
      if (world.fogOfWar) {
        const fogBytes = new Uint8Array(getCachedFogBytes(world.fogOfWar));
        if (
          revealFogAroundPosition(
            fogBytes,
            village.centerX,
            village.centerY,
            520,
            world.fogOfWar.cols,
            world.fogOfWar.rows,
            world.fogOfWar.cellSize
          )
        ) {
          world.fogOfWar.exploredData = uint8ArrayToBase64(fogBytes);
        }
      }

      recordMiracleMemory(world, 'divine_creature', village.centerX, village.centerY, true);
      pushVisualEffectSafe(world, { kind: 'mastery_glow', x: village.centerX, y: village.centerY - 18 });
      world.pendingSounds.push('discovery');
      deductFaithIfNeeded();

      emitEvent?.(
        'social',
        `${partnerUnsettled.name} e ${founderB.name} (${raceLabel}) acenderam a fogueira e fundaram ${village.name}!`,
        { x: village.centerX, y: village.centerY, structureId: campfire.id, agentId: founderB.id }
      );

      return {
        ok: true,
        kind: 'map',
        message: `${partnerUnsettled.name} e ${founderB.name} fundaram ${village.name}! (-${cost} Fé)${waterNote}.`,
      };
    }

    // 1º toque longe de vilas: nasce habitante provisório sem vila
    const nomad = createSummonedCivilizedAgent(
      world,
      race,
      pos.x,
      pos.y,
      nextGender,
      '',
      true,
      rand
    );
    world.agents.push(nomad);
    recordMiracleMemory(world, 'divine_creature', pos.x, pos.y, true);
    pushVisualEffectSafe(world, { kind: 'mastery_glow', x: pos.x, y: pos.y - 16 });
    world.pendingSounds.push('discovery');
    deductFaithIfNeeded();

    emitEvent?.(
      'social',
      `${nomad.name} (${raceLabel}) despertou nos ermos; invoque outro ${raceLabel} próximo para fundar uma vila.`,
      { x: pos.x, y: pos.y, agentId: nomad.id }
    );

    return {
      ok: true,
      kind: 'map',
      message: `${nomad.name} (${raceLabel}) invocado nos ermos — toque próximo novamente para fundar uma vila (-${cost} Fé)${waterNote}.`,
    };
  }

  // ── 2. Goblin & Bandido (1 unidade exata, vinculada ao acampamento ativo ou âncora mínima) ──
  if (species === 'goblin') {
    const { goblin, camp, createdAnchorCamp } = summonSingleDivineGoblin(world, pos.x, pos.y, rand);
    recordMiracleMemory(world, 'divine_creature', pos.x, pos.y, false);
    pushVisualEffectSafe(world, { kind: 'mastery_glow', x: pos.x, y: pos.y - 16 });
    world.pendingSounds.push('discovery');
    deductFaithIfNeeded();

    emitEvent?.(
      'raid',
      createdAnchorCamp
        ? `O Deus Observador manifestou o goblin ${goblin.name} nos ermos do vale.`
        : `O Deus Observador enviou o goblin ${goblin.name} para reforçar o ${camp.name}.`,
      { x: pos.x, y: pos.y, agentId: goblin.id }
    );

    return {
      ok: true,
      kind: 'map',
      message: `Goblin ${goblin.name} invocado com sucesso (-${cost} Fé)${waterNote}.`,
    };
  }

  if (species === 'bandit') {
    const { bandit, camp, createdAnchorCamp } = summonSingleDivineBandit(world, pos.x, pos.y, rand);
    recordMiracleMemory(world, 'divine_creature', pos.x, pos.y, false);
    pushVisualEffectSafe(world, { kind: 'mastery_glow', x: pos.x, y: pos.y - 16 });
    world.pendingSounds.push('discovery');
    deductFaithIfNeeded();

    emitEvent?.(
      'raid',
      createdAnchorCamp
        ? `O Deus Observador manifestou o bandido ${bandit.name} nas estradas do vale.`
        : `O Deus Observador enviou o bandido ${bandit.name} para reforçar o ${camp.name}.`,
      { x: pos.x, y: pos.y, agentId: bandit.id }
    );

    return {
      ok: true,
      kind: 'map',
      message: `Bandido ${bandit.name} invocado com sucesso (-${cost} Fé)${waterNote}.`,
    };
  }

  // ── 3. Fauna Calibrada (8 espécies — liberdade divina total sem travas de bioma/vale) ──
  if (isFauna) {
    world.animals = world.animals ?? [];
    const faunaSpec: Record<
      SummonFaunaId,
      { label: string; hp: number; ac: number; scale: number; coat: string; antlers: boolean }
    > = {
      rabbit: { label: 'Coelho Silvestre', hp: 7, ac: 10, scale: 0.72, coat: '#BFA78A', antlers: false },
      duck: { label: 'Pato Silvestre', hp: 6, ac: 10, scale: 0.94, coat: '#6D7F5E', antlers: false },
      pheasant: { label: 'Faisão do Campo', hp: 6, ac: 10, scale: 0.96, coat: '#9E5835', antlers: false },
      deer: { label: 'Cervo do Vale', hp: 20, ac: 11, scale: 1.0, coat: '#9C724A', antlers: rand() < 0.5 },
      goat: { label: 'Cabra da Serra', hp: 18, ac: 11, scale: 0.96, coat: '#D6CFC4', antlers: true },
      boar: { label: 'Javali Silvestre', hp: 30, ac: 11, scale: 1.0, coat: '#5D4432', antlers: false },
      elk: { label: 'Alce da Mata', hp: 34, ac: 11, scale: 1.04, coat: '#6A4D36', antlers: true },
      bear: { label: 'Urso Pardo', hp: 55, ac: 12, scale: 1.05, coat: '#5A3B28', antlers: false },
    };
    const spec = faunaSpec[species as SummonFaunaId];
    const animal: Animal = {
      id: `${species}_summon_${world.nextId++}`,
      species: species as SummonFaunaId,
      x: pos.x,
      y: pos.y,
      vx: 0,
      vy: 0,
      facing: rand() > 0.5 ? 1 : -1,
      walkPhase: rand() * Math.PI * 2,
      state: 'grazing',
      stateTimer: 0.15,
      targetPos: null,
      health: spec.hp,
      maxHealth: spec.hp,
      armorClass: spec.ac,
      combatCooldown: 0,
      aggroTargetId: null,
      chargeTimer: 0,
      hasAntlers: spec.antlers,
      scale: spec.scale,
      coatColor: spec.coat,
      fadeTimer: 0,
      isDivineSummon: true,
      ...(species === 'bear' ? { homeX: pos.x, homeY: pos.y } : {}),
    };
    world.animals.push(animal);
    recordMiracleMemory(world, 'divine_creature', pos.x, pos.y, true);
    pushVisualEffectSafe(world, { kind: 'mastery_glow', x: pos.x, y: pos.y - 14 });
    world.pendingSounds.push('discovery');
    deductFaithIfNeeded();

    emitEvent?.(
      'hunt',
      `O Deus Observador materializou um ${spec.label} nas florestas do vale!`,
      { x: pos.x, y: pos.y }
    );

    return {
      ok: true,
      kind: 'map',
      message: `${spec.label} invocado com sucesso (-${cost} Fé)${waterNote}.`,
    };
  }

  const hasActiveLivingBossThreat = (): boolean =>
    Boolean(
      world.activeBossThreat &&
        world.activeBossThreat.state !== 'defeated' &&
        (world.monsters ?? []).some(
          (m) => m.id === world.activeBossThreat?.bossId && m.state !== 'dead' && m.hp > 0
        )
    );

  const currentDay = world.time.totalDays;
  const monsterSpecies = species as MonsterSpecies;

  // ── 4. Chefe Lich (v0.40.8: estritamente 1 unidade no clique manual, salvo options.withMinions) ──
  if (monsterSpecies === 'lich') {
    const lich = createMonsterEntity(`boss_lich_${world.nextId++}`, 'lich', pos.x, pos.y, null, rand);
    lich.isBoss = true;
    lich.dangerTier = 4;
    lich.isDivineSummon = true;
    lich.canEnterCentralChunk = true;
    lich.leashRadius = Math.max(lich.leashRadius, 1400);
    lich.homeX = pos.x;
    lich.homeY = pos.y;
    lich.lichSpawnedDay = currentDay;
    lich.lichLastWaveDay = currentDay;
    lich.lichNextSpecies = 'skeleton';
    lich.lichVillageCursor = 0;
    lich.state = 'patrolling';
    lich.stateTimer = 0;
    world.monsters = world.monsters ?? [];
    world.monsters.push(lich);

    const spawnedMinionIds: string[] = [];
    if (options?.withMinions) {
      const safeMinionPos = (ox: number, oy: number) => {
        const cand = clampWorldPoint(world, pos.x + ox, pos.y + oy);
        return isPointInWater(cand.x, cand.y, world.map, 14) ? { x: pos.x, y: pos.y } : cand;
      };
      const zPos = safeMinionPos(-35, 20);
      const z = createMonsterEntity(`min_z_${world.nextId++}`, 'zombie', zPos.x, zPos.y, null, rand);
      z.summonedById = lich.id;
      z.isDivineSummon = true;
      z.canEnterCentralChunk = true;
      z.leashRadius = Math.max(z.leashRadius, 1100);
      z.state = 'patrolling';
      z.stateTimer = 0;
      const sPos = safeMinionPos(35, 20);
      const s = createMonsterEntity(`min_s_${world.nextId++}`, 'skeleton', sPos.x, sPos.y, null, rand);
      s.summonedById = lich.id;
      s.isDivineSummon = true;
      s.canEnterCentralChunk = true;
      s.leashRadius = Math.max(s.leashRadius, 1100);
      s.state = 'patrolling';
      s.stateTimer = 0;
      world.monsters.push(z, s);
      spawnedMinionIds.push(z.id, s.id);
    }

    syncActiveBossThreatPointer(world);
    if (!options?.ignoreCooldown) {
      world.lastLichDay = currentDay;
    }

    recordMiracleMemory(world, 'divine_creature', pos.x, pos.y, false);
    pushVisualEffectSafe(world, { kind: 'storm_bolt', x: pos.x, y: pos.y, color: '#A855F7' });
    world.pendingSounds.push('storm');
    deductFaithIfNeeded();

    emitEvent?.(
      'monster',
      `O Deus Observador abriu uma Fenda Necromântica e invocou o Chefe Especial Lich dos Sepulcros!`,
      { x: pos.x, y: pos.y, monsterId: lich.id }
    );

    return {
      ok: true,
      kind: 'map',
      message: `Chefe Especial Lich invocado! (-${cost} Fé)${waterNote}.`,
    };
  }

  // ── 5. Todos os Monstros Comuns (T1–T3) e Demais Chefes ──
  const monster = createMonsterEntity(
    `mon_summon_${world.nextId++}`,
    monsterSpecies,
    pos.x,
    pos.y,
    null,
    rand
  );
  monster.isDivineSummon = true;
  monster.canEnterCentralChunk = true;
  monster.leashRadius = Math.max(monster.leashRadius, monster.isBoss ? 1400 : 1100);
  monster.state = 'patrolling';
  monster.stateTimer = 0;
  world.monsters = world.monsters ?? [];
  world.monsters.push(monster);

  // Se for Chefe Tier 4 (Golem ou Dragão) e não houver chefe vivo em activeBossThreat, registra como ameaça
  if (monster.isBoss && monster.dangerTier >= 4 && !hasActiveLivingBossThreat()) {
    world.activeBossThreat = {
      bossId: monster.id,
      species: monsterSpecies,
      chunkX: Math.floor(pos.x / CHUNK_WIDTH),
      chunkY: Math.floor(pos.y / CHUNK_HEIGHT),
      riftX: pos.x,
      riftY: pos.y,
      spawnedDay: currentDay,
      minionIds: [],
      state: 'rift',
      lastWaveDay: currentDay,
    };
  }

  recordMiracleMemory(world, 'divine_creature', pos.x, pos.y, false);
  pushVisualEffectSafe(world, {
    kind: monster.isBoss ? 'storm_bolt' : 'mastery_glow',
    x: pos.x,
    y: pos.y - 20,
    color: monster.isBoss ? '#EF4444' : undefined,
  });

  if (monster.isBoss) {
    world.pendingSounds.push('storm');
  } else {
    world.pendingSounds.push('discovery');
  }

  deductFaithIfNeeded();

  const specLabel = monster.name;
  emitEvent?.(
    'monster',
    monster.isBoss
      ? `O Deus Observador invocou o poderoso Chefe ${specLabel} nas terras do vale!`
      : `O Deus Observador manifestou um ${specLabel} nos ermos do vale.`,
    { x: pos.x, y: pos.y, monsterId: monster.id }
  );

  return {
    ok: true,
    kind: 'map',
    message: `${specLabel} invocado com sucesso (-${cost} Fé)${waterNote}.`,
  };
}

/**
 * Invocação Divina de Clima Extremo & Catástrofes (v0.19.6b).
 */
export function summonDivineWeather(
  world: WorldState,
  kind: SummonWeatherId,
  isFreeMode?: boolean,
  emitEvent?: DivineEventEmitter,
  options?: { skipFaithCost?: boolean; ignoreCooldown?: boolean }
): DivinePowerResult {
  const effectiveFreeMode = options?.skipFaithCost || (isFreeMode ?? Boolean(world.freeFaithMode));
  const cost = effectiveFreeMode ? 0 : WEATHER_SUMMON_COSTS[kind];
  const currentFaith = world.divineFaith ?? 100;

  if (!options?.skipFaithCost && currentFaith < cost) {
    return {
      ok: false,
      kind: 'map',
      blockedReason: 'insufficient_faith',
      message: `Fé insuficiente (${currentFaith}/${cost} Fé necessária).`,
    };
  }

  const durationSeconds = NATURAL_WEATHER_DURATIONS[kind] ?? 45;
  const currentDay = world.time.totalDays;

  if (
    world.divineWeather &&
    (kind === 'heatwave_drought' || kind === 'severe_storm' || kind === 'passing_hurricane')
  ) {
    world.divineWeather = null;
  }

  world.naturalWeather = {
    kind,
    remainingSeconds: durationSeconds,
    durationSeconds,
    intensity: 1.0,
    startedDay: currentDay,
  };
  if (!options?.ignoreCooldown) {
    world.lastNaturalWeatherDay = currentDay;
  }

  const village = world.villages[0];
  const target = village ? { x: village.centerX, y: village.centerY } : undefined;

  if (kind === 'severe_storm' || kind === 'passing_hurricane') {
    world.pendingSounds.push('storm');
    if (village) {
      pushVisualEffectSafe(world, {
        kind: 'storm_bolt',
        x: village.centerX + 40,
        y: village.centerY - 20,
      });
    }
  }

  if (!effectiveFreeMode) {
    world.divineFaith = Math.max(0, currentFaith - cost);
  }

  let label = 'Tempestade Severa';
  let eventMsg = 'O Deus Observador fez descer uma violenta Tempestade Severa sobre o vale!';
  if (kind === 'passing_hurricane') {
    label = 'Furacão Passageiro';
    eventMsg = 'O Deus Observador desencadeou ventos uivantes de um Furacão Passageiro sobre o vale!';
  } else if (kind === 'heatwave_drought') {
    label = 'Onda de Calor e Seca';
    eventMsg = 'O Deus Observador fez pairar um calor tórrido e seca extrema sobre o vale!';
  }

  const weatherX = target?.x ?? world.map.width * 0.5;
  const weatherY = target?.y ?? world.map.height * 0.5;
  recordMiracleMemory(world, 'divine_weather', weatherX, weatherY, false);

  emitEvent?.('weather', eventMsg, target);

  return {
    ok: true,
    kind: 'map',
    message: `${label} desencadeado sobre o vale (${durationSeconds}s, -${cost} Fé).`,
  };
}

export {
  castDungeonDivinePower,
  DUNGEON_DIVINE_POWER_CATALOG,
  getDungeonPowerCooldownRemainingMs,
  type DungeonDivinePowerId,
  type DungeonDivinePowerResult,
  type DungeonDivinePowerSpec,
} from './dungeons';


