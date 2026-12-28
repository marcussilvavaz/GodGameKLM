import type { WorldState } from '../types/world';
import {
  getBackstageSink,
  getBackstageStep,
  getBackstageTraceFilter,
  isBackstageActive,
  recordLedgerFlow,
  setBackstageCoinDeltaObserver,
  setBackstageLedgerFlowObserver,
  setBackstageTraceFilter,
  type CoinDeltaCategory,
  type CoinDeltaSummary,
  type CoinsAggregateSnapshot,
  type DailyLedgerReconciliation,
  type LedgerCompartment,
  type LedgerFlowEntry,
  type LedgerFlowKind,
  type LedgerReconciliationRow,
  type LedgerResource,
} from './backstageHistory';

/**
 * Ledger dos 7 Compartimentos & Reconciliação Diária (v0.41.6 · Onda 1)
 *
 * - 100% browser-safe (zero `node:*`, zero bytes no save).
 * - Recursos com reconciliação estrita na Onda 1:
 *   `food`, `wood`, `pelts`, `herbs`, `medicine`, `plunder`, `pouch_count`.
 * - `coins` é registrado como saldo agregado diário (sem acoplar 105 pontos de mutação).
 * - Pré-fechamento automático de agentes mortos/removidos (`lost_on_death`) e
 *   acampamentos destruídos/removidos (`camp_destroyed`), rastreando IDs já liquidados
 *   para nunca recontar no dia seguinte.
 */

export interface TrackedCellSpec {
  compartment: Exclude<LedgerCompartment, 'external'>;
  resource: LedgerResource;
}

export const LEDGER_TRACKED_CELLS: readonly TrackedCellSpec[] = [
  { compartment: 'village_stock', resource: 'food' },
  { compartment: 'village_stock', resource: 'wood' },
  { compartment: 'village_stock', resource: 'pelts' },
  { compartment: 'agent_carry', resource: 'food' },
  { compartment: 'agent_carry', resource: 'wood' },
  { compartment: 'agent_carry', resource: 'pelts' },
  { compartment: 'stall', resource: 'food' },
  { compartment: 'stall', resource: 'pelts' },
  { compartment: 'apothecary', resource: 'herbs' },
  { compartment: 'apothecary', resource: 'medicine' },
  { compartment: 'camp_stock', resource: 'food' },
  { compartment: 'camp_stock', resource: 'wood' },
  { compartment: 'camp_stock', resource: 'plunder' },
  { compartment: 'loot_pouch', resource: 'pouch_count' },
] as const;

export const ALL_LEDGER_RESOURCES: readonly LedgerResource[] = [
  'food',
  'wood',
  'pelts',
  'herbs',
  'medicine',
  'plunder',
  'pouch_count',
] as const;

export const ALL_COIN_DELTA_CATEGORIES: readonly CoinDeltaCategory[] = [
  'stall_trade',
  'caravan_trade',
  'guild_contracts',
  'loot_and_dungeons',
  'lifecycle_spawn',
  'plunder_extortion_other',
] as const;

function createEmptyCoinDeltas(): Record<CoinDeltaCategory, CoinDeltaSummary> {
  return {
    stall_trade: { minted: 0, spent: 0, net: 0 },
    caravan_trade: { minted: 0, spent: 0, net: 0 },
    guild_contracts: { minted: 0, spent: 0, net: 0 },
    loot_and_dungeons: { minted: 0, spent: 0, net: 0 },
    lifecycle_spawn: { minted: 0, spent: 0, net: 0 },
    plunder_extortion_other: { minted: 0, spent: 0, net: 0 },
  };
}

function cellKey(compartment: Exclude<LedgerCompartment, 'external'>, resource: LedgerResource): string {
  return `${compartment}::${resource}`;
}

export interface AgentCarryEntry {
  food: number;
  wood: number;
  pelts: number;
}

export interface CampStockEntry {
  food: number;
  wood: number;
  plunder: number;
  state: 'active' | 'destroyed';
}

export interface WorldLedgerSnapshot {
  cells: Record<string, number>;
  aliveAgentCarry: Map<string, AgentCarryEntry>;
  activeCampStock: Map<string, CampStockEntry>;
  coinsAggregate: CoinsAggregateSnapshot;
}

