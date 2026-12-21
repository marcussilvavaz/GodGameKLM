import type {
  Agent,
  Structure,
  Vec2,
  Village,
  VillagePet,
  VillagePetKind,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import { isPointInWater, moveEntityTowardWithBridge } from './mapGenerator';
import { createDailyLifeRng } from './lifeMilestones';
import { createAppearance, createNewbornAgent, getAgentVillage } from './villages';
import { areVillagesAllied, areVillagesAtWar, getOrCreateDiplomaticRelation } from './diplomacy';
import { addMoodMemory } from './mood';
import { addWorldRumor } from './dialogue';
import { createDefaultEquipment } from './economy';
import { computeAgentMaxHp, rollAgentStats } from './combat';
import { createDefaultBag } from './inventory';
import { addAcquiredTrait, addDiaryEntry } from './traits';

export const VISITOR_MIN_DAY = 10;
export const VISITOR_COOLDOWN_DAYS = 7;
export const VISITOR_GLOBAL_POP_CAP = 54;
export const INTER_VISIT_MIN_DAY = 12;
export const INTER_VISIT_COOLDOWN_DAYS = 5;
export const PET_MIN_DAY = 8;
export const MAX_GLOBAL_VILLAGE_PETS = 6;
export const PET_ALERT_RADIUS_PX = 320;

export type PeacefulVisitorRole = 'bard' | 'pilgrim' | 'wayfarer';
export type PeacefulVisitorPhase = 'arriving' | 'staying' | 'departing';

export interface PeacefulVisitorState {
  id: string;
  role: PeacefulVisitorRole;
  name: string;
  villageId: string;
  phase: PeacefulVisitorPhase;
  x: number;
  y: number;
  originX: number;
  originY: number;
  targetX: number;
  targetY: number;
  facing: 1 | -1;
  walkPhase: number;
  stayRemainingSec: number;
  speech: string | null;
  speechTimer: number;
  rumorDelivered: boolean;
  moodDelivered: boolean;
  cloakColor: string;
}

export type InterVillageVisitPhase = 'outbound' | 'visiting' | 'returning';

export interface InterVillageVisitState {
  id: string;
  fromVillageId: string;
  toVillageId: string;
  envoyName: string;
  relationLabel: 'parente' | 'aliado';
  phase: InterVillageVisitPhase;
  x: number;
  y: number;
  waypoints: Vec2[];
  waypointIndex: number;
  facing: 1 | -1;
  walkPhase: number;
  visitRemainingSec: number;
  speech: string | null;
  speechTimer: number;
  greeted: boolean;
  cloakColor: string;
}

export interface PetRuntimeState {
  facing: 1 | -1;
  walkPhase: number;
  targetX: number;
  targetY: number;
  moveTimer: number;
  alertTimer: number;
  alertText: string | null;
  hopPhase: number;
}

export type ValleyLifeEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget
) => void;

/**
 * Todo estado transitório da v0.29.3 fica em WeakMaps (0 bytes no localStorage).
 */
const activeVisitorByWorld = new WeakMap<WorldState, PeacefulVisitorState>();
const lastVisitorDayByWorld = new WeakMap<WorldState, number>();
const activeInterVisitByWorld = new WeakMap<WorldState, InterVillageVisitState>();
const lastInterVisitDayByWorld = new WeakMap<WorldState, number>();
const petRuntimeByPet = new WeakMap<VillagePet, PetRuntimeState>();
const lastPetAdoptCheckDayByWorld = new WeakMap<WorldState, number>();

const VISITOR_NAMES: Record<PeacefulVisitorRole, string[]> = {
  bard: ['Liriel', 'Trovão', 'Caelin', 'Dorian', 'Serafina'],
  pilgrim: ['Irmão Gael', 'Ayla', 'Soren', 'Nadia', 'Bram'],
  wayfarer: ['Kael', 'Vesper', 'Rowan', 'Mirella', 'Theron'],
};

const VISITOR_CLOAK_COLORS: Record<PeacefulVisitorRole, string> = {
  bard: '#8e3b5c',
  pilgrim: '#3b6a7c',
  wayfarer: '#4d6b47',
};

const VISITOR_ARRIVAL_SPEECH: Record<PeacefulVisitorRole, string[]> = {
  bard: [
    'Trouxe cantigas novas das estradas do vale!',
    'Que fogueira acolhedora — vamos ouvir uma balada?',
  ],
  pilgrim: [
    'Paz a esta aldeia e a todos ao redor do fogo.',
    'Caminho em busca de histórias e serenidade.',
  ],
  wayfarer: [
    'As trilhas adiante estão vivas de mistérios!',
    'Bom descansar um pouco entre gente amiga.',
  ],
};

