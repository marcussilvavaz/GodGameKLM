import type {
  Agent,
  AgentStats,
  Animal,
  BiomeMaterialId,
  ChunkBiomeRegion,
  CraftedItem,
  DungeonKind,
  DungeonSite,
  DungeonTheme,
  ItemRarity,
  LootPouch,
  Monster,
  MonsterSpecies,
  SlimeFieldState,
  SpecialItem,
  Vec2,
  WeaponKind,
  WorldCorpse,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import {
  recordCoinDelta,
  recordLedgerFlow,
  withBackstageCause,
} from './backstageHistory';
import {
  CHUNK_HEIGHT,
  CHUNK_WIDTH,
  WORLD_WIDTH_TOTAL,
  getCenterChunk,
  getMapGridDims,
} from '../types/world';
import {
  getCachedFogBytes,
  isWorldPointExplored,
  revealRandomFogSector,
} from './fogOfWar';
import {
  computeSafeRepelStep,
  getActiveWhisperOverride,
  hasActiveWhisperOverride,
} from './whisperUniversal';
import { syncAgentEquipmentSlots } from './equipmentSets';
import { isSacredProphet } from './lostGod';
import {
  checkAndTriggerMountDismount,
  clampNemesisTargetAc,
  getNemesisCombatModifiers,
  isNemesisHidden,
  tryTriggerNemesisCheatedDeath,
} from './nemesis';
import {
  arePointsSameSideOfRiver,
  createRng,
  getBridgeCrossingAxis,
  getChunkBiomeAt,
  isBridgeActive,
  isPointInAnyVillageChunk,
  isPointInCentralChunk,
  isPointInLake,
  isPointInRiver,
  isPointInWater,
  isPointNearTradeRoad,
  isPointOnBridge,
  isPointOutsideIsland,
  makeBerryBushNode,
  makeOreVeinNode,
  makeTreeNode,
  MOUNTAIN_BAND_Y,
  pickBiomeTreeVariant,
  populatePeripheralBiomeDecorForChunk,
} from './mapGenerator';
import { isNearCompletedOutpost } from './settlement6A';
import { isPointInsideHill, markResourceSpatialIndexDirty } from './placement';
import {
  applyAgentHpDelta,
  applyHitToUnconsciousAgent,
  applyPointBlankDisadvantage,
  canEquip,
  clearEquipmentSlotMetadata,
  computeAgentArmorClass,
  computeAgentMaxHp,
  computeEffectiveTargetAc,
  enterUnconsciousState,
  getAgentDamageReduction,
  getAgentEquipmentDefense,
  getSlimeCombatXpMultiplier,
  getStatModifier,
  grantCharacterXp,
  HUNTER_RETREAT_HEALTH_PCT,
  isAgentHoldingSunblade,
  isEquipmentSlotIntact,
  isMassiveBossLethalHit,
  isPointBlankHostileNearby,
  isValuableCraftedItem,
  LOW_POP_PROTECTION_MAX_ALIVE,
  LOW_POP_SAFE_HP_FLOOR_PCT,
  POINT_BLANK_RANGED_DIST,
  prepareGuildClassSkillOnAttack,
  pushCombatTextCue,
  pushSurfaceCombatVfxCue,
  pushVisualEffectCue,
  RANGED_SHOT_MOVE_PAUSE_SEC,
  resolveAttackRoll,
  resolveGuildSkillSurfaceVfx,
  resolveHeroAttackMetrics,
  resolveWeaponVfxKind,
  rollDie,
  scoreCraftedItemForAgent,
  scoreEquippedSlotForAgent,
  syncAgentHealthPct,
  triggerRangedShotMovePause,
  wearEquipmentDurability,
  type AttackResolution,
  type RollAdvantageMode,
} from './combat';
import { buildCraftedItemFromRecipe, ensureAgentEquipment, rollSpecialItem } from './economy';
import {
  canAgentUseWeaponKind,
  FORGE_RECIPES,
  inferArmorCategory,
  UNIQUE_SUNBLADE_ID,
  isWeaponTwoHanded,
  MONSTER_DROP_TABLE,
} from './economyTable';
import { getWorldRules } from './worldRules';
import { MONSTER_CATALOG, monsterHasTag, type MonsterCatalogEntry } from './monsterCatalog';
export { MONSTER_CATALOG };
export type MonsterSpeciesSpec = MonsterCatalogEntry;
import {
  addDungeonLootToBag,
  addMaterialToBag,
  addSpareCraftedItemToBag,
  addSpareRelicToBag,
  ALL_BIOME_MATERIAL_IDS,
  canFitInAgentBag,
  packAgentCampTent,
} from './inventory';
import { addDiaryEntry, hasInnateTrait } from './traits';
import { notifyProtagonistEvent } from './protagonists';
import { hydrateGoblinCamps } from './goblins';
import {
  applyPoisonOrToxicResistance,
  getDarknessCombatAttackDelta,
  getRaceBowAttackBonus,
  getRaceBowDamageBonus,
  getRaceMeleeDamageBonus,
  hasDwarvenResilience,
  tryTriggerRelentlessEndurance,
} from './races';
import { syncClanBanners } from './clans';
import { settleHuntQuestsOnMonsterDeath, tryRollUniqueSunblade } from './guild';
import {
  canStartMajorCrisis,
  getCrisisProbabilityMultiplier,
  markMajorCrisisTriggered,
} from './storytellers';
import { addMoodMemory } from './mood';
import { tryInflictSevereWound } from './medicine';

export const CARNIVORE_MONSTER_SPECIES = new Set<MonsterSpecies>([
  'wolf',
  'spider',
  'troll',
  'zombie',
  'alpha_wolf',
  'spider_matriarch',
  'ghoul',
  'ancient_troll',
]);

/** Espécies predadoras vivas que sentem fome (0–100); mortos-vivos e construtos não sentem fome. */
export const PREDATOR_HUNGER_SPECIES = new Set<MonsterSpecies>([
  'wolf',
  'alpha_wolf',
  'spider',
  'spider_matriarch',
  'troll',
  'ancient_troll',
]);
export const ELITE_MINI_BOSS_SPECIES: readonly MonsterSpecies[] = [
  'king_slime',
  'alpha_wolf',
  'spider_matriarch',
  'skeleton_knight',
];
export const ELITE_MIN_DAY = 12;
export const ELITE_MIN_ALIVE_HUMANS = 7;
export const MAX_WORLD_CORPSES = 16;
export const CORPSE_DEFAULT_TTL_SEC = 22;

/**
 * Registra um corpo transitório na simulação (cap 16, não salvo no localStorage)
 * para interação de carnívoros (Lobo, Aranha, Troll, Zumbi).
 */
export function registerWorldCorpse(
  world: WorldState,
  data: Omit<WorldCorpse, 'id' | 'ttl'> & { ttl?: number }
): WorldCorpse {
  if (!world.corpses) world.corpses = [];
  const existing = world.corpses.find((c) => c.entityId === data.entityId);
  if (existing) return existing;

  const ttl = Math.max(12, Math.min(30, data.ttl ?? CORPSE_DEFAULT_TTL_SEC));
  const corpse: WorldCorpse = {
    id: `corpse_${world.nextId++}`,
    entityId: data.entityId,
    kind: data.kind,
    ...(data.subKind ? { subKind: data.subKind } : {}),
    x: data.x,
    y: data.y,
    ttl,
  };
  world.corpses.push(corpse);
  if (world.corpses.length > MAX_WORLD_CORPSES) {
    world.corpses.splice(0, world.corpses.length - MAX_WORLD_CORPSES);
  }
  return corpse;
}

/**
 * Decrementa TTL dos corpos transitórios da simulação.
 */
export function updateWorldCorpses(world: WorldState, dt: number): void {
  if (!world.corpses || world.corpses.length === 0) return;
  for (let i = world.corpses.length - 1; i >= 0; i--) {
    world.corpses[i].ttl -= dt;
    if (world.corpses[i].ttl <= 0) {
      world.corpses.splice(i, 1);
    }
  }
}

// MONSTER_CATALOG e MonsterSpeciesSpec agora vêm de ./monsterCatalog (fonte única de verdade v0.28.2).

export const TROLL_REGEN_INTERVAL_SEC = 4.0;
export const TROLL_REGEN_AMOUNT = 3;
export const TROLL_FIRE_SUPPRESS_SEC = 8.0;
export const DRAGON_BREATH_RANGE = 95;
export const VILLAGE_MONSTER_SAFE_RADIUS = 920;

export type EventEmitterFn = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget,
  options?: { isMilestone?: boolean }
) => void;

export const SLIME_FIELD_TARGET_MIN = 5;
export const SLIME_FIELD_TARGET_MAX = 6;
export const SLIME_FIELD_IDLE_THROTTLE_SEC = 0.35;
export const SLIME_FIELD_WAKE_RADIUS = 340;
export const KING_SLIME_FIELD_KILLS_THRESHOLD = 15;
export const KING_SLIME_MIN_DAY = 12;
export const KING_SLIME_COOLDOWN_DAYS = 10;

// v0.40.9: Constantes canônicas de Lich Global, Lobo Alfa e teto de emergência compartilhado
export const EMERGENCY_MAX_ALIVE_MONSTERS = 150;
export const MAX_GLOBAL_LICH_MINIONS = 20;
export const LICH_MIN_DAYS_AFTER_FIRST_VILLAGE = 16;
export const ALPHA_WOLF_PACK_RADIUS = 140;
export const ALPHA_WOLF_HOWL_COOLDOWN_SEC = 15;
export const ALPHA_WOLF_HOWL_DURATION_SEC = 4;
export const WOLF_ASSIST_RADIUS = 140;
export const WOLF_MORALE_FLEE_DURATION_SEC = 9;

function countActiveVillagesForSlimeFields(world?: Partial<WorldState> | null): number {
  const villages = world?.villages;
  if (!Array.isArray(villages) || villages.length === 0) return 0;
  const agents = world?.agents;
  if (!Array.isArray(agents) || agents.length === 0) return villages.length;
  const activeIds = new Set<string>();
  for (let i = 0; i < agents.length; i++) {
    const ag = agents[i];
    if (!ag.alive || ag.species !== 'human' || ag.isUnsettled || ag.villageId === '') continue;
    activeIds.add(ag.villageId || villages[0].id);
  }
  return activeIds.size;
}

export function getMaxRoamingMonsters(world?: Pick<WorldState, 'map'> | null): number {
  const { cols } = getMapGridDims(world?.map);
  return cols >= 7 ? 18 : MAX_ROAMING_MONSTERS;
}

export function getMaxGlobalMonsters(
  world?: Pick<WorldState, 'rules' | 'map'> & Partial<Pick<WorldState, 'villages' | 'agents'>> | null
): number {
  const rulesLimit = getWorldRules(world).maxGlobalMonsters;
  if (world?.rules?.maxGlobalMonsters !== undefined) {
    return rulesLimit;
  }
  const { cols } = getMapGridDims(world?.map);
  const baseLimit = cols >= 7 ? Math.max(44, rulesLimit) : rulesLimit;
  const activeVillages = countActiveVillagesForSlimeFields(world);
  return baseLimit + activeVillages * SLIME_FIELD_TARGET_MAX;
}

/**
 * v0.40.7: Fonte única de verdade para unicidade natural do Rei Slime
 * (verifica superfície em `world.monsters` e salas ativas de `world.dungeonRuns`).
 */
export function isKingSlimeAliveAnywhere(world: WorldState): boolean {
  if (
    (world.monsters ?? []).some(
      (m) => m.species === 'king_slime' && m.state !== 'dead' && m.hp > 0
    )
  ) {
    return true;
  }
  if (
    (world.dungeonRuns ?? []).some((r) =>
      (r.roomMonsters ?? []).some((rm) => rm.species === 'king_slime' && rm.hp > 0)
    )
  ) {
    return true;
  }
  return false;
}

export function isKingSlimeNaturalSpawnEligible(world: WorldState): boolean {
  if (isKingSlimeAliveAnywhere(world)) return false;
  const cooldownUntil = world.kingSlimeCooldownUntilDay ?? 0;
  return world.time.totalDays >= cooldownUntil;
}

export function registerKingSlimeDefeatCooldown(
  world: WorldState,
  originVillageId?: string | null
): void {
  world.kingSlimeCooldownUntilDay = world.time.totalDays + KING_SLIME_COOLDOWN_DAYS;
  if (originVillageId && world.slimeFields?.[originVillageId]) {
    world.slimeFields[originVillageId].kills = Math.floor(
      Math.max(0, world.slimeFields[originVillageId].kills) / 2
    );
  }
}

interface MonsterCombatContribution {
  damage: number;
  effectiveHealed: number;
  lastSec: number;
}

const monsterCombatParticipants = new WeakMap<Monster, Map<string, MonsterCombatContribution>>();
const slimeFieldIdleThrottleAccum = new WeakMap<Monster, number>();

export function recordMonsterCombatDamage(
  world: WorldState,
  monster: Monster,
  attacker: Agent,
  damage: number
): void {
  if (!attacker.alive || attacker.species !== 'human' || damage <= 0) return;
  let map = monsterCombatParticipants.get(monster);
  if (!map) {
    map = new Map<string, MonsterCombatContribution>();
    monsterCombatParticipants.set(monster, map);
  }
  const nowSec = world.elapsedRealSeconds ?? 0;
  const prev = map.get(attacker.id) ?? { damage: 0, effectiveHealed: 0, lastSec: nowSec };
  prev.damage += damage;
  prev.lastSec = nowSec;
  map.set(attacker.id, prev);
}

/**
 * Registra cura efetiva aplicada a um combatente que atingiu um monstro nos últimos 15s,
 * habilitando participação legítima no XP em grupo.
 */
export function recordMonsterCombatHeal(
  world: WorldState,
  healer: Agent,
  patient: Agent,
  effectiveHealed: number
): void {
  if (!healer.alive || healer.species !== 'human' || patient.species !== 'human' || effectiveHealed <= 0) {
    return;
  }
  const monsters = world.monsters;
  if (!Array.isArray(monsters) || monsters.length === 0) return;
  const nowSec = world.elapsedRealSeconds ?? 0;
  for (let i = 0; i < monsters.length; i++) {
    const m = monsters[i];
    if (m.state === 'dead' || m.hp <= 0) continue;
    const map = monsterCombatParticipants.get(m);
    if (!map) continue;
    const patientEntry = map.get(patient.id);
    if (!patientEntry || patientEntry.damage <= 0 || nowSec - patientEntry.lastSec > 15) continue;
    const healerEntry = map.get(healer.id) ?? { damage: 0, effectiveHealed: 0, lastSec: nowSec };
    healerEntry.effectiveHealed += effectiveHealed;
    healerEntry.lastSec = nowSec;
    map.set(healer.id, healerEntry);
  }
}

export function resetMonsterCombatParticipants(monster: Monster): void {
  monsterCombatParticipants.delete(monster);
}

export function createMonsterEntity(
  id: string,
  species: MonsterSpecies,
  x: number,
  y: number,
  dungeonId: string | null,
  rng: () => number,
  statMultiplier = 1
): Monster {
  const spec = MONSTER_CATALOG[species];
  const mult = Math.max(0.5, Math.min(2.0, statMultiplier));
  const scaledHp = mult === 1 ? spec.maxHp : Math.max(6, Math.round(spec.maxHp * mult));
  const scaledAtk =
    mult === 1 ? spec.attackBonus : Math.max(0, Math.round(spec.attackBonus * (0.65 + mult * 0.35)));
  const scaledDmg = mult === 1 ? spec.damageBonus : Math.max(0, Math.round(spec.damageBonus * mult));

  return {
    id,
    species,
    name: spec.label,
    isBoss: spec.isBoss,
    dangerTier: spec.dangerTier,
    dungeonId,
    homeX: x,
    homeY: y,
    leashRadius: spec.leashRadius,
    x,
    y,
    vx: 0,
    vy: 0,
    facing: rng() > 0.5 ? 1 : -1,
    walkPhase: rng() * Math.PI * 2,
    state: 'idle',
    stateTimer: 1.5 + rng() * 3.0,
    targetPos: null,
    aggroTargetId: null,
    stats: { ...spec.stats },
    hp: scaledHp,
    maxHp: scaledHp,
    armorClass: spec.armorClass,
    attackBonus: scaledAtk,
    damageDie: spec.damageDie,
    damageBonus: scaledDmg,
    attackCooldownMax: spec.attackCooldown,
    combatCooldown: 0,
    attackAnimTimer: 0,
    hitAnimTimer: 0,
    attackCount: 0,
    regenTimer: 0,
    fireSuppressedTimer: 0,
    fadeTimer: 0,
    feedingCorpseId: null,
    feedingTimer: 0,
    summonedById: null,
    ...(PREDATOR_HUNGER_SPECIES.has(species)
      ? { hunger: Math.round(18 + rng() * 24) }
      : {}),
  };
}

interface DungeonBlueprint {
  col: number;
  row: number;
  kind: DungeonKind;
  name: string;
  biomeTheme: ChunkBiomeRegion['theme'];
  species: MonsterSpecies;
  count: number;
  isBossLair: boolean;
  minVillageDist: number;
  preferredRelX: number;
  preferredRelY: number;
  theme?: DungeonTheme;
  isInfinitePortal?: boolean;
  dangerTierOverride?: 1 | 2 | 3 | 4;
}

function resolveChunkCoordsByBiome(
  world: WorldState,
  theme: ChunkBiomeRegion['theme'],
  occurrenceIndex: number,
  fallbackCol: number,
  fallbackRow: number,
  preferOuterRing = false
): { col: number; row: number } {
  const { cols, rows } = getMapGridDims(world.map);
  const center = getCenterChunk(world.map);
  const matches = (world.map.chunks ?? [])
    .filter((c) => !(c.col === center.col && c.row === center.row) && c.theme === theme)
    .sort((a, b) => a.row - b.row || a.col - b.col);
  if (matches.length > 0) {
    if (preferOuterRing && cols >= 5) {
      const outer = matches.filter(
        (c) => c.col === 0 || c.col === cols - 1 || c.row === 0 || c.row === rows - 1
      );
      if (outer.length > 0) {
        const picked = outer[occurrenceIndex % outer.length];
        return { col: picked.col, row: picked.row };
      }
    }
    const picked = matches[occurrenceIndex % matches.length];
    return { col: picked.col, row: picked.row };
  }
  return {
    col: Math.max(0, Math.min(cols - 1, fallbackCol)),
    row: Math.max(0, Math.min(rows - 1, fallbackRow)),
  };
}

/**
 * v0.27.0a (Passo 6C): Divisão Superfície vs. Subsolo.
 * - 4 Portais Temáticos Infinitos (sem Chefes/Trolls/Elites soltos na superfície; tudo ocorre dentro das salas instanciadas).
 * - 2 Covis Rasos T1 de Fauna na superfície (`Toca da Matilha` com Lobo / Lobo Alfa opcional e `Ruínas da Planície` com Slime).
 */
const PERIPHERAL_DUNGEON_BLUEPRINTS: DungeonBlueprint[] = [
  {
    col: 2,
    row: 1,
    kind: 'cave',
    name: 'Toca das Aranhas',
    biomeTheme: 'whispering_woods',
    species: 'spider',
    count: 0,
    isBossLair: false,
    minVillageDist: 1080,
    preferredRelX: 0.36,
    preferredRelY: 0.54,
    theme: 'spider_den',
    isInfinitePortal: true,
    dangerTierOverride: 2,
  },
  {
    col: 0,
    row: 1,
    kind: 'ruins',
    name: 'Cripta Amaldiçoada',
    biomeTheme: 'rocky_ridges',
    species: 'skeleton',
    count: 0,
    isBossLair: false,
    minVillageDist: 1080,
    preferredRelX: 0.62,
    preferredRelY: 0.48,
    theme: 'cursed_crypt',
    isInfinitePortal: true,
    dangerTierOverride: 2,
  },
  {
    col: 0,
    row: 0,
    kind: 'cave',
    name: 'Caverna Vulcânica',
    biomeTheme: 'northern_mountains',
    species: 'dragon',
    count: 0,
    isBossLair: false,
    minVillageDist: 1420,
    preferredRelX: 0.54,
    preferredRelY: 0.62,
    theme: 'volcanic_cavern',
    isInfinitePortal: true,
    dangerTierOverride: 3,
  },
  {
    col: 0,
    row: 2,
    kind: 'cave',
    name: 'Fosso Tóxico',
    biomeTheme: 'sunken_marshes',
    species: 'troll',
    count: 0,
    isBossLair: false,
    minVillageDist: 1220,
    preferredRelX: 0.6,
    preferredRelY: 0.44,
    theme: 'toxic_pit',
    isInfinitePortal: true,
    dangerTierOverride: 3,
  },
  {
    col: 1,
    row: 0,
    kind: 'cave',
    name: 'Toca da Matilha',
    biomeTheme: 'pine_highlands',
    species: 'wolf',
    count: 2,
    isBossLair: false,
    minVillageDist: 1050,
    preferredRelX: 0.45,
    preferredRelY: 0.62,
    isInfinitePortal: false,
    dangerTierOverride: 1,
  },
  {
    col: 2,
    row: 2,
    kind: 'ruins',
    name: 'Ruínas da Planície',
    biomeTheme: 'beast_plains',
    species: 'slime',
    count: 2,
    isBossLair: false,
    minVillageDist: 980,
    preferredRelX: 0.38,
    preferredRelY: 0.42,
    isInfinitePortal: false,
    dangerTierOverride: 1,
  },
];

/**
 * Encontra um ponto seco e seguro em um chunk periférico (jamais no Chunk Central 1,1),
 * respeitando `!isPointInWater` (fundamental no arquétipo Ilha Verde) e distância mínima da aldeia.
 */
export function findDryPeripheralSpotInChunk(
  world: WorldState,
  col: number,
  row: number,
  preferredRelX: number,
  preferredRelY: number,
  minVillageDist: number,
  existingDungeons: DungeonSite[],
  rng: () => number,
  options?: { avoidTradeRoadHalfWidth?: number }
): { x: number; y: number } | null {
  const center = getCenterChunk(world.map);
  if (col === center.col && row === center.row) return null;

  const villages = world.villages ?? [];
  const chunkLeft = col * CHUNK_WIDTH;
  const chunkTop = row * CHUNK_HEIGHT;
  const minY = row === 0 ? MOUNTAIN_BAND_Y + 135 : chunkTop + 150;
  const maxY = Math.min(world.map.height - 170, chunkTop + CHUNK_HEIGHT - 150);
  const minX = Math.max(170, chunkLeft + 150);
  const maxX = Math.min(world.map.width - 170, chunkLeft + CHUNK_WIDTH - 150);

  const isSpotValid = (x: number, y: number, strictDist: boolean): boolean => {
    if (x < minX || x > maxX || y < minY || y > maxY) return false;
    if (isPointInAnyVillageChunk(world, x, y, 70)) return false;
    const distThreshold = strictDist ? minVillageDist : VILLAGE_MONSTER_SAFE_RADIUS;
    if (villages.length > 0) {
      for (const v of villages) {
        if (Math.hypot(x - v.centerX, y - v.centerY) < distThreshold) return false;
      }
    } else if (Math.hypot(x - world.map.width * 0.5, y - world.map.height * 0.5) < distThreshold) {
      return false;
    }
    if (isPointInWater(x, y, world.map, 85)) return false;
    if (isBridgeActive(world.map.bridge) && Math.hypot(x - world.map.bridge.x, y - world.map.bridge.y) < 180) {
      return false;
    }
    if (
      strictDist &&
      options?.avoidTradeRoadHalfWidth &&
      isPointNearTradeRoad(x, y, world.map.tradeRoad, options.avoidTradeRoadHalfWidth)
    ) {
      return false;
    }
    if (existingDungeons.some((d) => Math.hypot(d.x - x, d.y - y) < 380)) return false;

    return true;
  };

  // Passo 1: tenta perto do ponto preferencial do chunk
  const prefX = chunkLeft + CHUNK_WIDTH * preferredRelX;
  const prefY = Math.max(minY + 20, chunkTop + CHUNK_HEIGHT * preferredRelY);
  for (let attempt = 0; attempt < 26; attempt++) {
    const spread = attempt < 8 ? 220 : 540;
    const x = prefX + (rng() - 0.5) * spread;
    const y = prefY + (rng() - 0.5) * spread * 0.8;
    if (isSpotValid(x, y, true)) {
      return { x: Math.round(x), y: Math.round(y) };
    }
  }

  // Passo 2: varre o chunk inteiro (inclui borda interna seca na Ilha Verde)
  for (const strictDist of [true, false]) {
    for (let attempt = 0; attempt < 48; attempt++) {
      const x = minX + rng() * Math.max(40, maxX - minX);
      const y = minY + rng() * Math.max(40, maxY - minY);
      if (isSpotValid(x, y, strictDist)) {
        return { x: Math.round(x), y: Math.round(y) };
      }
    }
  }

  return null;
}

const PORTAL_ENTRY_GUARD_POOLS: Record<DungeonTheme, readonly MonsterSpecies[]> = {
  spider_den: ['spiderling', 'stirge'],
  cursed_crypt: ['skeleton', 'shadow'],
  volcanic_cavern: ['kobold', 'magmin'],
  toxic_pit: ['giant_leech', 'bullywug', 'mud_mephit'],
};

const PORTAL_THEME_COMMON_MATERIALS: Record<DungeonTheme, readonly BiomeMaterialId[]> = {
  spider_den: ['fiber', 'monsterPart'],
  cursed_crypt: ['ironOre', 'monsterPart'],
  volcanic_cavern: ['ironOre', 'granite'],
  toxic_pit: ['fiber', 'monsterPart'],
};

/**
 * v0.28.2: Spawna 1–2 guardas T1/T2 temáticos patrulhando a entrada de um Portal Infinito
 * com `leashRadius` curto (`175px`) para jamais invadir o vale central.
 */
export function spawnPortalEntryGuards(
  world: WorldState,
  dungeon: DungeonSite,
  rng: () => number
): Monster[] {
  if (!dungeon.isInfinitePortal) return [];
  if (!getWorldRules(world).portalEntryGuardsEnabled) return [];
  const theme: DungeonTheme = dungeon.theme ?? 'toxic_pit';
  const pool = PORTAL_ENTRY_GUARD_POOLS[theme] ?? PORTAL_ENTRY_GUARD_POOLS.toxic_pit;
  const count = rng() < 0.55 ? 2 : 1;
  const statMult = getWorldRules(world).monsterStatMultiplier;
  const spawned: Monster[] = [];

  for (let i = 0; i < count; i++) {
    const species = pool[Math.floor(rng() * pool.length)];
    const angle = (i / Math.max(1, count)) * Math.PI + 0.45;
    const dist = 54 + i * 24;
    let mx = dungeon.x + Math.cos(angle) * dist;
    let my = dungeon.y + Math.sin(angle) * dist * 0.68 + 26;
    if (isPointInWater(mx, my, world.map, 32) || isPointInAnyVillageChunk(world, mx, my, 40)) {
      mx = dungeon.x + (i === 0 ? -36 : 36);
      my = dungeon.y + 38;
    }
    const guard = createMonsterEntity(
      `mon_${world.nextId++}`,
      species,
      Math.round(mx),
      Math.round(my),
      dungeon.id,
      rng,
      statMult
    );
    guard.homeX = dungeon.x;
    guard.homeY = dungeon.y + 24;
    guard.leashRadius = 175;
    guard.isPortalGuard = true;
    spawned.push(guard);
  }
  return spawned;
}

function buildChestForDungeon(
  world: WorldState,
  x: number,
  y: number,
  dangerTier: 1 | 2 | 3 | 4,
  isBossLair: boolean,
  rng: () => number,
  isInfinitePortal = false
): DungeonSite['chest'] {
  const reducedPortalChest =
    isInfinitePortal && getWorldRules(world).reducedEntryChestEnabled;

  if (reducedPortalChest) {
    return {
      x: Math.round(x + 48),
      y: Math.round(y + 38),
      opened: false,
      coins: 6 + Math.floor(rng() * 13), // 6–18 moedas
      specialItem: null,
    };
  }

  const coins = isBossLair
    ? 40 + Math.floor(rng() * 32)
    : dangerTier === 3
      ? 24 + Math.floor(rng() * 18)
      : dangerTier === 2
        ? 14 + Math.floor(rng() * 12)
        : 10 + Math.floor(rng() * 8);

  const includeRelic = isBossLair || dangerTier >= 3 || (dangerTier === 2 && rng() < 0.55);
  const specialItem = includeRelic ? rollSpecialItem(world, rng) : null;

  return {
    x: Math.round(x + 48),
    y: Math.round(y + 38),
    opened: false,
    coins,
    specialItem,
  };
}

/**
 * v0.40.9: Busca 3 pontos secos espaçados (>= 36px) fora da água e fora de vilas para o trio Lobo Alfa + 2 escoltas.
 */
export function findAlphaWolfPackSpots(
  world: WorldState,
  centerX: number,
  centerY: number,
  rng: () => number
): [Vec2, Vec2, Vec2] | null {
  const chosen: Vec2[] = [];
  const isSpotValid = (x: number, y: number): boolean => {
    if (
      x < 96 ||
      x > world.map.width - 96 ||
      y < MOUNTAIN_BAND_Y + 48 ||
      y > world.map.height - 96
    ) {
      return false;
    }
    if (isPointInWater(x, y, world.map, 32)) return false;
    if (isPointInAnyVillageChunk(world, x, y, 40)) return false;
    for (let i = 0; i < chosen.length; i++) {
      if (Math.hypot(chosen[i].x - x, chosen[i].y - y) < 36) return false;
    }
    return true;
  };

  if (isSpotValid(Math.round(centerX), Math.round(centerY))) {
    chosen.push({ x: Math.round(centerX), y: Math.round(centerY) });
  }
  const radii = [48, 84, 128, 176];
  for (let ri = 0; ri < radii.length && chosen.length < 3; ri++) {
    const r = radii[ri];
    const baseAngle = rng() * Math.PI * 2;
    const steps = 12;
    for (let ai = 0; ai < steps && chosen.length < 3; ai++) {
      const ang = baseAngle + (ai / steps) * Math.PI * 2;
      const px = Math.round(centerX + Math.cos(ang) * r);
      const py = Math.round(centerY + Math.sin(ang) * r * 0.85);
      if (isSpotValid(px, py)) {
        chosen.push({ x: px, y: py });
      }
    }
  }
  if (chosen.length < 3) return null;
  return [chosen[0], chosen[1], chosen[2]];
}

/**
 * v0.40.9: Invoca o trio completo (1 Lobo Alfa + 2 lobos escoltas com escortLeaderId) exigindo
 * 3 slots livres e 3 posições secas válidas antes de criar qualquer entidade.
 */
