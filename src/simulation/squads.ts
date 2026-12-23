import type { Agent, CivilizedRace, WorldState } from '../types/world';
import {
  arePointsSameSideOfRiver,
  getBridgeCrossingAxis,
  isBridgeActive,
} from './mapGenerator';

export type SquadRole = 'vanguard' | 'ranged' | 'support';
export type SquadDoctrineId = 'goblin' | 'human' | 'dwarf' | 'elf' | 'orc';
export type SquadFormationKind =
  | 'crescent'
  | 'phalanx'
  | 'shield_wall'
  | 'open_arc'
  | 'wedge';

export interface SquadDoctrineProfile {
  id: SquadDoctrineId;
  formation: SquadFormationKind;
  /** Espaçamento lateral base entre slots da linha de frente (px). */
  lateralSpacing: number;
  /** Profundidade da retaguarda (ranged/support) atrás da linha de frente (px). */
  backlineDepth: number;
  /**
   * Curvatura das pontas da linha de frente (px por passo de índice lateral):
   * - positivo: pontas avançam (meia-lua / enxame goblin)
   * - negativo: pontas recuam (cunha orc / arco aberto elfo)
   * - zero: linha reta (falange humana / muralha anã)
   */
  flankCurveDepth: number;
  /** Razão de baixas/feridos (< 35% HP) que quebra o moral coletivo (rout). */
  moraleRoutRatio: number;
  /** Se verdadeiro, queda de líder crítico (ex.: Xamã/Hobgoblin) quebra o moral imediatamente. */
  immediateLeaderRout: boolean;
  /** Fator de compactação lateral ao lutar perto de pontes/gargalos. */
  bridgeTightenFactor: number;
  /** Limiar de HP (%) para recuo individual de ferido atrás da linha. */
  woundedRetreatHpPct: number;
  /** Distância mínima/máxima do Rally Point em relação ao alvo (px). */
  rallyDistance: number;
  /** Duração máxima de espera no Rally Point (segundos reais de simulação). */
  rallyMaxSec: number;
}

export const SQUAD_EVAL_INTERVAL_SEC = 0.7;
export const SQUAD_IMMEDIATE_CANCEL_DIST = 220;
export const SQUAD_MIN_SIZE = 3;
export const SQUAD_RALLY_TRIGGER_DIST = 260;
const SQUAD_STALE_PRUNE_SEC = 24;

export const DOCTRINE_PROFILES: Record<SquadDoctrineId, SquadDoctrineProfile> = {
  goblin: {
    id: 'goblin',
    formation: 'crescent',
    lateralSpacing: 40,
    backlineDepth: 112,
    flankCurveDepth: 14,
    moraleRoutRatio: 0.48,
    immediateLeaderRout: true,
    bridgeTightenFactor: 0.9,
    woundedRetreatHpPct: 35,
    rallyDistance: 210,
    rallyMaxSec: 7.0,
  },
  human: {
    id: 'human',
    formation: 'phalanx',
    lateralSpacing: 34,
    backlineDepth: 120,
    flankCurveDepth: 0,
    moraleRoutRatio: 0.5,
    immediateLeaderRout: false,
    bridgeTightenFactor: 0.88,
    woundedRetreatHpPct: 35,
    rallyDistance: 205,
    rallyMaxSec: 6.5,
  },
  dwarf: {
    id: 'dwarf',
    formation: 'shield_wall',
    lateralSpacing: 28,
    backlineDepth: 108,
    flankCurveDepth: 0,
    moraleRoutRatio: 0.68,
    immediateLeaderRout: false,
    bridgeTightenFactor: 0.78,
    woundedRetreatHpPct: 35,
    rallyDistance: 190,
    rallyMaxSec: 6.0,
  },
  elf: {
    id: 'elf',
    formation: 'open_arc',
    lateralSpacing: 46,
    backlineDepth: 152,
    flankCurveDepth: -12,
    moraleRoutRatio: 0.52,
    immediateLeaderRout: false,
    bridgeTightenFactor: 0.92,
    woundedRetreatHpPct: 35,
    rallyDistance: 230,
    rallyMaxSec: 6.5,
  },
  orc: {
    id: 'orc',
    formation: 'wedge',
    lateralSpacing: 34,
    backlineDepth: 114,
    flankCurveDepth: -20,
    moraleRoutRatio: 0.6,
    immediateLeaderRout: false,
    bridgeTightenFactor: 0.9,
    woundedRetreatHpPct: 35,
    rallyDistance: 195,
    rallyMaxSec: 6.0,
  },
};

