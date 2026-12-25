import type { ActiveDungeonRun } from '../types/world';

export type DungeonLogCategory =
  | 'skill'
  | 'crit'
  | 'defense'
  | 'heal'
  | 'monster'
  | 'room'
  | 'divine'
  | 'hit';

export type DungeonVfxKind =
  | 'slash'
  | 'shield_bash'
  | 'arrow'
  | 'precise_shot'
  | 'arcane_bolt'
  | 'holy_heal'
  | 'holy_smite'
  | 'backstab'
  | 'monster_hit'
  | 'monster_web'
  | 'monster_fire'
  | 'monster_shadow'
  | 'monster_acid'
  | 'monster_cleave'
  | 'monster_summon'
  | 'monster_explode'
  | 'room_event'
  | 'divine_help'
  | 'divine_chaos'
  | 'divine_heal'
  | 'divine_valor'
  | 'divine_refuge'
  | 'divine_ambush'
  | 'divine_curse'
  | 'divine_fury';

export interface DungeonLogEntry {
  seq: number;
  category: DungeonLogCategory;
  text: string;
  atMs: number;
}

export interface DungeonVisualEvent {
  seq: number;
  vfxKind: DungeonVfxKind;
  sourceId?: string;
  targetId?: string;
  floatText?: string;
  floatColor?: string;
  skillLabel?: string;
  selfHealAmount?: number;
  isCrit?: boolean;
  atMs: number;
}

export interface DungeonCombatEventPayload {
  category: DungeonLogCategory;
  text: string;
  vfxKind?: DungeonVfxKind;
  sourceId?: string;
  targetId?: string;
  floatText?: string;
  floatColor?: string;
  skillLabel?: string;
  selfHealAmount?: number;
  isCrit?: boolean;
  nowMs?: number;
}

interface DungeonVisualFeed {
  nextSeq: number;
  logs: DungeonLogEntry[];
  visuals: DungeonVisualEvent[];
  roomSummary: DungeonLogEntry[];
}

export const DUNGEON_FEED_MAX_LOGS = 20;
export const DUNGEON_FEED_MAX_VISUALS = 24;
export const DUNGEON_FEED_MAX_ROOM_SUMMARY = 6;

const watchedDungeonRunIds = new Set<string>();
const runFeedMap = new WeakMap<ActiveDungeonRun, DungeonVisualFeed>();

function getOrCreateFeed(run: ActiveDungeonRun): DungeonVisualFeed {
  let feed = runFeedMap.get(run);
  if (!feed) {
    feed = {
      nextSeq: 1,
      logs: [],
      visuals: [],
      roomSummary: [],
    };
    runFeedMap.set(run, feed);
  }
  return feed;
}

function pushRing<T>(arr: T[], item: T, maxLen: number): void {
  if (arr.length >= maxLen) {
    arr.shift();
  }
  arr.push(item);
}

/**
 * Marca uma expedição como observada no `DungeonWatchModal`.
 * Enquanto não estiver observada, eventos granulares de combate retornam em O(1) sem alocar.
 */
export function registerWatchedDungeonRun(runId: string): void {
  if (!runId) return;
  watchedDungeonRunIds.add(runId);
}

export function unregisterWatchedDungeonRun(runId: string): void {
  if (!runId) return;
  watchedDungeonRunIds.delete(runId);
}

export function isDungeonRunWatched(runId: string | null | undefined): boolean {
  return Boolean(runId && watchedDungeonRunIds.has(runId));
}

/**
 * Registra um marco grosso de sala (entrada de câmara, baú/altar/fonte/armadilha, sala limpa, poder divino).
 * Mantém até 6 marcos recentes em `WeakMap` mesmo com modal fechado para contexto imediato ao abrir.
 */
