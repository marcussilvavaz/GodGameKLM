import type {
  Agent,
  AiChatterDuetEntry,
  AiChatterPool,
  AiChatterSoloEntry,
  ChatterCategory,
  ChatterRelationTag,
  ChatterTone,
  DiaryCategory,
  DiaryEntry,
  WorldEventType,
  WorldState,
} from '../types/world';
import { getWorldRules } from '../simulation/worldRules';
import { getAgentRace, getRaceLabel } from '../simulation/races';
import { ALL_DUNGEON_THEMES, getDungeonHighestVisitedFloor } from '../simulation/dungeons';

export const CHATTER_MAX_LINE_LENGTH = 64;
export const CHATTER_MIN_POOL_SIZE = 3;
export const CHATTER_FETCH_COOLDOWN_DAYS = 3;
export const CHATTER_MAX_SOLO_POOL = 14;
export const CHATTER_MAX_DUET_POOL = 5;

const VALID_CATEGORIES = new Set<ChatterCategory>([
  'world_news',
  'campfire_story',
  'work',
  'weather',
  'dungeon_rumor',
]);

const VALID_TONES = new Set<ChatterTone>([
  'corajoso',
  'cauteloso',
  'ganancioso',
  'generoso',
  'elfo',
  'anao',
  'orc',
  'elder',
  'child',
]);

const VALID_RELATION_TAGS = new Set<ChatterRelationTag>([
  'any',
  'friends',
  'couple',
  'rivals',
  'veteran_rookie',
]);

let serverChatterBackoffUntil = 0;
let chatterInvalidPayloadStreak = 0;
const CLIENT_CHATTER_BACKOFF_MS = 45_000;
const CLIENT_CHATTER_MAX_BACKOFF_MS = 600_000;
const CLIENT_CHATTER_TIMEOUT_MS = 14_500;

export function resetChatterBackoffForTests(): void {
  serverChatterBackoffUntil = 0;
  chatterInvalidPayloadStreak = 0;
}

export function getChatterBackoffUntilMs(): number {
  return serverChatterBackoffUntil;
}

export function getChatterInvalidPayloadStreak(): number {
  return chatterInvalidPayloadStreak;
}

function scheduleInvalidChatterBackoff(): void {
  const factor = Math.pow(2, Math.min(chatterInvalidPayloadStreak, 4));
  const retryMs = Math.min(CLIENT_CHATTER_MAX_BACKOFF_MS, CLIENT_CHATTER_BACKOFF_MS * factor);
  chatterInvalidPayloadStreak += 1;
  serverChatterBackoffUntil = Date.now() + retryMs;
}

export interface ChatterWorldSummary {
  day: number;
  year: number;
  season: string;
  valleyName: string;
  weather: string | null;
  villages: Array<{ name: string; race: string; pop: number }>;
  featuredHero: string | null;
  featuredItem: string | null;
  deepestFloor: number;
  recentEvents: string[];
}

export interface IngestChatterResult {
  accepted: boolean;
  soloAdded: number;
  duetsAdded: number;
}

function sanitizeChatterLine(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!cleaned) return '';
  if (cleaned.length <= CHATTER_MAX_LINE_LENGTH) return cleaned;
  return `${cleaned.slice(0, CHATTER_MAX_LINE_LENGTH - 1).trimEnd()}…`;
}

export function isChatterMilestoneMessage(type: WorldEventType, message: string): boolean {
  const lower = message.toLowerCase();
  if (
    type === 'raid' &&
    (lower.includes('derrot') || lower.includes('resgat') || lower.includes('pact') || lower.includes('guerra'))
  ) {
    return true;
  }
  if (
    lower.includes('guerra') ||
    lower.includes('pacto comercial') ||
    lower.includes('aliança defensiva') ||
    lower.includes('trégua') ||
    lower.includes('paz selada')
  ) {
    return true;
  }
  if (lower.includes('resgatad') || lower.includes('libertad') || lower.includes('jaula')) {
    return true;
  }
  if (lower.includes('recorde') || (lower.includes('andar') && (lower.includes('masmorra') || lower.includes('portal') || lower.includes('alcanç')))) {
    return true;
  }
  if (lower.includes('lendári') || lower.includes('lâmina solar')) {
    return true;
  }
  if (type === 'death' && (lower.includes('protagonista') || lower.includes('líder') || lower.includes('chefe') || lower.includes('herói') || lower.includes('mestre'))) {
    return true;
  }
  if (
    type === 'settlement' &&
    (lower.includes('élfic') || lower.includes('anão') || lower.includes('anã') || lower.includes('orc') || lower.includes('fundaram'))
  ) {
    return true;
  }
  if (
    lower.includes('lich') ||
    lower.includes('dragão') ||
    lower.includes('golem') ||
    lower.includes('chefe derrot') ||
    lower.includes('abateu o chefe')
  ) {
    return true;
  }
  return false;
}

