import { AlertTriangle, Bell, Home, Star, Swords, X } from 'lucide-react';
import type { ClanCrest, DungeonTheme } from '../types/world';
import { ClanCrestSvg } from './ClanCrestSvg';

export interface ActiveDungeonRunSummary {
  id: string;
  dungeonId: string;
  theme: DungeonTheme;
  floor: number;
  roomIndex: number;
  totalRooms: number;
  hasDowned: boolean;
}

const DUNGEON_THEME_SHORT_LABEL: Record<DungeonTheme, string> = {
  spider_den: 'Toca',
  cursed_crypt: 'Cripta',
  volcanic_cavern: 'Vulcão',
  toxic_pit: 'Fosso',
};

export interface ProtagonistSummary {
  id: string;
  name: string;
  alive: boolean;
  isInsideHouse: boolean;
  isResting?: boolean;
  health: number;
  inDanger: boolean;
  tunicColor: string;
  crest: ClanCrest | null;
  unreadCount: number;
  latestAlertMessage: string | null;
}

export interface ProtagonistsBarProps {
  protagonists: ProtagonistSummary[];
  activeDungeonRuns?: ActiveDungeonRunSummary[];
  selectedAgentId: string | null;
  onSelectProtagonist: (agentId: string, openDiary: boolean) => void;
  onDismissMemorial: (agentId: string) => void;
  onWatchDungeonRun?: (runId: string) => void;
}