export function spawnAlphaWolfPack(
  world: WorldState,
  centerX: number,
  centerY: number,
  dungeonId: string | null,
  rng: () => number
): Monster[] | null {
  const aliveMonsters = (world.monsters ?? []).filter((m) => m.state !== 'dead' && m.hp > 0).length;
  const maxAllowed = Math.min(getMaxGlobalMonsters(world), EMERGENCY_MAX_ALIVE_MONSTERS);
  if (aliveMonsters + 3 > maxAllowed) return null;
  const spots = findAlphaWolfPackSpots(world, centerX, centerY, rng);
  if (!spots) return null;

  const statMult = getWorldRules(world).monsterStatMultiplier;
  const alpha = createMonsterEntity(
    `mon_${world.nextId++}`,
    'alpha_wolf',
    spots[0].x,
    spots[0].y,
    dungeonId,
    rng,
    statMult
  );
  alpha.homeX = Math.round(centerX);
  alpha.homeY = Math.round(centerY);
  alpha.howlCooldown = 0;
  alpha.howlActiveTimer = 0;

  const escorts: Monster[] = [];
  for (let i = 1; i <= 2; i++) {
    const wolf = createMonsterEntity(
      `mon_${world.nextId++}`,
      'wolf',
      spots[i].x,
      spots[i].y,
      dungeonId,
      rng,
      statMult
    );
    wolf.homeX = Math.round(centerX);
    wolf.homeY = Math.round(centerY);
    wolf.escortLeaderId = alpha.id;
    wolf.howlActiveTimer = 0;
    escorts.push(wolf);
  }
  return [alpha, ...escorts];
}

function isLichMinionMonster(m: Monster, lichIds: Set<string>): boolean {
  if (!m.summonedById) return false;
  if (lichIds.has(m.summonedById)) return true;
  if (m.targetVillageId && (m.species === 'skeleton' || m.species === 'zombie')) return true;
  return m.summonedById.startsWith('boss_lich_');
}

function getLivingLichIds(world: WorldState): Set<string> {
  const ids = new Set<string>();
  for (const m of world.monsters ?? []) {
    if (m.species === 'lich') {
      ids.add(m.id);
    }
  }
  return ids;
}

function countAliveLichMinionsWorldwide(world: WorldState): number {
  const lichIds = getLivingLichIds(world);
  let count = 0;
  for (const m of world.monsters ?? []) {
    if (m.state === 'dead' || m.hp <= 0) continue;
    if (isLichMinionMonster(m, lichIds)) count++;
  }
  return count;
}

function getAvailableGlobalLichMinionSlots(world: WorldState): number {
  const aliveAll = (world.monsters ?? []).filter((m) => m.state !== 'dead' && m.hp > 0).length;
  const emergencyLeft = Math.max(0, EMERGENCY_MAX_ALIVE_MONSTERS - aliveAll);
  const lichCapLeft = Math.max(0, MAX_GLOBAL_LICH_MINIONS - countAliveLichMinionsWorldwide(world));
  return Math.min(emergencyLeft, lichCapLeft);
}

/**
 * v0.40.9: Ponteiro somente leitura de resumo para UI/orações/crônicas.
 * NUNCA governa ondas, marcha ou bloqueio de novos Liches.
 */
export function syncActiveBossThreatPointer(world: WorldState): void {
  const monsters = world.monsters ?? [];
  const livingLiches = monsters
    .filter((m) => m.species === 'lich' && m.state !== 'dead' && m.hp > 0)
    .sort((a, b) => a.id.localeCompare(b.id));

  if (livingLiches.length > 0) {
    const existingId = world.activeBossThreat?.bossId;
    const primary =
      livingLiches.find((l) => l.id === existingId) ?? livingLiches[0];
    const spawnedDay = primary.lichSpawnedDay ?? primary.lichLastWaveDay ?? world.time.totalDays;
    const lastWaveDay = primary.lichLastWaveDay ?? spawnedDay;
    const daysActive = world.time.totalDays - spawnedDay;
    const minionIds = monsters
      .filter((m) => m.summonedById === primary.id && m.state !== 'dead' && m.hp > 0)
      .map((m) => m.id);
    const { cols, rows } = getMapGridDims(world.map);
    const chunkX = Math.max(0, Math.min(cols - 1, Math.floor(primary.homeX / CHUNK_WIDTH)));
    const chunkY = Math.max(0, Math.min(rows - 1, Math.floor(primary.homeY / CHUNK_HEIGHT)));
    world.activeBossThreat = {
      bossId: primary.id,
      species: 'lich',
      chunkX,
      chunkY,
      riftX: Math.round(primary.homeX),
      riftY: Math.round(primary.homeY),
      spawnedDay,
      minionIds,
      state: daysActive >= LICH_MARCH_DAYS ? 'marching' : 'rift',
      lastWaveDay,
    };
    return;
  }

  if (world.activeBossThreat && world.activeBossThreat.species === 'lich') {
    world.activeBossThreat.state = 'defeated';
    world.activeBossThreat.minionIds = [];
  }
}

function getLivingAlphaLeaderInRange(
  world: WorldState,
  wolf: Monster,
  radius: number
): Monster | null {
  if (!wolf.escortLeaderId) return null;
  const leader = (world.monsters ?? []).find(
    (other) =>
      other.id === wolf.escortLeaderId &&
      other.species === 'alpha_wolf' &&
      other.state !== 'dead' &&
      other.hp > 0
  );
  if (!leader) return null;
  return Math.hypot(leader.x - wolf.x, leader.y - wolf.y) <= radius ? leader : null;
}

function hasLivingBoundEscortInRange(
  world: WorldState,
  alpha: Monster,
  radius: number
): boolean {
  return (world.monsters ?? []).some(
    (other) =>
      other.id !== alpha.id &&
      other.escortLeaderId === alpha.id &&
      other.state !== 'dead' &&
      other.hp > 0 &&
      Math.hypot(other.x - alpha.x, other.y - alpha.y) <= radius
  );
}

function spawnGuardiansForDungeon(
  world: WorldState,
  dungeon: DungeonSite,
  rng: () => number
): Monster[] {
  if (dungeon.isInfinitePortal || dungeon.guardianCount <= 0) {
    return [];
  }
  if (dungeon.guardianSpecies === 'alpha_wolf') {
    const pack = spawnAlphaWolfPack(world, dungeon.x, dungeon.y + 24, dungeon.id, rng);
    return pack ?? [];
  }
  const spawned: Monster[] = [];
  for (let i = 0; i < dungeon.guardianCount; i++) {
    const angle = (i / Math.max(1, dungeon.guardianCount)) * Math.PI * 2 + 0.65;
    const dist = dungeon.isBossLair ? 56 : 64 + i * 24;
    let mx = dungeon.x + Math.cos(angle) * dist;
    let my = dungeon.y + Math.sin(angle) * dist * 0.72 + 24;
    if (isPointInWater(mx, my, world.map, 32) || isPointInAnyVillageChunk(world, mx, my, 40)) {
      mx = dungeon.x;
      my = dungeon.y + 34;
    }
    const monster = createMonsterEntity(
      `mon_${world.nextId++}`,
      dungeon.guardianSpecies,
      Math.round(mx),
      Math.round(my),
      dungeon.id,
      rng,
      getWorldRules(world).monsterStatMultiplier
    );
    monster.homeX = dungeon.x;
    monster.homeY = dungeon.y + 18;
    spawned.push(monster);
  }
  return spawned;
}

/**
 * Remove ou realoca recursos, adereços, dungeons e entidades que tenham ficado submersos
 * na água (ou dentro da margem de segurança costeira), inclusive em saves legados.
 */
export function sanitizeSubmergedWorldEntities(
  world: WorldState,
  providedRng?: () => number
): boolean {
  let mutated = false;
  const rng = providedRng ?? createRng((world.seed ^ 0x4b71a29d) >>> 0);

  const validResources = world.resources.filter(
    (r) => !isPointInWater(r.x, r.y, world.map, 32)
  );
  if (validResources.length !== world.resources.length) {
    world.resources = validResources;
    mutated = true;
  }

  const validDecor = world.map.decor.filter((d) => {
    if (d.kind === 'lily') {
      return !isPointOutsideIsland(d.x, d.y, world.map, 16);
    }
    if (d.kind === 'reed') {
      return (
        !isPointOutsideIsland(d.x, d.y, world.map, 32) &&
        !isPointInLake(d.x, d.y, world.map.lakes, 14) &&
        !isPointInRiver(d.x, d.y, world.map.river, 0)
      );
    }
    return !isPointInWater(d.x, d.y, world.map, 32);
  });
  if (validDecor.length !== world.map.decor.length) {
    world.map.decor = validDecor;
    mutated = true;
  }

  if (Array.isArray(world.dungeons) && world.dungeons.length > 0) {
    const { cols, rows } = getMapGridDims(world.map);
    const keptDungeons: DungeonSite[] = [];
    const removedDungeonIds = new Set<string>();
    for (const d of world.dungeons) {
      if (!isPointInCentralChunk(d.x, d.y, 0, world.map) && isPointInWater(d.x, d.y, world.map, 36)) {
        const col = Math.max(0, Math.min(cols - 1, Math.floor(d.x / CHUNK_WIDTH)));
        const row = Math.max(0, Math.min(rows - 1, Math.floor(d.y / CHUNK_HEIGHT)));
        const spot = findDryPeripheralSpotInChunk(
          world,
          col,
          row,
          0.5,
          0.5,
          VILLAGE_MONSTER_SAFE_RADIUS,
          keptDungeons,
          rng
        );
        if (spot) {
          const dx = spot.x - d.x;
          const dy = spot.y - d.y;
          d.x = spot.x;
          d.y = spot.y;
          d.chest.x = Math.round(d.chest.x + dx);
          d.chest.y = Math.round(d.chest.y + dy);
          for (const m of world.monsters ?? []) {
            if (m.dungeonId === d.id) {
              m.homeX = d.x;
              m.homeY = d.y + 18;
              m.x += dx;
              m.y += dy;
              m.targetPos = null;
            }
          }
          keptDungeons.push(d);
        } else {
          removedDungeonIds.add(d.id);
        }
        mutated = true;
      } else {
        keptDungeons.push(d);
      }
    }
    if (removedDungeonIds.size > 0) {
      world.dungeons = keptDungeons;
      if (Array.isArray(world.monsters)) {
        world.monsters = world.monsters.filter(
          (m) => !m.dungeonId || !removedDungeonIds.has(m.dungeonId)
        );
      }
    }
  }

  const findNearbyDrySpot = (x: number, y: number, margin: number): { x: number; y: number } | null => {
    const nearestVillage =
      world.villages.length > 0
        ? world.villages.reduce((best, v) =>
            Math.hypot(x - v.centerX, y - v.centerY) < Math.hypot(x - best.centerX, y - best.centerY)
              ? v
              : best
          )
        : undefined;
    const center = world.map.islandCenter ?? {
      x: nearestVillage?.centerX ?? world.map.width * 0.5,
      y: nearestVillage?.centerY ?? world.map.height * 0.5,
    };
    const toCenterAngle = Math.atan2(center.y - y, center.x - x);
    for (const dist of [48, 96, 160, 240, 340]) {
      for (let k = 0; k < 8; k++) {
        const ang = toCenterAngle + (k === 0 ? 0 : ((k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * Math.PI) / 4);
        const nx = Math.max(84, Math.min(world.map.width - 84, x + Math.cos(ang) * dist));
        const ny = Math.max(MOUNTAIN_BAND_Y + 48, Math.min(world.map.height - 84, y + Math.sin(ang) * dist));
        if (!isPointInWater(nx, ny, world.map, margin)) {
          return { x: Math.round(nx), y: Math.round(ny) };
        }
      }
    }
    return null;
  };

  if (Array.isArray(world.animals) && world.animals.length > 0) {
    const validAnimals: Animal[] = [];
    for (const an of world.animals) {
      if (
        an.state !== 'dead' &&
        isPointInWater(an.x, an.y, world.map, 20) &&
        !isPointOnBridge(an.x, an.y, world.map.bridge)
      ) {
        const dry = findNearbyDrySpot(an.x, an.y, 34);
        if (dry) {
          an.x = dry.x;
          an.y = dry.y;
          an.targetPos = null;
          validAnimals.push(an);
        }
        mutated = true;
      } else {
        validAnimals.push(an);
      }
    }
    world.animals = validAnimals;
  }

  if (Array.isArray(world.monsters) && world.monsters.length > 0) {
    const validMonsters: Monster[] = [];
    for (const m of world.monsters) {
      if (
        m.state !== 'dead' &&
        isPointInWater(m.x, m.y, world.map, 20) &&
        !isPointOnBridge(m.x, m.y, world.map.bridge)
      ) {
        const dry = findNearbyDrySpot(m.x, m.y, 34);
        if (dry) {
          m.x = dry.x;
          m.y = dry.y;
          if (isPointInWater(m.homeX, m.homeY, world.map, 24)) {
            m.homeX = dry.x;
            m.homeY = dry.y;
          }
          m.targetPos = null;
          validMonsters.push(m);
        }
        mutated = true;
      } else {
        validMonsters.push(m);
      }
    }
    world.monsters = validMonsters;
  }

  if (Array.isArray(world.structures) && world.structures.length > 0) {
    const validStructures = world.structures.filter((s) => {
      if (isPointInCentralChunk(s.x, s.y, 0, world.map)) return true;
      if (isPointOnBridge(s.x, s.y, world.map.bridge)) return true;
      if (!isPointInWater(s.x, s.y, world.map, 28)) return true;
      const dry = findNearbyDrySpot(s.x, s.y, 34);
      if (dry) {
        s.x = dry.x;
        s.y = dry.y;
        mutated = true;
        return true;
      }
      mutated = true;
      return false;
    });
    world.structures = validStructures;
  }

  return mutated;
}

/**
 * Hidratação idempotente dos 8 chunks periféricos (jamais altera o Chunk Central 1,1):
 * 1. Em saves antigos 1×1→3×3 (chunks periféricos vazios), repovoa vegetação, rochas e fauna.
 * 2. Em saves v0.18.x (já 3×3 mas sem `tree_swamp`), converte árvores do Pântano (0,2) para `'swamp'`.
 * 3. Gera as 7 Dungeons periféricas com baús e monstros guardiões + patrulheiros Tier 1–2 nas bordas.
 */
export function hydratePeripheralWorld(world: WorldState, providedRng?: () => number): boolean {
  const rng = providedRng ?? createRng((world.seed ^ 0x190a4f13) >>> 0);
  let mutated = false;

  if (!Array.isArray(world.monsters)) {
    world.monsters = [];
    mutated = true;
  }
  if (!Array.isArray(world.dungeons)) {
    world.dungeons = [];
    mutated = true;
  }
  if (!world.deepestFloorByTheme) {
    world.deepestFloorByTheme = {
      spider_den: 0,
      cursed_crypt: 0,
      volcanic_cavern: 0,
      toxic_pit: 0,
    };
    mutated = true;
  }
  if (!world.highestVisitedFloorByTheme) {
    world.highestVisitedFloorByTheme = {
      spider_den: world.deepestFloorByTheme.spider_den ?? 0,
      cursed_crypt: world.deepestFloorByTheme.cursed_crypt ?? 0,
      volcanic_cavern: world.deepestFloorByTheme.volcanic_cavern ?? 0,
      toxic_pit: world.deepestFloorByTheme.toxic_pit ?? 0,
    };
    mutated = true;
  }
  if (!Array.isArray(world.dungeonRuns)) {
    world.dungeonRuns = [];
    mutated = true;
  }
  if (!Array.isArray(world.lootPouches)) {
    world.lootPouches = [];
    mutated = true;
  }

  if (sanitizeSubmergedWorldEntities(world, rng)) {
    mutated = true;
  }

  // 1. Repovoa recursos/fauna em chunks periféricos vazios (saves legados 1×1 -> 3×3 / 5×5)
  const { cols, rows } = getMapGridDims(world.map);
  const centerChunk = getCenterChunk(world.map);
  const chunks = world.map.chunks ?? [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (col === centerChunk.col && row === centerChunk.row) continue; // Santuário central 100% intocado

      const cLeft = col * CHUNK_WIDTH;
      const cRight = cLeft + CHUNK_WIDTH;
      const cTop = row * CHUNK_HEIGHT;
      const cBottom = cTop + CHUNK_HEIGHT;
      const theme =
        chunks.find((c) => c.col === col && c.row === row)?.theme ??
        (col === 0 && row === 2
          ? 'sunken_marshes'
          : row === 0
            ? 'northern_mountains'
            : 'beast_plains');

      const chunkResources = world.resources.filter(
        (r) => r.x >= cLeft && r.x < cRight && r.y >= cTop && r.y < cBottom
      );

      if (chunkResources.length < 8) {
        const targetTrees =
          theme === 'whispering_woods'
            ? 34
            : theme === 'sunken_marshes' || theme === 'pine_highlands'
              ? 28
              : 20;
        let added = 0;
        for (let tries = 0; tries < 220 && added < targetTrees; tries++) {
          const x = cLeft + 110 + rng() * (CHUNK_WIDTH - 220);
          const y =
            Math.max(row === 0 ? MOUNTAIN_BAND_Y + 60 : cTop + 90, cTop + 90) +
            rng() * (CHUNK_HEIGHT - (row === 0 ? MOUNTAIN_BAND_Y + 140 : 180));
          if (isPointInWater(x, y, world.map, 46)) continue;
          if (
            world.resources.some(
              (r) => (r.x - x) * (r.x - x) + (r.y - y) * (r.y - y) < 68 * 68
            )
          ) {
            continue;
          }
          const variant = pickBiomeTreeVariant(theme, x, y, rng, world.map);
          world.resources.push(
            makeTreeNode(`res_${world.nextId++}`, variant, x, y, 0.88 + rng() * 0.34, rng)
          );
          markResourceSpatialIndexDirty(world.resources);
          added++;
          mutated = true;
        }

        // Alguns arbustos e rochas temáticas no chunk recém-povoado (restritos ao interior do chunk e com espaçamento mínimo)
        const minFillY = Math.max(row === 0 ? MOUNTAIN_BAND_Y + 80 : cTop + 130, cTop + 130);
        const maxFillY = cBottom - 130;
        if (maxFillY > minFillY) {
          let addedBushes = 0;
          for (let tries = 0; tries < 40 && addedBushes < 5; tries++) {
            const bx = cLeft + 150 + rng() * (CHUNK_WIDTH - 300);
            const by = minFillY + rng() * (maxFillY - minFillY);
            if (isPointInWater(bx, by, world.map, 38)) continue;
            if (
              world.resources.some(
                (r) => (r.x - bx) * (r.x - bx) + (r.y - by) * (r.y - by) < 52 * 52
              )
            ) {
              continue;
            }
            if (
              world.structures.some(
                (s) => (s.x - bx) * (s.x - bx) + (s.y - by) * (s.y - by) < 62 * 62
              )
            ) {
              continue;
            }
            if (
              world.dungeons.some(
                (d) => (d.x - bx) * (d.x - bx) + (d.y - by) * (d.y - by) < 72 * 72
              )
            ) {
              continue;
            }
            world.resources.push(
              makeBerryBushNode(`res_${world.nextId++}`, bx, by, 0.9 + rng() * 0.25, 4, rng)
            );
            markResourceSpatialIndexDirty(world.resources);
            addedBushes++;
            mutated = true;
          }

          const rockGoal =
            theme === 'northern_mountains' || theme === 'rocky_ridges' ? 10 : 5;
          let addedRocks = 0;
          for (let tries = 0; tries < 60 && addedRocks < rockGoal; tries++) {
            const rx = cLeft + 150 + rng() * (CHUNK_WIDTH - 300);
            const ry = minFillY + rng() * (maxFillY - minFillY);
            if (isPointInWater(rx, ry, world.map, 36)) continue;
            if (
              world.resources.some(
                (r) => (r.x - rx) * (r.x - rx) + (r.y - ry) * (r.y - ry) < 48 * 48
              )
            ) {
              continue;
            }
            if (
              world.map.decor.some(
                (d) =>
                  (d.kind === 'rock' ||
                    d.kind === 'coastal_rock' ||
                    d.kind === 'alpine_boulder' ||
                    d.kind === 'ruins_pillar' ||
                    d.kind === 'ancient_waystone' ||
                    d.kind === 'broken_statue') &&
                  (d.x - rx) * (d.x - rx) + (d.y - ry) * (d.y - ry) < 48 * 48
              )
            ) {
              continue;
            }
            world.map.decor.push({
              x: rx,
              y: ry,
              kind: 'rock',
              color: '#938E82',
              scale: 0.84 + rng() * 0.4,
              flipX: rng() > 0.5 ? 1 : -1,
            });
            addedRocks++;
            mutated = true;
          }
        }

        // Fauna periférica por bioma se o chunk não tiver nenhum animal (orçamento neutro)
        const chunkAnimals = world.animals.filter(
          (a) => a.x >= cLeft && a.x < cRight && a.y >= cTop && a.y < cBottom
        );
        if (chunkAnimals.length === 0) {
          const speciesPool: Animal['species'][] =
            theme === 'northern_mountains' || theme === 'rocky_ridges'
              ? ['goat', 'goat', 'deer']
              : theme === 'pine_highlands'
                ? ['elk', 'goat', 'boar']
                : theme === 'whispering_woods' || theme === 'ancient_wilds'
                  ? ['elk', 'pheasant', 'boar']
                  : theme === 'sunken_marshes' || theme === 'south_coast'
                    ? ['duck', 'duck', 'rabbit']
                    : ['deer', 'pheasant', 'rabbit'];
          for (let ai = 0; ai < 2; ai++) {
            const ax = cLeft + 300 + rng() * (CHUNK_WIDTH - 600);
            const ay = Math.max(MOUNTAIN_BAND_Y + 120, cTop + 200) + rng() * (CHUNK_HEIGHT - 420);
            const sp = speciesPool[(col + row + ai) % speciesPool.length];
            if (isPointInWater(ax, ay, world.map, sp === 'duck' ? 16 : 48)) continue;
            const maxHp =
              sp === 'bear'
                ? 55
                : sp === 'elk'
                  ? 34
                  : sp === 'boar'
                    ? 30
                    : sp === 'goat'
                      ? 18
                      : sp === 'duck' || sp === 'pheasant'
                        ? 6
                        : sp === 'rabbit'
                          ? 7
                          : 20;
            const ac = sp === 'bear' ? 12 : sp === 'rabbit' || sp === 'duck' || sp === 'pheasant' ? 10 : 11;
            const coat =
              sp === 'bear'
                ? '#4A3426'
                : sp === 'elk'
                  ? '#7D5B3E'
                  : sp === 'goat'
                    ? '#D8D0C0'
                    : sp === 'duck'
                      ? '#3B6E4C'
                      : sp === 'pheasant'
                        ? '#9E532E'
                        : sp === 'boar'
                          ? '#5D4432'
                          : sp === 'rabbit'
                            ? '#C29A70'
                            : '#AE7549';
            world.animals.push({
              id: `ani_${world.nextId++}`,
              species: sp,
              x: ax,
              y: ay,
              vx: 0,
              vy: 0,
              facing: rng() > 0.5 ? 1 : -1,
              walkPhase: rng() * Math.PI * 2,
              state: 'grazing',
              stateTimer: 2 + rng() * 3,
              targetPos: null,
              health: maxHp,
              maxHealth: maxHp,
              armorClass: ac,
              combatCooldown: 0,
              aggroTargetId: null,
              chargeTimer: 0,
              hitAnimTimer: 0,
              hasAntlers: sp === 'elk' || (sp === 'deer' && rng() > 0.5),
              scale: 0.94 + rng() * 0.16,
              coatColor: coat,
              fadeTimer: 0,
            });
            mutated = true;
          }
        }
      } else {
        // Saves v0.18.x–v0.19.5 já possuem árvores periféricas, mas podem não ter variantes de bioma novas
        const chunkTrees = chunkResources.filter(
          (r) => r.kind === 'tree' && !isPointInCentralChunk(r.x, r.y, 0, world.map)
        );
        if (theme === 'sunken_marshes') {
          const swampTrees = chunkTrees.filter((r) => r.variant === 'swamp');
          if (swampTrees.length === 0) {
            for (const r of chunkTrees) {
              if (rng() < 0.62) {
                r.variant = 'swamp';
                mutated = true;
              }
            }
          }
        }
        const needsAmber =
          (theme === 'whispering_woods' ||
            theme === 'beast_plains' ||
            theme === 'south_coast' ||
            theme === 'rocky_ridges') &&
          !chunkTrees.some((r) => r.variant === 'amber');
        if (needsAmber) {
          const amberShare =
            theme === 'whispering_woods' ? 0.42 : theme === 'rocky_ridges' ? 0.22 : 0.26;
          for (const r of chunkTrees) {
            if (r.variant === 'swamp') continue;
            if (rng() < amberShare) {
              r.variant = 'amber';
              mutated = true;
            }
          }
        }
        const needsAsh =
          (theme === 'rocky_ridges' ||
            theme === 'sunken_marshes' ||
            theme === 'northern_mountains' ||
            theme === 'pine_highlands') &&
          !chunkTrees.some((r) => r.variant === 'ash');
        if (needsAsh) {
          const ashShare =
            theme === 'rocky_ridges' ? 0.32 : theme === 'sunken_marshes' ? 0.24 : 0.16;
          for (const r of chunkTrees) {
            if (r.variant === 'swamp' || r.variant === 'amber') continue;
            if (rng() < ashShare) {
              r.variant = 'ash';
              mutated = true;
            }
          }
        }
      }
    }
  }

  // 2. Gera as Dungeons periféricas e seus monstros guardiões caso ainda não existam
  if (world.dungeons.length === 0) {
    const biomeOccurrence = new Map<ChunkBiomeRegion['theme'], number>();
    const activeBlueprints: DungeonBlueprint[] =
      cols >= 5
        ? [
            ...PERIPHERAL_DUNGEON_BLUEPRINTS,
            {
              col: cols - 1,
              row: 0,
              kind: 'ruins',
              name: 'Bastilha da Fronteira Norte',
              biomeTheme: 'northern_mountains',
              species: 'skeleton',
              count: 2,
              isBossLair: false,
              minVillageDist: 1650,
              preferredRelX: 0.48,
              preferredRelY: 0.56,
              isInfinitePortal: false,
              dangerTierOverride: 2,
            },
            {
              col: cols - 1,
              row: rows - 1,
              kind: 'cave',
              name: 'Gruta da Orla Distante',
              biomeTheme: 'south_coast',
              species: 'spider',
              count: 2,
              isBossLair: false,
              minVillageDist: 1650,
              preferredRelX: 0.52,
              preferredRelY: 0.46,
              isInfinitePortal: false,
              dangerTierOverride: 2,
            },
            ...(cols >= 7
              ? [
                  {
                    col: 0,
                    row: rows - 1,
                    kind: 'ruins' as const,
                    name: 'Bastião do Poente',
                    biomeTheme: 'sunken_marshes' as const,
                    species: 'skeleton' as const,
                    count: 2,
                    isBossLair: false,
                    minVillageDist: 2050,
                    preferredRelX: 0.46,
                    preferredRelY: 0.44,
                    isInfinitePortal: false,
                    dangerTierOverride: 2 as const,
                  },
                  {
                    col: cols - 1,
                    row: centerChunk.row,
                    kind: 'cave' as const,
                    name: 'Toca da Fronteira Leste',
                    biomeTheme: 'rocky_ridges' as const,
                    species: 'wolf' as const,
                    count: 2,
                    isBossLair: false,
                    minVillageDist: 2050,
                    preferredRelX: 0.55,
                    preferredRelY: 0.5,
                    isInfinitePortal: false,
                    dangerTierOverride: 2 as const,
                  },
                ]
              : []),
          ]
        : PERIPHERAL_DUNGEON_BLUEPRINTS;
    for (const bp of activeBlueprints) {
      const occ = biomeOccurrence.get(bp.biomeTheme) ?? 0;
      biomeOccurrence.set(bp.biomeTheme, occ + 1);
      const spec = MONSTER_CATALOG[bp.species];
      const preferOuterRing = cols >= 5 && ((bp.dangerTierOverride ?? spec.dangerTier) >= 3 || bp.minVillageDist >= 1500);
      const targetChunk = resolveChunkCoordsByBiome(
        world,
        bp.biomeTheme,
        occ,
        bp.col,
        bp.row,
        preferOuterRing
      );
      const avoidTradeRoadHalfWidth =
        spec.dangerTier >= 3 || bp.isBossLair ? 200 : undefined;
      let spot = findDryPeripheralSpotInChunk(
        world,
        targetChunk.col,
        targetChunk.row,
        bp.preferredRelX,
        bp.preferredRelY,
        bp.minVillageDist,
        world.dungeons,
        rng,
        { avoidTradeRoadHalfWidth }
      );

      // Fallback para Ilha Verde caso um chunk de canto fique 100% no oceano
      if (!spot) {
        const fallbackChunks: Array<[number, number]> =
          cols === 3 && rows === 3
            ? [
                [1, 0],
                [0, 1],
                [2, 1],
                [1, 2],
                [2, 2],
                [0, 2],
                [0, 0],
                [2, 0],
              ]
            : (() => {
                const list: Array<[number, number]> = [];
                for (let fr = 0; fr < rows; fr++) {
                  for (let fc = 0; fc < cols; fc++) {
                    if (fc === centerChunk.col && fr === centerChunk.row) continue;
                    list.push([fc, fr]);
                  }
                }
                list.sort(
                  (a, b) =>
                    Math.hypot(a[0] - centerChunk.col, a[1] - centerChunk.row) -
                    Math.hypot(b[0] - centerChunk.col, b[1] - centerChunk.row)
                );
                return list;
              })();
        for (const [fc, fr] of fallbackChunks) {
          spot = findDryPeripheralSpotInChunk(
            world,
            fc,
            fr,
            0.5,
            0.5,
            VILLAGE_MONSTER_SAFE_RADIUS,
            world.dungeons,
            rng,
            { avoidTradeRoadHalfWidth }
          );
          if (spot) break;
        }
      }

      if (!spot) continue;
      const effectiveTier = bp.dangerTierOverride ?? spec.dangerTier;
      const respawnAfterDays = bp.isInfinitePortal
        ? 18 + Math.floor(rng() * 8) // ciclo de metadado T2/T3 dos Portais Profundos (18–25 dias)
        : bp.isBossLair
          ? 30 + Math.floor(rng() * 11) // 30–40 dias (~1 ano simulado)
          : 10 + Math.floor(rng() * 5); // 10–14 dias (covis T1 rasos)

      const actualCol = Math.max(0, Math.min(cols - 1, Math.floor(spot.x / CHUNK_WIDTH)));
      const actualRow = Math.max(0, Math.min(rows - 1, Math.floor(spot.y / CHUNK_HEIGHT)));
      const biome = getChunkBiomeAt(spot.x, spot.y, world.map)?.theme ?? bp.biomeTheme;

      const dungeon: DungeonSite = {
        id: `dng_${world.nextId++}`,
        kind: bp.kind,
        name: bp.name,
        biomeTheme: biome,
        chunkCol: actualCol,
        chunkRow: actualRow,
        dangerTier: effectiveTier,
        isBossLair: bp.isBossLair,
        guardianSpecies: bp.species,
        guardianCount: bp.isInfinitePortal ? 0 : bp.count,
        x: spot.x,
        y: spot.y,
        state: 'active',
        clearedDay: null,
        respawnAfterDays,
        chest: buildChestForDungeon(
          world,
          spot.x,
          spot.y,
          effectiveTier,
          bp.isBossLair,
          rng,
          Boolean(bp.isInfinitePortal)
        ),
        ...(bp.theme ? { theme: bp.theme } : {}),
        isInfinitePortal: Boolean(bp.isInfinitePortal),
        activeRunId: null,
      };

      world.dungeons.push(dungeon);
      mutated = true;
      if (dungeon.isInfinitePortal) {
        const entryGuards = spawnPortalEntryGuards(world, dungeon, rng);
        world.monsters.push(...entryGuards);
      } else if (dungeon.guardianCount > 0) {
        const guardians = spawnGuardiansForDungeon(world, dungeon, rng);
        world.monsters.push(...guardians);
      }
    }

  }

  // 3. Patrulhas errantes Tier 1–2 (Slimes, Lobos, Aranhas e Esqueletos — individuais e duplas)
  // espalhadas pelos 8 chunks periféricos respeitando teto global e mantendo (1,1) 100% livre (v0.19.5)
  const existingRoamers = world.monsters.filter(
    (m) => m.state !== 'dead' && !m.dungeonId && !m.slimeFieldVillageId
  );
  const maxRoamers = getMaxRoamingMonsters(world);
  if (existingRoamers.length < 6) {
    const addedRoamers = populateRoamingTier12Patrols(world, rng, maxRoamers);
    if (addedRoamers > 0) mutated = true;
  }

  // 3a. Acampamento Goblin periférico (v0.19.5 — idempotente para novos mundos e saves antigos)
  if (hydrateGoblinCamps(world, rng)) {
    mutated = true;
  }

  // 3b. Campos de Slimes dedicados por vila ativa (orçamento próprio fora de MAX_ROAMING_MONSTERS;
  // RNG determinístico isolado para preservar posições de acampamentos/biomas em seeds existentes)
  const hadSlimeFields = Boolean(world.slimeFields);
  const prevSlimeFieldKeys = world.slimeFields ? Object.keys(world.slimeFields).length : 0;
  const spawnedSlimes = ensureSlimeFields(world, createRng((world.seed ^ 0x511a3f27) >>> 0));
  const nextSlimeFieldKeys = world.slimeFields ? Object.keys(world.slimeFields).length : 0;
  if (
    spawnedSlimes > 0 ||
    Boolean(world.slimeFields) !== hadSlimeFields ||
    nextSlimeFieldKeys !== prevSlimeFieldKeys
  ) {
    mutated = true;
  }

  // 3c. Props de bioma periférico para saves legados e pilares de ruína ao redor de dungeons 'ruins'
  const decorAvoidPoints: Array<{ x: number; y: number; minDist?: number }> = [
    ...world.structures.map((s) => ({ x: s.x, y: s.y, minDist: 72 })),
    ...world.dungeons.map((d) => ({ x: d.x, y: d.y, minDist: 86 })),
    ...(world.goblinCamps ?? []).map((c) => ({ x: c.centerX, y: c.centerY, minDist: 96 })),
  ];
  const biomeDecorDensity = cols >= 7 ? 0.38 : cols >= 5 ? 0.55 : 1;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (col === centerChunk.col && row === centerChunk.row) continue;
      const theme =
        chunks.find((c) => c.col === col && c.row === row)?.theme ??
        (col === 0 && row === rows - 1
          ? 'sunken_marshes'
          : row === 0
            ? 'northern_mountains'
            : 'beast_plains');
      if (
        populatePeripheralBiomeDecorForChunk(
          world.map,
          col,
          row,
          theme,
          world.resources,
          rng,
          decorAvoidPoints,
          biomeDecorDensity
        ) > 0
      ) {
        mutated = true;
      }
    }
  }

  for (const dungeon of world.dungeons) {
    if (dungeon.kind !== 'ruins' || isPointInCentralChunk(dungeon.x, dungeon.y, 0, world.map)) continue;
    const hasNearbyPillar = world.map.decor.some(
      (d) =>
        d.kind === 'ruins_pillar' &&
        (d.x - dungeon.x) * (d.x - dungeon.x) + (d.y - dungeon.y) * (d.y - dungeon.y) <
          135 * 135
    );
    if (hasNearbyPillar) continue;

    const offsets: Array<[number, number]> = [
      [-64, 18],
      [66, -12],
    ];
    for (const [ox, oy] of offsets) {
      const px = dungeon.x + ox;
      const py = dungeon.y + oy;
      if (
        px < 80 ||
        px > world.map.width - 80 ||
        py < MOUNTAIN_BAND_Y + 45 ||
        py > world.map.height - 70
      ) {
        continue;
      }
      if (isPointInCentralChunk(px, py, 16, world.map)) continue;
      if (isPointInWater(px, py, world.map, 36)) continue;
      if (Math.hypot(px - dungeon.chest.x, py - dungeon.chest.y) < 38) continue;
      if (world.structures.some((s) => Math.hypot(s.x - px, s.y - py) < 62)) continue;
      if (world.resources.some((r) => Math.hypot(r.x - px, r.y - py) < 38)) continue;
      if (
        world.map.decor.some(
          (d) =>
            (d.kind === 'rock' || d.kind === 'coastal_rock' || d.kind === 'alpine_boulder') &&
            Math.hypot(d.x - px, d.y - py) < 48
        )
      ) {
        continue;
      }
      world.map.decor.push({
        x: px,
        y: py,
        kind: 'ruins_pillar',
        color: '#8E8A7E',
        scale: 0.94 + rng() * 0.16,
        flipX: ox < 0 ? 1 : -1,
      });
      mutated = true;
      break; // 1 pilar cênico garantido ao lado da ruína já emoldura sem poluir
    }

    const hasNearbyFlagstone = world.map.decor.some(
      (d) =>
        d.kind === 'ruins_flagstone' &&
        (d.x - dungeon.x) * (d.x - dungeon.x) + (d.y - dungeon.y) * (d.y - dungeon.y) <
          135 * 135
    );
    if (!hasNearbyFlagstone) {
      const flagOffsets: Array<[number, number]> = [
        [8, 46],
        [-38, 38],
        [44, 34],
      ];
      for (const [fx, fy] of flagOffsets) {
        const px = dungeon.x + fx;
        const py = dungeon.y + fy;
        if (
          px < 80 ||
          px > world.map.width - 80 ||
          py < MOUNTAIN_BAND_Y + 45 ||
          py > world.map.height - 70
        ) {
          continue;
        }
        if (isPointInCentralChunk(px, py, 16, world.map)) continue;
        if (isPointInWater(px, py, world.map, 36)) continue;
        world.map.decor.push({
          x: px,
          y: py,
          kind: 'ruins_flagstone',
          color: '#8C8879',
          scale: 0.94 + rng() * 0.16,
          flipX: rng() > 0.5 ? 1 : -1,
        });
        mutated = true;
        break;
      }
    }
  }

  // 4. Fauna silvestre leve nos chunks periféricos para sustentar caça em campo durante expedições (v0.19.1)
  const peripheralAnimals = world.animals.filter(
    (a) => a.state !== 'dead' && !isPointInCentralChunk(a.x, a.y, 0, world.map)
  );
  if (peripheralAnimals.length < 4) {
    const wildFaunaSpecs: Array<{
      col: number;
      row: number;
      relX: number;
      relY: number;
      species: Animal['species'];
    }> = [
      { col: 0, row: 1, relX: 0.62, relY: 0.44, species: 'deer' },
      { col: 2, row: 1, relX: 0.34, relY: 0.46, species: 'deer' },
      { col: 1, row: 2, relX: 0.56, relY: 0.38, species: 'rabbit' },
      { col: 2, row: 2, relX: 0.38, relY: 0.42, species: 'rabbit' },
      { col: 0, row: 0, relX: 0.64, relY: 0.66, species: 'deer' },
      { col: 2, row: 0, relX: 0.32, relY: 0.64, species: 'rabbit' },
    ];
    for (const fSpec of wildFaunaSpecs) {
      const spot = findDryPeripheralSpotInChunk(
        world,
        fSpec.col,
        fSpec.row,
        fSpec.relX,
        fSpec.relY,
        420,
        [],
        rng
      );
      if (!spot) continue;
      const isDeer = fSpec.species === 'deer';
      world.animals.push({
        id: `ani_${world.nextId++}`,
        species: fSpec.species,
        x: spot.x,
        y: spot.y,
        vx: 0,
        vy: 0,
        facing: rng() > 0.5 ? 1 : -1,
        walkPhase: rng() * Math.PI * 2,
        state: 'grazing',
        stateTimer: 2 + rng() * 4,
        targetPos: null,
        health: isDeer ? 20 : 7,
        maxHealth: isDeer ? 20 : 7,
        armorClass: isDeer ? 11 : 10,
        combatCooldown: 0,
        aggroTargetId: null,
        chargeTimer: 0,
        hitAnimTimer: 0,
        hasAntlers: isDeer && rng() > 0.45,
        scale: isDeer ? 0.94 + rng() * 0.14 : 0.9 + rng() * 0.16,
        coatColor: isDeer ? '#A8744A' : '#BFA98B',
        fadeTimer: 0,
      });
      mutated = true;
    }
  }

  // 5. Veios de minério periféricos por bioma (T2 Ferro / T3 Cristal Arcano — jamais toca o Chunk Central 1,1)
  const hasOreVeins = world.resources.some(
    (r) => r.kind === 'ore_vein_iron' || r.kind === 'ore_vein_arcane'
  );
  if (!hasOreVeins) {
    const veinSpecs: Array<{
      col: number;
      row: number;
      biomeTheme: ChunkBiomeRegion['theme'];
      occurrenceIndex?: number;
      relX: number;
      relY: number;
      kind: 'ore_vein_iron' | 'ore_vein_arcane';
    }> = [
      // T2 — Bosques e arredores (Ferro)
      { col: 2, row: 1, biomeTheme: 'whispering_woods', relX: 0.28, relY: 0.34, kind: 'ore_vein_iron' },
      { col: 2, row: 1, biomeTheme: 'whispering_woods', relX: 0.56, relY: 0.68, kind: 'ore_vein_iron' },
      { col: 1, row: 0, biomeTheme: 'pine_highlands', relX: 0.34, relY: 0.72, kind: 'ore_vein_iron' },
      { col: 1, row: 0, biomeTheme: 'pine_highlands', relX: 0.68, relY: 0.66, kind: 'ore_vein_iron' },
      { col: 0, row: 1, biomeTheme: 'rocky_ridges', relX: 0.74, relY: 0.64, kind: 'ore_vein_iron' },
      { col: 2, row: 2, biomeTheme: 'beast_plains', relX: 0.34, relY: 0.32, kind: 'ore_vein_iron' },
      // T3 — Montanhas, Ruínas e Pântanos (Cristal Arcano)
      { col: 0, row: 0, biomeTheme: 'northern_mountains', occurrenceIndex: 0, relX: 0.66, relY: 0.7, kind: 'ore_vein_arcane' },
      { col: 2, row: 0, biomeTheme: 'northern_mountains', occurrenceIndex: 1, relX: 0.36, relY: 0.68, kind: 'ore_vein_arcane' },
      { col: 0, row: 1, biomeTheme: 'rocky_ridges', relX: 0.42, relY: 0.44, kind: 'ore_vein_arcane' },
      { col: 0, row: 2, biomeTheme: 'sunken_marshes', relX: 0.64, relY: 0.36, kind: 'ore_vein_arcane' },
    ];
    for (const vs of veinSpecs) {
      const targetChunk = resolveChunkCoordsByBiome(
        world,
        vs.biomeTheme,
        vs.occurrenceIndex ?? 0,
        vs.col,
        vs.row
      );
      const spot = findDryPeripheralSpotInChunk(
        world,
        targetChunk.col,
        targetChunk.row,
        vs.relX,
        vs.relY,
        420,
        [],
        rng
      );
      if (!spot) continue;
      if (world.resources.some((r) => Math.hypot(r.x - spot.x, r.y - spot.y) < 62)) continue;
      world.resources.push(
        makeOreVeinNode(`vein_${world.nextId++}`, vs.kind, spot.x, spot.y, 0.94 + rng() * 0.16, rng)
      );
      markResourceSpatialIndexDirty(world.resources);
      mutated = true;
    }
  }

  if (syncClanBanners(world, rng)) {
    mutated = true;
  }

  if (world.peripheralHydrated !== true) {
    world.peripheralHydrated = true;
    mutated = true;
  }

  return mutated;
}