export function computeCoinsAggregate(world: WorldState): CoinsAggregateSnapshot {
  let villages = 0;
  for (const v of world.villages ?? []) {
    const vCoins = (v as { coins?: number }).coins;
    if (typeof vCoins === 'number' && Number.isFinite(vCoins)) villages += vCoins;
  }
  let agentsAlive = 0;
  for (const a of world.agents ?? []) {
    if (a.alive && Number.isFinite(a.coins)) agentsAlive += a.coins;
  }
  let stalls = 0;
  for (const s of world.structures ?? []) {
    if (s.kind === 'market_stall' && s.complete && Number.isFinite(s.stallCoins)) {
      stalls += s.stallCoins ?? 0;
    }
  }
  const caravan =
    world.merchantCaravan && Number.isFinite(world.merchantCaravan.coins)
      ? world.merchantCaravan.coins
      : 0;
  let lootPouches = 0;
  for (const p of world.lootPouches ?? []) {
    if (Number.isFinite(p.coins)) lootPouches += p.coins;
  }
  return {
    total: villages + agentsAlive + stalls + caravan + lootPouches,
    villages,
    agentsAlive,
    stalls,
    caravan,
    lootPouches,
  };
}

export function computeWorldLedgerSnapshot(world: WorldState): WorldLedgerSnapshot {
  const cells: Record<string, number> = {};
  for (const spec of LEDGER_TRACKED_CELLS) {
    cells[cellKey(spec.compartment, spec.resource)] = 0;
  }

  for (const v of world.villages ?? []) {
    cells[cellKey('village_stock', 'food')] += Number.isFinite(v.food) ? v.food : 0;
    cells[cellKey('village_stock', 'wood')] += Number.isFinite(v.wood) ? v.wood : 0;
    cells[cellKey('village_stock', 'pelts')] += Number.isFinite(v.pelts) ? (v.pelts ?? 0) : 0;
  }

  const aliveAgentCarry = new Map<string, AgentCarryEntry>();
  for (const a of world.agents ?? []) {
    if (!a.alive) continue;
    const food = Number.isFinite(a.carryingFood) ? a.carryingFood : 0;
    const wood = Number.isFinite(a.carryingWood) ? a.carryingWood : 0;
    const pelts = Number.isFinite(a.carryingPelts) ? (a.carryingPelts ?? 0) : 0;
    cells[cellKey('agent_carry', 'food')] += food;
    cells[cellKey('agent_carry', 'wood')] += wood;
    cells[cellKey('agent_carry', 'pelts')] += pelts;
    if (food > 0 || wood > 0 || pelts > 0) {
      aliveAgentCarry.set(a.id, { food, wood, pelts });
    }
  }

  for (const s of world.structures ?? []) {
    if (!s.complete) continue;
    if (s.kind === 'market_stall') {
      cells[cellKey('stall', 'food')] += Number.isFinite(s.stallFood) ? (s.stallFood ?? 0) : 0;
      cells[cellKey('stall', 'pelts')] += Number.isFinite(s.stallPelts) ? (s.stallPelts ?? 0) : 0;
    } else if (s.kind === 'herbalist_hut') {
      cells[cellKey('apothecary', 'herbs')] += Number.isFinite(s.herbStock) ? (s.herbStock ?? 0) : 0;
      cells[cellKey('apothecary', 'medicine')] += Number.isFinite(s.medicineStock)
        ? (s.medicineStock ?? 0)
        : 0;
    }
  }

  const activeCampStock = new Map<string, CampStockEntry>();
  for (const c of world.goblinCamps ?? []) {
    if (c.state !== 'active') continue;
    const food = Number.isFinite(c.food) ? c.food : 0;
    const wood = Number.isFinite(c.wood) ? c.wood : 0;
    const plunder = Number.isFinite(c.plunder) ? c.plunder : 0;
    cells[cellKey('camp_stock', 'food')] += food;
    cells[cellKey('camp_stock', 'wood')] += wood;
    cells[cellKey('camp_stock', 'plunder')] += plunder;
    activeCampStock.set(c.id, { food, wood, plunder, state: c.state });
  }
  for (const c of world.banditCamps ?? []) {
    if (c.state !== 'active') continue;
    const food = Number.isFinite(c.food) ? (c.food ?? 0) : 0;
    const plunder = Number.isFinite(c.plunder) ? c.plunder : 0;
    cells[cellKey('camp_stock', 'food')] += food;
    cells[cellKey('camp_stock', 'plunder')] += plunder;
    activeCampStock.set(c.id, { food, wood: 0, plunder, state: c.state });
  }

  cells[cellKey('loot_pouch', 'pouch_count')] = world.lootPouches?.length ?? 0;

  return {
    cells,
    aliveAgentCarry,
    activeCampStock,
    coinsAggregate: computeCoinsAggregate(world),
  };
}