export function getLatestChatterMilestoneKey(world: WorldState): string | null {
  for (const ev of world.events) {
    if (isChatterMilestoneMessage(ev.type, ev.message)) {
      return `${ev.id}:${ev.year}:${ev.day}`;
    }
  }
  return null;
}

export function getPoolRemainingCount(pool?: AiChatterPool | null): number {
  if (!pool) return 0;
  return pool.solo.length + pool.duets.length;
}

function findFeaturedItemName(world: WorldState): string | null {
  let bestRarityScore = 0;
  let bestName: string | null = null;
  const rank = (rarity?: string) => {
    const r = (rarity ?? '').trim().toLowerCase();
    if (r === 'único' || r === 'unico' || r === 'unique') return 4;
    if (r === 'lendário' || r === 'lendario' || r === 'legendary') return 3;
    if (r === 'raro' || r === 'rare') return 2;
    return 1;
  };

  for (const a of world.agents) {
    if (!a.alive || a.species !== 'human') continue;
    const eq = a.equipment;
    const candidates: Array<{ name?: string; rarity?: string }> = [
      { name: eq?.weaponName, rarity: eq?.weaponRarity },
      { name: eq?.armorName, rarity: eq?.armorRarity },
      { name: eq?.shieldName, rarity: eq?.shieldRarity },
      { name: eq?.specialItem?.name, rarity: 'legendary' },
      { name: a.bag?.spareCraftedItem?.name, rarity: a.bag?.spareCraftedItem?.rarity },
      { name: a.bag?.spareRelic?.name, rarity: 'legendary' },
    ];
    for (const item of candidates) {
      if (!item.name) continue;
      const r = rank(item.rarity);
      if (r > bestRarityScore) {
        bestRarityScore = r;
        bestName = item.name;
      }
    }
  }

  if (!bestName && (world.uniqueItemsSpawned ?? []).includes('unique_sunblade')) {
    return 'Lâmina Solar';
  }
  return bestName;
}

export function extractChatterSummary(world: WorldState): ChatterWorldSummary {
  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human');
  const popByVillage = new Map<string, number>();
  for (const a of aliveHumans) {
    popByVillage.set(a.villageId, (popByVillage.get(a.villageId) ?? 0) + 1);
  }

  const villages = world.villages.slice(0, 5).map((v) => ({
    name: v.name,
    race: getRaceLabel(v.race ?? 'human'),
    pop: popByVillage.get(v.id) ?? 0,
  }));

  const hero =
    aliveHumans.find((a) => a.isProtagonist) ??
    [...aliveHumans].sort((a, b) => (b.level ?? 1) - (a.level ?? 1))[0] ??
    null;

  const deepestFloor = Math.max(
    0,
    ...ALL_DUNGEON_THEMES.map((theme) => getDungeonHighestVisitedFloor(world, theme))
  );

  const recentEvents: string[] = [];
  const seen = new Set<string>();
  for (const ev of world.events) {
    const msg = ev.message.trim().slice(0, 96);
    if (!msg || seen.has(msg)) continue;
    seen.add(msg);
    if (ev.isMilestone || isChatterMilestoneMessage(ev.type, msg) || recentEvents.length < 4) {
      recentEvents.push(msg);
    }
    if (recentEvents.length >= 6) break;
  }

  return {
    day: world.time.totalDays,
    year: world.time.year,
    season: world.time.season,
    valleyName: world.valleyName,
    weather: world.naturalWeather?.kind ?? world.divineWeather?.kind ?? null,
    villages,
    featuredHero: hero ? hero.name : null,
    featuredItem: findFeaturedItemName(world),
    deepestFloor,
    recentEvents,
  };
}

export function shouldRequestAiChatter(
  world: WorldState,
  nowMs = Date.now()
): { request: boolean; reason: string } {
  if (getWorldRules(world).aiChatterEnabled === false) {
    return { request: false, reason: 'disabled' };
  }
  if (nowMs < serverChatterBackoffUntil) {
    return { request: false, reason: 'cooldown' };
  }

  const pool = world.liveChatterPool;
  const remaining = getPoolRemainingCount(pool);
  const lastFetchedDay = pool?.lastFetchedDay ?? -999;
  const milestoneKey = getLatestChatterMilestoneKey(world);

  // Gatilho 1: Novo marco relevante ainda não refletido no pool
  if (milestoneKey && milestoneKey !== pool?.lastMilestoneKey) {
    const lastAt = pool?.lastFetchedAtMs ?? 0;
    if (lastAt === 0 || nowMs - lastAt >= 20_000) {
      return { request: true, reason: 'milestone' };
    }
  }

  // Gatilho 2: Passaram >= 3 dias e o pool está baixo (<= 3 falas restantes)
  if (world.time.totalDays - lastFetchedDay >= CHATTER_FETCH_COOLDOWN_DAYS && remaining <= CHATTER_MIN_POOL_SIZE) {
    return { request: true, reason: 'pool_low' };
  }

  return { request: false, reason: 'idle' };
}

