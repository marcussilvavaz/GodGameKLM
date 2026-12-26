import {
  ChevronDown,
  ChevronUp,
  Compass,
  Crown,
  FolderOpen,
  Moon,
  Pause,
  Play,
  Sparkles,
  Sun,
  Sunrise,
  Sunset,
  Swords,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DayPhase, Season, SimulationSpeed } from '../types/world';

export interface TopBarVillageOption {
  id: string;
  name: string;
  population: number;
}

export interface TopBarProps {
  valleyName: string;
  seedCode: string;
  eraLabel: string;
  year: number;
  season: Season;
  dayOfSeason: number;
  dayPhase: DayPhase;
  population: number;
  food: number;
  wood: number;
  coins?: number;
  houseCount: number;
  villages?: TopBarVillageOption[];
  focusedVillageId?: string | null;
  onSelectVillage?: (villageId: string) => void;
  speed: SimulationSpeed;
  muted: boolean;
  hasAutoSave: boolean;
  onChangeSpeed: (speed: SimulationSpeed) => void;
  onToggleMute: () => void;
  onOpenWorldMenu: () => void;
  onRecenter: () => void;
  pendingPrayerCount?: number;
  onOpenPrayerModal?: () => void;
  showGeopoliticsButton?: boolean;
  onOpenGeopolitics?: () => void;
  rivalsCount?: number;
  onOpenRivals?: () => void;
}

const SPEED_OPTIONS: Array<{ value: SimulationSpeed; label: string; aria: string }> = [
  { value: 0, label: 'Pausa', aria: 'Pausar simulação' },
  { value: 1, label: '1x', aria: 'Velocidade normal 1x' },
  { value: 2, label: '2x', aria: 'Velocidade 2x' },
  { value: 5, label: '5x', aria: 'Velocidade 5x' },
];

function abbreviateSeason(season: Season): string {
  switch (season) {
    case 'Primavera':
      return 'Prim.';
    case 'Verão':
      return 'Ver.';
    case 'Outono':
      return 'Out.';
    case 'Inverno':
      return 'Inv.';
  }
}

function DayPhaseIcon({ phase }: { phase: DayPhase }) {
  if (phase === 'Noite' || phase === 'Madrugada') {
    return <Moon className="h-3.5 w-3.5 text-[#495C88] shrink-0" aria-hidden="true" />;
  }
  if (phase === 'Manhã') {
    return <Sunrise className="h-3.5 w-3.5 text-[#C87D2A] shrink-0" aria-hidden="true" />;
  }
  if (phase === 'Entardecer') {
    return <Sunset className="h-3.5 w-3.5 text-[#C25934] shrink-0" aria-hidden="true" />;
  }
  return <Sun className="h-3.5 w-3.5 text-[#C88A24] shrink-0" aria-hidden="true" />;
}