/**
 * Acumulador em memória do Ledger (1 instância por run ativa).
 * Evita despejar milhares de linhas de "comeu 1 comida" no JSONL.
 */
export class BackstageLedgerTracker {
  private opening: WorldLedgerSnapshot;
  private inbound: Record<string, number> = {};
  private outbound: Record<string, number> = {};
  private flowsByKind: Record<LedgerFlowKind, number> = {
    transfer: 0,
    created: 0,
    consumed: 0,
    discarded_overflow: 0,
  };
  private externalTotals: Record<
    LedgerResource,
    { created: number; consumed: number; discarded_overflow: number }
  > = {
    food: { created: 0, consumed: 0, discarded_overflow: 0 },
    wood: { created: 0, consumed: 0, discarded_overflow: 0 },
    pelts: { created: 0, consumed: 0, discarded_overflow: 0 },
    herbs: { created: 0, consumed: 0, discarded_overflow: 0 },
    medicine: { created: 0, consumed: 0, discarded_overflow: 0 },
    plunder: { created: 0, consumed: 0, discarded_overflow: 0 },
    pouch_count: { created: 0, consumed: 0, discarded_overflow: 0 },
  };
  private coinDeltas: Record<CoinDeltaCategory, CoinDeltaSummary> = createEmptyCoinDeltas();
  private liquidatedDeadAgentIds = new Set<string>();
  private liquidatedDestroyedCampIds = new Set<string>();
  private lastKnownAliveCarry = new Map<string, AgentCarryEntry>();
  private lastKnownActiveCamps = new Map<string, CampStockEntry>();

  constructor(world: WorldState) {
    this.opening = computeWorldLedgerSnapshot(world);
    this.lastKnownAliveCarry = new Map(this.opening.aliveAgentCarry);
    this.lastKnownActiveCamps = new Map(this.opening.activeCampStock);
    this.resetDeltas();
  }

  private resetDeltas(): void {
    this.inbound = {};
    this.outbound = {};
    for (const spec of LEDGER_TRACKED_CELLS) {
      const k = cellKey(spec.compartment, spec.resource);
      this.inbound[k] = 0;
      this.outbound[k] = 0;
    }
    this.flowsByKind = {
      transfer: 0,
      created: 0,
      consumed: 0,
      discarded_overflow: 0,
    };
    for (const r of ALL_LEDGER_RESOURCES) {
      this.externalTotals[r] = { created: 0, consumed: 0, discarded_overflow: 0 };
    }
    for (const c of ALL_COIN_DELTA_CATEGORIES) {
      this.coinDeltas[c] = { minted: 0, spent: 0, net: 0 };
    }
  }

  public recordCoinDelta(category: CoinDeltaCategory, delta: number): void {
    const slot = this.coinDeltas[category];
    if (!slot) return;
    if (delta > 0) slot.minted += delta;
    else if (delta < 0) slot.spent += -delta;
    slot.net += delta;
  }

  /**
   * Atualiza o saldo observado de um agente vivo (para liquidar com exatidão caso morra ou seja podado).
   */
  public trackAgentSnapshot(world: WorldState): void {
    for (const a of world.agents ?? []) {
      if (!a.alive) continue;
      const food = Number.isFinite(a.carryingFood) ? a.carryingFood : 0;
      const wood = Number.isFinite(a.carryingWood) ? a.carryingWood : 0;
      const pelts = Number.isFinite(a.carryingPelts) ? (a.carryingPelts ?? 0) : 0;
      if (food > 0 || wood > 0 || pelts > 0) {
        this.lastKnownAliveCarry.set(a.id, { food, wood, pelts });
      }
    }
  }

