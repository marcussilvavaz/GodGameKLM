import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ActiveDungeonRun, Agent, CraftedItem, GuildParty, GuildQuest, Structure, WorldState } from '../types/world';
import { postPlayerGuildContract, MAX_PLAYER_GUILD_CONTRACTS } from '../simulation/guild';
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

export const QUEST_STATUS_LABELS_PT: Record<string, string> = {
  open: 'Aberta',
  active: 'Em curso',
  completed: 'Concluída',
  expired: 'Expirada',
  failed: 'Falhou',
};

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
      {/* Estatísticas no Topo */}
      <div className="grid grid-cols-3 gap-1.5 tabular-nums">
        <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1">
          <div className="text-[10px] font-medium uppercase text-[#786655]">Membros</div>
          <div className="text-xs font-bold text-[#2D241E]">{residents.length}</div>
        </div>
        <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1">
          <div className="text-[10px] font-medium uppercase text-[#786655]">Contratos</div>
          <div className="text-xs font-bold text-[#2D241E]">{guildQuests.length}</div>
        </div>
        <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1">
          <div className="text-[10px] font-medium uppercase text-[#786655]">Grupos</div>
          <div className="text-xs font-bold text-[#2D241E]">{guildParties.length}</div>
        </div>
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

      {/* Grupos Híbridos */}
      <div className="space-y-1">
        <div className="text-[11px] font-semibold text-[#3C2F26]">
          Grupos Híbridos de Aventureiros ({guildParties.length})
        </div>
        {guildParties.length === 0 ? (
          <div className="text-[11px] text-[#8C7A6B] italic py-0.5">Nenhum grupo ativo no momento.</div>
        ) : (
          <div className="space-y-1.5">
            {guildParties.map((p) => {
              const leader = agentById.get(p.leaderId);
              const vice = p.viceLeaderId ? agentById.get(p.viceLeaderId) ?? null : null;
              const contractors = p.contractorIds
                .map((id) => agentById.get(id))
                .filter((a): a is NonNullable<typeof a> => Boolean(a));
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
                  className="rounded-lg border border-[#DFD2B8] bg-[#FDFBF7] p-2 space-y-1 text-xs"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="truncate font-bold text-[#2D2218]">{p.name}</span>
                    <span className="shrink-0 text-[10.5px] font-semibold text-[#9A6214]">
                      Fama: {p.fame}★
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[#5C4B3C]">
                    <span>
                      👑 {leader ? `${leader.name} · ${getRaceLabel(leader.race)}` : 'Líder'}
                    </span>
                    {vice && (
                      <span>
                        ⭐ {vice.name} · {getRaceLabel(vice.race)}
                      </span>
                    )}
                    <span className="text-[#786655]">
                      {contractors.length > 0
                        ? `Contratados: ${contractors.map((c) => `${c.name} (${getRaceLabel(c.race)})`).join(', ')}`
                        : `(${p.contractorIds.length} Contratados)`}
                    </span>
                  </div>
                  {activeRun && (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-[#D8A852]/70 bg-[#FBF2DC] px-2 py-1 text-[10.5px]">
                      <span className="truncate font-semibold text-[#7A4B11] tabular-nums">
                        Na Dungeon · Andar {activeRun.floor} ({activeRun.roomIndex + 1}/
                        {activeRun.totalRooms})
                      </span>
                      {onWatchDungeonRun && (
                        <button
                          type="button"
                          data-testid={`guild-party-watch-${p.id}`}
                          onClick={() => onWatchDungeonRun(activeRun.id)}
                          className="shrink-0 rounded-md border border-[#9E6A20] bg-[#B87B22] px-2 py-1 text-[10.5px] font-bold text-[#FFF9EE] transition-colors hover:bg-[#9E681A] cursor-pointer"
                        >
                          Assistir Expedição
                        </button>
                      )}
                    </div>
                  )}
                  {p.history && p.history.length > 0 && (
                    <div className="text-[9.5px] text-[#8C7A6B] italic truncate">
                      {p.history[p.history.length - 1]}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Mural de Missões / Contratos */}
      {guildQuests.length > 0 && (
        <div className="space-y-1">
          <div className="text-[11px] font-semibold text-[#3C2F26]">
            Mural de Missões ({guildQuests.length})
          </div>
          <div className="space-y-1 max-h-48 overflow-y-auto">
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
                    className="w-full flex items-center justify-between gap-1 text-left"
                  >
                    <span className="truncate font-semibold text-[#2D241E]">{q.title}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[9.5px] font-medium text-[#786655]">Tier {q.dangerTier}</span>
                      <span className="font-semibold text-[#3A5A8C]">
                        {q.status === 'active' ? 'Em curso' : `${q.rewardCoins}🪙`}
                      </span>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="pt-1 border-t border-[#E8DEC8] space-y-1 text-[#4A3B2F]">
                      <div className="flex items-center justify-between text-[10px]">
                        <span>Status: <strong>{translateQuestStatus(q.status)}</strong></span>
                        <span>Recompensa: <strong>{q.rewardCoins}🪙 + {q.rewardXp} XP</strong></span>
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => onCenterPos?.(q.targetX, q.targetY)}
                          className="rounded bg-[#EFE4D0] border border-[#C5B396] hover:bg-[#E4D5BF] px-2 py-0.5 text-[10px] font-semibold text-[#2D2218] transition-colors"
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
        </div>
      )}

      {/* Cofre da Guilda */}
      {(structure.guildVault?.length ?? 0) > 0 && (
        <div className="space-y-1">
          <div className="text-[11px] font-semibold text-[#3C2F26]">
            Cofre da Guilda ({structure.guildVault!.length})
          </div>
          <div className="flex flex-wrap gap-1">
            {structure.guildVault!.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onInspectItem?.(item)}
                className={`rounded-md border border-[#DFD2B8] bg-[#F6EFE0] hover:bg-[#EFE4D0] px-1.5 py-0.5 text-[10px] font-semibold transition-colors cursor-pointer ${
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
  );
}