const VISITOR_RUMORS: Record<PeacefulVisitorRole, string[]> = {
  bard: [
    'Um bardo errante cantou sobre tesouros antigos nas colinas do vale.',
    'Ouvi do bardo que o inverno próximo trará noites estreladas raras.',
  ],
  pilgrim: [
    'Um peregrino abençoou a fogueira e falou de paz entre os povos.',
    'O peregrino contou sobre santuários esquecidos além do rio.',
  ],
  wayfarer: [
    'Um aventureiro errante avistou trilhas seguras além das árvores.',
    'O viajante trouxe notícias de rotas férteis nas fronteiras do vale.',
  ],
};

const PET_NAMES: Record<VillagePetKind, string[]> = {
  dog: ['Toby', 'Bento', 'Pipoca', 'Rufus', 'Brisa', 'Caramelo'],
  cat: ['Luma', 'Nuvem', 'Milo', 'Sombra', 'Canela', 'Lua'],
  fox: ['Faísca', 'Ruiva', 'Âmbar', 'Brasa', 'Floco', 'Cobre'],
};

export function getActivePeacefulVisitor(world: WorldState): PeacefulVisitorState | null {
  return activeVisitorByWorld.get(world) ?? null;
}

export function getActiveInterVillageVisit(world: WorldState): InterVillageVisitState | null {
  return activeInterVisitByWorld.get(world) ?? null;
}

export function getPetRuntimeState(pet: VillagePet): PetRuntimeState {
  let st = petRuntimeByPet.get(pet);
  if (!st) {
    st = {
      facing: 1,
      walkPhase: 0,
      targetX: pet.x,
      targetY: pet.y,
      moveTimer: 1.5,
      alertTimer: 0,
      alertText: null,
      hopPhase: 0,
    };
    petRuntimeByPet.set(pet, st);
  }
  return st;
}

export function resetValleyLifeState(world: WorldState): void {
  activeVisitorByWorld.delete(world);
  lastVisitorDayByWorld.delete(world);
  activeInterVisitByWorld.delete(world);
  lastInterVisitDayByWorld.delete(world);
  lastPetAdoptCheckDayByWorld.delete(world);
}

function getVillageCampfire(world: WorldState, villageId: string): Structure | undefined {
  return world.structures.find(
    (s) => s.villageId === villageId && s.kind === 'campfire' && s.complete
  );
}

function isVillagePeacefulForTravel(world: WorldState, village: Village): boolean {
  if (
    world.naturalWeather?.kind === 'severe_storm' ||
    world.naturalWeather?.kind === 'passing_hurricane' ||
    world.divineWeather?.kind === 'controlled_storm'
  ) {
    return false;
  }
  if (
    world.activeGoblinRaid &&
    world.agents.some(
      (g) =>
        g.alive &&
        g.species === 'goblin' &&
        g.goblinRaidState === 'raiding' &&
        Math.hypot(g.x - village.centerX, g.y - village.centerY) <= 620
    )
  ) {
    return false;
  }
  if (
    world.agents.some(
      (b) =>
        b.alive &&
        b.species === 'bandit' &&
        b.banditState !== 'retreating' &&
        Math.hypot(b.x - village.centerX, b.y - village.centerY) <= 520
    )
  ) {
    return false;
  }
  if (
    (world.monsters ?? []).some(
      (m) =>
        m.state !== 'dead' &&
        m.hp > 0 &&
        Math.hypot(m.x - village.centerX, m.y - village.centerY) <= 520
    )
  ) {
    return false;
  }
  for (let i = 0; i < world.villages.length; i++) {
    const other = world.villages[i];
    if (other.id !== village.id && areVillagesAtWar(world, village.id, other.id)) {
      return false;
    }
  }
  return true;
}

function findDryPointAround(
  world: WorldState,
  cx: number,
  cy: number,
  minR: number,
  maxR: number,
  rng: () => number
): Vec2 {
  for (let attempt = 0; attempt < 12; attempt++) {
    const angle = (rng() + attempt * 0.6180339887) * Math.PI * 2;
    const dist = minR + rng() * (maxR - minR);
    const x = Math.max(90, Math.min(world.map.width - 90, cx + Math.cos(angle) * dist));
    const y = Math.max(90, Math.min(world.map.height - 90, cy + Math.sin(angle) * dist));
    if (!isPointInWater(x, y, world.map, 26)) {
      return { x: Math.round(x), y: Math.round(y) };
    }
  }
  return { x: Math.round(cx), y: Math.round(cy) };
}

function findNearestTradeRoadIndex(road: Vec2[], x: number, y: number): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < road.length; i++) {
    const d = Math.hypot(road[i].x - x, road[i].y - y);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function getVillageHousingStats(
  world: WorldState,
  villageId: string
): { alivePop: number; housingCapacity: number; freeHouse: Structure | null } {
  let alivePop = 0;
  const occupantsByHouse = new Map<string, number>();

  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    if (!ag.alive || ag.species !== 'human') continue;
    if (getAgentVillage(world, ag)?.id !== villageId) continue;
    alivePop += 1;
    if (ag.homeId) {
      occupantsByHouse.set(ag.homeId, (occupantsByHouse.get(ag.homeId) ?? 0) + 1);
    }
  }

  let housingCapacity = 0;
  let freeHouse: Structure | null = null;
  for (let i = 0; i < world.structures.length; i++) {
    const st = world.structures[i];
    if (st.villageId !== villageId || st.kind !== 'house' || !st.complete) continue;
    const cap = Math.max(1, st.capacity || 3);
    housingCapacity += cap;
    if (!freeHouse && (occupantsByHouse.get(st.id) ?? 0) < cap) {
      freeHouse = st;
    }
  }

  return { alivePop, housingCapacity, freeHouse };
}

