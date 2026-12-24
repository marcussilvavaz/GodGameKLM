import type { WorldState } from '../types/world';
import {
  WORD_OF_GOD_MAX_TEXT_LENGTH,
  buildWordOfGodSnapshot,
  parseWordOfGodOffline,
  sanitizeWordOfGodPlan,
  type WordOfGodPlan,
} from '../simulation/wordOfGod';
import { getWorldRules } from '../simulation/worldRules';

const WORD_OF_GOD_API_TIMEOUT_MS = 14_500;

export interface WordOfGodTranslationResult {
  plan: WordOfGodPlan;
  source: 'ai' | 'offline';
  provider?: string;
  model?: string;
  rejectedBySchema?: string[];
}

export function createWordOfGodRequestId(): string {
  const rand = Math.floor(Math.random() * 0xffffffff).toString(36);
  return `wog_${Date.now().toString(36)}_${rand}`;
}

/**
 * Envia o decreto em texto livre + snapshot compacto (<= 3 KB) para `/api/ai/word-of-god`,
 * com timeout de 14.5s (acima do orçamento de 13.5s do servidor) e fallback determinístico offline.
 */
export async function translateWordOfGodAsync(
  world: WorldState,
  rawText: string,
  options?: { requestId?: string; signal?: AbortSignal }
): Promise<WordOfGodTranslationResult> {
  const text = rawText.trim().slice(0, WORD_OF_GOD_MAX_TEXT_LENGTH);
  const offlinePlan = parseWordOfGodOffline(world, text);

  if (
    !text ||
    typeof fetch !== 'function' ||
    getWorldRules(world).aiChatterEnabled === false ||
    options?.signal?.aborted
  ) {
    return { plan: offlinePlan, source: 'offline' };
  }

  const snapshot = buildWordOfGodSnapshot(world);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const onExternalAbort = () => controller?.abort();
  options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const timer =
    controller ? globalThis.setTimeout(() => controller.abort(), WORD_OF_GOD_API_TIMEOUT_MS) : null;

  try {
    const resp = await fetch('/api/ai/word-of-god', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller?.signal,
      body: JSON.stringify({
        text,
        requestId: options?.requestId,
        snapshot,
      }),
    });

    if (options?.signal?.aborted || !resp.ok) {
      return { plan: offlinePlan, source: 'offline' };
    }

    const payload = (await resp.json()) as {
      ok?: boolean;
      provider?: string;
      model?: string;
      plan?: unknown;
    };

    if (options?.signal?.aborted || !payload?.ok) {
      return { plan: offlinePlan, source: 'offline' };
    }

    const { plan, rejected } = sanitizeWordOfGodPlan(payload.plan);
    if (!plan) {
      return { plan: offlinePlan, source: 'offline' };
    }

    return {
      plan,
      source: 'ai',
      provider: typeof payload.provider === 'string' ? payload.provider : undefined,
      model: typeof payload.model === 'string' ? payload.model : undefined,
      ...(rejected.length > 0 ? { rejectedBySchema: rejected } : {}),
    };
  } catch {
    return { plan: offlinePlan, source: 'offline' };
  } finally {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
    }
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
}