export function ProtagonistsBar({
  protagonists,
  activeDungeonRuns = [],
  selectedAgentId,
  onSelectProtagonist,
  onDismissMemorial,
  onWatchDungeonRun,
}: ProtagonistsBarProps) {
  if (protagonists.length === 0 && activeDungeonRuns.length === 0) return null;

  return (
    <div
      className="pointer-events-auto mt-1.5 flex max-w-full flex-nowrap items-center gap-1.5 self-start overflow-x-auto sm:mt-2 sm:flex-wrap sm:overflow-visible"
      role="region"
      aria-label={
        activeDungeonRuns.length > 0 && protagonists.length > 0
          ? 'Expedições ativas e protagonistas marcados'
          : activeDungeonRuns.length > 0
            ? 'Expedições de masmorra ativas'
            : 'Protagonistas marcados'
      }
      data-testid="protagonists-bar"
    >
      {activeDungeonRuns.length > 0 && onWatchDungeonRun && activeDungeonRuns.map((run, idx) => {
        const shortTheme = DUNGEON_THEME_SHORT_LABEL[run.theme] ?? 'Masmorra';
        const extraCount = idx === 0 && activeDungeonRuns.length > 1 ? activeDungeonRuns.length - 1 : 0;
        return (
          <button
            key={run.id}
            type="button"
            data-testid={`active-dungeon-pill-${run.id}`}
            onClick={(e) => {
              e.currentTarget.blur();
              onWatchDungeonRun(run.id);
            }}
            aria-label={`Assistir expedição em ${shortTheme}, Andar ${run.floor}, Sala ${run.roomIndex + 1} de ${run.totalRooms}${run.hasDowned ? ' (herói caído)' : ''}`}
            title={`Assistir ${shortTheme} · A.${run.floor} · S.${run.roomIndex + 1}/${run.totalRooms}`}
            className="flex min-h-[44px] -my-2 shrink-0 items-center sm:my-0 sm:min-h-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#B87B22] rounded-full"
          >
            <span
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold shadow-[0_4px_12px_rgba(45,36,30,0.2)] transition-colors whitespace-nowrap tabular-nums ${
                run.hasDowned
                  ? 'border-[#C84B3B] bg-[#5C2018]/95 text-[#FFE6DF] hover:bg-[#73281E]'
                  : 'border-[#C89436] bg-[#3B2A1A]/95 text-[#FDE8B4] hover:bg-[#4D3722]'
              }`}
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  run.hasDowned ? 'bg-[#F87171] animate-pulse' : 'bg-[#FBBF24] animate-pulse'
                }`}
                aria-hidden="true"
              />
              <Swords className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>
                {shortTheme} · A.{run.floor}
              </span>
              {extraCount > 0 && (
                <span className="rounded-full bg-[#B87B22]/45 px-1.5 py-0.5 text-[9.5px] leading-none text-[#FFF6DE]">
                  +{extraCount}
                </span>
              )}
            </span>
          </button>
        );
      })}
      {protagonists.map((p) => {
        const isSelected = selectedAgentId === p.id;
        const clampedHealth = Math.max(0, Math.min(100, Math.round(p.health)));
        const hasUnread = p.unreadCount > 0;

        return (
          <div
            key={p.id}
            data-testid={`protagonist-chip-${p.id}`}
            className={`group flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1 text-xs shadow-[0_4px_12px_rgba(45,36,30,0.14)] transition-colors ${
              p.inDanger
                ? 'border-[#C84B3B] bg-[#FDF1ED]/96 text-[#2D241E]'
                : isSelected
                  ? 'border-[#C25934] bg-[#FAF2DC]/98 text-[#2D241E]'
                  : !p.alive
                    ? 'border-[#C2B093] bg-[#F2ECE0]/94 text-[#5D4E40]'
                    : 'border-[#C9B390] bg-[#FAF5E8]/95 text-[#2D241E] hover:bg-[#F3EBD6]'
            }`}
          >
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onSelectProtagonist(p.id, hasUnread);
              }}
              aria-current={isSelected ? 'true' : undefined}
              title={
                p.latestAlertMessage
                  ? `${p.name} — ${p.latestAlertMessage}`
                  : p.alive
                    ? `Acompanhar ${p.name}`
                    : `${p.name} (In memoriam)`
              }
              className="flex min-h-[36px] sm:min-h-0 items-center gap-1.5 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C25934] rounded-sm"
            >
              {p.crest ? (
                <ClanCrestSvg crest={p.crest} size={15} title={p.name} />
              ) : (
                <span
                  className="inline-block h-3 w-3 shrink-0 rounded-full border border-[#3B2F24]"
                  style={{ backgroundColor: p.tunicColor }}
                  aria-hidden="true"
                />
              )}

              <div className="flex flex-col leading-none">
                <div className="flex items-center gap-1 whitespace-nowrap">
                  <Star
                    className={`h-2.5 w-2.5 shrink-0 ${
                      p.alive
                        ? 'fill-[#F2C249] text-[#8E6215]'
                        : 'fill-[#B3A28A] text-[#6E5F4E]'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="max-w-[78px] truncate font-semibold text-[11px] text-[#2D241E] sm:max-w-[100px]">
                    {p.name}
                  </span>
                  {p.inDanger && (
                    <AlertTriangle
                      className="h-3 w-3 shrink-0 text-[#C84B3B] animate-pulse"
                      aria-label="Em perigo"
                    />
                  )}
                </div>

                {!p.alive ? (
                  <span className="mt-0.5 whitespace-nowrap text-[9.5px] italic text-[#7A6856]">
                    In memoriam
                  </span>
                ) : p.isInsideHouse ? (
                  <span className="mt-0.5 flex items-center gap-0.5 whitespace-nowrap text-[9.5px] font-medium text-[#527446]">
                    <Home className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                    <span>{p.isResting ? 'Em casa · zZ' : 'Em casa'}</span>
                  </span>
                ) : (
                  <div
                    className="mt-1 h-1 w-12 overflow-hidden rounded-full bg-[#E5DAC2]"
                    aria-label={`Saúde ${clampedHealth}%`}
                  >
                    <div
                      className="h-full rounded-full transition-all duration-200"
                      style={{
                        width: `${clampedHealth}%`,
                        backgroundColor: clampedHealth >= 50 ? '#558B4C' : '#C84B3B',
                      }}
                    />
                  </div>
                )}
              </div>
            </button>

            {hasUnread && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  e.currentTarget.blur();
                  onSelectProtagonist(p.id, true);
                }}
                aria-label={`${p.unreadCount} alertas no diário de ${p.name}`}
                data-testid={`protagonist-alert-${p.id}`}
                className="flex h-9 min-w-9 -my-2 -mr-1.5 sm:my-0 sm:mr-0 sm:h-5 sm:min-w-5 shrink-0 items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[#3B2F24]"
              >
                <span className="flex h-4 min-w-4 items-center justify-center gap-0.5 rounded-full bg-[#C25934] px-1 text-[9.5px] font-bold text-[#FFFDF8] tabular-nums animate-pulse">
                  <Bell className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  <span>{p.unreadCount}</span>
                </span>
              </button>
            )}

            {!p.alive && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  e.currentTarget.blur();
                  onDismissMemorial(p.id);
                }}
                aria-label={`Dispensar memorial de ${p.name}`}
                data-testid={`protagonist-dismiss-${p.id}`}
                title="Dispensar da Barra"
                className="flex h-11 w-11 -my-3 -mr-2 sm:my-0 sm:mr-0 sm:h-5 sm:w-5 shrink-0 items-center justify-center rounded text-[#7A6856] transition-colors hover:bg-[#E2D6BE] hover:text-[#2D241E] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C25934]"
              >
                <X className="h-3.5 w-3.5 sm:h-3 sm:w-3" aria-hidden="true" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