export const MAX_GLOBAL_LOOT_POUCHES = 28;
export const LOOT_POUCH_EXPIRE_DAYS = 3;

export function isProtectedLootPouch(pouch: LootPouch): boolean {
  if (pouch.neverExpires) return true;
  if (
    pouch.rarity === 'Único' ||
    pouch.rarity === 'Lendário' ||
    pouch.rarity === 'Raro' ||
    isValuableCraftedItem(pouch.craftedItem)
  ) {
    return true;
  }
  if (pouch.specialItem) return true;
  if (pouch.tornMap) return true;
  const extra = pouch as unknown as Record<string, unknown>;
  if (
    Boolean(extra.relic) ||
    Boolean(extra.uniqueItem) ||
    Boolean(extra.questItem) ||
    Boolean(extra.missionItem)
  ) {
    return true;
  }
  return false;
}

export function spawnLootPouch(
  world: WorldState,
  params: {
    x: number;
    y: number;
    coins: number;
    dungeonLoot?: number;
    materials?: Partial<Record<BiomeMaterialId, number>>;
    craftedItem?: CraftedItem | null;
    specialItem?: SpecialItem | null;
    rarity?: ItemRarity;
    isHighRarity?: boolean;
    neverExpires?: boolean;
    sourceName?: string;
    expireDays?: number;
  }
): LootPouch {
  if (!Array.isArray(world.lootPouches)) {
    world.lootPouches = [];
  }

  // Enforça teto global (28) removendo primeiro bolsinhas comuns/não protegidas;
  // jamais descarta bolsinhas com Item Único, Relíquia ou item de missão enquanto houver comuns.
  while (world.lootPouches.length >= MAX_GLOBAL_LOOT_POUCHES) {
    const lowIdx = world.lootPouches.findIndex(
      (p) => !isProtectedLootPouch(p) && (!p.isHighRarity || p.claimed)
    );
    if (lowIdx >= 0) {
      const evicted = world.lootPouches.splice(lowIdx, 1)[0];
      if (evicted && evicted.coins > 0) {
        recordCoinDelta('loot_and_dungeons', -evicted.coins);
      }
      recordLedgerFlow('pouch_count', 'discarded_overflow', 'loot_pouch', 'external', 1, 'pouch_cap_evict_low', {
        time: world.time,
      });
      continue;
    }
    const nonProtectedIdx = world.lootPouches.findIndex((p) => !isProtectedLootPouch(p));
    if (nonProtectedIdx >= 0) {
      const evicted = world.lootPouches.splice(nonProtectedIdx, 1)[0];
      if (evicted && evicted.coins > 0) {
        recordCoinDelta('loot_and_dungeons', -evicted.coins);
      }
      recordLedgerFlow('pouch_count', 'discarded_overflow', 'loot_pouch', 'external', 1, 'pouch_cap_evict_non_protected', {
        time: world.time,
      });
      continue;
    }
    // Todas as bolsinhas existentes contêm itens protegidos (Único/Relíquia/missão): nunca apaga!
    break;
  }

  const rarity: ItemRarity = params.rarity ?? 'Comum';
  const isUnique = rarity === 'Único' || params.craftedItem?.rarity === 'Único' || Boolean(params.neverExpires);
  const isHighRarity = Boolean(
    params.isHighRarity ||
      isUnique ||
      rarity === 'Lendário' ||
      params.specialItem ||
      params.craftedItem?.rarity === 'Lendário'
  );
  const defaultExpire = getWorldRules(world).lootPouchExpireDays;
  const ttl = Math.max(
    1,
    Math.min(
      7,
      Math.round(
        params.expireDays !== undefined && params.expireDays !== LOOT_POUCH_EXPIRE_DAYS
          ? params.expireDays
          : defaultExpire
      )
    )
  );
  const pouch: LootPouch = {
    id: `pouch_${world.nextId++}`,
    x: Math.round(params.x),
    y: Math.round(params.y),
    coins: Math.max(0, Math.floor(params.coins)),
    dungeonLoot: Math.max(0, Math.floor(params.dungeonLoot ?? 0)),
    materials: params.materials ? { ...params.materials } : undefined,
    craftedItem: params.craftedItem ?? null,
    specialItem: params.specialItem ?? null,
    rarity,
    isHighRarity,
    neverExpires: isUnique,
    sourceName: params.sourceName,
    createdDay: world.time.totalDays,
    expiresDay: world.time.totalDays + ttl,
    claimed: false,
  };
  world.lootPouches.push(pouch);
  if (pouch.coins > 0) {
    recordCoinDelta('loot_and_dungeons', pouch.coins);
  }
  recordLedgerFlow('pouch_count', 'created', 'external', 'loot_pouch', 1, 'pouch_spawned', {
    time: world.time,
  });
  return pouch;
}

const npcValuablesDroppedOnDeath = new WeakSet<Agent>();

/**
 * Devolve EXATAMENTE UMA VEZ em `loot_pouch` no chão todos os itens valiosos (Únicos, Lendários,
 * Raros, T3) e Relíquias carregados ou equipados por um goblin/hobgoblin ou bandido ao morrer.
 * Gera e valida as bolsinhas protegidas antes de limpar o inventário do morto (estritamente idempotente).
 */
export function dropNpcPreservedValuablesOnDeath(
  deadAgent: Agent,
  world: WorldState
): LootPouch[] {
  if (deadAgent.species !== 'goblin' && deadAgent.species !== 'bandit') {
    return [];
  }
  if (npcValuablesDroppedOnDeath.has(deadAgent)) {
    return [];
  }

  const craftedMap = new Map<string, CraftedItem>();
  const addCrafted = (item?: CraftedItem | null) => {
    if (!item || !isValuableCraftedItem(item)) return;
    if (!craftedMap.has(item.id)) {
      craftedMap.set(item.id, {
        ...item,
        bonuses: { ...item.bonuses },
        requirements: { ...item.requirements },
      });
    }
  };

  if (deadAgent.equippedValuableItems) {
    addCrafted(deadAgent.equippedValuableItems.weapon);
    addCrafted(deadAgent.equippedValuableItems.armor);
    addCrafted(deadAgent.equippedValuableItems.shield);
  }
  if (Array.isArray(deadAgent.storedValuableItems)) {
    for (const item of deadAgent.storedValuableItems) {
      addCrafted(item);
    }
  }
  if (deadAgent.bag?.spareCraftedItem && isValuableCraftedItem(deadAgent.bag.spareCraftedItem)) {
    addCrafted(deadAgent.bag.spareCraftedItem);
  }

  const relicMap = new Map<string, SpecialItem>();
  const addRelic = (relic?: SpecialItem | null) => {
    if (!relic || relic.id.startsWith('eff_')) return;
    if (!relicMap.has(relic.id)) {
      relicMap.set(relic.id, { ...relic });
    }
  };

  if (deadAgent.equipment?.specialItem && !deadAgent.equipment.specialItem.id.startsWith('eff_')) {
    addRelic(deadAgent.equipment.specialItem);
  }
  if (Array.isArray(deadAgent.storedRelics)) {
    for (const relic of deadAgent.storedRelics) {
      addRelic(relic);
    }
  }
  if (deadAgent.bag?.spareRelic && !deadAgent.bag.spareRelic.id.startsWith('eff_')) {
    addRelic(deadAgent.bag.spareRelic);
  }

  const expectedCount = craftedMap.size + relicMap.size;
  if (expectedCount === 0) {
    return [];
  }

  npcValuablesDroppedOnDeath.add(deadAgent);

  // Cria e valida as bolsinhas protegidas ANTES de limpar o inventário do NPC morto
  const spawned: LootPouch[] = [];
  let dropIdx = 0;

  for (const item of craftedMap.values()) {
    const angle = dropIdx * 1.9;
    const dist = dropIdx === 0 ? 0 : 14;
    const isUnique =
      item.rarity === 'Único' ||
      item.id === UNIQUE_SUNBLADE_ID ||
      item.recipeId === UNIQUE_SUNBLADE_ID;
    spawned.push(
      spawnLootPouch(world, {
        x: deadAgent.x + Math.cos(angle) * dist,
        y: deadAgent.y + Math.sin(angle) * dist,
        coins: 0,
        dungeonLoot: 0,
        craftedItem: item,
        rarity: item.rarity,
        isHighRarity: true,
        neverExpires: isUnique,
        sourceName: `${deadAgent.name} (${item.name})`,
      })
    );
    dropIdx++;
  }

  for (const relic of relicMap.values()) {
    const angle = dropIdx * 1.9;
    const dist = dropIdx === 0 ? 0 : 14;
    spawned.push(
      spawnLootPouch(world, {
        x: deadAgent.x + Math.cos(angle) * dist,
        y: deadAgent.y + Math.sin(angle) * dist,
        coins: 0,
        dungeonLoot: 0,
        specialItem: relic,
        rarity: 'Lendário',
        isHighRarity: true,
        neverExpires: true,
        sourceName: `${deadAgent.name} (${relic.name})`,
      })
    );
    dropIdx++;
  }

  // Limpa o inventário somente após confirmar todas as bolsinhas presentes em world.lootPouches
  const allPresent =
    spawned.length === expectedCount &&
    Array.isArray(world.lootPouches) &&
    spawned.every((p) => world.lootPouches!.includes(p));

  if (allPresent) {
    deadAgent.equippedValuableItems = undefined;
    deadAgent.storedValuableItems = undefined;
    deadAgent.storedRelics = undefined;
    if (deadAgent.equipment?.specialItem && !deadAgent.equipment.specialItem.id.startsWith('eff_')) {
      deadAgent.equipment.specialItem = null;
    }
    if (deadAgent.bag?.spareCraftedItem && isValuableCraftedItem(deadAgent.bag.spareCraftedItem)) {
      deadAgent.bag.spareCraftedItem = null;
    }
    if (deadAgent.bag?.spareRelic && !deadAgent.bag.spareRelic.id.startsWith('eff_')) {
      deadAgent.bag.spareRelic = null;
    }
  }

  return spawned;
}

export function applyCraftedItemToAgent(
  agent: Agent,
  item: CraftedItem,
  world?: Pick<WorldState, 'rules'>
): boolean {
  const strictClassProficiency = world ? getWorldRules(world).strictClassProficiency : true;
  if (!canEquip(agent, item, { strictClassProficiency }).ok) return false;
  const eq = ensureAgentEquipment(agent);

  if (item.slot === 'weapon') {
    const prevWeaponKind = eq.weaponKind;
    clearEquipmentSlotMetadata(eq, 'weapon');
    eq.weaponTier = item.tier;
    eq.weaponKind = item.weaponKind ?? prevWeaponKind;
    const twoHanded = isWeaponTwoHanded(eq.weaponKind, item.twoHanded);
    eq.weaponTwoHanded = twoHanded;
    eq.weaponDamageDie = item.damageDie;
    if (twoHanded) {
      clearEquipmentSlotMetadata(eq, 'shield');
    }
    eq.weaponRarity = item.rarity;
    eq.weaponName = item.name;
    eq.weaponCraftedBy = item.craftedByName;
    eq.weaponDurability = item.durability;
    eq.weaponMaxDurability = item.maxDurability;
    eq.weaponBonuses = { ...item.bonuses };
    eq.weaponRequirements = { ...item.requirements };
    eq.weaponSpriteKey = item.spriteKey;
    eq.weaponHeirloomFrom = item.heirloomFromName;
    if (item.specialEffect && (!eq.specialItem || eq.specialItem.id.startsWith('eff_'))) {
      eq.specialItem = {
        id: `eff_${item.id}`,
        name: item.name,
        effect: item.specialEffect,
        weaponKind:
          item.weaponKind === 'sword' || item.weaponKind === 'dagger' || item.weaponKind === 'mace'
            ? item.weaponKind
            : undefined,
      };
    } else if (!item.specialEffect && eq.specialItem?.id.startsWith('eff_')) {
      eq.specialItem = null;
    }
    syncAgentEquipmentSlots(agent, 'weapon');
    return true;
  }

  if (item.slot === 'armor') {
    if (isSacredProphet(agent)) return false;
    clearEquipmentSlotMetadata(eq, 'armor');
    eq.armorTier = item.tier;
    eq.armorCategory = inferArmorCategory(item);
    eq.armorSpriteKey = item.spriteKey;
    eq.armorRarity = item.rarity;
    eq.armorName = item.name;
    eq.armorCraftedBy = item.craftedByName;
    eq.armorDurability = item.durability;
    eq.armorMaxDurability = item.maxDurability;
    eq.armorBonuses = { ...item.bonuses };
    eq.armorRequirements = { ...item.requirements };
    eq.armorHeirloomFrom = item.heirloomFromName;
    syncAgentEquipmentSlots(agent, 'armor');
    const prevMax = agent.maxHp;
    agent.maxHp = computeAgentMaxHp(agent);
    if (agent.maxHp > prevMax) {
      applyAgentHpDelta(agent, agent.maxHp - prevMax);
    } else if (agent.hp > agent.maxHp) {
      agent.hp = agent.maxHp;
      syncAgentHealthPct(agent);
    }
    return true;
  }

  if (item.slot === 'shield') {
    if (isWeaponTwoHanded(eq.weaponKind, eq.weaponTwoHanded)) return false;
    clearEquipmentSlotMetadata(eq, 'shield');
    eq.hasShield = true;
    eq.shieldKind =
      item.shieldKind ?? (item.spriteKey === 'offhand_buckler' ? 'buckler' : 'shield');
    eq.shieldSpriteKey = item.spriteKey ?? 'offhand_shield';
    eq.shieldRarity = item.rarity;
    eq.shieldName = item.name;
    eq.shieldCraftedBy = item.craftedByName;
    eq.shieldDurability = item.durability;
    eq.shieldMaxDurability = item.maxDurability;
    eq.shieldBonuses = { ...item.bonuses };
    eq.shieldRequirements = { ...item.requirements };
    eq.shieldHeirloomFrom = item.heirloomFromName;
    syncAgentEquipmentSlots(agent, 'shield');
    return true;
  }

  return false;
}

/**
 * Coleta atômica de um saquinho de loot (`pouch.claimed = true`) com respeito estrito a `canEquip` (zero loop).
 */
export function claimLootPouch(
  world: WorldState,
  agent: Agent,
  pouch: LootPouch,
  emitEvent?: EventEmitterFn
): boolean {
  if (!agent.alive || pouch.claimed) return false;
  pouch.claimed = true;

  const eq = ensureAgentEquipment(agent);
  let gainedCoins = pouch.coins;
  if (gainedCoins > 0) {
    agent.coins += gainedCoins;
    // Transferência pouch -> agente é zero-net em coinsAggregate; o mint ocorreu em spawnLootPouch.
  }

  if (pouch.dungeonLoot > 0) {
    addDungeonLootToBag(agent, pouch.dungeonLoot);
  }

  if (pouch.materials) {
    for (const matId of ALL_BIOME_MATERIAL_IDS) {
      const qty = pouch.materials[matId] ?? 0;
      if (qty > 0) {
        addMaterialToBag(agent, matId, qty);
      }
    }
  }

  const rules = getWorldRules(world);
  let highlight = '';
  if (pouch.craftedItem) {
    const item = pouch.craftedItem;
    const equipCheck = canEquip(agent, item, { strictClassProficiency: rules.strictClassProficiency });
    if (
      equipCheck.ok &&
      scoreCraftedItemForAgent(agent, item) > scoreEquippedSlotForAgent(agent, item.slot)
    ) {
      applyCraftedItemToAgent(agent, item, world);
      highlight = ` e equipou ${item.name} (${item.rarity})`;
    } else if (addSpareCraftedItemToBag(agent, item)) {
      highlight = ` e guardou ${item.name} na bolsa`;
    } else {
      const salvage = Math.max(4, Math.round(item.baseValue * 0.5));
      agent.coins += salvage;
      recordCoinDelta('loot_and_dungeons', salvage);
      gainedCoins += salvage;
    }
  }

  if (pouch.specialItem) {
    if (!eq.specialItem) {
      eq.specialItem = { ...pouch.specialItem };
      if (
        eq.specialItem.weaponKind &&
        (!rules.strictClassProficiency || canAgentUseWeaponKind(agent, eq.specialItem.weaponKind)) &&
        !isWeaponTwoHanded(eq.weaponKind, eq.weaponTwoHanded)
      ) {
        eq.weaponKind = eq.specialItem.weaponKind;
      }
      highlight = highlight || ` e conquistou ${eq.specialItem.name}`;
    } else if (addSpareRelicToBag(agent, { ...pouch.specialItem })) {
      highlight = highlight || ` e guardou ${pouch.specialItem.name} na bolsa`;
    } else {
      agent.coins += 18;
      recordCoinDelta('loot_and_dungeons', 18);
      gainedCoins += 18;
    }
  }

  if (pouch.tornMap && world.fogOfWar) {
    const mapRng = createRng(
      (world.seed ^
        Math.imul(Math.round(pouch.x) + 17, 2654435761) ^
        Math.imul(Math.round(pouch.y) + 31, 1597334677) ^
        world.nextId) >>>
        0
    );
    revealRandomFogSector(world, mapRng, MOUNTAIN_BAND_Y + 180, 460);
    highlight = highlight || ' e decifrou um Mapa Rasgado da névoa';
  }

  if (world.lootPouches) {
    const idx = world.lootPouches.findIndex((p) => p.id === pouch.id);
    if (idx >= 0) {
      world.lootPouches.splice(idx, 1);
      recordLedgerFlow('pouch_count', 'consumed', 'loot_pouch', 'external', 1, 'agent_collect_pouch', {
        entityId: agent.id,
        time: world.time,
      });
    }
  }

  pushCombatTextCue(world, {
    x: pouch.x,
    y: pouch.y - 22,
    text: pouch.isHighRarity ? `★ +${gainedCoins}🪙` : `+${gainedCoins}🪙`,
    outcome: 'heal',
    targetAgentId: agent.id,
  });

  if (pouch.isHighRarity) {
    pushVisualEffectCue(world, {
      kind: 'mastery_glow',
      x: pouch.x,
      y: pouch.y - 12,
    });
    const msg = `${agent.name} recolheu um saque ${pouch.rarity.toLowerCase()}${highlight} (+${gainedCoins} moedas).`;
    withBackstageCause(
      'monsters',
      'high_rarity_pouch_claimed',
      {
        actorId: agent.id,
        targetId: pouch.id,
        villageId: agent.villageId,
        time: world.time,
        summary: msg,
        data: { rarity: pouch.rarity, gainedCoins },
      },
      () => {
        addDiaryEntry(agent, world.time, msg, 'milestone');
        emitEvent?.('dungeon', msg, { agentId: agent.id, x: pouch.x, y: pouch.y });
      }
    );
  }

  return true;
}

export function cleanupExpiredLootPouchesDaily(world: WorldState): number {
  if (!Array.isArray(world.lootPouches) || world.lootPouches.length === 0) return 0;
  const before = world.lootPouches.length;
  let expiredCoins = 0;
  const kept: LootPouch[] = [];
  for (const p of world.lootPouches) {
    if (!p.claimed && (p.neverExpires === true || p.expiresDay >= world.time.totalDays)) {
      kept.push(p);
    } else if (!p.claimed && p.coins > 0) {
      expiredCoins += p.coins;
    }
  }
  world.lootPouches = kept;
  const removed = before - world.lootPouches.length;
  if (expiredCoins > 0) {
    recordCoinDelta('loot_and_dungeons', -expiredCoins);
  }
  if (removed > 0) {
    recordLedgerFlow('pouch_count', 'discarded_overflow', 'loot_pouch', 'external', removed, 'pouch_expired_or_claimed', {
      time: world.time,
    });
  }
  return removed;
}

