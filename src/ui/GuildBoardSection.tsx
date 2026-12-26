import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  ActiveDungeonRun,
  Agent,
  CraftedItem,
  GuildParty,
  GuildPartyRank,
  GuildQuest,
  GuildRank,
  Structure,
  WorldState,
} from '../types/world';
import {
  computeGuildRankForAgent,
  getGuildPartyRank,
  MAX_PLAYER_GUILD_CONTRACTS,
  postPlayerGuildContract,
} from '../simulation/guild';
import { getRaceLabel } from '../simulation/races';
import { isPointInWater } from '../simulation/mapGenerator';

export interface GuildBoardSectionProps {
  structure: Structure;
  world: WorldState;
  onSelectAgent?: (id: string) => void;
  onCenterPos?: (x: number, y: number) => void;
  onInspectItem?: (item: CraftedItem) => void;
  onWatchDungeonRun?: (runId: string) => void;
}

type ContractKind = 'hunt' | 'clear_camp' | 'clear_dungeon' | 'mining' | 'escort';
type FundingType = 'coins' | 'faith' | 'free';

type GuildTab = 'contracts' | 'groups' | 'members';

export const QUEST_STATUS_LABELS_PT: Record<string, string> = {
  open: 'Aberta',
  active: 'Em curso',
  completed: 'Concluída',
  expired: 'Expirada',
  failed: 'Falhou',
};

const PARTY_STATUS_LABELS_PT: Record<GuildParty['status'], { label: string; className: string }> = {
  idle: { label: 'Ocioso', className: 'border-[#D5C7AD] bg-[#EFE6D4] text-[#5C4B3C]' },
  gathering: { label: 'Reunindo', className: 'border-[#C89B3C] bg-[#FCF2D4] text-[#7A5311]' },
  marching: { label: 'Em marcha', className: 'border-[#5D89B3] bg-[#E5F0FA] text-[#214B73]' },
  fighting: { label: 'Em combate', className: 'border-[#C96B59] bg-[#FDE8E4] text-[#8E2A1A]' },
  retreating: { label: 'Recuando', className: 'border-[#B8894B] bg-[#F8ECDC] text-[#704A1A]' },
  in_dungeon: { label: 'Na Dungeon', className: 'border-[#9E6A20] bg-[#FBF2DC] text-[#7A4B11]' },
};

const RANK_ORDER: Record<GuildPartyRank, number> = {
  Lendário: 4,
  Ouro: 3,
  Prata: 2,
  Bronze: 1,
};

function getRankBadgeClass(rank: GuildPartyRank | GuildRank): string {
  switch (rank) {
    case 'Lendário':
      return 'border-[#9E6A20] bg-[#FDF1D0] text-[#7A4B0E]';
    case 'Ouro':
      return 'border-[#B88B2E] bg-[#FBF4DF] text-[#7C5B12]';
    case 'Prata':
      return 'border-[#8C9AA8] bg-[#EEF2F6] text-[#3E4C59]';
    case 'Bronze':
    default:
      return 'border-[#A67B5B] bg-[#F4E8DC] text-[#6B462B]';
  }
}

export function translateQuestStatus(status: string): string {
  return QUEST_STATUS_LABELS_PT[status] ?? status;
}

const CONTRACT_OPTIONS: Array<{
  kind: ContractKind;
  label: string;
  icon: string;
  desc: string;
}> = [
  { kind: 'hunt', label: 'Caçada Prioritária', icon: '🐺', desc: 'Rastrear e abater predadores nos arredores.' },
  { kind: 'clear_camp', label: 'Conter Acampamento Goblin', icon: '⛺', desc: 'Incursão punitiva contra ninhos de saqueadores.' },
  { kind: 'clear_dungeon', label: 'Purgar Masmorra', icon: '🏰', desc: 'Explorar ruínas antigas e eliminar ameaças.' },
  { kind: 'mining', label: 'Extração Periférica', icon: '⛏️', desc: 'Garantir segurança aos civis em depósitos distantes.' },
  { kind: 'escort', label: 'Escolta Estratégica', icon: '🛡️', desc: 'Proteger rotas e caravanas comerciais.' },
];