export interface SquadSlot {
  agentId: string;
  role: SquadRole;
  offsetX: number;
  offsetY: number;
  woundedRetreat: boolean;
}

export type SquadPhase = 'rallying' | 'engaging' | 'retreating';

interface SquadEntry {
  id: string;
  doctrineId: SquadDoctrineId;
  phase: SquadPhase;
  rallyX: number;
  rallyY: number;
  rallyAfterBridge: boolean;
  rallyUntilSec: number;
  rallyTriggered: boolean;
  rallyCancelled: boolean;
  nextEvalSec: number;
  lastSeenSec: number;
  centroidX: number;
  centroidY: number;
  dirX: number;
  dirY: number;
  moraleRatio: number;
  routing: boolean;
  initialCount: number;
  slotCount: number;
  slots: SquadSlot[];
  slotIndexById: Map<string, number>;
  vanguardScratch: number[];
  rangedScratch: number[];
  supportScratch: number[];
}

interface SquadRuntimeState {
  squads: Map<string, SquadEntry>;
  lastPruneSec: number;
}

const squadRuntimeByWorld = new WeakMap<WorldState, SquadRuntimeState>();

function getRuntimeState(world: WorldState): SquadRuntimeState {
  let state = squadRuntimeByWorld.get(world);
  if (!state) {
    state = { squads: new Map(), lastPruneSec: 0 };
    squadRuntimeByWorld.set(world, state);
  }
  return state;
}

export function getDoctrineForRace(race?: CivilizedRace | null): SquadDoctrineId {
  if (race === 'dwarf') return 'dwarf';
  if (race === 'elf') return 'elf';
  if (race === 'orc') return 'orc';
  return 'human';
}

/**
 * Classificação pura e compartilhada de papel tático para defensores civilizados e goblins.
 * Reaproveitada por `goblins.ts` (Corte 4B) e `squads.ts` (Corte 4C).
 */
export function classifyCombatantRole(agent: Agent): SquadRole {
  if (agent.species === 'goblin') {
    if (agent.goblinRole === 'shaman') return 'support';
    if (agent.goblinRole === 'archer') return 'ranged';
    return 'vanguard';
  }
  if (agent.profession === 'Curandeiro' || agent.guildClass === 'Clérigo') {
    return 'support';
  }
  const wk = agent.equipment?.weaponKind;
  if (
    agent.guildClass === 'Arqueiro' ||
    agent.guildClass === 'Mago' ||
    wk === 'bow' ||
    wk === 'crossbow' ||
    agent.heldItem === 'bow' ||
    agent.heldItem === 'crossbow'
  ) {
    return 'ranged';
  }
  if (wk === 'staff' || agent.heldItem === 'staff') {
    return 'support';
  }
  return 'vanguard';
}

/** Compatibilidade direta com o nome da v0.35.4 em `goblins.ts`. */
export const classifyVillageDefenderRole = classifyCombatantRole;

function clampToMap(x: number, y: number, world: WorldState): { x: number; y: number } {
  return {
    x: Math.max(80, Math.min(world.map.width - 80, x)),
    y: Math.max(80, Math.min(world.map.height - 80, y)),
  };
}

export function computeSquadRallyPoint(
  centroidX: number,
  centroidY: number,
  targetX: number,
  targetY: number,
  world: WorldState,
  doctrine: SquadDoctrineProfile
): { x: number; y: number; afterBridge: boolean } {
  const bridge = world.map.bridge;
  if (
    bridge &&
    world.map.river.length >= 2 &&
    isBridgeActive(bridge) &&
    !arePointsSameSideOfRiver(centroidX, centroidY, targetX, targetY, world.map)
  ) {
    const { ax, ay } = getBridgeCrossingAxis(bridge);
    const toTargetDot = (targetX - bridge.x) * ax + (targetY - bridge.y) * ay;
    const sign = toTargetDot >= 0 ? 1 : -1;
    const push = Math.max(bridge.width, bridge.height) * 0.65 + 48;
    const pt = clampToMap(bridge.x + ax * sign * push, bridge.y + ay * sign * push, world);
    return { x: pt.x, y: pt.y, afterBridge: true };
  }

  const dx = centroidX - targetX;
  const dy = centroidY - targetY;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const pt = clampToMap(
    targetX + ux * doctrine.rallyDistance,
    targetY + uy * doctrine.rallyDistance,
    world
  );
  return { x: pt.x, y: pt.y, afterBridge: false };
}

