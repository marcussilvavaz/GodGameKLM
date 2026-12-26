import { useEffect, useRef, useState } from 'react';
import { Loader2, Send, Sparkles, X } from 'lucide-react';
import type { Agent, Monster, WorldState } from '../types/world';
import type { FollowTarget } from '../simulation/followLife';
import {
  WHISPER_MAX_TEXT_LENGTH,
  getQuickWhisperChipsForTarget,
  getTargetTacticalCooldownRemainingSec,
  getWhisperTargetCategory,
  type UniversalWhisperAction,
} from '../simulation/whisperUniversal';

export interface WhisperComposerModalProps {
  open: boolean;
  world: WorldState | null;
  agent: Agent | null;
  monster: Monster | null;
  lightCooldownActive: boolean;
  aiInFlight: boolean;
  notice: string | null;
  onCastChip: (
    target: FollowTarget,
    action: Exclude<UniversalWhisperAction, 'unsupported'>
  ) => void;
  onSubmitFreeText: (target: FollowTarget, text: string) => void;
  onClose: () => void;
}

export function WhisperComposerModal({
  open,
  world,
  agent,
  monster,
  lightCooldownActive,
  aiInFlight,
  notice,
  onCastChip,
  onSubmitFreeText,
  onClose,
}: WhisperComposerModalProps) {
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  const activeTarget: FollowTarget | null = agent
    ? { type: 'agent', id: agent.id }
    : monster
      ? { type: 'monster', id: monster.id }
      : null;

  const targetEntity = agent ?? monster;

  // Esc fecha apenas o compositor sem encerrar o modo Seguir
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  useEffect(() => {
    setText('');
  }, [activeTarget?.type, activeTarget?.id, open]);

  if (!open || !world || !activeTarget || !targetEntity) return null;

  const targetUnion = agent
    ? ({ type: 'agent', agent } as const)
    : ({ type: 'monster', monster: monster! } as const);

  const category = getWhisperTargetCategory(targetUnion);
  const chips = getQuickWhisperChipsForTarget(targetUnion);
  const tacticalRemainingSec = Math.ceil(
    getTargetTacticalCooldownRemainingSec(world, targetEntity)
  );
  const tacticalBlocked = tacticalRemainingSec > 0;

  const categoryLabel =
    category === 'nemesis'
      ? 'Nêmesis'
      : category === 'monster'
        ? 'Criatura'
        : category === 'goblin'
          ? 'Goblin'
          : category === 'bandit'
            ? 'Bandido'
            : 'Aldeão';

  const placeholder =
    category === 'villager'
      ? `Sussurre para ${targetEntity.name} (ex.: recue para a vila, foque na forja)...`
      : category === 'nemesis'
        ? `Provoque ou abale ${targetEntity.name} (ex.: recue, enfureça)...`
        : category === 'monster'
          ? `Sussurre para ${targetEntity.name} (ex.: afugentar, provocar, fúria)...`
          : `Sussurre para ${targetEntity.name} (ex.: afastar, provocar, fúria)...`;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (trimmed.length < 2 || aiInFlight) return;
    onSubmitFreeText(activeTarget, trimmed);
    setText('');
    inputRef.current?.blur();
  };

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-12 sm:top-16 z-40 px-2.5"
      data-testid="whisper-composer-overlay"
    >
      <section
        role="dialog"
        aria-label={`Sussurro para ${targetEntity.name}`}
        data-testid="whisper-composer-card"
        onPointerDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        className="pointer-events-auto mx-auto w-full max-w-[392px] rounded-xl border border-[#C9B390] bg-[#FAF5E8]/96 px-3 py-2.5 text-[#2D241E] shadow-[0_12px_32px_rgba(24,18,12,0.34)] backdrop-blur-sm"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#B4532A]" aria-hidden="true" />
            <span className="truncate font-serif text-[13px] font-bold text-[#2A211B]">
              Sussurro · {targetEntity.name}
            </span>
            <span className="shrink-0 rounded border border-[#D8C9AE] bg-[#EFE6D2] px-1.5 py-0.5 text-[9.5px] font-semibold text-[#6A533E]">
              {categoryLabel}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {tacticalBlocked && (
              <span
                data-testid="whisper-tactical-cooldown"
                className="rounded bg-[#F3E4CE] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-[#8F4A1E]"
                title="Cooldown tático em tempo de simulação"
              >
                Tático {tacticalRemainingSec}s
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar Sussurro"
              data-testid="whisper-composer-close"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[#D4C3A3] bg-[#EFE4CE] text-[#5B493A] hover:bg-[#E5D5B7] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Chips rápidos 100% locais (0ms, zero chamada de IA) */}
        <div
          className={`grid gap-1.5 ${chips.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}
          data-testid="whisper-composer-chips"
        >
          {chips.map((chip) => {
            const disabled = chip.tactical ? tacticalBlocked : lightCooldownActive;
            return (
              <button
                key={chip.action}
                type="button"
                disabled={disabled}
                onClick={() => onCastChip(activeTarget, chip.action)}
                data-testid={`whisper-chip-${chip.action}`}
                className="flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-[#D8C9AE] bg-[#F2E9D6] px-2 py-1 text-[11px] font-semibold text-[#2D241E] transition-colors hover:bg-[#E7DBC0] disabled:opacity-45 cursor-pointer"
              >
                <span aria-hidden="true">{chip.icon}</span>
                <span className="truncate">{chip.label}</span>
              </button>
            );
          })}
        </div>

        {/* Campo opcional de texto livre (não pausa o jogo) */}
        <form onSubmit={handleSubmit} className="mt-2 flex items-center gap-1.5">
          <input
            ref={inputRef}
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={WHISPER_MAX_TEXT_LENGTH}
            disabled={aiInFlight}
            placeholder={placeholder}
            aria-label={`Sussurro livre para ${targetEntity.name}`}
            data-testid="whisper-free-input"
            className="min-w-0 flex-1 rounded-lg border border-[#D4C3A3] bg-[#FFFDF8] px-2.5 py-1.5 text-[12px] text-[#2D241E] placeholder:text-[#8E7B68] focus:border-[#B4532A] focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={aiInFlight || text.trim().length < 2}
            data-testid="whisper-free-submit"
            aria-label="Enviar sussurro"
            className="flex h-9 shrink-0 items-center justify-center gap-1 rounded-lg bg-[#B4532A] px-2.5 text-[11.5px] font-semibold text-[#FFFDF8] transition-colors hover:bg-[#9C4420] disabled:opacity-45 cursor-pointer"
          >
            {aiInFlight ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden min-[360px]:inline">Enviar</span>
          </button>
        </form>

        {notice && (
          <p
            role="status"
            data-testid="whisper-composer-notice"
            className="mt-1.5 rounded-md border border-[#E4D5B8] bg-[#F5ECDA] px-2 py-1 text-[11px] leading-snug text-[#7A3F20]"
          >
            {notice}
          </p>
        )}
      </section>
    </div>
  );
}
