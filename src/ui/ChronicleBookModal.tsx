import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Feather, Sparkles, X } from 'lucide-react';
import type {
  ChronicleChapter,
  ChronicleVignetteKey,
  StorytellerId,
  WorldEvent,
} from '../types/world';
import { STORYTELLER_PROFILES } from '../simulation/storytellers';

export interface ChronicleBookModalProps {
  isOpen: boolean;
  valleyName: string;
  currentYear: number;
  eraLabel: string;
  storytellerId: StorytellerId;
  chronicles: ChronicleChapter[];
  liveMilestones: WorldEvent[];
  aiChronicleEnabled: boolean;
  onClose: () => void;
}

const VIGNETTE_SPRITE_SRC: Record<ChronicleVignetteKey, { src: string; alt: string }> = {
  settlement: { src: '/sprites/campfire.webp', alt: 'Fogueira fundadora da aldeia' },
  discovery: { src: '/sprites/ancient_waystone.webp', alt: 'Monólito de descoberta antiga' },
  clan: { src: '/sprites/clan_banner.webp', alt: 'Estandarte de clã do vale' },
  raid: { src: '/sprites/goblin_banner.webp', alt: 'Estandarte de incursão goblin' },
  boss: { src: '/sprites/boss_lich.webp', alt: 'Lich dos Sepulcros' },
  hero: { src: '/sprites/agents/weapon_sunblade.webp', alt: 'Lâmina Solar lendária' },
  forge: { src: '/sprites/blacksmith_forge_lv2.webp', alt: 'Grande Forja do Vale' },
  guild: { src: '/sprites/guild_hall.webp', alt: 'Sede da Guilda dos Aventureiros' },
  season: { src: '/sprites/house_stone.webp', alt: 'Casa de Pedra da aldeia' },
};

