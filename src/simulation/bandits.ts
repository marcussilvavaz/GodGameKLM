import {
  getCenterChunk,
  getMapGridDims,
  type Agent,
  type BanditCamp,
  type BanditRole,
  type LootPouch,
  type Structure,
  type WorldState,
} from '../types/world';
import {
  CHUNK_HEIGHT,
  CHUNK_WIDTH,
  MOUNTAIN_BAND_Y,
  createRng,
  getChunkBiomeAt,
  isBridgeActive,
  isPointInAnyVillageChunk,
  isPointInWater,
  isPointNearTradeRoad,
  moveEntityTowardWithBridge,
} from './mapGenerator';
import { clearNaturalObstaclesInFootprint, overlapsBuiltObjects } from './placement';
import { createDefaultAgentPersistenceFields, createDefaultBag } from './inventory';
import {
  recordCoinDelta,
  recordLedgerFlow,
  withBackstageCause,
} from './backstageHistory';
import {
  computeSafeRepelStep,
  getActiveWhisperOverride,
} from './whisperUniversal';
import {
  computeAgentMaxHp,
  equipValuableLootOnNpc,
  getStatModifier,
  GOBLIN_ARCHER_KITE_DISTANCE,
  isAnimalAirborne,
  isFlightCapableBirdSpecies,
  isLootPouchMissionBlocked,
  pushCombatTextCue,
  pushVisualEffectCue,
  resolveArcherWeaponStance,
  stepRangedKiting,
  syncAgentHealthPct,
  tickRangedShotMovePause,
  tickWarriorChargeCooldown,
  tryWarriorGapCloserCharge,
} from './combat';
import { resolveAgentVsAgentAttack } from './goblins';
import {
  getFactionRetreatHpRatio,
  getNemesisSpeedMultiplier,
  isNemesisHidden,
  recordNemesisDeed,
  rollFactionPersonality,
  shouldFactionPersonalityRetreat,
  shouldNemesisRetreatEarly,
} from './nemesis';
import { updateVillageProfessions } from './professions';
import { getAgentVillage } from './villages';
import { dropNpcPreservedValuablesOnDeath, spawnLootPouch } from './monsters';
import { revealRandomFogSector } from './fogOfWar';
import { getWorldRules } from './worldRules';

export const BANDIT_MIN_DAY = 14;
export const BANDIT_MIN_HUMAN_POP = 8;
export const MAX_BANDIT_CAMPS = 2;
export const BANDIT_RESPAWN_MIN_DAYS = 20;
export const BANDIT_RESPAWN_MAX_DAYS = 30;
export const BANDIT_TORN_MAP_DROP_CHANCE = 0.15;
export const BANDIT_CAMP_MIN_VILLAGE_DIST = 900;
export const BANDIT_MAX_PER_CAMP = 5;
export const BANDIT_INITIAL_MIN = 3;
export const BANDIT_INITIAL_MAX = 4;
export const BANDIT_EXTORT_RADIUS = 120;
export const BANDIT_LOOT_RADIUS = 145;
export const BANDIT_AGGRO_RADIUS = 210;
export const BANDIT_ATTACK_RANGE = 40;
export const BANDIT_ARCHER_RANGE = 165;
export const BANDIT_EXTORT_TOLL_BASE = 8;
export const BANDIT_EXTORT_WINDOW_SEC = 4.0;
export const BANDIT_STALEMATE_RETREAT_SEC = 10.0;

/** v0.41.4: Geografia equilibrada e relocação determinística de bandidos no 7x7 */
export const BANDIT_CAMP_MIN_INTER_CAMP_DIST_7X7 = 1800;
export const BANDIT_RELOCATE_MIN_DAYS = 24;
export const BANDIT_RELOCATE_MAX_DAYS = 36;
export const BANDIT_RELOCATE_SCARCITY_MIN_DAYS = 14;
export const BANDIT_RELOCATE_WITNESS_RADIUS = 750;

export function getBanditCampRelocationIntervalDays(
  camp: Pick<BanditCamp, 'id' | 'lastMigrationDay' | 'foundedDay'>
): number {
  const anchor = camp.lastMigrationDay ?? camp.foundedDay ?? 0;
  let hash = 2166136261 >>> 0;
  const key = `${camp.id}:${anchor}`;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const span = BANDIT_RELOCATE_MAX_DAYS - BANDIT_RELOCATE_MIN_DAYS + 1;
  return BANDIT_RELOCATE_MIN_DAYS + (hash % span);
}

export function hasNonBanditNearPoint(
  world: WorldState,
  x: number,
  y: number,
  radius = BANDIT_RELOCATE_WITNESS_RADIUS
): boolean {
  const radiusSq = radius * radius;
  for (const a of world.agents) {
    if (!a.alive || a.species === 'bandit' || a.inDungeonId) continue;
    const dx = a.x - x;
    const dy = a.y - y;
    if (dx * dx + dy * dy <= radiusSq) return true;
  }
  return false;
}

interface BanditExtortSession {
  targetId: string;
  expiresAtSec: number;
  startHp: number;
  demandedToll: number;
}

interface BanditCombatStalemate {
  targetId: string;
  lastSelfHp: number;
  lastTargetHp: number;
  lastChangeSec: number;
}

const extortSessionByBandit = new WeakMap<Agent, BanditExtortSession>();
const stalemateByBandit = new WeakMap<Agent, BanditCombatStalemate>();

export function isBanditHostile(agent: Pick<Agent, 'species' | 'banditState'>): boolean {
  return agent.species === 'bandit' && agent.banditState === 'fighting';
}

export function isBanditExtorting(agent: Pick<Agent, 'species' | 'banditState'>): boolean {
  return agent.species === 'bandit' && agent.banditState === 'extorting';
}

export function clearBanditTransientState(bandit: Agent): void {
  extortSessionByBandit.delete(bandit);
  stalemateByBandit.delete(bandit);
}

type BanditHumanDamagedCallback = (
  world: WorldState,
  victim: Agent,
  attacker: Agent,
  rng: () => number
) => void;

let defaultBanditHumanDamagedHandler: BanditHumanDamagedCallback | null = null;

export function registerDefaultBanditHumanDamagedHandler(
  handler: BanditHumanDamagedCallback
): void {
  defaultBanditHumanDamagedHandler = handler;
}

const BANDIT_CAMP_NAMES = [
  'Acampamento da Estrada Negra',
  'Covil dos Espinhos',
  'Refúgio da Cinza',
  'Tenda do Salteador',
];

const BANDIT_NAMES = [
  'Rask', 'Vexa', 'Dorn', 'Kael', 'Marek', 'Sera', 'Torn', 'Bram',
  'Nira', 'Garr', 'Hald', 'Zed', 'Vane', 'Corv', 'Rhen', 'Joss',
];

const PERIPHERAL_CHUNKS: [number, number][] = [
  [0, 0], [1, 0], [2, 0],
  [0, 1],         [2, 1],
  [0, 2], [1, 2], [2, 2],
];

export function getBanditRoleLabel(role?: BanditRole): string {
  if (role === 'leader') return 'Capitão Bandido';
  if (role === 'archer') return 'Salteador Arqueiro';
  return 'Salteador';
}

export function getActiveBanditCamps(world: WorldState): BanditCamp[] {
  return (world.banditCamps ?? []).filter((c) => c.state === 'active');
}

export function getBanditsOfCamp(world: WorldState, campId: string, aliveOnly = true): Agent[] {
  return world.agents.filter(
    (a) =>
      a.species === 'bandit' &&
      a.banditCampId === campId &&
      (!aliveOnly || a.alive)
  );
}