function getOrCreateEntry(
  runtime: SquadRuntimeState,
  squadId: string,
  doctrineId: SquadDoctrineId,
  nowSec: number
): SquadEntry {
  let entry = runtime.squads.get(squadId);
  if (!entry) {
    entry = {
      id: squadId,
      doctrineId,
      phase: 'engaging',
      rallyX: 0,
      rallyY: 0,
      rallyAfterBridge: false,
      rallyUntilSec: 0,
      rallyTriggered: false,
      rallyCancelled: false,
      nextEvalSec: nowSec - 1,
      lastSeenSec: nowSec,
      centroidX: 0,
      centroidY: 0,
      dirX: 1,
      dirY: 0,
      moraleRatio: 1,
      routing: false,
      initialCount: 0,
      slotCount: 0,
      slots: [],
      slotIndexById: new Map(),
      vanguardScratch: [],
      rangedScratch: [],
      supportScratch: [],
    };
    runtime.squads.set(squadId, entry);
  }
  entry.doctrineId = doctrineId;
  entry.lastSeenSec = nowSec;
  return entry;
}

function writeSlot(
  entry: SquadEntry,
  slotIdx: number,
  agentId: string,
  role: SquadRole,
  offsetX: number,
  offsetY: number,
  woundedRetreat: boolean
): void {
  let slot = entry.slots[slotIdx];
  if (!slot) {
    slot = { agentId, role, offsetX, offsetY, woundedRetreat };
    entry.slots[slotIdx] = slot;
  } else {
    slot.agentId = agentId;
    slot.role = role;
    slot.offsetX = offsetX;
    slot.offsetY = offsetY;
    slot.woundedRetreat = woundedRetreat;
  }
  entry.slotIndexById.set(agentId, slotIdx);
}

function assignFormationSlots(
  entry: SquadEntry,
  members: Agent[],
  doctrine: SquadDoctrineProfile,
  nearBridge: boolean
): void {
  entry.slotIndexById.clear();
  entry.vanguardScratch.length = 0;
  entry.rangedScratch.length = 0;
  entry.supportScratch.length = 0;

  for (let i = 0; i < members.length; i++) {
    const role = classifyCombatantRole(members[i]);
    if (role === 'ranged') {
      entry.rangedScratch.push(i);
    } else if (role === 'support') {
      entry.supportScratch.push(i);
    } else {
      entry.vanguardScratch.push(i);
    }
  }

  const sizeScale =
    doctrine.id === 'goblin' && members.length >= 5
      ? 1.08
      : doctrine.id === 'goblin' && members.length <= 3
        ? 0.92
        : 1;
  const spacing =
    doctrine.lateralSpacing * sizeScale * (nearBridge ? doctrine.bridgeTightenFactor : 1);
  const dirX = entry.dirX;
  const dirY = entry.dirY;
  const perpX = -dirY;
  const perpY = dirX;

  let slotIdx = 0;

  const vCount = entry.vanguardScratch.length;
  for (let j = 0; j < vCount; j++) {
    const agent = members[entry.vanguardScratch[j]];
    const wounded = agent.needs.health < doctrine.woundedRetreatHpPct;
    const offset = j - (vCount - 1) * 0.5;
    const lateral = offset * spacing;
    let forward = 0;
    if (wounded) {
      forward = -(doctrine.backlineDepth * 0.85);
    } else if (doctrine.formation === 'crescent') {
      forward = Math.min(44, Math.abs(offset) * Math.abs(doctrine.flankCurveDepth));
    } else if (doctrine.formation === 'wedge') {
      forward = -Math.abs(offset) * Math.abs(doctrine.flankCurveDepth);
    } else if (doctrine.formation === 'open_arc') {
      forward = -Math.min(36, Math.abs(offset) * Math.abs(doctrine.flankCurveDepth));
    }
    writeSlot(
      entry,
      slotIdx++,
      agent.id,
      'vanguard',
      perpX * lateral + dirX * forward,
      perpY * lateral + dirY * forward,
      wounded
    );
  }

  const rCount = entry.rangedScratch.length;
  const rSpacing = spacing * 1.15;
  for (let j = 0; j < rCount; j++) {
    const agent = members[entry.rangedScratch[j]];
    const wounded = agent.needs.health < doctrine.woundedRetreatHpPct;
    const offset = j - (rCount - 1) * 0.5;
    const lateral = offset * rSpacing;
    const forward = -doctrine.backlineDepth - (wounded ? 28 : 0);
    writeSlot(
      entry,
      slotIdx++,
      agent.id,
      'ranged',
      perpX * lateral + dirX * forward,
      perpY * lateral + dirY * forward,
      wounded
    );
  }

  const sCount = entry.supportScratch.length;
  const sSpacing = spacing * 0.9;
  for (let j = 0; j < sCount; j++) {
    const agent = members[entry.supportScratch[j]];
    const wounded = agent.needs.health < doctrine.woundedRetreatHpPct;
    const offset = j - (sCount - 1) * 0.5;
    const lateral = offset * sSpacing;
    const forward = -(doctrine.backlineDepth + 18) - (wounded ? 22 : 0);
    writeSlot(
      entry,
      slotIdx++,
      agent.id,
      'support',
      perpX * lateral + dirX * forward,
      perpY * lateral + dirY * forward,
      wounded
    );
  }

  entry.slotCount = slotIdx;
}