/**
 * Valida, sanitiza e injeta um lote de falas da IA no pool transitório `world.liveChatterPool`.
 * Descarta payloads malformados sem afetar o fallback offline.
 */
export function ingestAiChatterBatch(
  world: WorldState,
  rawPayload: unknown,
  meta?: { provider?: string; model?: string; milestoneKey?: string | null; nowMs?: number }
): IngestChatterResult {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return { accepted: false, soloAdded: 0, duetsAdded: 0 };
  }

  const rec = rawPayload as Record<string, unknown>;
  const hasSoloArray = Array.isArray(rec.solo);
  const hasDuetsArray = Array.isArray(rec.duets);
  if (!hasSoloArray && !hasDuetsArray) {
    return { accepted: false, soloAdded: 0, duetsAdded: 0 };
  }

  const cleanSolo: AiChatterSoloEntry[] = [];
  if (hasSoloArray) {
    for (const entry of rec.solo as unknown[]) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      const text = sanitizeChatterLine(obj.text);
      if (!text) continue;
      const category =
        typeof obj.category === 'string' && VALID_CATEGORIES.has(obj.category as ChatterCategory)
          ? (obj.category as ChatterCategory)
          : 'campfire_story';
      const tone =
        typeof obj.tone === 'string' && VALID_TONES.has(obj.tone as ChatterTone)
          ? (obj.tone as ChatterTone)
          : undefined;
      cleanSolo.push(tone ? { text, category, tone } : { text, category });
      if (cleanSolo.length >= CHATTER_MAX_SOLO_POOL) break;
    }
  }

  const cleanDuets: AiChatterDuetEntry[] = [];
  if (hasDuetsArray) {
    for (const entry of rec.duets as unknown[]) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      const lineA = sanitizeChatterLine(obj.lineA);
      const lineB = sanitizeChatterLine(obj.lineB);
      if (!lineA || !lineB) continue;
      const relationTag =
        typeof obj.relationTag === 'string' && VALID_RELATION_TAGS.has(obj.relationTag as ChatterRelationTag)
          ? (obj.relationTag as ChatterRelationTag)
          : 'any';
      cleanDuets.push({ lineA, lineB, relationTag });
      if (cleanDuets.length >= CHATTER_MAX_DUET_POOL) break;
    }
  }

  if (cleanSolo.length === 0 && cleanDuets.length === 0) {
    return { accepted: false, soloAdded: 0, duetsAdded: 0 };
  }

  const existing = world.liveChatterPool;
  const mergedSolo = [...cleanSolo, ...(existing?.solo ?? [])].slice(0, CHATTER_MAX_SOLO_POOL);
  const mergedDuets = [...cleanDuets, ...(existing?.duets ?? [])].slice(0, CHATTER_MAX_DUET_POOL);

  world.liveChatterPool = {
    solo: mergedSolo,
    duets: mergedDuets,
    lastFetchedDay: world.time.totalDays,
    lastFetchedAtMs: meta?.nowMs ?? Date.now(),
    lastMilestoneKey: meta?.milestoneKey ?? getLatestChatterMilestoneKey(world) ?? existing?.lastMilestoneKey,
    lastProvider: meta?.provider ?? existing?.lastProvider,
    lastModel: meta?.model ?? existing?.lastModel,
  };

  return {
    accepted: true,
    soloAdded: cleanSolo.length,
    duetsAdded: cleanDuets.length,
  };
}