function getNearestVillageDist(world: WorldState, x: number, y: number): number {
  let minDist = Infinity;
  for (const v of world.villages) {
    const d = Math.hypot(x - v.centerX, y - v.centerY);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

export function findDryBanditCampSite(
  world: WorldState,
  rng: () => number,
  options?: {
    avoidChunk?: { col: number; row: number } | null;
    excludeCampId?: string;
    requireNoWitnessRadius?: number;
  }
): { x: number; y: number; col: number; row: number; biomeTheme: BanditCamp['biomeTheme'] } | null {
  const { cols, rows } = getMapGridDims(world.map);
  const centerChunk = getCenterChunk(world.map);
  const is7x7 = cols >= 7 && rows >= 7;
  const hasVillages = world.villages.length > 0;
  const avoidChunk = options?.avoidChunk ?? null;
  const excludeCampId = options?.excludeCampId;
  const requireNoWitnessRadius = options?.requireNoWitnessRadius ?? 0;
  const otherBanditCamps = (world.banditCamps ?? []).filter(
    (c) => c.state === 'active' && c.id !== excludeCampId
  );
  const interCampMinDist = is7x7 ? BANDIT_CAMP_MIN_INTER_CAMP_DIST_7X7 : 620;

  let orderedChunks: [number, number][];
  if (cols === 3 && rows === 3) {
    const base = avoidChunk
      ? PERIPHERAL_CHUNKS.filter(([c, r]) => !(c === avoidChunk.col && r === avoidChunk.row))
      : [...PERIPHERAL_CHUNKS];
    const startOffset = Math.floor(rng() * Math.max(1, base.length));
    orderedChunks = [...base.slice(startOffset), ...base.slice(0, startOffset)];
    if (avoidChunk) orderedChunks.push([avoidChunk.col, avoidChunk.row]);
  } else {
    const villageBanditPressure = new Map<string, number>();
    for (const v of world.villages) {
      villageBanditPressure.set(v.id, 0);
    }
    if (hasVillages) {
      for (const camp of otherBanditCamps) {
        let nearestV = world.villages[0];
        let bestD = Infinity;
        for (const v of world.villages) {
          const d = Math.hypot(camp.centerX - v.centerX, camp.centerY - v.centerY);
          if (d < bestD) {
            bestD = d;
            nearestV = v;
          }
        }
        villageBanditPressure.set(
          nearestV.id,
          (villageBanditPressure.get(nearestV.id) ?? 0) + 1
        );
      }
    }

    const villageChunkKeys = new Set(
      world.villages.map(
        (v) => `${Math.floor(v.centerX / CHUNK_WIDTH)},${Math.floor(v.centerY / CHUNK_HEIGHT)}`
      )
    );

    const scored: Array<{ col: number; row: number; score: number }> = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (c === centerChunk.col && r === centerChunk.row) continue;
        if (villageChunkKeys.has(`${c},${r}`)) continue;
        const cx = (c + 0.5) * CHUNK_WIDTH;
        const cy = (r + 0.5) * CHUNK_HEIGHT;
        let score = rng() * 1.5;
        if (hasVillages) {
          let nearestV = world.villages[0];
          let bestD = Infinity;
          for (const v of world.villages) {
            const d = Math.hypot(cx - v.centerX, cy - v.centerY);
            if (d < bestD) {
              bestD = d;
              nearestV = v;
            }
          }
          const pressure = villageBanditPressure.get(nearestV.id) ?? 0;
          score += pressure * 6;
          const nearRoad = isPointNearTradeRoad(cx, cy, world.map.tradeRoad, 1100);
          if (bestD >= 1000 && bestD <= 2800) {
            score += nearRoad ? -1.5 : 0;
          } else if (bestD <= 3600) {
            score += nearRoad ? 0.5 : 2.0;
          } else {
            score += 6.0;
          }
        }
        if (avoidChunk && avoidChunk.col === c && avoidChunk.row === r) {
          score += 18;
        }
        scored.push({ col: c, row: r, score });
      }
    }
    scored.sort((a, b) => a.score - b.score);
    orderedChunks = scored.map((entry) => [entry.col, entry.row]);
  }

  const isSiteValid = (
    x: number,
    y: number,
    pass: 'ideal' | 'fallback' | 'emergency'
  ): boolean => {
    if (x < 220 || x > world.map.width - 220) return false;
    if (y < MOUNTAIN_BAND_Y + 160 || y > world.map.height - 220) return false;
    if (isPointInAnyVillageChunk(world, x, y, 120)) return false;
    if (isPointNearTradeRoad(x, y, world.map.tradeRoad, 200)) return false;

    if (hasVillages) {
      const dVillage = getNearestVillageDist(world, x, y);
      if (is7x7) {
        if (pass === 'ideal') {
          const inVillageBand = dVillage >= 1100 && dVillage <= 2600;
          const inRoadBand =
            dVillage >= 1000 && isPointNearTradeRoad(x, y, world.map.tradeRoad, 900);
          if (!inVillageBand && !inRoadBand) return false;
        } else if (pass === 'fallback') {
          if (dVillage < 900 || dVillage > 3400) return false;
        } else {
          if (dVillage < 740) return false;
        }
      } else {
        if (pass === 'ideal') {
          if (dVillage < BANDIT_CAMP_MIN_VILLAGE_DIST || dVillage > 2400) return false;
        } else {
          if (dVillage < 740) return false;
        }
      }
    }

    if (isPointInWater(x, y, world.map, 95)) return false;
    if (
      isBridgeActive(world.map.bridge) &&
      Math.hypot(x - world.map.bridge.x, y - world.map.bridge.y) < 220
    ) {
      return false;
    }
    if ((world.dungeons ?? []).some((d) => Math.hypot(d.x - x, d.y - y) < 300)) return false;
    if (
      (world.goblinCamps ?? []).some(
        (c) => c.state === 'active' && Math.hypot(c.centerX - x, c.centerY - y) < 520
      )
    ) {
      return false;
    }
    const passInterCampDist = pass === 'emergency' ? 620 : interCampMinDist;
    if (
      otherBanditCamps.some(
        (c) => Math.hypot(c.centerX - x, c.centerY - y) < passInterCampDist
      )
    ) {
      return false;
    }
    if (
      requireNoWitnessRadius > 0 &&
      hasNonBanditNearPoint(world, x, y, requireNoWitnessRadius)
    ) {
      return false;
    }
    if (overlapsBuiltObjects(x, y, 'bandit_tent', world.structures, world.farmPlots)) {
      return false;
    }
    return true;
  };

  const passes: Array<'ideal' | 'fallback' | 'emergency'> = is7x7
    ? ['ideal', 'fallback', 'emergency']
    : ['ideal', 'fallback'];

  for (const pass of passes) {
    for (const [col, row] of orderedChunks) {
      const cLeft = col * CHUNK_WIDTH;
      const cTop = row * CHUNK_HEIGHT;
      const minX = Math.max(220, cLeft + 240);
      const maxX = Math.min(world.map.width - 220, cLeft + CHUNK_WIDTH - 240);
      const minY = Math.max(MOUNTAIN_BAND_Y + 160, cTop + 220);
      const maxY = Math.min(world.map.height - 220, cTop + CHUNK_HEIGHT - 220);
      if (maxX <= minX || maxY <= minY) continue;

      for (let attempt = 0; attempt < 36; attempt++) {
        const x = Math.round(minX + rng() * (maxX - minX));
        const y = Math.round(minY + rng() * (maxY - minY));
        if (!isSiteValid(x, y, pass)) continue;
        const biomeTheme = getChunkBiomeAt(x, y, world.map)?.theme ?? 'whispering_woods';
        return { x, y, col, row, biomeTheme };
      }
    }
  }

  return null;
}

export function createBanditAgent(
  world: WorldState,
  camp: BanditCamp,
  role: BanditRole,
  x: number,
  y: number,
  homeId: string | null,
  rng: () => number
): Agent {
  const id = `ban_${world.nextId++}`;
  const baseName = BANDIT_NAMES[Math.floor(rng() * BANDIT_NAMES.length)];
  const name = role === 'leader' ? `${baseName} o Caolho` : baseName;
  const roll = (min: number, max: number) => min + Math.floor(rng() * (max - min + 1));
  const isLeader = role === 'leader';
  const isArcher = role === 'archer';

  const weaponKind = isArcher ? 'bow' : isLeader ? 'sword' : rng() < 0.5 ? 'dagger' : 'mace';
  const gender = rng() > 0.25 ? 'male' : 'female';
  const draft: Agent = {
    ...createDefaultAgentPersistenceFields(),
    id,
    name,
    gender,
    species: 'bandit',
    banditCampId: camp.id,
    banditRole: role,
    banditState: 'patrolling',
    factionPersonality: rollFactionPersonality('bandit', role, rng),
    isProtagonist: false,
    traits: [isLeader ? 'Ambicioso' : 'Cauteloso'],
    personality: isLeader ? 'Corajoso' : 'Ambicioso',
    innateTraits: isLeader ? ['Vigoroso'] : [],
    acquiredTraits: [],
    profession: 'Caçador',
    mastery: isLeader ? 'Experiente' : 'Aprendiz',
    masteryXp: 0,
    careerHistory: [],
    tasksCompleted: 0,
    villageId: camp.id,
    homeId,
    isInsideHouse: false,
    age: 20 + Math.floor(rng() * 18),
    maxAge: 62 + Math.floor(rng() * 12),
    lifeStage: 'adult',
    alive: true,
    x: Math.round(x),
    y: Math.round(y),
    vx: 0,
    vy: 0,
    facing: rng() > 0.5 ? 1 : -1,
    walkPhase: rng() * Math.PI * 2,
    action: 'wandering',
    actionLabel: isLeader ? 'Comandando o bando' : 'Vigiando a estrada',
    actionTimer: 0,
    actionProgress: 0,
    targetPos: null,
    targetId: null,
    carryingWood: 0,
    carryingFood: 0,
    carryingMeat: false,
    carryingPelts: 0,
    coins: isLeader ? 12 + Math.floor(rng() * 10) : 4 + Math.floor(rng() * 8),
    equipment: {
      weaponKind,
      ...(isArcher ? { weaponTwoHanded: true } : {}),
      weaponTier: isLeader ? 'iron' : rng() < 0.55 ? 'stone' : 'wood',
      armorTier: isLeader ? 'stone' : 'wood',
      hasShield: !isArcher && isLeader,
      ...(!isArcher && isLeader ? { shieldKind: 'buckler' as const, shieldSpriteKey: 'offhand_buckler' } : {}),
      specialItem: null,
    },
    bag: createDefaultBag(),
    activeCamp: null,
    lastAmbushDay: 0,
    stats: isLeader
      ? { vig: roll(5, 7), agi: roll(3, 5), ast: roll(4, 6), cor: roll(5, 7) }
      : { vig: roll(4, 6), agi: roll(4, 6), ast: roll(3, 5), cor: roll(4, 6) },
    level: isLeader ? 2 : 1,
    xp: 0,
    hp: 24,
    maxHp: 24,
    combatCooldown: 0,
    heldItem: weaponKind,
    thought: `A estrada pertence ao ${camp.name}.`,
    thoughtCooldown: 5 + rng() * 6,
    speech: null,
    speechCooldown: 8 + rng() * 10,
    needs: { hunger: 12, energy: 85, health: 100 },
    appearance: {
      skinTone: '#D9B38C',
      hairColor: '#2B221D',
      originalHairColor: '#2B221D',
      tunicColor: '#4A3A33',
      tunicAccent: '#8F2D2D',
      hairStyle: gender === 'female' ? 'female_bob' : 'short',
      beardStyle: isLeader ? 'short' : 'none',
      outfitDetail: 'belt',
    },
    partnerId: null,
    parents: null,
    childrenIds: [],
    clanId: null,
    relationships: {},
    fertilityCooldown: 999,
    diary: [
      {
        id: `dia_${world.nextId++}`,
        day: world.time.dayOfSeason,
        year: world.time.year,
        season: world.time.season,
        category: 'milestone',
        text: `Juntou-se ao ${camp.name} como ${getBanditRoleLabel(role)}.`,
      },
    ],
  };

  draft.maxHp = Math.max(18, Math.round(computeAgentMaxHp(draft) * (isLeader ? 1.15 : 0.92)));
  draft.hp = draft.maxHp;
  return draft;
}

