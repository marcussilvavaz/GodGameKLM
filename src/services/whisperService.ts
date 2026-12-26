import type { Agent, Monster, WorldState } from '../types/world';
import type { FollowTarget } from '../simulation/followLife';
import {
  WHISPER_MAX_TEXT_LENGTH,
  classifyWhisperLocally,
  isActionAllowedForCategory,
  revalidateWhisperTarget,
  type UniversalWhisperAction,
  type WhisperTargetCategory,
} from '../simulation/whisperUniversal';

const WHISPER_CLIENT_TIMEOUT_MS = 7000;

export interface WhisperAiInterpretation {
  action: UniversalWhisperAction;
  reactionLine?: string;
  reasonIfUnsupported?: string;
  source: 'ai' | 'local';
  aborted?: boolean;
}

export interface RequestWhisperAiParams {
  text: string;
  category: WhisperTargetCategory;
  target:
    | { type: 'agent'; agent: Agent }
    | { type: 'monster'; monster: Monster };
  signal?: AbortSignal;
}

let inFlightWhisper = false;
let activeWhisperAbortController: AbortController | null = null;
let activeWhisperToken = 0;

export function isWhisperAiRequestInFlight(): boolean {
  return inFlightWhisper;
}

/**
 * v0.41.2 (micro-patch): Cancela e invalida qualquer requisição de sussurro livre em trânsito
 * (ex.: troca, criação ou carregamento de mundo), liberando o lock de forma segura.
 */
export function cancelPendingWhisperInterpretation(): void {
  activeWhisperToken += 1;
  if (activeWhisperAbortController) {
    activeWhisperAbortController.abort();
    activeWhisperAbortController = null;
  }
  inFlightWhisper = false;
}

export interface WhisperRequestGuardContext {
  getWorld: () => WorldState | null;
  getWorldEpoch: () => number;
  getActiveRequestSeq: () => number | null;
  setActiveRequestSeq: (seq: number | null) => void;
  nextRequestSeq: () => number;
  setInFlight: (busy: boolean) => void;
  setAbortController: (controller: AbortController | null) => void;
  interpret?: (params: RequestWhisperAiParams) => Promise<WhisperAiInterpretation>;
  onApply: (
    world: WorldState,
    target: FollowTarget,
    action: Exclude<UniversalWhisperAction, 'unsupported'>,
    reactionLine?: string
  ) => void;
  onUnsupported: (world: WorldState, target: FollowTarget, reason: string) => void;
  onAfterUnsupported?: () => void;
}

export interface RunGuardedWhisperResult {
  status: 'applied' | 'unsupported' | 'stale' | 'skipped';
  requestSeq: number | null;
}

/**
 * v0.41.2 (micro-patch): Coordena uma requisição assíncrona de sussurro livre validando
 * identidade/geração de mundo (`worldEpoch`) e número da requisição (`requestSeq`) em
 * `then`/`catch`/`finally`, impedindo que uma resposta atrasada aja no mundo novo ou
 * corrompa o estado `inFlight` de uma requisição mais recente.
 */
export async function runGuardedFreeTextWhisper(
  ctx: WhisperRequestGuardContext,
  target: FollowTarget,
  category: WhisperTargetCategory,
  targetUnion: RequestWhisperAiParams['target'],
  rawText: string
): Promise<RunGuardedWhisperResult> {
  const startWorld = ctx.getWorld();
  if (!startWorld || ctx.getActiveRequestSeq() !== null) {
    return { status: 'skipped', requestSeq: null };
  }

  const startEpoch = ctx.getWorldEpoch();
  const requestSeq = ctx.nextRequestSeq();
  const controller = new AbortController();
  ctx.setActiveRequestSeq(requestSeq);
  ctx.setAbortController(controller);
  ctx.setInFlight(true);

  const isStillCurrent = (): boolean =>
    ctx.getWorldEpoch() === startEpoch && ctx.getActiveRequestSeq() === requestSeq;

  const interpretFn = ctx.interpret ?? requestWhisperInterpretation;
  try {
    const interp = await interpretFn({
      text: rawText,
      category,
      target: targetUnion,
      signal: controller.signal,
    });

    if (controller.signal.aborted || interp.aborted || !isStillCurrent()) {
      return { status: 'stale', requestSeq };
    }

    const latestWorld = ctx.getWorld();
    if (!latestWorld) {
      return { status: 'stale', requestSeq };
    }

    if (interp.action === 'unsupported') {
      const checkNow = revalidateWhisperTarget(latestWorld, target, 'unsupported');
      if (!checkNow.hidden) {
        ctx.onUnsupported(
          latestWorld,
          target,
          interp.reasonIfUnsupported ??
            'Sussurro sem efeito: esta criatura não pode cumprir esse pedido.'
        );
      }
      ctx.onAfterUnsupported?.();
      return { status: 'unsupported', requestSeq };
    }

    ctx.onApply(latestWorld, target, interp.action, interp.reactionLine);
    return { status: 'applied', requestSeq };
  } catch {
    if (controller.signal.aborted || !isStillCurrent()) {
      return { status: 'stale', requestSeq };
    }
    const latestWorld = ctx.getWorld();
    if (!latestWorld) {
      return { status: 'stale', requestSeq };
    }
    const local = classifyWhisperLocally(category, rawText);
    if (local.action === 'unsupported') {
      const checkNow = revalidateWhisperTarget(latestWorld, target, 'unsupported');
      if (!checkNow.hidden) {
        ctx.onUnsupported(
          latestWorld,
          target,
          local.reasonIfUnsupported ??
            'Sussurro sem efeito: esta criatura não pode cumprir esse pedido.'
        );
      }
      ctx.onAfterUnsupported?.();
      return { status: 'unsupported', requestSeq };
    }
    ctx.onApply(latestWorld, target, local.action);
    return { status: 'applied', requestSeq };
  } finally {
    // Nunca limpa o estado de uma requisição mais nova ou de um mundo já recarregado
    if (isStillCurrent()) {
      ctx.setActiveRequestSeq(null);
      ctx.setAbortController(null);
      ctx.setInFlight(false);
    }
  }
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
 * - `AbortController` de 7000ms encadeado ao `signal` externo (troca/load de mundo)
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

  if (params.signal?.aborted) {
    return {
      action: 'unsupported',
      source: 'local',
      aborted: true,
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
  const requestToken = ++activeWhisperToken;
  const controller = new AbortController();
  activeWhisperAbortController = controller;
  let abortedByExternal = false;
  let timedOut = false;

  const onExternalAbort = (): void => {
    abortedByExternal = true;
    controller.abort();
  };
  params.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const timeoutId = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, WHISPER_CLIENT_TIMEOUT_MS);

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

    if (abortedByExternal || requestToken !== activeWhisperToken) {
      return { action: 'unsupported', source: 'local', aborted: true };
    }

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

    if (abortedByExternal || requestToken !== activeWhisperToken) {
      return { action: 'unsupported', source: 'local', aborted: true };
    }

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
    if (abortedByExternal || (!timedOut && requestToken !== activeWhisperToken)) {
      return { action: 'unsupported', source: 'local', aborted: true };
    }
    const local = classifyWhisperLocally(params.category, cleanText);
    return { ...local, source: 'local' };
  } finally {
    params.signal?.removeEventListener('abort', onExternalAbort);
    globalThis.clearTimeout(timeoutId);
    if (activeWhisperToken === requestToken) {
      activeWhisperAbortController = null;
      inFlightWhisper = false;
    }
  }
}