export async function requestAiChatterBatchAsync(
  world: WorldState,
  options?: { signal?: AbortSignal }
): Promise<IngestChatterResult> {
  if (getWorldRules(world).aiChatterEnabled === false || options?.signal?.aborted) {
    return { accepted: false, soloAdded: 0, duetsAdded: 0 };
  }
  if (typeof fetch !== 'function') {
    return { accepted: false, soloAdded: 0, duetsAdded: 0 };
  }
  if (Date.now() < serverChatterBackoffUntil) {
    return { accepted: false, soloAdded: 0, duetsAdded: 0 };
  }

  const summary = extractChatterSummary(world);
  const milestoneKey = getLatestChatterMilestoneKey(world);

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), CLIENT_CHATTER_TIMEOUT_MS);
  try {
    const response = await fetch('/api/ai/chatter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ summary }),
      signal: controller.signal,
    });

    if (options?.signal?.aborted) {
      return { accepted: false, soloAdded: 0, duetsAdded: 0 };
    }

    if (!response.ok) {
      let retryMs = CLIENT_CHATTER_BACKOFF_MS;
      try {
        const errPayload = (await response.json()) as { retryAfterSec?: unknown };
        if (typeof errPayload?.retryAfterSec === 'number' && Number.isFinite(errPayload.retryAfterSec)) {
          retryMs = Math.max(20_000, Math.min(120_000, Math.round(errPayload.retryAfterSec * 1000)));
        }
      } catch {
        // ignore parse errors
      }
      serverChatterBackoffUntil = Date.now() + retryMs;
      return { accepted: false, soloAdded: 0, duetsAdded: 0 };
    }

    const payload = (await response.json()) as {
      ok?: boolean;
      provider?: string;
      model?: string;
      chatter?: unknown;
    };
    if (options?.signal?.aborted) {
      return { accepted: false, soloAdded: 0, duetsAdded: 0 };
    }
    if (!payload.ok || !payload.chatter) {
      scheduleInvalidChatterBackoff();
      return { accepted: false, soloAdded: 0, duetsAdded: 0 };
    }

    if (getWorldRules(world).aiChatterEnabled === false) {
      return { accepted: false, soloAdded: 0, duetsAdded: 0 };
    }

    const ingest = ingestAiChatterBatch(world, payload.chatter, {
      provider: payload.provider,
      model: payload.model,
      milestoneKey,
    });
    if (!ingest.accepted) {
      scheduleInvalidChatterBackoff();
      return ingest;
    }

    chatterInvalidPayloadStreak = 0;
    serverChatterBackoffUntil = 0;
    return ingest;
  } catch {
    if (!options?.signal?.aborted) {
      serverChatterBackoffUntil = Date.now() + CLIENT_CHATTER_BACKOFF_MS;
    }
    return { accepted: false, soloAdded: 0, duetsAdded: 0 };
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
}

// ============================================================
// v0.30.2: DIÁRIO DOS PROTAGONISTAS COM TOQUE IA OPCIONAL
// ============================================================

export const PROTAGONIST_DIARY_MAX_LENGTH = 140;
export const PROTAGONIST_DIARY_MAX_AGE_DAYS = 2;
export const PROTAGONIST_DIARY_COOLDOWN_MS = 25_000;

export const PROTAGONIST_DIARY_ELIGIBLE_CATEGORIES = new Set<DiaryCategory>([
  'milestone',
  'loss',
  'clan',
  'birth',
]);

let protagonistDiaryNextAllowedAtMs = 0;
let protagonistDiaryBackoffUntilMs = 0;

export function resetProtagonistDiaryCooldownForTests(): void {
  protagonistDiaryNextAllowedAtMs = 0;
  protagonistDiaryBackoffUntilMs = 0;
}

export function resetChatterServiceState(): void {
  serverChatterBackoffUntil = 0;
  chatterInvalidPayloadStreak = 0;
  protagonistDiaryNextAllowedAtMs = 0;
  protagonistDiaryBackoffUntilMs = 0;
}

export function getProtagonistDiaryCooldownUntilMs(): number {
  return Math.max(protagonistDiaryNextAllowedAtMs, protagonistDiaryBackoffUntilMs);
}

export function sanitizeProtagonistDiaryText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/^[“"']+|[”"']+$/g, '')
    .trim();
  if (cleaned.length < 12) return '';
  if (cleaned.length <= PROTAGONIST_DIARY_MAX_LENGTH) return cleaned;
  const cut = cleaned.slice(0, PROTAGONIST_DIARY_MAX_LENGTH - 1);
  const lastSpace = cut.lastIndexOf(' ');
  const safe = lastSpace >= Math.floor(PROTAGONIST_DIARY_MAX_LENGTH * 0.6) ? cut.slice(0, lastSpace) : cut;
  return `${safe.replace(/[,;:.\-–]+$/, '').trimEnd()}…`;
}

export interface ProtagonistDiaryCandidate {
  agent: Agent;
  entry: DiaryEntry;
  attemptKey: string;
}

/**
 * Seleciona o próximo marco recente elegível no Diário de um Protagonista.
 * Nunca toca em entradas antigas (> 2 dias) nem em habitantes comuns, evitando tempestade de chamadas.
 */