  public markAgentLiquidated(agentId: string): void {
    this.liquidatedDeadAgentIds.add(agentId);
    this.lastKnownAliveCarry.delete(agentId);
  }

  public recordFlow(flow: LedgerFlowEntry): void {
    this.flowsByKind[flow.flowKind] += 1;
    if (flow.from !== 'external') {
      const k = cellKey(flow.from, flow.resource);
      this.outbound[k] = (this.outbound[k] ?? 0) + flow.amount;
    } else if (flow.flowKind === 'created') {
      this.externalTotals[flow.resource].created += flow.amount;
    }
    if (flow.to !== 'external') {
      const k = cellKey(flow.to, flow.resource);
      this.inbound[k] = (this.inbound[k] ?? 0) + flow.amount;
    } else if (flow.flowKind === 'consumed') {
      this.externalTotals[flow.resource].consumed += flow.amount;
    } else if (flow.flowKind === 'discarded_overflow') {
      this.externalTotals[flow.resource].discarded_overflow += flow.amount;
    }
    if (flow.to === 'agent_carry' && flow.entityId) {
      const cur = this.lastKnownAliveCarry.get(flow.entityId) ?? { food: 0, wood: 0, pelts: 0 };
      if (flow.resource === 'food') cur.food += flow.amount;
      else if (flow.resource === 'wood') cur.wood += flow.amount;
      else if (flow.resource === 'pelts') cur.pelts += flow.amount;
      this.lastKnownAliveCarry.set(flow.entityId, cur);
    }
    if (flow.from === 'agent_carry' && flow.entityId) {
      const cur = this.lastKnownAliveCarry.get(flow.entityId);
      if (cur) {
        if (flow.resource === 'food') cur.food = Math.max(0, cur.food - flow.amount);
        else if (flow.resource === 'wood') cur.wood = Math.max(0, cur.wood - flow.amount);
        else if (flow.resource === 'pelts') cur.pelts = Math.max(0, cur.pelts - flow.amount);
      }
    }
    if (flow.to === 'camp_stock' && flow.campId) {
      const cur = this.lastKnownActiveCamps.get(flow.campId) ?? { food: 0, wood: 0, plunder: 0, state: 'active' as const };
      if (flow.resource === 'food') cur.food += flow.amount;
      else if (flow.resource === 'wood') cur.wood += flow.amount;
      else if (flow.resource === 'plunder') cur.plunder += flow.amount;
      this.lastKnownActiveCamps.set(flow.campId, cur);
    }
    if (flow.from === 'camp_stock' && flow.campId) {
      const cur = this.lastKnownActiveCamps.get(flow.campId);
      if (cur) {
        if (flow.resource === 'food') cur.food = Math.max(0, cur.food - flow.amount);
        else if (flow.resource === 'wood') cur.wood = Math.max(0, cur.wood - flow.amount);
        else if (flow.resource === 'plunder') cur.plunder = Math.max(0, cur.plunder - flow.amount);
      }
    }
  }