// ============================================================
// 1. VISITANTES PACÍFICOS NA FOGUEIRA (WeakMap — NÃO é Agent!)
// ============================================================

export function trySpawnPeacefulVisitor(
  world: WorldState,
  options?: { bypassDayGuard?: boolean; bypassCooldown?: boolean; role?: PeacefulVisitorRole; villageId?: string }
): PeacefulVisitorState | null {
  if (activeVisitorByWorld.has(world)) return null;
  if (!options?.bypassDayGuard && world.time.totalDays < VISITOR_MIN_DAY) return null;

  const lastDay = lastVisitorDayByWorld.get(world) ?? -999;
  if (!options?.bypassCooldown && world.time.totalDays - lastDay < VISITOR_COOLDOWN_DAYS) {
    return null;
  }

  const rng = createDailyLifeRng(world, 'peaceful_visitor', world.time.totalDays * 17 + 41);

  const candidates = world.villages.filter((v) => {
    if (options?.villageId && v.id !== options.villageId) return false;
    if (!getVillageCampfire(world, v.id)) return false;
    return isVillagePeacefulForTravel(world, v);
  });
  if (candidates.length === 0) return null;

  const village = candidates[Math.floor(rng() * candidates.length)];
  const campfire = getVillageCampfire(world, village.id);
  const cx = campfire?.x ?? village.centerX;
  const cy = campfire?.y ?? village.centerY;

  const roles: PeacefulVisitorRole[] = ['bard', 'pilgrim', 'wayfarer'];
  const role = options?.role ?? roles[Math.floor(rng() * roles.length)];
  const namePool = VISITOR_NAMES[role];
  const name = namePool[Math.floor(rng() * namePool.length)];

  // Escolhe ponto seco próximo da tradeRoad (se perto) ou borda ~230px da fogueira
  let origin: Vec2 | null = null;
  const road = world.map.tradeRoad;
  if (road && road.length > 0) {
    const idx = findNearestTradeRoadIndex(road, cx, cy);
    const roadPt = road[idx];
    const dist = Math.hypot(roadPt.x - cx, roadPt.y - cy);
    if (dist >= 140 && dist <= 460 && !isPointInWater(roadPt.x, roadPt.y, world.map, 24)) {
      origin = { x: Math.round(roadPt.x), y: Math.round(roadPt.y) };
    }
  }
  if (!origin) {
    origin = findDryPointAround(world, cx, cy, 200, 270, rng);
  }
  const seat = findDryPointAround(world, cx, cy, 34, 62, rng);

  const visitor: PeacefulVisitorState = {
    id: `pvis_${world.time.totalDays}_${Math.floor(rng() * 9999)}`,
    role,
    name,
    villageId: village.id,
    phase: 'arriving',
    x: origin.x,
    y: origin.y,
    originX: origin.x,
    originY: origin.y,
    targetX: seat.x,
    targetY: seat.y,
    facing: seat.x >= origin.x ? 1 : -1,
    walkPhase: 0,
    stayRemainingSec: 55 + rng() * 35,
    speech: null,
    speechTimer: 0,
    rumorDelivered: false,
    moodDelivered: false,
    cloakColor: VISITOR_CLOAK_COLORS[role],
  };

  activeVisitorByWorld.set(world, visitor);
  lastVisitorDayByWorld.set(world, world.time.totalDays);
  return visitor;
}

/**
 * Converte um Visitante Pacífico em `Agent` real APENAS se a vila tiver casa vaga
 * e a população global estiver abaixo do teto seguro (`< 54`).
 */