export function findNextProtagonistDiaryCandidate(
  world: WorldState,
  attemptedKeys?: ReadonlySet<string>,
  nowMs = Date.now()
): ProtagonistDiaryCandidate | null {
  if (getWorldRules(world).aiChatterEnabled === false) return null;
  if (nowMs < getProtagonistDiaryCooldownUntilMs()) return null;

  const currentDay = world.time.totalDays;
  for (let i = 0; i < world.agents.length; i++) {
    const agent = world.agents[i];
    if (!agent.isProtagonist) continue;
    for (let j = 0; j < agent.diary.length; j++) {
      const entry = agent.diary[j];
      if (!entry || entry.aiRefined) continue;
      if (!PROTAGONIST_DIARY_ELIGIBLE_CATEGORIES.has(entry.category)) continue;
      const ageDays = currentDay - entry.day;
      if (ageDays < 0 || ageDays > PROTAGONIST_DIARY_MAX_AGE_DAYS) continue;
      const attemptKey = `${world.seed}:${agent.id}:${entry.id}`;
      if (attemptedKeys?.has(attemptKey)) continue;
      return { agent, entry, attemptKey };
    }
  }
  return null;
}

/**
 * Aplica texto refinado pela IA in-place (sem aumentar o tamanho da lista do Diário).
 */
export function applyProtagonistDiaryRefinement(
  agent: Agent,
  entryId: string,
  rawText: unknown
): boolean {
  const cleanText = sanitizeProtagonistDiaryText(rawText);
  if (!cleanText) return false;
  const entry = agent.diary.find((d) => d.id === entryId);
  if (!entry) return false;
  entry.text = cleanText;
  entry.aiRefined = true;
  return true;
}

export async function requestProtagonistDiaryRefinementAsync(
  world: WorldState,
  agent: Agent,
  entry: DiaryEntry,
  options?: { signal?: AbortSignal }
): Promise<{ refined: boolean; text?: string; transientFailure: boolean }> {
  if (getWorldRules(world).aiChatterEnabled === false || options?.signal?.aborted) {
    return { refined: false, transientFailure: false };
  }
  if (typeof fetch !== 'function') {
    return { refined: false, transientFailure: false };
  }
  const nowMs = Date.now();
  if (nowMs < getProtagonistDiaryCooldownUntilMs()) {
    return { refined: false, transientFailure: true };
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), CLIENT_CHATTER_TIMEOUT_MS);
  try {
    const response = await fetch('/api/ai/diary-entry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentName: agent.name,
        nickname: agent.nickname,
        race: getRaceLabel(getAgentRace(agent)),
        personality: agent.personality,
        profession: agent.profession,
        valleyName: world.valleyName,
        year: entry.year,
        season: entry.season,
        day: entry.day,
        category: entry.category,
        baseText: entry.text,
      }),
      signal: controller.signal,
    });

    if (options?.signal?.aborted) {
      return { refined: false, transientFailure: false };
    }

    if (!response.ok) {
      let retryMs = CLIENT_CHATTER_BACKOFF_MS;
      try {
        const errPayload = (await response.json()) as { retryAfterSec?: unknown };
        if (typeof errPayload?.retryAfterSec === 'number' && Number.isFinite(errPayload.retryAfterSec)) {
          retryMs = Math.max(25_000, Math.min(120_000, Math.round(errPayload.retryAfterSec * 1000)));
        }
      } catch {
        // ignore parse error
      }
      protagonistDiaryBackoffUntilMs = Date.now() + retryMs;
      return { refined: false, transientFailure: response.status >= 500 || response.status === 429 };
    }

    const payload = (await response.json()) as { ok?: boolean; text?: unknown };
    if (options?.signal?.aborted) {
      return { refined: false, transientFailure: false };
    }
    const cleanText = payload?.ok ? sanitizeProtagonistDiaryText(payload.text) : '';
    if (!cleanText) {
      protagonistDiaryBackoffUntilMs = Date.now() + CLIENT_CHATTER_BACKOFF_MS;
      return { refined: false, transientFailure: false };
    }

    protagonistDiaryBackoffUntilMs = 0;
    protagonistDiaryNextAllowedAtMs = Date.now() + PROTAGONIST_DIARY_COOLDOWN_MS;
    return { refined: true, text: cleanText, transientFailure: false };
  } catch {
    if (options?.signal?.aborted) {
      return { refined: false, transientFailure: false };
    }
    protagonistDiaryBackoffUntilMs = Date.now() + CLIENT_CHATTER_BACKOFF_MS;
    return { refined: false, transientFailure: true };
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
}