  /**
   * Liquida carga restante de agentes que morreram/foram removidos desde a abertura do dia
   * e saldo residual de acampamentos que foram destruídos/removidos.
   * Rastreia os IDs já liquidados para jamais recontar no dia seguinte.
   */
  public liquidateLostEntities(world: WorldState): void {
    const aliveIds = new Set<string>();
    const agentById = new Map<string, WorldState['agents'][number]>();
    for (const a of world.agents ?? []) {
      agentById.set(a.id, a);
      if (a.alive) aliveIds.add(a.id);
    }

    for (const [agentId, prevCarry] of this.lastKnownAliveCarry.entries()) {
      if (aliveIds.has(agentId) || this.liquidatedDeadAgentIds.has(agentId)) continue;
      this.liquidatedDeadAgentIds.add(agentId);
      const current = agentById.get(agentId);
      // Se o agente morreu com carry zerado explicitamente (ex: canibalismo), nada resta a liquidar
      const remFood = current ? (Number.isFinite(current.carryingFood) ? current.carryingFood : 0) : prevCarry.food;
      const remWood = current ? (Number.isFinite(current.carryingWood) ? current.carryingWood : 0) : prevCarry.wood;
      const remPelts = current ? (Number.isFinite(current.carryingPelts) ? (current.carryingPelts ?? 0) : 0) : prevCarry.pelts;
      if (remFood > 0) {
        recordLedgerFlow('food', 'discarded_overflow', 'agent_carry', 'external', remFood, 'lost_on_death', {
          entityId: agentId,
          time: world.time,
        });
      }
      if (remWood > 0) {
        recordLedgerFlow('wood', 'discarded_overflow', 'agent_carry', 'external', remWood, 'lost_on_death', {
          entityId: agentId,
          time: world.time,
        });
      }
      if (remPelts > 0) {
        recordLedgerFlow('pelts', 'discarded_overflow', 'agent_carry', 'external', remPelts, 'lost_on_death', {
          entityId: agentId,
          time: world.time,
        });
      }
      this.lastKnownAliveCarry.delete(agentId);
    }

    // Também captura agentes que nasceram/receberam carga e morreram no mesmo dia
    for (const a of world.agents ?? []) {
      if (a.alive || this.liquidatedDeadAgentIds.has(a.id)) continue;
      const remFood = Number.isFinite(a.carryingFood) ? a.carryingFood : 0;
      const remWood = Number.isFinite(a.carryingWood) ? a.carryingWood : 0;
      const remPelts = Number.isFinite(a.carryingPelts) ? (a.carryingPelts ?? 0) : 0;
      if (remFood <= 0 && remWood <= 0 && remPelts <= 0) {
        this.liquidatedDeadAgentIds.add(a.id);
        this.lastKnownAliveCarry.delete(a.id);
        continue;
      }
      this.liquidatedDeadAgentIds.add(a.id);
      if (remFood > 0) {
        recordLedgerFlow('food', 'discarded_overflow', 'agent_carry', 'external', remFood, 'lost_on_death', {
          entityId: a.id,
          time: world.time,
        });
      }
      if (remWood > 0) {
        recordLedgerFlow('wood', 'discarded_overflow', 'agent_carry', 'external', remWood, 'lost_on_death', {
          entityId: a.id,
          time: world.time,
        });
      }
      if (remPelts > 0) {
        recordLedgerFlow('pelts', 'discarded_overflow', 'agent_carry', 'external', remPelts, 'lost_on_death', {
          entityId: a.id,
          time: world.time,
        });
      }
      this.lastKnownAliveCarry.delete(a.id);
    }

    const activeCampIds = new Set<string>();
    const inactiveCamps: Array<{ id: string; food: number; wood: number; plunder: number }> = [];
    for (const c of world.goblinCamps ?? []) {
      if (c.state === 'active') activeCampIds.add(c.id);
      else inactiveCamps.push({ id: c.id, food: c.food, wood: c.wood, plunder: c.plunder });
    }
    for (const c of world.banditCamps ?? []) {
      if (c.state === 'active') activeCampIds.add(c.id);
      else inactiveCamps.push({ id: c.id, food: c.food ?? 0, wood: 0, plunder: c.plunder });
    }
    for (const [campId, prevStock] of this.lastKnownActiveCamps.entries()) {
      if (activeCampIds.has(campId) || this.liquidatedDestroyedCampIds.has(campId)) continue;
      this.liquidatedDestroyedCampIds.add(campId);
      const curCamp = inactiveCamps.find((ic) => ic.id === campId);
      const remFood = curCamp ? (Number.isFinite(curCamp.food) ? curCamp.food : 0) : prevStock.food;
      const remWood = curCamp ? (Number.isFinite(curCamp.wood) ? curCamp.wood : 0) : prevStock.wood;
      const remPlunder = curCamp ? (Number.isFinite(curCamp.plunder) ? curCamp.plunder : 0) : prevStock.plunder;
      if (remFood > 0) {
        recordLedgerFlow('food', 'discarded_overflow', 'camp_stock', 'external', remFood, 'camp_destroyed', {
          campId,
          time: world.time,
        });
      }
      if (remWood > 0) {
        recordLedgerFlow('wood', 'discarded_overflow', 'camp_stock', 'external', remWood, 'camp_destroyed', {
          campId,
          time: world.time,
        });
      }
      if (remPlunder > 0) {
        recordLedgerFlow('plunder', 'discarded_overflow', 'camp_stock', 'external', remPlunder, 'camp_destroyed', {
          campId,
          time: world.time,
        });
      }
      this.lastKnownActiveCamps.delete(campId);
    }
    for (const ic of inactiveCamps) {
      if (this.liquidatedDestroyedCampIds.has(ic.id)) continue;
      this.liquidatedDestroyedCampIds.add(ic.id);
      const remFood = Number.isFinite(ic.food) ? ic.food : 0;
      const remWood = Number.isFinite(ic.wood) ? ic.wood : 0;
      const remPlunder = Number.isFinite(ic.plunder) ? ic.plunder : 0;
      if (remFood > 0) {
        recordLedgerFlow('food', 'discarded_overflow', 'camp_stock', 'external', remFood, 'camp_destroyed', {
          campId: ic.id,
          time: world.time,
        });
      }
      if (remWood > 0) {
        recordLedgerFlow('wood', 'discarded_overflow', 'camp_stock', 'external', remWood, 'camp_destroyed', {
          campId: ic.id,
          time: world.time,
        });
      }
      if (remPlunder > 0) {
        recordLedgerFlow('plunder', 'discarded_overflow', 'camp_stock', 'external', remPlunder, 'camp_destroyed', {
          campId: ic.id,
          time: world.time,
        });
      }
      this.lastKnownActiveCamps.delete(ic.id);
    }
  }