export function regenerateOreVeinsDaily(world: WorldState): number {
  let restored = 0;
  for (const res of world.resources) {
    if (res.kind !== 'ore_vein_iron' && res.kind !== 'ore_vein_arcane') continue;
    if (
      res.amount <= 0 &&
      typeof res.depletedUntilDay === 'number' &&
      world.time.totalDays >= res.depletedUntilDay
    ) {
      res.amount = res.maxAmount;
      res.depletedUntilDay = undefined;
      restored++;
    }
  }
  return restored;
}

/**
 * Estima o patamar de combate (Tier 1–4) de um habitante para avaliação orgânica de risco
 * antes da chegada da Guilda de Aventureiros (Passo 5).
 */
export function estimateAgentCombatTier(agent: Agent): 1 | 2 | 3 | 4 {
  const eq = agent.equipment;
  const hasIronWeapon = eq?.weaponTier === 'iron';
  const hasStoneOrBetter = eq?.weaponTier === 'stone' || hasIronWeapon;
  const hasIronArmor = eq?.armorTier === 'iron';
  const hasArmorOrShield =
    (eq?.armorTier && eq.armorTier !== 'none') || Boolean(eq?.hasShield);
  const hasRelic = Boolean(eq?.specialItem);

  if (agent.level >= 7 && hasIronWeapon && hasIronArmor && hasRelic) {
    return 4;
  }
  if (agent.level >= 5 && hasIronWeapon && (hasArmorOrShield || hasRelic)) {
    return 3;
  }
  if (
    agent.level >= 2 ||
    hasStoneOrBetter ||
    (agent.profession === 'Caçador' && agent.mastery !== 'Aprendiz')
  ) {
    return 2;
  }
  return 1;
}

export function shouldAgentFleeMonster(
  agent: Agent,
  monster: Monster,
  nearbyAlliesCount = 0
): boolean {
  if (agent.needs.health <= HUNTER_RETREAT_HEALTH_PCT) return true;
  const baseTier = estimateAgentCombatTier(agent);

  // Escala de moral coletiva: aliados armados adicionais fortalecem a linha de combate
  let groupBonus = 0;
  if (nearbyAlliesCount >= 3) {
    groupBonus = 3;
  } else if (nearbyAlliesCount >= 2) {
    groupBonus = 2;
  } else if (nearbyAlliesCount >= 1) {
    groupBonus = 1;
  }

  // Corajosos, Veteranos e indivíduos de alta Coragem sustentam a investida
  if (agent.personality === 'Corajoso' || agent.acquiredTraits.includes('Veterano')) {
    groupBonus += 1;
  }
  if (agent.stats.cor >= 8) {
    groupBonus += 1;
  }

  const effectiveTier = Math.min(4, baseTier + groupBonus);
  return monster.dangerTier > effectiveTier;
}

/**
 * Registra o avistamento de um monstro perigoso/Chefe no Diário do explorador e na Crônica,
 * com cooldown de 2 dias por explorador para evitar spam.
 */
export function recordMonsterSightingRetreat(
  agent: Agent,
  monster: Monster,
  world: WorldState,
  emitEvent?: EventEmitterFn
): boolean {
  if (!monster.isBoss && monster.dangerTier < 3) return false;
  if (
    typeof agent.lastBossSightingDay === 'number' &&
    world.time.totalDays - agent.lastBossSightingDay < 2
  ) {
    return false;
  }

  agent.lastBossSightingDay = world.time.totalDays;
  const biomeName =
    getChunkBiomeAt(monster.x, monster.y, world.map)?.name ?? 'as terras selvagens';
  const msg = `${agent.name} avistou ${monster.name} em ${biomeName} e recuou a tempo!`;

  addDiaryEntry(agent, world.time, msg, 'milestone');
  notifyProtagonistEvent(world, agent, 'danger', msg);
  if (emitEvent) {
    emitEvent('monster', msg, {
      agentId: agent.id,
      monsterId: monster.id,
      x: monster.x,
      y: monster.y,
    });
  }
  return true;
}

/**
 * Tenta abrir o baú de uma Dungeon quando não há guardiões vivos por perto (< 160px).
 */
export function tryLootDungeonChest(
  agent: Agent,
  dungeon: DungeonSite,
  world: WorldState,
  emitEvent?: EventEmitterFn
): boolean {
  if (dungeon.chest.opened) return false;
  const monsters = world.monsters ?? [];
  const hasNearbyGuardian = monsters.some(
    (m) =>
      m.state !== 'dead' &&
      m.hp > 0 &&
      (m.dungeonId === dungeon.id || Math.hypot(m.x - dungeon.chest.x, m.y - dungeon.chest.y) < 160) &&
      Math.hypot(m.x - dungeon.chest.x, m.y - dungeon.chest.y) < 180
  );
  if (hasNearbyGuardian) return false;

  dungeon.chest.opened = true;
  const eq = ensureAgentEquipment(agent);
  let gainedCoins = dungeon.chest.coins;
  let relicLabel = '';

  const lootCount = dungeon.isBossLair ? 2 : 1;
  const lootAdded = addDungeonLootToBag(agent, lootCount);

  const rules = getWorldRules(world);
  const isReducedPortalChest =
    Boolean(dungeon.isInfinitePortal) && rules.reducedEntryChestEnabled;

  // v0.28.2: Baú da entrada de Portais Infinitos entrega só 6–18 moedas + 1–2 materiais comuns (sem SpecialItem / Lâmina Solar)
  if (isReducedPortalChest) {
    const matRng = createRng(
      (world.seed ^
        Math.imul(world.time.totalDays + 3, 2654435761) ^
        Math.imul(world.nextId + 11, 1597334677)) >>>
        0
    );
    const theme = dungeon.theme ?? 'toxic_pit';
    const matPool = PORTAL_THEME_COMMON_MATERIALS[theme] ?? PORTAL_THEME_COMMON_MATERIALS.toxic_pit;
    const matCount = matRng() < 0.5 ? 2 : 1;
    for (let i = 0; i < matCount; i++) {
      const mat = matPool[Math.floor(matRng() * matPool.length)];
      addMaterialToBag(agent, mat, 1);
    }
    gainedCoins = Math.max(6, Math.min(18, gainedCoins));
    relicLabel = ` + ${matCount} material(is) comum(ns)`;
  } else {
    if (dungeon.chest.specialItem) {
      if (!eq.specialItem) {
        eq.specialItem = { ...dungeon.chest.specialItem };
        if (
          eq.specialItem.weaponKind &&
          (!rules.strictClassProficiency || canAgentUseWeaponKind(agent, eq.specialItem.weaponKind)) &&
          !isWeaponTwoHanded(eq.weaponKind, eq.weaponTwoHanded)
        ) {
          eq.weaponKind = eq.specialItem.weaponKind;
        }
        relicLabel = ` e a relíquia ${eq.specialItem.name}`;
      } else if (addSpareRelicToBag(agent, { ...dungeon.chest.specialItem })) {
        relicLabel = ` e guardou ${dungeon.chest.specialItem.name} na bolsa`;
      } else {
        gainedCoins += 22;
      }
    }

    // Chance única mundial da Lâmina Solar em baús T3 ou Covis de Chefe (exclusiva de chefes/baús profundos)
    if (dungeon.dangerTier >= 3 || dungeon.isBossLair) {
      const sunbladeRng = createRng(
        (world.seed ^
          Math.imul(world.time.totalDays + 1, 2654435761) ^
          Math.imul(world.nextId + 7, 1597334677)) >>>
          0
      );
      const sunblade = tryRollUniqueSunblade(world, sunbladeRng);
      if (sunblade) {
        if (
          canEquip(agent, sunblade, { strictClassProficiency: rules.strictClassProficiency }).ok &&
          applyCraftedItemToAgent(agent, sunblade, world)
        ) {
          relicLabel += ` + ★ Lâmina Solar [Único]!`;
        } else if (addSpareCraftedItemToBag(agent, sunblade)) {
          relicLabel += ` + ★ Lâmina Solar [Único] guardada na bolsa!`;
        } else {
          const guild = world.structures.find((s) => s.kind === 'adventurer_guild' && s.complete);
          if (guild) {
            guild.guildVault = guild.guildVault ?? [];
            guild.guildVault.push(sunblade);
            relicLabel += ` + ★ Lâmina Solar [Único] enviada ao Cofre da Guilda!`;
          } else {
            spawnLootPouch(world, {
              x: dungeon.chest.x,
              y: dungeon.chest.y,
              coins: 0,
              craftedItem: sunblade,
              rarity: 'Único',
              isHighRarity: true,
              neverExpires: true,
              sourceName: dungeon.name,
            });
            relicLabel += ` + ★ Lâmina Solar [Único] ao pé do baú!`;
          }
        }
      }
    }
  }

  agent.coins += gainedCoins;
  recordCoinDelta('loot_and_dungeons', gainedCoins);
  grantCharacterXp(agent, dungeon.isBossLair ? 65 : 28, world, emitEvent);

  pushVisualEffectCue(world, {
    kind: 'mastery_glow',
    x: dungeon.chest.x,
    y: dungeon.chest.y - 16,
  });
  pushCombatTextCue(world, {
    x: dungeon.chest.x,
    y: dungeon.chest.y - 26,
    text: `+${gainedCoins}🪙`,
    outcome: 'heal',
    targetAgentId: agent.id,
  });

  const lootText = lootAdded > 0 ? ` · +${lootAdded} tesouro(s)` : '';
  const msg = `${agent.name} saqueou o baú de ${dungeon.name} (+${gainedCoins} moedas${lootText}${relicLabel}).`;
  withBackstageCause(
    'dungeon',
    'dungeon_chest_looted',
    {
      actorId: agent.id,
      targetId: dungeon.id,
      villageId: agent.villageId,
      time: world.time,
      summary: msg,
      data: { gainedCoins, lootAdded, isBossLair: dungeon.isBossLair },
    },
    () => {
      addDiaryEntry(agent, world.time, msg, 'milestone');
      notifyProtagonistEvent(world, agent, 'milestone', msg);
      if (emitEvent) {
        emitEvent('dungeon', msg, {
          agentId: agent.id,
          dungeonId: dungeon.id,
          x: dungeon.chest.x,
          y: dungeon.chest.y,
        });
      }
    }
  );

  return true;
}

/**
 * Ataque D&D de um habitante contra um Monstro do Bestiário (Lote C).
 * Integra: 1d20 vs CA, vulnerabilidade de Esqueleto a Maça (+2), Carapaça de Pedra do Golem (-2),
 * bloqueio de regeneração do Troll por `fire_damage` (8s), lifesteal, loot e marcos históricos.
 */
export function resolveAgentAttackMonster(
  attacker: Agent,
  monster: Monster,
  weapon: WeaponKind,
  world: WorldState,
  rng: () => number,
  emitEvent?: EventEmitterFn,
  options?: { implicitDagger?: boolean }
): AttackResolution {
  const implicitDagger = Boolean(options?.implicitDagger);
  const spec = MONSTER_CATALOG[monster.species];
  const isDarkCombat =
    Boolean(monster.dungeonId) ||
    (world.time.dayPhase === 'Noite' &&
      !world.structures.some(
        (s) =>
          s.complete &&
          (s.kind === 'campfire' || s.kind === 'outpost_shelter' || s.kind === 'blacksmith_forge') &&
          Math.hypot(s.x - attacker.x, s.y - attacker.y) <= 260
      ));
  const isTargetUndead = monsterHasTag(monster.species, 'undead');
  const metrics = resolveHeroAttackMetrics(attacker, {
    weaponOverride: implicitDagger ? undefined : weapon,
    implicitDagger,
    isTargetUndead,
    isDarkCombat,
  });
  const isRanged = implicitDagger ? false : metrics.isRanged;
  const sunbladeEquipped = implicitDagger ? false : metrics.sunbladeEquipped;
  const attackBonus = metrics.attackBonus;
  const damageBonus = metrics.damageBonus;

  const flankingAllies = world.agents.filter(
    (other) =>
      other.id !== attacker.id &&
      other.alive &&
      !other.unconscious &&
      other.species === 'human' &&
      !other.isInsideHouse &&
      Math.hypot(other.x - monster.x, other.y - monster.y) <= 95
  ).length;
  const isDebuffed =
    attacker.needs.energy < 15 ||
    (attacker.slowTimer ?? 0) > 0 ||
    (attacker.disadvantageTimer ?? 0) > 0 ||
    (attacker.acquiredTraits.includes('Traumatizado') && attacker.needs.health < 55);
  const rawAdvantage: RollAdvantageMode = isDebuffed
    ? 'disadvantage'
    : flankingAllies >= 1 || (attacker.acquiredTraits.includes('Veterano') && !monster.isBoss)
      ? 'advantage'
      : 'normal';
  const willCastArcane =
    !implicitDagger &&
    attacker.guildClass === 'Mago' &&
    (attacker.classSkillCooldown ?? 0) <= 0;
  const isPointBlankShot =
    (isRanged || willCastArcane) &&
    isPointBlankHostileNearby(attacker, world, POINT_BLANK_RANGED_DIST, monster);
  const advantage: RollAdvantageMode = isPointBlankShot
    ? applyPointBlankDisadvantage(rawAdvantage)
    : rawAdvantage;

  const skill = implicitDagger
    ? {
        skillUsed: null,
        effectiveAdvantage: advantage,
        physicalBonusDamage: 0,
        arcaneMagicDamage: 0,
        cauterizeTroll: false,
        applyTargetDisadvantageSec: 0,
        paladinSelfHeal: 0,
        cooldownSec: 0,
        emitArrowShot: false,
        emitMagicBolt: false,
      }
    : prepareGuildClassSkillOnAttack({
        attacker,
        hasFlankingAlly: flankingAllies >= 1,
        isTargetUndead,
        baseAdvantage: advantage,
        rng,
        deferCooldown: true,
      });

  const effectiveTargetAc = computeEffectiveTargetAc({
    rawTargetAc: monster.armorClass,
    weaponArmorPiercing: metrics.armorPiercing,
    isArcaneBolt: skill.arcaneMagicDamage > 0,
    capPhysicalPiercingAtAc15: true,
  });

  if (isRanged || skill.emitArrowShot || skill.emitMagicBolt || skill.arcaneMagicDamage > 0) {
    triggerRangedShotMovePause(attacker, RANGED_SHOT_MOVE_PAUSE_SEC);
  }

  const res = resolveAttackRoll(
    {
      attackBonus,
      damageDie: metrics.baseDie,
      damageBonus,
      targetAc: effectiveTargetAc,
      targetArmorAndShield:
        (spec.physicalDamageReduction ?? 0) > 0
          ? 5
          : isTargetUndead && monster.species === 'skeleton'
            ? 2
            : 0,
      targetAgiMod: getStatModifier(monster.stats.agi),
      advantage: skill.effectiveAdvantage,
      critMinRoll: metrics.critMinRoll,
    },
    rng
  );
  if (!implicitDagger) {
    wearEquipmentDurability(attacker, 'weapon', 1, world, { weaponKind: metrics.weapon });
  }

  if (isRanged || skill.emitArrowShot) {
    pushVisualEffectCue(world, {
      kind: 'arrow_shot',
      x: attacker.x + attacker.facing * 8,
      y: attacker.y - 22,
      toX: monster.x,
      toY: monster.y - Math.round(spec.targetHeight * 0.42),
      direction: attacker.facing,
      color: skill.emitArrowShot ? '#FBBF24' : undefined,
    });
  }
  if (skill.emitMagicBolt) {
    pushVisualEffectCue(world, {
      kind: 'magic_bolt',
      x: attacker.x + attacker.facing * 10,
      y: attacker.y - 24,
      toX: monster.x,
      toY: monster.y - Math.round(spec.targetHeight * 0.46),
      direction: attacker.facing,
      color: '#A855F7',
    });
  }

  const weaponIntact = isEquipmentSlotIntact(attacker, 'weapon');
  const specialEffect = weaponIntact ? attacker.equipment?.specialItem?.effect : undefined;
  const landed = res.outcome === 'hit' || res.outcome === 'crit';
  let totalDamage = landed ? res.damage : 0;

  if (landed && totalDamage > 0) {
    totalDamage += skill.physicalBonusDamage;

    // Vulnerabilidade de esqueletos a Maça (+2)
    if (
      (monster.species === 'skeleton' || monster.species === 'skeleton_knight') &&
      weapon === 'mace'
    ) {
      totalDamage += 2;
    }

    // Redução física/cortante data-driven (golem -2, gargoyle -1, earth_elemental -2 slashing)
    if (spec.physicalDamageReduction) {
      totalDamage =
        skill.arcaneMagicDamage > 0
          ? Math.max(0, totalDamage - spec.physicalDamageReduction)
          : Math.max(1, totalDamage - spec.physicalDamageReduction);
    }
    if (
      spec.slashingDamageReduction &&
      (weapon === 'sword' || weapon === 'greataxe' || weapon === 'dagger')
    ) {
      totalDamage = Math.max(1, totalDamage - spec.slashingDamageReduction);
    }

    // Lâmina Solar: +1d4 radiante contra mortos-vivos (inclui novas espécies undead)
    if (sunbladeEquipped && isTargetUndead) {
      totalDamage += rollDie(4, rng);
      pushVisualEffectCue(world, {
        kind: 'heal_sparkle',
        x: monster.x,
        y: monster.y - Math.round(spec.targetHeight * 0.48),
        color: '#FBBF24',
      });
    }

    // Dano Ígneo (respeita vulnerabilidade a fogo data-driven e cauteriza Troll / Troll Ancestral)
    if (specialEffect === 'fire_damage') {
      const rawFire = rollDie(4, rng);
      const fireBonus = spec.fireVulnerabilityMult
        ? Math.round(rawFire * spec.fireVulnerabilityMult)
        : rawFire;
      totalDamage += fireBonus;
      if (monster.species === 'troll' || monster.species === 'ancient_troll') {
        monster.fireSuppressedTimer = TROLL_FIRE_SUPPRESS_SEC;
      }
      pushVisualEffectCue(world, {
        kind: 'heal_sparkle',
        x: monster.x,
        y: monster.y - Math.round(spec.targetHeight * 0.45),
        color: '#E67E22',
      });
    }
  }

  // Raio Arcano do Mago (v0.40.4): exige acerto confirmado contra CA ajustada; ignora redução física e cauteriza Troll apenas no acerto
  if (landed && skill.arcaneMagicDamage > 0) {
    totalDamage += skill.arcaneMagicDamage;
    if (
      skill.cauterizeTroll &&
      (monster.species === 'troll' || monster.species === 'ancient_troll')
    ) {
      monster.fireSuppressedTimer = TROLL_FIRE_SUPPRESS_SEC;
    }
  }

  const effectiveOutcome = res.outcome;

  if (totalDamage > 0) {
    if (skill.cooldownSec > 0) {
      attacker.classSkillCooldown = skill.cooldownSec;
    }
    if (skill.applyTargetDisadvantageSec > 0) {
      monster.disadvantageTimer = Math.max(
        monster.disadvantageTimer ?? 0,
        skill.applyTargetDisadvantageSec
      );
    }

    monster.hp = Math.max(0, monster.hp - totalDamage);
    recordMonsterCombatDamage(world, monster, attacker, totalDamage);
    // v0.40.9: Persiste crédito real de dano diretamente no GuildQuest (zero WeakMap em RAM)
    if (world.guildQuests && attacker.partyId) {
      const activeAdvPartyIds = new Set<string>();
      for (const ap of world.adventurerParties ?? []) {
        if (ap.memberIds.includes(attacker.id)) activeAdvPartyIds.add(ap.id);
      }
      for (const q of world.guildQuests) {
        if (q.status !== 'active' || q.targetId !== monster.id) continue;
        if (
          q.assignedPartyId === attacker.partyId ||
          (q.assignedPartyId && activeAdvPartyIds.has(q.assignedPartyId))
        ) {
          q.hasDealtDamageToTarget = true;
        }
      }
    }
    monster.hitAnimTimer = 0.3;
    monster.aggroTargetId = attacker.id;
    if (monster.state !== 'dead') {
      monster.state = 'fighting';
    }
    // v0.40.9: Assistência direta de lobos em <= 140px quando atingidos (sem efeito dominó)
    if (
      monster.hp > 0 &&
      (monster.species === 'wolf' || monster.species === 'alpha_wolf') &&
      world.monsters
    ) {
      for (const ally of world.monsters) {
        if (ally.id === monster.id || ally.state === 'dead' || ally.hp <= 0) continue;
        if (ally.species !== 'wolf' && ally.species !== 'alpha_wolf') continue;
        if (ally.aggroTargetId || ally.state === 'fleeing' || ally.state === 'fighting') continue;
        if ((ally.moraleFleeTimer ?? 0) > 0) continue;
        if (Math.hypot(ally.x - monster.x, ally.y - monster.y) <= WOLF_ASSIST_RADIUS) {
          ally.aggroTargetId = attacker.id;
          ally.state = 'chasing';
        }
      }
    }

    pushCombatTextCue(world, {
      x: monster.x,
      y: monster.y - Math.round(spec.targetHeight * 0.72),
      text: effectiveOutcome === 'crit' ? `-${totalDamage}!` : `-${totalDamage}`,
      outcome: effectiveOutcome,
      targetAgentId: attacker.id,
    });
    if (!monster.dungeonId && !attacker.inDungeonId) {
      const isSpellHit = Boolean(skill.emitMagicBolt || skill.arcaneMagicDamage > 0);
      const skillVfx = resolveGuildSkillSurfaceVfx(skill.skillUsed);
      const element =
        skillVfx?.element ??
        (isSpellHit
          ? 'arcane'
          : specialEffect === 'fire_damage'
            ? 'fire'
            : sunbladeEquipped && isTargetUndead
              ? 'holy'
              : undefined);
      pushSurfaceCombatVfxCue(world, {
        kind: skillVfx
          ? skillVfx.kind
          : resolveWeaponVfxKind(implicitDagger ? 'dagger' : weapon, isRanged, isSpellHit),
        x: attacker.x,
        y: attacker.y,
        targetX: monster.x,
        targetY: monster.y,
        facing: monster.x >= attacker.x ? 1 : -1,
        isCrit: effectiveOutcome === 'crit',
        element,
        color: skillVfx?.color,
        targetEntityId: monster.id,
        skillLabel: skillVfx?.label,
      });
    }

    if (skill.paladinSelfHeal > 0 && attacker.hp < attacker.maxHp) {
      const palHeal = applyAgentHpDelta(attacker, skill.paladinSelfHeal);
      if (palHeal > 0) {
        pushCombatTextCue(world, {
          x: attacker.x,
          y: attacker.y - 38,
          text: `+${Math.round(palHeal)}`,
          outcome: 'heal',
          targetAgentId: attacker.id,
        });
        if (!attacker.inDungeonId) {
          pushSurfaceCombatVfxCue(world, {
            kind: 'heal_blessing',
            x: attacker.x,
            y: attacker.y,
            targetX: attacker.x,
            targetY: attacker.y,
            element: 'holy',
            targetEntityId: attacker.id,
          });
        }
      }
    }

    if (specialEffect === 'lifesteal' && attacker.hp < attacker.maxHp) {
      const healed = applyAgentHpDelta(attacker, 2);
      if (healed > 0) {
        pushCombatTextCue(world, {
          x: attacker.x,
          y: attacker.y - 36,
          text: `+${Math.round(healed)}`,
          outcome: 'heal',
          targetAgentId: attacker.id,
        });
        if (!attacker.inDungeonId) {
          pushSurfaceCombatVfxCue(world, {
            kind: 'heal_blessing',
            x: attacker.x,
            y: attacker.y,
            targetX: attacker.x,
            targetY: attacker.y,
            element: 'holy',
            targetEntityId: attacker.id,
          });
        }
      }
    }

    if (monster.hp <= 0) {
      if (spec.explodeDie && spec.explodeDie > 0) {
        const expDmg = rollDie(spec.explodeDie, rng);
        const expMinFloor =
          getWorldRules(world).earlyDeathProtection &&
          world.agents.filter(
            (a) => a.alive && a.species === 'human' && !a.isUnsettled && a.villageId !== ''
          ).length <= LOW_POP_PROTECTION_MAX_ALIVE
            ? Math.max(1, Math.ceil((attacker.maxHp * LOW_POP_SAFE_HP_FLOOR_PCT) / 100))
            : 1;
        applyAgentHpDelta(attacker, -expDmg, expMinFloor);
        pushCombatTextCue(world, {
          x: attacker.x,
          y: attacker.y - 38,
          text: `-${expDmg}!`,
          outcome: 'crit',
          targetAgentId: attacker.id,
        });
      }
      handleMonsterDefeated(monster, attacker, world, rng, emitEvent);
    }
  } else {
    pushCombatTextCue(world, {
      x: monster.x,
      y: monster.y - Math.round(spec.targetHeight * 0.65),
      text:
        res.outcome === 'block'
          ? 'Bloqueio'
          : res.outcome === 'dodge'
            ? 'Esquiva'
            : 'Errou',
      outcome: res.outcome,
      targetAgentId: attacker.id,
    });
    if (!monster.dungeonId && !attacker.inDungeonId && (res.outcome === 'block' || res.outcome === 'dodge')) {
      pushSurfaceCombatVfxCue(world, {
        kind: res.outcome === 'block' ? 'block_parry' : 'dodge_ghost',
        x: attacker.x,
        y: attacker.y,
        targetX: monster.x,
        targetY: monster.y,
        facing: monster.facing,
        targetEntityId: monster.id,
      });
    }
  }

  return {
    ...res,
    outcome: effectiveOutcome,
    damage: totalDamage,
  };
}

