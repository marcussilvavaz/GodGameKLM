import { memo, useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronDown, Crown, Handshake, MapPin, Shield, Sparkles, Swords, Truck, X } from 'lucide-react';
import type { Clan, DiplomaticRelation, DiplomaticState, WorldState } from '../types/world';
import {
  CLAN_RELATION_REASON_LABELS,
  getActiveClans,
  getClanCohesion,
  getClanRelationEntry,
  getClanRelationLabel,
  getLivingClanMembers,
} from '../simulation/clans';
import { findSacredLandDisputes, getDiplomaticKey, RACE_PROFILES } from '../simulation/diplomacy';
import {
  FAITH_DISPUTE_UI_RECENCY_DAYS,
  MAX_COUNCIL_FAITH_TENSION,
  getVillageCouncilFocusLabel,
} from '../simulation/council';
import { LOST_GOD_STATUE_CATALOG, isSacredProphet } from '../simulation/lostGod';
import { getVillageRealmIdentity } from '../render/realmIdentity';
import { ClanCrestSvg } from './ClanCrestSvg';

export interface GeopoliticsModalProps {
  isOpen: boolean;
  world: WorldState | null;
  worldEpoch?: number;
  initialTab?: 'clans' | 'kingdoms';
  onClose: () => void;
  onSelectClan?: (clan: Clan) => void;
  onSelectAgent?: (agentId: string) => void;
  onFocusPos?: (x: number, y: number) => void;
}

const DIPLOMATIC_STATE_META: Record<DiplomaticState, { label: string; colorClass: string }> = {
  neutral: { label: 'Neutro', colorClass: 'text-[#6B5A49] bg-[#EFE6D4] border-[#D8C9AE]' },
  trade_pact: { label: 'Pacto Comercial', colorClass: 'text-[#2D6248] bg-[#E3F0E8] border-[#9EC5AE]' },
  defensive_alliance: { label: 'Aliança', colorClass: 'text-[#284E73] bg-[#E1ECF5] border-[#9AB7D4]' },
  war: { label: 'Guerra', colorClass: 'text-[#8C281E] bg-[#F8E2DE] border-[#D89A91]' },
};

