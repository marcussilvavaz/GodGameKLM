import { useEffect, useState } from 'react';
import {
  CloudLightning,
  CloudRain,
  Eye,
  EyeOff,
  Flame,
  ScrollText,
  Skull,
  Sparkles,
  Sprout,
  Sun,
  Wand2,
  Wind,
  X,
} from 'lucide-react';
import type { DivineWeatherState, NaturalWeatherState } from '../types/world';
import {
  CREATURE_SUMMON_COSTS,
  SUMMON_CREATURE_CATALOG,
  WEATHER_SUMMON_COSTS,
  getSummonCreatureLabel,
  type MapPowerId,
  type SummonCreatureCategory,
  type SummonCreatureId,
  type SummonWeatherId,
} from '../simulation/divinePowers';

export interface DivineToolbarProps {
  activePower: MapPowerId | null;
  activeSummonCreature?: SummonCreatureId | null;
  cooldownActive: boolean;
  divineWeather: DivineWeatherState | null;
  naturalWeather?: NaturalWeatherState | null;
  divineFaith?: number;
  freeFaithMode?: boolean;
  notice: string | null;
  onSelectPower: (power: MapPowerId) => void;
  onCancelPower: () => void;
  onArmSummonCreature?: (creature: SummonCreatureId) => void;
  onCancelSummonCreature?: () => void;
  onSummonWeather?: (weather: SummonWeatherId) => void;
  onToggleFreeFaithMode?: () => void;
  divineEyeActive?: boolean;
  onToggleDivineEye?: () => void;
  wordOfGodActive?: boolean;
  onOpenWordOfGod?: () => void;
}

const MAP_POWERS: Array<{
  id: MapPowerId;
  label: string;
  title: string;
  targeted: boolean;
}> = [
  {
    id: 'earth_bounty',
    label: 'Dádiva',
    title: 'Dádiva da Terra (toque no vale para florescer frutos e hortas)',
    targeted: true,
  },
  {
    id: 'fertile_rain',
    label: 'Chuva',
    title: 'Chuva Fértil temporária (~45s acelerando hortas e pomares)',
    targeted: false,
  },
  {
    id: 'controlled_storm',
    label: 'Tempestade',
    title: 'Tempestade Controlada (toque no vale; segura com piso de saúde >= 25)',
    targeted: true,
  },
];

const CREATURE_SUBTABS: Array<{ id: SummonCreatureCategory; label: string }> = [
  { id: 'povos', label: 'Povos' },
  { id: 'fauna', label: 'Fauna' },
  { id: 'monsters', label: 'Monstros' },
  { id: 'bosses', label: 'Chefes' },
];

interface WeatherDef {
  id: SummonWeatherId;
  label: string;
  summary: string;
  icon: typeof CloudLightning;
}

const WEATHER_CATALOG: WeatherDef[] = [
  {
    id: 'severe_storm',
    label: 'Tempestade Severa',
    summary: '45s · Raios, ventos e lentidão ao ar livre',
    icon: CloudLightning,
  },
  {
    id: 'passing_hurricane',
    label: 'Furacão Passageiro',
    summary: '36s · Rajadas uivantes e perigo externo',
    icon: Wind,
  },
  {
    id: 'heatwave_drought',
    label: 'Onda de Calor/Seca',
    summary: '60s · Secagem rápida; poço torna-se vital',
    icon: Sun,
  },
];