export function handleMonsterDefeated(
  monster: Monster,
  killer: Agent | null,
  world: WorldState,
  rng: () => number,
  emitEvent?: EventEmitterFn
): void {
  const spec = MONSTER_CATALOG[monster.species];
  const killedByHuman = Boolean(killer && killer.species === 'human');
  monster.state = 'dead';
  monster.hp = 0;
  monster.fadeTimer = 3.5;
  monster.aggroTargetId = null;

  // Se o Lich foi abatido, desfaz imediatamente todos os mortos-vivos invocados por ele (nunca escoltas escortLeaderId)
  if (monster.species === 'lich') {
    const minions = (world.monsters ?? []).filter(
      (m) => m.summonedById === monster.id && m.state !== 'dead'
    );
    for (const minion of minions) {
      minion.state = 'dead';
      minion.hp = 0;
      minion.fadeTimer = 1.8;
      pushCombatTextCue(world, {
        x: minion.x,
        y: minion.y - 20,
        text: 'Desfeito',
        outcome: 'dodge',
      });
      pushVisualEffectCue(world, {
        kind: 'build_dust',
        x: minion.x,
        y: minion.y,
        color: '#6B7280',
      });
    }
    syncActiveBossThreatPointer(world);
  }

  // v0.40.9: Quebra de moral única dos lobos escoltas ao morrer o Lobo Alfa (travada por moraleCheckedLeaderId; não corrompe homeX/Y)
  if (monster.species === 'alpha_wolf') {
    for (const escort of world.monsters ?? []) {
      if (
        escort.id === monster.id ||
        escort.escortLeaderId !== monster.id ||
        escort.state === 'dead' ||
        escort.hp <= 0
      ) {
        continue;
      }
      if (escort.moraleCheckedLeaderId === monster.id) continue;
      escort.moraleCheckedLeaderId = monster.id;
      escort.howlActiveTimer = 0;
      const hpRatio = escort.maxHp > 0 ? escort.hp / escort.maxHp : 0;
      const cor = escort.stats?.cor ?? 5;
      const fleeChance = Math.max(
        0.15,
        Math.min(0.95, 0.78 - cor * 0.04 + (1 - hpRatio) * 0.25)
      );
      if (rng() < fleeChance) {
        escort.moraleFleeTimer = WOLF_MORALE_FLEE_DURATION_SEC;
        escort.state = 'fleeing';
        escort.aggroTargetId = null;
        const fromX = killer ? killer.x : monster.x;
        const fromY = killer ? killer.y : monster.y;
        const dx = escort.x - fromX;
        const dy = escort.y - fromY;
        const len = Math.max(1, Math.hypot(dx, dy));
        escort.targetPos = {
          x: Math.round(Math.max(80, Math.min(world.map.width - 80, escort.x + (dx / len) * 420))),
          y: Math.round(
            Math.max(
              MOUNTAIN_BAND_Y + 40,
              Math.min(world.map.height - 80, escort.y + (dy / len) * 420)
            )
          ),
        };
        pushCombatTextCue(world, {
          x: escort.x,
          y: escort.y - 26,
          text: 'Fugindo!',
          outcome: 'dodge',
        });
      }
    }
  }

  // v0.40.9: Liquida contratos hunt/Rank S/crise imediatamente (sem WeakMap; exige dano real)
  settleHuntQuestsOnMonsterDeath(world, monster, emitEvent);

  // Passo 6B.1 + v0.40.7: Mecânica assinatura do Rei Slime — divide-se em 2 Slimes comuns ao morrer + registra cooldown natural
  if (monster.species === 'king_slime') {
    registerKingSlimeDefeatCooldown(world, monster.slimeFieldVillageId);
    if (!world.monsters) world.monsters = [];
    const maxGlobal = getMaxGlobalMonsters(world);
    const aliveCount = world.monsters.filter((m) => m.state !== 'dead').length;
    const slotsAvailable = Math.max(0, maxGlobal - aliveCount);
    const spawnCount = Math.min(2, slotsAvailable);
    const offsets: Array<[number, number]> = [
      [-26, 8],
      [26, -8],
    ];
    for (let i = 0; i < spawnCount; i++) {
      let sx = monster.x + offsets[i][0];
      let sy = monster.y + offsets[i][1];
      if (isPointInWater(sx, sy, world.map, 16)) {
        sx = monster.x;
        sy = monster.y;
      }
      const splitSlime = createMonsterEntity(
        `mon_split_${world.nextId++}`,
        'slime',
        Math.round(sx),
        Math.round(sy),
        monster.dungeonId,
        rng,
        getWorldRules(world).monsterStatMultiplier
      );
      splitSlime.homeX = monster.homeX;
      splitSlime.homeY = monster.homeY;
      splitSlime.canEnterCentralChunk = monster.canEnterCentralChunk;
      splitSlime.isDivineSummon = monster.isDivineSummon;
      if (monster.slimeFieldVillageId) {
        splitSlime.slimeFieldVillageId = monster.slimeFieldVillageId;
      }
      splitSlime.state = killer && killer.alive ? 'chasing' : 'patrolling';
      splitSlime.aggroTargetId = killer && killer.alive ? killer.id : null;
      world.monsters.push(splitSlime);
    }
    if (spawnCount > 0) {
      pushCombatTextCue(world, {
        x: monster.x,
        y: monster.y - 26,
        text: 'Dividiu!',
        outcome: 'hit',
      });
      pushVisualEffectCue(world, {
        kind: 'forage_leaves',
        x: monster.x,
        y: monster.y - 10,
        color: '#6BBF59',
      });
      emitEvent?.(
        'monster',
        `Ao cair, o Rei Slime se dividiu em ${spawnCount} Slimes menores!`,
        { x: monster.x, y: monster.y }
      );
    }
  }

  // Corpo fresco sempre registrado (inclusive em abates monstro-vs-monstro para alimentação)
  registerWorldCorpse(world, {
    entityId: monster.id,
    kind: 'monster',
    subKind: monster.species,
    x: monster.x,
    y: monster.y,
    ttl: 20 + Math.round(rng() * 5),
  });

  // TRAVA ECONÔMICA CRÍTICA: loot_pouch, peles, XP e diário SÓ existem se o golpe fatal vier de um humano!
  if (killedByHuman && killer) {
    const dropProfile = MONSTER_DROP_TABLE[monster.species];
    const isRogue = Boolean(killer.guildMember && killer.guildClass === 'Ladrão');
    const baseCoinsDrop =
      spec.minCoins + Math.floor(rng() * Math.max(1, spec.maxCoins - spec.minCoins + 1));
    const coinsDrop = isRogue
      ? Math.max(1, Math.round(baseCoinsDrop * 1.15))
      : baseCoinsDrop;

    if (spec.peltDrop > 0 && canFitInAgentBag(killer, 'pelts', spec.peltDrop)) {
      killer.carryingPelts = (killer.carryingPelts ?? 0) + spec.peltDrop;
      recordLedgerFlow('pelts', 'created', 'external', 'agent_carry', spec.peltDrop, 'monster_pelt_drop', {
        entityId: killer.id,
        time: world.time,
      });
    }

    let specialDrop: SpecialItem | null = null;
    if (spec.guaranteedRelic || (spec.relicChance > 0 && rng() < spec.relicChance)) {
      specialDrop = rollSpecialItem(world, rng);
    }

    // Rola raridade e eventual item raro/lendário para o Saquinho de Loot físico (+15% para Ladrão)
    // No início do Ano 1 (< Dia 24), reduz chance de drop pesado/raro em monstros comuns para evitar inflação precoce
    const earlyDropScale = !monster.isBoss && world.time.totalDays < 24 ? 0.5 : 1;
    const rawRarityRoll = rng();
    const rarityRoll = isRogue ? Math.max(0, rawRarityRoll - 0.15) : rawRarityRoll;
    let pouchRarity: ItemRarity = 'Comum';
    const effLegendaryChance = dropProfile.legendaryDropChance * earlyDropScale;
    const effRareChance = dropProfile.rareDropChance * earlyDropScale;
    if (monster.isBoss || rarityRoll < effLegendaryChance) {
      pouchRarity = 'Lendário';
    } else if (rarityRoll < effLegendaryChance + effRareChance) {
      pouchRarity = 'Raro';
    }

    let craftedDrop: CraftedItem | null = null;
    if (monster.isBoss || monster.dangerTier >= 3) {
      const sunblade = tryRollUniqueSunblade(world, rng);
      if (sunblade) {
        craftedDrop = sunblade;
        pouchRarity = 'Único';
      }
    }

    if (!craftedDrop && pouchRarity !== 'Comum') {
      const allowHeavyInDrop = monster.isBoss || world.time.totalDays >= 24;
      const eligibleRecipes = FORGE_RECIPES.filter(
        (r) =>
          r.stage === '5A' &&
          (monster.isBoss ? r.forgeLevelRequired === 2 : r.forgeLevelRequired === 1) &&
          (allowHeavyInDrop || r.armorCategory !== 'heavy')
      );
      const chosenRecipe =
        eligibleRecipes[Math.floor(rng() * eligibleRecipes.length)] ?? FORGE_RECIPES[0];
      if (chosenRecipe) {
        // Delega para buildCraftedItemFromRecipe sem consumir rng extra (preserva seeds determinísticas)
        const baseCrafted = buildCraftedItemFromRecipe(
          world,
          chosenRecipe,
          pouchRarity,
          undefined,
          () => 0
        );
        craftedDrop = {
          ...baseCrafted,
          id: `drop_${world.nextId++}`,
          name:
            pouchRarity === 'Lendário'
              ? `${chosenRecipe.name} Ancestral`
              : `${chosenRecipe.name} Fina`,
        };
      }
    }

    spawnLootPouch(world, {
      x: monster.x,
      y: monster.y,
      coins: coinsDrop,
      dungeonLoot: dropProfile.dungeonLoot,
      materials: dropProfile.materials,
      craftedItem: craftedDrop,
      specialItem: specialDrop,
      rarity: pouchRarity,
      isHighRarity:
        pouchRarity === 'Único' ||
        monster.isBoss ||
        pouchRarity === 'Lendário' ||
        Boolean(specialDrop),
      neverExpires: pouchRarity === 'Único',
      sourceName: monster.name,
    });

    // Acumula abates no Campo de Slimes de origem para gatilho natural do Rei Slime
    if (
      monster.species === 'slime' &&
      monster.slimeFieldVillageId &&
      world.slimeFields?.[monster.slimeFieldVillageId]
    ) {
      world.slimeFields[monster.slimeFieldVillageId].kills += 1;
    }

    addMoodMemory(killer, 'combat_victory', world.time.totalDays);

    // v0.40.7: XP em grupo (45% igualitário / 40% contribuição / 15% golpe final) + decaimento exclusivo de Slime comum
    const nowSec = world.elapsedRealSeconds ?? 0;
    const rawMap = monsterCombatParticipants.get(monster);
    const activeEntries: Array<{ agent: Agent; damage: number; effectiveHealed: number }> = [];
    if (rawMap && rawMap.size > 0) {
      for (const [agentId, entry] of rawMap.entries()) {
        if (nowSec - entry.lastSec > 18) continue;
        if (entry.damage <= 0 && entry.effectiveHealed <= 0) continue;
        const ag = world.agents.find((a) => a.id === agentId && a.alive && a.species === 'human');
        if (ag) {
          activeEntries.push({
            agent: ag,
            damage: entry.damage,
            effectiveHealed: entry.effectiveHealed,
          });
        }
      }
    }
    if (activeEntries.length === 0) {
      activeEntries.push({ agent: killer, damage: 1, effectiveHealed: 0 });
    }
    monsterCombatParticipants.delete(monster);

    const n = activeEntries.length;
    if (n === 1) {
      const solo = activeEntries[0].agent;
      const slimeMult = getSlimeCombatXpMultiplier(solo.level, monster.species);
      if (slimeMult > 0) {
        const finalXp = Math.max(1, Math.round(spec.xpReward * slimeMult));
        grantCharacterXp(solo, finalXp, world, emitEvent);
      }
    } else {
      const pool = Math.round(spec.xpReward * Math.min(1.4, 1 + 0.15 * (n - 1)));
      const killerInList = activeEntries.some((e) => e.agent.id === killer.id);
      const equalPool = killerInList ? pool * 0.45 : pool * (45 / 85);
      const contribPool = killerInList ? pool * 0.4 : pool * (40 / 85);
      const killerBonusPool = killerInList ? pool * 0.15 : 0;
      const totalWeight = activeEntries.reduce(
        (sum, e) => sum + e.damage + e.effectiveHealed * 0.8,
        0
      );

      for (const entry of activeEntries) {
        const weight = entry.damage + entry.effectiveHealed * 0.8;
        const equalShare = equalPool / n;
        const contribShare =
          totalWeight > 0 ? contribPool * (weight / totalWeight) : contribPool / n;
        const killShare = entry.agent.id === killer.id ? killerBonusPool : 0;
        const rawShare = equalShare + contribShare + killShare;
        const slimeMult = getSlimeCombatXpMultiplier(entry.agent.level, monster.species);
        if (slimeMult <= 0) continue;
        const finalXp = Math.max(1, Math.round(rawShare * slimeMult));
        grantCharacterXp(entry.agent, finalXp, world, emitEvent);
      }
    }

    const biomeName =
      getChunkBiomeAt(monster.x, monster.y, world.map)?.name ?? 'as terras selvagens';
    const dropHint =
      monster.isBoss || pouchRarity === 'Lendário'
        ? ' deixando um saque dourado no chão!'
        : ' deixando um saquinho de espólios.';
    const killMsg = monster.isBoss
      ? `Feito histórico! ${killer.name} derrotou ${monster.name} em ${biomeName},${dropHint}`
      : `${killer.name} abateu ${monster.name} em ${biomeName},${dropHint}`;

    withBackstageCause(
      'monsters',
      monster.isBoss ? 'boss_monster_killed' : 'monster_killed',
      {
        actorId: killer.id,
        targetId: monster.id,
        villageId: killer.villageId,
        time: world.time,
        summary: killMsg,
        data: { species: monster.species, dangerTier: monster.dangerTier, isBoss: Boolean(monster.isBoss) },
      },
      () => {
        addDiaryEntry(killer, world.time, killMsg, 'milestone');
        if (monster.isBoss || monster.dangerTier >= 3) {
          notifyProtagonistEvent(world, killer, 'milestone', killMsg);
          if (emitEvent) {
            emitEvent('monster', killMsg, {
              agentId: killer.id,
              x: monster.x,
              y: monster.y,
            });
          }
        }
      }
    );
  }

  // Atualiza status da Dungeon vinculada quando todos os guardiões forem derrotados
  if (monster.dungeonId && world.dungeons) {
    const dungeon = world.dungeons.find((d) => d.id === monster.dungeonId);
    if (dungeon && dungeon.state === 'active' && !dungeon.isInfinitePortal) {
      const remaining = (world.monsters ?? []).filter(
        (m) => m.dungeonId === dungeon.id && m.state !== 'dead' && m.hp > 0
      ).length;
      if (remaining === 0) {
        dungeon.state = dungeon.isBossLair ? 'dormant' : 'cleared';
        dungeon.clearedDay = world.time.totalDays;
        if (emitEvent) {
          withBackstageCause(
            'dungeon',
            'dungeon_cleared',
            {
              actorId: killer?.id,
              targetId: dungeon.id,
              villageId: killer?.villageId,
              time: world.time,
              summary: `${dungeon.name} limpo`,
              data: { isBossLair: Boolean(dungeon.isBossLair), monsterSpecies: monster.species },
            },
            () => {
              emitEvent(
                'dungeon',
                dungeon.isBossLair
                  ? `${dungeon.name} foi conquistado e silenciou após a queda de ${monster.name}!`
                  : killer
                    ? `${dungeon.name} foi limpo por ${killer.name}; o baú está desprotegido.`
                    : `${dungeon.name} ficou sem guardiões; o baú está desprotegido.`,
                {
                  ...(killer ? { agentId: killer.id } : {}),
                  dungeonId: dungeon.id,
                  x: dungeon.x,
                  y: dungeon.y,
                }
              );
            }
          );
        }
      }
    }
  }
}

/**
 * Ataque D&D de um Monstro contra um Habitante (inclui matilha do Lobo, teia da Aranha,
 * Sopro de Fogo do Dragão a cada 3º ataque, proteção de baixa população e espinhos).
 */
export function resolveMonsterAttackAgent(
  monster: Monster,
  defender: Agent,
  world: WorldState,
  rng: () => number
): { resolution: AttackResolution; preventedDeath: boolean; died: boolean; usedFireBreath: boolean } {
  const spec = MONSTER_CATALOG[monster.species];
  monster.attackAnimTimer = 0.36;
  monster.attackCount += 1;

  // v0.40.9: Matilha isolada por espécie e vínculo estrutural escortLeaderId (elimina vazamento cross-species)
  let packBonus = 0;
  let hasActiveHowlBuff = false;
  if (world.monsters) {
    if (monster.species === 'wolf') {
      const livingAlpha = getLivingAlphaLeaderInRange(world, monster, ALPHA_WOLF_PACK_RADIUS);
      if (livingAlpha) {
        packBonus = 1;
        hasActiveHowlBuff = (monster.howlActiveTimer ?? 0) > 0;
      }
    } else if (monster.species === 'alpha_wolf') {
      if (hasLivingBoundEscortInRange(world, monster, ALPHA_WOLF_PACK_RADIUS)) {
        packBonus = 1;
      }
      hasActiveHowlBuff = (monster.howlActiveTimer ?? 0) > 0;
    } else if (spec.archetypes.includes('pack')) {
      const hasPackAlly = world.monsters.some(
        (other) =>
          other.id !== monster.id &&
          other.species === monster.species &&
          other.state !== 'dead' &&
          other.hp > 0 &&
          Math.hypot(other.x - monster.x, other.y - monster.y) < 90
      );
      if (hasPackAlly) packBonus = 1;
    }
  }

  const isCleaveStrike =
    Boolean(spec.cleaveEveryHits) &&
    monster.attackCount % (spec.cleaveEveryHits ?? 3) === 0;
  const usedFireBreath = monster.species === 'dragon' && monster.attackCount % 3 === 0;
  const usedMagicBolt = monster.species === 'lich' || monster.species === 'flameskull';
  if (usedFireBreath) {
    pushVisualEffectCue(world, {
      kind: 'fire_breath',
      x: monster.x + monster.facing * 24,
      y: monster.y - 46,
      toX: defender.x,
      toY: defender.y - 16,
      direction: monster.facing,
      color: '#F27127',
    });
  } else if (usedMagicBolt) {
    pushVisualEffectCue(world, {
      kind: 'magic_bolt',
      x: monster.x + monster.facing * 18,
      y: monster.y - 42,
      toX: defender.x,
      toY: defender.y - 16,
      direction: monster.facing,
      color: monster.species === 'flameskull' ? '#F97316' : '#A855F7',
    });
  }

  const isMonsterRanged =
    spec.archetypes.includes('ranged_backline') || monsterHasTag(monster.species, 'ranged');
  const flankingAllies = defender.nemesis
    ? (world.monsters ?? []).filter(
        (other) =>
          other.id !== monster.id &&
          other.state !== 'dead' &&
          other.hp > 0 &&
          Math.hypot(other.x - defender.x, other.y - defender.y) <= 95
      ).length +
      world.agents.filter(
        (other) =>
          other.alive &&
          other.id !== defender.id &&
          other.species !== defender.species &&
          !other.unconscious &&
          !other.inDungeonId &&
          !other.captiveInStructureId &&
          !isNemesisHidden(other, world) &&
          Math.hypot(other.x - defender.x, other.y - defender.y) <= 95
      ).length
    : 0;
  const nemMods = getNemesisCombatModifiers(null, defender, world, {
    isRanged: isMonsterRanged && !usedMagicBolt && !usedFireBreath,
    isMagic: usedMagicBolt || usedFireBreath,
    flankingAllies,
  });
  const baseTargetAc = Math.max(8, computeAgentArmorClass(defender) - (spec.ignoresAc ?? 0));
  const targetAc =
    nemMods.targetAcDelta !== 0
      ? clampNemesisTargetAc(baseTargetAc, nemMods.targetAcDelta)
      : baseTargetAc;
  const { armorBonus, shieldBonus } = getAgentEquipmentDefense(defender);
  const agiMod = getStatModifier(defender.stats.agi);

  const hasDisadvantage =
    (monster.disadvantageTimer ?? 0) > 0 || monster.hp / monster.maxHp < 0.25;
  const monsterAdvantage: RollAdvantageMode =
    packBonus > 0 && hasDisadvantage
      ? 'normal'
      : packBonus > 0
        ? 'advantage'
        : hasDisadvantage
          ? 'disadvantage'
          : 'normal';

  const baseRes = resolveAttackRoll(
    {
      attackBonus: monster.attackBonus + packBonus + nemMods.attackBonusDelta,
      damageDie: monster.damageDie,
      damageBonus: monster.damageBonus,
      targetAc,
      targetArmorAndShield: armorBonus + shieldBonus,
      targetAgiMod: agiMod,
      advantage: monsterAdvantage,
    },
    rng
  );

  let damage = baseRes.damage;
  if (damage > 0) {
    // 2º dado para Chefes (2d6)
    if (spec.damageDiceCount > 1) {
      damage += rollDie(monster.damageDie, rng);
    }
    if (usedFireBreath) {
      damage += rollDie(4, rng);
    }
    if (isCleaveStrike) {
      damage += 1;
    }
    if (hasActiveHowlBuff) {
      damage += 1;
    }
    // Aranha Gigante: 30% de chance de aplicar lentidão leve (3s) + 1 dano venenoso (reduzido pela Resiliência Anã)
    if (monster.species === 'spider' && rng() < 0.3) {
      const dwarfResilient = hasDwarvenResilience(defender);
      defender.slowTimer = Math.max(defender.slowTimer ?? 0, dwarfResilient ? 1.5 : 3.0);
      if (!dwarfResilient) {
        damage += 1;
      }
    }
    if (spec.appliesSlowSec) {
      const dwarfResilient = hasDwarvenResilience(defender);
      defender.slowTimer = Math.max(
        defender.slowTimer ?? 0,
        dwarfResilient ? spec.appliesSlowSec * 0.5 : spec.appliesSlowSec
      );
    }
    if (spec.appliesMudPenaltySec) {
      defender.disadvantageTimer = Math.max(
        defender.disadvantageTimer ?? 0,
        spec.appliesMudPenaltySec
      );
    }
    if (monsterHasTag(monster.species, 'poison')) {
      damage = applyPoisonOrToxicResistance(defender, damage);
    }
    if (spec.archetypes.includes('poison_dot')) {
      damage += applyPoisonOrToxicResistance(defender, 1);
    }
    if (spec.lifestealAmount && monster.hp < monster.maxHp) {
      monster.hp = Math.min(monster.maxHp, monster.hp + spec.lifestealAmount);
    }
    // Redução fixa de dano de armaduras/escudos forjados + traços Nêmesis + desgaste suave
    const dr = getAgentDamageReduction(defender) + nemMods.flatDamageReductionBonus;
    damage = Math.max(1, damage + nemMods.extraIncomingDamage - dr);
    defender.lastAttackerId = null;
    const armorWear = spec.archetypes.includes('armor_shred')
      ? spec.lightArmorShred
        ? 2
        : 3
      : 1;
    wearEquipmentDurability(defender, 'armor', armorWear, world);
    if (defender.equipment?.hasShield) wearEquipmentDurability(defender, 'shield', 1, world);
  }

  if (damage <= 0) {
    pushCombatTextCue(world, {
      x: defender.x,
      y: defender.y - 34,
      text:
        baseRes.outcome === 'block'
          ? 'Bloqueio'
          : baseRes.outcome === 'dodge'
            ? 'Esquiva'
            : 'Errou',
      outcome: baseRes.outcome,
      targetAgentId: defender.id,
    });
    if (!monster.dungeonId && !defender.inDungeonId && (baseRes.outcome === 'block' || baseRes.outcome === 'dodge')) {
      pushSurfaceCombatVfxCue(world, {
        kind: baseRes.outcome === 'block' ? 'block_parry' : 'dodge_ghost',
        x: monster.x,
        y: monster.y,
        targetX: defender.x,
        targetY: defender.y,
        facing: defender.facing,
        targetEntityId: defender.id,
      });
    }
    return { resolution: baseRes, preventedDeath: false, died: false, usedFireBreath };
  }

  const isDefenderSettled = Boolean(!defender.isUnsettled && defender.villageId !== '');
  const aliveCount = world.agents.filter(
    (a) => a.alive && a.species === 'human' && !a.isUnsettled && a.villageId !== ''
  ).length;
  const lowPopProtected =
    isDefenderSettled &&
    getWorldRules(world).earlyDeathProtection &&
    defender.species === 'human' &&
    aliveCount <= LOW_POP_PROTECTION_MAX_ALIVE;
  const minFloor = lowPopProtected
    ? Math.max(1, Math.ceil((defender.maxHp * LOW_POP_SAFE_HP_FLOOR_PCT) / 100))
    : 0;

  const expectedHp = (Math.max(0, Math.min(100, defender.needs.health)) / 100) * defender.maxHp;
  const rawRemaining =
    (Math.abs(defender.hp - expectedHp) > 0.6 ? expectedHp : defender.hp) - damage;
  const preventedDeath = lowPopProtected && rawRemaining <= minFloor;

  applyAgentHpDelta(defender, -damage, minFloor);
  if (defender.alive && !defender.unconscious && damage > 0) {
    tryInflictSevereWound(defender, damage, world, rng);
  }

  pushCombatTextCue(world, {
    x: defender.x,
    y: defender.y - 34,
    text: baseRes.outcome === 'crit' ? `-${damage}!` : `-${damage}`,
    outcome: baseRes.outcome,
    targetAgentId: defender.id,
  });
  if (!monster.dungeonId && !defender.inDungeonId) {
    const isHeavyBrute =
      monster.isBoss ||
      monster.species === 'troll' ||
      monster.species === 'ancient_troll' ||
      monster.species === 'golem' ||
      monster.species === 'earth_elemental' ||
      monster.species === 'animated_armor' ||
      monster.species === 'shambling_mound';
    const isPoison = monsterHasTag(monster.species, 'poison') || spec.archetypes.includes('poison_dot');
    const vfxKind =
      usedFireBreath || usedMagicBolt
        ? 'magic_cast'
        : isHeavyBrute
          ? 'heavy_impact'
          : 'slash';
    pushSurfaceCombatVfxCue(world, {
      kind: vfxKind,
      x: monster.x,
      y: monster.y,
      targetX: defender.x,
      targetY: defender.y,
      facing: defender.x >= monster.x ? 1 : -1,
      isCrit: baseRes.outcome === 'crit',
      element: usedFireBreath || monster.species === 'flameskull'
        ? 'fire'
        : usedMagicBolt
          ? 'arcane'
          : isPoison
            ? 'poison'
            : undefined,
      targetEntityId: defender.id,
    });
  }

  if (
    defender.equipment?.specialItem?.effect === 'thorns' &&
    defender.equipment.hasShield &&
    isEquipmentSlotIntact(defender, 'shield') &&
    monster.hp > 0
  ) {
    const reflected = rollDie(2, rng);
    monster.hp = Math.max(0, monster.hp - reflected);
    monster.hitAnimTimer = 0.22;
    pushCombatTextCue(world, {
      x: monster.x,
      y: monster.y - Math.round(spec.targetHeight * 0.6),
      text: `-${reflected}`,
      outcome: 'hit',
      targetAgentId: defender.id,
    });
    if (monster.hp <= 0) {
      handleMonsterDefeated(monster, defender, world, rng);
    }
  }

  if (defender.unconscious) {
    if (lowPopProtected) {
      return {
        resolution: { ...baseRes, damage },
        preventedDeath: true,
        died: false,
        usedFireBreath,
      };
    }
    const killedWhileDown = applyHitToUnconsciousAgent(defender, baseRes.outcome === 'crit', world);
    return {
      resolution: { ...baseRes, damage },
      preventedDeath: false,
      died: killedWhileDown,
      usedFireBreath,
    };
  }

  if (defender.species === 'goblin' || defender.species === 'bandit') {
    const isHeavyCrit =
      baseRes.outcome === 'crit' &&
      damage >= Math.max(6, Math.round(defender.maxHp * 0.22));
    checkAndTriggerMountDismount(defender, world, {
      isHeavyCrit,
      force: Boolean(defender.unconscious),
    });
  }

  let died = false;
  if (!lowPopProtected && defender.hp <= 0) {
    if (defender.species === 'goblin' || defender.species === 'bandit') {
      const cheated = tryTriggerNemesisCheatedDeath(defender, world, rng);
      if (cheated) {
        return {
          resolution: { ...baseRes, damage },
          preventedDeath: false,
          died: false,
          usedFireBreath,
        };
      }
      checkAndTriggerMountDismount(defender, world, { force: true });
    }
    if (isMassiveBossLethalHit(defender, damage, monster.isBoss)) {
      died = true;
    } else if (tryTriggerRelentlessEndurance(defender, world, lowPopProtected)) {
      died = false;
    } else {
      enterUnconsciousState(defender, world, monster.name);
      died = false;
    }
  }
  return {
    resolution: { ...baseRes, damage },
    preventedDeath,
    died,
    usedFireBreath,
  };
}

/**
 * Atualiza a IA territorial, animações, regeneração do Troll e combate de todos os monstros.
 * Garante estritamente a coleira territorial (`leashRadius`) para nenhum monstro invadir o Chunk (1,1).
 */
function stepMonsterMoveTowardWithBridge(
  m: Monster,
  targetX: number,
  targetY: number,
  step: number,
  allowCentral: boolean,
  effectiveLeashRadius: number,
  waterStepMargin: number,
  world: WorldState,
  minVillageCenterDist = 0
): boolean {
  const dx = targetX - m.x;
  const dy = targetY - m.y;
  const dist = Math.max(1, Math.hypot(dx, dy));
  const villages = world.villages ?? [];
  const curDistHome = Math.hypot(m.x - m.homeX, m.y - m.homeY);
  const currentlyOutsideLeash = curDistHome > effectiveLeashRadius;
  const currentlyInVillageChunk = !allowCentral && isPointInAnyVillageChunk(world, m.x, m.y, 25);
  const homeOutsideVillageChunk = !isPointInAnyVillageChunk(world, m.homeX, m.homeY, 25);
  const canStep = (px: number, py: number, ignoreLeashForBridge = false): boolean => {
    if (px < 64 || px > world.map.width - 64 || py < MOUNTAIN_BAND_Y + 32 || py > world.map.height - 64) {
      return false;
    }
    const nextDistHome = Math.hypot(px - m.homeX, py - m.homeY);
    if (!allowCentral && isPointInAnyVillageChunk(world, px, py, 25)) {
      if (!(currentlyInVillageChunk && homeOutsideVillageChunk && nextDistHome < curDistHome - 0.1)) {
        return false;
      }
    }
    if (minVillageCenterDist > 0 && villages.length > 0) {
      for (const v of villages) {
        if (Math.hypot(px - v.centerX, py - v.centerY) < minVillageCenterDist) {
          return false;
        }
      }
    }
    if (!ignoreLeashForBridge && nextDistHome > effectiveLeashRadius) {
      if (!(currentlyOutsideLeash && nextDistHome < curDistHome - 0.1)) {
        return false;
      }
    }
    return !isPointInWater(px, py, world.map, waterStepMargin) || isPointOnBridge(px, py, world.map.bridge);
  };

  // Navegação ativa pela ponte ANTES de deslizar pela margem se o alvo estiver na outra margem
  const bridge = world.map.bridge;
  const needBridge =
    isBridgeActive(bridge) &&
    !arePointsSameSideOfRiver(m.x, m.y, targetX, targetY, world.map);
  if (needBridge) {
    const { ax, ay } = getBridgeCrossingAxis(bridge);
    const pxAxis = -ay;
    const pyAxis = ax;
    const relX = m.x - bridge.x;
    const relY = m.y - bridge.y;
    const sideDot = relX * ax + relY * ay;
    const perpDot = relX * pxAxis + relY * pyAxis;
    const targetDot = (targetX - bridge.x) * ax + (targetY - bridge.y) * ay;
    const halfSpan = Math.max(36, bridge.width * 0.54);

    let wpX = bridge.x;
    let wpY = bridge.y;
    if (isPointOnBridge(m.x, m.y, bridge)) {
      const exitSign = targetDot >= 0 ? 1 : -1;
      wpX = bridge.x + exitSign * ax * (halfSpan + 24);
      wpY = bridge.y + exitSign * ay * (halfSpan + 24);
    } else {
      const entrySign = sideDot >= 0 ? 1 : -1;
      const entryX = bridge.x + entrySign * ax * halfSpan;
      const entryY = bridge.y + entrySign * ay * halfSpan;
      if (Math.abs(perpDot) > 28 || Math.abs(sideDot) > halfSpan + 22) {
        wpX = entryX;
        wpY = entryY;
      } else {
        const exitSign = targetDot >= 0 ? 1 : -1;
        wpX = bridge.x + exitSign * ax * (halfSpan + 24);
        wpY = bridge.y + exitSign * ay * (halfSpan + 24);
      }
    }

    const bdx = wpX - m.x;
    const bdy = wpY - m.y;
    const bDist = Math.max(1, Math.hypot(bdx, bdy));
    const bNx = m.x + (bdx / bDist) * step;
    const bNy = m.y + (bdy / bDist) * step;
    if (Math.abs(bdx) > 1.5) m.facing = bdx >= 0 ? 1 : -1;

    if (canStep(bNx, bNy, true)) {
      m.x = bNx;
      m.y = bNy;
      m.walkPhase += step * 0.17;
      return true;
    }
    if (canStep(bNx, m.y, true)) {
      m.x = bNx;
      m.walkPhase += step * 0.17;
      return true;
    }
    if (canStep(m.x, bNy, true)) {
      m.y = bNy;
      m.walkPhase += step * 0.17;
      return true;
    }
  }

  const rawNx = m.x + (dx / dist) * step;
  const rawNy = m.y + (dy / dist) * step;
  if (Math.abs(dx) > 1.5) m.facing = dx >= 0 ? 1 : -1;

  if (canStep(rawNx, rawNy)) {
    m.x = rawNx;
    m.y = rawNy;
    m.walkPhase += step * 0.17;
    return true;
  }
  if (canStep(rawNx, m.y)) {
    m.x = rawNx;
    m.walkPhase += step * 0.17;
    return true;
  }
  if (canStep(m.x, rawNy)) {
    m.y = rawNy;
    m.walkPhase += step * 0.17;
    return true;
  }

  return false;
}

// Acumulador transitório de hibernação em névoa para mapas 5×5+ (0 bytes no save)
const monsterFogHibernationAccum = new WeakMap<Monster, number>();
const MONSTER_FOG_HIBERNATION_INTERVAL_SEC = 1.5;
// Cooldown transitório de recuo territorial e detector de impasse em perseguição (0 bytes no save)
const monsterLeashRetreatUntilSec = new WeakMap<Monster, number>();
const monsterChaseStallByRef = new WeakMap<
  Monster,
  { targetId: string; timer: number; lastDist: number }
>();
const MONSTER_LEASH_RETREAT_COOLDOWN_SEC = 4.5;
const MONSTER_CHASE_STALL_TIMEOUT_SEC = 1.2;

export interface StepMonstersOptions {
  skipDistantPassive?: boolean;
  onlyDistantPassive?: boolean;
}

export function isMonsterDistantPassive(
  world: WorldState,
  m: Monster
): boolean {
  if (world.divineEyeActive) return false;
  const spec = MONSTER_CATALOG[m.species];
  if (spec.isBoss || m.isDivineSummon || m.aggroTargetId) return false;
  if (m.summonedById && m.targetVillageId) return false;
  if ((m.moraleFleeTimer ?? 0) > 0) return false;
  if (hasActiveWhisperOverride(m, world)) return false;
  if (m.state === 'fighting' || m.state === 'chasing' || m.state === 'fleeing') return false;
  const radiusSq = 900 * 900;
  for (let vi = 0; vi < world.villages.length; vi++) {
    const v = world.villages[vi];
    const dxV = v.centerX - m.x;
    const dyV = v.centerY - m.y;
    if (dxV * dxV + dyV * dyV <= radiusSq) return false;
  }
  for (let ai = 0; ai < world.agents.length; ai++) {
    const ag = world.agents[ai];
    if (!ag.alive || ag.species !== 'human') continue;
    const dxA = ag.x - m.x;
    const dyA = ag.y - m.y;
    if (dxA * dxA + dyA * dyA <= radiusSq) return false;
  }
  const activeCaravan = world.merchantCaravan ?? null;
  if (activeCaravan) {
    const dxC = activeCaravan.x - m.x;
    const dyC = activeCaravan.y - m.y;
    if (dxC * dxC + dyC * dyC <= radiusSq) return false;
  }
  return true;
}