export function foundBanditCamp(
  world: WorldState,
  rng: () => number,
  forcedSite?: { x: number; y: number; col?: number; row?: number; biomeTheme?: BanditCamp['biomeTheme'] }
): BanditCamp | null {
  if (!Array.isArray(world.banditCamps)) {
    world.banditCamps = [];
  }
  if (getActiveBanditCamps(world).length >= MAX_BANDIT_CAMPS) return null;

  const site = forcedSite
    ? {
        x: Math.round(forcedSite.x),
        y: Math.round(forcedSite.y),
        col: forcedSite.col ?? Math.max(0, Math.floor(forcedSite.x / CHUNK_WIDTH)),
        row: forcedSite.row ?? Math.max(0, Math.floor(forcedSite.y / CHUNK_HEIGHT)),
        biomeTheme: forcedSite.biomeTheme ?? getChunkBiomeAt(forcedSite.x, forcedSite.y, world.map)?.theme ?? 'whispering_woods',
      }
    : findDryBanditCampSite(world, rng);

  if (!site) return null;

  const campId = `bcamp_${world.nextId++}`;
  const name = BANDIT_CAMP_NAMES[(world.banditCamps.length) % BANDIT_CAMP_NAMES.length];
  const initialBandSize = BANDIT_INITIAL_MIN + Math.floor(rng() * (BANDIT_INITIAL_MAX - BANDIT_INITIAL_MIN + 1));

  const tent1: Structure = {
    id: `btent_${world.nextId++}`,
    kind: 'bandit_tent',
    name: `Tenda do ${name}`,
    villageId: campId,
    x: site.x,
    y: site.y,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 3,
    roofColor: '#5B3A33',
    woodTone: '#6E503C',
    variant: 0,
  };
  clearNaturalObstaclesInFootprint(world, site.x, site.y, 'bandit_tent');
  world.structures.push(tent1);

  const tentIds: string[] = [tent1.id];
  const t2x = site.x + 88;
  const t2y = site.y + 30;
  if (
    !isPointInWater(t2x, t2y, world.map, 55) &&
    !isPointNearTradeRoad(t2x, t2y, world.map.tradeRoad, 160) &&
    !overlapsBuiltObjects(t2x, t2y, 'bandit_tent', world.structures, world.farmPlots)
  ) {
    clearNaturalObstaclesInFootprint(world, t2x, t2y, 'bandit_tent');
    const tent2: Structure = {
      id: `btent_${world.nextId++}`,
      kind: 'bandit_tent',
      name: `Abrigo do ${name}`,
      villageId: campId,
      x: t2x,
      y: t2y,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 3,
      roofColor: '#4E332D',
      woodTone: '#644836',
      variant: 1,
    };
    world.structures.push(tent2);
    tentIds.push(tent2.id);
  }

  const respawnAfterDays =
    BANDIT_RESPAWN_MIN_DAYS + Math.floor(rng() * (BANDIT_RESPAWN_MAX_DAYS - BANDIT_RESPAWN_MIN_DAYS + 1));

  const camp: BanditCamp = {
    id: campId,
    name,
    chunkCol: site.col,
    chunkRow: site.row,
    biomeTheme: site.biomeTheme,
    centerX: site.x,
    centerY: site.y,
    tentIds,
    plunder: 10,
    food: 4,
    foundedDay: world.time.totalDays,
    lastMigrationDay: world.time.totalDays,
    anchorChunkKey: `${site.col},${site.row}`,
    state: 'active',
    destroyedDay: null,
    respawnAfterDays,
    lastPatrolDay: world.time.totalDays,
    lastExtortDay: 0,
    initialBandSize,
  };
  world.banditCamps.push(camp);
  if ((camp.food ?? 0) > 0) {
    recordLedgerFlow('food', 'created', 'external', 'camp_stock', camp.food ?? 0, 'bandit_camp_initial_stock', {
      campId: camp.id,
      time: world.time,
    });
  }
  if (camp.plunder > 0) {
    recordLedgerFlow('plunder', 'created', 'external', 'camp_stock', camp.plunder, 'bandit_camp_initial_stock', {
      campId: camp.id,
      time: world.time,
    });
  }

  for (let i = 0; i < initialBandSize; i++) {
    const role: BanditRole = i === 0 ? 'leader' : i === 1 ? 'archer' : 'raider';
    const angle = (i / Math.max(1, initialBandSize)) * Math.PI * 2;
    const bx = site.x + Math.cos(angle) * 48;
    const by = site.y + Math.sin(angle) * 34;
    const bandit = createBanditAgent(world, camp, role, bx, by, tentIds[i % tentIds.length] ?? null, rng);
    world.agents.push(bandit);
  }

  return camp;
}

/**
 * Invocação divina de 1 único Bandido (v0.40.8):
 * - Se houver acampamento ativo de bandidos no mapa, vincula a unidade ao mais próximo (0 extras).
 * - Se não houver nenhum acampamento ativo, cria um acampamento âncora mínimo (`isDivineAnchor: true`)
 *   sem tendas nem salteadores adicionais.
 */
export function summonSingleDivineBandit(
  world: WorldState,
  x: number,
  y: number,
  rng: () => number
): { bandit: Agent; camp: BanditCamp; createdAnchorCamp: boolean } {
  if (!Array.isArray(world.banditCamps)) {
    world.banditCamps = [];
  }

  const activeCamps = getActiveBanditCamps(world);
  let targetCamp: BanditCamp | null = null;
  let bestDist = Infinity;
  for (const camp of activeCamps) {
    const d = Math.hypot(camp.centerX - x, camp.centerY - y);
    if (d > 600) continue;
    const hasAliveMember = world.agents.some(
      (a) => a.alive && a.species === 'bandit' && a.banditCampId === camp.id
    );
    if (!hasAliveMember) continue;
    if (d < bestDist) {
      bestDist = d;
      targetCamp = camp;
    }
  }

  let createdAnchorCamp = false;
  if (!targetCamp) {
    const col = Math.max(0, Math.floor(x / CHUNK_WIDTH));
    const row = Math.max(0, Math.floor(y / CHUNK_HEIGHT));
    const biomeTheme = getChunkBiomeAt(x, y, world.map)?.theme ?? 'whispering_woods';
    const campId = `bcamp_${world.nextId++}`;
    const name = BANDIT_CAMP_NAMES[world.banditCamps.length % BANDIT_CAMP_NAMES.length];
    const respawnAfterDays =
      BANDIT_RESPAWN_MIN_DAYS +
      Math.floor(rng() * (BANDIT_RESPAWN_MAX_DAYS - BANDIT_RESPAWN_MIN_DAYS + 1));
    targetCamp = {
      id: campId,
      name,
      chunkCol: col,
      chunkRow: row,
      biomeTheme,
      centerX: Math.round(x),
      centerY: Math.round(y),
      tentIds: [],
      plunder: 0,
      food: 4,
      foundedDay: world.time.totalDays,
      lastMigrationDay: world.time.totalDays,
      anchorChunkKey: `${col},${row}`,
      state: 'active',
      destroyedDay: null,
      respawnAfterDays,
      lastPatrolDay: world.time.totalDays,
      lastExtortDay: 0,
      initialBandSize: 1,
      isDivineAnchor: true,
    };
    world.banditCamps.push(targetCamp);
    if ((targetCamp.food ?? 0) > 0) {
      recordLedgerFlow('food', 'created', 'external', 'camp_stock', targetCamp.food ?? 0, 'divine_bandit_anchor_initial', {
        campId: targetCamp.id,
        time: world.time,
      });
    }
    createdAnchorCamp = true;
  }

  const role: BanditRole = createdAnchorCamp ? 'raider' : rng() < 0.3 ? 'archer' : 'raider';
  const bandit = createBanditAgent(
    world,
    targetCamp,
    role,
    x,
    y,
    targetCamp.tentIds[0] ?? null,
    rng
  );
  world.agents.push(bandit);
  return { bandit, camp: targetCamp, createdAnchorCamp };
}

/**
 * Atualização diária dos acampamentos de Bandidos:
 * - Nunca spawna antes do Dia 14 ou com menos de 8 humanos vivos.
 * - Teto rígido de 2 acampamentos ativos.
 * - Marca acampamentos sem membros vivos como 'destroyed' e controla refundação nômade (20–30 dias).
 */
export function updateBanditCampsDaily(
  world: WorldState,
  rng: () => number,
  emitEvent?: (type: 'raid' | 'social', message: string, target?: { x: number; y: number }) => void
): void {
  if (!Array.isArray(world.banditCamps)) {
    world.banditCamps = [];
  }

  const today = world.time.totalDays;

  // Marca acampamentos dizimados como destruídos
  let activeCount = 0;
  for (const camp of world.banditCamps) {
    if (camp.state !== 'active') continue;
    const alive = getBanditsOfCamp(world, camp.id, true);
    if (alive.length === 0 || (alive.length === 1 && !camp.isDivineAnchor)) {
      camp.state = 'destroyed';
      camp.destroyedDay = today;
      world.lastBanditRespawnDay = today;
      // Remove tendas abandonadas do acampamento destruído/dissolvido
      world.structures = world.structures.filter((s) => !(s.kind === 'bandit_tent' && s.villageId === camp.id));
      let shieldedNemesisName: string | null = null;
      for (const lone of alive) {
        clearBanditTransientState(lone);
        if (lone.nemesis) {
          // v0.41.0: Nêmesis sobrevivente solitário vira foragido vivo (acampamento ainda dissolve)
          lone.banditCampId = undefined;
          lone.villageId = '';
          lone.homeId = null;
          lone.banditState = 'patrolling';
          lone.action = 'wandering';
          lone.actionLabel = 'Foragido errante';
          lone.targetPos = null;
          lone.targetId = null;
          lone.nemesis.fugitive = true;
          lone.nemesis.lastCampName = camp.name;
          shieldedNemesisName = `${lone.name}, ${lone.nemesis.epithet}`;
          continue;
        }
        dropNpcPreservedValuablesOnDeath(lone, world);
        lone.alive = false;
        lone.vx = 0;
        lone.vy = 0;
      }
      emitEvent?.(
        'raid',
        shieldedNemesisName
          ? `O ${camp.name} foi dissolvido, mas ${shieldedNemesisName} escapou e vaga como foragido!`
          : alive.length === 1
            ? `Sem forças para manter o bando, o último sobrevivente do ${camp.name} abandonou o acampamento e fugiu da região.`
            : `O ${camp.name} foi desmantelado e seus salteadores fugiram da região!`,
        {
          x: camp.centerX,
          y: camp.centerY,
        }
      );
    } else {
      activeCount++;
      // Reorganização diária do bando sobrevivente (>= 2): reajusta baseline para sair do recuo eterno
      if (camp.initialBandSize > alive.length) {
        camp.initialBandSize = alive.length;
      }
      // v0.41.0: Sucessão do Líder Bandido (cooldown de 2 dias após morte do líder)
      const visibleAlive = alive.filter((b) => !isNemesisHidden(b, world));
      const hasLivingLeader = visibleAlive.some((b) => b.banditRole === 'leader');
      const leaderCooldownReady =
        camp.lastLeaderDeathDay == null || today - camp.lastLeaderDeathDay >= 2;
      if (!hasLivingLeader && leaderCooldownReady && visibleAlive.length >= 2) {
        const successor = [...visibleAlive].sort((a, b) => {
          const notDiff = (b.nemesis?.notoriety ?? 0) - (a.nemesis?.notoriety ?? 0);
          if (notDiff !== 0) return notDiff;
          const lvlDiff = (b.level ?? 1) - (a.level ?? 1);
          if (lvlDiff !== 0) return lvlDiff;
          const xpDiff = (b.xp ?? 0) - (a.xp ?? 0);
          if (xpDiff !== 0) return xpDiff;
          return a.id.localeCompare(b.id);
        })[0];
        if (successor) {
          const prevMax = successor.maxHp;
          successor.banditRole = 'leader';
          successor.stats = {
            vig: Math.max(successor.stats.vig, 12),
            agi: Math.max(successor.stats.agi, 10),
            ast: Math.max(successor.stats.ast, 10),
            cor: Math.max(successor.stats.cor, 11),
          };
          successor.maxHp = Math.max(prevMax, computeAgentMaxHp(successor) + 4);
          successor.hp = Math.min(successor.maxHp, successor.hp + Math.max(0, successor.maxHp - prevMax));
          syncAgentHealthPct(successor);
          emitEvent?.(
            'raid',
            `${successor.name} assumiu o comando do ${camp.name} como novo Líder Bandido!`,
            { x: successor.x, y: successor.y }
          );
        }
      }
      // Recuperação leve de HP no acampamento durante a virada do dia
      for (const b of visibleAlive) {
        if (b.hp < b.maxHp) {
          b.hp = Math.min(b.maxHp, b.hp + Math.ceil(b.maxHp * 0.25));
          syncAgentHealthPct(b);
        }
        if (b.banditState === 'retreating' && b.hp > b.maxHp * 0.22) {
          b.banditState = 'patrolling';
          b.action = 'wandering';
          b.actionLabel = 'Patrulhando a área';
        }
      }
    }
  }

  if (!getWorldRules(world).banditsEnabled) {
    return;
  }

  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human').length;
  if (today < BANDIT_MIN_DAY || aliveHumans < BANDIT_MIN_HUMAN_POP) {
    return;
  }

  // Se todos os acampamentos foram destruídos, respeita cooldown nômade de 20–30 dias
  if (activeCount === 0 && world.banditCamps.length > 0) {
    const lastDestroyed = world.lastBanditRespawnDay ?? Math.max(0, ...world.banditCamps.map((c) => c.destroyedDay ?? 0));
    const minWait = Math.max(BANDIT_RESPAWN_MIN_DAYS, world.banditCamps[world.banditCamps.length - 1]?.respawnAfterDays ?? BANDIT_RESPAWN_MIN_DAYS);
    if (today - lastDestroyed < minWait) {
      return;
    }
  }

  // Teto rígido de 2 acampamentos (spawna o 1º no Dia >= 14; 2º apenas com >= 12 humanos e Dia >= 24)
  const targetCap = aliveHumans >= 12 && today >= 24 ? MAX_BANDIT_CAMPS : 1;
  if (activeCount < targetCap) {
    const created = foundBanditCamp(world, rng);
    if (created) {
      withBackstageCause(
        'bandits',
        'bandit_camp_founded',
        {
          targetId: created.id,
          time: world.time,
          summary: `Acampamento bandido fundado: ${created.name}`,
          data: { campId: created.id, x: created.centerX, y: created.centerY },
        },
        () => {
          emitEvent?.('raid', `Rumores apontam salteadores montando o ${created.name} além da estrada!`, {
            x: created.centerX,
            y: created.centerY,
          });
        }
      );
    }
  }

  // Relocação nômade determinística (v0.41.4): ciclo de 24–36 dias ou gatilho antecipado (>= 14d em escassez/baixas),
  // bloqueada se houver combate/extorsão/fuga ou qualquer não-bandido em 750px (adiada sem resetar lastMigrationDay).
  for (const camp of world.banditCamps) {
    if (camp.state !== 'active') continue;
    const daysAtSite = today - (camp.lastMigrationDay ?? camp.foundedDay);
    const relocateInterval = getBanditCampRelocationIntervalDays(camp);
    const aliveInCamp = getBanditsOfCamp(world, camp.id, true).length;
    const scarcityOrDefeatTrigger =
      daysAtSite >= BANDIT_RELOCATE_SCARCITY_MIN_DAYS &&
      ((camp.food ?? 0) <= 1 || aliveInCamp <= 1);
    if (daysAtSite >= relocateInterval || scarcityOrDefeatTrigger) {
      tryMigrateNomadicBanditCamp(world, camp, rng, emitEvent);
    }
  }
}