export function settlePeacefulVisitor(
  world: WorldState,
  visitor: PeacefulVisitorState,
  emitEvent?: ValleyLifeEventEmitter
): Agent | null {
  const globalAliveHumans = world.agents.filter((a) => a.alive && a.species === 'human').length;
  if (globalAliveHumans >= VISITOR_GLOBAL_POP_CAP) return null;

  const village = world.villages.find((v) => v.id === visitor.villageId);
  if (!village) return null;

  const { alivePop, housingCapacity, freeHouse } = getVillageHousingStats(world, village.id);
  if (alivePop >= housingCapacity || !freeHouse) return null;

  const rng = createDailyLifeRng(world, visitor.id, 701);
  const gender: 'male' | 'female' = rng() > 0.5 ? 'male' : 'female';
  const existingNames = new Set(world.agents.map((a) => a.name));

  const newcomer = createNewbornAgent(
    `ag_${world.nextId++}`,
    village.id,
    null,
    visitor.x,
    visitor.y,
    existingNames,
    rng,
    { gender, time: world.time, race: village.race ?? 'human' }
  );
  if (!existingNames.has(visitor.name)) {
    newcomer.name = visitor.name;
  }
  newcomer.age = 22 + Math.floor(rng() * 10);
  newcomer.lifeStage = 'adult';
  newcomer.maxAge = 68 + Math.floor(rng() * 14);
  newcomer.appearance = createAppearance(rng, 'adult', gender);
  newcomer.stats = rollAgentStats(newcomer.personality, newcomer.innateTraits, 'adult', rng);
  newcomer.homeId = freeHouse.id;
  newcomer.profession =
    visitor.role === 'wayfarer'
      ? 'Caçador'
      : visitor.role === 'pilgrim'
        ? 'Sobrevivente'
        : 'Mercador';
  newcomer.equipment = createDefaultEquipment(newcomer.profession, 'adult');
  newcomer.coins = 14;
  newcomer.needs = { hunger: 22, energy: 82, health: 96 };
  newcomer.action = 'socializing';
  newcomer.actionLabel = 'Decidiu morar na vila';
  newcomer.bag = createDefaultBag();
  newcomer.maxHp = computeAgentMaxHp(newcomer);
  newcomer.hp = newcomer.maxHp;
  if (visitor.role === 'pilgrim') {
    addAcquiredTrait(newcomer, 'Devoto');
  }
  newcomer.diary = [];
  addDiaryEntry(
    newcomer,
    world.time,
    `Encantou-se com a acolhida de ${village.name} e decidiu fixar morada no vale.`,
    'birth'
  );
  newcomer.speech = {
    text: `Decidi ficar em ${village.name}! Que lar acolhedor!`,
    timer: 4.5,
    priority: 5,
  };

  world.agents.push(newcomer);
  activeVisitorByWorld.delete(world);

  addWorldRumor(world, 'general', `${newcomer.name} decidiu se estabelecer em ${village.name}!`, {
    ttlDays: 3,
    witnessIds: [newcomer.id],
  });
  emitEvent?.(
    'settlement',
    `${newcomer.name} (${visitor.role === 'bard' ? 'Bardo' : visitor.role === 'pilgrim' ? 'Peregrino' : 'Aventureiro'}) decidiu fixar residência em ${village.name}.`,
    { agentId: newcomer.id, x: newcomer.x, y: newcomer.y }
  );

  return newcomer;
}

