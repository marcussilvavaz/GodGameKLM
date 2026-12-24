import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ScrollText,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import type { WorldState } from '../types/world';
import {
  WORD_OF_GOD_MAJOR_COST,
  WORD_OF_GOD_MAX_TEXT_LENGTH,
  WORD_OF_GOD_MULTI_COST,
  WORD_OF_GOD_QUICK_CHIPS,
  WORD_OF_GOD_SIMPLE_COST,
  type WordOfGodExecutionResult,
} from '../simulation/wordOfGod';

export interface WordOfGodModalProps {
  isOpen: boolean;
  world: WorldState | null;
  worldEpoch?: number;
  divineFaith: number;
  freeFaithMode: boolean;
  isSubmitting: boolean;
  lastResult: WordOfGodExecutionResult | null;
  lastSource: 'ai' | 'offline' | null;
  onSubmitDecree: (text: string) => void;
  onClose: () => void;
}

export function WordOfGodModal({
  isOpen,
  world,
  worldEpoch = 0,
  divineFaith,
  freeFaithMode,
  isSubmitting,
  lastResult,
  lastSource,
  onSubmitDecree,
  onClose,
}: WordOfGodModalProps) {
  const [text, setText] = useState('');

  useEffect(() => {
    setText('');
  }, [worldEpoch]);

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

  if (!isOpen || !world) return null;

  const displayFaith = Math.floor(divineFaith);
  const remainingChars = WORD_OF_GOD_MAX_TEXT_LENGTH - text.length;
  const blockedOrUnsupported = lastResult
    ? [...lastResult.rejected, ...lastResult.unsupported]
    : [];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const trimmed = text.trim().slice(0, WORD_OF_GOD_MAX_TEXT_LENGTH);
    if (!trimmed) return;
    onSubmitDecree(trimmed);
  };

  const handleChipClick = (chipText: string) => {
    if (isSubmitting) return;
    setText(chipText);
  };

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-start justify-center bg-[#1D1611]/65 p-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] pb-[max(0.625rem,env(safe-area-inset-bottom))] pl-[max(0.625rem,env(safe-area-inset-left))] pr-[max(0.625rem,env(safe-area-inset-right))] backdrop-blur-[2px] sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="word-of-god-modal-title"
      data-testid="word-of-god-modal"
      onClick={onClose}
    >
      <div
        className="flex max-h-[calc(100dvh-20px)] w-full max-w-[500px] flex-col overflow-hidden rounded-xl border-2 border-[#3b2f24] bg-[#f5ebd6] text-[#3b2f24] shadow-[0_22px_50px_rgba(20,14,10,0.48)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <header className="flex items-start justify-between gap-2 border-b-2 border-[#3b2f24]/20 bg-[#ede0c4] px-3.5 py-2.5 sm:px-4 sm:py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#C25934]/60 bg-[#FBF0D4] text-[#9A4B16]">
              <ScrollText className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2
                  id="word-of-god-modal-title"
                  className="font-display truncate text-base font-bold tracking-tight text-[#3b2f24]"
                >
                  A Palavra de Deus
                </h2>
                <span
                  data-testid="word-of-god-faith-badge"
                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                    freeFaithMode
                      ? 'bg-[#E0E7FF] text-[#3730A3]'
                      : displayFaith < WORD_OF_GOD_SIMPLE_COST
                        ? 'bg-[#FEE2E2] text-[#991B1B]'
                        : 'bg-[#FEF3C7] text-[#92400E]'
                  }`}
                >
                  <Sparkles className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  {freeFaithMode ? '0 Fé (Livre)' : `${displayFaith} Fé`}
                </span>
              </div>
              <p className="truncate text-[11px] font-medium text-[#6B543E]">
                {freeFaithMode
                  ? 'Modo Livre ativo · decretos sem custo'
                  : `Custo: ${WORD_OF_GOD_SIMPLE_COST} simples · ${WORD_OF_GOD_MAJOR_COST} maior · ${WORD_OF_GOD_MULTI_COST} múltiplo`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar Palavra de Deus"
            data-testid="close-word-of-god-btn"
            className="flex h-11 w-11 -my-1 -mr-1.5 shrink-0 items-center justify-center rounded-lg border border-[#3b2f24]/25 bg-[#f5ebd6] text-[#5C4532] transition-colors hover:bg-[#e5d3ae] hover:text-[#2D2117] sm:my-0 sm:mr-0 sm:h-8 sm:w-8 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        {/* Corpo rolável — input sempre no topo para sobreviver ao teclado mobile */}
        <div className="warm-scroll flex-1 space-y-3 overflow-y-auto px-3.5 py-3 sm:px-4 sm:py-3.5">
          <form onSubmit={handleSubmit} className="space-y-2">
            <div className="flex items-center justify-between text-[11px] text-[#6B543E]">
              <label
                htmlFor="word-of-god-input"
                className="font-semibold uppercase tracking-wide"
              >
                Pronuncie um decreto soberano
              </label>
              <span className="tabular-nums">{remainingChars}</span>
            </div>

            <textarea
              id="word-of-god-input"
              rows={2}
              value={text}
              maxLength={WORD_OF_GOD_MAX_TEXT_LENGTH}
              disabled={isSubmitting}
              onChange={(e) => setText(e.target.value)}
              placeholder="Ex.: Declarem Guerra Santa entre dois reinos, tragam o Inverno, ou ergam um santuário..."
              data-testid="word-of-god-input"
              className="min-h-[68px] w-full resize-none rounded-lg border border-[#C9B390] bg-[#FAF5E8] px-3 py-2 text-sm text-[#2D241E] placeholder:text-[#9A8874] focus:border-[#C25934] focus:outline-none disabled:opacity-60"
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-[#6B543E]">
                {lastSource && (
                  <span
                    data-testid="word-of-god-source-badge"
                    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                      lastSource === 'ai'
                        ? 'border-[#4C7A67]/50 bg-[#E6F2EC] text-[#2F5B48]'
                        : 'border-[#B69F7D] bg-[#EAE0CA] text-[#5C4532]'
                    }`}
                  >
                    {lastSource === 'ai' ? (
                      <>
                        <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                        IA
                      </>
                    ) : (
                      <>
                        <WifiOff className="h-2.5 w-2.5" aria-hidden="true" />
                        Offline
                      </>
                    )}
                  </span>
                )}
                <span className="truncate">Sem veto do Conselho.</span>
              </div>

              <button
                type="submit"
                disabled={isSubmitting || text.trim().length < 3}
                data-testid="word-of-god-submit"
                className="flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#3b2f24] bg-[#C25934] px-4 text-sm font-bold text-[#FFFDF8] shadow-xs transition-colors hover:bg-[#AA4B2A] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Manifestando…</span>
                  </>
                ) : (
                  <>
                    <ScrollText className="h-4 w-4" aria-hidden="true" />
                    <span>Decretar</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Atalhos rápidos */}
          <div className="space-y-1.5">
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-[#6B543E]">
              Decretos rápidos
            </span>
            <div className="flex flex-wrap gap-1.5">
              {WORD_OF_GOD_QUICK_CHIPS.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => handleChipClick(chip.text)}
                  className="min-h-[44px] sm:min-h-[34px] rounded-lg border border-[#C9B390] bg-[#EFE5CE] px-3 py-1.5 text-xs font-semibold text-[#3B2F24] transition-colors hover:bg-[#E5D5B2] disabled:opacity-50 cursor-pointer"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>

          {/* Resultado do último decreto */}
          {lastResult && (
            <section
              data-testid="word-of-god-result"
              aria-live="polite"
              className="space-y-2 rounded-lg border border-[#3b2f24]/20 bg-[#FAF5E8] p-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[#E4D5B8] pb-1.5">
                <span className="font-bold text-[#2D241E]">
                  {lastResult.ok ? 'Decreto pronunciado' : 'Decreto não manifestado'}
                </span>
                <span className="tabular-nums text-[11px] font-semibold text-[#6B543E]">
                  {lastResult.faithCost > 0
                    ? `-${lastResult.faithCost} Fé · Restam ${lastResult.remainingFaith}`
                    : `0 Fé · Restam ${lastResult.remainingFaith}`}
                </span>
              </div>

              {lastResult.manifested.length > 0 && (
                <div className="space-y-1" data-testid="word-of-god-manifested">
                  <div className="flex items-center gap-1 font-bold uppercase tracking-wide text-[10px] text-[#2F5B48]">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Manifestado</span>
                  </div>
                  <ul className="space-y-1 pl-4 text-[#2D241E] list-disc">
                    {lastResult.manifested.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {blockedOrUnsupported.length > 0 && (
                <div className="space-y-1" data-testid="word-of-god-blocked">
                  <div className="flex items-center gap-1 font-bold uppercase tracking-wide text-[10px] text-[#9A3412]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Impedido / Não existe neste mundo</span>
                  </div>
                  <ul className="space-y-1 pl-4 text-[#6B3E26] list-disc">
                    {blockedOrUnsupported.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