export function DivineToolbar({
  activePower,
  activeSummonCreature = null,
  cooldownActive,
  divineWeather,
  naturalWeather,
  divineFaith = 100,
  freeFaithMode = false,
  notice,
  onSelectPower,
  onCancelPower,
  onArmSummonCreature,
  onCancelSummonCreature,
  onSummonWeather,
  onToggleFreeFaithMode,
  divineEyeActive = false,
  onToggleDivineEye,
  wordOfGodActive = false,
  onOpenWordOfGod,
}: DivineToolbarProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isSummonOpen, setIsSummonOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [summonTab, setSummonTab] = useState<'creatures' | 'weather'>('creatures');
  const [creatureSubTab, setCreatureSubTab] = useState<SummonCreatureCategory>('povos');

  const weatherText = divineWeather
    ? `${divineWeather.kind === 'fertile_rain' ? 'Chuva Fértil' : 'Tempestade'} · ${Math.ceil(
        divineWeather.remainingSeconds
      )}s`
    : naturalWeather
      ? `${
          naturalWeather.kind === 'severe_storm'
            ? 'Tempestade Severa'
            : naturalWeather.kind === 'passing_hurricane'
              ? 'Furacão'
              : 'Onda de Calor'
        } · ${Math.ceil(naturalWeather.remainingSeconds)}s`
      : null;

  const activeDef = activePower ? MAP_POWERS.find((p) => p.id === activePower) ?? null : null;
  const activeCreatureLabel = activeSummonCreature
    ? getSummonCreatureLabel(activeSummonCreature)
    : null;
  const filteredCreatures = SUMMON_CREATURE_CATALOG.filter(
    (entry) => entry.category === creatureSubTab
  );

  const hasFloatingMenuOpen = isMobileMenuOpen || isSummonOpen || isOpen;
  const displayFaith = Math.floor(divineFaith);

  const closeMenus = () => {
    setIsMobileMenuOpen(false);
    setIsSummonOpen(false);
    setIsOpen(false);
  };

  useEffect(() => {
    if (!hasFloatingMenuOpen && !activePower && !activeSummonCreature) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (hasFloatingMenuOpen) {
        setIsMobileMenuOpen(false);
        setIsSummonOpen(false);
        setIsOpen(false);
        return;
      }
      if (activePower) {
        onCancelPower();
        return;
      }
      if (activeSummonCreature) {
        onCancelSummonCreature?.();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [hasFloatingMenuOpen, activePower, activeSummonCreature, onCancelPower, onCancelSummonCreature]);

  return (
    <div
      className="pointer-events-auto relative flex flex-col items-end gap-1.5"
      data-testid="divine-toolbar"
    >
      {/* Backdrop transparente para fechar menus ao tocar fora sem disparar clique acidental no Canvas */}
      {hasFloatingMenuOpen && (
        <div
          aria-hidden="true"
          onClick={closeMenus}
          className="fixed inset-0 z-20 pointer-events-auto bg-transparent"
        />
      )}

      {/* Camada flutuante desacoplada acima do botão (nunca empurra o WorldLog nem vaza na borda direita) */}
      {(notice || activeDef || activeCreatureLabel || isSummonOpen || isOpen || isMobileMenuOpen) && (
        <div className="pointer-events-none absolute bottom-full right-0 z-30 mb-2 flex w-max max-w-[calc(100vw-24px)] flex-col items-end gap-1.5">
          {notice && (
            <div
              role="status"
              data-testid="divine-map-notice"
              className="pointer-events-auto max-w-[min(280px,calc(100vw-24px))] rounded-lg border border-[#C9B390] bg-[#FAF5E8]/96 px-2.5 py-1 text-[11px] font-medium text-[#3C2F26] shadow-[0_4px_12px_rgba(45,36,30,0.16)]"
            >
              {notice}
            </div>
          )}

          {/* Banner de mira para Poderes de Mapa */}
          {activeDef && (
            <div
              data-testid="divine-targeting-banner"
              className="pointer-events-auto flex max-w-[calc(100vw-24px)] items-center gap-1.5 rounded-lg border border-[#C25934]/60 bg-[#FAF5E8]/96 px-2.5 py-1 text-[11px] font-semibold text-[#2D241E] shadow-[0_4px_14px_rgba(45,36,30,0.18)]"
            >
              <span className="sm:whitespace-nowrap">
                {activeDef.label}: toque no vale
              </span>
              <button
                type="button"
                onClick={onCancelPower}
                aria-label="Cancelar poder no mapa"
                title="Cancelar (Esc)"
                className="flex h-11 w-11 sm:h-6 sm:w-6 -my-2 -mr-1.5 sm:m-0 shrink-0 items-center justify-center rounded-md text-[#6B5A49] transition-colors hover:bg-[#EFE4CC] hover:text-[#2D241E] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Banner discreto de mira para Invocação de Criatura (modo contínuo) */}
          {activeCreatureLabel && (
            <div
              data-testid="divine-summon-targeting-banner"
              className="pointer-events-auto flex max-w-[calc(100vw-24px)] items-center gap-2 rounded-lg border border-[#7E22CE]/60 bg-[#FAF5E8]/96 pl-2.5 pr-1 py-0.5 text-[11px] font-semibold text-[#2D241E] shadow-[0_4px_14px_rgba(45,36,30,0.18)]"
            >
              <span className="truncate">
                Toque contínuo · {activeCreatureLabel}
              </span>
              <button
                type="button"
                onClick={onCancelSummonCreature}
                aria-label="Cancelar invocação"
                title="Cancelar (Esc)"
                className="flex min-h-[44px] shrink-0 items-center gap-1 rounded-md border border-[#D4C3A3] bg-[#EFE6D4] px-2.5 text-[11px] font-semibold text-[#4A3B2F] transition-colors hover:bg-[#E4D5B8] hover:text-[#2D241E] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cancelar</span>
              </button>
            </div>
          )}

          {/* Gaveteiro Divino de Invocação WorldBox (v0.40.8) */}
          {isSummonOpen && (
            <div
              role="dialog"
              aria-label="Gaveta de Invocação Divina"
              data-testid="divine-summon-drawer"
              className="pointer-events-auto flex w-[340px] max-w-[calc(100vw-24px)] max-h-[min(520px,calc(100dvh-148px-env(safe-area-inset-top)-env(safe-area-inset-bottom)))] flex-col gap-2 overflow-hidden rounded-2xl border border-[#C9B390] bg-[#FAF5E8]/98 p-2.5 text-[#2D241E] shadow-[0_8px_24px_rgba(45,36,30,0.24)] backdrop-blur-sm"
            >
              {/* Cabeçalho fixo */}
              <div className="shrink-0 flex flex-col gap-2">
                <div className="flex items-center justify-between border-b border-[#E4D5B8] pb-1.5">
                  <div className="flex items-center gap-1.5">
                    <Flame className="h-4 w-4 text-[#C25934] shrink-0" aria-hidden="true" />
                    <span className="text-xs font-bold tracking-tight text-[#2D241E]">
                      Invocações &amp; Clima
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span
                      data-testid="divine-faith-indicator"
                      title={freeFaithMode ? 'Modo Livre ativo (0 Fé)' : `Fé disponível: ${displayFaith}/100`}
                      className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                        freeFaithMode
                          ? 'bg-[#E0E7FF] text-[#3730A3]'
                          : displayFaith < 15
                            ? 'bg-[#FEE2E2] text-[#991B1B]'
                            : 'bg-[#FEF3C7] text-[#92400E]'
                      }`}
                    >
                      <Sparkles className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                      {freeFaithMode ? '0 Fé (Livre)' : `${displayFaith} Fé`}
                    </span>

                    <button
                      type="button"
                      onClick={() => setIsSummonOpen(false)}
                      aria-label="Fechar gaveta de invocação"
                      className="flex h-9 w-9 sm:h-6 sm:w-6 -my-1.5 -mr-1.5 sm:m-0 shrink-0 items-center justify-center rounded text-[#6B5A49] hover:bg-[#EFE4CC] hover:text-[#2D241E] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Toggle Modo Livre (0 Fé) */}
                <div className="flex items-center justify-between px-0.5 text-[10px]">
                  <span className="text-[#6B5A49]">Sandbox de Testes:</span>
                  <button
                    type="button"
                    onClick={onToggleFreeFaithMode}
                    data-testid="divine-free-mode-toggle"
                    aria-pressed={freeFaithMode}
                    className={`flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold transition-colors cursor-pointer border ${
                      freeFaithMode
                        ? 'border-[#3730A3] bg-[#4338CA] text-[#FFFDF8]'
                        : 'border-[#C9B390] bg-[#EFE6D4] text-[#4A3B2F] hover:bg-[#E4D5B8]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        freeFaithMode ? 'bg-[#34D399]' : 'bg-[#9CA3AF]'
                      }`}
                    />
                    <span>Modo Livre (0 Fé)</span>
                  </button>
                </div>

                {/* Abas principais: Criaturas | Clima */}
                <div className="flex rounded-lg bg-[#EFE6D4] p-0.5 text-[11px] font-semibold text-[#6B5A49]">
                  <button
                    type="button"
                    onClick={() => setSummonTab('creatures')}
                    data-testid="divine-tab-creatures"
                    className={`flex-1 rounded-md py-1 text-center transition-colors cursor-pointer ${
                      summonTab === 'creatures'
                        ? 'bg-[#FAF5E8] text-[#2D241E] shadow-sm'
                        : 'hover:text-[#2D241E]'
                    }`}
                  >
                    Criaturas
                  </button>
                  <button
                    type="button"
                    onClick={() => setSummonTab('weather')}
                    data-testid="divine-tab-weather"
                    className={`flex-1 rounded-md py-1 text-center transition-colors cursor-pointer ${
                      summonTab === 'weather'
                        ? 'bg-[#FAF5E8] text-[#2D241E] shadow-sm'
                        : 'hover:text-[#2D241E]'
                    }`}
                  >
                    Clima
                  </button>
                </div>

                {/* 4 Sub-abas compactas dentro de Criaturas: Povos | Fauna | Monstros | Chefes */}
                {summonTab === 'creatures' && (
                  <div className="grid grid-cols-4 gap-0.5 rounded-lg border border-[#E2D4B7] bg-[#F3EBD8] p-0.5 text-[10.5px] font-semibold text-[#6B5A49]">
                    {CREATURE_SUBTABS.map((tab) => {
                      const active = creatureSubTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setCreatureSubTab(tab.id)}
                          data-testid={`divine-subtab-${tab.id}`}
                          className={`rounded-md py-1 text-center transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#FAF5E8] text-[#8E4E14] shadow-xs'
                              : 'hover:text-[#2D241E]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Lista rolável (apenas o miolo rola, mantendo cabeçalho e abas fixos) */}
              <div className="warm-scroll flex-1 min-h-0 overflow-y-auto overscroll-contain pr-0.5">
                {summonTab === 'creatures' && (
                  <div className="grid grid-cols-2 gap-1.5">
                    {filteredCreatures.map((creature) => {
                      const cost = freeFaithMode ? 0 : (CREATURE_SUMMON_COSTS[creature.id] ?? creature.cost);
                      const canAfford = freeFaithMode || divineFaith >= cost;
                      const isLich = creature.id === 'lich';
                      const isBoss = creature.category === 'bosses';
                      const badgeText =
                        creature.category === 'monsters' && creature.dangerTier
                          ? `T${creature.dangerTier}`
                          : creature.category === 'bosses'
                            ? isLich
                              ? 'Especial'
                              : 'Chefe'
                            : creature.category === 'povos'
                              ? 'Povo'
                              : 'Fauna';

                      return (
                        <button
                          key={creature.id}
                          type="button"
                          disabled={!canAfford}
                          onClick={() => {
                            if (!canAfford) return;
                            onArmSummonCreature?.(creature.id);
                            setIsSummonOpen(false);
                          }}
                          data-testid={`summon-creature-${creature.id}`}
                          title={`${creature.label} (${cost} Fé)`}
                          className={`flex flex-col items-start rounded-xl border p-2 text-left transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                            isLich
                              ? 'border-[#A855F7]/70 bg-[#FAF5FF] hover:bg-[#F3E8FF] hover:border-[#9333EA]'
                              : isBoss
                                ? 'border-[#F87171]/70 bg-[#FEF2F2] hover:bg-[#FEE2E2] hover:border-[#EF4444]'
                                : 'border-[#D6C4A5] bg-[#FFFDF9] hover:bg-[#F5EBD7] hover:border-[#BFA985]'
                          }`}
                        >
                          <div className="flex w-full items-center justify-between gap-1">
                            <span className="truncate font-bold text-[11px] text-[#2D241E] leading-tight">
                              <span className="mr-1" aria-hidden="true">
                                {creature.icon}
                              </span>
                              {creature.label}
                            </span>
                            <span
                              className={`shrink-0 rounded px-1 text-[8.5px] font-extrabold uppercase tracking-wider ${
                                isLich
                                  ? 'bg-[#E9D5FF] text-[#6B21A8]'
                                  : isBoss
                                    ? 'bg-[#FEE2E2] text-[#991B1B]'
                                    : creature.category === 'monsters' && (creature.dangerTier ?? 1) >= 3
                                      ? 'bg-[#FEF3C7] text-[#92400E]'
                                      : creature.category === 'povos'
                                        ? 'bg-[#EBF3ED] text-[#2B4E3B]'
                                        : 'bg-[#E5E7EB] text-[#374151]'
                              }`}
                            >
                              {badgeText}
                            </span>
                          </div>

                          <span
                            className={`mt-1 font-bold text-[10px] tabular-nums ${
                              freeFaithMode
                                ? 'text-[#4338CA]'
                                : canAfford
                                  ? 'text-[#C25934]'
                                  : 'text-[#DC2626]'
                            }`}
                          >
                            {freeFaithMode ? 'Grátis (0 Fé)' : `${cost} Fé`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {summonTab === 'weather' && (
                  <div className="flex flex-col gap-1.5">
                    {WEATHER_CATALOG.map((item) => {
                      const cost = freeFaithMode ? 0 : WEATHER_SUMMON_COSTS[item.id];
                      const canAfford = freeFaithMode || divineFaith >= cost;
                      const Icon = item.icon;

                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={!canAfford}
                          onClick={() => {
                            if (!canAfford) return;
                            onSummonWeather?.(item.id);
                            setIsSummonOpen(false);
                          }}
                          data-testid={`summon-weather-${item.id}`}
                          title={`${item.label} (${cost} Fé) — ${item.summary}`}
                          className="flex items-center justify-between rounded-xl border border-[#D6C4A5] bg-[#FFFDF9] p-2 text-left transition-colors hover:bg-[#F5EBD7] hover:border-[#BFA985] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <div className="flex items-center gap-2">
                            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#EFE6D4] text-[#4A3B2F] shrink-0">
                              <Icon className="h-4 w-4" aria-hidden="true" />
                            </div>
                            <div className="flex flex-col">
                              <span className="text-[11px] font-bold text-[#2D241E] leading-tight">
                                {item.label}
                              </span>
                              <span className="text-[9.5px] text-[#6B5A49] leading-tight">
                                {item.summary}
                              </span>
                            </div>
                          </div>

                          <span
                            className={`font-bold text-[10px] tabular-nums shrink-0 ml-1.5 ${
                              freeFaithMode
                                ? 'text-[#4338CA]'
                                : canAfford
                                  ? 'text-[#C25934]'
                                  : 'text-[#DC2626]'
                            }`}
                          >
                            {freeFaithMode ? 'Grátis' : `${cost} Fé`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

      {/* Menu clássico de Poderes de Mapa */}
      {isOpen && (
        <div
          role="group"
          aria-label="Intervenções diretas no mapa"
          className="pointer-events-auto flex flex-wrap justify-end max-w-[calc(100vw-24px)] sm:flex-nowrap items-center gap-1 rounded-xl border border-[#C9B390] bg-[#FAF5E8]/96 p-1 text-[#2D241E] shadow-[0_6px_18px_rgba(45,36,30,0.18)]"
        >
          {MAP_POWERS.map((power) => {
            const isActive = activePower === power.id;
            const Icon =
              power.id === 'earth_bounty'
                ? Sprout
                : power.id === 'fertile_rain'
                  ? CloudRain
                  : CloudLightning;
            return (
              <button
                key={power.id}
                type="button"
                disabled={cooldownActive && !isActive}
                onClick={() => {
                  if (isActive) {
                    onCancelPower();
                  } else {
                    onSelectPower(power.id);
                    setIsOpen(false);
                  }
                }}
                aria-pressed={isActive}
                data-testid={`divine-power-${power.id}`}
                title={power.title}
                className={`flex min-h-[44px] lg:min-h-[36px] items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  isActive
                    ? 'bg-[#C25934] text-[#FFFDF8]'
                    : power.id === 'controlled_storm'
                      ? 'bg-[#EFE6D4] text-[#4A3B2F] hover:bg-[#E4D5B8]'
                      : 'bg-[#EFE6D4] text-[#2D241E] hover:bg-[#E6DAC2]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{power.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Menu rápido mobile expandido acima do botão FAB */}
      {isMobileMenuOpen && (
        <div
          role="menu"
          aria-label="Ações divinas rápidas"
          className="pointer-events-auto compact-hud-only flex-col gap-1.5 rounded-2xl border border-[#C9B390] bg-[#FAF5E8]/96 p-2 shadow-[0_8px_24px_rgba(45,36,30,0.22)] backdrop-blur-md min-w-[160px] max-w-[calc(100vw-24px)]"
        >
            {onToggleDivineEye && (
              <button
                type="button"
                onClick={() => {
                  onToggleDivineEye();
                  setIsMobileMenuOpen(false);
                }}
                aria-pressed={divineEyeActive}
                className={`flex min-h-[44px] items-center justify-between gap-2 rounded-xl px-3 text-xs font-semibold transition-colors cursor-pointer ${
                  divineEyeActive
                    ? 'bg-[#42819E] text-[#FFFDF8]'
                    : 'bg-[#EFE6D4] text-[#4A3B2F] hover:bg-[#E4D5B8]'
                }`}
              >
                <span>Olho Divino</span>
                {divineEyeActive ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (isSummonOpen && activeSummonCreature) {
                  onCancelSummonCreature?.();
                }
                setIsOpen(false);
                setIsSummonOpen(!isSummonOpen);
                setIsMobileMenuOpen(false);
              }}
              className={`flex min-h-[44px] items-center justify-between gap-2 rounded-xl px-3 text-xs font-semibold transition-colors cursor-pointer ${
                isSummonOpen || activeSummonCreature
                  ? 'bg-[#8B5CF6] text-[#FFFDF8]'
                  : 'bg-[#EFE6D4] text-[#4A3B2F] hover:bg-[#E4D5B8]'
              }`}
            >
              <span>Invocar</span>
              {activeSummonCreature ? <Skull className="h-4 w-4 animate-pulse" /> : <Flame className="h-4 w-4 text-[#C25934]" />}
            </button>

            <button
              type="button"
              onClick={() => {
                if (isOpen && activePower) {
                  onCancelPower();
                }
                setIsSummonOpen(false);
                setIsOpen(!isOpen);
                setIsMobileMenuOpen(false);
              }}
              className={`flex min-h-[44px] items-center justify-between gap-2 rounded-xl px-3 text-xs font-semibold transition-colors cursor-pointer ${
                isOpen || activePower
                  ? 'bg-[#C25934] text-[#FFFDF8]'
                  : 'bg-[#EFE6D4] text-[#4A3B2F] hover:bg-[#E4D5B8]'
              }`}
            >
              <span>Poderes</span>
              <Wand2 className="h-4 w-4 text-[#C25934]" />
            </button>

            {onOpenWordOfGod && (
              <button
                type="button"
                onClick={() => {
                  closeMenus();
                  if (activePower) onCancelPower();
                  if (activeSummonCreature) onCancelSummonCreature?.();
                  onOpenWordOfGod();
                }}
                aria-pressed={wordOfGodActive}
                data-testid="mobile-word-of-god-btn"
                className={`flex min-h-[44px] items-center justify-between gap-2 rounded-xl px-3 text-xs font-semibold transition-colors cursor-pointer ${
                  wordOfGodActive
                    ? 'bg-[#3b2f24] text-[#FFFDF8]'
                    : 'bg-[#FBF0D4] text-[#7C3A0B] hover:bg-[#F3E1B2]'
                }`}
              >
                <span>Palavra de Deus</span>
                <ScrollText className="h-4 w-4 shrink-0" />
              </button>
            )}
          </div>
        )}
        </div>
      )}

      {/* ========================================================= */}
      {/* 2. VERSÃO MOBILE: Botão Flutuante Translúcido no canto inferior direito */}
      {/* ========================================================= */}
      <div className="compact-hud-only flex-col items-end gap-1 relative z-30">
        {weatherText && (
          <span
            data-testid="divine-weather-status-mobile"
            className="rounded-md border border-[#C9B390] bg-[#FAF5E8]/94 px-1.5 py-0.5 text-[9.5px] font-semibold text-[#4A3B2F] tabular-nums shadow-[0_3px_10px_rgba(45,36,30,0.16)] whitespace-nowrap"
          >
            {weatherText}
          </span>
        )}
        <button
          type="button"
          onClick={() => {
            if (activePower) onCancelPower();
            if (activeSummonCreature) onCancelSummonCreature?.();
            setIsOpen(false);
            setIsSummonOpen(false);
            setIsMobileMenuOpen((prev) => !prev);
          }}
          aria-expanded={isMobileMenuOpen}
          aria-label="Abrir menu de ações divinas"
          title="Ações Divinas"
          data-testid="mobile-divine-fab"
          className={`flex h-11 w-11 items-center justify-center rounded-2xl border border-[#C9B390] bg-[#FAF5E8]/90 text-[#2D241E] shadow-[0_6px_20px_rgba(45,36,30,0.22)] backdrop-blur-md transition-all cursor-pointer ${
            isMobileMenuOpen || divineEyeActive || activeSummonCreature || activePower
              ? 'border-[#C25934] bg-[#C25934] text-[#FFFDF8] scale-105'
              : 'hover:bg-[#EDE3CE]'
          }`}
        >
          {activeSummonCreature ? (
            <Skull className="h-5 w-5 animate-pulse" />
          ) : activePower ? (
            <Wand2 className="h-5 w-5" />
          ) : divineEyeActive ? (
            <Eye className="h-5 w-5" />
          ) : (
            <Flame className="h-5 w-5 text-[#C25934]" />
          )}
        </button>
      </div>

      {/* ========================================================= */}
      {/* 3. VERSÃO DESKTOP: Barra de Ações Original (desktop-hud-only) */}
      {/* ========================================================= */}
      <div className="desktop-hud-only items-center gap-1.5">
        {weatherText && (
          <span
            data-testid="divine-weather-status"
            className="rounded-lg border border-[#C9B390] bg-[#FAF5E8]/92 px-2 py-1 text-[11px] font-semibold text-[#4A3B2F] tabular-nums shadow-[0_4px_12px_rgba(45,36,30,0.14)] whitespace-nowrap"
          >
            {weatherText}
          </span>
        )}

        {onToggleDivineEye && (
          <button
            type="button"
            onClick={onToggleDivineEye}
            aria-pressed={divineEyeActive}
            aria-label={divineEyeActive ? 'Desativar Olho Divino' : 'Ativar Olho Divino'}
            title={
              divineEyeActive
                ? 'Olho Divino ativo (mapa totalmente revelado) — clique para restaurar a névoa'
                : 'Olho Divino (revelar mapa completo instantaneamente)'
            }
            data-testid="divine-eye-toggle"
            className={`flex h-11 lg:h-9 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl border px-2.5 text-xs font-semibold shadow-[0_6px_18px_rgba(45,36,30,0.18)] transition-colors cursor-pointer ${
              divineEyeActive
                ? 'border-[#3B728C] bg-[#42819E] text-[#FFFDF8]'
                : 'border-[#C9B390] bg-[#FAF5E8]/95 text-[#4A3B2F] hover:bg-[#EDE3CE] hover:text-[#2D241E]'
            }`}
          >
            {divineEyeActive ? (
              <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <EyeOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>Olho Divino</span>
          </button>
        )}

        {/* Botão Invocar (v0.19.6b) */}
        <button
          type="button"
          onClick={() => {
            if (isSummonOpen && activeSummonCreature) {
              onCancelSummonCreature?.();
            }
            if (isOpen) {
              setIsOpen(false);
            }
            setIsSummonOpen(!isSummonOpen);
          }}
          aria-expanded={isSummonOpen}
          aria-label="Abrir gaveta de invocação divina"
          title="Invocar Criaturas, Chefes & Clima (v0.19.6b)"
          data-testid="divine-summon-toggle"
          className={`flex h-11 lg:h-9 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl border px-2.5 text-xs font-semibold shadow-[0_6px_18px_rgba(45,36,30,0.18)] transition-colors cursor-pointer ${
            isSummonOpen || activeSummonCreature
              ? 'border-[#7E22CE] bg-[#8B5CF6] text-[#FFFDF8]'
              : 'border-[#C9B390] bg-[#FAF5E8]/95 text-[#4A3B2F] hover:bg-[#EDE3CE] hover:text-[#2D241E]'
          }`}
        >
          {activeSummonCreature ? (
            <Skull className="h-3.5 w-3.5 shrink-0 animate-pulse text-[#FAF5FF]" aria-hidden="true" />
          ) : (
            <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>Invocar</span>
        </button>

        {/* Botão Poderes */}
        <button
          type="button"
          onClick={() => {
            if (isOpen && activePower) {
              onCancelPower();
            }
            if (isSummonOpen) {
              setIsSummonOpen(false);
            }
            setIsOpen(!isOpen);
          }}
          aria-expanded={isOpen}
          aria-label="Abrir ferramentas de intervenção"
          title="Poderes do Observador"
          data-testid="divine-toolbar-toggle"
          className={`flex h-11 lg:h-9 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl border px-2.5 text-xs font-semibold shadow-[0_6px_18px_rgba(45,36,30,0.18)] transition-colors cursor-pointer ${
            isOpen || activePower
              ? 'border-[#B6522F] bg-[#C25934] text-[#FFFDF8]'
              : 'border-[#C9B390] bg-[#FAF5E8]/95 text-[#4A3B2F] hover:bg-[#EDE3CE] hover:text-[#2D241E]'
          }`}
        >
          <Wand2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Poderes</span>
        </button>

        {/* Botão Palavra de Deus (v0.40.0) */}
        {onOpenWordOfGod && (
          <button
            type="button"
            onClick={() => {
              closeMenus();
              if (activePower) onCancelPower();
              if (activeSummonCreature) onCancelSummonCreature?.();
              onOpenWordOfGod();
            }}
            aria-pressed={wordOfGodActive}
            aria-label="Abrir A Palavra de Deus"
            title="A Palavra de Deus (decreto soberano em texto livre)"
            data-testid="divine-word-of-god-toggle"
            className={`flex h-11 lg:h-9 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl border px-2.5 text-xs font-semibold shadow-[0_6px_18px_rgba(45,36,30,0.18)] transition-colors cursor-pointer ${
              wordOfGodActive
                ? 'border-[#3b2f24] bg-[#3b2f24] text-[#FAF5E8]'
                : 'border-[#D4A64A] bg-[#FBF0D4]/95 text-[#7C3A0B] hover:bg-[#F4E2B6]'
            }`}
          >
            <ScrollText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Palavra</span>
          </button>
        )}
      </div>
    </div>
  );
}
