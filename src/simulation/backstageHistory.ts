import type { Season, WorldState, WorldTime } from '../types/world';

/**
 * Histórico de Bastidores — Núcleo Browser-Safe (v0.41.6 · Onda 1)
 *
 * - ZERO imports de `node:*` (seguro para bundle web Vite).
 * - ZERO bytes em `WorldState` / `localStorage` (`SAVE_VERSION = 1` intacto).
 * - ZERO consumo de `rng()` ou `world.nextId++` (determinismo bit-a-bit OFF vs. ON).
 * - Fast-path O(1): quando `activeSink === null`, todas as chamadas retornam imediatamente.
 */

export type BackstageSystem =
  | 'engine'
  | 'diplomacy'
  | 'economy'
  | 'social'
  | 'council'
  | 'clans'
  | 'guild'
  | 'dungeon'
  | 'combat'
  | 'medicine'
  | 'faith'
  | 'goblins'
  | 'bandits'
  | 'nemesis'
  | 'fauna'
  | 'monsters'
  | 'weather'
  | 'events'
  | 'ledger';

export type BackstageAttachmentTarget =
  | 'world.events'
  | 'agent.diary'
  | 'village.history'
  | 'clan.history'
  | 'world.chronicles'
  | 'guildParty.history';

export type LedgerCompartment =
  | 'village_stock'
  | 'agent_carry'
  | 'stall'
  | 'apothecary'
  | 'camp_stock'
  | 'loot_pouch'
  | 'external';

export type LedgerFlowKind = 'transfer' | 'created' | 'consumed' | 'discarded_overflow';

export type LedgerResource =
  | 'food'
  | 'wood'
  | 'pelts'
  | 'herbs'
  | 'medicine'
  | 'plunder'
  | 'pouch_count';

export interface BackstageRecord {
  runId: string;
  step: number;
  seq: number;
  year: number;
  season: Season;
  day: number;
  dayOfSeason: number;
  system: BackstageSystem;
  kind: string;
  causeId?: string;
  parentId?: string;
  isAttachment?: true;
  attachmentTarget?: BackstageAttachmentTarget;
  actorId?: string;
  targetId?: string;
  villageId?: string;
  campId?: string;
  summary?: string;
  data?: Record<string, unknown>;
}

export interface LedgerFlowEntry {
  runId: string;
  step: number;
  seq: number;
  year: number;
  season: Season;
  day: number;
  resource: LedgerResource;
  flowKind: LedgerFlowKind;
  from: LedgerCompartment;
  to: LedgerCompartment;
  amount: number;
  reason: string;
  causeId?: string;
  entityId?: string;
  villageId?: string;
  campId?: string;
}

export interface LedgerReconciliationRow {
  compartment: Exclude<LedgerCompartment, 'external'>;
  resource: LedgerResource;
  opening: number;
  inbound: number;
  outbound: number;
  expectedClosing: number;
  actualClosing: number;
  unexplainedDelta: number;
}

export type CoinDeltaCategory =
  | 'stall_trade'
  | 'caravan_trade'
  | 'guild_contracts'
  | 'loot_and_dungeons'
  | 'lifecycle_spawn'
  | 'plunder_extortion_other';

export interface CoinDeltaSummary {
  minted: number;
  spent: number;
  net: number;
}

export interface CoinsAggregateSnapshot {
  total: number;
  villages: number;
  agentsAlive: number;
  stalls: number;
  caravan: number;
  lootPouches: number;
}

export interface DailyLedgerReconciliation {
  runId: string;
  step: number;
  year: number;
  season: Season;
  day: number;
  dayOfSeason: number;
  checkpoint?: boolean;
  rows: LedgerReconciliationRow[];
  totalUnexplainedAbs: number;
  divergentCells: Array<{ compartment: Exclude<LedgerCompartment, 'external'>; resource: LedgerResource; delta: number }>;
  flowsByKind: Record<LedgerFlowKind, number>;
  coinsAggregate: CoinsAggregateSnapshot;
  coinDeltasByCategory: Record<CoinDeltaCategory, CoinDeltaSummary>;
  externalTotals: Record<LedgerResource, { created: number; consumed: number; discarded_overflow: number }>;
}

