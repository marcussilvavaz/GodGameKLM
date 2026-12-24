import { useEffect, useMemo, useState } from 'react';
import {
  Eye,
  HeartHandshake,
  Loader2,
  MoonStar,
  Send,
  Shield,
  Sparkles,
  X,
} from 'lucide-react';
import type { PrayerRequest, PrayerShortcutId, WorldState } from '../types/world';
import {
  getPrayerContextLabel,
  getPrayerRaceLabel,
  PRAYER_MAX_MESSAGE_LENGTH,
} from '../simulation/prayers';
import { getProfessionBadge } from '../simulation/traits';
import { getClanById } from '../simulation/clans';
import { getLifeGoalLabel } from '../simulation/lifeMilestones';
import { AgentPortrait } from './InspectorPanel';

export interface PrayerModalProps {
  isOpen: boolean;
  prayers: PrayerRequest[];
  world: WorldState | null;
  worldEpoch?: number;
  isSubmitting: boolean;
  onSubmitReply: (
    prayerId: string,
    playerMessage: string,
    shortcutId?: PrayerShortcutId
  ) => void;
  onFocusAgent: (agentId: string) => void;
  onClose: () => void;
}

export function PrayerModal({
  isOpen,
  prayers,
  world,
  worldEpoch = 0,
  isSubmitting,
  onSubmitReply,
  onFocusAgent,
  onClose,
}: PrayerModalProps) {
  const [selectedPrayerId, setSelectedPrayerId] = useState<string | null>(null);
  const [draftsByPrayerId, setDraftsByPrayerId] = useState<Record<string, string>>({});

  const activePrayer = useMemo(() => {
    if (prayers.length === 0) return null;
    if (selectedPrayerId) {
      const match = prayers.find((p) => p.id === selectedPrayerId);
      if (match) return match;
    }
    return prayers[0];
  }, [prayers, selectedPrayerId]);

  useEffect(() => {
    setDraftsByPrayerId({});
    setSelectedPrayerId(null);
  }, [worldEpoch]);

  useEffect(() => {
    if (!isOpen) {
      setDraftsByPrayerId({});
      return;
    }
    const validIds = new Set(prayers.map((p) => p.id));
    setDraftsByPrayerId((prev) => {
      let changed = false;
      const next: Record<string, string> = {};
      for (const [id, value] of Object.entries(prev)) {
        if (validIds.has(id)) {
          next[id] = value;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    if (prayers.length > 0 && (!selectedPrayerId || !prayers.some((p) => p.id === selectedPrayerId))) {
      setSelectedPrayerId(prayers[0].id);
    }
  }, [isOpen, prayers, selectedPrayerId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen || !activePrayer || !world) return null;

  const agent = world.agents.find((a) => a.id === activePrayer.agentId) ?? null;
  const clan = agent ? getClanById(world, agent.clanId) : null;
  const isClanLeader = Boolean(agent && clan && clan.leaderId === agent.id);
  const goalLabel = agent ? getLifeGoalLabel(agent.lifeGoal) : null;
  const message = draftsByPrayerId[activePrayer.id] ?? '';
  const remainingChars = PRAYER_MAX_MESSAGE_LENGTH - message.length;

  const clearDraftFor = (prayerId: string) => {
    setDraftsByPrayerId((prev) => {
      if (!(prayerId in prev)) return prev;
      const next = { ...prev };
      delete next[prayerId];
      return next;
    });
  };

  const handleShortcut = (shortcutId: PrayerShortcutId) => {
    if (isSubmitting) return;
    onSubmitReply(activePrayer.id, '', shortcutId);
    clearDraftFor(activePrayer.id);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const trimmed = message.trim().slice(0, PRAYER_MAX_MESSAGE_LENGTH);
    if (!trimmed) return;
    onSubmitReply(activePrayer.id, trimmed);
    clearDraftFor(activePrayer.id);
  };

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-[#1D1611]/65 p-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] pb-[max(0.625rem,env(safe-area-inset-bottom))] pl-[max(0.625rem,env(safe-area-inset-left))] pr-[max(0.625rem,env(safe-area-inset-right))] backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="prayer-modal-title"
      data-testid="prayer-modal"
      onClick={onClose}
    >
      <div
        className="flex max-h-[calc(100dvh-20px)] w-full max-w-[460px] flex-col overflow-hidden rounded-xl border-2 border-[#3b2f24] bg-[#f5ebd6] text-[#3b2f24] shadow-[0_22px_50px_rgba(20,14,10,0.48)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <header className="flex items-start justify-between gap-2 border-b-2 border-[#3b2f24]/20 bg-[#ede0c4] px-3.5 py-2.5 sm:px-4 sm:py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#D4A64A] bg-[#FBF0D4] text-[#9A4B16]">
              <Sparkles className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="prayer-modal-title"
                className="font-display truncate text-base font-bold tracking-tight text-[#3b2f24]"
              >
                Prece ao Guardião
              </h2>
              <p className="truncate text-[11px] font-medium text-[#6B543E]">
                {activePrayer.villageName} · {getPrayerRaceLabel(activePrayer.race)}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de oração"
            data-testid="close-prayer-modal-btn"
            className="flex h-11 w-11 -my-1 -mr-1.5 sm:h-8 sm:w-8 sm:my-0 sm:mr-0 shrink-0 items-center justify-center rounded-lg border border-[#3b2f24]/25 bg-[#f5ebd6] text-[#5C4532] transition-colors hover:bg-[#e5d3ae] hover:text-[#2D2117] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        {/* Corpo rolável */}
        <div className="warm-scroll flex-1 space-y-3 overflow-y-auto px-3.5 py-3 sm:px-4 sm:py-3.5">
          {prayers.length > 1 && (
            <div className="flex items-center gap-1.5" role="tablist" aria-label="Orações pendentes">
              {prayers.map((p, index) => {
                const selected = p.id === activePrayer.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setSelectedPrayerId(p.id)}
                    className={`flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#C25934] bg-[#C25934] text-[#FFFDF8]'
                        : 'border-[#D4C2A3] bg-[#EFE4CC] text-[#4F3D2E] hover:bg-[#E7D8B7]'
                    }`}
                  >
                    <span className="truncate">
                      {index + 1}. {p.agentName}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Card do aldeão orando */}
          <div className="flex items-start gap-3 rounded-lg border border-[#D4C2A3] bg-[#EFE5CE] p-2.5 sm:p-3">
            {agent ? (
              <AgentPortrait
                agent={agent}
                season={world.time.season}
                isClanLeader={isClanLeader}
                clanCrest={clan?.crest ?? null}
                sizeClass="h-14 w-14 sm:h-16 sm:w-16"
              />
            ) : (
              <div className="h-14 w-14 shrink-0 rounded-lg border border-[#C9B390] bg-[#E5D8BC]" />
            )}

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="truncate text-sm font-bold text-[#2D241E]">
                  {activePrayer.agentName}
                </span>
                <button
                  type="button"
                  onClick={() => onFocusAgent(activePrayer.agentId)}
                  data-testid="focus-praying-agent-btn"
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[#C9B390] bg-[#FAF4E6] px-2 text-[11px] font-semibold text-[#5C4532] transition-colors hover:bg-[#E8DBC0] cursor-pointer"
                >
                  <Eye className="h-3 w-3" aria-hidden="true" />
                  <span>Ver no vale</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#6B543E]">
                {agent && <span>{getProfessionBadge(agent)}</span>}
                <span className="rounded-md border border-[#D4A64A]/60 bg-[#FBF0D4] px-1.5 py-0.5 text-[10px] font-semibold text-[#7C3A0B]">
                  {getPrayerContextLabel(activePrayer.contextKind)}
                </span>
              </div>

              {goalLabel && (
                <p className="truncate text-[11px] text-[#7A6248]">
                  Meta: {goalLabel}
                </p>
              )}
            </div>
          </div>

          {/* Fala da prece */}
          <blockquote
            data-testid="prayer-prompt-text"
            className="rounded-lg border border-[#3b2f24]/20 bg-[#FAF5E8] px-3 py-2.5 text-sm italic leading-relaxed text-[#2D241E] shadow-xs"
          >
            “{activePrayer.promptText}”
          </blockquote>

          {/* 3 Ações rápidas (toque confortável >= 44px) */}
          <div className="space-y-1.5">
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-[#6B543E]">
              Resposta rápida
            </span>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => handleShortcut('bless')}
                data-testid="prayer-quick-bless"
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#4C7A67] bg-[#4C7A67] px-2.5 text-xs font-semibold text-[#FFFDF8] transition-colors hover:bg-[#3E6756] disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <HeartHandshake className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Abençoar</span>
              </button>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => handleShortcut('courage')}
                data-testid="prayer-quick-courage"
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#B5502D] bg-[#C25934] px-2.5 text-xs font-semibold text-[#FFFDF8] transition-colors hover:bg-[#AA4B2A] disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Dar Coragem</span>
              </button>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => handleShortcut('silence')}
                data-testid="prayer-quick-silence"
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#8E775C] bg-[#EAE0CA] px-2.5 text-xs font-semibold text-[#3B2F24] transition-colors hover:bg-[#DED0B2] disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <MoonStar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Silêncio Divino</span>
              </button>
            </div>
          </div>

          {/* Resposta livre em texto */}
          <form onSubmit={handleFormSubmit} className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#6B543E]">
              <label htmlFor="prayer-reply-input" className="font-semibold uppercase tracking-wide">
                Ou sussurre uma palavra
              </label>
              <span className="tabular-nums">{remainingChars}</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="prayer-reply-input"
                type="text"
                value={message}
                maxLength={PRAYER_MAX_MESSAGE_LENGTH}
                disabled={isSubmitting}
                onChange={(e) => {
                  const val = e.target.value;
                  const pid = activePrayer.id;
                  setDraftsByPrayerId((prev) => ({ ...prev, [pid]: val }));
                }}
                onFocus={(e) => {
                  e.currentTarget.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                }}
                placeholder="Ex.: Erga a forja, tenha coragem, proteja a vila..."
                data-testid="prayer-reply-input"
                className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-[#C9B390] bg-[#FAF5E8] px-3 text-sm text-[#2D241E] placeholder:text-[#9A8874] focus:border-[#C25934] focus:outline-none"
              />
              <button
                type="submit"
                disabled={isSubmitting || !message.trim()}
                data-testid="prayer-reply-submit"
                aria-label="Enviar resposta divina"
                className="flex h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#3b2f24] bg-[#3b2f24] px-3.5 text-xs font-semibold text-[#FAF5E8] transition-colors hover:bg-[#4E3E30] disabled:opacity-45 cursor-pointer"
              >
                {isSubmitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="h-4 w-4" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">Responder</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