/**
 * Migra um acampamento bandido nômade (apenas suas tendas provisórias + bando vivo) para outro chunk periférico seco.
 * Nunca cria estruturas permanentes. Bloqueado se houver combate/extorsão/fuga ou qualquer não-bandido em 750px da origem ou destino.
 */
export function tryMigrateNomadicBanditCamp(
  world: WorldState,
  camp: BanditCamp,
  rng: () => number,
  emitEvent?: (type: 'raid' | 'social', message: string, target?: { x: number; y: number }) => void
): boolean {
  if (camp.state !== 'active') return false;
  const aliveBandits = getBanditsOfCamp(world, camp.id, true);
  if (aliveBandits.length === 0) return false;
  if (
    aliveBandits.some(
      (b) =>
        b.banditState === 'fighting' ||
        b.banditState === 'extorting' ||
        b.action === 'defending' ||
        b.action === 'fleeing'
    )
  ) {
    return false;
  }
  if (hasNonBanditNearPoint(world, camp.centerX, camp.centerY, BANDIT_RELOCATE_WITNESS_RADIUS)) {
    return false;
  }

  let nextSite: ReturnType<typeof findDryBanditCampSite> = null;
  for (let i = 0; i < 4; i++) {
    const cand = findDryBanditCampSite(world, rng, {
      avoidChunk: { col: camp.chunkCol, row: camp.chunkRow },
      excludeCampId: camp.id,
      requireNoWitnessRadius: BANDIT_RELOCATE_WITNESS_RADIUS,
    });
    if (!cand) break;
    if (cand.col !== camp.chunkCol || cand.row !== camp.chunkRow) {
      nextSite = cand;
      break;
    }
    if (!nextSite) nextSite = cand;
  }
  if (!nextSite) return false;

  camp.centerX = nextSite.x;
  camp.centerY = nextSite.y;
  camp.chunkCol = nextSite.col;
  camp.chunkRow = nextSite.row;
  camp.biomeTheme = nextSite.biomeTheme;
  camp.anchorChunkKey = `${nextSite.col},${nextSite.row}`;
  camp.lastMigrationDay = world.time.totalDays;
  const prevCampFood = camp.food ?? 0;
  camp.food = Math.max(prevCampFood, 2);
  if (camp.food > prevCampFood) {
    recordLedgerFlow('food', 'created', 'external', 'camp_stock', camp.food - prevCampFood, 'bandit_camp_migrate_floor', {
      campId: camp.id,
      time: world.time,
    });
  }

  // Move apenas tendas improvisadas existentes (`bandit_tent`), nunca estruturas permanentes
  const tents = world.structures.filter((s) => s.kind === 'bandit_tent' && s.villageId === camp.id);
  if (tents[0]) {
    tents[0].x = nextSite.x;
    tents[0].y = nextSite.y;
  }
  if (tents[1]) {
    const otherStructures = world.structures.filter((s) => s.id !== tents[1].id);
    const candidateOffsets: ReadonlyArray<[number, number]> = [
      [88, 30],
      [-76, 22],
      [76, -30],
      [-76, -30],
      [0, 82],
      [0, -82],
    ];
    let placedTent2 = false;
    for (const [ox, oy] of candidateOffsets) {
      const cx = nextSite.x + ox;
      const cy = nextSite.y + oy;
      if (
        !isPointInWater(cx, cy, world.map, 45) &&
        !overlapsBuiltObjects(cx, cy, 'bandit_tent', otherStructures, world.farmPlots)
      ) {
        clearNaturalObstaclesInFootprint(world, cx, cy, 'bandit_tent');
        tents[1].x = cx;
        tents[1].y = cy;
        placedTent2 = true;
        break;
      }
    }
    if (!placedTent2) {
      // Remove 2ª tenda se nenhum ponto seco e livre existir no novo pouso
      world.structures = world.structures.filter((s) => s.id !== tents[1].id);
      camp.tentIds = camp.tentIds.filter((id) => id !== tents[1].id);
    }
  }

  for (let i = 0; i < aliveBandits.length; i++) {
    const b = aliveBandits[i];
    const ang = (i / Math.max(1, aliveBandits.length)) * Math.PI * 2;
    b.x = Math.round(nextSite.x + Math.cos(ang) * 46);
    b.y = Math.round(nextSite.y + Math.sin(ang) * 32);
    b.targetPos = null;
    b.targetId = null;
    b.banditState = 'patrolling';
    b.action = 'wandering';
    b.actionLabel = 'Montando acampamento nômade';
    b.thought = 'Esse trecho secou — levantando acampamento para terras novas!';
    if (i === 0) {
      b.speech = {
        text: 'Levantem as tendas! Vamos montar pouso noutro trecho.',
        timer: 3.8,
        priority: 5,
      };
    }
  }

  emitEvent?.('social', `O bando nômade do ${camp.name} levantou tendas e mudou de região.`, {
    x: nextSite.x,
    y: nextSite.y,
  });
  return true;
}

/**
 * Drop ao derrotar bandido por humano/caravana: gera loot_pouch com moedas e ~15% de chance de Mapa Rasgado.
 * Idempotente por flag persistida no agente (`lootDroppedOnDeath`) e no acampamento (sobrevive a save/reload),
 * sem `Set` em RAM, e limpa o acampamento caso este fosse o último salteador vivo.
 */
export function handleBanditDefeatedByHuman(
  world: WorldState,
  bandit: Agent,
  rng: () => number,
  forceTornMap = false,
  emitEvent?: (type: 'raid' | 'death' | 'social', message: string, target?: { x: number; y: number }) => void
): void {
  const campForGuard =
    bandit.banditCampId && Array.isArray(world.banditCamps)
      ? world.banditCamps.find((c) => c.id === bandit.banditCampId) ?? null
      : null;
  if (!forceTornMap) {
    if (bandit.lootDroppedOnDeath) {
      return;
    }
    if (campForGuard?.defeatedBanditIds?.includes(bandit.id)) {
      bandit.lootDroppedOnDeath = true;
      return;
    }
  }
  bandit.lootDroppedOnDeath = true;
  if (campForGuard) {
    if (!Array.isArray(campForGuard.defeatedBanditIds)) {
      campForGuard.defeatedBanditIds = [];
    }
    if (!campForGuard.defeatedBanditIds.includes(bandit.id)) {
      campForGuard.defeatedBanditIds.push(bandit.id);
    }
    if (bandit.banditRole === 'leader') {
      campForGuard.lastLeaderDeathDay = world.time.totalDays;
    }
  }

  const dropTornMap = forceTornMap || rng() < BANDIT_TORN_MAP_DROP_CHANCE;
  const coins = Math.max(3, Math.round(bandit.coins * 0.8 + 4));
  const pouch = spawnLootPouch(world, {
    x: bandit.x,
    y: bandit.y,
    coins,
    rarity: dropTornMap ? 'Raro' : 'Comum',
    isHighRarity: dropTornMap,
    sourceName: bandit.name,
    expireDays: 3,
  });
  if (dropTornMap) {
    pouch.tornMap = true;
  }

  // Se era o último bandido vivo do acampamento, desmantela o acampamento imediatamente
  if (bandit.banditCampId && Array.isArray(world.banditCamps)) {
    const camp = world.banditCamps.find((c) => c.id === bandit.banditCampId && c.state === 'active');
    if (camp) {
      const remaining = getBanditsOfCamp(world, camp.id, true);
      if (remaining.length === 0) {
        camp.state = 'destroyed';
        camp.destroyedDay = world.time.totalDays;
        world.lastBanditRespawnDay = world.time.totalDays;
        world.structures = world.structures.filter(
          (s) => !(s.kind === 'bandit_tent' && s.villageId === camp.id)
        );
        emitEvent?.('raid', `O ${camp.name} foi desmantelado após a queda de seus salteadores!`, {
          x: camp.centerX,
          y: camp.centerY,
        });
      }
    }
  }
}

/**
 * Revela um setor periférico não explorado usando um Mapa Rasgado.
 */
export function revealSectorWithTornMap(world: WorldState, rng: () => number): boolean {
  return revealRandomFogSector(world, rng, MOUNTAIN_BAND_Y + 180, 460);
}

/**
 * Avalia se um bandido deve entrar em recuo tático (perda >= 50% do bando).
 */
