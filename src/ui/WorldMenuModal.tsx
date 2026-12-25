import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Download,
  Eye,
  FolderOpen,
  Footprints,
  MessageSquare,
  RefreshCw,
  Save,
  Smartphone,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  MacroDirectorState,
  MapSizePreset,
  Season,
  StartingMode,
  StorytellerId,
  WorldRulesConfig,
  WorldRulesPresetId,
} from '../types/world';
import type { PWAInstallState } from '../hooks/usePWAInstall';
import { STORYTELLER_LIST, STORYTELLER_PROFILES } from '../simulation/storytellers';
import { DEFAULT_WORLD_RULES, type WorldRulesCategoryId } from '../simulation/worldRules';
import { WorldRulesPanel } from './WorldRulesPanel';
import {
  formatMacroDirectiveLabel,
  formatMacroErrorReason,
} from '../services/macroDirector';

export type WorldMenuTab = 'visual' | 'narrador' | 'regras' | 'mundo';

export interface WorldMenuModalProps {
  isOpen: boolean;
  valleyName: string;
  seedCode: string;
  year: number;
  season: Season;
  dayOfSeason: number;
  population: number;
  storytellerId: StorytellerId;
  aiChronicleEnabled: boolean;
  macroDirectorEnabled: boolean;
  macroDirector?: MacroDirectorState | null;
  onReevaluateMacro?: () => void;
  isReevaluatingMacro?: boolean;
  lastSavedAt: string | null;
  pwa: PWAInstallState;
  muted?: boolean;
  showActionBubbles?: boolean;
  showOrganicTrails?: boolean;
  divineEyeActive?: boolean;
  worldRules?: WorldRulesConfig;
  onChangeStoryteller: (id: StorytellerId) => void;
  onToggleAiChronicle: () => void;
  onToggleMacroDirector: () => void;
  onUpdateWorldRule?: <K extends keyof WorldRulesConfig>(
    key: K,
    value: WorldRulesConfig[K]
  ) => void;
  onApplyWorldRulesPreset?: (presetId: WorldRulesPresetId) => void;
  onResetWorldRulesSection?: (sectionId: WorldRulesCategoryId) => void;
  onSaveNow: () => { ok: boolean; error?: string };
  onExportJson: () => void;
  onImportJsonFile: (file: File) => Promise<{ ok: boolean; message: string }>;
  onConfirmNewWorld: (
    storytellerId: StorytellerId,
    mapSize: MapSizePreset,
    startingMode?: StartingMode
  ) => void;
  onClose: () => void;
  onToggleMute?: () => void;
  onToggleShowActionBubbles?: () => void;
  onToggleShowOrganicTrails?: () => void;
  onToggleDivineEye?: () => void;
}

function formatSavedTime(iso: string | null): string {
  if (!iso) return 'Ainda não salvo nesta sessão';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'Salvo localmente';
    return `Salvo às ${d.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })}`;
  } catch {
    return 'Salvo localmente';
  }
}