export interface SquadEvalInput {
  world: WorldState;
  squadId: string;
  doctrineId: SquadDoctrineId;
  members: Agent[];
  initialCount: number;
  targetX: number;
  targetY: number;
  immediateCancel?: boolean;
  skipRally?: boolean;
  forceRetreat?: boolean;
  leaderDead?: boolean;
  minSize?: number;
}

export interface SquadEvalView {
  doctrine: SquadDoctrineProfile;
  phase: SquadPhase;
  routing: boolean;
  moraleRatio: number;
  rallyX: number;
  rallyY: number;
  rallyAfterBridge: boolean;
  dirX: number;
  dirY: number;
  centroidX: number;
  centroidY: number;
  getSlotWorldPos: (
    agentId: string,
    anchorX: number,
    anchorY: number,
    out: { x: number; y: number }
  ) => boolean;
  isWoundedRetreat: (agentId: string) => boolean;
}

/**
 * Cancela imediatamente qualquer Rally em curso para esquadrões que contenham o agente atingido.
 */
export function cancelSquadRallyOnDamage(world: WorldState, agentId: string): void {
  const runtime = squadRuntimeByWorld.get(world);
  if (!runtime || runtime.squads.size === 0) return;
  for (const entry of runtime.squads.values()) {
    if (entry.phase === 'rallying' && entry.slotIndexById.has(agentId)) {
      entry.phase = 'engaging';
      entry.rallyCancelled = true;
    }
  }
}

export function clearSquadRuntime(world: WorldState, squadId: string): void {
  const runtime = squadRuntimeByWorld.get(world);
  if (!runtime) return;
  runtime.squads.delete(squadId);
}