export function shouldBanditRetreat(world: WorldState, bandit: Agent): boolean {
  if (shouldNemesisRetreatEarly(world, bandit)) return true;
  const nearbyAllies = world.agents.filter(
    (other) =>
      other.id !== bandit.id &&
      other.alive &&
      other.species === 'bandit' &&
      other.banditState !== 'retreating' &&
      Math.hypot(other.x - bandit.x, other.y - bandit.y) <= 170
  ).length;
  const nearbyEnemies = world.agents.filter(
    (other) =>
      other.alive &&
      !other.unconscious &&
      !other.isInsideHouse &&
      !other.inDungeonId &&
      (other.species === 'human' || other.species === 'goblin') &&
      Math.hypot(other.x - bandit.x, other.y - bandit.y) <= 175
  ).length;
  if (shouldFactionPersonalityRetreat(world, bandit, nearbyEnemies, nearbyAllies)) {
    return true;
  }
  const hpThreshold = getFactionRetreatHpRatio(bandit);
  if (!bandit.banditCampId) return bandit.hp <= bandit.maxHp * hpThreshold;
  const camp = (world.banditCamps ?? []).find((c) => c.id === bandit.banditCampId);
  const aliveCount = getBanditsOfCamp(world, bandit.banditCampId, true).length;
  const baseline = Math.max(2, camp?.initialBandSize ?? BANDIT_INITIAL_MIN);
  return aliveCount <= Math.floor(baseline * 0.5) || bandit.hp <= bandit.maxHp * hpThreshold;
}

/**
 * Tenta extorquir pedágio de um humano isolado antes de escalar para combate mortal.
 * Retorna 'paid' se pagou e evitou combate, 'fight' se recusou/sem moedas/em vantagem.
 */
export function attemptBanditExtortion(
  world: WorldState,
  bandit: Agent,
  victim: Agent,
  camp: BanditCamp | null
): 'paid' | 'fight' {
  // Revalida elegibilidade física e distância antes de cobrar moedas
  if (
    !victim.alive ||
    victim.unconscious ||
    victim.species !== 'human' ||
    victim.lifeStage === 'child' ||
    victim.lifeStage === 'youth' ||
    victim.isInsideHouse ||
    victim.captiveInStructureId ||
    victim.action === 'captive' ||
    victim.inDungeonId ||
    Math.hypot(victim.x - bandit.x, victim.y - bandit.y) > BANDIT_AGGRO_RADIUS
  ) {
    return 'fight';
  }
  const nearbyArmedDefenders = world.agents.filter(
    (a) =>
      a.alive &&
      !a.unconscious &&
      a.id !== victim.id &&
      a.species === 'human' &&
      a.lifeStage !== 'child' &&
      a.lifeStage !== 'youth' &&
      a.personality !== 'Pacífico' &&
      !a.isInsideHouse &&
      !a.captiveInStructureId &&
      a.action !== 'captive' &&
      !a.inDungeonId &&
      a.needs.health > 40 &&
      Math.hypot(a.x - victim.x, a.y - victim.y) <= 180
  );
  const nearbyBandits = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'bandit' &&
      a.banditState !== 'retreating' &&
      Math.hypot(a.x - bandit.x, a.y - bandit.y) <= 220
  );
  const storytellerId = world.storytellerId;
  const villageOutgunsBandits =
    nearbyArmedDefenders.length >= Math.max(2, nearbyBandits.length + 1);
  // Humanos em escolta ou claramente mais fortes recusam pagar (salvo Vale Sereno com moedas)
  if (victim.partyId || (villageOutgunsBandits && storytellerId !== 'serene')) {
    return 'fight';
  }
  const toll = Math.min(victim.coins, BANDIT_EXTORT_TOLL_BASE);
  if (toll >= 3) {
    victim.coins -= toll;
    bandit.coins += toll;
    if (camp) {
      camp.plunder += toll;
      camp.lastExtortDay = world.time.totalDays;
      recordLedgerFlow('plunder', 'created', 'external', 'camp_stock', toll, 'bandit_extort_toll', {
        campId: camp.id,
        entityId: bandit.id,
        time: world.time,
      });
    }
    bandit.banditExtortCooldownUntilDay = world.time.totalDays + 1;
    bandit.banditState = 'retreating';
    bandit.action = 'retreating';
    bandit.actionLabel = 'Recuando com o pedágio';
    clearBanditTransientState(bandit);
    victim.speech = { text: 'Levem as moedas e vão embora!', timer: 3.5, priority: 5 };
    bandit.speech = { text: 'Pedágio pago! Estamos saindo.', timer: 3.5, priority: 4 };
    bandit.thought = `Conseguiu ${toll} moedas de pedágio de ${victim.name}.`;
    victim.thought = `Pagou ${toll} moedas de pedágio para evitar um massacre.`;
    world.pendingCombatTexts?.push({
      id: world.nextId++,
      x: victim.x,
      y: victim.y - 24,
      text: `-${toll}m Pedágio`,
      outcome: 'hit',
      targetAgentId: victim.id,
    });
    return 'paid';
  }
  return 'fight';
}

/**
 * Abre janela explícita de negociação de pedágio (`banditState: 'extorting'`, ~4s).
 * Durante a janela, a defesa fica em alerta mas NÃO ataca prematuramente.
 */
export function startBanditExtortionWindow(
  world: WorldState,
  bandit: Agent,
  victim: Agent,
  durationSec = BANDIT_EXTORT_WINDOW_SEC
): void {
  const nowSec = world.elapsedRealSeconds ?? 0;
  const demandedToll = BANDIT_EXTORT_TOLL_BASE;
  bandit.banditState = 'extorting';
  bandit.action = 'wandering';
  bandit.actionLabel = 'Cobrando pedágio';
  bandit.facing = victim.x >= bandit.x ? 1 : -1;
  bandit.speech = {
    text: `Alto! Paguem ${demandedToll} moedas de pedágio!`,
    timer: Math.min(4.2, durationSec + 0.2),
    priority: 7,
  };
  bandit.thought = `Exigindo pedágio de ${victim.name}.`;
  extortSessionByBandit.set(bandit, {
    targetId: victim.id,
    expiresAtSec: nowSec + Math.max(3, Math.min(5, durationSec)),
    startHp: bandit.hp,
    demandedToll,
  });
}

/**
 * Tenta interceptar a Caravana com extorsão/emboscada de patrulha real de Bandidos.
 */
export function tryBanditAmbushCaravan(
  world: WorldState,
  caravanX: number,
  caravanY: number
): { bandits: Agent[]; demandedToll: number; paid: boolean } | null {
  if (!getWorldRules(world).banditsEnabled) return null;
  const activeCamps = getActiveBanditCamps(world);
  if (activeCamps.length === 0) return null;

  const nearbyBandits = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'bandit' &&
      !isNemesisHidden(a, world) &&
      a.banditState !== 'retreating' &&
      Math.hypot(a.x - caravanX, a.y - caravanY) <= 580
  );
  const chosen =
    nearbyBandits.length > 0
      ? nearbyBandits.slice(0, 3)
      : getBanditsOfCamp(world, activeCamps[0].id, true)
          .filter((a) => !isNemesisHidden(a, world))
          .slice(0, 2);

  if (chosen.length === 0) return null;

  const caravan = world.merchantCaravan;
  // Move patrulha para perto da Caravana em terra seca e limpa estados transitórios
  for (let i = 0; i < chosen.length; i++) {
    const b = chosen[i];
    const baseAngle = (i / Math.max(1, chosen.length)) * Math.PI * 2;
    let tx = Math.round(caravanX + Math.cos(baseAngle) * 72);
    let ty = Math.round(caravanY + Math.sin(baseAngle) * 48);
    if (isPointInWater(tx, ty, world.map, 16)) {
      let placed = false;
      for (let k = 1; k <= 8; k++) {
        const ang = baseAngle + (k * Math.PI) / 4;
        const cx = Math.round(caravanX + Math.cos(ang) * 72);
        const cy = Math.round(caravanY + Math.sin(ang) * 48);
        if (!isPointInWater(cx, cy, world.map, 16)) {
          tx = cx;
          ty = cy;
          placed = true;
          break;
        }
      }
      if (!placed) {
        tx = Math.round(caravanX);
        ty = Math.round(caravanY);
      }
    }
    b.isInsideHouse = false;
    b.activeCamp = null;
    b.x = tx;
    b.y = ty;
    b.banditState = 'extorting';
    b.action = 'raiding';
    b.actionLabel = 'Interceptando Caravana';
    b.speech = { text: 'Alto! Pedágio da estrada!', timer: 4, priority: 3 };
  }

  const demandedToll = 12;
  // Se não houver escolta e a caravana tiver moedas, conclui o pedágio pacificamente
  if (caravan && !caravan.escortPartyId && caravan.coins >= demandedToll) {
    caravan.coins -= demandedToll;
    chosen[0].coins += demandedToll;
    const camp = (world.banditCamps ?? []).find((c) => c.id === chosen[0].banditCampId);
    if (camp) {
      camp.plunder += demandedToll;
      camp.lastExtortDay = world.time.totalDays;
      recordLedgerFlow('plunder', 'created', 'external', 'camp_stock', demandedToll, 'bandit_caravan_toll', {
        campId: camp.id,
        entityId: chosen[0].id,
        time: world.time,
      });
    }
    recordNemesisDeed(
      world,
      chosen[0],
      'caravan_raid',
      `Extorquiu ${demandedToll} moedas da Caravana Comercial na estrada`,
      createRng(world.seed + world.time.totalDays * 41 + world.nextId)
    );
    for (const b of chosen) {
      b.banditExtortCooldownUntilDay = world.time.totalDays + 1;
      b.banditState = 'retreating';
      b.action = 'retreating';
      b.actionLabel = 'Recuando com o pedágio';
      b.speech = { text: 'Pedágio da estrada pago! Sigam viagem.', timer: 3.6, priority: 4 };
      clearBanditTransientState(b);
    }
    return { bandits: chosen, demandedToll, paid: true };
  }
  // Com escolta ou sem moedas suficientes: emboscada hostil imediata
  for (const b of chosen) {
    b.banditState = 'fighting';
    b.action = 'raiding';
    b.actionLabel = 'Emboscar caravana';
    b.speech = { text: 'Então vamos tomar à força!', timer: 3.4, priority: 6 };
  }
  return { bandits: chosen, demandedToll, paid: false };
}

function moveBanditToward(world: WorldState, bandit: Agent, tx: number, ty: number, speed: number, dt: number): void {
  const dist = Math.hypot(tx - bandit.x, ty - bandit.y);
  if (dist <= 4) {
    bandit.vx = 0;
    bandit.vy = 0;
    return;
  }
  moveEntityTowardWithBridge(
    bandit,
    tx,
    ty,
    speed * getNemesisSpeedMultiplier(bandit),
    dt,
    world
  );
}

