import type { Agent, Monster } from '../types/world';
import {
  WHISPER_MAX_TEXT_LENGTH,
  classifyWhisperLocally,
  isActionAllowedForCategory,
  type UniversalWhisperAction,
  type WhisperTargetCategory,
} from '../simulation/whisperUniversal';

const WHISPER_CLIENT_TIMEOUT_MS = 7000;

export interface WhisperAiInterpretation {
  action: UniversalWhisperAction;
  reactionLine?: string;
  reasonIfUnsupported?: string;
  source: 'ai' | 'local';
}

export interface RequestWhisperAiParams {
  text: string;
  category: WhisperTargetCategory;
  target:
    | { type: 'agent'; agent: Agent }
    | { type: 'monster'; monster: Monster };
}

let inFlightWhisper = false;

export function isWhisperAiRequestInFlight(): boolean {
  return inFlightWhisper;
}

function buildCompactTargetSummary(
  target: RequestWhisperAiParams['target']
): Record<string, unknown> {
  if (target.type === 'agent') {
    const a = target.agent;
    return {
      kind: 'agent',
      name: a.name.slice(0, 48),
      species: a.species,
      role: a.nemesis
        ? `nemesis:${a.nemesis.epithet}`
        : a.goblinRole ?? a.banditRole ?? a.profession ?? 'villager',
      personality: a.personality,
      action: a.action,
      hpPct: Math.round((a.hp / Math.max(1, a.maxHp)) * 100),
      level: a.level,
    };
  }
  const m = target.monster;
  return {
    kind: 'monster',
    name: m.name.slice(0, 48),
    species: m.species,
    state: m.state,
    hpPct: Math.round((m.hp / Math.max(1, m.maxHp)) * 100),
    dangerTier: m.dangerTier,
  };
}

/**
 * Interpreta texto livre do Sussurro Universal via `/api/ai/whisper` com:
 * - lock `inFlight` (apenas 1 pedido livre em trânsito)
 * - `AbortController` de 7000ms
 * - validação estrita de whitelist no cliente + fallback silencioso para `classifyWhisperLocally` em 429/erro/offline.
 */
export async function requestWhisperInterpretation(
  params: RequestWhisperAiParams
): Promise<WhisperAiInterpretation> {
  const cleanText = params.text.trim().slice(0, WHISPER_MAX_TEXT_LENGTH);
  if (cleanText.length < 2) {
    return {
      action: 'unsupported',
      reasonIfUnsupported: 'Sussurro muito curto para ser compreendido.',
      source: 'local',
    };
  }

  if (inFlightWhisper) {
    return {
      action: 'unsupported',
      reasonIfUnsupported: 'Aguarde o sussurro anterior ecoar.',
      source: 'local',
    };
  }

  inFlightWhisper = true;
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), WHISPER_CLIENT_TIMEOUT_MS);

  try {
    const resp = await fetch('/api/ai/whisper', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: cleanText,
        category: params.category,
        targetSummary: buildCompactTargetSummary(params.target),
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      const local = classifyWhisperLocally(params.category, cleanText);
      return { ...local, source: 'local' };
    }

    const payload = (await resp.json()) as {
      ok?: boolean;
      whisper?: {
        action?: unknown;
        reactionLine?: unknown;
        reasonIfUnsupported?: unknown;
      };
    };

    if (!payload?.ok || !payload.whisper || typeof payload.whisper.action !== 'string') {
      const local = classifyWhisperLocally(params.category, cleanText);
      return { ...local, source: 'local' };
    }

    const rawAction = payload.whisper.action as UniversalWhisperAction;
    if (rawAction === 'unsupported' || !isActionAllowedForCategory(params.category, rawAction)) {
      const reason =
        typeof payload.whisper.reasonIfUnsupported === 'string' &&
        payload.whisper.reasonIfUnsupported.trim().length > 0
          ? payload.whisper.reasonIfUnsupported.trim().slice(0, 120)
          : 'Sussurro sem efeito: esta criatura não pode cumprir esse pedido.';
      return {
        action: 'unsupported',
        reasonIfUnsupported: reason,
        source: 'ai',
      };
    }

    const reactionLine =
      typeof payload.whisper.reactionLine === 'string' &&
      payload.whisper.reactionLine.trim().length > 0
        ? payload.whisper.reactionLine.trim().slice(0, 72)
        : undefined;

    return {
      action: rawAction,
      reactionLine,
      source: 'ai',
    };
  } catch {
    const local = classifyWhisperLocally(params.category, cleanText);
    return { ...local, source: 'local' };
  } finally {
    globalThis.clearTimeout(timeoutId);
    inFlightWhisper = false;
  }
}