  /**
   * Fecha o período (dia ou checkpoint), calcula `unexplainedDelta` por `(compartimento, recurso)`,
   * arma o auto-`traceFilter` restrito (máx. 2 dias no par divergente) se houver anomalia
   * e reinicia o saldo de abertura para o próximo ciclo.
   */
  public closePeriod(
    world: WorldState,
    runId: string,
    step: number,
    options?: { checkpoint?: boolean }
  ): DailyLedgerReconciliation {
    this.liquidateLostEntities(world);
    const closing = computeWorldLedgerSnapshot(world);
    const rows: LedgerReconciliationRow[] = [];
    const divergentCells: DailyLedgerReconciliation['divergentCells'] = [];
    let totalUnexplainedAbs = 0;

    for (const spec of LEDGER_TRACKED_CELLS) {
      const k = cellKey(spec.compartment, spec.resource);
      const opening = this.opening.cells[k] ?? 0;
      const inbound = this.inbound[k] ?? 0;
      const outbound = this.outbound[k] ?? 0;
      const expectedClosing = opening + inbound - outbound;
      const actualClosing = closing.cells[k] ?? 0;
      const unexplainedDelta = Math.round((actualClosing - expectedClosing) * 1000) / 1000;
      rows.push({
        compartment: spec.compartment,
        resource: spec.resource,
        opening,
        inbound,
        outbound,
        expectedClosing,
        actualClosing,
        unexplainedDelta,
      });
      if (Math.abs(unexplainedDelta) > 0.001) {
        totalUnexplainedAbs += Math.abs(unexplainedDelta);
        divergentCells.push({
          compartment: spec.compartment,
          resource: spec.resource,
          delta: unexplainedDelta,
        });
      }
    }

    const report: DailyLedgerReconciliation = {
      runId,
      step,
      year: world.time.year,
      season: world.time.season,
      day: world.time.totalDays,
      dayOfSeason: world.time.dayOfSeason,
      ...(options?.checkpoint ? { checkpoint: true } : {}),
      rows,
      totalUnexplainedAbs: Math.round(totalUnexplainedAbs * 1000) / 1000,
      divergentCells,
      flowsByKind: { ...this.flowsByKind },
      coinsAggregate: closing.coinsAggregate,
      coinDeltasByCategory: {
        stall_trade: { ...this.coinDeltas.stall_trade },
        caravan_trade: { ...this.coinDeltas.caravan_trade },
        guild_contracts: { ...this.coinDeltas.guild_contracts },
        loot_and_dungeons: { ...this.coinDeltas.loot_and_dungeons },
        lifecycle_spawn: { ...this.coinDeltas.lifecycle_spawn },
        plunder_extortion_other: { ...this.coinDeltas.plunder_extortion_other },
      },
      externalTotals: {
        food: { ...this.externalTotals.food },
        wood: { ...this.externalTotals.wood },
        pelts: { ...this.externalTotals.pelts },
        herbs: { ...this.externalTotals.herbs },
        medicine: { ...this.externalTotals.medicine },
        plunder: { ...this.externalTotals.plunder },
        pouch_count: { ...this.externalTotals.pouch_count },
      },
    };

    // Freio de disco no auto-traceFilter: restringe ao 1º par (compartimento, recurso) divergente por até 2 dias
    if (divergentCells.length > 0 && !getBackstageTraceFilter()) {
      const first = divergentCells[0];
      setBackstageTraceFilter({
        compartment: first.compartment,
        resource: first.resource,
        untilDay: world.time.totalDays + 2,
        autoActivated: true,
      });
    } else {
      const current = getBackstageTraceFilter();
      if (current?.autoActivated && world.time.totalDays > current.untilDay) {
        setBackstageTraceFilter(null);
      }
    }

    this.opening = closing;
    this.lastKnownAliveCarry = new Map(closing.aliveAgentCarry);
    this.lastKnownActiveCamps = new Map(closing.activeCampStock);
    this.resetDeltas();
    return report;
  }
}