export const GeopoliticsModal = memo(function GeopoliticsModal({
  isOpen,
  world,
  worldEpoch = 0,
  initialTab = 'clans',
  onClose,
  onSelectClan,
  onSelectAgent,
  onFocusPos,
}: GeopoliticsModalProps) {
  const [mobileTab, setMobileTab] = useState<'clans' | 'kingdoms'>(initialTab);
  const [villageFilterId, setVillageFilterId] = useState<string>('all');
  const [expandedDiaryVillageId, setExpandedDiaryVillageId] = useState<string | null>(null);

  const villages = world?.villages ?? [];
  const effectiveVillageFilterId =
    villageFilterId === 'all' || villages.some((v) => v.id === villageFilterId)
      ? villageFilterId
      : 'all';

  useEffect(() => {
    setVillageFilterId('all');
    setExpandedDiaryVillageId(null);
  }, [worldEpoch]);

  useEffect(() => {
    if (villageFilterId !== 'all' && !villages.some((v) => v.id === villageFilterId)) {
      setVillageFilterId('all');
    }
  }, [villageFilterId, villages]);

  useEffect(() => {
    if (isOpen) {
      setMobileTab(initialTab);
    } else {
      setExpandedDiaryVillageId(null);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  const activeClans = useMemo(() => {
    if (!world) return [];
    return getActiveClans(world).filter((c) => {
      if (effectiveVillageFilterId === 'all') return true;
      const vid = c.villageId ?? world.villages[0]?.id;
      return vid === effectiveVillageFilterId;
    });
  }, [world, effectiveVillageFilterId]);

  const caravans = world?.interVillageCaravans ?? [];

  if (!isOpen || !world) return null;

  const clanSection = (
    <div className="space-y-2.5 min-w-0" data-testid="geopolitics-clans-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#5C4B3C]">
          <Crown className="h-3.5 w-3.5 text-[#A27228]" aria-hidden="true" />
          <span>Clãs Ativos ({activeClans.length})</span>
        </div>
        {villages.length > 1 && (
          <select
            aria-label="Filtrar clãs por vila"
            value={effectiveVillageFilterId}
            onChange={(e) => setVillageFilterId(e.target.value)}
            className="min-h-[44px] lg:min-h-[36px] rounded-md border border-[#C9B390] bg-[#FAF5E8] px-2 py-1 text-[11px] font-semibold text-[#2D241E]"
          >
            <option value="all">Todas as vilas</option>
            {villages.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {activeClans.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#D8C9AE] bg-[#F5EFE0]/60 p-4 text-center text-xs italic text-[#7A6856]">
          Nenhum clã ativo neste filtro ainda.
        </div>
      ) : (
        <div className="space-y-2">
          {activeClans.map((clan) => {
            const members = getLivingClanMembers(world, clan.id);
            const leader = world.agents.find((a) => a.id === clan.leaderId && a.alive);
            const cohesion = getClanCohesion(world, clan);
            const village = villages.find((v) => v.id === (clan.villageId ?? villages[0]?.id));
            const originClan = clan.originClanId
              ? world.clans.find((c) => c.id === clan.originClanId)
              : null;

            const relations = activeClans
              .filter((other) => other.id !== clan.id)
              .map((other) => {
                const entry = getClanRelationEntry(world, clan.id, other.id);
                return entry ? { other, entry } : null;
              })
              .filter((item): item is NonNullable<typeof item> => item !== null)
              .sort((a, b) => Math.abs(b.entry.score) - Math.abs(a.entry.score));

            return (
              <div
                key={clan.id}
                className="rounded-lg border border-[#DCCCB0] bg-[#FDFBF6] p-2.5 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => onSelectClan?.(clan)}
                      className="flex min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 shrink-0 items-center justify-center rounded-md border border-[#D8C9AE] bg-[#F2E9D6] p-1 hover:bg-[#E7DBC0] cursor-pointer"
                      title={`Abrir ficha da ${clan.name}`}
                    >
                      <ClanCrestSvg crest={clan.crest} size={24} title={clan.name} />
                    </button>
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelectClan?.(clan)}
                        className="inline-flex min-h-[44px] lg:min-h-0 max-w-full items-center truncate text-left text-xs font-bold text-[#2D241E] hover:underline cursor-pointer"
                      >
                        <span className="truncate">{clan.name}</span>
                      </button>
                      <div className="text-[10.5px] text-[#7A6856] truncate">
                        {village?.name ?? 'Vale'} · {members.length} membro{members.length === 1 ? '' : 's'}
                        {originClan ? ` · Dissidente de ${originClan.name}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-[#7A6856]">
                      Coesão
                    </div>
                    <div
                      className={`text-xs font-bold ${
                        cohesion < 35
                          ? 'text-[#A63D2F]'
                          : cohesion >= 65
                            ? 'text-[#3F7A48]'
                            : 'text-[#8A5A20]'
                      }`}
                    >
                      {cohesion}%
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] border-t border-[#EFE7D7] pt-1.5">
                  <span className="text-[#7A6856]">Líder:</span>
                  {leader ? (
                    <button
                      type="button"
                      onClick={() => {
                        onSelectAgent?.(leader.id);
                        onClose();
                      }}
                      className="inline-flex min-h-[44px] lg:min-h-0 items-center font-semibold text-[#2D241E] hover:underline cursor-pointer truncate"
                    >
                      {leader.name} {clan.surname}
                    </button>
                  ) : (
                    <span className="italic text-[#8C7A6B]">Vago</span>
                  )}
                </div>

                {relations.length > 0 && (
                  <div className="space-y-1 border-t border-[#EFE7D7] pt-1.5">
                    {relations.map(({ other, entry }) => {
                      const clamped = Math.max(-100, Math.min(100, entry.score));
                      const pct = Math.round(Math.abs(clamped) / 2);
                      const isPositive = clamped >= 0;
                      const label = getClanRelationLabel(clamped);
                      return (
                        <div key={other.id} className="text-[10px] space-y-0.5">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate font-medium text-[#3C2F26]">
                              {other.name}
                            </span>
                            <span
                              className={`shrink-0 font-semibold tabular-nums ${
                                clamped <= -15
                                  ? 'text-[#A63D2F]'
                                  : clamped >= 15
                                    ? 'text-[#3F7A48]'
                                    : 'text-[#6B5A49]'
                              }`}
                            >
                              {label} ({clamped > 0 ? `+${Math.round(clamped)}` : Math.round(clamped)})
                            </span>
                          </div>
                          <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[#E3D7C0]">
                            <div className="absolute left-1/2 top-0 h-full w-px bg-[#9C8B74]" />
                            <div
                              className={`absolute top-0 h-full ${
                                isPositive ? 'bg-[#4E8B52]' : 'bg-[#B84638]'
                              }`}
                              style={
                                isPositive
                                  ? { left: '50%', width: `${pct}%` }
                                  : { right: '50%', width: `${pct}%` }
                              }
                            />
                          </div>
                          {entry.lastReason && (
                            <div className="text-[9.5px] text-[#7A6856]">
                              {CLAN_RELATION_REASON_LABELS[entry.lastReason]}
                              {typeof entry.lastDay === 'number' ? ` · D${entry.lastDay}` : ''}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const kingdomsSection = (
    <div className="space-y-3 min-w-0" data-testid="geopolitics-kingdoms-section">
      <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#5C4B3C]">
        <Shield className="h-3.5 w-3.5 text-[#4A6992]" aria-hidden="true" />
        <span>Reinos & Raças ({villages.length})</span>
      </div>

      <div className="space-y-2">
        {villages.map((village) => {
          const race = village.race ?? 'human';
          const raceProfile = RACE_PROFILES[race];
          const realmIdentity = getVillageRealmIdentity(village, villages);
          const pop = world.agents.filter(
            (a) => a.alive && a.species === 'human' && (a.villageId ?? villages[0]?.id) === village.id
          ).length;
          const focusLabel = village.council?.rulingFocus
            ? getVillageCouncilFocusLabel(village.council.rulingFocus)
            : 'Equilibrado';

          const diplomaticPeers = villages
            .filter((other) => other.id !== village.id)
            .map((other) => {
              const key = getDiplomaticKey(village.id, other.id);
              const existing = world.diplomacy?.[key];
              const rel: DiplomaticRelation = existing ?? {
                villageAId: village.id < other.id ? village.id : other.id,
                villageBId: village.id < other.id ? other.id : village.id,
                state: 'neutral',
                trust: 0,
                warExhaustion: 0,
                truceUntilDay: 0,
                lastStateChangeDay: world.time.totalDays,
                lastSkirmishDay: -999,
                lastCaravanDay: -999,
              };
              return { other, rel };
            });

          const livingProphet = world.agents.find(
            (a) =>
              a.alive &&
              a.species === 'human' &&
              (a.villageId ?? villages[0]?.id) === village.id &&
              isSacredProphet(a)
          );
          const faithAspect =
            village.primaryFaith ??
            livingProphet?.prophet?.aspect ??
            village.discoveredStatues?.[0] ??
            null;
          const faithTension = Math.max(
            0,
            Math.min(MAX_COUNCIL_FAITH_TENSION, village.council?.faithTension ?? 0)
          );
          const lastDispute = village.council?.lastFaithDispute;
          const hasRecentDispute =
            Boolean(lastDispute) &&
            world.time.totalDays - (lastDispute?.day ?? -999) <= FAITH_DISPUTE_UI_RECENCY_DAYS;

          return (
            <div
              key={village.id}
              className="rounded-lg border border-[#DCCCB0] bg-[#FDFBF6] p-2.5 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-[#2D241E] min-w-0">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full border"
                      style={{
                        backgroundColor: realmIdentity.primaryHex,
                        borderColor: realmIdentity.borderHex,
                      }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{village.name}</span>
                    {faithAspect && (
                      <span
                        className="inline-flex shrink-0 items-center gap-0.5 text-[10px] font-semibold text-[#6B5A49]"
                        title={`Fé ancorada: ${LOST_GOD_STATUE_CATALOG[faithAspect].aspectLabel}`}
                      >
                        <Sparkles
                          className={`h-2.5 w-2.5 ${
                            faithAspect === 'flame'
                              ? 'text-[#B84C28]'
                              : faithAspect === 'nature'
                                ? 'text-[#3B7A4B]'
                                : faithAspect === 'shadow'
                                  ? 'text-[#5A4B88]'
                                  : 'text-[#A57A25]'
                          }`}
                          aria-hidden="true"
                        />
                        {LOST_GOD_STATUE_CATALOG[faithAspect].aspectLabel}
                      </span>
                    )}
                    {(faithTension > 0 || hasRecentDispute) && (
                      <span
                        className={`shrink-0 rounded border px-1 py-0.5 text-[9.5px] font-semibold leading-none ${
                          faithTension > 0
                            ? 'border-[#D9A79C] bg-[#F8E7E3] text-[#8E3526]'
                            : 'border-[#B8D4C2] bg-[#E8F3EC] text-[#2D6248]'
                        }`}
                      >
                        {faithTension > 0
                          ? `Tensão ${faithTension}/${MAX_COUNCIL_FAITH_TENSION}`
                          : lastDispute?.outcome === 'yielded'
                            ? 'Cedeu'
                            : 'Ajuste de fé'}
                      </span>
                    )}
                  </div>
                  <div className="text-[10.5px] text-[#7A6856]">
                    {raceProfile.label} · {pop} hab. · Foco: {focusLabel}
                  </div>
                </div>
                {onFocusPos && (
                  <button
                    type="button"
                    onClick={() => {
                      onFocusPos(village.centerX, village.centerY);
                      onClose();
                    }}
                    className="flex min-h-[44px] lg:min-h-[36px] shrink-0 items-center gap-1 rounded-md border border-[#C9B390] bg-[#F2E9D6] px-2 py-1 text-[10.5px] font-semibold text-[#3C2F26] hover:bg-[#E7DBC0] cursor-pointer"
                  >
                    <MapPin className="h-3 w-3" aria-hidden="true" />
                    <span>Focar</span>
                  </button>
                )}
              </div>

              {diplomaticPeers.length > 0 && (
                <div className="space-y-1.5 border-t border-[#EFE7D7] pt-1.5">
                  {diplomaticPeers.map(({ other, rel }) => {
                    const meta = DIPLOMATIC_STATE_META[rel.state];
                    const peerIdentity = getVillageRealmIdentity(other, villages);
                    const truceDays = Math.max(0, Math.ceil(rel.truceUntilDay - world.time.totalDays));
                    const isHolyWar = rel.state === 'war' && Boolean(rel.holyWar);
                    const hasSacredLand = findSacredLandDisputes(world, village, other).length > 0;
                    return (
                      <div
                        key={other.id}
                        className="rounded-md border border-[#EAE0CC] bg-[#F6F0E3]/80 px-2 py-1.5 text-[10.5px]"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="flex items-center gap-1.5 font-semibold text-[#2D241E] min-w-0">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full border"
                              style={{
                                backgroundColor: peerIdentity.primaryHex,
                                borderColor: peerIdentity.borderHex,
                              }}
                              aria-hidden="true"
                            />
                            <span className="truncate">{other.name}</span>
                            {hasSacredLand && (
                              <span className="shrink-0 rounded border border-[#D4B978] bg-[#FBF1D6] px-1 py-0.5 text-[9px] font-semibold leading-none text-[#7A5418]">
                                Terra Santa
                              </span>
                            )}
                          </span>
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0.5 text-[9.5px] font-semibold ${
                              isHolyWar
                                ? 'text-[#7A1E16] bg-[#FADCD6] border-[#C97B6E]'
                                : meta.colorClass
                            }`}
                          >
                            {rel.state === 'war' ? (
                              isHolyWar ? (
                                <Sparkles className="inline h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
                              ) : (
                                <Swords className="inline h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
                              )
                            ) : rel.state !== 'neutral' ? (
                              <Handshake className="inline h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
                            ) : null}
                            {isHolyWar ? 'Guerra Santa' : meta.label}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[9.5px] tabular-nums text-[#6B5A49]">
                          <span>
                            Confiança:{' '}
                            <strong
                              className={
                                rel.trust <= -20
                                  ? 'text-[#A63D2F]'
                                  : rel.trust >= 20
                                    ? 'text-[#3F7A48]'
                                    : 'text-[#3C2F26]'
                              }
                            >
                              {rel.trust > 0 ? `+${Math.round(rel.trust)}` : Math.round(rel.trust)}
                            </strong>
                          </span>
                          {rel.state === 'war' && (
                            <span className="text-[#8C281E]">
                              Exaustão: {Math.round(rel.warExhaustion)}/100
                            </span>
                          )}
                          {truceDays > 0 && <span>Trégua: {truceDays}d</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* v0.36.11: Acordeão sob demanda do Diário do Reino (1 expandido por vez) */}
              {(() => {
                const kingdomDiary = village.history ?? [];
                const isDiaryOpen = expandedDiaryVillageId === village.id;
                return (
                  <div className="border-t border-[#EFE7D7] pt-1.5">
                    <button
                      type="button"
                      aria-expanded={isDiaryOpen}
                      data-testid={`kingdom-diary-toggle-${village.id}`}
                      onClick={() =>
                        setExpandedDiaryVillageId((prev) =>
                          prev === village.id ? null : village.id
                        )
                      }
                      className="w-full flex min-h-[36px] lg:min-h-[28px] items-center justify-between gap-2 rounded-md border border-[#DFD2B8] bg-[#F5EFE0] px-2 py-1 text-[10.5px] font-semibold text-[#4A3B2F] hover:bg-[#ECE2CE] transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5">
                        <BookOpen className="h-3 w-3 text-[#8A5A20]" aria-hidden="true" />
                        <span>Diário do Reino ({kingdomDiary.length})</span>
                      </span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 text-[#7A6856] transition-transform ${
                          isDiaryOpen ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                    {isDiaryOpen && (
                      <div
                        data-testid={`kingdom-diary-list-${village.id}`}
                        className="mt-1.5 max-h-40 overflow-y-auto warm-scroll rounded-md border border-[#E4D7BE] bg-[#FAF5E8] p-2 space-y-1 text-[10.5px] text-[#3C2F26]"
                      >
                        {kingdomDiary.length === 0 ? (
                          <div className="italic text-[#8C7A6B]">
                            Nenhum marco registrado ainda neste reino.
                          </div>
                        ) : (
                          [...kingdomDiary].reverse().map((line, idx) => (
                            <div key={idx} className="flex items-start gap-1.5 leading-snug">
                              <span className="shrink-0 font-bold text-[#A27228]">•</span>
                              <span>{line}</span>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          );
        })}
      </div>

      {caravans.length > 0 && (
        <div className="space-y-1.5 border-t border-[#E4D7BE] pt-2">
          <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wide text-[#5C4B3C]">
            <Truck className="h-3.5 w-3.5 text-[#8A5A20]" aria-hidden="true" />
            <span>Comboios Ativos ({caravans.length})</span>
          </div>
          {caravans.map((c) => {
            const from = villages.find((v) => v.id === c.fromVillageId)?.name ?? 'Vila';
            const to = villages.find((v) => v.id === c.toVillageId)?.name ?? 'Vila';
            return (
              <div
                key={c.id}
                className="flex items-center justify-between gap-2 rounded-md border border-[#E0D2B8] bg-[#F5EFE0] px-2 py-1.5 text-[10.5px]"
              >
                <span className="truncate text-[#3C2F26]">
                  {from} → {to} ({c.returning ? 'Retorno' : `Carga: ${
                    c.cargoKind === 'wood'
                      ? 'madeira'
                      : c.cargoKind === 'stone'
                        ? 'pedra'
                        : c.cargoKind === 'iron'
                          ? 'ferro'
                          : c.cargoKind === 'herbs'
                            ? 'ervas'
                            : 'alimento'
                  }`})
                </span>
                {onFocusPos && (
                  <button
                    type="button"
                    onClick={() => {
                      onFocusPos(c.x, c.y);
                      onClose();
                    }}
                    className="min-h-[44px] lg:min-h-[32px] shrink-0 rounded border border-[#C9B390] bg-[#FAF5E8] px-2.5 py-0.5 text-[10px] font-semibold text-[#3C2F26] hover:bg-[#EAE0C8] cursor-pointer"
                  >
                    Ver
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end lg:items-center justify-center bg-black/50 p-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] lg:p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Painel de Clãs e Geopolítica"
      data-testid="geopolitics-modal"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg lg:max-w-4xl max-h-[86dvh] lg:max-h-[82dvh] flex flex-col overflow-hidden rounded-xl border border-[#C9B390] bg-[#FAF5E8] text-[#2D241E] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E4D7BE] bg-[#F3EAD6] px-4 py-2.5">
          <div>
            <h2 className="font-display text-base font-bold text-[#2D241E]">
              Clãs &amp; Reinos
            </h2>
            <p className="text-[11px] text-[#7A6856]">
              Relações entre casas, coesão interna, pactos e fronteiras
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel de Clãs e Reinos"
            className="flex h-11 w-11 lg:h-8 lg:w-8 shrink-0 items-center justify-center rounded-lg border border-[#D8C9AE] bg-[#FAF5E8] text-[#5C4B3C] hover:bg-[#EAE0C8] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Abas apenas no Mobile/Tablet (< 1024px) */}
        <div className="flex gap-1.5 border-b border-[#E4D7BE] bg-[#F7F1E3] p-2 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileTab('clans')}
            className={`flex-1 min-h-[44px] rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
              mobileTab === 'clans'
                ? 'border-[#B5502D] bg-[#C25934] text-[#FFFDF8]'
                : 'border-[#D8C9AE] bg-[#FAF5E8] text-[#5C4B3C]'
            }`}
          >
            Clãs ({activeClans.length})
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('kingdoms')}
            className={`flex-1 min-h-[44px] rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
              mobileTab === 'kingdoms'
                ? 'border-[#B5502D] bg-[#C25934] text-[#FFFDF8]'
                : 'border-[#D8C9AE] bg-[#FAF5E8] text-[#5C4B3C]'
            }`}
          >
            Reinos ({villages.length})
          </button>
        </div>

        {/* Conteúdo: 1 coluna por aba no mobile; 2 colunas simultâneas no desktop */}
        <div className="flex-1 overflow-y-auto p-3.5 lg:p-4">
          <div className="lg:hidden">
            {mobileTab === 'clans' ? clanSection : kingdomsSection}
          </div>
          <div className="hidden lg:grid lg:grid-cols-2 lg:gap-5">
            {clanSection}
            <div className="lg:border-l lg:border-[#E4D7BE] lg:pl-5">
              {kingdomsSection}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