export function stepMonsters(
  world: WorldState,
  dt: number,
  rng: () => number,
  onAgentKilledByMonster: (agent: Agent, monster: Monster) => void,
  onAgentDamagedByMonster?: (agent: Agent, monster: Monster) => void,
  options?: StepMonstersOptions
): void {
  const monsters = world.monsters;
  if (!monsters || monsters.length === 0) return;

  const isExpandedMap = world.map.width > WORLD_WIDTH_TOTAL;
  const activeCaravan = world.merchantCaravan ?? null;
  const fogBytes =
    isExpandedMap && world.fogOfWar ? getCachedFogBytes(world.fogOfWar) : undefined;
  const skipDistant = Boolean(options?.skipDistantPassive);
  const onlyDistant = Boolean(options?.onlyDistantPassive);

  for (let i = monsters.length - 1; i >= 0; i--) {
    const m = monsters[i];
    const spec = MONSTER_CATALOG[m.species];

    if (skipDistant || onlyDistant) {
      const distantPassive = isMonsterDistantPassive(world, m);
      if (skipDistant && distantPassive) continue;
      if (onlyDistant && !distantPassive) continue;
    }

    if (m.attackAnimTimer > 0) m.attackAnimTimer = Math.max(0, m.attackAnimTimer - dt);
    if (m.hitAnimTimer > 0) m.hitAnimTimer = Math.max(0, m.hitAnimTimer - dt);
    if (m.combatCooldown > 0) m.combatCooldown = Math.max(0, m.combatCooldown - dt);
    if ((m.disadvantageTimer ?? 0) > 0) {
      m.disadvantageTimer = Math.max(0, (m.disadvantageTimer ?? 0) - dt);
    }
    if (m.fireSuppressedTimer > 0) {
      m.fireSuppressedTimer = Math.max(0, m.fireSuppressedTimer - dt);
    }
    if ((m.howlCooldown ?? 0) > 0) {
      m.howlCooldown = Math.max(0, (m.howlCooldown ?? 0) - dt);
    }
    if ((m.howlActiveTimer ?? 0) > 0) {
      m.howlActiveTimer = Math.max(0, (m.howlActiveTimer ?? 0) - dt);
    }

    if (m.state === 'dead' || m.hp <= 0) {
      m.state = 'dead';
      m.fadeTimer -= dt;
      if (m.fadeTimer <= 0) {
        monsters.splice(i, 1);
      }
      continue;
    }

    // Hibernação leve em névoa: monstros sob Fog of War não explorado e distantes de humanos/caravanas
    // rodam em cadência controlada suave (respeitando divineEyeActive e sem saltos de 1.5s num único frame).
    // Quando chamado via pass dedicado de hibernação espacial (`onlyDistantPassive`), não re-acumula.
    // v0.40.7: Throttle dedicado mobile (0.35s) para Slimes ociosos de Campo de Slimes sem agentes a <= 340px
    let stepDt = dt;
    const whisperOverrideActive = hasActiveWhisperOverride(m, world);
    if (
      !onlyDistant &&
      !whisperOverrideActive &&
      m.slimeFieldVillageId &&
      m.species === 'slime' &&
      !m.aggroTargetId &&
      m.state === 'patrolling'
    ) {
      const wakeRadiusSq = SLIME_FIELD_WAKE_RADIUS * SLIME_FIELD_WAKE_RADIUS;
      let agentNearby = false;
      for (let ai = 0; ai < world.agents.length; ai++) {
        const ag = world.agents[ai];
        if (!ag.alive) continue;
        if (ag.species !== 'human' && ag.species !== 'goblin' && ag.species !== 'bandit') continue;
        const dxA = ag.x - m.x;
        const dyA = ag.y - m.y;
        if (dxA * dxA + dyA * dyA <= wakeRadiusSq) {
          agentNearby = true;
          break;
        }
      }
      if (!agentNearby) {
        const accum = (slimeFieldIdleThrottleAccum.get(m) ?? 0) + dt;
        if (accum < SLIME_FIELD_IDLE_THROTTLE_SEC) {
          slimeFieldIdleThrottleAccum.set(m, accum);
          m.vx = 0;
          m.vy = 0;
          continue;
        }
        slimeFieldIdleThrottleAccum.set(m, 0);
        stepDt = accum;
      } else {
        slimeFieldIdleThrottleAccum.set(m, 0);
      }
    } else if (
      !onlyDistant &&
      !whisperOverrideActive &&
      !world.divineEyeActive &&
      !spec.isBoss &&
      !m.isDivineSummon &&
      !(m.summonedById && m.targetVillageId) &&
      (m.moraleFleeTimer ?? 0) <= 0 &&
      !m.aggroTargetId &&
      m.state !== 'fighting' &&
      m.state !== 'chasing' &&
      m.state !== 'fleeing' &&
      world.fogOfWar &&
      !isWorldPointExplored(world.fogOfWar, m.x, m.y, fogBytes)
    ) {
      let nearCivilized = false;
      for (let ai = 0; ai < world.agents.length; ai++) {
        const ag = world.agents[ai];
        if (!ag.alive || ag.species !== 'human') continue;
        const dxA = ag.x - m.x;
        const dyA = ag.y - m.y;
        if (dxA * dxA + dyA * dyA <= 900 * 900) {
          nearCivilized = true;
          break;
        }
      }
      if (!nearCivilized && activeCaravan) {
        const dxC = activeCaravan.x - m.x;
        const dyC = activeCaravan.y - m.y;
        if (dxC * dxC + dyC * dyC <= 900 * 900) nearCivilized = true;
      }
      if (!nearCivilized) {
        const accum = (monsterFogHibernationAccum.get(m) ?? 0) + dt;
        if (accum < 0.35) {
          monsterFogHibernationAccum.set(m, accum);
          m.vx = 0;
          m.vy = 0;
          continue;
        }
        monsterFogHibernationAccum.set(m, 0);
        // Mantém stepDt acumulado para timers lógicos (regen/fome/cooldown); deslocamento físico é clampado em 0.25s nos passos de movimento
        stepDt = accum;
      }
    }

    // Fome exclusiva de espécies carnívoras/predadoras (mortos-vivos/construtos não sentem fome)
    const isPredator = PREDATOR_HUNGER_SPECIES.has(m.species);
    if (isPredator) {
      m.hunger = Math.min(100, (m.hunger ?? 25) + stepDt * 0.45);
    }

    // Regeneração do Troll do Pântano (+3 HP a cada 4s, bloqueada por 8s quando atingido por Fogo)
    if (m.species === 'troll' && m.hp < m.maxHp) {
      if (m.fireSuppressedTimer <= 0) {
        m.regenTimer += stepDt;
        if (m.regenTimer >= TROLL_REGEN_INTERVAL_SEC) {
          m.regenTimer -= TROLL_REGEN_INTERVAL_SEC;
          const prev = m.hp;
          m.hp = Math.min(m.maxHp, m.hp + TROLL_REGEN_AMOUNT);
          if (m.hp > prev) {
            pushCombatTextCue(world, {
              x: m.x,
              y: m.y - 54,
              text: `+${m.hp - prev}`,
              outcome: 'heal',
            });
          }
        }
      } else {
        m.regenTimer = 0;
      }
    }

    const isMarchingLichMinion = Boolean(m.summonedById && m.targetVillageId);
    const marchVillage = isMarchingLichMinion
      ? world.villages.find((v) => v.id === m.targetVillageId) ?? null
      : null;
    const baseAllowCentral = canMonsterEnterCentralChunk(m, world);
    const hasLocalFaunaOrCorpse =
      !isPredator ||
      world.animals.some(
        (an) =>
          an.state !== 'dead' &&
          an.health > 0 &&
          Math.hypot(an.x - m.homeX, an.y - m.homeY) <= m.leashRadius
      ) ||
      (world.corpses ?? []).some(
        (c) => c.ttl > 0 && Math.hypot(c.x - m.homeX, c.y - m.homeY) <= m.leashRadius
      );
    const starvingBorderHunt =
      isPredator &&
      (m.hunger ?? 0) >= 90 &&
      world.time.totalDays > 7 &&
      !hasLocalFaunaOrCorpse;
    const allowCentral = baseAllowCentral || starvingBorderHunt || isMarchingLichMinion;
    const effectiveLeashRadius = isMarchingLichMinion
      ? Math.max(m.leashRadius, world.map.width + world.map.height)
      : starvingBorderHunt
        ? m.leashRadius + 420
        : m.leashRadius;
    const minVillageCenterDist = !baseAllowCentral && starvingBorderHunt && !isMarchingLichMinion ? 200 : 0;
    const waterStepMargin = allowCentral ? 14 : 26;
    const distHome = Math.hypot(m.x - m.homeX, m.y - m.homeY);

    const nowSec = world.elapsedRealSeconds ?? 0;
    const retreatCooldownUntil = monsterLeashRetreatUntilSec.get(m) ?? 0;
    const inLeashRetreatCooldown = nowSec < retreatCooldownUntil;

    // v0.40.9: Fuga por quebra de moral após morte do Lobo Alfa (não altera homeX/Y até o fim; só atualiza em solo seco fora de vila)
    if ((m.moraleFleeTimer ?? 0) > 0) {
      m.moraleFleeTimer = Math.max(0, (m.moraleFleeTimer ?? 0) - stepDt);
      m.state = 'fleeing';
      m.aggroTargetId = null;
      const destX = m.targetPos?.x ?? m.homeX;
      const destY = m.targetPos?.y ?? m.homeY;
      const dx = destX - m.x;
      const dy = destY - m.y;
      const len = Math.hypot(dx, dy);
      if (len > 8) {
        const fleeSpeed = spec.moveSpeed * 1.25;
        const moveDt = Math.min(0.25, stepDt);
        const nx = m.x + (dx / len) * fleeSpeed * moveDt;
        const ny = m.y + (dy / len) * fleeSpeed * moveDt;
        if (
          !isPointInWater(nx, ny, world.map, 26) &&
          !isPointInAnyVillageChunk(world, nx, ny, 30) &&
          nx >= 64 &&
          nx <= world.map.width - 64 &&
          ny >= MOUNTAIN_BAND_Y + 32 &&
          ny <= world.map.height - 64
        ) {
          m.x = nx;
          m.y = ny;
          m.facing = dx >= 0 ? 1 : -1;
          m.walkPhase += fleeSpeed * moveDt * 0.16;
        }
      }
      if ((m.moraleFleeTimer ?? 0) <= 0) {
        m.moraleFleeTimer = 0;
        m.state = 'patrolling';
        m.targetPos = null;
        if (
          !isPointInWater(m.x, m.y, world.map, 26) &&
          !isPointInAnyVillageChunk(world, m.x, m.y, 30)
        ) {
          m.homeX = Math.round(m.x);
          m.homeY = Math.round(m.y);
        }
      }
      continue;
    }

    // v0.41.2: Override tático individual temporário do Sussurro Universal (sempre abaixo de moraleFleeTimer e sem alterar escortLeaderId/homeX/Y)
    const whisperOv = getActiveWhisperOverride(m, world);
    if (whisperOv?.kind === 'repel') {
      m.state = 'fleeing';
      m.aggroTargetId = null;
      const moveDt = Math.min(0.25, stepDt);
      const fleeSpeed = spec.moveSpeed * 1.15;
      let awayX = whisperOv.anchorX;
      let awayY = whisperOv.anchorY;
      let nearestHumanDist = 360;
      for (let ai = 0; ai < world.agents.length; ai++) {
        const ag = world.agents[ai];
        if (!ag.alive || ag.unconscious || ag.inDungeonId || ag.species !== 'human') continue;
        const d = Math.hypot(ag.x - m.x, ag.y - m.y);
        if (d < nearestHumanDist) {
          nearestHumanDist = d;
          awayX = ag.x;
          awayY = ag.y;
        }
      }
      const step = computeSafeRepelStep(
        world,
        m.x,
        m.y,
        awayX,
        awayY,
        fleeSpeed * moveDt,
        {
          waterMargin: waterStepMargin,
          forbidVillageChunk: !allowCentral,
          villageMargin: 30,
        }
      );
      if (step) {
        m.x = step.x;
        m.y = step.y;
        if (Math.abs(step.dx) > 0.5) m.facing = step.dx >= 0 ? 1 : -1;
        m.walkPhase += fleeSpeed * moveDt * 0.16;
      } else {
        m.vx = 0;
        m.vy = 0;
      }
      continue;
    } else if (!whisperOv && m.state === 'fleeing' && !m.aggroTargetId) {
      // Restaura autonomia limpa assim que o override temporário de repel expira
      m.state = 'patrolling';
    }

    // Coleira territorial rígida: monstros naturais não ultrapassam leashRadius nem invadem o Chunk Central (1,1),
    // salvo quando predador faminto (>= 90) expande ronda após o Dia 7 ou lacaio de Lich em marcha cross-map.
    if (
      !isMarchingLichMinion &&
      (distHome > effectiveLeashRadius ||
        (!allowCentral && isPointInAnyVillageChunk(world, m.x, m.y, 20)))
    ) {
      m.aggroTargetId = null;
      m.state = 'patrolling';
      m.targetPos = { x: m.homeX, y: m.homeY };
      monsterLeashRetreatUntilSec.set(m, nowSec + MONSTER_LEASH_RETREAT_COOLDOWN_SEC);
      monsterChaseStallByRef.delete(m);
    }

    // Imunidade a fuga (<25% HP) sob Uivo Feroz ativo (com Lobo Alfa vivo em <= 140px para escoltas)
    const howlFleeImmune =
      (m.howlActiveTimer ?? 0) > 0 &&
      (m.species === 'alpha_wolf' ||
        Boolean(getLivingAlphaLeaderInRange(world, m, ALPHA_WOLF_PACK_RADIUS)));

    // Recuo natural em HP crítico (< 25%) para monstros não-destemidos (Slime, Lobo, Aranha)
    if (spec.canFlee && !howlFleeImmune && m.hp / m.maxHp < 0.25 && m.aggroTargetId) {
      m.state = 'fleeing';
    }

    // Procura alvo hostil dentro do raio territorial
    let targetAgent: Agent | null = null;
    if (m.aggroTargetId) {
      targetAgent =
        world.agents.find(
          (a) =>
            a.id === m.aggroTargetId &&
            a.alive &&
            !a.unconscious &&
            !a.captiveInStructureId &&
            !isNemesisHidden(a, world) &&
            a.species === 'human' &&
            !a.isInsideHouse &&
            !a.inDungeonId &&
            !a.activeCamp &&
            (allowCentral || !isPointInAnyVillageChunk(world, a.x, a.y, 24)) &&
            Math.hypot(a.x - m.homeX, a.y - m.homeY) <= effectiveLeashRadius + 60
        ) ?? null;
      if (!targetAgent) {
        m.aggroTargetId = null;
        monsterChaseStallByRef.delete(m);
        if (m.state === 'fighting' || m.state === 'chasing') {
          m.state = 'patrolling';
          m.targetPos = { x: m.homeX, y: m.homeY };
          monsterLeashRetreatUntilSec.set(m, nowSec + MONSTER_LEASH_RETREAT_COOLDOWN_SEC);
        }
      } else if (targetAgent.action === 'fleeing') {
        const blocker = world.agents.find(
          (a) =>
            a.alive &&
            a.species === 'human' &&
            !a.unconscious &&
            !a.isInsideHouse &&
            !a.inDungeonId &&
            a.action === 'defending' &&
            a.targetId === m.id &&
            (allowCentral || !isPointInAnyVillageChunk(world, a.x, a.y, 10)) &&
            Math.hypot(a.x - m.x, a.y - m.y) <= 75
        );
        if (blocker) {
          targetAgent = blocker;
          m.aggroTargetId = blocker.id;
        }
      }
    }

    if (!targetAgent && m.state !== 'fleeing' && (!inLeashRetreatCooldown || whisperOv?.kind === 'enrage')) {
      const bloodMoonAggroMult = world.activeWorldEvent?.kind === 'blood_moon' ? 1.35 : 1;
      const whisperAggroBonus = whisperOv?.kind === 'enrage' ? 120 : whisperOv?.kind === 'alert_taunt' ? 60 : 0;
      let closestDist =
        (m.isDivineSummon ? Math.max(spec.aggroRadius, 260) : spec.aggroRadius) *
          bloodMoonAggroMult +
        whisperAggroBonus;
      const villages = world.villages ?? [];
      for (const a of world.agents) {
        if (
          !a.alive ||
          a.unconscious ||
          a.captiveInStructureId ||
          a.inDungeonId ||
          isNemesisHidden(a, world) ||
          a.species !== 'human' ||
          a.isInsideHouse ||
          a.activeCamp ||
          a.lifeStage === 'child'
        ) {
          continue;
        }
        if (!allowCentral && isPointInAnyVillageChunk(world, a.x, a.y, 28)) continue;
        if (
          minVillageCenterDist > 0 &&
          villages.some((v) => Math.hypot(a.x - v.centerX, a.y - v.centerY) < minVillageCenterDist)
        ) {
          continue;
        }
        const dFromHome = Math.hypot(a.x - m.homeX, a.y - m.homeY);
        if (dFromHome > effectiveLeashRadius) continue;
        const d = Math.hypot(a.x - m.x, a.y - m.y);
        if (d < closestDist) {
          closestDist = d;
          targetAgent = a;
        }
      }
      if (targetAgent) {
        m.aggroTargetId = targetAgent.id;
        m.feedingCorpseId = null;
        m.feedingTimer = 0;
        m.state = 'chasing';
      } else if (whisperOv?.kind === 'alert_taunt') {
        const dxA = whisperOv.anchorX - m.x;
        if (Math.abs(dxA) > 2) m.facing = dxA >= 0 ? 1 : -1;
      }
    }

    // Carnívoros (Lobo, Aranha, Troll, Zumbi) procuram e devoram corpos frescos quando fora de combate
    if (!targetAgent && m.state !== 'fleeing' && CARNIVORE_MONSTER_SPECIES.has(m.species)) {
      const corpses = world.corpses ?? [];
      let targetCorpse = m.feedingCorpseId
        ? corpses.find((c) => c.id === m.feedingCorpseId && c.ttl > 0) ?? null
        : null;
      if (
        targetCorpse &&
        ((!allowCentral && isPointInAnyVillageChunk(world, targetCorpse.x, targetCorpse.y, 20)) ||
          Math.hypot(targetCorpse.x - m.homeX, targetCorpse.y - m.homeY) > effectiveLeashRadius)
      ) {
        targetCorpse = null;
      }

      if (!targetCorpse && (m.state === 'idle' || m.state === 'patrolling' || m.state === 'feeding')) {
        const consumed = world.consumedCorpseIds ?? [];
        let bestDist = 240;
        for (const c of corpses) {
          if (c.ttl <= 0) continue;
          const corpseKey = c.entityId || c.id;
          if (consumed.includes(corpseKey) || consumed.includes(c.id)) continue;
          if (!allowCentral && isPointInAnyVillageChunk(world, c.x, c.y, 20)) continue;
          if (Math.hypot(c.x - m.homeX, c.y - m.homeY) > effectiveLeashRadius) continue;
          const d = Math.hypot(c.x - m.x, c.y - m.y);
          if (d < bestDist) {
            bestDist = d;
            targetCorpse = c;
          }
        }
        if (targetCorpse) {
          m.feedingCorpseId = targetCorpse.id;
          m.feedingTimer = 0;
          m.state = 'feeding';
        } else if (m.state === 'feeding') {
          m.feedingCorpseId = null;
          m.feedingTimer = 0;
          m.state = 'patrolling';
        }
      }

      if (targetCorpse && m.state === 'feeding') {
        const dx = targetCorpse.x - m.x;
        const dy = targetCorpse.y - m.y;
        const dist = Math.hypot(dx, dy);
        if (Math.abs(dx) > 2) m.facing = dx >= 0 ? 1 : -1;

        if (dist > 22) {
          const step = spec.moveSpeed * 0.85 * Math.min(0.25, stepDt);
          const moved = stepMonsterMoveTowardWithBridge(
            m,
            targetCorpse.x,
            targetCorpse.y,
            step,
            allowCentral,
            effectiveLeashRadius,
            waterStepMargin,
            world,
            minVillageCenterDist
          );
          if (!moved) {
            m.feedingCorpseId = null;
            m.feedingTimer = 0;
            m.state = 'patrolling';
          }
        } else {
          // Alimentando-se sobre a carcaça (3.5–5.0s)
          if (!m.feedingTimer || m.feedingTimer <= 0) {
            m.feedingTimer = 3.5 + rng() * 1.5;
          }
          m.feedingTimer = Math.max(0, m.feedingTimer - stepDt);
          m.vx = 0;
          m.vy = 0;
          if (m.feedingTimer <= 0) {
            const healAmount = Math.max(1, Math.round(m.maxHp * (0.1 + rng() * 0.05)));
            const prevHp = m.hp;
            m.hp = Math.min(m.maxHp, m.hp + healAmount);
            if (isPredator) {
              m.hunger = Math.max(0, (m.hunger ?? 55) - 55);
            }
            if (m.hp > prevHp) {
              pushCombatTextCue(world, {
                x: m.x,
                y: m.y - 36,
                text: `+${m.hp - prevHp}`,
                outcome: 'heal',
              });
            }
            const idx = corpses.findIndex((c) => c.id === targetCorpse!.id);
            if (idx >= 0) corpses.splice(idx, 1);
            if (!world.consumedCorpseIds) world.consumedCorpseIds = [];
            const corpseKey = targetCorpse.entityId || targetCorpse.id;
            if (!world.consumedCorpseIds.includes(corpseKey)) {
              world.consumedCorpseIds.push(corpseKey);
            }
            if (world.consumedCorpseIds.length > 32) {
              world.consumedCorpseIds.splice(0, world.consumedCorpseIds.length - 32);
            }
            m.feedingCorpseId = null;
            m.feedingTimer = 0;
            m.state = 'patrolling';
            m.targetPos = { x: m.homeX, y: m.homeY };
          }
        }
        continue;
      }
    }

    // Cadeia alimentar de predadores (hunger >= 70): caça fauna em leashRadius ou monstro de dangerTier inferior (sem gerar loot_pouch)
    if (
      !targetAgent &&
      m.state !== 'fleeing' &&
      m.state !== 'feeding' &&
      isPredator &&
      (m.hunger ?? 0) >= 70
    ) {
      let bestAnimal: Animal | null = null;
      let bestAnimalDist = Infinity;
      for (const an of world.animals) {
        if (an.state === 'dead' || an.health <= 0) continue;
        if (!allowCentral && isPointInAnyVillageChunk(world, an.x, an.y, 20)) continue;
        if (Math.hypot(an.x - m.homeX, an.y - m.homeY) > effectiveLeashRadius) continue;
        const d = Math.hypot(an.x - m.x, an.y - m.y);
        if (d < bestAnimalDist) {
          bestAnimalDist = d;
          bestAnimal = an;
        }
      }

      if (bestAnimal) {
        if (Math.abs(bestAnimal.x - m.x) > 2) m.facing = bestAnimal.x >= m.x ? 1 : -1;
        if (bestAnimalDist <= 34) {
          m.state = 'fighting';
          m.vx = 0;
          m.vy = 0;
          if (m.combatCooldown <= 0) {
            m.combatCooldown = m.attackCooldownMax;
            m.attackAnimTimer = 0.34;
            const dmg = rollDie(m.damageDie, rng) + m.damageBonus;
            bestAnimal.health = Math.max(0, bestAnimal.health - dmg);
            bestAnimal.hitAnimTimer = 0.25;
            if (bestAnimal.health <= 0) {
              bestAnimal.state = 'dead';
              bestAnimal.fadeTimer = 14;
              const corpse = registerWorldCorpse(world, {
                entityId: bestAnimal.id,
                kind: 'animal',
                subKind: bestAnimal.species,
                x: bestAnimal.x,
                y: bestAnimal.y,
              });
              m.feedingCorpseId = corpse.id;
              m.feedingTimer = 0;
              m.state = 'feeding';
            }
          }
        } else {
          m.state = 'chasing';
          const step = spec.moveSpeed * 1.05 * Math.min(0.25, stepDt);
          stepMonsterMoveTowardWithBridge(
            m,
            bestAnimal.x,
            bestAnimal.y,
            step,
            allowCentral,
            effectiveLeashRadius,
            waterStepMargin,
            world,
            minVillageCenterDist
          );
        }
        continue;
      }

      // Sem fauna disponível dentro do leashRadius: pode caçar monstro de dangerTier inferior
      let preyMonster: Monster | null = null;
      let bestPreyDist = Infinity;
      for (const other of monsters) {
        if (
          other.id === m.id ||
          other.state === 'dead' ||
          other.hp <= 0 ||
          other.dangerTier >= m.dangerTier
        ) {
          continue;
        }
        if (!allowCentral && isPointInAnyVillageChunk(world, other.x, other.y, 20)) continue;
        if (Math.hypot(other.x - m.homeX, other.y - m.homeY) > effectiveLeashRadius) continue;
        const d = Math.hypot(other.x - m.x, other.y - m.y);
        if (d < bestPreyDist) {
          bestPreyDist = d;
          preyMonster = other;
        }
      }

      if (preyMonster) {
        if (Math.abs(preyMonster.x - m.x) > 2) m.facing = preyMonster.x >= m.x ? 1 : -1;
        if (bestPreyDist <= 38) {
          m.state = 'fighting';
          m.vx = 0;
          m.vy = 0;
          if (m.combatCooldown <= 0) {
            m.combatCooldown = m.attackCooldownMax;
            m.attackAnimTimer = 0.34;
            const atkRes = resolveAttackRoll(
              {
                attackBonus: m.attackBonus,
                damageDie: m.damageDie,
                damageBonus: m.damageBonus + (spec.damageDiceCount > 1 ? 2 : 0),
                targetAc: preyMonster.armorClass,
                targetArmorAndShield: preyMonster.species === 'golem' ? 5 : 0,
                targetAgiMod: getStatModifier(preyMonster.stats.agi),
              },
              rng
            );
            if (atkRes.damage > 0) {
              preyMonster.hp = Math.max(0, preyMonster.hp - atkRes.damage);
              preyMonster.hitAnimTimer = 0.25;
              pushCombatTextCue(world, {
                x: preyMonster.x,
                y: preyMonster.y - 26,
                text: `-${atkRes.damage}`,
                outcome: atkRes.outcome,
              });
              if (preyMonster.hp <= 0) {
                // Abate monstro-vs-monstro: killer = null => NUNCA gera loot_pouch!
                handleMonsterDefeated(preyMonster, null, world, rng);
                const corpse = (world.corpses ?? []).find(
                  (c) => c.entityId === preyMonster!.id
                );
                if (corpse) {
                  m.feedingCorpseId = corpse.id;
                  m.feedingTimer = 0;
                  m.state = 'feeding';
                } else {
                  m.hunger = Math.max(0, (m.hunger ?? 55) - 45);
                  m.state = 'patrolling';
                }
              }
            }
          }
        } else {
          m.state = 'chasing';
          const step = spec.moveSpeed * 1.02 * Math.min(0.25, stepDt);
          stepMonsterMoveTowardWithBridge(
            m,
            preyMonster.x,
            preyMonster.y,
            step,
            allowCentral,
            effectiveLeashRadius,
            waterStepMargin,
            world,
            minVillageCenterDist
          );
        }
        continue;
      }
    }

    if (m.state === 'fleeing' && targetAgent) {
      const dx = m.x - targetAgent.x;
      const dy = m.y - targetAgent.y;
      const len = Math.max(1, Math.hypot(dx, dy));
      const fleeSpeed = spec.moveSpeed * 1.15;
      const moveDt = Math.min(0.25, stepDt);
      const nx = m.x + (dx / len) * fleeSpeed * moveDt;
      const ny = m.y + (dy / len) * fleeSpeed * moveDt;
      if (
        !isPointInWater(nx, ny, world.map, waterStepMargin) &&
        (allowCentral || !isPointInAnyVillageChunk(world, nx, ny, 30)) &&
        Math.hypot(nx - m.homeX, ny - m.homeY) <= effectiveLeashRadius &&
        nx >= 64 &&
        nx <= world.map.width - 64 &&
        ny >= MOUNTAIN_BAND_Y + 32 &&
        ny <= world.map.height - 64
      ) {
        m.x = nx;
        m.y = ny;
        m.facing = dx >= 0 ? 1 : -1;
        m.walkPhase += fleeSpeed * moveDt * 0.16;
      } else {
        m.state = 'patrolling';
        m.aggroTargetId = null;
        m.targetPos = { x: m.homeX, y: m.homeY };
      }
      continue;
    }

    if (targetAgent && (m.state === 'chasing' || m.state === 'fighting')) {
      // v0.40.9: Uivo Feroz do Lobo Alfa (15s CD, 4s duração, alcance 140px; +1 dano e imunidade a fuga)
      if (m.species === 'alpha_wolf' && (m.howlCooldown ?? 0) <= 0) {
        m.howlCooldown = ALPHA_WOLF_HOWL_COOLDOWN_SEC;
        m.howlActiveTimer = ALPHA_WOLF_HOWL_DURATION_SEC;
        for (const escort of world.monsters ?? []) {
          if (
            escort.id === m.id ||
            escort.escortLeaderId !== m.id ||
            escort.state === 'dead' ||
            escort.hp <= 0
          ) {
            continue;
          }
          if (Math.hypot(escort.x - m.x, escort.y - m.y) <= ALPHA_WOLF_PACK_RADIUS) {
            escort.howlActiveTimer = ALPHA_WOLF_HOWL_DURATION_SEC;
          }
        }
        pushCombatTextCue(world, {
          x: m.x,
          y: m.y - 44,
          text: 'Uivo Feroz!',
          outcome: 'crit',
        });
      }

      const dx = targetAgent.x - m.x;
      const dy = targetAgent.y - m.y;
      const dist = Math.hypot(dx, dy);
      if (Math.abs(dx) > 2) m.facing = dx >= 0 ? 1 : -1;

      const isNextDragonBreath = m.species === 'dragon' && (m.attackCount + 1) % 3 === 0;
      const reach = isNextDragonBreath
        ? DRAGON_BREATH_RANGE
        : m.species === 'lich'
          ? 88
          : m.isBoss
            ? 52
            : m.species === 'troll'
              ? 44
              : 34;

      if (dist <= reach) {
        m.state = 'fighting';
        m.vx = 0;
        m.vy = 0;
        if (m.combatCooldown <= 0) {
          m.combatCooldown = m.attackCooldownMax;
          // Invocação tática do Lich durante o combate (unificada ao teto global MAX_GLOBAL_LICH_MINIONS = 20)
          if (m.species === 'lich' && rng() < 0.35) {
            const aliveSummons = (world.monsters ?? []).filter(
              (o) => o.summonedById === m.id && o.state !== 'dead' && o.hp > 0
            );
            const perLichCap = Math.max(4, world.villages.length * 4);
            if (aliveSummons.length < perLichCap && getAvailableGlobalLichMinionSlots(world) > 0) {
              const summonSpecies = m.lichNextSpecies ?? (rng() < 0.5 ? 'zombie' : 'skeleton');
              m.lichNextSpecies = summonSpecies === 'skeleton' ? 'zombie' : 'skeleton';
              let sx = m.x + (rng() - 0.5) * 60;
              let sy = m.y + (rng() - 0.5) * 50;
              if (isPointInWater(sx, sy, world.map, 16)) {
                sx = m.x;
                sy = m.y;
              }
              const minion = createMonsterEntity(
                `min_${world.nextId++}`,
                summonSpecies,
                sx,
                sy,
                null,
                rng,
                getWorldRules(world).monsterStatMultiplier
              );
              minion.summonedById = m.id;
              minion.isDivineSummon = m.isDivineSummon;
              minion.canEnterCentralChunk = allowCentral;
              minion.leashRadius = Math.max(minion.leashRadius, allowCentral ? 1100 : minion.leashRadius);
              minion.state = 'fighting';
              minion.aggroTargetId = targetAgent.id;
              world.monsters?.push(minion);
              pushVisualEffectCue(world, {
                kind: 'build_dust',
                x: sx,
                y: sy,
                color: '#8B5CF6',
              });
              pushCombatTextCue(world, {
                x: sx,
                y: sy - 24,
                text: 'Invocado!',
                outcome: 'heal',
              });
            }
          }
          const outcome = resolveMonsterAttackAgent(m, targetAgent, world, rng);
          if (outcome.died) {
            onAgentKilledByMonster(targetAgent, m);
            m.aggroTargetId = null;
            m.state = 'patrolling';
            m.targetPos = { x: m.homeX, y: m.homeY };
          } else if (
            outcome.resolution.damage > 0 &&
            targetAgent.alive &&
            !targetAgent.unconscious
          ) {
            onAgentDamagedByMonster?.(targetAgent, m);
          }
        }
      } else {
        m.state = 'chasing';
        const bloodMoonSpeedMult = world.activeWorldEvent?.kind === 'blood_moon' ? 1.12 : 1;
        const step = spec.moveSpeed * 1.12 * bloodMoonSpeedMult * Math.min(0.25, stepDt);
        const moved = stepMonsterMoveTowardWithBridge(
          m,
          targetAgent.x,
          targetAgent.y,
          step,
          allowCentral,
          effectiveLeashRadius,
          waterStepMargin,
          world,
          minVillageCenterDist
        );
        const distAfter = Math.hypot(targetAgent.x - m.x, targetAgent.y - m.y);
        const prevStall = monsterChaseStallByRef.get(m);
        const madeProgress =
          prevStall && prevStall.targetId === targetAgent.id
            ? distAfter < prevStall.lastDist - Math.max(0.25, step * 0.15)
            : distAfter < dist - Math.max(0.25, step * 0.15);
        if (!moved) {
          // Respeita a coleira/água/borda de chunk e aplica cooldown para não re-aggrar no mesmo tick
          m.aggroTargetId = null;
          m.state = 'patrolling';
          m.targetPos = { x: m.homeX, y: m.homeY };
          monsterLeashRetreatUntilSec.set(m, nowSec + MONSTER_LEASH_RETREAT_COOLDOWN_SEC);
          monsterChaseStallByRef.delete(m);
        } else if (madeProgress) {
          monsterChaseStallByRef.set(m, { targetId: targetAgent.id, timer: 0, lastDist: distAfter });
        } else {
          const nextTimer =
            (prevStall && prevStall.targetId === targetAgent.id ? prevStall.timer : 0) + stepDt;
          if (nextTimer >= MONSTER_CHASE_STALL_TIMEOUT_SEC) {
            m.aggroTargetId = null;
            m.state = 'patrolling';
            m.targetPos = { x: m.homeX, y: m.homeY };
            monsterLeashRetreatUntilSec.set(m, nowSec + MONSTER_LEASH_RETREAT_COOLDOWN_SEC);
            monsterChaseStallByRef.delete(m);
          } else {
            monsterChaseStallByRef.set(m, {
              targetId: targetAgent.id,
              timer: nextTimer,
              lastDist: Math.min(
                prevStall && prevStall.targetId === targetAgent.id ? prevStall.lastDist : dist,
                distAfter
              ),
            });
          }
        }
      }
      continue;
    }

    // Marcha contínua de lacaios de Lich rumo à vila alvo (sem coleira / atravessando 7x7)
    if (isMarchingLichMinion && marchVillage) {
      const distToVillage = Math.hypot(marchVillage.centerX - m.x, marchVillage.centerY - m.y);
      if (distToVillage > 48) {
        m.state = 'patrolling';
        m.targetPos = { x: marchVillage.centerX, y: marchVillage.centerY };
        const step = spec.moveSpeed * 0.85 * Math.min(0.25, stepDt);
        stepMonsterMoveTowardWithBridge(
          m,
          marchVillage.centerX,
          marchVillage.centerY,
          step,
          true,
          effectiveLeashRadius,
          waterStepMargin,
          world,
          0
        );
        continue;
      }
    }

    // Patrulha orgânica ao redor do covil / território (ou rumo à borda da vila quando em fome extrema >= 90)
    m.stateTimer -= stepDt;
    if (m.state === 'patrolling' && m.targetPos) {
      const dx = m.targetPos.x - m.x;
      const dy = m.targetPos.y - m.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 10) {
        m.state = 'idle';
        m.stateTimer = m.isDivineSummon ? 0.5 + rng() * 1.1 : 1.2 + rng() * 1.8;
        m.targetPos = null;
        m.vx = 0;
        m.vy = 0;
        if (m.isDivineSummon) {
          m.homeX = m.x;
          m.homeY = m.y;
        }
      } else {
        const step = spec.moveSpeed * (m.isDivineSummon ? 0.8 : 0.65) * Math.min(0.25, stepDt);
        const moved = stepMonsterMoveTowardWithBridge(
          m,
          m.targetPos.x,
          m.targetPos.y,
          step,
          allowCentral,
          effectiveLeashRadius + 40,
          waterStepMargin,
          world,
          minVillageCenterDist
        );
        if (!moved) {
          m.state = 'idle';
          m.targetPos = null;
          m.stateTimer = m.isDivineSummon ? 0.3 : 0.8;
        }
      }
    } else if (m.stateTimer <= 0) {
      let tx: number;
      let ty: number;
      const village =
        world.villages.length > 0
          ? world.villages.reduce((best, v) =>
              Math.hypot(m.x - v.centerX, m.y - v.centerY) <
              Math.hypot(m.x - best.centerX, m.y - best.centerY)
                ? v
                : best
            )
          : undefined;
      if (starvingBorderHunt && village) {
        const plots = world.farmPlots.filter((p) => p.villageId === village.id);
        const edgeAnchor =
          plots.length > 0
            ? plots[Math.floor(rng() * plots.length)]
            : { x: village.centerX + (m.x >= village.centerX ? 280 : -280), y: village.centerY + (m.y >= village.centerY ? 180 : -180) };
        const ang = Math.atan2(edgeAnchor.y - m.y, edgeAnchor.x - m.x) + (rng() - 0.5) * 0.4;
        const r = Math.min(260, Math.hypot(edgeAnchor.x - m.x, edgeAnchor.y - m.y));
        tx = Math.max(80, Math.min(world.map.width - 80, m.x + Math.cos(ang) * r));
        ty = Math.max(
          MOUNTAIN_BAND_Y + 40,
          Math.min(world.map.height - 80, m.y + Math.sin(ang) * r)
        );
      } else {
        const angle = rng() * Math.PI * 2;
        const r = m.isDivineSummon
          ? 85 + rng() * 190
          : 36 + rng() * Math.min(130, m.leashRadius * 0.48);
        tx = Math.max(80, Math.min(world.map.width - 80, m.homeX + Math.cos(angle) * r));
        ty = Math.max(
          MOUNTAIN_BAND_Y + 40,
          Math.min(world.map.height - 80, m.homeY + Math.sin(angle) * r * 0.78)
        );
      }
      if (
        !isPointInWater(tx, ty, world.map, allowCentral ? 16 : 32) &&
        (allowCentral || !isPointInAnyVillageChunk(world, tx, ty, 30)) &&
        (minVillageCenterDist <= 0 || !village || Math.hypot(tx - village.centerX, ty - village.centerY) >= minVillageCenterDist)
      ) {
        m.state = 'patrolling';
        m.targetPos = { x: tx, y: ty };
      } else {
        m.stateTimer = m.isDivineSummon ? 0.25 : 2.0 + rng() * 2.0;
      }
    }
  }
}