let activeLedgerTracker: BackstageLedgerTracker | null = null;

export function initActiveLedgerTracker(world: WorldState): BackstageLedgerTracker {
  activeLedgerTracker = new BackstageLedgerTracker(world);
  setBackstageLedgerFlowObserver((flow) => {
    activeLedgerTracker?.recordFlow(flow);
  });
  setBackstageCoinDeltaObserver((category, delta) => {
    activeLedgerTracker?.recordCoinDelta(category, delta);
  });
  return activeLedgerTracker;
}

export function clearActiveLedgerTracker(): void {
  activeLedgerTracker = null;
  setBackstageLedgerFlowObserver(null);
  setBackstageCoinDeltaObserver(null);
}

export function getActiveLedgerTracker(): BackstageLedgerTracker | null {
  return activeLedgerTracker;
}

export function trackAgentCarryBeforeDeath(agent: {
  id: string;
  alive: boolean;
  carryingFood?: number;
  carryingWood?: number;
  carryingPelts?: number;
}): void {
  if (!isBackstageActive()) return;
  const food = Number.isFinite(agent.carryingFood) ? (agent.carryingFood ?? 0) : 0;
  const wood = Number.isFinite(agent.carryingWood) ? (agent.carryingWood ?? 0) : 0;
  const pelts = Number.isFinite(agent.carryingPelts) ? (agent.carryingPelts ?? 0) : 0;
  if (food > 0) {
    recordLedgerFlow('food', 'discarded_overflow', 'agent_carry', 'external', food, 'lost_on_death', {
      entityId: agent.id,
    });
  }
  if (wood > 0) {
    recordLedgerFlow('wood', 'discarded_overflow', 'agent_carry', 'external', wood, 'lost_on_death', {
      entityId: agent.id,
    });
  }
  if (pelts > 0) {
    recordLedgerFlow('pelts', 'discarded_overflow', 'agent_carry', 'external', pelts, 'lost_on_death', {
      entityId: agent.id,
    });
  }
  activeLedgerTracker?.markAgentLiquidated(agent.id);
}

export function closeBackstageLedgerDay(
  world: WorldState,
  options?: { checkpoint?: boolean }
): DailyLedgerReconciliation | null {
  if (!isBackstageActive()) return null;
  const sink = getBackstageSink();
  if (!sink) return null;
  if (!activeLedgerTracker) return null;
  const report = activeLedgerTracker.closePeriod(world, sink.runId, getBackstageStep(), options);
  sink.onDayClose?.(report);
  return report;
}

export function forwardLedgerFlowToActiveTracker(flow: LedgerFlowEntry): void {
  activeLedgerTracker?.recordFlow(flow);
}