export function ChronicleBookModal({
  isOpen,
  valleyName,
  currentYear,
  eraLabel,
  storytellerId,
  chronicles,
  liveMilestones,
  aiChronicleEnabled,
  onClose,
}: ChronicleBookModalProps) {
  const orderedChapters = useMemo(
    () => [...chronicles].sort((a, b) => a.year - b.year),
    [chronicles]
  );

  // Última página extra representa o Ano Atual em andamento
  const totalPages = orderedChapters.length + 1;
  const [pageIndex, setPageIndex] = useState<number>(() => Math.max(0, totalPages - 1));
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      setPageIndex(Math.max(0, orderedChapters.length));
      return;
    }
    setPageIndex((prev) => Math.max(0, Math.min(orderedChapters.length, prev)));
  }, [isOpen, orderedChapters.length]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        setPageIndex((p) => Math.max(0, p - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        setPageIndex((p) => Math.min(totalPages - 1, p + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose, totalPages]);

  if (!isOpen) return null;

  const isCurrentYearPage = pageIndex >= orderedChapters.length;
  const activeChapter = !isCurrentYearPage ? orderedChapters[pageIndex] : null;
  const storyteller = STORYTELLER_PROFILES[storytellerId] ?? STORYTELLER_PROFILES.classic;

  const currentYearMilestones = liveMilestones
    .filter((e) => e.year === currentYear && e.isMilestone)
    .slice(0, 20);

  const vignette = activeChapter
    ? VIGNETTE_SPRITE_SRC[activeChapter.vignetteKind] ?? VIGNETTE_SPRITE_SRC.season
    : VIGNETTE_SPRITE_SRC.settlement;

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#1D1611]/65 p-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] pb-[max(0.625rem,env(safe-area-inset-bottom))] pl-[max(0.625rem,env(safe-area-inset-left))] pr-[max(0.625rem,env(safe-area-inset-right))] sm:p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chronicle-book-title"
      data-testid="chronicle-book-modal"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88dvh] w-full max-w-[460px] flex-col overflow-hidden rounded-xl border-2 border-[#3b2f24] bg-[#f5ebd6] text-[#3b2f24] shadow-[0_22px_50px_rgba(20,14,10,0.48)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Lombada / Cabeçalho do Códice */}
        <header className="shrink-0 flex items-start justify-between gap-2 border-b-2 border-[#3b2f24]/25 bg-[#ede0c4] px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#3b2f24]/45 bg-[#f5ebd6] text-[#6F3B24]">
              <BookOpen className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="chronicle-book-title"
                className="font-display truncate text-base font-bold tracking-tight text-[#3b2f24]"
              >
                Livro das Crônicas
              </h2>
              <p className="truncate text-[11px] font-medium text-[#6B543E]">
                {valleyName} · {storyteller.name}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar Livro das Crônicas"
            data-testid="close-chronicle-book-btn"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#3b2f24]/25 bg-[#f5ebd6] text-[#5C4532] transition-colors hover:bg-[#e5d3ae] hover:text-[#2D2117] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        {/* Corpo em Pergaminho */}
        <div className="warm-scroll min-h-0 flex-1 overflow-y-auto px-3.5 py-3.5 sm:px-4">
          {activeChapter ? (
            <article className="space-y-3" data-testid="chronicle-chapter-view">
              {/* Cartão de Vinheta + Título */}
              <div className="flex items-center gap-3 rounded-lg border border-[#3b2f24]/30 bg-[#ede0c4]/85 p-2.5">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[#3b2f24]/40 bg-[#f5ebd6] p-1">
                  <img
                    src={vignette.src}
                    alt={vignette.alt}
                    className="h-full w-full object-contain"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#7A5433]">
                    <span>Ano {activeChapter.year}</span>
                    <span>·</span>
                    <span className="truncate">{activeChapter.eraLabel}</span>
                    {activeChapter.aiRefined && (
                      <span className="inline-flex items-center gap-0.5 rounded border border-[#8E5B28]/40 bg-[#f5ebd6] px-1 py-0.2 text-[9px] text-[#7A4B1C]">
                        <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                        IA
                      </span>
                    )}
                  </div>
                  <h3 className="font-display mt-0.5 text-sm font-bold leading-snug text-[#2D2117]">
                    {activeChapter.title}
                  </h3>
                </div>
              </div>

              {/* Texto Narrativo do Capítulo */}
              <p className="rounded-lg border border-[#3b2f24]/20 bg-[#faf3e3]/80 p-3 text-[13px] leading-relaxed text-[#3b2f24]">
                {activeChapter.summary}
              </p>

              {/* Métricas do Ano */}
              <div className="grid grid-cols-4 gap-1.5 text-center">
                <div className="rounded-md border border-[#3b2f24]/25 bg-[#ede0c4]/70 px-1.5 py-1.5">
                  <div className="text-[10px] text-[#6E5640]">Habitantes</div>
                  <div className="text-xs font-bold tabular-nums text-[#2D2117]">
                    {activeChapter.statsSnapshot.population}
                  </div>
                </div>
                <div className="rounded-md border border-[#3b2f24]/25 bg-[#ede0c4]/70 px-1.5 py-1.5">
                  <div className="text-[10px] text-[#6E5640]">Casas</div>
                  <div className="text-xs font-bold tabular-nums text-[#2D2117]">
                    {activeChapter.statsSnapshot.houses}
                  </div>
                </div>
                <div className="rounded-md border border-[#3b2f24]/25 bg-[#ede0c4]/70 px-1.5 py-1.5">
                  <div className="text-[10px] text-[#6E5640]">Clãs</div>
                  <div className="text-xs font-bold tabular-nums text-[#2D2117]">
                    {activeChapter.statsSnapshot.clans}
                  </div>
                </div>
                <div className="rounded-md border border-[#3b2f24]/25 bg-[#ede0c4]/70 px-1.5 py-1.5">
                  <div className="text-[10px] text-[#6E5640]">Baixas</div>
                  <div className="text-xs font-bold tabular-nums text-[#8E2B1E]">
                    {activeChapter.statsSnapshot.deaths}
                  </div>
                </div>
              </div>

              {/* Lista de Marcos Históricos */}
              {activeChapter.highlights.length > 0 && (
                <div className="rounded-lg border border-[#3b2f24]/25 bg-[#ede0c4]/55 p-2.5">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#5E452F]">
                    <Feather className="h-3 w-3" aria-hidden="true" />
                    <span>Marcos Registrados</span>
                  </div>
                  <ul className="space-y-1 text-xs leading-snug text-[#3b2f24]">
                    {activeChapter.highlights.map((item, idx) => (
                      <li key={`${activeChapter.id}_h_${idx}`} className="flex gap-1.5">
                        <span className="shrink-0 font-bold text-[#8E4E14]">•</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </article>
          ) : (
            <article className="space-y-3" data-testid="chronicle-current-year-view">
              <div className="flex items-center gap-3 rounded-lg border border-[#3b2f24]/30 bg-[#ede0c4]/85 p-2.5">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[#3b2f24]/40 bg-[#f5ebd6] p-1">
                  <img
                    src={vignette.src}
                    alt={vignette.alt}
                    className="h-full w-full object-contain"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#7A5433]">
                    <span>Ano {currentYear} · Em Curso</span>
                    <span>·</span>
                    <span className="truncate">{eraLabel}</span>
                  </div>
                  <h3 className="font-display mt-0.5 text-sm font-bold leading-snug text-[#2D2117]">
                    Páginas em Escrita
                  </h3>
                </div>
              </div>

              <p className="rounded-lg border border-[#3b2f24]/20 bg-[#faf3e3]/80 p-3 text-xs leading-relaxed text-[#4C3B2B]">
                Ao fim do Inverno do Ano {currentYear}, os marcos históricos abaixo serão selados em um capítulo permanente desta crônica
                {aiChronicleEnabled ? ' (com revisão do Cronista IA).' : ' (Modo Offline determinístico).'}
              </p>

              <div className="rounded-lg border border-[#3b2f24]/25 bg-[#ede0c4]/55 p-2.5">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#5E452F]">
                  <Feather className="h-3 w-3" aria-hidden="true" />
                  <span>Marcos Históricos do Ano {currentYear}</span>
                </div>
                {currentYearMilestones.length === 0 ? (
                  <p className="text-xs italic text-[#6E5640]">
                    Nenhum marco extraordinário foi selado ainda neste ano.
                  </p>
                ) : (
                  <ul className="space-y-1.5 text-xs leading-snug text-[#3b2f24]">
                    {currentYearMilestones.map((ev) => (
                      <li key={ev.id} className="flex gap-1.5">
                        <span className="shrink-0 font-bold text-[#8E4E14]">•</span>
                        <span>
                          <span className="font-semibold text-[#5E452F]">
                            {ev.season} (Dia {ev.day}):
                          </span>{' '}
                          {ev.message}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </article>
          )}
        </div>

        {/* Rodapé de Paginação do Livro */}
        <footer className="shrink-0 flex items-center justify-between gap-2 border-t-2 border-[#3b2f24]/25 bg-[#ede0c4] px-3.5 py-2.5 text-xs">
          <button
            type="button"
            disabled={pageIndex <= 0}
            onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
            data-testid="chronicle-prev-btn"
            className="flex h-8 items-center gap-1 rounded-lg border border-[#3b2f24]/35 bg-[#f5ebd6] px-2.5 font-semibold text-[#3b2f24] transition-colors hover:bg-[#e7d6b3] disabled:opacity-40 cursor-pointer disabled:cursor-default"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Anterior</span>
          </button>

          <span className="font-medium tabular-nums text-[#5C4532]" data-testid="chronicle-page-indicator">
            {isCurrentYearPage
              ? `Ano ${currentYear} (Atual)`
              : `Capítulo ${pageIndex + 1} de ${orderedChapters.length}`}
          </span>

          <button
            type="button"
            disabled={pageIndex >= totalPages - 1}
            onClick={() => setPageIndex((p) => Math.min(totalPages - 1, p + 1))}
            data-testid="chronicle-next-btn"
            className="flex h-8 items-center gap-1 rounded-lg border border-[#3b2f24]/35 bg-[#f5ebd6] px-2.5 font-semibold text-[#3b2f24] transition-colors hover:bg-[#e7d6b3] disabled:opacity-40 cursor-pointer disabled:cursor-default"
          >
            <span>Próximo</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </footer>
      </div>
    </div>
  );
}