export function canMonsterEnterCentralChunk(m: Monster, _world: WorldState): boolean {
  if (m.canEnterCentralChunk || m.isDivineSummon) return true;
  if (m.summonedById && m.targetVillageId) return true;
  return false;
}

/**
 * Ciclo diário de covis & respawn:
 * - Dungeons comuns/intermediárias (Slime, Lobo, Aranha, Esqueleto, Troll): respawn em 10–14 dias.
 * - Dungeons de Chefe (Golem, Dragão): dormência longa de 30–40 dias (~1 ano), migrando o covil
 *   para outro ponto seco válido nos chunks periféricos (preparando futuros anéis de chunks).
 */
export function updateDungeonsDaily(
  world: WorldState,
  rng: () => number,
  emitEvent?: EventEmitterFn
): number {
  const dungeons = world.dungeons;
  if (!dungeons || dungeons.length === 0) return 0;
  if (!world.monsters) world.monsters = [];

  let respawnedCount = 0;

  for (const dungeon of dungeons) {
    // Portais Infinitos do Subsolo permanecem sempre abertos e repõem guardas T1/T2 da entrada quando permitido
    if (dungeon.isInfinitePortal) {
      if (dungeon.state !== 'active') {
        dungeon.state = 'active';
        dungeon.clearedDay = null;
        dungeon.respawnAfterDays = 18 + Math.floor(rng() * 8);
      }
      if (
        getWorldRules(world).portalEntryGuardsEnabled &&
        !dungeon.activeRunId
      ) {
        const hasAliveGuard = world.monsters.some(
          (m) =>
            m.state !== 'dead' &&
            m.hp > 0 &&
            (m.dungeonId === dungeon.id || Math.hypot(m.x - dungeon.x, m.y - dungeon.y) < 160)
        );
        const villagerNear = world.agents.some(
          (a) =>
            a.alive &&
            a.species === 'human' &&
            !a.inDungeonId &&
            Math.hypot(a.x - dungeon.x, a.y - dungeon.y) < 220
        );
        if (!hasAliveGuard && !villagerNear) {
          const guards = spawnPortalEntryGuards(world, dungeon, rng);
          world.monsters.push(...guards);
          respawnedCount += guards.length;
        }
      }
      continue;
    }

    if (dungeon.state === 'active') continue;
    if (dungeon.clearedDay === null) {
      dungeon.clearedDay = world.time.totalDays;
      continue;
    }

    const elapsedDays = world.time.totalDays - dungeon.clearedDay;
    if (elapsedDays < dungeon.respawnAfterDays) continue;

    // Não repovoa bem em cima de um habitante vivo
    const villagerNear = world.agents.some(
      (a) => a.alive && a.species === 'human' && !a.inDungeonId && Math.hypot(a.x - dungeon.x, a.y - dungeon.y) < 280
    );
    if (villagerNear) continue;

    if (dungeon.isBossLair) {
      // Migra o covil do Chefe legado para outro ponto seco válido nos chunks periféricos
      const otherDungeons = dungeons.filter((d) => d.id !== dungeon.id);
      const { cols: gridCols, rows: gridRows } = getMapGridDims(world.map);
      const centerGrid = getCenterChunk(world.map);
      const baseCandidates: Array<[number, number]> =
        gridCols === 3 && gridRows === 3
          ? [
              [0, 0],
              [2, 0],
              [0, 2],
              [2, 2],
              [1, 0],
              [0, 1],
              [2, 1],
            ]
          : (() => {
              const list: Array<[number, number]> = [];
              for (let r = 0; r < gridRows; r++) {
                for (let c = 0; c < gridCols; c++) {
                  if (c === centerGrid.col && r === centerGrid.row) continue;
                  list.push([c, r]);
                }
              }
              return list;
            })();
      const candidateChunks = baseCandidates.filter(
        ([c, r]) => !(c === dungeon.chunkCol && r === dungeon.chunkRow)
      );

      let newSpot: { x: number; y: number } | null = null;
      const startIdx = Math.floor(rng() * candidateChunks.length);
      for (let k = 0; k < candidateChunks.length; k++) {
        const [cc, cr] = candidateChunks[(startIdx + k) % candidateChunks.length];
        newSpot = findDryPeripheralSpotInChunk(
          world,
          cc,
          cr,
          0.35 + rng() * 0.3,
          0.35 + rng() * 0.3,
          1350,
          otherDungeons,
          rng,
          { avoidTradeRoadHalfWidth: 200 }
        );
        if (newSpot) {
          dungeon.chunkCol = cc;
          dungeon.chunkRow = cr;
          break;
        }
      }

      if (newSpot) {
        dungeon.x = newSpot.x;
        dungeon.y = newSpot.y;
        dungeon.biomeTheme =
          getChunkBiomeAt(newSpot.x, newSpot.y, world.map)?.theme ?? dungeon.biomeTheme;
      }

      dungeon.respawnAfterDays = 30 + Math.floor(rng() * 11);
    } else if (dungeon.dangerTier >= 2) {
      // Reocupação cíclica de covis T2 de superfície (18–25 dias)
      dungeon.respawnAfterDays = 18 + Math.floor(rng() * 8);
      const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human').length;
      const canEscalateAlphaWolf =
        world.time.totalDays >= ELITE_MIN_DAY &&
        aliveHumans >= ELITE_MIN_ALIVE_HUMANS &&
        dungeon.guardianSpecies === 'wolf' &&
        (world.monsters?.filter((m) => m.state !== 'dead').length ?? 0) < getMaxGlobalMonsters(world);

      if (canEscalateAlphaWolf && rng() < 0.35) {
        const alreadyAlive = (world.monsters ?? []).some(
          (m) => m.state !== 'dead' && m.species === 'alpha_wolf'
        );
        const aliveNow = (world.monsters ?? []).filter((m) => m.state !== 'dead' && m.hp > 0).length;
        const maxNow = Math.min(getMaxGlobalMonsters(world), EMERGENCY_MAX_ALIVE_MONSTERS);
        if (!alreadyAlive && aliveNow + 3 <= maxNow && findAlphaWolfPackSpots(world, dungeon.x, dungeon.y + 24, rng)) {
          dungeon.guardianSpecies = 'alpha_wolf';
          dungeon.guardianCount = 3;
          dungeon.dangerTier = 3;
        }
      } else {
        const pool: MonsterSpecies[] = ['spider', 'skeleton', 'wolf'];
        dungeon.guardianSpecies = pool[Math.floor(rng() * pool.length)];
      }
    } else {
      // Covis T1 rasos de fauna na superfície (10–14 dias padrão; ajustável via dungeonRespawnDays)
      const baseRespawn = getWorldRules(world).dungeonRespawnDays;
      dungeon.respawnAfterDays = Math.max(
        5,
        Math.min(30, baseRespawn - 2 + Math.floor(rng() * 5))
      );
      const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human').length;
      if (
        world.time.totalDays >= ELITE_MIN_DAY &&
        aliveHumans >= ELITE_MIN_ALIVE_HUMANS &&
        dungeon.guardianSpecies === 'wolf' &&
        rng() < 0.3
      ) {
        const alreadyAlive = (world.monsters ?? []).some(
          (m) => m.state !== 'dead' && m.species === 'alpha_wolf'
        );
        const aliveNow = (world.monsters ?? []).filter((m) => m.state !== 'dead' && m.hp > 0).length;
        const maxNow = Math.min(getMaxGlobalMonsters(world), EMERGENCY_MAX_ALIVE_MONSTERS);
        if (!alreadyAlive && aliveNow + 3 <= maxNow && findAlphaWolfPackSpots(world, dungeon.x, dungeon.y + 24, rng)) {
          dungeon.guardianSpecies = 'alpha_wolf';
          dungeon.guardianCount = 3;
          dungeon.dangerTier = 3;
        }
      }
    }

    const spawned = spawnGuardiansForDungeon(world, dungeon, rng);
    if (dungeon.guardianSpecies === 'alpha_wolf' && !dungeon.isInfinitePortal && spawned.length < 3) {
      // Adia o trio inteiro se não houver 3 slots + 3 posições secas disponíveis
      continue;
    }
    dungeon.state = 'active';
    dungeon.clearedDay = null;
    dungeon.chest = buildChestForDungeon(
      world,
      dungeon.x,
      dungeon.y,
      dungeon.dangerTier,
      dungeon.isBossLair,
      rng
    );
    world.monsters.push(...spawned);
    respawnedCount++;

    if (dungeon.isBossLair && emitEvent) {
      const biomeName =
        getChunkBiomeAt(dungeon.x, dungeon.y, world.map)?.name ?? 'as terras distantes';
      emitEvent(
        'dungeon',
        `Um novo ${dungeon.name} despertou em ${biomeName}!`,
        { dungeonId: dungeon.id, x: dungeon.x, y: dungeon.y }
      );
    }
  }

  // Reposição orgânica suave de patrulhas errantes Tier 1–2 (1–2/dia até o teto global)
  repopulateRoamingMonstersDaily(world, rng);

  // v0.40.7: Reposição diária dos Campos de Slimes por vila + gatilho natural único do Rei Slime
  repopulateSlimeFieldsDaily(world, rng, emitEvent);

  return respawnedCount;
}

export const LICH_SPAWN_MIN_DAY = 16;
export const LICH_SPAWN_MIN_HUMANS = 7;
export const LICH_COOLDOWN_DAYS = 25;
export const LICH_MARCH_DAYS = 4;
export const LICH_MAX_SUMMONS = 3;

/**
 * Atualização diária da Ameaça de Chefe Especial (Lich e Fenda Necromântica).
 * Controla o surgimento seguro, invocação de lacaios e marcha para a fronteira da aldeia.
 */
export function updateBossThreatDaily(
  world: WorldState,
  rng: () => number,
  emitEvent?: EventEmitterFn,
  options?: { respectGlobalCrisisGate?: boolean }
): void {
  const currentDay = world.time.totalDays;
  const monsters = world.monsters ?? [];
  const livingVillages = world.villages ?? [];

  // 1. Ciclo independente de ondas e marcha de TODOS os Liches vivos (independente de activeBossThreat)
  const livingLiches = monsters
    .filter((m) => m.species === 'lich' && m.state !== 'dead' && m.hp > 0)
    .sort((a, b) => a.id.localeCompare(b.id));

  for (const lich of livingLiches) {
    if (lich.lichLastWaveDay === undefined) {
      // Migração segura de save legado: não dispara onda imediata no load
      lich.lichLastWaveDay = currentDay;
    }
    if (lich.lichSpawnedDay === undefined) {
      lich.lichSpawnedDay = lich.lichLastWaveDay;
    }
    if (!lich.lichNextSpecies) {
      lich.lichNextSpecies = 'skeleton';
    }
    if (lich.lichVillageCursor === undefined) {
      lich.lichVillageCursor = 0;
    }

    // Se vilas passaram a existir após modo Gênesis, redireciona a guarda local do Lich para marcha
    if (livingVillages.length > 0) {
      for (const m of monsters) {
        if (
          m.summonedById === lich.id &&
          m.state !== 'dead' &&
          m.hp > 0 &&
          !m.targetVillageId
        ) {
          const targetV = livingVillages[lich.lichVillageCursor % livingVillages.length];
          lich.lichVillageCursor = (lich.lichVillageCursor + 1) % livingVillages.length;
          m.targetVillageId = targetV.id;
          m.canEnterCentralChunk = true;
          m.leashRadius = Math.max(m.leashRadius, world.map.width + world.map.height);
          m.state = 'patrolling';
          m.targetPos = { x: targetV.centerX, y: targetV.centerY };
        }
      }
    }
  }

  // Round-robin determinístico com cursor persistente imune à paridade de 2 dias
  let globalSlots = getAvailableGlobalLichMinionSlots(world);
  if (livingLiches.length > 0 && globalSlots > 0) {
    const startIdx = (world.lichWaveCursor ?? 0) % livingLiches.length;
    for (let li = 0; li < livingLiches.length && globalSlots > 0; li++) {
      const lichIdx = (startIdx + li) % livingLiches.length;
      const lich = livingLiches[lichIdx];
      if (currentDay - (lich.lichLastWaveDay ?? currentDay) < 2) continue;

      const myAliveMinions = (world.monsters ?? []).filter(
        (m) => m.summonedById === lich.id && m.state !== 'dead' && m.hp > 0
      );

      let chosenVillageId: string | null = null;
      let speciesToSpawn: 'skeleton' | 'zombie' | null = null;

      if (livingVillages.length === 0) {
        // Gênesis (0 vilas): guarda local 2 Esqueletos + 2 Zumbis
        const skelCount = myAliveMinions.filter((m) => m.species === 'skeleton').length;
        const zombCount = myAliveMinions.filter((m) => m.species === 'zombie').length;
        const pref = lich.lichNextSpecies ?? 'skeleton';
        if (pref === 'skeleton' && skelCount < 2) speciesToSpawn = 'skeleton';
        else if (pref === 'zombie' && zombCount < 2) speciesToSpawn = 'zombie';
        else if (skelCount < 2) speciesToSpawn = 'skeleton';
        else if (zombCount < 2) speciesToSpawn = 'zombie';
      } else {
        // Até 2 Esqueletos + 2 Zumbis por vila viva, alternando espécie e vila em rotação
        for (let vi = 0; vi < livingVillages.length; vi++) {
          const v = livingVillages[((lich.lichVillageCursor ?? 0) + vi) % livingVillages.length];
          const vMinions = myAliveMinions.filter((m) => m.targetVillageId === v.id);
          const skelCount = vMinions.filter((m) => m.species === 'skeleton').length;
          const zombCount = vMinions.filter((m) => m.species === 'zombie').length;
          const pref = lich.lichNextSpecies ?? 'skeleton';
          if (pref === 'skeleton' && skelCount < 2) {
            speciesToSpawn = 'skeleton';
            chosenVillageId = v.id;
            lich.lichVillageCursor = ((lich.lichVillageCursor ?? 0) + vi + 1) % livingVillages.length;
            break;
          }
          if (pref === 'zombie' && zombCount < 2) {
            speciesToSpawn = 'zombie';
            chosenVillageId = v.id;
            lich.lichVillageCursor = ((lich.lichVillageCursor ?? 0) + vi + 1) % livingVillages.length;
            break;
          }
          if (skelCount < 2) {
            speciesToSpawn = 'skeleton';
            chosenVillageId = v.id;
            lich.lichVillageCursor = ((lich.lichVillageCursor ?? 0) + vi + 1) % livingVillages.length;
            break;
          }
          if (zombCount < 2) {
            speciesToSpawn = 'zombie';
            chosenVillageId = v.id;
            lich.lichVillageCursor = ((lich.lichVillageCursor ?? 0) + vi + 1) % livingVillages.length;
            break;
          }
        }
      }

      if (!speciesToSpawn) continue;

      let sx = lich.x + (rng() - 0.5) * 80;
      let sy = lich.y + (rng() - 0.5) * 60;
      if (isPointInWater(sx, sy, world.map, 24)) {
        sx = lich.x;
        sy = lich.y;
      }
      if (isPointInWater(sx, sy, world.map, 16)) continue;

      const minion = createMonsterEntity(
        `min_${world.nextId++}`,
        speciesToSpawn,
        Math.round(sx),
        Math.round(sy),
        null,
        rng,
        getWorldRules(world).monsterStatMultiplier
      );
      minion.summonedById = lich.id;
      minion.isDivineSummon = lich.isDivineSummon;
      if (chosenVillageId) {
        const targetV = livingVillages.find((v) => v.id === chosenVillageId);
        minion.targetVillageId = chosenVillageId;
        minion.canEnterCentralChunk = true;
        minion.leashRadius = Math.max(minion.leashRadius, world.map.width + world.map.height);
        minion.state = 'patrolling';
        if (targetV) minion.targetPos = { x: targetV.centerX, y: targetV.centerY };
      } else {
        minion.canEnterCentralChunk = lich.canEnterCentralChunk;
        minion.leashRadius = Math.max(minion.leashRadius, lich.isDivineSummon ? 1100 : 600);
        minion.state = 'patrolling';
      }
      world.monsters = world.monsters ?? [];
      world.monsters.push(minion);
      lich.lichNextSpecies = speciesToSpawn === 'skeleton' ? 'zombie' : 'skeleton';
      lich.lichLastWaveDay = currentDay;
      world.lichWaveCursor = (lichIdx + 1) % livingLiches.length;
      globalSlots--;
    }
  }

  // Atualiza o ponteiro de resumo somente leitura antes de avaliar novo surgimento
  syncActiveBossThreatPointer(world);

  // 2. Elegibilidade para surgimento natural do Lich (relógio ancorado em firstVillageFoundedDay + 16)
  if (!getWorldRules(world).worldBossEventsEnabled) return;
  const firstFounded = world.firstVillageFoundedDay;
  if (firstFounded === null) return;
  const effectiveFirstFounded = firstFounded ?? 1;
  if (currentDay < effectiveFirstFounded + LICH_MIN_DAYS_AFTER_FIRST_VILLAGE) return;

  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human');
  if (aliveHumans.length < LICH_SPAWN_MIN_HUMANS) return;

  if (!world.discoveries.tools || !world.discoveries.shelter) return;

  if (options?.respectGlobalCrisisGate && !canStartMajorCrisis(world)) {
    return;
  }

  const lastDay = world.lastLichDay ?? -999;
  if (currentDay - lastDay < LICH_COOLDOWN_DAYS) return;

  const lichChance = Math.min(0.45, 0.25 * getCrisisProbabilityMultiplier(world));
  if (rng() > lichChance) return;

  const village =
    livingVillages.length > 0
      ? livingVillages[Math.floor(rng() * livingVillages.length)]
      : undefined;
  if (!village) return;

  // Escolhe um chunk adjacente garantindo solo seco (!isPointInWater(..., 24))
  const { cols: riftCols, rows: riftRows } = getMapGridDims(world.map);
  const vCol = Math.max(0, Math.min(riftCols - 1, Math.floor(village.centerX / CHUNK_WIDTH)));
  const vRow = Math.max(0, Math.min(riftRows - 1, Math.floor(village.centerY / CHUNK_HEIGHT)));
  const candidateChunks = [
    { col: vCol, row: Math.max(0, vRow - 1), dx: 0, dy: -980 },
    { col: Math.max(0, vCol - 1), row: vRow, dx: -980, dy: 0 },
    { col: Math.min(riftCols - 1, vCol + 1), row: vRow, dx: 980, dy: 0 },
    { col: vCol, row: Math.min(riftRows - 1, vRow + 1), dx: 0, dy: 980 },
  ];
  const isDryRiftSpot = (x: number, y: number): boolean =>
    x >= 160 &&
    x <= world.map.width - 160 &&
    y >= MOUNTAIN_BAND_Y + 90 &&
    y <= world.map.height - 160 &&
    !isPointInAnyVillageChunk(world, x, y, 50) &&
    !livingVillages.some((v) => Math.hypot(x - v.centerX, y - v.centerY) < VILLAGE_MONSTER_SAFE_RADIUS) &&
    !isPointInWater(x, y, world.map, 24) &&
    !isPointNearTradeRoad(x, y, world.map.tradeRoad, 200);

  const startChunkIdx = Math.floor(rng() * candidateChunks.length);
  let riftX = -1;
  let riftY = -1;

  for (let ci = 0; ci < candidateChunks.length && riftX < 0; ci++) {
    const cand = candidateChunks[(startChunkIdx + ci) % candidateChunks.length];
    const baseX = Math.max(200, Math.min(world.map.width - 200, village.centerX + cand.dx + (rng() - 0.5) * 120));
    const baseY = Math.max(MOUNTAIN_BAND_Y + 140, Math.min(world.map.height - 200, village.centerY + cand.dy + (rng() - 0.5) * 120));

    if (isDryRiftSpot(baseX, baseY)) {
      riftX = Math.round(baseX);
      riftY = Math.round(baseY);
      break;
    }

    for (const rad of [80, 160, 250, 340]) {
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        const px = baseX + Math.cos(ang) * rad;
        const py = baseY + Math.sin(ang) * rad * 0.82;
        if (isDryRiftSpot(px, py)) {
          riftX = Math.round(px);
          riftY = Math.round(py);
          break;
        }
      }
      if (riftX >= 0) break;
    }

    if (riftX < 0) {
      const drySpot = findDryPeripheralSpotInChunk(
        world,
        cand.col,
        cand.row,
        0.5,
        0.5,
        820,
        [],
        rng,
        { avoidTradeRoadHalfWidth: 200 }
      );
      if (drySpot && isDryRiftSpot(drySpot.x, drySpot.y)) {
        riftX = drySpot.x;
        riftY = drySpot.y;
        break;
      }
    }
  }

  if (riftX < 0 || riftY < 0) return;

  const statMult = getWorldRules(world).monsterStatMultiplier;
  const lich = createMonsterEntity(`boss_lich_${world.nextId++}`, 'lich', riftX, riftY, null, rng, statMult);
  lich.isBoss = true;
  lich.dangerTier = 4;
  lich.homeX = riftX;
  lich.homeY = riftY;
  lich.lichSpawnedDay = currentDay;
  lich.lichLastWaveDay = currentDay;
  lich.lichNextSpecies = 'skeleton';
  lich.lichVillageCursor = 0;
  world.monsters = world.monsters ?? [];
  world.monsters.push(lich);

  // Preserva 2 lacaios iniciais no Lich natural (respeitando MAX_GLOBAL_LICH_MINIONS = 20 e emergência = 150)
  let spawnSlots = getAvailableGlobalLichMinionSlots(world);
  const initialSpecs: Array<{ species: 'zombie' | 'skeleton'; dx: number; dy: number; prefix: string }> = [
    { species: 'zombie', dx: -35, dy: 20, prefix: 'min_z' },
    { species: 'skeleton', dx: 35, dy: 20, prefix: 'min_s' },
  ];
  for (const init of initialSpecs) {
    if (spawnSlots <= 0) break;
    const rawX = riftX + init.dx;
    const rawY = riftY + init.dy;
    const dry = !isPointInWater(rawX, rawY, world.map, 24);
    const minion = createMonsterEntity(
      `${init.prefix}_${world.nextId++}`,
      init.species,
      dry ? rawX : riftX,
      dry ? rawY : riftY,
      null,
      rng,
      statMult
    );
    minion.summonedById = lich.id;
    minion.targetVillageId = village.id;
    minion.canEnterCentralChunk = true;
    minion.leashRadius = Math.max(minion.leashRadius, world.map.width + world.map.height);
    minion.state = 'patrolling';
    minion.targetPos = { x: village.centerX, y: village.centerY };
    world.monsters.push(minion);
    spawnSlots--;
  }

  world.lastLichDay = currentDay;
  syncActiveBossThreatPointer(world);
  if (options?.respectGlobalCrisisGate) {
    markMajorCrisisTriggered(world, rng);
  }

  emitEvent?.(
    'monster',
    'Uma Fenda Necromântica se abriu nos limites do vale! O Lich dos Sepulcros desperta suas hostes de mortos-vivos!',
    { x: riftX, y: riftY }
  );

  pushVisualEffectCue(world, {
    kind: 'storm_bolt',
    x: riftX,
    y: riftY,
    color: '#A855F7',
  });
  world.pendingSounds.push('storm');
}