function maybeEmitBanditFlavorSpeech(
  world: WorldState,
  bandit: Agent,
  mode: 'forage' | 'rest' | 'patrol'
): void {
  if (bandit.speech && bandit.speech.timer > 0) return;
  if ((bandit.speechCooldown ?? 0) > 0) return;
  const subRng = createRng(
    (world.seed ^
      (bandit.id.length * 2654435761) ^
      Math.floor((world.elapsedRealSeconds ?? 0) * 10) ^
      Math.floor(world.time.totalDays * 131)) >>>
      0
  );
  if (subRng() > 0.22) {
    bandit.speechCooldown = 4.5 + subRng() * 4;
    return;
  }
  const pool =
    mode === 'forage'
      ? [
          'Hora de caçar algo antes que a noite aperte.',
          'Frutas e carne garantem mais um dia na estrada.',
        ]
      : mode === 'rest'
        ? [
            'Fogueira baixa, turno curto. Olhos abertos.',
            'Descansar perto da tenda antes da próxima ronda.',
          ]
        : [
            'Olhos na estrada — o ouro não anda sozinho.',
            'Território nosso enquanto durar a lua.',
          ];
  bandit.speech = {
    text: pool[Math.floor(subRng() * pool.length)],
    timer: 3.6,
    priority: 3,
  };
  bandit.speechCooldown = 14 + subRng() * 12;
}

/**
 * Passo de IA da Facção Bandidos dentro de `stepWorld`.
 * - Mantém ciclo real de sobrevivência nômade (fome, energia, coleta/caça, descanso na fogueira) mesmo distante no 5×5.
 * - Patrulha perto do acampamento ou estrada comercial.
 * - Exige pedágio de humanos isolados antes de atacar.
 * - Recua taticamente para o acampamento ao perder >= 50% do bando.
 * - Entra em escaramuça contra goblins/hobgoblins SEM dropar loot_pouch em NPC-vs-NPC.
 */