export interface BackstageTraceFilter {
  compartment?: Exclude<LedgerCompartment, 'external'>;
  resource?: LedgerResource;
  untilDay: number;
  autoActivated?: boolean;
}

export interface BackstageSink {
  readonly runId: string;
  onRecord(record: BackstageRecord): void;
  onLedgerFlow?(flow: LedgerFlowEntry): void;
  onDayClose?(reconciliation: DailyLedgerReconciliation): void;
  onYearClose?(year: number, step: number, day: number, season: Season): void;
}

interface BackstageRuntimeState {
  sink: BackstageSink;
  world: WorldState | null;
  step: number;
  seq: number;
  causeSeq: number;
  causeStack: string[];
}

let activeState: BackstageRuntimeState | null = null;
let traceFilter: BackstageTraceFilter | null = null;
let ledgerFlowObserver: ((flow: LedgerFlowEntry) => void) | null = null;
let coinDeltaObserver: ((category: CoinDeltaCategory, delta: number) => void) | null = null;

export function setBackstageLedgerFlowObserver(
  observer: ((flow: LedgerFlowEntry) => void) | null
): void {
  ledgerFlowObserver = observer;
}

export function setBackstageCoinDeltaObserver(
  observer: ((category: CoinDeltaCategory, delta: number) => void) | null
): void {
  coinDeltaObserver = observer;
}

export function setBackstageSink(
  sink: BackstageSink | null,
  options?: { initialStep?: number; world?: WorldState | null }
): void {
  if (!sink) {
    activeState = null;
    traceFilter = null;
    ledgerFlowObserver = null;
    coinDeltaObserver = null;
    return;
  }
  activeState = {
    sink,
    world: options?.world ?? null,
    step: Math.max(0, Math.floor(options?.initialStep ?? 0)),
    seq: 0,
    causeSeq: 0,
    causeStack: [],
  };
}

export function getBackstageSink(): BackstageSink | null {
  return activeState ? activeState.sink : null;
}

export function isBackstageActive(): boolean {
  return activeState !== null;
}

export function getBackstageStep(): number {
  return activeState ? activeState.step : 0;
}

export function setBackstageStep(step: number): void {
  if (!activeState) return;
  activeState.step = Math.max(0, Math.floor(step));
}

export function getBackstageWorld(): WorldState | null {
  return activeState ? activeState.world : null;
}

export function getCurrentCauseId(): string | undefined {
  if (!activeState || activeState.causeStack.length === 0) return undefined;
  return activeState.causeStack[activeState.causeStack.length - 1];
}

export function isInsideBackstageCause(): boolean {
  return activeState !== null && activeState.causeStack.length > 0;
}

export function setBackstageTraceFilter(filter: BackstageTraceFilter | null): void {
  traceFilter = filter;
}

export function getBackstageTraceFilter(): BackstageTraceFilter | null {
  return traceFilter;
}

/**
 * Marca início de um passo de simulação (incrementa `step` monotonicamente a partir de `forkStep`).
 */
export function beginBackstageStep(world: WorldState): void {
  if (!activeState) return;
  activeState.world = world;
  activeState.step += 1;
}

/**
 * Atualiza a referência do mundo ativo sem incrementar o step (útil em testes unitários).
 */
export function bindBackstageWorld(world: WorldState): void {
  if (!activeState) return;
  activeState.world = world;
}

export function endBackstageStep(): void {
  if (!activeState) return;
  // Garante pilha limpa em caso de exceção inesperada dentro de um escopo de causa
  if (activeState.causeStack.length > 0) {
    activeState.causeStack.length = 0;
  }
}

function getEffectiveTime(
  timeOverride?: Pick<WorldTime, 'year' | 'season' | 'totalDays' | 'dayOfSeason'>
): Pick<WorldTime, 'year' | 'season' | 'totalDays' | 'dayOfSeason'> {
  if (timeOverride) return timeOverride;
  const w = activeState?.world;
  if (w) return w.time;
  return { year: 1, season: 'Primavera', totalDays: 1, dayOfSeason: 1 };
}