export function evaluateSquadRuntime(input: SquadEvalInput): SquadEvalView | null {
  const {
    world,
    squadId,
    doctrineId,
    members,
    initialCount,
    targetX,
    targetY,
    immediateCancel = false,
    skipRally = false,
    forceRetreat = false,
    leaderDead = false,
    minSize = SQUAD_MIN_SIZE,
  } = input;

  if (members.length < minSize) {
    return null;
  }

  const nowSec = world.elapsedRealSeconds ?? 0;
  const runtime = getRuntimeState(world);
  if (nowSec - runtime.lastPruneSec >= SQUAD_STALE_PRUNE_SEC) {
    runtime.lastPruneSec = nowSec;
    for (const [id, e] of runtime.squads.entries()) {
      if (nowSec - e.lastSeenSec > SQUAD_STALE_PRUNE_SEC) {
        runtime.squads.delete(id);
      }
    }
  }

  const doctrine = DOCTRINE_PROFILES[doctrineId];
  const entry = getOrCreateEntry(runtime, squadId, doctrineId, nowSec);

  // Checagens rápidas de segurança a cada tick (O(n), zero alocação)
  let anyCloseToTarget = false;
  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    if (Math.hypot(targetX - m.x, targetY - m.y) <= SQUAD_IMMEDIATE_CANCEL_DIST) {
      anyCloseToTarget = true;
      break;
    }
  }

  if ((immediateCancel || anyCloseToTarget) && entry.phase === 'rallying') {
    entry.phase = 'engaging';
    entry.rallyCancelled = true;
  }

  if (forceRetreat || (doctrine.immediateLeaderRout && leaderDead)) {
    entry.routing = true;
    entry.phase = 'retreating';
  }

  const needsEval =
    entry.slotCount === 0 ||
    entry.slotIndexById.size !== members.length ||
    nowSec >= entry.nextEvalSec;

  if (needsEval) {
    let cx = 0;
    let cy = 0;
    let woundedAlive = 0;
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      cx += m.x;
      cy += m.y;
      if (m.needs.health < doctrine.woundedRetreatHpPct) woundedAlive++;
    }
    cx /= members.length;
    cy /= members.length;
    entry.centroidX = cx;
    entry.centroidY = cy;

    const dx = targetX - cx;
    const dy = targetY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > 0.001) {
      entry.dirX = dx / dist;
      entry.dirY = dy / dist;
    }

    entry.initialCount = Math.max(entry.initialCount, initialCount, members.length);
    const totalInitial = Math.max(1, entry.initialCount);
    const deadOrMissing = Math.max(0, totalInitial - members.length);
    const incapacitatedOrLow = deadOrMissing + woundedAlive;
    entry.moraleRatio = Math.max(0, Math.min(1, 1 - incapacitatedOrLow / totalInitial));
    const routThreshold = Math.max(1, Math.ceil(totalInitial * doctrine.moraleRoutRatio));

    if (
      forceRetreat ||
      (doctrine.immediateLeaderRout && leaderDead) ||
      incapacitatedOrLow >= routThreshold
    ) {
      entry.routing = true;
      entry.phase = 'retreating';
    } else if (!entry.routing) {
      if (
        !entry.rallyTriggered &&
        !entry.rallyCancelled &&
        !skipRally &&
        !anyCloseToTarget &&
        !immediateCancel &&
        dist > SQUAD_RALLY_TRIGGER_DIST
      ) {
        const rallyPt = computeSquadRallyPoint(cx, cy, targetX, targetY, world, doctrine);
        entry.rallyX = rallyPt.x;
        entry.rallyY = rallyPt.y;
        entry.rallyAfterBridge = rallyPt.afterBridge;
        entry.rallyUntilSec = nowSec + doctrine.rallyMaxSec;
        entry.rallyTriggered = true;
        entry.phase = 'rallying';
      } else if (entry.phase === 'rallying') {
        const allAtRally = members.every((m) => {
          const dRally = Math.hypot(m.x - entry.rallyX, m.y - entry.rallyY);
          if (entry.rallyAfterBridge && world.map.river.length >= 2) {
            return (
              arePointsSameSideOfRiver(m.x, m.y, targetX, targetY, world.map) &&
              dRally <= 76
            );
          }
          return dRally <= 72;
        });
        if (allAtRally || nowSec >= entry.rallyUntilSec) {
          entry.phase = 'engaging';
        }
      } else {
        entry.phase = 'engaging';
      }
    }

    const bridge = world.map.bridge;
    const nearBridge =
      Boolean(bridge && isBridgeActive(bridge)) &&
      Math.hypot(cx - bridge!.x, cy - bridge!.y) <= 220;

    assignFormationSlots(entry, members, doctrine, nearBridge);
    entry.nextEvalSec = nowSec + SQUAD_EVAL_INTERVAL_SEC;
  }

  return {
    doctrine,
    phase: entry.phase,
    routing: entry.routing,
    moraleRatio: entry.moraleRatio,
    rallyX: entry.rallyX,
    rallyY: entry.rallyY,
    rallyAfterBridge: entry.rallyAfterBridge,
    dirX: entry.dirX,
    dirY: entry.dirY,
    centroidX: entry.centroidX,
    centroidY: entry.centroidY,
    getSlotWorldPos: (agentId, anchorX, anchorY, out) => {
      const idx = entry.slotIndexById.get(agentId);
      if (idx === undefined || idx >= entry.slotCount) {
        out.x = anchorX;
        out.y = anchorY;
        return false;
      }
      const slot = entry.slots[idx];
      out.x = Math.max(80, Math.min(world.map.width - 80, anchorX + slot.offsetX));
      out.y = Math.max(80, Math.min(world.map.height - 80, anchorY + slot.offsetY));
      return true;
    },
    isWoundedRetreat: (agentId) => {
      const idx = entry.slotIndexById.get(agentId);
      if (idx === undefined || idx >= entry.slotCount) return false;
      return entry.slots[idx].woundedRetreat;
    },
  };
}
