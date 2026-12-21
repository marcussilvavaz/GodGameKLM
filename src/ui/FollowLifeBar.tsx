import {
  FileText,
  MessageCircle,
  Pause,
  Play,
  RefreshCw,
  Star,
  X,
} from 'lucide-react';
import type { Agent, SimulationSpeed } from '../types/world';
import type { AgentClanSnapshot } from './InspectorPanel';
import { getProfessionBadge } from '../simulation/traits';
import { ClanCrestSvg } from './ClanCrestSvg';

export interface FollowLifeBarProps {
  agent: Agent;
  clanInfo: AgentClanSnapshot | null;
  speed: SimulationSpeed;
  canSwitch: boolean;
  onCycleSpeed: () => void;
  onSwitchTarget: () => void;
  onOpenInspector: () => void;
  onExit: () => void;
}

export function FollowLifeBar({
  agent,
  clanInfo,
  speed,
  canSwitch,
  onCycleSpeed,
  onSwitchTarget,
  onOpenInspector,
  onExit,
}: FollowLifeBarProps) {
  const speedLabel = speed === 0 ? 'Pausado' : `${speed}×`;
  const hasSpeech = Boolean(agent.speech && agent.speech.timer > 0 && agent.speech.text?.trim());
  const trimmedNickname = agent.nickname?.trim() ?? '';
  const trimmedThought = agent.thought?.trim() ?? '';
  const professionLabel = getProfessionBadge(agent);

  return (
    <section
      aria-label={`Seguindo a vida de ${agent.name}`}
      data-testid="follow-life-bar"
      className="pointer-events-auto mx-auto w-full max-w-[420px] rounded-xl border border-[#C9B390] bg-[#FAF5E8]/95 px-3 py-2 text-[#2D241E] shadow-[0_10px_28px_rgba(32,24,18,0.28)]"
    >
      {/* Linha superior: identidade compacta + micro-controles */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {clanInfo ? (
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#D4C3A3] bg-[#EFE6D2]">
              <ClanCrestSvg crest={clanInfo.clan.crest} size={18} />
            </div>
          ) : (
            <span
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#C9B390]"
              style={{ backgroundColor: agent.appearance.tunicColor }}
              aria-hidden="true"
            >
              <span className="h-2.5 w-2.5 rounded-full bg-[#FAF5E8]/85" />
            </span>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <span
                className="truncate font-serif text-[13.5px] font-bold leading-tight text-[#2A211B]"
                data-testid="follow-life-name"
              >
                {agent.name}
                {trimmedNickname ? ` “${trimmedNickname}”` : ''}
              </span>
              {agent.isProtagonist && (
                <Star
                  className="h-3 w-3 shrink-0 fill-[#E8B838] text-[#B87D14]"
                  aria-label="Protagonista"
                />
              )}
            </div>
            <p className="truncate text-[10.5px] leading-tight text-[#6D5B4A]">
              <span className="font-semibold text-[#8A4D2B]">{professionLabel}</span>
              {' · '}
              <span>{agent.actionLabel}</span>
            </p>
          </div>
        </div>

        {/* Controles compactos: velocidade (⏸/1×/2×), Trocar, Ficha, Sair */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onCycleSpeed();
            }}
            data-testid="follow-life-speed-btn"
            aria-label={`Velocidade: ${speedLabel}. Clique para alternar`}
            title={`Alternar velocidade (${speedLabel})`}
            className={`flex h-11 min-w-[44px] sm:h-7 sm:min-w-[34px] items-center justify-center gap-0.5 rounded-md border px-2 sm:px-1.5 text-[11px] font-bold tabular-nums transition-colors cursor-pointer ${
              speed === 0
                ? 'border-[#C25934] bg-[#C25934] text-[#FFFDF8]'
                : 'border-[#D4C3A3] bg-[#F1E8D5] text-[#3B2F24] hover:bg-[#E7DBC0]'
            }`}
          >
            {speed === 0 ? (
              <Pause className="h-3.5 w-3.5 sm:h-3 sm:w-3" aria-hidden="true" />
            ) : (
              <>
                <Play className="h-3 w-3 sm:h-2.5 sm:w-2.5 fill-current" aria-hidden="true" />
                <span>{speed}×</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onSwitchTarget();
            }}
            disabled={!canSwitch}
            data-testid="follow-life-switch-btn"
            aria-label="Trocar aldeão seguido"
            title="Trocar aldeão"
            className="flex h-11 min-w-[44px] sm:h-7 sm:min-w-0 items-center justify-center gap-1 rounded-md border border-[#D4C3A3] bg-[#F1E8D5] px-2 text-[11px] font-semibold text-[#3B2F24] transition-colors hover:bg-[#E7DBC0] disabled:opacity-45 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5 sm:h-3 sm:w-3" aria-hidden="true" />
            <span className="hidden min-[380px]:inline">Trocar</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenInspector();
            }}
            data-testid="follow-life-inspector-btn"
            aria-label="Abrir ficha do aldeão"
            title="Abrir ficha"
            className="flex h-11 min-w-[44px] sm:h-7 sm:min-w-0 items-center justify-center gap-1 rounded-md border border-[#D4C3A3] bg-[#F1E8D5] px-2 text-[11px] font-semibold text-[#3B2F24] transition-colors hover:bg-[#E7DBC0] cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5 sm:h-3 sm:w-3" aria-hidden="true" />
            <span>Ficha</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onExit();
            }}
            data-testid="follow-life-exit-btn"
            aria-label="Sair do modo Seguir Vida"
            title="Sair (Esc)"
            className="flex h-11 w-11 sm:h-7 sm:w-7 items-center justify-center rounded-md border border-[#D4C3A3] bg-[#EFE4CE] text-[#5B493A] transition-colors hover:bg-[#E5D5B7] hover:text-[#2D241E] cursor-pointer"
          >
            <X className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Pensamento humano em itálico */}
      {trimmedThought && (
        <p
          data-testid="follow-life-thought"
          className="mt-1.5 line-clamp-2 border-t border-[#E6DAC2] pt-1.5 text-[11.5px] italic leading-snug text-[#4E3F32]"
        >
          “{trimmedThought}”
        </p>
      )}

      {/* Legenda curta de fala ativa (quando houver) */}
      {hasSpeech && agent.speech && (
        <div
          data-testid="follow-life-speech"
          className="mt-1 flex items-center gap-1.5 rounded-md border-l-2 border-[#C25934] bg-[#F3E9D4] px-2 py-1 text-[11px] font-medium leading-tight text-[#2D241E]"
        >
          <MessageCircle className="h-3 w-3 shrink-0 text-[#B85832]" aria-hidden="true" />
          <span className="truncate">“{agent.speech.text}”</span>
        </div>
      )}
    </section>
  );
}
