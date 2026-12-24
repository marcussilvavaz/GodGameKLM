import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Coins,
  Compass,
  Eye,
  MapPin,
  ScrollText,
  Shield,
  Skull,
  Sparkles,
  Sun,
  Swords,
} from 'lucide-react';
import type { WorldEvent } from '../types/world';
import { ClanCrestSvg } from './ClanCrestSvg';

export interface WorldLogProps {
  events: WorldEvent[];
  chroniclesCount?: number;
  activeDungeonIds?: ReadonlySet<string>;
  onOpenChronicleBook?: () => void;
  onSelectEvent?: (event: WorldEvent) => void;
  onInteract?: () => void;
}

export function WorldLog({
  events,
  chroniclesCount = 0,
  activeDungeonIds,
  onOpenChronicleBook,
  onSelectEvent,
  onInteract,
}: WorldLogProps) {
  // No mobile (< 640px) ou paisagem baixa (<= 500px), começa recolhida em 1 linha compacta para liberar o mapa
  const shouldAutoCollapse = () =>
    typeof window !== 'undefined' &&
    (window.innerWidth < 640 || window.innerHeight <= 500);
  const [collapsed, setCollapsed] = useState(shouldAutoCollapse);
  const userToggledRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncCollapseForViewport = () => {
      if (userToggledRef.current) return;
      setCollapsed(shouldAutoCollapse());
    };
    window.addEventListener('resize', syncCollapseForViewport);
    window.addEventListener('orientationchange', syncCollapseForViewport);
    return () => {
      window.removeEventListener('resize', syncCollapseForViewport);
      window.removeEventListener('orientationchange', syncCollapseForViewport);
    };
  }, []);

  const toggleCollapsedManually = (next: boolean) => {
    userToggledRef.current = true;
    setCollapsed(next);
  };
  const recent = events.slice(0, 8);
  const latest = recent[0] ?? null;

  return (
    <section
      className="pointer-events-auto min-w-0 w-[332px] max-w-[calc(100vw-88px)] sm:max-w-[332px] rounded-xl border border-[#C9B390] bg-[#FAF5E8]/95 text-[#2D241E] shadow-[0_6px_18px_rgba(45,36,30,0.18)]"
      aria-label="Registro de eventos do vale"
      data-testid="world-log"
    >
      {collapsed ? (
        <div className="flex items-center gap-1 px-2.5 py-1.5">
          {latest && latest.target && onSelectEvent ? (
            (() => {
              const latestIsLiveDungeon = Boolean(
                latest.type === 'dungeon' &&
                  latest.target?.dungeonId &&
                  activeDungeonIds?.has(latest.target.dungeonId)
              );
              return (
                <button
                  type="button"
                  onClick={() => onSelectEvent(latest)}
                  title={
                    latestIsLiveDungeon
                      ? 'Assistir expedição ao vivo'
                      : 'Ir até este evento no mapa'
                  }
                  className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1 py-0.5 text-left text-xs transition-colors hover:bg-[#EFE4CC]/80 cursor-pointer"
                >
                  {latest.type === 'clan' && latest.crest ? (
                    <ClanCrestSvg crest={latest.crest} size={14} />
                  ) : latest.type === 'clan' ? (
                    <Shield className="h-3.5 w-3.5 shrink-0 text-[#8A4D2B]" aria-hidden="true" />
                  ) : latest.type === 'discovery' ? (
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#B66418]" aria-hidden="true" />
                  ) : latest.type === 'divine' ? (
                    <Sun className="h-3.5 w-3.5 shrink-0 text-[#5D7B4A]" aria-hidden="true" />
                  ) : latest.type === 'trade' ? (
                    <Coins className="h-3.5 w-3.5 shrink-0 text-[#B47D1A]" aria-hidden="true" />
                  ) : latest.type === 'monster' ? (
                    <Skull className="h-3.5 w-3.5 shrink-0 text-[#A63522]" aria-hidden="true" />
                  ) : latest.type === 'raid' ? (
                    <Swords className="h-3.5 w-3.5 shrink-0 text-[#A63522]" aria-hidden="true" />
                  ) : latest.type === 'dungeon' ? (
                    <Compass className="h-3.5 w-3.5 shrink-0 text-[#8C5B24]" aria-hidden="true" />
                  ) : latest.type === 'guild' ? (
                    <Shield className="h-3.5 w-3.5 shrink-0 text-[#3A5A8C]" aria-hidden="true" />
                  ) : (
                    <ScrollText className="h-3.5 w-3.5 shrink-0 text-[#A85936]" aria-hidden="true" />
                  )}
                  <span className="truncate font-medium text-[#3C2E24]">{latest.message}</span>
                  {latestIsLiveDungeon && (
                    <span className="shrink-0 inline-flex items-center gap-0.5 rounded bg-[#B87B22] px-1.5 py-0.5 text-[9.5px] font-bold text-[#FFF9EE]">
                      <Eye className="h-2.5 w-2.5" aria-hidden="true" />
                      Ver
                    </span>
                  )}
                </button>
              );
            })()
          ) : (
            <button
              type="button"
              onClick={() => {
                onInteract?.();
                toggleCollapsedManually(false);
              }}
              className="flex min-w-0 flex-1 items-center gap-1.5 px-1 py-0.5 text-left text-xs font-semibold text-[#4A3B2F] cursor-pointer"
            >
              <ScrollText className="h-3.5 w-3.5 shrink-0 text-[#A85936]" aria-hidden="true" />
              <span className="truncate">{latest ? latest.message : 'Crônica do Vale'}</span>
            </button>
          )}
          {onOpenChronicleBook && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onInteract?.();
                onOpenChronicleBook();
              }}
              aria-label="Abrir Livro das Crônicas"
              title={
                chroniclesCount > 0
                  ? `Livro das Crônicas (${chroniclesCount} cap.)`
                  : 'Abrir Livro das Crônicas'
              }
              data-testid="open-chronicle-book-btn"
              className="flex h-11 w-11 -my-2.5 sm:my-0 sm:h-6 sm:w-6 shrink-0 items-center justify-center rounded-md text-[#6F3B24] transition-colors hover:bg-[#EFE4CC] hover:text-[#3b2f24] cursor-pointer"
            >
              <BookOpen className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onInteract?.();
              toggleCollapsedManually(false);
            }}
            aria-expanded={false}
            aria-label="Expandir Crônica do Vale"
            title="Expandir Crônica"
            className="flex h-11 w-11 -my-2.5 -mr-2 sm:my-0 sm:mr-0 sm:h-6 sm:w-6 shrink-0 items-center justify-center rounded-md text-[#7A6856] transition-colors hover:bg-[#EFE4CC] hover:text-[#2D241E] cursor-pointer"
          >
            <ChevronUp className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <>
          <div className="flex w-full items-center justify-between px-3 py-2 text-xs font-semibold text-[#4A3B2F]">
            <button
              type="button"
              onClick={() => {
                onInteract?.();
                toggleCollapsedManually(true);
              }}
              aria-expanded={true}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-0.5 py-0.5 text-left transition-colors hover:bg-[#F2E9D6]/80 cursor-pointer"
            >
              <ScrollText className="h-3.5 w-3.5 shrink-0 text-[#A85936]" aria-hidden="true" />
              <span className="truncate">Crônica do Vale</span>
            </button>
            <div className="flex items-center gap-1">
              {onOpenChronicleBook && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onInteract?.();
                    onOpenChronicleBook();
                  }}
                  aria-label="Abrir Livro das Crônicas"
                  title={
                    chroniclesCount > 0
                      ? `Livro das Crônicas (${chroniclesCount} cap.)`
                      : 'Abrir Livro das Crônicas'
                  }
                  data-testid="open-chronicle-book-btn"
                  className="flex h-11 w-11 -my-2.5 sm:my-0 sm:h-6 sm:w-6 shrink-0 items-center justify-center rounded-md text-[#6F3B24] transition-colors hover:bg-[#EFE4CC] hover:text-[#3b2f24] cursor-pointer"
                >
                  <BookOpen className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onInteract?.();
                  toggleCollapsedManually(true);
                }}
                aria-label="Recolher Crônica do Vale"
                className="flex h-11 w-11 -my-2.5 -mr-2 sm:my-0 sm:mr-0 sm:h-6 sm:w-6 shrink-0 items-center justify-center rounded-md text-[#7A6856] transition-colors hover:bg-[#EFE4CC] hover:text-[#2D241E] cursor-pointer"
              >
                <ChevronDown className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <ul className="warm-scroll max-h-[118px] sm:max-h-[158px] divide-y divide-[#E7DAC1] overflow-y-auto px-3 pb-2.5 pt-0.5 text-xs">
            {recent.length === 0 ? (
              <li className="py-2 text-[#7A6856]">O vale desperta em silêncio.</li>
            ) : (
              recent.map((ev) => {
                const isDiscovery = ev.type === 'discovery';
                const isClan = ev.type === 'clan';
                const isDivine = ev.type === 'divine';
                const isTrade = ev.type === 'trade';
                const isMonster = ev.type === 'monster';
                const isRaid = ev.type === 'raid';
                const isDungeon = ev.type === 'dungeon';
                const isGuild = ev.type === 'guild';
                const isLiveDungeon = Boolean(
                  isDungeon && ev.target?.dungeonId && activeDungeonIds?.has(ev.target.dungeonId)
                );
                const clickable = Boolean(ev.target && onSelectEvent);

                const body = (
                  <>
                    <div className="flex items-center justify-between gap-1 text-[11px] font-medium tabular-nums">
                      <span className="flex items-center gap-1.5">
                        {isClan && ev.crest ? (
                          <ClanCrestSvg crest={ev.crest} size={13} />
                        ) : isClan ? (
                          <Shield
                            className="h-3 w-3 shrink-0 text-[#8A4D2B]"
                            aria-hidden="true"
                          />
                        ) : isDiscovery ? (
                          <Sparkles
                            className="h-3 w-3 shrink-0 text-[#B66418]"
                            aria-hidden="true"
                          />
                        ) : isDivine ? (
                          <Sun
                            className="h-3 w-3 shrink-0 text-[#5D7B4A]"
                            aria-hidden="true"
                          />
                        ) : isTrade ? (
                          <Coins
                            className="h-3 w-3 shrink-0 text-[#B47D1A]"
                            aria-hidden="true"
                          />
                        ) : isMonster ? (
                          <Skull
                            className="h-3 w-3 shrink-0 text-[#A63522]"
                            aria-hidden="true"
                          />
                        ) : isRaid ? (
                          <Swords
                            className="h-3 w-3 shrink-0 text-[#A63522]"
                            aria-hidden="true"
                          />
                        ) : isDungeon ? (
                          <Compass
                            className="h-3 w-3 shrink-0 text-[#8C5B24]"
                            aria-hidden="true"
                          />
                        ) : isGuild ? (
                          <Shield
                            className="h-3 w-3 shrink-0 text-[#3A5A8C]"
                            aria-hidden="true"
                          />
                        ) : null}
                        <span
                          className={
                            isDiscovery
                              ? 'font-semibold text-[#8E4E14]'
                              : isClan
                                ? 'font-semibold text-[#6F3B24]'
                                : isDivine
                                  ? 'font-semibold text-[#4B683B]'
                                  : isTrade
                                    ? 'font-semibold text-[#8A5F16]'
                                    : isMonster || isRaid
                                      ? 'font-semibold text-[#962D1D]'
                                      : isDungeon
                                        ? 'font-semibold text-[#7A4D1E]'
                                        : isGuild
                                          ? 'font-semibold text-[#314E7A]'
                                          : 'text-[#85725F]'
                          }
                        >
                          Ano {ev.year} · {ev.season} · Dia {ev.day}
                        </span>
                      </span>
                      {clickable &&
                        (isLiveDungeon ? (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-[#B87B22] px-1.5 py-0.5 text-[9.5px] font-bold text-[#FFF9EE]">
                            <Eye className="h-2.5 w-2.5" aria-hidden="true" />
                            Assistir
                          </span>
                        ) : (
                          <MapPin
                            className="h-3 w-3 shrink-0 text-[#9B856E] opacity-70 group-hover:opacity-100 group-hover:text-[#A85936]"
                            aria-hidden="true"
                          />
                        ))}
                    </div>
                    <p
                      className={
                        isDiscovery || isClan || isMonster || isRaid || isDungeon || isGuild
                          ? 'mt-0.5 font-semibold text-[#3C2410]'
                          : 'mt-0.5 text-[#2D241E]'
                      }
                    >
                      {ev.message}
                    </p>
                  </>
                );

                const itemBoxClass = isDiscovery
                  ? 'rounded-md border-l-3 border-[#C87A22] bg-[#F7E7C0]/90 px-2 py-1.5 hover:bg-[#F3DC9F]'
                  : isClan
                    ? 'rounded-md border-l-3 border-[#9B5035] bg-[#F3E5CE]/90 px-2 py-1.5 hover:bg-[#ECD8B6]'
                    : isMonster || isRaid
                      ? 'rounded-md border-l-3 border-[#B43D29] bg-[#F6E2DA]/90 px-2 py-1.5 hover:bg-[#EED2C6]'
                      : isDungeon
                        ? 'rounded-md border-l-3 border-[#9A6828] bg-[#F5EAD2]/90 px-2 py-1.5 hover:bg-[#ECDCBC]'
                        : isGuild
                          ? 'rounded-md border-l-3 border-[#3A5A8C] bg-[#E3EAF4]/90 px-2 py-1.5 hover:bg-[#D5E1F0]'
                          : 'rounded-md px-1 py-1.5 hover:bg-[#F0E6D0]/85';

                const staticBoxClass = isDiscovery
                  ? 'rounded-md border-l-3 border-[#C87A22] bg-[#F7E7C0]/90 px-2 py-1.5 leading-snug'
                  : isClan
                    ? 'rounded-md border-l-3 border-[#9B5035] bg-[#F3E5CE]/90 px-2 py-1.5 leading-snug'
                    : isMonster || isRaid
                      ? 'rounded-md border-l-3 border-[#B43D29] bg-[#F6E2DA]/90 px-2 py-1.5 leading-snug'
                      : isDungeon
                        ? 'rounded-md border-l-3 border-[#9A6828] bg-[#F5EAD2]/90 px-2 py-1.5 leading-snug'
                        : isGuild
                          ? 'rounded-md border-l-3 border-[#3A5A8C] bg-[#E3EAF4]/90 px-2 py-1.5 leading-snug'
                          : 'py-1.5 px-0.5 leading-snug';

                return (
                  <li
                    key={ev.id}
                    data-event-type={ev.type}
                    className={
                      isDiscovery || isClan || isMonster || isRaid || isDungeon || isGuild
                        ? 'my-1'
                        : ''
                    }
                  >
                    {clickable ? (
                      <button
                        type="button"
                        onClick={() => onSelectEvent?.(ev)}
                        title={isLiveDungeon ? 'Assistir expedição ao vivo' : 'Focar câmera neste evento'}
                        className={`group block w-full text-left leading-snug transition-colors cursor-pointer ${itemBoxClass}`}
                      >
                        {body}
                      </button>
                    ) : (
                      <div className={staticBoxClass}>{body}</div>
                    )}
                  </li>
                );
              })
            )}
          </ul>
        </>
      )}
    </section>
  );
}