export interface BackstageEventPayload {
  actorId?: string;
  targetId?: string;
  villageId?: string;
  campId?: string;
  summary?: string;
  data?: Record<string, unknown>;
  time?: Pick<WorldTime, 'year' | 'season' | 'totalDays' | 'dayOfSeason'>;
  causeId?: string;
  parentId?: string;
}

export function emitBackstageEvent(
  system: BackstageSystem,
  kind: string,
  payload?: BackstageEventPayload
): string | undefined {
  if (!activeState) return undefined;
  const time = getEffectiveTime(payload?.time);
  const seq = ++activeState.seq;
  const parentId =
    payload?.parentId ??
    (activeState.causeStack.length > 0
      ? activeState.causeStack[activeState.causeStack.length - 1]
      : undefined);
  const record: BackstageRecord = {
    runId: activeState.sink.runId,
    step: activeState.step,
    seq,
    year: time.year,
    season: time.season,
    day: time.totalDays,
    dayOfSeason: time.dayOfSeason,
    system,
    kind,
    ...(payload?.causeId ? { causeId: payload.causeId } : {}),
    ...(parentId ? { parentId } : {}),
    ...(payload?.actorId ? { actorId: payload.actorId } : {}),
    ...(payload?.targetId ? { targetId: payload.targetId } : {}),
    ...(payload?.villageId ? { villageId: payload.villageId } : {}),
    ...(payload?.campId ? { campId: payload.campId } : {}),
    ...(payload?.summary ? { summary: payload.summary } : {}),
    ...(payload?.data ? { data: payload.data } : {}),
  };
  activeState.sink.onRecord(record);
  return payload?.causeId;
}

/**
 * Abre um escopo causal primário (`causeId`). Qualquer escrita em
 * `world.events`, `agent.diary`, `village.history`, `clan.history` ou `world.chronicles`
 * executada dentro de `fn()` vira anexo (`isAttachment: true`, `parentId: causeId`)
 * e não é contada em dobro.
 */
export function withBackstageCause<T>(
  system: BackstageSystem,
  kind: string,
  payload: BackstageEventPayload | undefined,
  fn: () => T
): T {
  if (!activeState) {
    return fn();
  }
  const causeId = payload?.causeId ?? `c_${activeState.step}_${++activeState.causeSeq}`;
  const time = getEffectiveTime(payload?.time);
  const seq = ++activeState.seq;
  const outerParent =
    activeState.causeStack.length > 0
      ? activeState.causeStack[activeState.causeStack.length - 1]
      : undefined;

  activeState.sink.onRecord({
    runId: activeState.sink.runId,
    step: activeState.step,
    seq,
    year: time.year,
    season: time.season,
    day: time.totalDays,
    dayOfSeason: time.dayOfSeason,
    system,
    kind,
    causeId,
    ...(outerParent ? { parentId: outerParent } : {}),
    ...(payload?.actorId ? { actorId: payload.actorId } : {}),
    ...(payload?.targetId ? { targetId: payload.targetId } : {}),
    ...(payload?.villageId ? { villageId: payload.villageId } : {}),
    ...(payload?.campId ? { campId: payload.campId } : {}),
    ...(payload?.summary ? { summary: payload.summary } : {}),
    ...(payload?.data ? { data: payload.data } : {}),
  });

  activeState.causeStack.push(causeId);
  try {
    return fn();
  } finally {
    activeState.causeStack.pop();
  }
}

/**
 * Registra uma escrita nas coleções narrativas (`world.events`, `agent.diary`,
 * `village.history`, `clan.history`, `world.chronicles`, `guildParty.history`).
 * Se houver um `causeId` ativo na pilha, marca `isAttachment: true` e `parentId`.
 * Caso contrário, emite como `attachment_standalone`.
 */