export function stepPeacefulVisitor(
  world: WorldState,
  simDt: number,
  emitEvent?: ValleyLifeEventEmitter,
  options?: { forceSettleOnEnd?: boolean }
): void {
  let visitor = activeVisitorByWorld.get(world);
  if (!visitor) {
    if (world.time.totalDays >= VISITOR_MIN_DAY) {
      const checkRng = createDailyLifeRng(
        world,
        'visitor_spawn_tick',
        Math.floor((world.elapsedRealSeconds ?? 0) * 0.1) + 19
      );
      if (checkRng() < 0.04 * simDt) {
        visitor = trySpawnPeacefulVisitor(world) ?? undefined;
      }
    }
    if (!visitor) return;
  }

  const village = world.villages.find((v) => v.id === visitor!.villageId);
  if (!village) {
    activeVisitorByWorld.delete(world);
    return;
  }

  if (visitor.speechTimer > 0) {
    visitor.speechTimer = Math.max(0, visitor.speechTimer - simDt);
    if (visitor.speechTimer <= 0) {
      visitor.speech = null;
    }
  }

  // Crise/guerra/raid faz o visitante partir imediatamente sem atrapalhar a defesa
  if (visitor.phase !== 'departing' && !isVillagePeacefulForTravel(world, village)) {
    visitor.phase = 'departing';
    visitor.targetX = visitor.originX;
    visitor.targetY = visitor.originY;
    visitor.speech = 'Melhor seguir estrada antes que o perigo cresça...';
    visitor.speechTimer = 3.2;
  }

  const moveSpeed = 48;

  if (visitor.phase === 'arriving') {
    const dx = visitor.targetX - visitor.x;
    const dy = visitor.targetY - visitor.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= 6) {
      visitor.x = visitor.targetX;
      visitor.y = visitor.targetY;
      visitor.phase = 'staying';

      const rng = createDailyLifeRng(world, visitor.id, 103);
      if (!visitor.rumorDelivered) {
        const rumorPool = VISITOR_RUMORS[visitor.role];
        addWorldRumor(world, 'general', rumorPool[Math.floor(rng() * rumorPool.length)], {
          ttlDays: 3,
        });
        visitor.rumorDelivered = true;
      }
      if (!visitor.moodDelivered) {
        for (let i = 0; i < world.agents.length; i++) {
          const ag = world.agents[i];
          if (!ag.alive || ag.species !== 'human' || ag.isInsideHouse) continue;
          if (getAgentVillage(world, ag)?.id !== village.id) continue;
          if (Math.hypot(ag.x - visitor.x, ag.y - visitor.y) <= 210) {
            addMoodMemory(ag, 'visitor_cheer', world.time.totalDays);
          }
        }
        visitor.moodDelivered = true;
      }
      const speeches = VISITOR_ARRIVAL_SPEECH[visitor.role];
      visitor.speech = speeches[Math.floor(rng() * speeches.length)];
      visitor.speechTimer = 4.6;
    } else {
      const dummy = {
        x: visitor.x,
        y: visitor.y,
        vx: 0,
        vy: 0,
        facing: visitor.facing,
        walkPhase: visitor.walkPhase,
      };
      moveEntityTowardWithBridge(dummy, visitor.targetX, visitor.targetY, moveSpeed, simDt, world);
      visitor.x = dummy.x;
      visitor.y = dummy.y;
      visitor.facing = dummy.facing;
      visitor.walkPhase = dummy.walkPhase;
    }
    return;
  }

  if (visitor.phase === 'staying') {
    visitor.stayRemainingSec -= simDt;
    if (!visitor.speech && visitor.stayRemainingSec > 8) {
      const rng = createDailyLifeRng(
        world,
        visitor.id,
        Math.floor(visitor.stayRemainingSec) + 211
      );
      if (rng() < 0.08 * simDt) {
        const lines = VISITOR_ARRIVAL_SPEECH[visitor.role];
        visitor.speech = lines[Math.floor(rng() * lines.length)];
        visitor.speechTimer = 4.0;
      }
    }

    if (visitor.stayRemainingSec <= 0) {
      const rng = createDailyLifeRng(world, visitor.id, 307);
      const canAutoSettle = world.time.totalDays >= 18 && village.food >= 12;
      const wantsToSettle = options?.forceSettleOnEnd || (canAutoSettle && rng() < 0.35);
      if (wantsToSettle && settlePeacefulVisitor(world, visitor, emitEvent)) {
        return;
      }
      visitor.phase = 'departing';
      visitor.targetX = visitor.originX;
      visitor.targetY = visitor.originY;
      visitor.speech = 'Obrigado pela hospitalidade! Até a próxima estrada.';
      visitor.speechTimer = 3.6;
    }
    return;
  }

  // departing
  const dx = visitor.targetX - visitor.x;
  const dy = visitor.targetY - visitor.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= 8) {
    activeVisitorByWorld.delete(world);
    return;
  }
  const dummy = {
    x: visitor.x,
    y: visitor.y,
    vx: 0,
    vy: 0,
    facing: visitor.facing,
    walkPhase: visitor.walkPhase,
  };
  moveEntityTowardWithBridge(dummy, visitor.targetX, visitor.targetY, moveSpeed * 1.15, simDt, world);
  visitor.x = dummy.x;
  visitor.y = dummy.y;
  visitor.facing = dummy.facing;
  visitor.walkPhase = dummy.walkPhase;
}

// ============================================================
// 2. VISITAS PACÍFICAS ENTRE VILAS IRMÃS / ALIADAS (WeakMap)
// ============================================================

function buildInterVillageWaypoints(
  world: WorldState,
  start: Vec2,
  end: Vec2
): Vec2[] {
  const waypoints: Vec2[] = [{ x: Math.round(start.x), y: Math.round(start.y) }];
  const road = world.map.tradeRoad;
  if (road && road.length >= 2) {
    const startIdx = findNearestTradeRoadIndex(road, start.x, start.y);
    const endIdx = findNearestTradeRoadIndex(road, end.x, end.y);
    const step = startIdx <= endIdx ? 1 : -1;
    let idx = startIdx;
    let safety = 0;
    while (safety < road.length) {
      const pt = road[idx];
      if (!isPointInWater(pt.x, pt.y, world.map, 16)) {
        waypoints.push({ x: Math.round(pt.x), y: Math.round(pt.y) });
      }
      if (idx === endIdx) break;
      idx += step;
      safety += 1;
    }
  }
  waypoints.push({ x: Math.round(end.x), y: Math.round(end.y) });
  return waypoints;
}