export const MAX_ROAMING_MONSTERS = 12;

interface RoamingPatrolBlueprint {
  col: number;
  row: number;
  relX: number;
  relY: number;
  biomeTheme: ChunkBiomeRegion['theme'];
  occurrenceIndex?: number;
  species: Extract<MonsterSpecies, 'slime' | 'wolf' | 'spider' | 'skeleton'>;
  count: 1 | 2;
}

const ROAMING_PATROL_BLUEPRINTS: RoamingPatrolBlueprint[] = [
  { col: 1, row: 2, biomeTheme: 'south_coast', relX: 0.44, relY: 0.28, species: 'slime', count: 2 },
  { col: 0, row: 2, biomeTheme: 'sunken_marshes', relX: 0.78, relY: 0.3, species: 'slime', count: 1 },
  { col: 2, row: 2, biomeTheme: 'beast_plains', relX: 0.28, relY: 0.34, species: 'wolf', count: 2 },
  { col: 2, row: 1, biomeTheme: 'whispering_woods', relX: 0.26, relY: 0.36, species: 'spider', count: 2 },
  { col: 0, row: 1, biomeTheme: 'rocky_ridges', relX: 0.74, relY: 0.36, species: 'skeleton', count: 2 },
  { col: 1, row: 0, biomeTheme: 'pine_highlands', relX: 0.56, relY: 0.72, species: 'wolf', count: 1 },
  { col: 0, row: 0, biomeTheme: 'northern_mountains', occurrenceIndex: 0, relX: 0.72, relY: 0.72, species: 'skeleton', count: 1 },
  { col: 2, row: 0, biomeTheme: 'northern_mountains', occurrenceIndex: 1, relX: 0.28, relY: 0.72, species: 'spider', count: 1 },
];

export function populateRoamingTier12Patrols(
  world: WorldState,
  rng: () => number,
  maxTotalRoamers = getMaxRoamingMonsters(world)
): number {
  if (!Array.isArray(world.monsters)) world.monsters = [];
  let currentRoamers = world.monsters.filter(
    (m) => m.state !== 'dead' && !m.dungeonId && !m.slimeFieldVillageId
  ).length;
  let spawned = 0;

  const { cols: gridCols } = getMapGridDims(world.map);
  const maxGlobal = getMaxGlobalMonsters(world);
  const statMult = getWorldRules(world).monsterStatMultiplier;
  const passOffsets = gridCols >= 7 ? [0, 2] : [0];
  for (const occOffset of passOffsets) {
    for (const bp of ROAMING_PATROL_BLUEPRINTS) {
      if (currentRoamers >= maxTotalRoamers || world.monsters.length >= maxGlobal) break;
      const targetChunk = resolveChunkCoordsByBiome(
        world,
        bp.biomeTheme,
        (bp.occurrenceIndex ?? 0) + occOffset,
        occOffset > 0 ? (bp.col === 0 ? gridCols - 1 : 0) : bp.col,
        occOffset > 0 ? (bp.row === 0 ? gridCols - 1 : 0) : bp.row,
        occOffset > 0
      );
      const spot = findDryPeripheralSpotInChunk(
        world,
        targetChunk.col,
        targetChunk.row,
        bp.relX,
        bp.relY,
        VILLAGE_MONSTER_SAFE_RADIUS,
        [],
        rng
      );
      if (!spot) continue;
      // Evita empilhar errantes em cima do acampamento goblin ou de humanos
      if (
        (world.goblinCamps ?? []).some(
          (c) => c.state === 'active' && Math.hypot(c.centerX - spot.x, c.centerY - spot.y) < 260
        )
      ) {
        continue;
      }

      for (let k = 0; k < bp.count; k++) {
        if (currentRoamers >= maxTotalRoamers || world.monsters.length >= maxGlobal) break;
        const ox = k === 0 ? 0 : 42;
        const oy = k === 0 ? 0 : 24;
        const sx = isPointInWater(spot.x + ox, spot.y + oy, world.map, 32) ? spot.x : spot.x + ox;
        const sy = isPointInWater(spot.x + ox, spot.y + oy, world.map, 32) ? spot.y : spot.y + oy;
        if (isPointInAnyVillageChunk(world, sx, sy, 40)) continue;
        world.monsters.push(
          createMonsterEntity(`mon_${world.nextId++}`, bp.species, Math.round(sx), Math.round(sy), null, rng, statMult)
        );
        currentRoamers++;
        spawned++;
      }
    }
  }

  return spawned;
}

export function repopulateRoamingMonstersDaily(world: WorldState, rng: () => number): number {
  if (!Array.isArray(world.monsters)) return 0;
  const maxGlobal = getMaxGlobalMonsters(world);
  const maxRoamers = getMaxRoamingMonsters(world);
  const statMult = getWorldRules(world).monsterStatMultiplier;
  const currentRoamers = world.monsters.filter(
    (m) => m.state !== 'dead' && !m.dungeonId && !m.slimeFieldVillageId
  ).length;
  if (currentRoamers >= maxRoamers || world.monsters.length >= maxGlobal) {
    return 0;
  }

  const { cols: gridCols } = getMapGridDims(world.map);
  const startIdx = Math.floor(rng() * ROAMING_PATROL_BLUEPRINTS.length);
  let added = 0;
  const maxDailyAdd = Math.min(2, maxRoamers - currentRoamers);

  for (let i = 0; i < ROAMING_PATROL_BLUEPRINTS.length && added < maxDailyAdd; i++) {
    const bp = ROAMING_PATROL_BLUEPRINTS[(startIdx + i) % ROAMING_PATROL_BLUEPRINTS.length];
    const targetChunk =
      gridCols >= 5
        ? resolveChunkCoordsByBiome(world, bp.biomeTheme, bp.occurrenceIndex ?? 0, bp.col, bp.row)
        : { col: bp.col, row: bp.row };
    const cLeft = targetChunk.col * CHUNK_WIDTH;
    const cTop = targetChunk.row * CHUNK_HEIGHT;
    const chunkRoamers = world.monsters.filter(
      (m) =>
        m.state !== 'dead' &&
        !m.dungeonId &&
        !m.slimeFieldVillageId &&
        m.x >= cLeft &&
        m.x < cLeft + CHUNK_WIDTH &&
        m.y >= cTop &&
        m.y < cTop + CHUNK_HEIGHT
    ).length;
    if (chunkRoamers >= bp.count) continue;

    const spot = findDryPeripheralSpotInChunk(
      world,
      targetChunk.col,
      targetChunk.row,
      bp.relX,
      bp.relY,
      VILLAGE_MONSTER_SAFE_RADIUS,
      [],
      rng
    );
    if (!spot) continue;
    if (
      world.agents.some(
        (a) => a.alive && a.species === 'human' && Math.hypot(a.x - spot.x, a.y - spot.y) < 320
      )
    ) {
      continue;
    }

    world.monsters.push(
      createMonsterEntity(`mon_${world.nextId++}`, bp.species, spot.x, spot.y, null, rng, statMult)
    );
    added++;
  }

  return added;
}

function isSlimeFieldSpawnSpotSafe(
  world: WorldState,
  x: number,
  y: number,
  minMonsterSpacing = 42
): boolean {
  if (x < 120 || x > world.map.width - 120 || y < MOUNTAIN_BAND_Y + 90 || y > world.map.height - 120) {
    return false;
  }
  if (isPointInWater(x, y, world.map, 28)) return false;
  if (isPointInAnyVillageChunk(world, x, y, 24)) return false;
  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (!a.alive) continue;
    if (Math.hypot(a.x - x, a.y - y) < 140) return false;
  }
  for (let i = 0; i < world.structures.length; i++) {
    const s = world.structures[i];
    if (Math.hypot(s.x - x, s.y - y) < 140) return false;
  }
  if (minMonsterSpacing > 0 && Array.isArray(world.monsters)) {
    for (let i = 0; i < world.monsters.length; i++) {
      const m = world.monsters[i];
      if (m.state === 'dead' || m.hp <= 0) continue;
      if (Math.hypot(m.x - x, m.y - y) < minMonsterSpacing) return false;
    }
  }
  return true;
}

function findSlimeFieldSpotNear(
  world: WorldState,
  centerX: number,
  centerY: number,
  rng: () => number
): Vec2 | null {
  const radii = [36, 72, 112, 156, 204, 250];
  for (let ri = 0; ri < radii.length; ri++) {
    const r = radii[ri];
    const steps = 12;
    const baseAngle = rng() * Math.PI * 2;
    for (let ai = 0; ai < steps; ai++) {
      const a = baseAngle + (ai / steps) * Math.PI * 2;
      const cx = Math.round(centerX + Math.cos(a) * r);
      const cy = Math.round(centerY + Math.sin(a) * r);
      if (isSlimeFieldSpawnSpotSafe(world, cx, cy, 42)) {
        return { x: cx, y: cy };
      }
    }
  }
  // v0.40.9: Sem fallback r = 0 (pula excesso de spawn se não houver ponto seco com >= 42px de folga)
  return null;
}

function pickNeighborChunkForSlimeField(
  world: WorldState,
  village: WorldState['villages'][number],
  usedChunkKeys: Set<string>,
  rng: () => number
): { col: number; row: number; centerX: number; centerY: number } | null {
  const { cols, rows } = getMapGridDims(world.map);
  const vCol = Math.max(0, Math.min(cols - 1, Math.floor(village.centerX / CHUNK_WIDTH)));
  const vRow = Math.max(0, Math.min(rows - 1, Math.floor(village.centerY / CHUNK_HEIGHT)));
  const offsets: Array<[number, number]> = [
    [0, 1],
    [1, 0],
    [-1, 0],
    [0, -1],
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ];

  const tryPick = (allowReuse: boolean): { col: number; row: number; centerX: number; centerY: number } | null => {
    for (const [dc, dr] of offsets) {
      const c = vCol + dc;
      const r = vRow + dr;
      if (c < 0 || c >= cols || r < 0 || r >= rows) continue;
      const key = `${c},${r}`;
      if (!allowReuse && usedChunkKeys.has(key)) continue;
      const approxX = c * CHUNK_WIDTH + CHUNK_WIDTH * 0.5;
      const approxY = r * CHUNK_HEIGHT + CHUNK_HEIGHT * 0.5;
      if (isPointInAnyVillageChunk(world, approxX, approxY, 16)) continue;

      const relX = dc > 0 ? 0.28 : dc < 0 ? 0.72 : 0.5;
      const relY = dr > 0 ? 0.3 : dr < 0 ? 0.72 : 0.5;
      const spot = findDryPeripheralSpotInChunk(
        world,
        c,
        r,
        relX,
        relY,
        Math.min(VILLAGE_MONSTER_SAFE_RADIUS, 780),
        [],
        rng
      );
      if (spot && isSlimeFieldSpawnSpotSafe(world, spot.x, spot.y)) {
        return { col: c, row: r, centerX: Math.round(spot.x), centerY: Math.round(spot.y) };
      }
      const fallback = findSlimeFieldSpotNear(world, approxX, approxY, rng);
      if (fallback) {
        return { col: c, row: r, centerX: fallback.x, centerY: fallback.y };
      }
    }
    return null;
  };

  return tryPick(false) ?? tryPick(true);
}

/**
 * v0.40.7: Garante 1 Campo de Slimes em chunk vizinho seguro por vila ativa (alvo 5–6 Slimes),
 * com orçamento próprio fora de MAX_ROAMING_MONSTERS e respeitando `getMaxGlobalMonsters(world)`.
 */
export function ensureSlimeFields(
  world: WorldState,
  rng: () => number,
  options?: { initialPopulate?: boolean }
): number {
  if (!Array.isArray(world.monsters)) world.monsters = [];
  if (!world.slimeFields) world.slimeFields = {};
  const populate = options?.initialPopulate ?? true;

  const activeVillages = world.villages
    .filter((v) =>
      world.agents.length === 0
        ? world.villages.length === 1
        : world.agents.some(
            (a) =>
              a.alive &&
              a.species === 'human' &&
              !a.isUnsettled &&
              a.villageId !== '' &&
              a.villageId === v.id
          )
    )
    .sort((a, b) => a.id.localeCompare(b.id));

  const usedChunkKeys = new Set<string>();
  for (const field of Object.values(world.slimeFields)) {
    usedChunkKeys.add(`${field.chunkCol},${field.chunkRow}`);
  }

  let spawnedTotal = 0;
  const maxGlobal = getMaxGlobalMonsters(world);
  const statMult = getWorldRules(world).monsterStatMultiplier;

  for (const village of activeVillages) {
    let field: SlimeFieldState | undefined = world.slimeFields[village.id];
    const isNewField = !field;
    if (!field) {
      const picked = pickNeighborChunkForSlimeField(world, village, usedChunkKeys, rng);
      if (!picked) continue;
      field = {
        villageId: village.id,
        chunkCol: picked.col,
        chunkRow: picked.row,
        centerX: picked.centerX,
        centerY: picked.centerY,
        kills: 0,
        lastRefillDay: world.time.totalDays,
      };
      world.slimeFields[village.id] = field;
      usedChunkKeys.add(`${picked.col},${picked.row}`);
    }

    if (!populate || !isNewField) continue;

    let aliveInField = world.monsters.filter(
      (m) =>
        m.state !== 'dead' &&
        m.hp > 0 &&
        m.species === 'slime' &&
        m.slimeFieldVillageId === village.id
    ).length;

    const targetCount = SLIME_FIELD_TARGET_MIN + (rng() < 0.5 ? 1 : 0); // 5 ou 6
    while (aliveInField < targetCount) {
      const totalAlive = world.monsters.filter((m) => m.state !== 'dead').length;
      if (totalAlive >= maxGlobal) break;
      const spot = findSlimeFieldSpotNear(world, field.centerX, field.centerY, rng);
      if (!spot) break;
      const slime = createMonsterEntity(
        `mon_sf_${world.nextId++}`,
        'slime',
        spot.x,
        spot.y,
        null,
        rng,
        statMult
      );
      slime.slimeFieldVillageId = village.id;
      slime.homeX = field.centerX;
      slime.homeY = field.centerY;
      slime.leashRadius = 360;
      world.monsters.push(slime);
      aliveInField++;
      spawnedTotal++;
    }
  }

  return spawnedTotal;
}

/**
 * v0.40.7: Spawn natural único do Rei Slime no Campo de Slimes com mais abates acumulados
 * (Dia >= 12, kills >= 15, desempate determinístico por villageId, respeitando cooldown de 10 dias).
 */
export function trySpawnNaturalKingSlime(
  world: WorldState,
  rng: () => number,
  emitEvent?: EventEmitterFn
): Monster | null {
  if (world.time.totalDays < KING_SLIME_MIN_DAY) return null;
  if (!isKingSlimeNaturalSpawnEligible(world)) return null;
  if (!world.slimeFields) return null;
  if (!Array.isArray(world.monsters)) world.monsters = [];

  const maxGlobal = getMaxGlobalMonsters(world);
  const aliveTotal = world.monsters.filter((m) => m.state !== 'dead').length;
  if (aliveTotal >= maxGlobal) return null;

  const candidates = Object.values(world.slimeFields)
    .filter((f) => f.kills >= KING_SLIME_FIELD_KILLS_THRESHOLD)
    .sort((a, b) => b.kills - a.kills || a.villageId.localeCompare(b.villageId));

  const bestField = candidates[0];
  if (!bestField) return null;

  const spot = findSlimeFieldSpotNear(world, bestField.centerX, bestField.centerY, rng);
  if (!spot) return null;

  const king = createMonsterEntity(
    `mon_king_slime_${world.nextId++}`,
    'king_slime',
    spot.x,
    spot.y,
    null,
    rng,
    getWorldRules(world).monsterStatMultiplier
  );
  king.slimeFieldVillageId = bestField.villageId;
  king.homeX = bestField.centerX;
  king.homeY = bestField.centerY;
  king.leashRadius = 420;
  world.monsters.push(king);

  const villageName =
    world.villages.find((v) => v.id === bestField.villageId)?.name ?? 'uma aldeia';
  emitEvent?.(
    'monster',
    `Um Rei Slime emergiu no campo gelatinoso próximo a ${villageName} após tantos abates!`,
    { monsterId: king.id, x: king.x, y: king.y }
  );
  return king;
}

/**
 * v0.40.7: Reposição diária suave por campo (1–2 Slimes/dia até 5–6) + verificação natural do Rei Slime.
 */
export function repopulateSlimeFieldsDaily(
  world: WorldState,
  rng: () => number,
  emitEvent?: EventEmitterFn
): number {
  ensureSlimeFields(world, rng, { initialPopulate: false });
  if (!world.slimeFields || !Array.isArray(world.monsters)) return 0;

  const maxGlobal = getMaxGlobalMonsters(world);
  const statMult = getWorldRules(world).monsterStatMultiplier;
  let addedTotal = 0;

  const activeVillageIds = new Set(
    world.villages
      .filter((v) =>
        world.agents.length === 0
          ? world.villages.length === 1
          : world.agents.some(
              (a) =>
                a.alive &&
                a.species === 'human' &&
                !a.isUnsettled &&
                a.villageId !== '' &&
                a.villageId === v.id
            )
      )
      .map((v) => v.id)
  );

  const orderedFields = Object.values(world.slimeFields).sort((a, b) =>
    a.villageId.localeCompare(b.villageId)
  );

  for (const field of orderedFields) {
    if (!activeVillageIds.has(field.villageId)) continue;
    const aliveInField = world.monsters.filter(
      (m) =>
        m.state !== 'dead' &&
        m.hp > 0 &&
        m.species === 'slime' &&
        m.slimeFieldVillageId === field.villageId
    ).length;

    if (aliveInField >= SLIME_FIELD_TARGET_MAX) continue;
    const dailyQuota = Math.min(
      1 + (rng() < 0.5 ? 1 : 0),
      SLIME_FIELD_TARGET_MAX - aliveInField
    );

    let spawnedHere = 0;
    for (let k = 0; k < dailyQuota; k++) {
      const aliveTotal = world.monsters.filter((m) => m.state !== 'dead').length;
      if (aliveTotal >= maxGlobal) break;
      const spot = findSlimeFieldSpotNear(world, field.centerX, field.centerY, rng);
      if (!spot) break;
      const slime = createMonsterEntity(
        `mon_sf_${world.nextId++}`,
        'slime',
        spot.x,
        spot.y,
        null,
        rng,
        statMult
      );
      slime.slimeFieldVillageId = field.villageId;
      slime.homeX = field.centerX;
      slime.homeY = field.centerY;
      slime.leashRadius = 360;
      world.monsters.push(slime);
      spawnedHere++;
      addedTotal++;
    }
    if (spawnedHere > 0) {
      field.lastRefillDay = world.time.totalDays;
    }
  }

  trySpawnNaturalKingSlime(world, rng, emitEvent);
  return addedTotal;
}

/**
 * v0.40.7: Filtro de roteamento por nível para exploração/treino.
 * Veteranos Nv. 4+ ignoram Slimes comuns — sempre cedendo à autodefesa e nunca ignorando o Rei Slime.
 */
export function shouldIgnoreMonsterForExploration(agent: Agent, monster: Monster): boolean {
  if (monster.species === 'king_slime') return false;
  if (monster.aggroTargetId === agent.id) return false;
  if (monster.species === 'slime' && (agent.level ?? 1) >= 4) return true;
  return false;
}

/**
 * Escolhe um alvo de exploração periférica para um habitante saudável e armado:
 * prioriza baú desprotegido -> monstro compatível (dangerTier <= combatTier) -> borda de chunk periférico.
 */
export function pickExplorationTarget(
  agent: Agent,
  world: WorldState,
  rng: () => number
): {
  kind: 'chest' | 'monster' | 'scout';
  x: number;
  y: number;
  targetId?: string;
} | null {
  const combatTier = estimateAgentCombatTier(agent);
  const dungeons = world.dungeons ?? [];
  const monsters = world.monsters ?? [];

  // 0. Expedição Coletiva: Se houver Ameaça Ativa de Chefe (Lich), orienta combatentes aptos para a fenda
  if (
    world.activeBossThreat &&
    world.activeBossThreat.state !== 'defeated' &&
    (combatTier >= 2 || agent.personality === 'Corajoso' || agent.acquiredTraits.includes('Veterano'))
  ) {
    const boss = monsters.find(
      (m) => m.id === world.activeBossThreat?.bossId && m.state !== 'dead' && m.hp > 0
    );
    if (boss) {
      return {
        kind: 'monster',
        x: boss.x,
        y: boss.y,
        targetId: boss.id,
      };
    }
  }

  // 1. Baú já desprotegido relativamente alcançável
  let bestChest: { d: DungeonSite; dist: number } | null = null;
  for (const d of dungeons) {
    if (d.chest.opened) continue;
    const guarded = monsters.some(
      (m) =>
        m.state !== 'dead' &&
        m.hp > 0 &&
        Math.hypot(m.x - d.chest.x, m.y - d.chest.y) < 180
    );
    if (guarded) continue;
    const dist = Math.hypot(d.chest.x - agent.x, d.chest.y - agent.y);
    if (dist < 2200 && (!bestChest || dist < bestChest.dist)) {
      bestChest = { d, dist };
    }
  }
  if (bestChest) {
    return {
      kind: 'chest',
      x: bestChest.d.chest.x,
      y: bestChest.d.chest.y,
      targetId: bestChest.d.id,
    };
  }

  // 2. Monstro vivo de Tier compatível priorizado por nível do agente (v0.40.7)
  // Nv. 1–2 priorizam Slimes/T1 (e campo próprio da vila); Nv. 3 migram para T2/Lobos; Nv. 4+ ignoram Slimes comuns (nunca Rei Slime).
  const agentLvl = agent.level ?? 1;
  let bestMonster: { m: Monster; score: number } | null = null;
  for (const m of monsters) {
    if (m.state === 'dead' || m.hp <= 0) continue;
    if (m.dangerTier > combatTier) continue;
    if (shouldIgnoreMonsterForExploration(agent, m)) continue;
    const dist = Math.hypot(m.x - agent.x, m.y - agent.y);
    if (dist >= 2300) continue;

    let priorityOffset = 0;
    if (agentLvl <= 2) {
      if (m.species === 'slime') {
        priorityOffset -= m.slimeFieldVillageId === agent.villageId ? 900 : 350;
      } else if (m.dangerTier === 1) {
        priorityOffset -= 120;
      }
      // Evita empurrar novato para campo de slimes de outra vila distante
      if (m.slimeFieldVillageId && m.slimeFieldVillageId !== agent.villageId) {
        priorityOffset += 650;
      }
    } else if (agentLvl === 3) {
      if (m.species === 'slime') {
        priorityOffset += 750;
      } else if (m.dangerTier === 2 || m.species === 'wolf') {
        priorityOffset -= 450;
      }
    } else if (m.species === 'king_slime') {
      priorityOffset -= 500;
    }

    const score = dist + priorityOffset;
    if (!bestMonster || score < bestMonster.score) {
      bestMonster = { m, score };
    }
  }
  if (bestMonster) {
    return {
      kind: 'monster',
      x: bestMonster.m.x,
      y: bestMonster.m.y,
      targetId: bestMonster.m.id,
    };
  }

  // 3. Patrulha exploratória na borda de um chunk periférico (revelando Fog of War)
  const village = world.villages.find((v) => v.id === agent.villageId) ?? world.villages[0];
  if (!village) return null;
  for (let tries = 0; tries < 10; tries++) {
    const angle = rng() * Math.PI * 2;
    const dist = 1080 + rng() * 680;
    const tx = Math.max(220, Math.min(world.map.width - 220, village.centerX + Math.cos(angle) * dist));
    const ty = Math.max(
      MOUNTAIN_BAND_Y + 130,
      Math.min(world.map.height - 220, village.centerY + Math.sin(angle) * dist * 0.85)
    );
    if (isPointInAnyVillageChunk(world, tx, ty, 30)) continue;
    if (isPointInWater(tx, ty, world.map, 48)) continue;
    return { kind: 'scout', x: tx, y: ty };
  }

  return null;
}

export const NIGHT_AMBUSH_CHANCE = 0.32;

/**
 * Seleciona um predador/monstro Tier 1–2 coerente com o bioma para emboscada noturna
 * (nunca invoca Chefes Tier 4 nem Troll Tier 3).
 */
export function getAmbushSpeciesForBiome(
  biomeTheme: ChunkBiomeRegion['theme'] | undefined,
  rng: () => number
): Extract<MonsterSpecies, 'slime' | 'wolf' | 'spider' | 'skeleton'> {
  switch (biomeTheme) {
    case 'sunken_marshes':
      return rng() < 0.55 ? 'slime' : 'spider';
    case 'whispering_woods':
      return rng() < 0.55 ? 'wolf' : 'spider';
    case 'pine_highlands':
    case 'beast_plains':
      return 'wolf';
    case 'rocky_ridges':
    case 'northern_mountains':
    case 'ancient_wilds':
      return rng() < 0.65 ? 'skeleton' : 'wolf';
    case 'south_coast':
    default:
      return rng() < 0.55 ? 'slime' : 'wolf';
  }
}

/**
 * Rola uma possível emboscada noturna quando um habitante dorme ao relento (sem barraca)
 * em um chunk periférico.
 * - Máximo 1 rolagem por noite por agente (`lastAmbushDay`).
 * - Bloqueada sob proteção de população baixa (`alivePop <= 6`).
 * - Acorda imediatamente o explorador para lutar ou fugir e registra no Diário e na Crônica.
 */
export function tryTriggerNightAmbush(
  agent: Agent,
  world: WorldState,
  rng: () => number,
  emitEvent?: EventEmitterFn
): Monster | null {
  if (!agent.alive || agent.isInsideHouse || agent.activeCamp) return null;
  if (isPointInAnyVillageChunk(world, agent.x, agent.y, 0)) return null;
  if (
    (world.villages ?? []).some(
      (v) => Math.hypot(agent.x - v.centerX, agent.y - v.centerY) < VILLAGE_MONSTER_SAFE_RADIUS
    )
  ) {
    return null;
  }
  if (isNearCompletedOutpost(world, agent.x, agent.y, 120)) return null;

  const rules = getWorldRules(world);
  const alivePop = world.agents.filter(
    (a) => a.alive && a.species === 'human' && !a.isUnsettled && a.villageId !== ''
  ).length;
  if (rules.earlyDeathProtection && alivePop <= LOW_POP_PROTECTION_MAX_ALIVE) return null;

  if (typeof agent.lastAmbushDay === 'number' && agent.lastAmbushDay >= world.time.totalDays) {
    return null;
  }
  agent.lastAmbushDay = world.time.totalDays;

  const ambushChance =
    world.activeWorldEvent?.kind === 'blood_moon' ? 0.58 : NIGHT_AMBUSH_CHANCE;
  if (rng() >= ambushChance) return null;

  if (!world.monsters) world.monsters = [];

  // Prioriza reaproveitar uma criatura Tier 1–2 já existente nas proximidades
  let ambusher: Monster | null = null;
  let bestDist = 360;
  for (const m of world.monsters) {
    if (m.state === 'dead' || m.hp <= 0 || m.isBoss || m.dangerTier > 2) continue;
    if (isPointInAnyVillageChunk(world, m.x, m.y, 0)) continue;
    const d = Math.hypot(m.x - agent.x, m.y - agent.y);
    if (d < bestDist) {
      bestDist = d;
      ambusher = m;
    }
  }

  const biome = getChunkBiomeAt(agent.x, agent.y, world.map);
  if (!ambusher && world.monsters.length < getMaxGlobalMonsters(world)) {
    const species = getAmbushSpeciesForBiome(biome?.theme, rng);
    let spawnX = agent.x + (rng() > 0.5 ? 78 : -78);
    let spawnY = agent.y + (rng() - 0.5) * 44;
    let found = false;
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2 + rng() * 0.4;
      const dist = 68 + rng() * 28;
      const cx = Math.max(96, Math.min(world.map.width - 96, agent.x + Math.cos(ang) * dist));
      const cy = Math.max(
        MOUNTAIN_BAND_Y + 60,
        Math.min(world.map.height - 96, agent.y + Math.sin(ang) * dist)
      );
      if (isPointInAnyVillageChunk(world, cx, cy, 0)) continue;
      if (isPointInWater(cx, cy, world.map, 26)) continue;
      spawnX = cx;
      spawnY = cy;
      found = true;
      break;
    }
    if (!found) return null;

    ambusher = createMonsterEntity(
      `mon_${world.nextId++}`,
      species,
      spawnX,
      spawnY,
      null,
      rng,
      rules.monsterStatMultiplier
    );
    ambusher.leashRadius = Math.min(ambusher.leashRadius, 210);
    world.monsters.push(ambusher);
  }

  if (!ambusher) return null;

  // Acorda o agente e coloca o predador em perseguição imediata
  packAgentCampTent(agent);
  ambusher.aggroTargetId = agent.id;
  ambusher.state = 'chasing';
  ambusher.targetPos = { x: agent.x, y: agent.y };

  const nearbyAllies = world.agents.filter(
    (other) =>
      other.alive &&
      other.id !== agent.id &&
      !other.isInsideHouse &&
      other.lifeStage === 'adult' &&
      Math.hypot(other.x - agent.x, other.y - agent.y) < 180
  ).length;
  const shouldFlee = shouldAgentFleeMonster(agent, ambusher, nearbyAllies);
  const village = world.villages.find((v) => v.id === agent.villageId) ?? world.villages[0];

  if (shouldFlee) {
    agent.action = 'wandering';
    agent.actionLabel = 'Fugindo de emboscada!';
    agent.targetId = null;
    agent.targetPos = village
      ? { x: village.centerX, y: village.centerY }
      : { x: Math.round(world.map.width * 0.5), y: Math.round(world.map.height * 0.5) };
    agent.actionTimer = 7;
    agent.thought = `Fui surpreendido por ${ambusher.name} durante a noite! Preciso escapar!`;
    agent.speech = { text: 'Emboscada!', timer: 2.6, priority: 3 };
  } else {
    agent.action = 'exploring';
    agent.actionLabel = `Defendendo-se de ${ambusher.name}`;
    agent.targetId = ambusher.id;
    agent.targetPos = { x: ambusher.x, y: ambusher.y };
    agent.actionTimer = 14;
    agent.thought = `Acordei com ${ambusher.name} me atacando ao relento!`;
    agent.speech = { text: 'Emboscada!', timer: 2.6, priority: 3 };
  }

  const biomeName = biome?.name ?? 'as terras selvagens';
  const msg = `${agent.name} sofreu uma emboscada noturna de ${ambusher.name} ao dormir sem barraca em ${biomeName}!`;
  withBackstageCause(
    'monsters',
    'night_ambush',
    {
      actorId: ambusher.id,
      targetId: agent.id,
      villageId: agent.villageId,
      time: world.time,
      summary: msg,
      data: { monsterSpecies: ambusher.species, biome: biomeName },
    },
    () => {
      addDiaryEntry(agent, world.time, msg, 'milestone');
      notifyProtagonistEvent(world, agent, 'danger', msg);
      emitEvent?.('monster', msg, {
        agentId: agent.id,
        monsterId: ambusher.id,
        x: agent.x,
        y: agent.y,
      });
    }
  );

  return ambusher;
}