export function emitDungeonRoomMilestone(
  run: ActiveDungeonRun,
  text: string,
  category: DungeonLogCategory = 'room',
  options?: {
    vfxKind?: DungeonVfxKind;
    floatText?: string;
    floatColor?: string;
    targetId?: string;
    nowMs?: number;
  }
): void {
  const feed = getOrCreateFeed(run);
  const atMs = options?.nowMs ?? Date.now();
  const entry: DungeonLogEntry = {
    seq: feed.nextSeq++,
    category,
    text,
    atMs,
  };
  pushRing(feed.roomSummary, entry, DUNGEON_FEED_MAX_ROOM_SUMMARY);

  if (watchedDungeonRunIds.has(run.id)) {
    if (feed.logs.length === 0 && feed.roomSummary.length > 1) {
      for (let i = 0; i < feed.roomSummary.length - 1; i++) {
        pushRing(feed.logs, feed.roomSummary[i], DUNGEON_FEED_MAX_LOGS);
      }
    }
    pushRing(feed.logs, entry, DUNGEON_FEED_MAX_LOGS);

    if (options?.vfxKind || options?.floatText) {
      pushRing(
        feed.visuals,
        {
          seq: entry.seq,
          vfxKind: options.vfxKind ?? 'room_event',
          targetId: options.targetId,
          floatText: options.floatText,
          floatColor: options.floatColor,
          atMs,
        },
        DUNGEON_FEED_MAX_VISUALS
      );
    }
  }
}

/**
 * Emite um evento rico de combate (habilidade de classe, crítico, esquiva/bloqueio, cura, especial de monstro).
 * Gate estrito: retorna `false` imediatamente em O(1) quando a run não está sendo assistida no modal.
 */
export function emitDungeonCombatEvent(
  run: ActiveDungeonRun,
  payload: DungeonCombatEventPayload
): boolean {
  if (!watchedDungeonRunIds.has(run.id)) {
    return false;
  }
  const feed = getOrCreateFeed(run);
  if (feed.logs.length === 0 && feed.roomSummary.length > 0) {
    for (let i = 0; i < feed.roomSummary.length; i++) {
      pushRing(feed.logs, feed.roomSummary[i], DUNGEON_FEED_MAX_LOGS);
    }
  }
  const atMs = payload.nowMs ?? Date.now();
  const seq = feed.nextSeq++;

  pushRing(
    feed.logs,
    {
      seq,
      category: payload.category,
      text: payload.text,
      atMs,
    },
    DUNGEON_FEED_MAX_LOGS
  );

  if (payload.vfxKind || payload.floatText) {
    pushRing(
      feed.visuals,
      {
        seq,
        vfxKind: payload.vfxKind ?? 'slash',
        sourceId: payload.sourceId,
        targetId: payload.targetId,
        floatText: payload.floatText,
        floatColor: payload.floatColor,
        skillLabel: payload.skillLabel,
        selfHealAmount: payload.selfHealAmount,
        isCrit: payload.isCrit,
        atMs,
      },
      DUNGEON_FEED_MAX_VISUALS
    );
  }

  return true;
}

/**
 * Retorna os logs mais recentes da expedição (máx. 20) sem alocar novas estruturas quando vazio.
 * Se o modal acabou de abrir no meio da expedição, devolve os marcos recentes da sala (`roomSummary`).
 */
export function getDungeonFeedLogs(
  run: ActiveDungeonRun | null | undefined
): readonly DungeonLogEntry[] {
  if (!run) return EMPTY_LOGS;
  const feed = runFeedMap.get(run);
  if (!feed) return EMPTY_LOGS;
  if (feed.logs.length > 0) return feed.logs;
  return feed.roomSummary;
}

/**
 * Percorre eventos visuais mais novos que `lastSeq` diretamente no buffer do `WeakMap` (zero alocações no `rAF`)
 * e retorna o maior `seq` consumido.
 */
export function forEachDungeonVisualEventSince(
  run: ActiveDungeonRun | null | undefined,
  lastSeq: number,
  visitor: (event: DungeonVisualEvent) => void
): number {
  if (!run) return lastSeq;
  const feed = runFeedMap.get(run);
  if (!feed || feed.visuals.length === 0) return lastSeq;

  let maxSeq = lastSeq;
  const list = feed.visuals;
  for (let i = 0; i < list.length; i++) {
    const ev = list[i];
    if (ev.seq > lastSeq) {
      visitor(ev);
      if (ev.seq > maxSeq) maxSeq = ev.seq;
    }
  }
  return maxSeq;
}

export function getLatestDungeonFeedSeq(run: ActiveDungeonRun | null | undefined): number {
  if (!run) return 0;
  const feed = runFeedMap.get(run);
  return feed ? feed.nextSeq - 1 : 0;
}

export function clearWatchedDungeonRunsForTests(): void {
  watchedDungeonRunIds.clear();
}

const EMPTY_LOGS: readonly DungeonLogEntry[] = Object.freeze([]);