export function trySpawnInterVillageVisit(
  world: WorldState,
  options?: { bypassDayGuard?: boolean; bypassCooldown?: boolean }
): InterVillageVisitState | null {
  if (activeInterVisitByWorld.has(world)) return null;
  if (world.villages.length < 2) return null;
  if (!options?.bypassDayGuard && world.time.totalDays < INTER_VISIT_MIN_DAY) return null;

  const lastDay = lastInterVisitDayByWorld.get(world) ?? -999;
  if (!options?.bypassCooldown && world.time.totalDays - lastDay < INTER_VISIT_COOLDOWN_DAYS) {
    return null;
  }

  const rng = createDailyLifeRng(world, 'inter_village_visit', world.time.totalDays * 29 + 7);
  const pairs: Array<{ from: Village; to: Village; relationLabel: 'parente' | 'aliado' }> = [];

  for (let i = 0; i < world.villages.length; i++) {
    for (let j = i + 1; j < world.villages.length; j++) {
      const vA = world.villages[i];
      const vB = world.villages[j];
      if (areVillagesAtWar(world, vA.id, vB.id)) continue;

      const isSister = vA.parentVillageId === vB.id || vB.parentVillageId === vA.id;
      const isAllied = areVillagesAllied(world, vA.id, vB.id);
      if (!isSister && !isAllied) continue;
      if (!isVillagePeacefulForTravel(world, vA) || !isVillagePeacefulForTravel(world, vB)) {
        continue;
      }

      const flip = rng() > 0.5;
      pairs.push({
        from: flip ? vB : vA,
        to: flip ? vA : vB,
        relationLabel: isSister ? 'parente' : 'aliado',
      });
    }
  }

  if (pairs.length === 0) return null;
  const chosen = pairs[Math.floor(rng() * pairs.length)];

  const fromFire = getVillageCampfire(world, chosen.from.id);
  const toFire = getVillageCampfire(world, chosen.to.id);
  const startPt: Vec2 = {
    x: fromFire?.x ?? chosen.from.centerX,
    y: (fromFire?.y ?? chosen.from.centerY) + 18,
  };
  const endPt: Vec2 = {
    x: (toFire?.x ?? chosen.to.centerX) + 34,
    y: (toFire?.y ?? chosen.to.centerY) + 14,
  };

  const sampleResident = world.agents.find(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      a.lifeStage !== 'child' &&
      getAgentVillage(world, a)?.id === chosen.from.id
  );
  const envoyName = sampleResident?.name ?? `Emissário de ${chosen.from.name}`;
  const waypoints = buildInterVillageWaypoints(world, startPt, endPt);

  const visit: InterVillageVisitState = {
    id: `ivvis_${world.time.totalDays}_${Math.floor(rng() * 9999)}`,
    fromVillageId: chosen.from.id,
    toVillageId: chosen.to.id,
    envoyName,
    relationLabel: chosen.relationLabel,
    phase: 'outbound',
    x: startPt.x,
    y: startPt.y,
    waypoints,
    waypointIndex: 1,
    facing: endPt.x >= startPt.x ? 1 : -1,
    walkPhase: 0,
    visitRemainingSec: 12 + rng() * 4,
    speech: null,
    speechTimer: 0,
    greeted: false,
    cloakColor: chosen.relationLabel === 'parente' ? '#5c7c48' : '#4a6b8a',
  };

  activeInterVisitByWorld.set(world, visit);
  lastInterVisitDayByWorld.set(world, world.time.totalDays);
  return visit;
}

export function stepInterVillageVisit(
  world: WorldState,
  simDt: number
): void {
  let visit = activeInterVisitByWorld.get(world);
  if (!visit) {
    if (world.villages.length >= 2 && world.time.totalDays >= INTER_VISIT_MIN_DAY) {
      const checkRng = createDailyLifeRng(
        world,
        'inter_visit_tick',
        Math.floor((world.elapsedRealSeconds ?? 0) * 0.1) + 53
      );
      if (checkRng() < 0.035 * simDt) {
        visit = trySpawnInterVillageVisit(world) ?? undefined;
      }
    }
    if (!visit) return;
  }

  const fromV = world.villages.find((v) => v.id === visit!.fromVillageId);
  const toV = world.villages.find((v) => v.id === visit!.toVillageId);
  if (
    !fromV ||
    !toV ||
    areVillagesAtWar(world, fromV.id, toV.id) ||
    !isVillagePeacefulForTravel(world, fromV) ||
    !isVillagePeacefulForTravel(world, toV)
  ) {
    // Cancela imediatamente em guerra, raid ou crise
    activeInterVisitByWorld.delete(world);
    return;
  }

  if (visit.speechTimer > 0) {
    visit.speechTimer = Math.max(0, visit.speechTimer - simDt);
    if (visit.speechTimer <= 0) {
      visit.speech = null;
    }
  }

  const speed = 64;

  if (visit.phase === 'outbound') {
    const target = visit.waypoints[Math.min(visit.waypointIndex, visit.waypoints.length - 1)];
    const dx = target.x - visit.x;
    const dy = target.y - visit.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= 8) {
      visit.x = target.x;
      visit.y = target.y;
      if (visit.waypointIndex >= visit.waypoints.length - 1) {
        visit.phase = 'visiting';
        if (!visit.greeted) {
          visit.greeted = true;
          visit.speech =
            visit.relationLabel === 'parente'
              ? `Saudações de ${fromV.name}! Bom rever nossa gente!`
              : `Trago amizade e notícias de ${fromV.name}!`;
          visit.speechTimer = 4.6;

          // +2 de confiança diplomática e +humor a um anfitrião local
          const rel = getOrCreateDiplomaticRelation(world, fromV.id, toV.id);
          rel.trust = Math.min(100, rel.trust + 2);

          const host = world.agents.find(
            (a) =>
              a.alive &&
              a.species === 'human' &&
              !a.isInsideHouse &&
              getAgentVillage(world, a)?.id === toV.id &&
              Math.hypot(a.x - visit!.x, a.y - visit!.y) <= 220
          );
          if (host) {
            addMoodMemory(host, 'visitor_cheer', world.time.totalDays, {
              label: `Visita de ${fromV.name}`,
              delta: 4,
              durationDays: 2,
            });
          }
        }
      } else {
        visit.waypointIndex += 1;
      }
    } else {
      const dummy = {
        x: visit.x,
        y: visit.y,
        vx: 0,
        vy: 0,
        facing: visit.facing,
        walkPhase: visit.walkPhase,
      };
      moveEntityTowardWithBridge(dummy, target.x, target.y, speed, simDt, world);
      visit.x = dummy.x;
      visit.y = dummy.y;
      visit.facing = dummy.facing;
      visit.walkPhase = dummy.walkPhase;
    }
    return;
  }

  if (visit.phase === 'visiting') {
    visit.visitRemainingSec -= simDt;
    if (visit.visitRemainingSec <= 0) {
      visit.phase = 'returning';
      visit.waypointIndex = Math.max(0, visit.waypoints.length - 2);
      visit.speech = `Hora de voltar para ${fromV.name}. Até breve!`;
      visit.speechTimer = 3.2;
    }
    return;
  }

  // returning
  const target = visit.waypoints[Math.max(0, visit.waypointIndex)];
  const dx = target.x - visit.x;
  const dy = target.y - visit.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= 8) {
    visit.x = target.x;
    visit.y = target.y;
    if (visit.waypointIndex <= 0) {
      activeInterVisitByWorld.delete(world);
    } else {
      visit.waypointIndex -= 1;
    }
  } else {
    const dummy = {
      x: visit.x,
      y: visit.y,
      vx: 0,
      vy: 0,
      facing: visit.facing,
      walkPhase: visit.walkPhase,
    };
    moveEntityTowardWithBridge(dummy, target.x, target.y, speed, simDt, world);
    visit.x = dummy.x;
    visit.y = dummy.y;
    visit.facing = dummy.facing;
    visit.walkPhase = dummy.walkPhase;
  }
}