export function recordBackstageAttachment(
  target: BackstageAttachmentTarget,
  summary: string,
  options?: {
    actorId?: string;
    targetId?: string;
    villageId?: string;
    campId?: string;
    data?: Record<string, unknown>;
    time?: Pick<WorldTime, 'year' | 'season' | 'totalDays' | 'dayOfSeason'>;
  }
): void {
  if (!activeState) return;
  const time = getEffectiveTime(options?.time);
  const seq = ++activeState.seq;
  const parentId =
    activeState.causeStack.length > 0
      ? activeState.causeStack[activeState.causeStack.length - 1]
      : undefined;
  const record: BackstageRecord = {
    runId: activeState.sink.runId,
    step: activeState.step,
    seq,
    year: time.year,
    season: time.season,
    day: time.totalDays,
    dayOfSeason: time.dayOfSeason,
    system: 'events',
    kind: parentId ? 'attachment' : 'attachment_standalone',
    ...(parentId ? { parentId, isAttachment: true as const } : {}),
    attachmentTarget: target,
    ...(options?.actorId ? { actorId: options.actorId } : {}),
    ...(options?.targetId ? { targetId: options.targetId } : {}),
    ...(options?.villageId ? { villageId: options.villageId } : {}),
    ...(options?.campId ? { campId: options.campId } : {}),
    summary,
    ...(options?.data ? { data: options.data } : {}),
  };
  activeState.sink.onRecord(record);
}

/**
 * Emite um fluxo de recurso para o Ledger dos 7 compartimentos.
 * Fast-path: no-op imediato quando desligado ou `amount <= 0`.
 */
export function recordLedgerFlow(
  resource: LedgerResource,
  flowKind: LedgerFlowKind,
  from: LedgerCompartment,
  to: LedgerCompartment,
  amount: number,
  reason: string,
  meta?: {
    entityId?: string;
    villageId?: string;
    campId?: string;
    time?: Pick<WorldTime, 'year' | 'season' | 'totalDays'>;
  }
): void {
  if (!activeState) return;
  if (!Number.isFinite(amount) || amount <= 0) return;
  if (flowKind === 'transfer' && from === to) return;
  const time = meta?.time ?? activeState.world?.time ?? { year: 1, season: 'Primavera' as Season, totalDays: 1 };
  const causeId =
    activeState.causeStack.length > 0
      ? activeState.causeStack[activeState.causeStack.length - 1]
      : undefined;
  const entry: LedgerFlowEntry = {
    runId: activeState.sink.runId,
    step: activeState.step,
    seq: ++activeState.seq,
    year: time.year,
    season: time.season,
    day: time.totalDays,
    resource,
    flowKind,
    from,
    to,
    amount,
    reason,
    ...(causeId ? { causeId } : {}),
    ...(meta?.entityId ? { entityId: meta.entityId } : {}),
    ...(meta?.villageId ? { villageId: meta.villageId } : {}),
    ...(meta?.campId ? { campId: meta.campId } : {}),
  };
  ledgerFlowObserver?.(entry);
  activeState.sink.onLedgerFlow?.(entry);
  if (
    traceFilter &&
    time.totalDays <= traceFilter.untilDay &&
    (!traceFilter.resource || traceFilter.resource === resource) &&
    (!traceFilter.compartment ||
      traceFilter.compartment === from ||
      traceFilter.compartment === to)
  ) {
    activeState.sink.onRecord({
      runId: activeState.sink.runId,
      step: activeState.step,
      seq: entry.seq,
      year: time.year,
      season: time.season,
      day: time.totalDays,
      dayOfSeason: activeState.world?.time.dayOfSeason ?? 1,
      system: 'ledger',
      kind: 'ledger_trace',
      ...(causeId ? { parentId: causeId } : {}),
      ...(meta?.entityId ? { actorId: meta.entityId } : {}),
      ...(meta?.villageId ? { villageId: meta.villageId } : {}),
      ...(meta?.campId ? { campId: meta.campId } : {}),
      summary: `${resource} ${flowKind}: ${from} -> ${to} (${amount}) [${reason}]`,
      data: { resource, flowKind, from, to, amount, reason },
    });
  }
}