export function GuildBoardSection({
  structure,
  world,
  onSelectAgent,
  onCenterPos,
  onInspectItem,
  onWatchDungeonRun,
}: GuildBoardSectionProps) {
  const [activeTab, setActiveTab] = useState<GuildTab>('groups');
  const [expandedPartyId, setExpandedPartyId] = useState<string | null>(null);
  const [selectedQuestId, setSelectedQuestId] = useState<string | null>(null);
  const [postingStep, setPostingStep] = useState<1 | 2 | null>(null);
  const [selectedKind, setSelectedKind] = useState<ContractKind>('hunt');
  const [selectedTier, setSelectedTier] = useState<1 | 2 | 3>(2);
  const [fundingChoice, setFundingChoice] = useState<FundingType>(world.freeFaithMode ? 'free' : 'faith');
  const [feedbackMsg, setFeedbackMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setFundingChoice((prev) => {
      if (world.freeFaithMode) return 'free';
      return prev === 'free' ? 'faith' : prev;
    });
  }, [world.freeFaithMode]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (postingStep === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setPostingStep(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [postingStep]);

  const guildVillageId = structure.villageId || world.villages[0]?.id;
  const residents = world.agents.filter(
    (a) => a.alive && a.guildMember && (a.villageId || world.villages[0]?.id) === guildVillageId
  );
  const allGuildQuests: GuildQuest[] = world.guildQuests ?? [];
  const guildQuests: GuildQuest[] = allGuildQuests.filter(
    (q) => (q.villageId || world.villages[0]?.id) === guildVillageId
  );
  const guildParties: GuildParty[] = (world.guildParties ?? []).filter(
    (p) => (p.villageId || world.villages[0]?.id) === guildVillageId
  );
  const activePlayerContracts = allGuildQuests.filter(
    (q) => q.source === 'player' && (q.status === 'open' || q.status === 'active')
  ).length;

  const sortedMembers = useMemo(() => {
    return [...residents].sort((a, b) => {
      const rankA = RANK_ORDER[a.guildRank ?? computeGuildRankForAgent(a)];
      const rankB = RANK_ORDER[b.guildRank ?? computeGuildRankForAgent(b)];
      if (rankB !== rankA) return rankB - rankA;
      const doneDiff = (b.guildQuestsCompleted ?? 0) - (a.guildQuestsCompleted ?? 0);
      if (doneDiff !== 0) return doneDiff;
      return b.level - a.level;
    });
  }, [residents]);

  const sortedGuildParties = useMemo(() => {
    return [...guildParties].sort((a, b) => {
      const rankDiff = RANK_ORDER[getGuildPartyRank(b)] - RANK_ORDER[getGuildPartyRank(a)];
      if (rankDiff !== 0) return rankDiff;
      return (b.fame ?? 0) - (a.fame ?? 0);
    });
  }, [guildParties]);

  const questById = useMemo(() => {
    const map = new Map<string, GuildQuest>();
    for (let i = 0; i < allGuildQuests.length; i++) {
      map.set(allGuildQuests[i].id, allGuildQuests[i]);
    }
    return map;
  }, [allGuildQuests]);

  const agentById = useMemo(() => {
    const map = new Map<string, Agent>();
    for (let i = 0; i < world.agents.length; i++) {
      map.set(world.agents[i].id, world.agents[i]);
    }
    return map;
  }, [world.agents]);

  const { activeRunById, activeRunByPartyId } = useMemo(() => {
    const byId = new Map<string, ActiveDungeonRun>();
    const byParty = new Map<string, ActiveDungeonRun>();
    const runs = world.dungeonRuns ?? [];
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i];
      byId.set(r.id, r);
      if (r.guildPartyId) {
        byParty.set(r.guildPartyId, r);
      }
    }
    return { activeRunById: byId, activeRunByPartyId: byParty };
  }, [world.dungeonRuns]);

  const handleOpenPosting = () => {
    setPostingStep(1);
    setFeedbackMsg(null);
    setSubmitting(false);
    setFundingChoice(world.freeFaithMode ? 'free' : 'faith');
  };

  const handleGoToFunding = () => {
    setPostingStep(2);
  };

  const resolveDryFallbackPoint = (baseX: number, baseY: number): { x: number; y: number } => {
    const map = world.map;
    if (!map || !isPointInWater(baseX, baseY, map)) {
      return { x: baseX, y: baseY };
    }
    const radii = [60, 120, 180, 260];
    for (const r of radii) {
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        const cx = Math.max(40, Math.min(map.width - 40, baseX + Math.cos(angle) * r));
        const cy = Math.max(40, Math.min(map.height - 40, baseY + Math.sin(angle) * r));
        if (!isPointInWater(cx, cy, map)) {
          return { x: cx, y: cy };
        }
      }
    }
    return { x: structure.x, y: structure.y };
  };

  const handleConfirmContract = () => {
    if (submitting) return;
    setSubmitting(true);

    // Acha um alvo razoável e seco de acordo com o tipo escolhido
    const fallback = resolveDryFallbackPoint(structure.x + 240, structure.y + 120);
    let tx = fallback.x;
    let ty = fallback.y;
    let targetCampId: string | undefined;
    let targetDungeonId: string | undefined;

    if (selectedKind === 'clear_camp' && world.goblinCamps && world.goblinCamps.length > 0) {
      const camp =
        world.goblinCamps
          .filter((c) => c.state === 'active')
          .sort(
            (a, b) =>
              Math.hypot(a.centerX - structure.x, a.centerY - structure.y) -
              Math.hypot(b.centerX - structure.x, b.centerY - structure.y)
          )[0] ?? null;
      if (camp) {
        tx = camp.centerX;
        ty = camp.centerY;
        targetCampId = camp.id;
      }
    } else if (selectedKind === 'clear_dungeon' && world.dungeons && world.dungeons.length > 0) {
      const activeDungeons = world.dungeons.filter((d) => d.state === 'active');
      const pool = activeDungeons.length > 0 ? activeDungeons : world.dungeons;
      const dun =
        [...pool].sort(
          (a, b) =>
            Math.hypot(a.x - structure.x, a.y - structure.y) -
            Math.hypot(b.x - structure.x, b.y - structure.y)
        )[0] ?? pool[0];
      tx = dun.x;
      ty = dun.y;
      targetDungeonId = dun.id;
    } else if (selectedKind === 'hunt' && world.monsters && world.monsters.length > 0) {
      const mon =
        world.monsters
          .filter((m) => m.state !== 'dead' && m.hp > 0)
          .sort(
            (a, b) =>
              Math.hypot(a.x - structure.x, a.y - structure.y) -
              Math.hypot(b.x - structure.x, b.y - structure.y)
          )[0] ?? null;
      if (mon) {
        tx = mon.x;
        ty = mon.y;
      }
    }

    const res = postPlayerGuildContract(world, {
      kind: selectedKind,
      dangerTier: selectedTier,
      targetX: tx,
      targetY: ty,
      targetCampId,
      targetDungeonId,
      fundedBy: world.freeFaithMode ? 'free' : fundingChoice,
      villageId: structure.villageId,
    });

    if (res.ok) {
      setFeedbackMsg({ text: 'Contrato publicado com sucesso no mural!', ok: true });
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setPostingStep(null);
        setFeedbackMsg(null);
        setSubmitting(false);
      }, 1200);
    } else {
      setFeedbackMsg({ text: res.reason ?? 'Não foi possível publicar o contrato.', ok: false });
      setSubmitting(false);
    }
  };

  return (
    <div
      className="border-y border-[#E4D7BE] py-2.5 text-xs text-[#5C4B3C] space-y-2.5"
      data-testid="inspector-guild"
    >
      {/* Mini-abas clicáveis (Membros | Contratos | Grupos) */}
      <div
        className="grid grid-cols-3 gap-1.5 tabular-nums"
        role="tablist"
        aria-label="Seções da Guilda"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'members'}
          data-testid="guild-tab-members"
          onClick={() => setActiveTab('members')}
          className={`min-h-[44px] rounded-md border px-2 py-1 text-left transition-colors cursor-pointer ${
            activeTab === 'members'
              ? 'border-[#8C6D3B] bg-[#EFE3CA] shadow-inner'
              : 'border-[#E4D7BE] bg-[#F7EFE0] hover:bg-[#EFE5D2]'
          }`}
        >
          <div className="text-[10px] font-medium uppercase text-[#786655]">Membros</div>
          <div className="text-xs font-bold text-[#2D241E]">{residents.length}</div>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'contracts'}
          data-testid="guild-tab-contracts"
          onClick={() => setActiveTab('contracts')}
          className={`min-h-[44px] rounded-md border px-2 py-1 text-left transition-colors cursor-pointer ${
            activeTab === 'contracts'
              ? 'border-[#8C6D3B] bg-[#EFE3CA] shadow-inner'
              : 'border-[#E4D7BE] bg-[#F7EFE0] hover:bg-[#EFE5D2]'
          }`}
        >
          <div className="text-[10px] font-medium uppercase text-[#786655]">Contratos</div>
          <div className="text-xs font-bold text-[#2D241E]">{guildQuests.length}</div>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'groups'}
          data-testid="guild-tab-groups"
          onClick={() => setActiveTab('groups')}
          className={`min-h-[44px] rounded-md border px-2 py-1 text-left transition-colors cursor-pointer ${
            activeTab === 'groups'
              ? 'border-[#8C6D3B] bg-[#EFE3CA] shadow-inner'
              : 'border-[#E4D7BE] bg-[#F7EFE0] hover:bg-[#EFE5D2]'
          }`}
        >
          <div className="text-[10px] font-medium uppercase text-[#786655]">Grupos</div>
          <div className="text-xs font-bold text-[#2D241E]">{guildParties.length}</div>
        </button>
      </div>

      {/* Botão para Postar Contrato (Fluxo de 2 Toques) */}
      <div>
        <button
          type="button"
          onClick={handleOpenPosting}
          disabled={activePlayerContracts >= MAX_PLAYER_GUILD_CONTRACTS}
          className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-[#3A6B4C] bg-[#437A57] hover:bg-[#386749] disabled:bg-[#A3B8AA] disabled:border-[#8FA395] px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors"
        >
          <span>📜</span>
          <span>Postar Contrato do Jogador ({activePlayerContracts}/{MAX_PLAYER_GUILD_CONTRACTS})</span>
        </button>
      </div>

      {/* Modal/Drawer de 2 Toques para Postar Contrato */}
      {postingStep !== null && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-2 sm:p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Publicar contrato da guilda"
          onClick={() => setPostingStep(null)}
        >
          <div
            className="w-full max-w-sm max-h-[90dvh] overflow-y-auto rounded-xl border border-[#D9CBB0] bg-[#FAF5EC] p-4 text-[#3C2F26] shadow-2xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E8DEC8] pb-2">
              <h4 className="font-bold text-sm text-[#2D2218]">
                {postingStep === 1 ? 'Passo 1/2: Tipo de Missão' : 'Passo 2/2: Confirmar & Financiar'}
              </h4>
              <button
                type="button"
                onClick={() => setPostingStep(null)}
                aria-label="Fechar publicação de contrato"
                className="flex h-11 w-11 -m-2 sm:m-0 sm:h-8 sm:w-8 items-center justify-center rounded-md text-[#8C7A6B] hover:text-[#2D2218] cursor-pointer"
              >
                ✕
              </button>
            </div>

            {feedbackMsg && (
              <div
                className={`p-2 rounded text-xs font-medium ${
                  feedbackMsg.ok
                    ? 'bg-[#E3F2E6] text-[#2C6B37] border border-[#B3DCBB]'
                    : 'bg-[#FBE8E8] text-[#9E2828] border border-[#E8B5B5]'
                }`}
              >
                {feedbackMsg.text}
              </div>
            )}

            {postingStep === 1 && (
              <div className="space-y-2.5">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#786655]">Escolha o Objetivo:</div>
                  {CONTRACT_OPTIONS.map((opt) => (
                    <button
                      key={opt.kind}
                      type="button"
                      onClick={() => setSelectedKind(opt.kind)}
                      className={`w-full flex items-start gap-2 p-2 rounded-lg border text-left text-xs transition-colors ${
                        selectedKind === opt.kind
                          ? 'border-[#437A57] bg-[#E8F3EB] text-[#1E4D2B] font-semibold'
                          : 'border-[#E4D7BE] bg-[#FDFBF7] text-[#4A3B2F] hover:bg-[#F4EBD9]'
                      }`}
                    >
                      <span className="text-base">{opt.icon}</span>
                      <div>
                        <div className="font-bold text-[11.5px]">{opt.label}</div>
                        <div className="text-[10px] text-[#786655] font-normal">{opt.desc}</div>
                      </div>
                    </button>
                  ))}
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-[#786655]">Dificuldade / Tier:</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[1, 2, 3].map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setSelectedTier(t as 1 | 2 | 3)}
                        className={`py-1 text-center rounded-md border text-xs font-bold transition-colors ${
                          selectedTier === t
                            ? 'border-[#7D602E] bg-[#EFE4CF] text-[#4A3716]'
                            : 'border-[#E4D7BE] bg-[#FDFBF7] text-[#786655]'
                        }`}
                      >
                        Tier {t}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleGoToFunding}
                  className="w-full rounded-lg bg-[#437A57] hover:bg-[#386749] py-2 text-xs font-semibold text-white shadow transition-colors"
                >
                  Avançar para Financiamento →
                </button>
              </div>
            )}

            {postingStep === 2 && (
              <div className="space-y-3">
                <div className="text-xs text-[#5A4738]">
                  Missão selecionada:{' '}
                  <span className="font-bold text-[#2D2218]">
                    {CONTRACT_OPTIONS.find((o) => o.kind === selectedKind)?.label} (Tier {selectedTier})
                  </span>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#786655]">Fonte de Financiamento:</div>
                  {world.freeFaithMode ? (
                    <div className="p-2 rounded-lg border border-[#B3DCBB] bg-[#E3F2E6] text-xs font-medium text-[#2C6B37]">
                      ✨ Modo Livre ativo: Mandato Divino gratuito (0 Fé / 0 Moedas).
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setFundingChoice('faith')}
                        className={`p-2 rounded-lg border text-left text-xs transition-colors ${
                          fundingChoice === 'faith'
                            ? 'border-[#3A5A8C] bg-[#E5EEF8] text-[#1E3B68] font-bold'
                            : 'border-[#E4D7BE] bg-[#FDFBF7] text-[#4A3B2F]'
                        }`}
                      >
                        <div>⚡ Mandato Divino</div>
                        <div className="text-[10px] text-[#786655] font-normal">
                          Custo: {selectedTier === 3 ? 35 : selectedTier === 2 ? 25 : 15} Fé
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setFundingChoice('coins')}
                        className={`p-2 rounded-lg border text-left text-xs transition-colors ${
                          fundingChoice === 'coins'
                            ? 'border-[#9A6214] bg-[#FDF3DE] text-[#694008] font-bold'
                            : 'border-[#E4D7BE] bg-[#FDFBF7] text-[#4A3B2F]'
                        }`}
                      >
                        <div>🪙 Cofre da Vila</div>
                        <div className="text-[10px] text-[#786655] font-normal">
                          Custo: {selectedTier === 3 ? 70 : selectedTier === 2 ? 45 : 25} Moedas
                        </div>
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setPostingStep(1)}
                    className="w-1/3 rounded-lg border border-[#D9CBB0] bg-[#EFE4D0] py-2 text-xs font-semibold text-[#4A3B2F]"
                  >
                    ← Voltar
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleConfirmContract}
                    className="w-2/3 rounded-lg bg-[#437A57] hover:bg-[#386749] disabled:opacity-60 py-2 text-xs font-semibold text-white shadow cursor-pointer disabled:cursor-not-allowed"
                  >
                    {submitting ? 'Publicando...' : 'Confirmar e Publicar'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Conteúdo das mini-abas em container único rolável mobile-safe */}
      <div className="max-h-72 overflow-y-auto pr-0.5 space-y-2">
        {/* Aba: Grupos */}
        {activeTab === 'groups' && (
          <div className="space-y-1.5" data-testid="guild-panel-groups">
            {sortedGuildParties.length === 0 ? (
              <div className="text-[11px] text-[#8C7A6B] italic py-1">Nenhum grupo ativo no momento.</div>
            ) : (
              sortedGuildParties.map((p) => {
                const isExpanded = expandedPartyId === p.id;
                const rawLeader = agentById.get(p.leaderId);
                const leader = rawLeader?.alive ? rawLeader : undefined;
                const rawVice = p.viceLeaderId ? agentById.get(p.viceLeaderId) ?? null : null;
                const vice = rawVice?.alive ? rawVice : null;
                const contractors = p.contractorIds
                  .map((id) => agentById.get(id))
                  .filter((a): a is NonNullable<typeof a> => Boolean(a && a.alive));
                const partyRank = getGuildPartyRank(p);
                const statusMeta = PARTY_STATUS_LABELS_PT[p.status] ?? PARTY_STATUS_LABELS_PT.idle;
                const activeQuest = p.activeQuestId ? questById.get(p.activeQuestId) ?? null : null;
                const completedCount = p.questsCompleted ?? 0;
                const failedCount = p.questsFailed ?? p.defeatMarks ?? 0;
                const latestHistory = p.history && p.history.length > 0 ? p.history[0] : null;
                const activeRun =
                  p.status === 'in_dungeon'
                    ? (p.activeDungeonRunId ? activeRunById.get(p.activeDungeonRunId) : undefined) ??
                      activeRunByPartyId.get(p.id) ??
                      null
                    : null;

                return (
                  <div
                    key={p.id}
                    data-testid={`guild-party-card-${p.id}`}
                    className="rounded-lg border border-[#DFD2B8] bg-[#FDFBF7] overflow-hidden text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedPartyId(isExpanded ? null : p.id)}
                      aria-expanded={isExpanded}
                      className="w-full min-h-[44px] flex flex-col justify-center gap-1 px-2.5 py-1.5 text-left hover:bg-[#F5EEDC] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate font-bold text-[#2D2218]">{p.name}</span>
                        <span className="shrink-0 text-[10.5px] font-semibold text-[#9A6214] tabular-nums">
                          {p.fame}★
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1 text-[10px]">
                        <span
                          className={`rounded border px-1.5 py-0.5 font-semibold ${getRankBadgeClass(partyRank)}`}
                        >
                          {partyRank}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-medium ${statusMeta.className}`}
                        >
                          {statusMeta.label}
                        </span>
                        <span className="ml-auto text-[#786655] tabular-nums">
                          {isExpanded ? '▴' : '▾'}
                        </span>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="border-t border-[#E8DEC8] bg-[#F8F1E4] px-2.5 py-2 space-y-2 text-[10.5px]">
                        <div className="flex items-center justify-between gap-2 tabular-nums">
                          <span className="text-[#2C6B37] font-semibold">
                            Concluídas: {completedCount}
                          </span>
                          <span className="text-[#8C2D1B] font-semibold">
                            Falhas: {failedCount}
                          </span>
                        </div>

                        {activeQuest && (
                          <div className="text-[#4A3B2F]">
                            <span className="font-semibold text-[#2D2218]">Missão:</span>{' '}
                            {activeQuest.title}
                          </div>
                        )}

                        {activeRun && (
                          <div className="flex items-center justify-between gap-2 rounded-md border border-[#D8A852]/70 bg-[#FBF2DC] px-2 py-1">
                            <span className="truncate font-semibold text-[#7A4B11] tabular-nums">
                              Andar {activeRun.floor} ({activeRun.roomIndex + 1}/{activeRun.totalRooms})
                            </span>
                            {onWatchDungeonRun && (
                              <button
                                type="button"
                                data-testid={`guild-party-watch-${p.id}`}
                                onClick={() => onWatchDungeonRun(activeRun.id)}
                                className="min-h-[36px] shrink-0 rounded-md border border-[#9E6A20] bg-[#B87B22] px-2.5 py-1 text-[10.5px] font-bold text-[#FFF9EE] transition-colors hover:bg-[#9E681A] cursor-pointer"
                              >
                                Assistir Expedição
                              </button>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap gap-1">
                          {leader && (
                            <button
                              type="button"
                              onClick={() => onSelectAgent?.(leader.id)}
                              className="min-h-[36px] rounded-md border border-[#D5C3A2] bg-[#FDFBF7] hover:bg-[#EFE4CF] px-2 py-1 text-[10.5px] font-semibold text-[#2D2218] cursor-pointer"
                            >
                              👑 {leader.name} ({getRaceLabel(leader.race)})
                            </button>
                          )}
                          {vice && (
                            <button
                              type="button"
                              onClick={() => onSelectAgent?.(vice.id)}
                              className="min-h-[36px] rounded-md border border-[#D5C3A2] bg-[#FDFBF7] hover:bg-[#EFE4CF] px-2 py-1 text-[10.5px] font-medium text-[#3C2F26] cursor-pointer"
                            >
                              ⭐ {vice.name} ({getRaceLabel(vice.race)})
                            </button>
                          )}
                          {contractors.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => onSelectAgent?.(c.id)}
                              className="min-h-[36px] rounded-md border border-[#DFD2B8] bg-[#FDFBF7] hover:bg-[#EFE4CF] px-2 py-1 text-[10.5px] text-[#5C4B3C] cursor-pointer"
                            >
                              {c.name} ({getRaceLabel(c.race)})
                            </button>
                          ))}
                        </div>

                        {latestHistory && (
                          <div className="text-[10px] text-[#6E5E4F] italic leading-snug">
                            Último: {latestHistory}
                          </div>
                        )}

                        {onCenterPos && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() =>
                                onCenterPos(leader?.x ?? structure.x, leader?.y ?? structure.y)
                              }
                              className="min-h-[36px] rounded-md border border-[#C5B396] bg-[#EFE4D0] hover:bg-[#E4D5BF] px-2.5 py-1 text-[10.5px] font-semibold text-[#2D2218] transition-colors cursor-pointer"
                            >
                              Localizar no mapa 📍
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Aba: Membros */}
        {activeTab === 'members' && (
          <div className="space-y-1" data-testid="guild-panel-members">
            {sortedMembers.length === 0 ? (
              <div className="text-[11px] text-[#8C7A6B] italic py-1">
                Nenhum membro vinculado à Guilda.
              </div>
            ) : (
              sortedMembers.map((m) => {
                const rank = m.guildRank ?? computeGuildRankForAgent(m);
                const done = m.guildQuestsCompleted ?? 0;
                const failed = m.guildQuestsFailed ?? 0;
                return (
                  <button
                    key={m.id}
                    type="button"
                    data-testid={`guild-member-row-${m.id}`}
                    onClick={() => onSelectAgent?.(m.id)}
                    className="w-full min-h-[44px] flex items-center justify-between gap-2 rounded-md border border-[#DFD2B8] bg-[#FDFBF7] hover:bg-[#F3EBD9] px-2.5 py-1.5 text-left transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[#2D2218] text-[11px]">
                        {m.name}
                      </div>
                      <div className="truncate text-[10px] text-[#786655]">
                        {getRaceLabel(m.race)} · {m.guildClass ?? 'Aventureiro'} · Nv.{m.level}
                      </div>
                    </div>
                    <div className="shrink-0 flex flex-col items-end gap-0.5 tabular-nums">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[9.5px] font-semibold ${getRankBadgeClass(rank)}`}
                      >
                        {rank}
                      </span>
                      <span className="text-[9.5px] text-[#5C4B3C]">
                        {done} {done === 1 ? 'missão' : 'missões'}
                        {failed > 0 ? ` · ${failed}F` : ''}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        )}

        {/* Aba: Contratos + Cofre */}
        {activeTab === 'contracts' && (
          <div className="space-y-2" data-testid="guild-panel-contracts">
            {guildQuests.length === 0 ? (
              <div className="text-[11px] text-[#8C7A6B] italic py-1">
                Nenhum contrato disponível no mural.
              </div>
            ) : (
              <div className="space-y-1">
                {guildQuests.map((q) => {
                  const isExpanded = selectedQuestId === q.id;
                  return (
                    <div
                      key={q.id}
                      className="rounded-md border border-[#DFD2B8] bg-[#F6EFE0] p-1.5 text-[10.5px] space-y-1"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedQuestId(isExpanded ? null : q.id)}
                        className="w-full min-h-[36px] flex items-center justify-between gap-1 text-left cursor-pointer"
                      >
                        <span className="truncate font-semibold text-[#2D241E]">{q.title}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          {q.isGlobalCrisis ? (
                            <span className="text-[9px] font-bold uppercase tracking-wide text-[#7C2D12] bg-[#FDE68A] border border-[#D97706] rounded px-1 leading-[14px]">
                              Crise
                            </span>
                          ) : q.questRank === 'S' ? (
                            <span className="text-[9px] font-bold uppercase tracking-wide text-[#7F1D1D] bg-[#FEE2E2] border border-[#DC2626] rounded px-1 leading-[14px]">
                              Rank S
                            </span>
                          ) : null}
                          <span className="text-[9.5px] font-medium text-[#786655]">
                            Tier {q.dangerTier}
                          </span>
                          <span className="font-semibold text-[#3A5A8C]">
                            {q.status === 'active' ? 'Em curso' : `${q.rewardCoins}🪙`}
                          </span>
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="pt-1 border-t border-[#E8DEC8] space-y-1 text-[#4A3B2F]">
                          <div className="flex items-center justify-between text-[10px]">
                            <span>
                              Status: <strong>{translateQuestStatus(q.status)}</strong>
                            </span>
                            <span>
                              Recompensa:{' '}
                              <strong>
                                {q.rewardCoins}🪙 + {q.rewardXp} XP
                              </strong>
                            </span>
                          </div>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => onCenterPos?.(q.targetX, q.targetY)}
                              className="min-h-[36px] rounded bg-[#EFE4D0] border border-[#C5B396] hover:bg-[#E4D5BF] px-2.5 py-1 text-[10px] font-semibold text-[#2D2218] transition-colors cursor-pointer"
                            >
                              Ver alvo no mapa 📍
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {(structure.guildVault?.length ?? 0) > 0 && (
              <div className="space-y-1 pt-1 border-t border-[#E8DEC8]">
                <div className="text-[11px] font-semibold text-[#3C2F26]">
                  Cofre da Guilda ({structure.guildVault!.length})
                </div>
                <div className="flex flex-wrap gap-1">
                  {structure.guildVault!.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onInspectItem?.(item)}
                      className={`min-h-[36px] rounded-md border border-[#DFD2B8] bg-[#F6EFE0] hover:bg-[#EFE4D0] px-2 py-1 text-[10px] font-semibold transition-colors cursor-pointer ${
                        item.rarity === 'Único'
                          ? 'text-[#B86A0B]'
                          : item.rarity === 'Lendário'
                            ? 'text-[#B26A0E]'
                            : 'text-[#3A6A9B]'
                      }`}
                    >
                      {item.name} [{item.rarity}]
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