// ============================================================
// 3. PETS COMUNITÁRIOS DA VILA (Esparso <= 6 global, fora de animals/monsters)
// ============================================================

export function tryAdoptVillagePet(
  world: WorldState,
  village: Village,
  options?: { bypassDayGuard?: boolean; kind?: VillagePetKind }
): VillagePet | null {
  if (!options?.bypassDayGuard && world.time.totalDays < PET_MIN_DAY) return null;

  const pets = world.villagePets ?? [];
  if (pets.length >= MAX_GLOBAL_VILLAGE_PETS) return null;

  const campfire = getVillageCampfire(world, village.id);
  if (!campfire) return null;

  let aliveCount = 0;
  let hasHunterOrElf = village.race === 'elf';
  let ownerCandidate: Agent | undefined;

  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    if (!ag.alive || ag.species !== 'human') continue;
    if (getAgentVillage(world, ag)?.id !== village.id) continue;
    aliveCount += 1;
    if (ag.profession === 'Caçador' || ag.race === 'elf') {
      hasHunterOrElf = true;
      if (!ownerCandidate) ownerCandidate = ag;
    }
  }

  if (!options?.bypassDayGuard && aliveCount < 6) return null;

  const villagePetCap = aliveCount >= 12 ? 2 : 1;
  const existingInVillage = pets.filter((p) => p.villageId === village.id);
  if (existingInVillage.length >= villagePetCap) return null;

  const rng = createDailyLifeRng(
    world,
    `pet_${village.id}`,
    world.time.totalDays * 13 + existingInVillage.length * 71
  );

  let kind: VillagePetKind;
  if (options?.kind) {
    kind = options.kind;
  } else if (hasHunterOrElf && !existingInVillage.some((p) => p.kind === 'fox') && rng() < 0.45) {
    kind = 'fox';
  } else if (existingInVillage.some((p) => p.kind === 'dog')) {
    kind = 'cat';
  } else {
    kind = rng() < 0.65 ? 'dog' : 'cat';
  }

  const usedNames = new Set(pets.map((p) => p.name));
  const pool = PET_NAMES[kind];
  const name =
    pool.find((n) => !usedNames.has(n)) ??
    pool[Math.floor(rng() * pool.length)];

  const pos = findDryPointAround(world, campfire.x, campfire.y, 40, 88, rng);
  const pet: VillagePet = {
    id: `pet_${village.id}_${existingInVillage.length + 1}`,
    villageId: village.id,
    kind,
    name,
    ...(ownerCandidate ? { ownerId: ownerCandidate.id } : {}),
    x: pos.x,
    y: pos.y,
  };

  if (!world.villagePets) {
    world.villagePets = [];
  }
  world.villagePets.push(pet);
  return pet;
}