export function WorldMenuModal({
  isOpen,
  valleyName,
  seedCode,
  year,
  season,
  dayOfSeason,
  population,
  storytellerId,
  aiChronicleEnabled,
  macroDirectorEnabled,
  macroDirector = null,
  onReevaluateMacro,
  isReevaluatingMacro = false,
  lastSavedAt,
  pwa,
  muted = false,
  showActionBubbles = true,
  showOrganicTrails = true,
  divineEyeActive = false,
  worldRules = DEFAULT_WORLD_RULES,
  onChangeStoryteller,
  onToggleAiChronicle,
  onToggleMacroDirector,
  onUpdateWorldRule,
  onApplyWorldRulesPreset,
  onResetWorldRulesSection,
  onSaveNow,
  onExportJson,
  onImportJsonFile,
  onConfirmNewWorld,
  onClose,
  onToggleMute,
  onToggleShowActionBubbles,
  onToggleShowOrganicTrails,
  onToggleDivineEye,
}: WorldMenuModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const copySeedTimerRef = useRef<number | null>(null);
  const [activeTab, setActiveTab] = useState<WorldMenuTab>('mundo');
  const [confirmingNew, setConfirmingNew] = useState(false);
  const [newWorldStoryteller, setNewWorldStoryteller] = useState<StorytellerId>(storytellerId);
  const [newWorldMapSize, setNewWorldMapSize] = useState<MapSizePreset>('7x7');
  const [newWorldStartingMode, setNewWorldStartingMode] = useState<StartingMode>('single_village');
  const [copiedSeed, setCopiedSeed] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    return () => {
      if (copySeedTimerRef.current !== null) {
        window.clearTimeout(copySeedTimerRef.current);
        copySeedTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setConfirmingNew(false);
      setStatusMessage(null);
      setImporting(false);
      return;
    }
    setNewWorldStoryteller(storytellerId);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose, storytellerId]);

  if (!isOpen) return null;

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
      }, 2000);
      setStatusMessage({ kind: 'success', text: `Semente "${seedCode}" copiada!` });
    } catch {
      setStatusMessage({ kind: 'error', text: 'Não foi possível copiar para a área de transferência.' });
    }
  };

  const handleSaveClick = () => {
    const res = onSaveNow();
    if (res.ok) {
      setStatusMessage({ kind: 'success', text: 'Progresso salvo neste dispositivo.' });
    } else {
      setStatusMessage({
        kind: 'error',
        text: res.error ?? 'Não foi possível salvar localmente.',
      });
    }
  };

  const handleExportClick = () => {
    onExportJson();
    setStatusMessage({ kind: 'success', text: 'Backup .json exportado.' });
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImporting(true);
    setStatusMessage(null);
    const res = await onImportJsonFile(file);
    setImporting(false);
    if (res.ok) {
      setConfirmingNew(false);
      setStatusMessage({ kind: 'success', text: res.message });
    } else {
      setStatusMessage({ kind: 'error', text: res.message });
    }
  };

  const handleInstallClick = async () => {
    const accepted = await pwa.install();
    if (accepted) {
      setStatusMessage({ kind: 'success', text: 'ProjetoGod instalado no dispositivo!' });
    }
  };

  const showInstallSection = !pwa.isInstalled && (pwa.isInstallable || pwa.isIOS);
  const activeProfile = STORYTELLER_PROFILES[storytellerId] ?? STORYTELLER_PROFILES.classic;

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#1D1611]/55 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="world-menu-title"
      data-testid="world-menu-modal"
      onClick={onClose}
    >
      <div
        className="warm-scroll max-h-[88dvh] w-full max-w-[410px] overflow-y-auto rounded-2xl border border-[#C9B390] bg-[#FAF5E8] p-4 text-[#2D241E] shadow-[0_18px_42px_rgba(29,22,17,0.36)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-2 border-b border-[#E5D8BF] pb-2.5">
          <div className="min-w-0">
            <h2
              id="world-menu-title"
              className="font-display truncate text-base font-bold text-[#2D241E]"
            >
              Configurações &amp; Mundo
            </h2>
            <p className="mt-0.5 truncate text-[11px] font-medium text-[#6B5A49] tabular-nums">
              {valleyName} · <span className="font-mono">{seedCode}</span> · Ano {year} ({season}, Dia {dayOfSeason}) · {population} hab.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar menu do mundo"
            className="flex h-11 w-11 lg:h-8 lg:w-8 shrink-0 items-center justify-center rounded-lg text-[#6B5A49] transition-colors hover:bg-[#EFE4CC] hover:text-[#2D241E] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* 4 Abas Responsivas: Visual | Narrador | Regras | Mundo */}
        <div className="mt-2.5 grid grid-cols-4 gap-0.5 rounded-lg border border-[#D8C9AE] bg-[#EFE6D4] p-0.5 text-[11px] font-semibold">
          <button
            type="button"
            onClick={() => setActiveTab('visual')}
            className={`min-h-[44px] lg:min-h-[40px] rounded-md px-1 py-1.5 transition-colors cursor-pointer text-center ${
              activeTab === 'visual'
                ? 'bg-[#FAF5E8] text-[#8E4E14] shadow-xs'
                : 'text-[#6B5A49] hover:text-[#2D241E]'
            }`}
          >
            Visual
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('narrador')}
            className={`min-h-[44px] lg:min-h-[40px] rounded-md px-1 py-1.5 transition-colors cursor-pointer text-center ${
              activeTab === 'narrador'
                ? 'bg-[#FAF5E8] text-[#8E4E14] shadow-xs'
                : 'text-[#6B5A49] hover:text-[#2D241E]'
            }`}
          >
            Narrador
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('regras')}
            className={`min-h-[44px] lg:min-h-[40px] rounded-md px-1 py-1.5 transition-colors cursor-pointer text-center ${
              activeTab === 'regras'
                ? 'bg-[#FAF5E8] text-[#8E4E14] shadow-xs'
                : 'text-[#6B5A49] hover:text-[#2D241E]'
            }`}
          >
            Regras
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('mundo')}
            className={`min-h-[44px] lg:min-h-[40px] rounded-md px-1 py-1.5 transition-colors cursor-pointer text-center ${
              activeTab === 'mundo'
                ? 'bg-[#FAF5E8] text-[#8E4E14] shadow-xs'
                : 'text-[#6B5A49] hover:text-[#2D241E]'
            }`}
          >
            Mundo
          </button>
        </div>

        <div className="mt-3 flex flex-col gap-2.5">
          {activeTab === 'regras' && (
            <WorldRulesPanel
              rules={worldRules}
              onUpdateRule={(key, value) => onUpdateWorldRule?.(key, value)}
              onApplyPreset={(presetId) => onApplyWorldRulesPreset?.(presetId)}
              onResetSection={(sectionId) => onResetWorldRulesSection?.(sectionId)}
            />
          )}

          {/* ABA 1: VISUAL & ÁUDIO */}
          {activeTab === 'visual' && (
            <div className="space-y-2">
              {/* Áudio */}
              {onToggleMute && (
                <div className="rounded-xl border border-[#E2D4B7] bg-[#F3EBD8]/75 p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#2D241E]">Áudio &amp; Efeitos Sonoros</div>
                    <div className="text-[10.5px] text-[#6B5A49]">
                      Música procedural e sinos atmosféricos
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleMute}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                      muted
                        ? 'border-[#C84B3B] bg-[#FBECE9] text-[#8E2B1E]'
                        : 'border-[#4A745E] bg-[#EBF3ED] text-[#2B4E3B]'
                    }`}
                  >
                    {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                    <span>{muted ? 'Mudo' : 'Ativo'}</span>
                  </button>
                </div>
              )}

              {/* Balões de Ação */}
              {onToggleShowActionBubbles && (
                <div className="rounded-xl border border-[#E2D4B7] bg-[#F3EBD8]/75 p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#2D241E]">Balões de Ação &amp; Fala</div>
                    <div className="text-[10.5px] text-[#6B5A49]">
                      Reações visuais e tarefas sobre os aldeões
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleShowActionBubbles}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                      showActionBubbles
                        ? 'border-[#4A745E] bg-[#EBF3ED] text-[#2B4E3B]'
                        : 'border-[#C9B390] bg-[#FAF5E8] text-[#7A6856]'
                    }`}
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>{showActionBubbles ? 'Visíveis' : 'Ocultos'}</span>
                  </button>
                </div>
              )}

              {/* Caminhos da Vila */}
              {onToggleShowOrganicTrails && (
                <div className="rounded-xl border border-[#E2D4B7] bg-[#F3EBD8]/75 p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#2D241E]">Caminhos da Vila</div>
                    <div className="text-[10.5px] text-[#6B5A49]">
                      Trilhas suaves ligando edifícios e estradas
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleShowOrganicTrails}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                      showOrganicTrails
                        ? 'border-[#4A745E] bg-[#EBF3ED] text-[#2B4E3B]'
                        : 'border-[#C9B390] bg-[#FAF5E8] text-[#7A6856]'
                    }`}
                  >
                    <Footprints className="h-3.5 w-3.5" />
                    <span>{showOrganicTrails ? 'Visíveis' : 'Ocultos'}</span>
                  </button>
                </div>
              )}

              {/* Olho Divino */}
              {onToggleDivineEye && (
                <div className="rounded-xl border border-[#E2D4B7] bg-[#F3EBD8]/75 p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#2D241E]">Olho Divino (Névoa)</div>
                    <div className="text-[10.5px] text-[#6B5A49]">
                      Revela todo o mapa ou reativa a névoa exploratória
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleDivineEye}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                      divineEyeActive
                        ? 'border-[#B4532A] bg-[#FBF0E4] text-[#8C3A16]'
                        : 'border-[#C9B390] bg-[#FAF5E8] text-[#7A6856]'
                    }`}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>{divineEyeActive ? 'Revelado' : 'Névoa'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ABA 2: NARRADOR & IA */}
          {activeTab === 'narrador' && (
            <div className="space-y-2">
              <div className="rounded-xl border border-[#E2D4B7] bg-[#F3EBD8]/75 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#2D241E]">
                    Narrador do Vale
                  </span>
                  <span className="text-[10px] font-medium text-[#7A5433]">
                    {activeProfile.subtitle}
                  </span>
                </div>
                <div className="mt-1.5 grid grid-cols-3 gap-1">
                  {STORYTELLER_LIST.map((profile) => {
                    const selected = profile.id === storytellerId;
                    return (
                      <button
                        key={profile.id}
                        type="button"
                        onClick={() => onChangeStoryteller(profile.id)}
                        data-testid={`storyteller-btn-${profile.id}`}
                        className={`rounded-lg border px-1.5 py-1.5 text-[11px] font-semibold leading-tight transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#8E4E14] bg-[#8E4E14] text-[#FFFDF8]'
                            : 'border-[#C9B390] bg-[#FAF5E8] text-[#4A3B2F] hover:bg-[#EFE4CC]'
                        }`}
                      >
                        {profile.name.replace('Crônica ', '').replace('Vale ', '').replace('Caos ', 'Caos ')}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1.5 text-[11px] leading-snug text-[#6B5A49]">
                  <strong className="text-[#3C2E24]">{activeProfile.name}:</strong>{' '}
                  {activeProfile.description}
                </p>

                {/* Toggles compactos de IA */}
                <div className="mt-2 grid grid-cols-2 gap-1.5 border-t border-[#E2D4B7] pt-2">
                  <button
                    type="button"
                    onClick={onToggleMacroDirector}
                    data-testid="toggle-macro-director-btn"
                    className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                      macroDirectorEnabled
                        ? 'border-[#4A745E] bg-[#EBF3ED] text-[#2B4E3B]'
                        : 'border-[#C9B390] bg-[#FAF5E8] text-[#6B5A49]'
                    }`}
                  >
                    <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>Diretor: {macroDirectorEnabled ? 'Ativo' : 'Off'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onToggleAiChronicle}
                    data-testid="toggle-ai-chronicle-btn"
                    className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                      aiChronicleEnabled
                        ? 'border-[#8E4E14] bg-[#F7E7C0] text-[#6F3B24]'
                        : 'border-[#C9B390] bg-[#FAF5E8] text-[#6B5A49]'
                    }`}
                  >
                    <BookOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>Cronista: {aiChronicleEnabled ? 'IA' : 'Offline'}</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onUpdateWorldRule?.('aiChatterEnabled', !worldRules.aiChatterEnabled)}
                  data-testid="toggle-ai-chatter-btn"
                  className={`mt-1.5 flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    worldRules.aiChatterEnabled
                      ? 'border-[#4A745E] bg-[#EBF3ED] text-[#2B4E3B]'
                      : 'border-[#C9B390] bg-[#FAF5E8] text-[#6B5A49]'
                  }`}
                >
                  <MessageSquare className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>
                    Falas Vivas: {worldRules.aiChatterEnabled ? 'IA + Offline' : 'Apenas Offline'}
                  </span>
                </button>
              </div>

              {/* Card Transparente do Cérebro IA */}
              <div
                className="rounded-xl border border-[#D5C29D] bg-[#F4ECDC]/90 p-2.5 text-xs space-y-1.5 shadow-xs"
                data-testid="ai-brain-card"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                  <span className="flex items-center gap-1 text-[#4A3B2F]">
                    <Sparkles className="h-3.5 w-3.5 text-[#B66418]" />
                    <span>Cérebro &amp; Modelo IA</span>
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[9.5px] font-bold ${
                      macroDirector?.lastStatus === 'online'
                        ? 'bg-[#E3EEDD] text-[#34622B]'
                        : macroDirector?.lastStatus === 'cooldown'
                          ? 'bg-[#FDF3DE] text-[#9A6214]'
                          : macroDirector?.lastStatus === 'disabled'
                            ? 'bg-[#FBECE9] text-[#8E2B1E]'
                            : 'bg-[#EDE4D0] text-[#7A6856]'
                    }`}
                  >
                    {(() => {
                      const aiChatterActive = (worldRules?.aiChatterEnabled ?? DEFAULT_WORLD_RULES.aiChatterEnabled) !== false;
                      if (!macroDirectorEnabled && !aiChronicleEnabled && !aiChatterActive) {
                        return 'Motor Local Offline';
                      }
                      if (!macroDirectorEnabled) {
                        return 'IA Parcial (Diretor Desligado)';
                      }
                      if (macroDirector?.lastStatus === 'online') {
                        return `Online · ${macroDirector.lastModel ?? macroDirector.lastProvider ?? 'Proxy IA'}`;
                      }
                      if (macroDirector?.lastStatus === 'disabled') {
                        return macroDirector.lastErrorReason === 'missing_key'
                          ? 'IA Indisponível (Sem Chave)'
                          : 'IA Desativada';
                      }
                      if (macroDirector?.lastStatus === 'cooldown') {
                        return 'Cooldown · Fallback Local';
                      }
                      if (macroDirector?.lastStatus === 'fallback') {
                        return 'Fallback Determinístico';
                      }
                      return 'Aguardando 1ª Avaliação';
                    })()}
                  </span>
                </div>

                <div className="rounded-md border border-[#E2D4BA] bg-[#FAF4E6] p-2 text-[10.5px] space-y-1 text-[#5C4B3C]">
                  <div>
                    <span className="font-semibold text-[#2D241E]">Diretriz Ativa: </span>
                    <span>
                      {macroDirector?.activeDirective
                        ? formatMacroDirectiveLabel(macroDirector.activeDirective)
                        : storytellerId === 'chaos'
                          ? 'Tensão crescente, incursões sazonais e surpresas imprevisíveis.'
                          : storytellerId === 'serene'
                            ? 'Ritmo sereno, eventos benignos e respiro maior entre crises.'
                            : 'Desenvolvimento civil clássico e crônicas heróicas.'}
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold text-[#2D241E]">Última Aplicação: </span>
                    <span className="tabular-nums">
                      {(() => {
                        const appliedDay = macroDirector?.lastAppliedAtDay;
                        if (typeof appliedDay === 'number' && appliedDay > 0) {
                          const SEASONS_ORDER: Season[] = ['Primavera', 'Verão', 'Outono', 'Inverno'];
                          const DAYS_IN_SEASON = 8;
                          const DAYS_IN_YEAR = DAYS_IN_SEASON * SEASONS_ORDER.length;
                          const zeroIdx = Math.max(0, Math.floor(appliedDay) - 1);
                          const histYear = Math.floor(zeroIdx / DAYS_IN_YEAR) + 1;
                          const histSeason =
                            SEASONS_ORDER[Math.floor((zeroIdx % DAYS_IN_YEAR) / DAYS_IN_SEASON)] ??
                            'Primavera';
                          return `Dia ${appliedDay} (Ano ${histYear}, ${histSeason})`;
                        }
                        return `Ano ${year}, ${season} (Dia ${dayOfSeason})`;
                      })()}
                    </span>
                  </div>
                  {macroDirector?.lastErrorReason && macroDirector.lastStatus !== 'online' && (
                    <div className="rounded bg-[#FBECE9] border border-[#E8B5B5] px-1.5 py-1 text-[10px] text-[#8E2B1E]">
                      <strong>Motivo do fallback:</strong>{' '}
                      {formatMacroErrorReason(macroDirector.lastErrorReason)}
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 border-t border-[#E8DDCA] pt-1.5 text-[10px] text-[#7A6856]">
                    <span className="italic leading-tight">
                      Sem chave pública no cliente. Se o proxy falhar ou pausar, o motor local assume sem interrupção.
                    </span>
                    {onReevaluateMacro && (
                      <button
                        type="button"
                        onClick={onReevaluateMacro}
                        disabled={isReevaluatingMacro || !macroDirectorEnabled}
                        data-testid="reevaluate-ai-btn"
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#C9B390] bg-[#F4E9D2] px-2 py-1 text-[10px] font-semibold text-[#5B4532] transition-colors hover:bg-[#EADAB9] disabled:cursor-not-allowed disabled:opacity-55 cursor-pointer"
                      >
                        <RefreshCw
                          className={`h-3 w-3 shrink-0 ${isReevaluatingMacro ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>{isReevaluatingMacro ? 'Avaliando...' : 'Reavaliar'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ABA 3: MUNDO & ARQUIVO */}
          {activeTab === 'mundo' && (
            <div className="space-y-2.5">
              {/* Seed com Botão Copiar */}
              <div className="rounded-xl border border-[#E2D4B7] bg-[#F3EBD8]/75 p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7A6856]">
                    Semente Procedural (Seed)
                  </div>
                  <div className="font-mono text-xs font-bold text-[#2D241E] truncate">
                    {seedCode}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCopySeed}
                  data-testid="copy-seed-btn"
                  className="flex items-center gap-1 rounded-lg border border-[#D4C3A3] bg-[#EFE6D4] px-2.5 py-1 text-xs font-semibold text-[#3C2F26] hover:bg-[#E5D9C0] cursor-pointer transition-colors"
                >
                  <Copy className="h-3 w-3" />
                  <span>{copiedSeed ? 'Copiado!' : 'Copiar Seed'}</span>
                </button>
              </div>

              {/* Auto-Save local */}
              <div className="rounded-xl border border-[#E2D4B7] bg-[#F3EBD8]/75 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#2D241E]">Auto-Save Local</div>
                    <div
                      className="text-[11px] text-[#6B5A49] tabular-nums"
                      data-testid="autosave-status"
                    >
                      {formatSavedTime(lastSavedAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveClick}
                    data-testid="save-now-btn"
                    className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#B5502D] bg-[#C25934] px-2.5 text-xs font-semibold text-[#FFFDF8] transition-colors hover:bg-[#AA4B2A] cursor-pointer"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Salvar</span>
                  </button>
                </div>
              </div>

              {/* Exportar / Importar .json */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleExportClick}
                  data-testid="export-json-btn"
                  className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#C9B390] bg-[#EFE6D4] px-3 text-xs font-semibold text-[#2D241E] transition-colors hover:bg-[#E5D9C0] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-[#5C4B3C]" aria-hidden="true" />
                  <span>Exportar .json</span>
                </button>

                <button
                  type="button"
                  disabled={importing}
                  onClick={() => fileInputRef.current?.click()}
                  data-testid="import-json-btn"
                  className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#C9B390] bg-[#EFE6D4] px-3 text-xs font-semibold text-[#2D241E] transition-colors hover:bg-[#E5D9C0] cursor-pointer disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5 text-[#5C4B3C]" aria-hidden="true" />
                  <span>{importing ? 'Lendo...' : 'Importar .json'}</span>
                </button>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleFileChange}
                  className="hidden"
                  data-testid="import-json-input"
                />
              </div>

              {/* Instalação como App (PWA) */}
              {showInstallSection && (
                <div className="rounded-xl border border-[#D4C3A3] bg-[#F7F0DF] p-2.5">
                  {pwa.isInstallable ? (
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#2D241E]">Instalar como App</div>
                        <div className="text-[11px] text-[#6B5A49]">
                          Abre em tela cheia no celular ou PC.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleInstallClick}
                        data-testid="pwa-install-btn"
                        className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#4A745E] bg-[#4A745E] px-2.5 text-xs font-semibold text-[#FFFDF8] transition-colors hover:bg-[#3C614E] cursor-pointer"
                      >
                        <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Instalar</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2 text-[11px] text-[#5C4B3C]">
                      <Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4A745E]" aria-hidden="true" />
                      <span>
                        <strong className="font-semibold text-[#2D241E]">Instalar no iPhone/iPad:</strong>{' '}
                        toque em <strong>Compartilhar</strong> e depois em{' '}
                        <strong>Adicionar à Tela de Início</strong>.
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Novo Mundo com escolha de Narrador e confirmação em 2 toques */}
              <div className="border-t border-[#E5D8BF] pt-2.5">
                {!confirmingNew ? (
                  <button
                    type="button"
                    onClick={() => {
                      setNewWorldStoryteller(storytellerId);
                      setConfirmingNew(true);
                      setStatusMessage(null);
                    }}
                    data-testid="new-world-request-btn"
                    className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-[#D7C6A8] bg-[#F4ECDC] text-xs font-semibold text-[#5C4B3C] transition-colors hover:border-[#C25934]/60 hover:bg-[#EFE1CA] hover:text-[#2D241E] cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Gerar Novo Vale</span>
                  </button>
                ) : (
                  <div className="rounded-xl border border-[#C84B3B]/40 bg-[#FBECE9] p-2.5">
                    <p className="text-[11px] font-medium text-[#752B21]">
                      Escolha o Narrador e o tamanho do mundo. Isso substituirá o auto-save atual (exporte um <code className="font-mono">.json</code> antes se quiser guardar).
                    </p>
                    <div className="mt-2">
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#752B21]/80">
                        Tamanho do Mundo
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setNewWorldMapSize('3x3')}
                          data-testid="new-world-size-3x3"
                          className={`rounded-lg border px-2 py-1.5 text-left transition-colors cursor-pointer ${
                            newWorldMapSize === '3x3'
                              ? 'border-[#C25934] bg-[#C25934] text-[#FFFDF8]'
                              : 'border-[#D7C6A8] bg-[#FAF5E8] text-[#5C4B3C] hover:bg-[#EFE4CC]'
                          }`}
                        >
                          <div className="text-[11px] font-semibold leading-tight">
                            Vale Clássico
                          </div>
                          <div
                            className={`text-[10px] leading-tight ${
                              newWorldMapSize === '3x3' ? 'text-[#FFFDF8]/85' : 'text-[#7C6854]'
                            }`}
                          >
                            3×3 · 9 chunks
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewWorldMapSize('7x7')}
                          data-testid="new-world-size-7x7"
                          className={`rounded-lg border px-2 py-1.5 text-left transition-colors cursor-pointer ${
                            newWorldMapSize === '7x7'
                              ? 'border-[#C25934] bg-[#C25934] text-[#FFFDF8]'
                              : 'border-[#D7C6A8] bg-[#FAF5E8] text-[#5C4B3C] hover:bg-[#EFE4CC]'
                          }`}
                        >
                          <div className="text-[11px] font-semibold leading-tight">
                            Continente
                          </div>
                          <div
                            className={`text-[10px] leading-tight ${
                              newWorldMapSize === '7x7' ? 'text-[#FFFDF8]/85' : 'text-[#7C6854]'
                            }`}
                          >
                            7×7 · 49 chunks
                          </div>
                        </button>
                      </div>
                    </div>
                    <div className="mt-2">
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#752B21]/80">
                        Início de Civilizações
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setNewWorldStartingMode('single_village')}
                          data-testid="new-world-mode-single"
                          className={`rounded-lg border px-2 py-1.5 text-left transition-colors cursor-pointer ${
                            newWorldStartingMode === 'single_village'
                              ? 'border-[#C25934] bg-[#C25934] text-[#FFFDF8]'
                              : 'border-[#D7C6A8] bg-[#FAF5E8] text-[#5C4B3C] hover:bg-[#EFE4CC]'
                          }`}
                        >
                          <div className="text-[11px] font-semibold leading-tight">
                            Vale Único
                          </div>
                          <div
                            className={`text-[9.5px] leading-tight ${
                              newWorldStartingMode === 'single_village'
                                ? 'text-[#FFFDF8]/85'
                                : 'text-[#7C6854]'
                            }`}
                          >
                            1 aldeia inicial
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewWorldStartingMode('four_kingdoms')}
                          data-testid="new-world-mode-four-kingdoms"
                          className={`rounded-lg border px-2 py-1.5 text-left transition-colors cursor-pointer ${
                            newWorldStartingMode === 'four_kingdoms'
                              ? 'border-[#C25934] bg-[#C25934] text-[#FFFDF8]'
                              : 'border-[#D7C6A8] bg-[#FAF5E8] text-[#5C4B3C] hover:bg-[#EFE4CC]'
                          }`}
                        >
                          <div className="text-[11px] font-semibold leading-tight">
                            4 Reinos
                          </div>
                          <div
                            className={`text-[9.5px] leading-tight ${
                              newWorldStartingMode === 'four_kingdoms'
                                ? 'text-[#FFFDF8]/85'
                                : 'text-[#7C6854]'
                            }`}
                          >
                            4 povos rivais
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewWorldStartingMode('genesis')}
                          data-testid="new-world-mode-genesis"
                          className={`rounded-lg border px-2 py-1.5 text-left transition-colors cursor-pointer ${
                            newWorldStartingMode === 'genesis'
                              ? 'border-[#7E22CE] bg-[#7E22CE] text-[#FFFDF8]'
                              : 'border-[#D7C6A8] bg-[#FAF5E8] text-[#5C4B3C] hover:bg-[#EFE4CC]'
                          }`}
                        >
                          <div className="text-[11px] font-semibold leading-tight">
                            Modo Gênesis
                          </div>
                          <div
                            className={`text-[9.5px] leading-tight ${
                              newWorldStartingMode === 'genesis'
                                ? 'text-[#FFFDF8]/85'
                                : 'text-[#7C6854]'
                            }`}
                          >
                            Vazio · Fé livre
                          </div>
                        </button>
                      </div>
                    </div>
                    <div className="mt-2">
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#752B21]/80">
                        Narrador
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        {STORYTELLER_LIST.map((profile) => {
                          const selected = profile.id === newWorldStoryteller;
                          return (
                            <button
                              key={`new_${profile.id}`}
                              type="button"
                              onClick={() => setNewWorldStoryteller(profile.id)}
                              data-testid={`new-world-storyteller-${profile.id}`}
                              className={`rounded-lg border px-1.5 py-1 text-[10px] font-semibold transition-colors cursor-pointer ${
                                selected
                                  ? 'border-[#C25934] bg-[#C25934] text-[#FFFDF8]'
                                  : 'border-[#D7C6A8] bg-[#FAF5E8] text-[#5C4B3C] hover:bg-[#EFE4CC]'
                              }`}
                            >
                              {profile.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmingNew(false);
                          onConfirmNewWorld(
                            newWorldStoryteller,
                            newWorldMapSize,
                            newWorldStartingMode
                          );
                          onClose();
                        }}
                        data-testid="new-world-confirm-btn"
                        className="flex h-8 flex-1 items-center justify-center rounded-lg bg-[#C25934] px-2.5 text-xs font-semibold text-[#FFFDF8] transition-colors hover:bg-[#AA4B2A] cursor-pointer"
                      >
                        Confirmar Novo Vale
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingNew(false)}
                        data-testid="new-world-cancel-btn"
                        className="flex h-8 items-center justify-center rounded-lg border border-[#C9B390] bg-[#FAF5E8] px-3 text-xs font-semibold text-[#5C4B3C] transition-colors hover:bg-[#EFE4CC] cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Feedback inline */}
          {statusMessage && (
            <div
              role="status"
              data-testid="world-menu-feedback"
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                statusMessage.kind === 'error'
                  ? 'border-[#C84B3B]/45 bg-[#FCEAE6] text-[#8E2B1E]'
                  : 'border-[#4A745E]/40 bg-[#EBF3ED] text-[#2B4E3B]'
              }`}
            >
              {statusMessage.kind === 'success' && (
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{statusMessage.text}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