/**
 * Registra delta líquido de moedas em uma das 6 categorias agregadas (Onda 2).
 * Fast-path O(1): no-op imediato quando desligado ou `delta === 0`.
 */
export function recordCoinDelta(category: CoinDeltaCategory, delta: number): void {
  if (!activeState) return;
  if (!Number.isFinite(delta) || delta === 0) return;
  coinDeltaObserver?.(category, delta);
}

export function notifyBackstageYearClose(
  year: number,
  world: WorldState
): void {
  if (!activeState) return;
  activeState.sink.onYearClose?.(year, activeState.step, world.time.totalDays, world.time.season);
}

/**
 * Hash determinístico SOMENTE-LEITURA do estado do mundo (FNV-1a 64-bit em BigInt).
 * Não muta `world`, não consome `rng()` nem `world.nextId++`.
 * Usado para validar igualdade bit-a-bit OFF vs. ON e assinar `checkpointHash`.
 */
export function computeWorldDeterminismHash(world: WorldState): string {
  let h = 0xcbf29ce484222325n;
  const FNV_PRIME = 0x100000001b3n;
  const MASK = 0xffffffffffffffffn;

  const mixStr = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h ^= BigInt(s.charCodeAt(i));
      h = (h * FNV_PRIME) & MASK;
    }
    h ^= 0x7cn; // '|'
    h = (h * FNV_PRIME) & MASK;
  };
  const mixNum = (n: number) => {
    const val = Number.isFinite(n) ? Math.round(n * 1000) : 0;
    mixStr(String(val));
  };

  mixNum(world.seed);
  mixNum(world.nextId);
  mixNum(world.time.year);
  mixNum(world.time.totalDays);
  mixNum(world.time.dayOfSeason);
  mixNum(world.time.dayProgress);
  mixStr(world.time.season);
  mixNum(world.events.length);
  mixNum(world.chronicles?.length ?? 0);

  for (let i = 0; i < world.villages.length; i++) {
    const v = world.villages[i];
    mixStr(v.id);
    mixNum(v.food);
    mixNum(v.wood);
    mixNum(v.pelts ?? 0);
  }

  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    mixStr(a.id);
    mixNum(a.alive ? 1 : 0);
    mixNum(a.x);
    mixNum(a.y);
    mixNum(a.hp);
    mixNum(a.coins);
    mixNum(a.carryingFood);
    mixNum(a.carryingWood);
    mixNum(a.carryingPelts ?? 0);
    mixStr(a.action);
  }

  for (let i = 0; i < (world.goblinCamps?.length ?? 0); i++) {
    const c = world.goblinCamps![i];
    mixStr(c.id);
    mixStr(c.state);
    mixNum(c.food);
    mixNum(c.wood);
    mixNum(c.plunder);
  }

  for (let i = 0; i < (world.banditCamps?.length ?? 0); i++) {
    const c = world.banditCamps![i];
    mixStr(c.id);
    mixStr(c.state);
    mixNum(c.food ?? 0);
    mixNum(c.plunder);
  }

  for (let i = 0; i < (world.structures?.length ?? 0); i++) {
    const s = world.structures[i];
    if (s.kind === 'market_stall' || s.kind === 'herbalist_hut') {
      mixStr(s.id);
      mixNum(s.stallFood ?? 0);
      mixNum(s.stallPelts ?? 0);
      mixNum(s.stallCoins ?? 0);
      mixNum(s.herbStock ?? 0);
      mixNum(s.medicineStock ?? 0);
    }
  }

  mixNum(world.lootPouches?.length ?? 0);
  if (world.diplomacy) {
    const keys = Object.keys(world.diplomacy).sort();
    for (const k of keys) {
      const r = world.diplomacy[k];
      mixStr(k);
      mixStr(r.state);
      mixNum(r.trust);
      mixNum(r.warExhaustion);
    }
  }

  return h.toString(16).padStart(16, '0');
}