function findNearestThreatForPet(
  world: WorldState,
  anchorX: number,
  anchorY: number
): Vec2 | null {
  let bestDist = PET_ALERT_RADIUS_PX;
  let threat: Vec2 | null = null;

  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    if (!ag.alive) continue;
    if (ag.species === 'goblin' && ag.goblinRaidState !== 'retreating') {
      const d = Math.hypot(ag.x - anchorX, ag.y - anchorY);
      if (d < bestDist) {
        bestDist = d;
        threat = { x: ag.x, y: ag.y };
      }
    } else if (ag.species === 'bandit' && ag.banditState !== 'retreating') {
      const d = Math.hypot(ag.x - anchorX, ag.y - anchorY);
      if (d < bestDist) {
        bestDist = d;
        threat = { x: ag.x, y: ag.y };
      }
    }
  }

  const monsters = world.monsters ?? [];
  for (let i = 0; i < monsters.length; i++) {
    const m = monsters[i];
    if (m.state === 'dead' || m.hp <= 0) continue;
    const d = Math.hypot(m.x - anchorX, m.y - anchorY);
    if (d < bestDist) {
      bestDist = d;
      threat = { x: m.x, y: m.y };
    }
  }

  return threat;
}

export function stepVillagePets(world: WorldState, simDt: number): void {
  // Checagem diária leve de adoção orgânica (pós-Dia 8)
  if (world.time.totalDays >= PET_MIN_DAY) {
    const lastCheck = lastPetAdoptCheckDayByWorld.get(world) ?? -999;
    if (world.time.totalDays > lastCheck) {
      lastPetAdoptCheckDayByWorld.set(world, world.time.totalDays);
      for (let i = 0; i < world.villages.length; i++) {
        if ((world.villagePets?.length ?? 0) >= MAX_GLOBAL_VILLAGE_PETS) break;
        tryAdoptVillagePet(world, world.villages[i]);
      }
    }
  }

  const pets = world.villagePets;
  if (!pets || pets.length === 0) return;

  for (let i = 0; i < pets.length; i++) {
    const pet = pets[i];
    const village = world.villages.find((v) => v.id === pet.villageId);
    if (!village) continue;

    const campfire = getVillageCampfire(world, village.id);
    const anchorX = campfire?.x ?? village.centerX;
    const anchorY = campfire?.y ?? village.centerY;
    const rt = getPetRuntimeState(pet);

    const threat = findNearestThreatForPet(world, anchorX, anchorY);
    if (threat) {
      rt.facing = threat.x >= pet.x ? 1 : -1;
      rt.alertTimer = 2.6;
      rt.alertText = pet.kind === 'dog' ? 'Au! Au!' : '!';
      rt.hopPhase += simDt * 12;
      continue;
    }

    if (rt.alertTimer > 0) {
      rt.alertTimer = Math.max(0, rt.alertTimer - simDt);
      if (rt.alertTimer <= 0) {
        rt.alertText = null;
      }
    }

    rt.moveTimer -= simDt;
    if (rt.moveTimer <= 0) {
      const rng = createDailyLifeRng(
        world,
        pet.id,
        Math.floor((world.elapsedRealSeconds ?? 0) * 0.5) + i * 37
      );
      const owner = pet.ownerId
        ? world.agents.find(
            (a) =>
              a.id === pet.ownerId &&
              a.alive &&
              !a.isInsideHouse &&
              Math.hypot(a.x - anchorX, a.y - anchorY) <= 170
          )
        : undefined;
      if (owner && rng() < 0.55) {
        const nearOwner = findDryPointAround(world, owner.x, owner.y, 14, 32, rng);
        rt.targetX = nearOwner.x;
        rt.targetY = nearOwner.y;
      } else {
        const pt = findDryPointAround(world, anchorX, anchorY, 42, 125, rng);
        rt.targetX = pt.x;
        rt.targetY = pt.y;
      }
      rt.moveTimer = 3.5 + rng() * 4.0;
    }

    const dx = rt.targetX - pet.x;
    const dy = rt.targetY - pet.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 4) {
      const speed = pet.kind === 'cat' ? 24 : 30;
      const step = Math.min(dist, speed * simDt);
      const nx = pet.x + (dx / dist) * step;
      const ny = pet.y + (dy / dist) * step;
      if (!isPointInWater(nx, ny, world.map, 14)) {
        pet.x = nx;
        pet.y = ny;
        rt.facing = dx >= 0 ? 1 : -1;
        rt.walkPhase += simDt * 8.5;
      } else {
        rt.targetX = pet.x;
        rt.targetY = pet.y;
      }
    }
  }
}

/**
 * Tick unificado da v0.29.3 chamado 1x por frame em `stepWorld` (zero RNG global).
 */
export function stepValleyLife(
  world: WorldState,
  simDt: number,
  emitEvent?: ValleyLifeEventEmitter
): void {
  stepPeacefulVisitor(world, simDt, emitEvent);
  stepInterVillageVisit(world, simDt);
  stepVillagePets(world, simDt);
}
