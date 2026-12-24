import type {
  LifeGoalKind,
  PrayerEffectType,
  PrayerReplyPayload,
  PrayerRequest,
  PrayerShortcutId,
  WorldState,
} from '../types/world';
import {
  buildOfflinePrayerReply,
  PRAYER_MAX_DIARY_LENGTH,
  PRAYER_MAX_MESSAGE_LENGTH,
  PRAYER_MAX_REPLY_LENGTH,
  VALID_PRAYER_EFFECTS,
} from '../simulation/prayers';
import { LIFE_GOAL_META } from '../simulation/lifeMilestones';
import { getWorldRules } from '../simulation/worldRules';

const PRAYER_API_TIMEOUT_MS = 8_500;

export interface PrayerReplyServiceResult {
  reply: PrayerReplyPayload;
  source: 'ai' | 'offline';
  provider?: string;
  model?: string;
}

function sanitizeClientPrayerReply(raw: unknown): PrayerReplyPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const effectType =
    typeof rec.effectType === 'string' && VALID_PRAYER_EFFECTS.has(rec.effectType as PrayerEffectType)
      ? (rec.effectType as PrayerEffectType)
      : null;
  if (!effectType) return null;

  const villagerReply =
    typeof rec.villagerReply === 'string'
      ? rec.villagerReply.replace(/\s+/g, ' ').trim().slice(0, PRAYER_MAX_REPLY_LENGTH)
      : '';
  const diaryNote =
    typeof rec.diaryNote === 'string'
      ? rec.diaryNote.replace(/\s+/g, ' ').trim().slice(0, PRAYER_MAX_DIARY_LENGTH)
      : '';

  if (villagerReply.length < 4 || diaryNote.length < 6) return null;

  const targetGoal =
    effectType === 'guide_goal' &&
    typeof rec.targetGoal === 'string' &&
    rec.targetGoal in LIFE_GOAL_META
      ? (rec.targetGoal as LifeGoalKind)
      : undefined;

  const faithDelta =
    typeof rec.faithDelta === 'number' && Number.isFinite(rec.faithDelta)
      ? Math.max(-8, Math.min(12, Math.round(rec.faithDelta)))
      : 4;
  const moodDelta =
    typeof rec.moodDelta === 'number' && Number.isFinite(rec.moodDelta)
      ? Math.max(-5, Math.min(15, Math.round(rec.moodDelta)))
      : 8;

  return {
    villagerReply,
    effectType,
    ...(targetGoal ? { targetGoal } : {}),
    faithDelta,
    moodDelta,
    diaryNote,
  };
}

/**
 * Envia a resposta divina para /api/ai/prayer-reply com timeout curto e fallback determinístico offline.
 */
export async function requestPrayerReplyAsync(
  world: WorldState,
  prayer: PrayerRequest,
  rawPlayerMessage: string,
  shortcutId?: PrayerShortcutId,
  options?: { signal?: AbortSignal }
): Promise<PrayerReplyServiceResult> {
  const playerMessage = rawPlayerMessage.trim().slice(0, PRAYER_MAX_MESSAGE_LENGTH);
  const offlineFallback = buildOfflinePrayerReply(prayer, playerMessage, shortcutId);

  if (
    typeof fetch !== 'function' ||
    getWorldRules(world).aiChatterEnabled === false ||
    options?.signal?.aborted
  ) {
    return { reply: offlineFallback, source: 'offline' };
  }

  const agent = world.agents.find((a) => a.id === prayer.agentId);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const onExternalAbort = () => controller?.abort();
  options?.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = controller
    ? globalThis.setTimeout(() => controller.abort(), PRAYER_API_TIMEOUT_MS)
    : null;

  try {
    const resp = await fetch('/api/ai/prayer-reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller?.signal,
      body: JSON.stringify({
        agentName: prayer.agentName,
        villageName: prayer.villageName,
        race: prayer.race,
        contextKind: prayer.contextKind,
        promptText: prayer.promptText,
        playerMessage,
        shortcutId,
        valleyName: world.valleyName,
        season: world.time.season,
        day: world.time.totalDays,
        currentGoal: agent?.lifeGoal?.k,
      }),
    });

    if (options?.signal?.aborted || !resp.ok) {
      return { reply: offlineFallback, source: 'offline' };
    }

    const payload = (await resp.json()) as {
      ok?: boolean;
      provider?: string;
      model?: string;
      reply?: unknown;
    };

    if (options?.signal?.aborted || !payload?.ok) {
      return { reply: offlineFallback, source: 'offline' };
    }

    const parsed = sanitizeClientPrayerReply(payload.reply);
    if (!parsed) {
      return { reply: offlineFallback, source: 'offline' };
    }

    return {
      reply: parsed,
      source: 'ai',
      provider: typeof payload.provider === 'string' ? payload.provider : undefined,
      model: typeof payload.model === 'string' ? payload.model : undefined,
    };
  } catch {
    return { reply: offlineFallback, source: 'offline' };
  } finally {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
    }
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
}