export function stepBanditWorld(
  world: WorldState,
  dt: number,
  rng: () => number,
  emitEvent?: (type: 'raid' | 'death' | 'social', message: string, target?: { x: number; y: number }) => void,
  onHumanDamaged?: (victim: Agent, attacker: Agent) => void
): void {
  if (!getWorldRules(world).banditsEnabled) return;
  const activeBandits = world.agents.filter(
    (a) => a.alive && a.species === 'bandit' && !isNemesisHidden(a, world)
  );
  if (activeBandits.length === 0) return;

  const nowSec = world.elapsedRealSeconds ?? 0;

  for (const bandit of activeBandits) {
    bandit.vx = 0;
    bandit.vy = 0;
    if ((bandit.combatCooldown ?? 0) > 0) {
      bandit.combatCooldown = Math.max(0, (bandit.combatCooldown ?? 0) - dt);
    }
    tickRangedShotMovePause(bandit, dt);
    tickWarriorChargeCooldown(bandit, dt);
    if (bandit.speech) {
      bandit.speech.timer -= dt;
      if (bandit.speech.timer <= 0) bandit.speech = null;
    }
    if ((bandit.speechCooldown ?? 0) > 0) {
      bandit.speechCooldown = Math.max(0, (bandit.speechCooldown ?? 0) - dt);
    }
    const camp = (world.banditCamps ?? []).find((c) => c.id === bandit.banditCampId) ?? null;

    // Metabolismo nômade contínuo (nunca hiberna mesmo em chunks fora da tela)
    const isActiveFight = bandit.banditState === 'fighting' || bandit.banditState === 'extorting';
    bandit.needs.hunger = Math.min(100, bandit.needs.hunger + (isActiveFight ? 0.55 : 0.34) * dt);
    if (bandit.action === 'resting') {
      bandit.needs.energy = Math.min(100, bandit.needs.energy + 5.2 * dt);
      if (bandit.hp < bandit.maxHp) {
        bandit.hp = Math.min(bandit.maxHp, bandit.hp + 0.6 * dt);
      }
    } else {
      bandit.needs.energy = Math.max(5, bandit.needs.energy - (isActiveFight ? 0.45 : 0.24) * dt);
    }
    syncAgentHealthPct(bandit);

    // Alimentação automática da reserva pessoal ou do estoque da fogueira do acampamento
    if (bandit.needs.hunger >= 55) {
      if ((bandit.carryingFood ?? 0) >= 1) {
        bandit.carryingFood -= 1;
        recordLedgerFlow('food', 'consumed', 'agent_carry', 'external', 1, 'bandit_eat_carry', {
          entityId: bandit.id,
          campId: camp?.id,
          time: world.time,
        });
        bandit.needs.hunger = Math.max(0, bandit.needs.hunger - 48);
      } else if (camp && (camp.food ?? 0) >= 1) {
        camp.food = (camp.food ?? 0) - 1;
        recordLedgerFlow('food', 'consumed', 'camp_stock', 'external', 1, 'bandit_eat_camp', {
          entityId: bandit.id,
          campId: camp.id,
          time: world.time,
        });
        bandit.needs.hunger = Math.max(0, bandit.needs.hunger - 48);
        bandit.thought = 'Comendo provisões do acampamento.';
      }
    }

    const whisperOv = getActiveWhisperOverride(bandit, world);

    // 0. Janela explícita de negociação de pedágio ('extorting'): segura combate até decisão
    if (bandit.banditState === 'extorting') {
      if (whisperOv?.kind === 'repel' || whisperOv?.kind === 'enrage') {
        extortSessionByBandit.delete(bandit);
        bandit.banditState = whisperOv.kind === 'enrage' ? 'fighting' : 'patrolling';
      } else {
      let session = extortSessionByBandit.get(bandit);
      if (!session) {
        const nearbyVictim = world.agents.find(
          (a) =>
            a.alive &&
            !a.unconscious &&
            a.species === 'human' &&
            a.lifeStage !== 'child' &&
            a.lifeStage !== 'youth' &&
            !a.isInsideHouse &&
            !a.captiveInStructureId &&
            a.action !== 'captive' &&
            !a.inDungeonId &&
            Math.hypot(a.x - bandit.x, a.y - bandit.y) <= BANDIT_AGGRO_RADIUS
        );
        if (!nearbyVictim) {
          bandit.banditState = 'patrolling';
          bandit.action = 'wandering';
          continue;
        }
        startBanditExtortionWindow(world, bandit, nearbyVictim, BANDIT_EXTORT_WINDOW_SEC);
        session = extortSessionByBandit.get(bandit)!;
      }

      const victim = world.agents.find(
        (a) =>
          a.id === session!.targetId &&
          a.alive &&
          !a.unconscious &&
          a.lifeStage !== 'child' &&
          a.lifeStage !== 'youth' &&
          !a.isInsideHouse &&
          !a.captiveInStructureId &&
          a.action !== 'captive' &&
          !a.inDungeonId &&
          Math.hypot(a.x - bandit.x, a.y - bandit.y) <= BANDIT_AGGRO_RADIUS
      );
      if (!victim) {
        extortSessionByBandit.delete(bandit);
        bandit.banditState = 'patrolling';
        bandit.action = 'wandering';
        continue;
      }
      bandit.facing = victim.x >= bandit.x ? 1 : -1;
      bandit.action = 'wandering';
      bandit.actionLabel = 'Aguardando pedágio';

      // Se o bandido for atacado durante a cobrança, rompe negociação e parte para o combate
      if (bandit.hp < session.startHp) {
        extortSessionByBandit.delete(bandit);
        bandit.banditState = 'fighting';
        bandit.action = 'raiding';
        bandit.actionLabel = 'Em combate';
        continue;
      }

      // Fim da janela: resolve explicitamente Pagar vs. Recusar
      if (nowSec >= session.expiresAtSec) {
        const result = attemptBanditExtortion(world, bandit, victim, camp);
        extortSessionByBandit.delete(bandit);
        if (result === 'paid') {
          bandit.banditState = 'retreating';
          bandit.action = 'retreating';
          bandit.actionLabel = 'Recuando com o pedágio';
          emitEvent?.('social', `${victim.name} pagou pedágio ao bando de ${bandit.name}, que se afastou.`, {
            x: bandit.x,
            y: bandit.y,
          });
        } else {
          bandit.banditState = 'fighting';
          bandit.action = 'raiding';
          bandit.actionLabel = 'Em combate';
          victim.speech = {
            text: 'Não pagamos nada a salteadores!',
            timer: 3.6,
            priority: 8,
          };
          bandit.speech = {
            text: 'Então será à força!',
            timer: 3.2,
            priority: 7,
          };
        }
      }
      continue;
      }
    }

    // 1. Checagem de recuo tático (perdeu >= 50% do bando, HP crítico ou já em retirada)
    if (bandit.banditState === 'retreating' || shouldBanditRetreat(world, bandit)) {
      bandit.banditState = 'retreating';
      bandit.action = 'retreating';
      bandit.actionLabel = 'Recuando ao acampamento';
      clearBanditTransientState(bandit);
      if (camp) {
        const distCamp = Math.hypot(camp.centerX - bandit.x, camp.centerY - bandit.y);
        if (distCamp <= 68 && !shouldBanditRetreat(world, bandit)) {
          bandit.banditState = 'patrolling';
          bandit.action = 'wandering';
          bandit.actionLabel = 'Patrulhando a área';
        } else {
          moveBanditToward(world, bandit, camp.centerX, camp.centerY, 54, dt);
        }
      } else {
        const village = getAgentVillage(world, bandit);
        const awayX = bandit.x + (bandit.x - (village?.centerX ?? world.map.width / 2));
        const awayY = bandit.y + (bandit.y - (village?.centerY ?? world.map.height / 2));
        moveBanditToward(world, bandit, awayX, awayY, 54, dt);
      }
      continue;
    }

    // v0.41.2: Override tático individual temporário do Sussurro Universal (sempre abaixo de recuo natural do bando)
    if (whisperOv?.kind === 'repel') {
      bandit.action = 'retreating';
      bandit.actionLabel = 'Abalado pelo sussurro';
      let awayX = whisperOv.anchorX;
      let awayY = whisperOv.anchorY;
      let nearestHumanDist = 360;
      for (const other of world.agents) {
        if (!other.alive || other.unconscious || other.inDungeonId || other.species !== 'human') continue;
        const d = Math.hypot(other.x - bandit.x, other.y - bandit.y);
        if (d < nearestHumanDist) {
          nearestHumanDist = d;
          awayX = other.x;
          awayY = other.y;
        }
      }
      const step = computeSafeRepelStep(world, bandit.x, bandit.y, awayX, awayY, 56 * Math.min(0.25, dt), {
        waterMargin: 20,
      });
      if (step) {
        bandit.x = step.x;
        bandit.y = step.y;
        if (Math.abs(step.dx) > 0.5) bandit.facing = step.dx >= 0 ? 1 : -1;
      } else {
        bandit.vx = 0;
        bandit.vy = 0;
      }
      continue;
    }

    // 2. Procura alvo próximo: humano adulto consciente (extorsão/combate) ou goblin (escaramuça NPC-vs-NPC)
    const personalityAggroDelta =
      bandit.factionPersonality === 'bloodthirsty'
        ? 45
        : bandit.factionPersonality === 'ambitious'
          ? 20
          : bandit.factionPersonality === 'cowardly'
            ? -20
            : 0;
    const maxBanditAggroRadius =
      BANDIT_AGGRO_RADIUS +
      personalityAggroDelta +
      (whisperOv?.kind === 'enrage' ? 120 : whisperOv?.kind === 'alert_taunt' ? 60 : 0);
    let nearestTarget: Agent | null = null;
    let nearestDist = maxBanditAggroRadius;
    let bestTargetScore = Number.POSITIVE_INFINITY;
    for (const other of world.agents) {
      if (!other.alive || other.unconscious || other.id === bandit.id || other.species === 'bandit') continue;
      if (other.isInsideHouse || other.action === 'captive' || other.inDungeonId) continue;
      if (other.species === 'human' && (other.lifeStage === 'child' || other.lifeStage === 'youth')) continue;
      const d = Math.hypot(other.x - bandit.x, other.y - bandit.y);
      if (d >= maxBanditAggroRadius) continue;
      let score = d;
      if (bandit.factionPersonality === 'cunning') {
        const hasTargetSupport = world.agents.some(
          (ally) =>
            ally.alive &&
            !ally.unconscious &&
            ally.id !== other.id &&
            ally.species === other.species &&
            !ally.isInsideHouse &&
            !ally.inDungeonId &&
            Math.hypot(ally.x - other.x, ally.y - other.y) <= 150
        );
        if (!hasTargetSupport) score -= 55;
      } else if (bandit.factionPersonality === 'ambitious' && (other.guildMember || other.councilRole)) {
        score -= 35;
      }
      if (score < bestTargetScore) {
        bestTargetScore = score;
        nearestDist = d;
        nearestTarget = other;
      }
    }

    if (!nearestTarget && whisperOv?.kind === 'alert_taunt') {
      bandit.action = 'wandering';
      bandit.actionLabel = 'Em alerta pelo sussurro';
      const dxA = whisperOv.anchorX - bandit.x;
      if (Math.abs(dxA) > 2) bandit.facing = dxA >= 0 ? 1 : -1;
      bandit.vx = 0;
      bandit.vy = 0;
      continue;
    }

    if (nearestTarget) {
      const range = bandit.banditRole === 'archer' ? BANDIT_ARCHER_RANGE : BANDIT_ATTACK_RANGE;
      let alreadyFightingGoblin = false;
      if (bandit.banditState === 'fighting') {
        for (let i = 0; i < world.agents.length; i++) {
          const g = world.agents[i];
          if (
            g.alive &&
            !g.unconscious &&
            g.species === 'goblin' &&
            !g.isInsideHouse &&
            Math.hypot(g.x - bandit.x, g.y - bandit.y) <= BANDIT_AGGRO_RADIUS
          ) {
            alreadyFightingGoblin = true;
            break;
          }
        }
      }
      // Extorsão apenas em humanos (fora de cooldown, fora de briga ativa contra goblins e fora de enrage)
      if (
        whisperOv?.kind !== 'enrage' &&
        nearestTarget.species === 'human' &&
        nearestDist <= BANDIT_EXTORT_RADIUS &&
        (bandit.banditExtortCooldownUntilDay ?? 0) <= world.time.totalDays &&
        bandit.banditState !== 'fighting' &&
        !alreadyFightingGoblin
      ) {
        startBanditExtortionWindow(world, bandit, nearestTarget, BANDIT_EXTORT_WINDOW_SEC);
        continue;
      }

      // Em combate contra humanos, avalia desvantagem numérica isolada ou empate prolongado
      if (nearestTarget.species === 'human' && bandit.banditState === 'fighting') {
        let nearbyBanditAllies = 0;
        for (let i = 0; i < activeBandits.length; i++) {
          const b = activeBandits[i];
          if (
            b.id !== bandit.id &&
            b.banditState !== 'retreating' &&
            Math.hypot(b.x - bandit.x, b.y - bandit.y) <= 150
          ) {
            nearbyBanditAllies++;
          }
        }
        let nearbyHostileHumans = 0;
        for (let i = 0; i < world.agents.length; i++) {
          const h = world.agents[i];
          if (
            h.alive &&
            !h.unconscious &&
            h.species === 'human' &&
            h.lifeStage !== 'child' &&
            h.lifeStage !== 'youth' &&
            !h.isInsideHouse &&
            !h.captiveInStructureId &&
            h.action !== 'captive' &&
            !h.inDungeonId &&
            h.personality !== 'Pacífico' &&
            Math.hypot(h.x - bandit.x, h.y - bandit.y) <= 140
          ) {
            nearbyHostileHumans++;
          }
        }

        let stalemate = stalemateByBandit.get(bandit);
        if (!stalemate || stalemate.targetId !== nearestTarget.id) {
          stalemate = {
            targetId: nearestTarget.id,
            lastSelfHp: bandit.hp,
            lastTargetHp: nearestTarget.hp,
            lastChangeSec: nowSec,
          };
          stalemateByBandit.set(bandit, stalemate);
        } else if (
          Math.abs(bandit.hp - stalemate.lastSelfHp) >= 1 ||
          Math.abs(nearestTarget.hp - stalemate.lastTargetHp) >= 1
        ) {
          stalemate.lastSelfHp = bandit.hp;
          stalemate.lastTargetHp = nearestTarget.hp;
          stalemate.lastChangeSec = nowSec;
        }

        const outnumberedHpRatio =
          bandit.factionPersonality === 'cowardly'
            ? 0.85
            : bandit.factionPersonality === 'cunning'
              ? 0.78
              : bandit.factionPersonality === 'bloodthirsty'
                ? 0.4
                : 0.72;
        const isOutnumberedAndHurt =
          nearbyBanditAllies === 0 &&
          nearbyHostileHumans >= 2 &&
          bandit.hp <= bandit.maxHp * outnumberedHpRatio;
        const isProlongedStalemate =
          nowSec - stalemate.lastChangeSec >= BANDIT_STALEMATE_RETREAT_SEC;

        if (isOutnumberedAndHurt || isProlongedStalemate) {
          bandit.banditState = 'retreating';
          bandit.action = 'retreating';
          bandit.actionLabel = 'Recuando da desvantagem';
          bandit.speech = { text: 'Não compensa! Recuem!', timer: 3.0, priority: 6 };
          clearBanditTransientState(bandit);
          continue;
        }
      }

      const isArcher = bandit.banditRole === 'archer';
      const archerStance = isArcher
        ? resolveArcherWeaponStance(bandit, world, { extraTarget: nearestTarget })
        : 'bow';
      const useDagger = isArcher && archerStance === 'dagger';
      const effectiveBanditRange = useDagger ? BANDIT_ATTACK_RANGE : range;

      const handleBanditHitHuman =
        onHumanDamaged ??
        (defaultBanditHumanDamagedHandler
          ? (victim: Agent, attacker: Agent) =>
              defaultBanditHumanDamagedHandler!(world, victim, attacker, rng)
          : undefined);
      const forwardedEmit = emitEvent
        ? (
            type: string,
            message: string,
            target?: { x: number; y: number }
          ) => {
            if (type === 'raid' || type === 'death' || type === 'social') {
              emitEvent(type, message, target);
            }
          }
        : undefined;

      if (isArcher && !useDagger) {
        bandit.action = 'raiding';
        const moveState = stepRangedKiting(
          bandit,
          nearestTarget.x,
          nearestTarget.y,
          effectiveBanditRange,
          dt,
          world,
          {
            kiteDist: GOBLIN_ARCHER_KITE_DISTANCE,
            kiteSpeed: 48,
            chaseSpeed: 46,
          }
        );
        bandit.actionLabel =
          moveState === 'kiting'
            ? 'Recuando e disparando'
            : nearestTarget.species === 'goblin'
              ? 'Enfrentando goblins'
              : 'Em combate';
        if (
          (moveState === 'hold' || moveState === 'kiting' || moveState === 'paused') &&
          (bandit.combatCooldown ?? 0) <= 0
        ) {
          bandit.combatCooldown = 1.25;
          bandit.actionProgress += dt * 5.2;
          const combatRes = resolveAgentVsAgentAttack(
            bandit,
            nearestTarget,
            world,
            rng,
            {
              isRanged: true,
              onHumanDamaged: handleBanditHitHuman,
              onHumanKilled: (victim, killer) => {
                const stolen = Math.min(victim.coins, 8);
                victim.coins -= stolen;
                killer.coins += stolen;
                if (camp && stolen > 0) {
                  camp.plunder += stolen;
                  recordLedgerFlow('plunder', 'created', 'external', 'camp_stock', stolen, 'bandit_kill_loot', {
                    campId: camp.id,
                    entityId: killer.id,
                    time: world.time,
                  });
                }
                updateVillageProfessions(world);
              },
            },
            forwardedEmit
          );
          if (combatRes.died) {
            bandit.banditState = 'patrolling';
            clearBanditTransientState(bandit);
          }
        }
      } else if (nearestDist > effectiveBanditRange) {
        bandit.action = 'raiding';
        bandit.actionLabel = nearestTarget.species === 'goblin' ? 'Enfrentando goblins' : 'Perseguindo alvo';
        if (!isArcher && (bandit.banditRole === 'leader' || bandit.banditRole === 'raider')) {
          tryWarriorGapCloserCharge(bandit, nearestTarget, world, dt);
        }
        moveBanditToward(world, bandit, nearestTarget.x, nearestTarget.y, 46, dt);
      } else {
        bandit.facing = nearestTarget.x >= bandit.x ? 1 : -1;
        bandit.action = 'raiding';
        bandit.actionLabel = useDagger ? 'Esgrima defensiva (adaga)' : 'Em combate';
        bandit.actionProgress += dt * 5.2;
        if ((bandit.combatCooldown ?? 0) <= 0) {
          bandit.combatCooldown = bandit.banditRole === 'leader' ? 1.0 : 1.25;
          const combatRes = resolveAgentVsAgentAttack(
            bandit,
            nearestTarget,
            world,
            rng,
            {
              isRanged: false,
              implicitDagger: useDagger,
              onHumanDamaged: handleBanditHitHuman,
              onHumanKilled: (victim, killer) => {
                const stolen = Math.min(victim.coins, 8);
                victim.coins -= stolen;
                killer.coins += stolen;
                if (camp && stolen > 0) {
                  camp.plunder += stolen;
                  recordLedgerFlow('plunder', 'created', 'external', 'camp_stock', stolen, 'bandit_kill_loot', {
                    campId: camp.id,
                    entityId: killer.id,
                    time: world.time,
                  });
                }
                updateVillageProfessions(world);
              },
            },
            forwardedEmit
          );

          if (combatRes.died) {
            bandit.banditState = 'patrolling';
            clearBanditTransientState(bandit);
          }
        }
      }
      continue;
    }

    // 2b. Saque oportunista de bolsinhas no chão (<= 145px) sem interromper combate, extorsão ou fuga
    if (
      (!bandit.banditState || bandit.banditState === 'patrolling' || bandit.banditState === 'idle') &&
      bandit.action !== 'retreating' &&
      bandit.action !== 'fleeing' &&
      bandit.action !== 'defending' &&
      Array.isArray(world.lootPouches) &&
      world.lootPouches.length > 0
    ) {
      let nearestPouch: LootPouch | null = null;
      let bestPouchDist = BANDIT_LOOT_RADIUS;
      for (let i = 0; i < world.lootPouches.length; i++) {
        const p = world.lootPouches[i];
        if (isLootPouchMissionBlocked(p)) continue;
        const d = Math.hypot(p.x - bandit.x, p.y - bandit.y);
        if (d <= bestPouchDist) {
          bestPouchDist = d;
          nearestPouch = p;
        }
      }
      if (nearestPouch) {
        bandit.action = 'looting';
        bandit.actionLabel = 'Saqueando espólio';
        bandit.targetId = nearestPouch.id;
        bandit.targetPos = { x: nearestPouch.x, y: nearestPouch.y };
        moveBanditToward(world, bandit, nearestPouch.x, nearestPouch.y, 46, dt);
        const dPouch = Math.hypot(nearestPouch.x - bandit.x, nearestPouch.y - bandit.y);
        if (dPouch <= 28) {
          nearestPouch.claimed = true;
          const idx = world.lootPouches.indexOf(nearestPouch);
          if (idx >= 0) {
            world.lootPouches.splice(idx, 1);
            recordLedgerFlow('pouch_count', 'consumed', 'loot_pouch', 'external', 1, 'bandit_loot_pouch', {
              entityId: bandit.id,
              campId: camp?.id,
              time: world.time,
            });
          }
          const preserved = equipValuableLootOnNpc(bandit, nearestPouch);
          const coinsGain = Math.max(0, Math.floor(nearestPouch.coins ?? 0));
          const materialUnits = nearestPouch.materials
            ? Object.values(nearestPouch.materials).reduce(
                (acc, v) => acc + Math.max(0, v ?? 0),
                0
              )
            : 0;
          const commonCraftedPlunder =
            nearestPouch.craftedItem && !preserved.equippedCrafted
              ? Math.max(4, Math.round(nearestPouch.craftedItem.baseValue * 0.4))
              : 0;
          const extraPlunder =
            (nearestPouch.dungeonLoot ?? 0) * 3 + materialUnits + commonCraftedPlunder;
          const totalGain = coinsGain + extraPlunder;
          if (totalGain > 0) {
            bandit.coins += totalGain;
            // coinsGain é transferência pouch -> bandido (zero-net); apenas extraPlunder cria moedas novas.
            if (extraPlunder > 0) {
              recordCoinDelta('plunder_extortion_other', extraPlunder);
            }
            if (camp) {
              camp.plunder += totalGain;
              recordLedgerFlow('plunder', 'created', 'external', 'camp_stock', totalGain, 'bandit_pouch_plunder', {
                campId: camp.id,
                entityId: bandit.id,
                time: world.time,
              });
            }
          }
          bandit.action = 'wandering';
          bandit.targetId = null;
          bandit.targetPos = null;
          const preservedLabel = preserved.equippedCrafted?.name ?? preserved.equippedRelic?.name;
          if (preservedLabel) {
            recordNemesisDeed(
              world,
              bandit,
              'relic_loot',
              `Saqueou ${preservedLabel} nos caminhos da fronteira`,
              rng
            );
          }
          pushCombatTextCue(world, {
            x: nearestPouch.x,
            y: nearestPouch.y - 20,
            text: preservedLabel ? `Equipou ${preservedLabel}` : `+${Math.max(1, totalGain)} saque`,
            outcome: 'hit',
          });
        }
        continue;
      }
    }

    // 3. Sobrevivência nômade: forrageio/caça quando com fome e estoque baixo, ou descanso noturno junto à tenda
    const campFood = camp?.food ?? 0;
    if (bandit.needs.hunger >= 45 && campFood < 2) {
      const originX = camp?.centerX ?? bandit.x;
      const originY = camp?.centerY ?? bandit.y;
      let bestFoodNode: (typeof world.resources)[number] | null = null;
      let bestNodeDist = 720;
      for (const r of world.resources) {
        if ((r.kind !== 'berry_bush' && r.kind !== 'fruit_tree') || r.amount <= 0) continue;
        const d = Math.hypot(r.x - originX, r.y - originY);
        if (d < bestNodeDist) {
          bestNodeDist = d;
          bestFoodNode = r;
        }
      }
      const isBanditRanged = bandit.banditRole === 'archer';
      let bestPrey: (typeof world.animals)[number] | null = null;
      let bestPreyDist = 720;
      for (const ani of world.animals) {
        if (
          ani.state === 'dead' ||
          ani.health <= 0 ||
          ani.species === 'bear' ||
          ani.species === 'boar'
        ) {
          continue;
        }
        // Bandido corpo a corpo não persegue ave no ar
        if (isAnimalAirborne(ani) && !isBanditRanged) continue;
        const d = Math.hypot(ani.x - originX, ani.y - originY);
        if (d < bestPreyDist) {
          bestPreyDist = d;
          bestPrey = ani;
        }
      }

      if (bestFoodNode && (!bestPrey || bestNodeDist <= bestPreyDist)) {
        bandit.banditState = 'patrolling';
        bandit.action = 'foraging';
        bandit.actionLabel = 'Coletando comida na mata';
        bandit.thought = 'Colhendo frutos silvestres para não passar fome.';
        maybeEmitBanditFlavorSpeech(world, bandit, 'forage');
        const dist = Math.hypot(bestFoodNode.x - bandit.x, bestFoodNode.y - bandit.y);
        if (dist > 34) {
          moveBanditToward(world, bandit, bestFoodNode.x, bestFoodNode.y, 34, dt);
        } else {
          bandit.actionProgress += dt;
          if (bandit.actionProgress >= 1.1) {
            bandit.actionProgress = 0;
            bestFoodNode.amount = Math.max(0, bestFoodNode.amount - 1);
            bandit.needs.hunger = Math.max(0, bandit.needs.hunger - 45);
            if (camp) {
              camp.food = (camp.food ?? 0) + 1;
              recordLedgerFlow('food', 'created', 'external', 'camp_stock', 1, 'bandit_forage', {
                campId: camp.id,
                entityId: bandit.id,
                time: world.time,
              });
            }
          }
        }
        continue;
      }

      if (bestPrey) {
        bandit.banditState = 'patrolling';
        bandit.action = 'hunting';
        bandit.actionLabel = 'Caçando para o bando';
        bandit.thought = 'Caçando presa selvagem para abastecer o acampamento.';
        maybeEmitBanditFlavorSpeech(world, bandit, 'forage');
        const dist = Math.hypot(bestPrey.x - bandit.x, bestPrey.y - bandit.y);
        const huntRange = isBanditRanged ? 120 : 38;
        if (dist > huntRange) {
          moveBanditToward(world, bandit, bestPrey.x, bestPrey.y, 44, dt);
        } else if ((bandit.combatCooldown ?? 0) <= 0) {
          if (isAnimalAirborne(bestPrey) && !isBanditRanged) {
            continue;
          }
          bandit.combatCooldown = 1.15;
          bandit.facing = bestPrey.x >= bandit.x ? 1 : -1;
          if (isBanditRanged) {
            const aimY = bestPrey.y - 10 - (bestPrey.altitude ?? 0);
            pushVisualEffectCue(world, {
              kind: 'arrow_shot',
              x: bandit.x + bandit.facing * 8,
              y: bandit.y - 22,
              toX: bestPrey.x,
              toY: aimY,
              direction: bandit.facing,
            });
          }
          const dmg = 6 + getStatModifier(bandit.stats.vig);
          bestPrey.health = Math.max(0, bestPrey.health - dmg);
          bestPrey.hitAnimTimer = 0.22;
          if (bestPrey.health <= 0) {
            bestPrey.state = 'dead';
            bestPrey.altitude = 0;
            bestPrey.flightTimer = 0;
            bestPrey.fadeTimer = 30;
            const gainedFood =
              bestPrey.species === 'deer' ||
              bestPrey.species === 'goat' ||
              bestPrey.species === 'elk'
                ? 3
                : 1;
            bandit.needs.hunger = Math.max(0, bandit.needs.hunger - 52);
            if (camp && gainedFood > 0) {
              camp.food = (camp.food ?? 0) + gainedFood;
              recordLedgerFlow('food', 'created', 'external', 'camp_stock', gainedFood, 'bandit_hunt', {
                campId: camp.id,
                entityId: bandit.id,
                time: world.time,
              });
            }
          } else if (isFlightCapableBirdSpecies(bestPrey.species)) {
            bestPrey.state = 'fleeing';
            bestPrey.flightTimer = Math.max(bestPrey.flightTimer ?? 0, 3.5);
            bestPrey.altitude = Math.max(bestPrey.altitude ?? 0, 10);
            bestPrey.stateTimer = 2.6;
          }
        }
        continue;
      }
    }

    if (
      (world.time.dayPhase === 'Noite' || bandit.needs.energy < 28) &&
      camp
    ) {
      const distCamp = Math.hypot(camp.centerX - bandit.x, camp.centerY - bandit.y);
      bandit.banditState = 'patrolling';
      if (distCamp > 62) {
        bandit.action = 'wandering';
        bandit.actionLabel = 'Voltando à fogueira';
        moveBanditToward(world, bandit, camp.centerX, camp.centerY, 32, dt);
      } else {
        bandit.action = 'resting';
        bandit.actionLabel = 'Descansando junto à tenda';
        bandit.thought = 'Descansando perto do fogo antes da próxima vigília.';
        maybeEmitBanditFlavorSpeech(world, bandit, 'rest');
      }
      continue;
    }

    // 4. Patrulha ao redor do acampamento ou próximo à tradeRoad
    bandit.banditState = 'patrolling';
    bandit.action = 'wandering';
    bandit.actionLabel = 'Patrulhando a área';
    bandit.thought = `Vigiando os arredores do ${camp?.name ?? 'acampamento'}.`;
    maybeEmitBanditFlavorSpeech(world, bandit, 'patrol');
    clearBanditTransientState(bandit);
    if (!bandit.targetPos || Math.hypot(bandit.targetPos.x - bandit.x, bandit.targetPos.y - bandit.y) < 18) {
      const originX = camp?.centerX ?? bandit.x;
      const originY = camp?.centerY ?? bandit.y;
      let chosenX = Math.round(originX);
      let chosenY = Math.round(originY);
      for (let tries = 0; tries < 8; tries++) {
        const angle = rng() * Math.PI * 2;
        const radius = 60 + rng() * 140;
        const tx = Math.max(200, Math.min(world.map.width - 200, originX + Math.cos(angle) * radius));
        const ty = Math.max(MOUNTAIN_BAND_Y + 120, Math.min(world.map.height - 200, originY + Math.sin(angle) * radius));
        if (!isPointInWater(tx, ty, world.map, 18)) {
          chosenX = Math.round(tx);
          chosenY = Math.round(ty);
          break;
        }
      }
      bandit.targetPos = { x: chosenX, y: chosenY };
    }
    moveBanditToward(world, bandit, bandit.targetPos.x, bandit.targetPos.y, 26, dt);
  }
}