export function TopBar({
  valleyName,
  seedCode,
  eraLabel,
  year,
  season,
  dayOfSeason,
  dayPhase,
  population,
  food,
  wood,
  coins = 0,
  houseCount,
  villages = [],
  focusedVillageId = null,
  onSelectVillage,
  speed,
  muted,
  hasAutoSave,
  onChangeSpeed,
  onToggleMute,
  onOpenWorldMenu,
  onRecenter,
  pendingPrayerCount = 0,
  onOpenPrayerModal,
  showGeopoliticsButton = false,
  onOpenGeopolitics,
  rivalsCount = 0,
  onOpenRivals,
}: TopBarProps) {
  const [isMobileExpanded, setIsMobileExpanded] = useState(false);
  const [copiedSeed, setCopiedSeed] = useState(false);
  const copySeedTimerRef = useRef<number | null>(null);
  const hasMultipleVillages = villages.length > 1 && Boolean(onSelectVillage);

  useEffect(() => {
    return () => {
      if (copySeedTimerRef.current !== null) {
        window.clearTimeout(copySeedTimerRef.current);
        copySeedTimerRef.current = null;
      }
    };
  }, []);

  const handleCopySeed = async () => {
    try {
      await navigator.clipboard.writeText(seedCode);
      setCopiedSeed(true);
      if (copySeedTimerRef.current !== null) {
        window.clearTimeout(copySeedTimerRef.current);
      }
      copySeedTimerRef.current = window.setTimeout(() => {
        setCopiedSeed(false);
        copySeedTimerRef.current = null;
      }, 1800);
    } catch {
      // ignore
    }
  };

  return (
    <>
      {/* Versão Mobile Compacta (Pílula Translúcida visível abaixo de md ou em paisagem baixa) */}
      <div
        className="pointer-events-auto compact-hud-only items-center justify-between gap-2 rounded-full border border-[#C9B390]/80 bg-[#FAF5E8]/88 px-3 py-1.5 text-[#2D241E] shadow-[0_4px_16px_rgba(45,36,30,0.16)] backdrop-blur-md"
        role="region"
        aria-label="Painel superior compacto do vale"
      >
        <div className="flex items-center gap-2.5 text-xs font-semibold">
          <div className="flex items-center gap-1" title="População da vila">
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
              <circle cx="12" cy="7.5" r="4" fill="#E6B892" stroke="#3B2F24" strokeWidth="1.6" />
              <path
                d="M5.5 20c.4-4.2 3.1-6.5 6.5-6.5s6.1 2.3 6.5 6.5z"
                fill="#4C7A67"
                stroke="#3B2F24"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
            </svg>
            <span className="tabular-nums">{population}</span>
          </div>

          <div className="flex items-center gap-1" title="Comida">
            <span className="text-red-600 font-bold">🍎</span>
            <span className="tabular-nums">{Math.round(food)}</span>
          </div>

          <div className="flex items-center gap-1" title="Madeira">
            <span className="text-amber-800 font-bold">🪵</span>
            <span className="tabular-nums">{Math.round(wood)}</span>
          </div>

          <div className="flex items-center gap-0.5" title="Moedas da vila">
            <span className="text-amber-600 font-bold">🪙</span>
            <span className="tabular-nums">{Math.round(coins)}</span>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <span className="text-[10px] font-medium text-[#7A6248] whitespace-nowrap" title={`${season} · Dia ${dayOfSeason}`}>
            {abbreviateSeason(season)} · D{dayOfSeason}
          </span>
          {pendingPrayerCount > 0 && onOpenPrayerModal && (
            <button
              type="button"
              onClick={onOpenPrayerModal}
              data-testid="mobile-prayer-alert-btn"
              aria-label={`Ouvir ${pendingPrayerCount} ${pendingPrayerCount === 1 ? 'oração pendente' : 'orações pendentes'}`}
              title="Ouvir oração dos aldeões"
              className="relative flex h-11 w-[44px] -my-3 items-center justify-center rounded-full px-0.5 text-[#9A4B16] hover:bg-[#EFE6D4]/70 cursor-pointer shrink-0"
            >
              <span className="prayer-btn-pulse relative flex h-7 w-full items-center justify-center gap-1 rounded-full border border-[#D4A64A] bg-[#FCECC8] px-1.5 shadow-xs">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#B45309]" aria-hidden="true" />
                <span className="min-w-[1ch] text-center text-[10px] font-bold tabular-nums text-[#7C3A0B]">
                  {pendingPrayerCount}
                </span>
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsMobileExpanded(!isMobileExpanded)}
            aria-expanded={isMobileExpanded}
            aria-label={isMobileExpanded ? 'Recolher painel superior' : 'Expandir painel superior'}
            className="flex h-11 w-11 -my-3 -mr-2.5 items-center justify-center rounded-full text-[#4A3B2F] hover:bg-[#EFE6D4]/70 cursor-pointer"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#EFE6D4]">
              {isMobileExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </span>
          </button>
        </div>
      </div>

      {/* Gaveteiro expandido mobile quando isMobileExpanded === true */}
      {isMobileExpanded && (
        <div className="pointer-events-auto compact-hud-only flex-col gap-2 rounded-2xl border border-[#C9B390] bg-[#FAF5E8]/98 p-3 text-[#2D241E] shadow-[0_8px_24px_rgba(45,36,30,0.24)] backdrop-blur-md max-h-[calc(100dvh-76px)] overflow-y-auto">
          <div className="flex items-center justify-between border-b border-[#E4D5B8] pb-2">
            <div className="flex flex-col">
              <h1 className="font-display text-sm font-bold leading-tight text-[#2D241E]">
                {valleyName}
              </h1>
              <button
                type="button"
                onClick={handleCopySeed}
                className="font-mono text-[10px] text-[#7A6248] text-left hover:underline cursor-pointer"
                title="Toque para copiar a semente procedural"
              >
                {copiedSeed ? 'Semente copiada!' : `${seedCode} · ${eraLabel}`}
              </button>
            </div>
            <button
              type="button"
              onClick={() => setIsMobileExpanded(false)}
              className="flex min-h-[44px] items-center rounded-md bg-[#EFE6D4] px-3 py-1 text-[11px] font-semibold text-[#4A3B2F] cursor-pointer"
            >
              Recolher
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#6B5A49]">
            <div className="flex items-center gap-1.5 min-w-0">
              <DayPhaseIcon phase={dayPhase} />
              <span className="truncate">
                Ano {year} · {season} · Dia {dayOfSeason} · {dayPhase}
              </span>
            </div>
          </div>

          {hasMultipleVillages && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[#DECFA9] bg-[#F3EAD6] px-2.5 py-1.5">
              <label
                htmlFor="mobile-village-selector"
                className="text-[11px] font-semibold text-[#5C4B3C] whitespace-nowrap"
              >
                Aldeia ({villages.length})
              </label>
              <select
                id="mobile-village-selector"
                data-testid="mobile-village-selector"
                aria-label="Selecionar aldeia ativa"
                value={focusedVillageId ?? villages[0]?.id ?? ''}
                onChange={(e) => {
                  onSelectVillage?.(e.target.value);
                  setIsMobileExpanded(false);
                }}
                className="min-h-[44px] min-w-0 flex-1 rounded-md border border-[#C9B390] bg-[#FAF5E8] px-2 py-1 text-xs font-semibold text-[#2D241E] focus:outline-2 focus:outline-[#C25934]"
              >
                {villages.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.population} hab.)
                  </option>
                ))}
              </select>
            </div>
          )}

          {((showGeopoliticsButton && onOpenGeopolitics) || onOpenRivals) && (
            <div
              className={`grid gap-1.5 ${
                showGeopoliticsButton && onOpenGeopolitics && onOpenRivals
                  ? 'grid-cols-2'
                  : 'grid-cols-1'
              }`}
            >
              {showGeopoliticsButton && onOpenGeopolitics && (
                <button
                  type="button"
                  data-testid="mobile-geopolitics-btn"
                  onClick={() => {
                    setIsMobileExpanded(false);
                    onOpenGeopolitics();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-[#C9B390] bg-[#F2E9D6] px-2.5 py-1.5 text-xs font-semibold text-[#3C2F26] hover:bg-[#E7DBC0] whitespace-nowrap cursor-pointer"
                >
                  <Crown className="h-3.5 w-3.5 shrink-0 text-[#A27228]" aria-hidden="true" />
                  <span>Reinos</span>
                </button>
              )}
              {onOpenRivals && (
                <button
                  type="button"
                  data-testid="mobile-rivals-btn"
                  onClick={() => {
                    setIsMobileExpanded(false);
                    onOpenRivals();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-[#C9B390] bg-[#F2E9D6] px-2.5 py-1.5 text-xs font-semibold text-[#3C2F26] hover:bg-[#E7DBC0] whitespace-nowrap cursor-pointer"
                >
                  <Swords className="h-3.5 w-3.5 shrink-0 text-[#9C3321]" aria-hidden="true" />
                  <span>Rivais</span>
                  <span className="tabular-nums font-bold text-[#9C3321]">({rivalsCount})</span>
                </button>
              )}
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <div
              className="flex items-center rounded-lg border border-[#D8C9AE] bg-[#EFE7D4] p-0.5"
              role="group"
              aria-label="Velocidade da simulação"
            >
              {SPEED_OPTIONS.map((opt) => {
                const active = speed === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onChangeSpeed(opt.value);
                    }}
                    aria-label={opt.aria}
                    aria-pressed={active}
                    className={`flex h-11 min-w-[44px] items-center justify-center gap-1 rounded-md px-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#C25934] text-[#FFFDF8] shadow-xs'
                        : 'text-[#5C4B3C] hover:bg-[#E4D9C1]'
                    }`}
                  >
                    {opt.value === 0 ? <Pause className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                    <span>{opt.value === 0 ? '' : opt.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onToggleMute}
                aria-label="Som"
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#D8C9AE] bg-[#F4ECDC] text-[#5C4B3C] cursor-pointer"
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>

              <button
                type="button"
                onClick={onRecenter}
                aria-label="Centralizar"
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#D8C9AE] bg-[#F4ECDC] text-[#5C4B3C] cursor-pointer"
              >
                <Compass className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsMobileExpanded(false);
                  onOpenWorldMenu();
                }}
                className="flex h-11 items-center gap-1 rounded-lg border border-[#B5502D] bg-[#C25934] px-3 text-xs font-semibold text-[#FFFDF8] cursor-pointer"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>Mundo</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Versão Desktop (desktop-hud-only) */}
      <div
        className="pointer-events-auto desktop-hud-only flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-xl border border-[#C9B390] bg-[#FAF5E8]/96 px-3 py-2 text-[#2D241E] shadow-[0_6px_20px_rgba(45,36,30,0.18)] sm:px-4 sm:py-2.5"
        role="region"
        aria-label="Painel superior do vale"
      >
      {/* Zona 1: Nome do Vale, Seed, Era e Calendário com Fase do Dia */}
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <h1 className="font-display truncate text-sm font-bold leading-tight tracking-tight text-[#2D241E] sm:text-lg">
            {valleyName}
          </h1>
          <button
            type="button"
            onClick={handleCopySeed}
            className="font-mono text-[10px] font-semibold tracking-wider text-[#7A6248] hover:text-[#2D241E] hover:underline cursor-pointer transition-colors sm:text-[11px]"
            title="Clique para copiar a semente procedural"
            data-testid="world-seed"
          >
            {copiedSeed ? 'Copiado!' : seedCode}
          </button>
          <span
            className="hidden text-[11px] font-medium text-[#8C5B32] md:inline"
            data-testid="world-era"
          >
            · {eraLabel}
          </span>
        </div>

        <div
          className="flex items-center gap-1.5 whitespace-nowrap text-[11px] font-medium text-[#6B5A49] sm:text-xs tabular-nums"
          data-testid="world-calendar"
        >
          <DayPhaseIcon phase={dayPhase} />
          <span>
            Ano {year} · {season} · Dia {dayOfSeason} · {dayPhase}
          </span>
        </div>
      </div>

      {/* Zona 2: Seletor de Vila (somente se >1 vila) + População e Estoque da Vila */}
      <div
        className="flex items-center gap-3 text-xs font-semibold text-[#3C2F26] sm:gap-4 sm:text-sm"
        aria-label="Recursos da aldeia"
      >
        {hasMultipleVillages && (
          <select
            data-testid="village-selector"
            aria-label="Selecionar aldeia ativa"
            title="Alternar foco entre aldeias do vale"
            value={focusedVillageId ?? villages[0]?.id ?? ''}
            onChange={(e) => onSelectVillage?.(e.target.value)}
            className="h-7 max-w-[168px] truncate rounded-lg border border-[#D4C2A3] bg-[#EFE7D4] px-2 text-xs font-semibold text-[#2D241E] transition-colors hover:bg-[#E7DCC4] focus-visible:outline-2 focus-visible:outline-[#C25934] cursor-pointer"
          >
            {villages.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} ({v.population})
              </option>
            ))}
          </select>
        )}
        <div
          className="flex items-center gap-1.5 whitespace-nowrap"
          title={`População atual (${houseCount} ${houseCount === 1 ? 'casa' : 'casas'})`}
          data-testid="stat-population"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
            <circle cx="12" cy="7.5" r="4" fill="#E6B892" stroke="#3B2F24" strokeWidth="1.6" />
            <path
              d="M5.5 20c.4-4.2 3.1-6.5 6.5-6.5s6.1 2.3 6.5 6.5z"
              fill="#4C7A67"
              stroke="#3B2F24"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          </svg>
          <span className="tabular-nums">{population}</span>
          <span className="hidden text-xs font-normal text-[#786655] lg:inline">hab.</span>
        </div>

        <div
          className="flex items-center gap-1.5 whitespace-nowrap"
          title="Estoque de comida na vila"
          data-testid="stat-food"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
            <path
              d="M12 4.5c1.2-1.2 3.2-1.5 4.2-.8-.6 1.4-2 2.2-3.6 2.1"
              fill="#5D9646"
              stroke="#3B2F24"
              strokeWidth="1.3"
            />
            <circle cx="9.2" cy="14" r="4.2" fill="#D63E3A" stroke="#3B2F24" strokeWidth="1.5" />
            <circle cx="15" cy="14.5" r="4" fill="#C43330" stroke="#3B2F24" strokeWidth="1.5" />
            <circle cx="12" cy="10" r="3.8" fill="#E04E46" stroke="#3B2F24" strokeWidth="1.5" />
          </svg>
          <span className="tabular-nums">{Math.round(food)}</span>
          <span className="hidden text-xs font-normal text-[#786655] lg:inline">comida</span>
        </div>

        <div
          className="flex items-center gap-1.5 whitespace-nowrap"
          title="Estoque de madeira na vila"
          data-testid="stat-wood"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
            <rect
              x="3.5"
              y="10"
              width="14"
              height="7"
              rx="3"
              fill="#9A653E"
              stroke="#3B2F24"
              strokeWidth="1.5"
            />
            <ellipse
              cx="17.5"
              cy="13.5"
              rx="2.7"
              ry="3.5"
              fill="#DFBE8E"
              stroke="#3B2F24"
              strokeWidth="1.5"
            />
            <rect
              x="6.5"
              y="6.5"
              width="11"
              height="5"
              rx="2.5"
              fill="#B2784B"
              stroke="#3B2F24"
              strokeWidth="1.4"
            />
          </svg>
          <span className="tabular-nums">{Math.round(wood)}</span>
          <span className="hidden text-xs font-normal text-[#786655] lg:inline">madeira</span>
        </div>

        <div
          className="flex items-center gap-1.5 whitespace-nowrap"
          title="Moedas em circulação na aldeia"
          data-testid="stat-coins"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
            <circle cx="12" cy="12" r="8.2" fill="#E3B23C" stroke="#3B2F24" strokeWidth="1.5" />
            <circle cx="12" cy="12" r="5.2" fill="#F2CC66" stroke="#9C711B" strokeWidth="1" />
          </svg>
          <span className="tabular-nums">{Math.round(coins)}</span>
          <span className="hidden text-xs font-normal text-[#786655] xl:inline">moedas</span>
        </div>
      </div>

      {/* Zona 3: Velocidade, Som, Centralizar e Novo Mundo */}
      <div className="flex items-center gap-1.5 shrink-0 sm:gap-2">
        <div
          className="flex items-center rounded-lg border border-[#D8C9AE] bg-[#EFE7D4] p-0.5"
          role="group"
          aria-label="Velocidade da simulação"
        >
          {SPEED_OPTIONS.map((opt) => {
            const active = speed === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onChangeSpeed(opt.value);
                }}
                aria-label={opt.aria}
                aria-pressed={active}
                className={`flex h-11 lg:h-7 min-w-[44px] lg:min-w-0 items-center justify-center gap-1 rounded-md px-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C25934] sm:px-2 ${
                  active
                    ? 'bg-[#C25934] text-[#FFFDF8] shadow-xs'
                    : 'text-[#5C4B3C] hover:bg-[#E4D9C1] hover:text-[#2D241E]'
                }`}
              >
                {opt.value === 0 ? (
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                ) : opt.value === 1 ? (
                  <Play className="h-3 w-3" aria-hidden="true" />
                ) : null}
                <span className={opt.value === 0 ? 'hidden sm:inline' : ''}>{opt.label}</span>
              </button>
            );
          })}
        </div>

        {onOpenPrayerModal && (
          <button
            type="button"
            disabled={pendingPrayerCount <= 0}
            onClick={(e) => {
              e.currentTarget.blur();
              if (pendingPrayerCount > 0) onOpenPrayerModal();
            }}
            data-testid="desktop-prayer-alert-btn"
            aria-label={
              pendingPrayerCount > 0
                ? `Ouvir ${pendingPrayerCount} ${pendingPrayerCount === 1 ? 'oração pendente' : 'orações pendentes'}`
                : 'Nenhuma oração pendente'
            }
            title={
              pendingPrayerCount > 0
                ? 'Há aldeões erguendo preces ao céu'
                : 'Nenhuma prece pendente no momento'
            }
            className={`relative flex h-11 w-[48px] items-center justify-center gap-1.5 rounded-lg border px-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#C25934] lg:h-8 lg:w-[92px] ${
              pendingPrayerCount > 0
                ? 'prayer-btn-pulse border-[#D4A64A] bg-[#FBF0D4] text-[#7C3A0B] hover:bg-[#F6E2B3] cursor-pointer'
                : 'border-[#D8C9AE]/75 bg-[#EFE7D4]/55 text-[#8A7967] opacity-60 cursor-default'
            }`}
          >
            <Sparkles
              className={`h-3.5 w-3.5 shrink-0 ${
                pendingPrayerCount > 0 ? 'text-[#B45309]' : 'text-[#8A7967]'
              }`}
              aria-hidden="true"
            />
            <span className="hidden lg:inline">Prece</span>
            <span className="inline-block min-w-[1.2ch] text-center tabular-nums font-bold">
              {pendingPrayerCount}
            </span>
          </button>
        )}

        {showGeopoliticsButton && onOpenGeopolitics && (
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenGeopolitics();
            }}
            data-testid="desktop-geopolitics-btn"
            aria-label="Abrir painel de Clãs e Reinos"
            title="Clãs, relações entre casas e geopolítica"
            className="hidden md:flex h-8 items-center gap-1.5 rounded-lg border border-[#C9B390] bg-[#F4ECDC] px-2.5 text-xs font-semibold text-[#3C2F26] transition-colors hover:bg-[#EAE0C8] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C25934]"
          >
            <Crown className="h-3.5 w-3.5 text-[#A27228]" aria-hidden="true" />
            <span>Reinos</span>
          </button>
        )}

        {onOpenRivals && (
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenRivals();
            }}
            data-testid="desktop-rivals-btn"
            aria-label="Abrir painel de Rivais e Nêmesis"
            title="Rivais Goblins e Bandidos com feitos reais"
            className="hidden md:flex h-8 items-center gap-1.5 rounded-lg border border-[#C9B390] bg-[#F4ECDC] px-2.5 text-xs font-semibold text-[#3C2F26] transition-colors hover:bg-[#EAE0C8] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C25934]"
          >
            <Swords className="h-3.5 w-3.5 text-[#9C3321]" aria-hidden="true" />
            <span>Rivais</span>
            {rivalsCount > 0 && (
              <span className="tabular-nums font-bold text-[#9C3321]">({rivalsCount})</span>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleMute();
          }}
          aria-label={muted ? 'Ativar som ambiente' : 'Silenciar som ambiente'}
          aria-pressed={!muted}
          title={muted ? 'Ativar som' : 'Silenciar som'}
          data-testid="toggle-sound"
          className={`flex h-11 w-11 lg:h-8 lg:w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C25934] ${
            muted
              ? 'border-[#D8C9AE] bg-[#EAE1CE] text-[#8A7967] hover:text-[#2D241E]'
              : 'border-[#D8C9AE] bg-[#F4ECDC] text-[#5C4B3C] hover:bg-[#EAE0C8] hover:text-[#2D241E]'
          }`}
        >
          {muted ? (
            <VolumeX className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Volume2 className="h-4 w-4" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.currentTarget.blur();
            onRecenter();
          }}
          aria-label="Centralizar no bando"
          title="Centralizar câmera no bando"
          className="flex h-11 w-11 lg:h-8 lg:w-8 items-center justify-center rounded-lg border border-[#D8C9AE] bg-[#F4ECDC] text-[#5C4B3C] transition-colors hover:bg-[#EAE0C8] hover:text-[#2D241E] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C25934]"
        >
          <Compass className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.currentTarget.blur();
            onOpenWorldMenu();
          }}
          aria-label="Abrir menu Mundo e Arquivo"
          title="Mundo, Salvar e Exportar"
          data-testid="open-world-menu"
          className="relative flex h-11 lg:h-8 items-center gap-1.5 rounded-lg border border-[#B5502D] bg-[#C25934] px-2.5 text-xs font-semibold text-[#FFFDF8] transition-colors hover:bg-[#AA4B2A] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C25934] sm:px-3"
        >
          <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Mundo</span>
          {hasAutoSave && (
            <span
              className="h-1.5 w-1.5 rounded-full bg-[#B9E2B0]"
              aria-hidden="true"
            />
          )}
        </button>
      </div>
    </div>
    </>
  );
}
