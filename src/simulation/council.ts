import { CHUNK_HEIGHT, CHUNK_WIDTH, getCenterChunk, getMapGridDims } from '../types/world';
import type {
  Agent,
  Clan,
  ClanCrest,
  CouncilFaithDispute,
  CouncilRulingFocus,
  ChunkBiomeRegion,
  LostGodAspect,
  Structure,
  Village,
  VillageCouncilState,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import { createRng, getChunkBiomeAt, isBridgeActive, isPointInWater, MOUNTAIN_BAND_Y } from './mapGenerator';
import { clearNaturalObstaclesInFootprint, overlapsBuiltObjects } from './placement';
import { emitBackstageEvent, recordLedgerFlow, withBackstageCause } from './backstageHistory';
import {
  addClanHistoryMilestone,
  foundClan,
  getActiveClans,
  getClanById,
  syncClanBanners,
} from './clans';
import { addDiaryEntry, hasAcquiredTrait } from './traits';
import {
  buildLegacyVillageFoundingEntry,
  getChunkKeyFromPosition,
  pushVillageHistory,
} from './villages';
import { addMoodMemory } from './mood';
import { addWorldRumor } from './dialogue';
import {
  createInitialFog,
  getCachedFogBytes,
  revealFogAroundPosition,
  uint8ArrayToBase64,
} from './fogOfWar';
import {
  getVillageAnchoredFaith,
  isSacredProphet,
  LOST_GOD_STATUE_CATALOG,
} from './lostGod';

export const COUNCIL_ELECTION_MIN_YEARS = 2;
export const COUNCIL_ELECTION_MAX_YEARS = 3;
export const ORGANIC_SPLIT_MIN_POP = 18;
export const MAX_WORLD_VILLAGES = 5;
export const HIGH_RIVALRY_THRESHOLD = 65;
export const FAITH_CLASH_MIN_COOLDOWN_DAYS = 5;
export const FAITH_CLASH_MAX_COOLDOWN_DAYS = 7;
export const FAITH_TENSION_ELECTION_PENALTY_PER_STACK = 22;
export const MAX_COUNCIL_FAITH_TENSION = 3;
export const FAITH_DISPUTE_UI_RECENCY_DAYS = 12;

const SECONDARY_VILLAGE_NAMES = [
  'Vale do Leste',
  'Aldeia da Encosta',
  'Refúgio do Pinhal',
  'Vila Pedra-Clara',
  'Porto do Sol',
  'Clareira Nova',
  'Monte Sereno',
  'Vila do Carvalho',
  'Várzea Alta',
  'Recanto da Brisa',
];

export type CouncilEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget,
  crest?: ClanCrest
) => void;

export function createDefaultVillageCouncil(nextElectionYear = 2): VillageCouncilState {
  return {
    chiefAgentId: null,
    marshalAgentId: null,
    treasurerAgentId: null,
    chiefClanId: null,
    nextElectionYear: Math.max(2, Math.floor(nextElectionYear)),
    rulingFocus: 'balanced',
  };
}

export function getVillageCouncilFocusLabel(focus: CouncilRulingFocus): string {
  switch (focus) {
    case 'expansion':
      return 'Expansão';
    case 'defense':
      return 'Defesa';
    case 'trade':
      return 'Comércio';
    case 'balanced':
    default:
      return 'Equilibrado';
  }
}

function hashStringDeterministic(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function getVillageCampfire(world: Pick<WorldState, 'structures'>, villageId: string): Structure | undefined {
  return world.structures.find((s) => s.kind === 'campfire' && s.villageId === villageId);
}

function getAliveVillageAdults(world: Pick<WorldState, 'agents'>, villageId: string): Agent[] {
  return world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      a.villageId === villageId &&
      a.lifeStage !== 'child' &&
      a.lifeStage !== 'youth' &&
      !a.captiveInStructureId &&
      !isSacredProphet(a)
  );
}

/**
 * Sincroniza `agent.councilRole` para todos os habitantes da vila conforme `village.council`.
 */
export function syncVillageCouncilRoles(world: WorldState, village: Village): void {
  const council = village.council;
  for (const agent of world.agents) {
    if (agent.villageId !== village.id) continue;
    if (!agent.alive || agent.species !== 'human' || !council) {
      agent.councilRole = null;
      continue;
    }
    if (council.chiefAgentId === agent.id) {
      agent.councilRole = 'chief';
    } else if (council.marshalAgentId === agent.id) {
      agent.councilRole = 'marshal';
    } else if (council.treasurerAgentId === agent.id) {
      agent.councilRole = 'treasurer';
    } else {
      agent.councilRole = null;
    }
  }
}

/**
 * Verifica se a vila possui um Marechal vivo e ativo no Conselho.
 */
export function hasActiveVillageMarshal(
  world: Pick<WorldState, 'villages' | 'agents'>,
  villageId: string
): boolean {
  const village = world.villages.find((v) => v.id === villageId);
  const marshalId = village?.council?.marshalAgentId;
  if (!marshalId) return false;
  return world.agents.some(
    (a) =>
      a.id === marshalId &&
      a.alive &&
      a.species === 'human' &&
      a.villageId === villageId &&
      !a.unconscious &&
      !a.captiveInStructureId
  );
}

/**
 * Verifica se a vila possui um Tesoureiro vivo e ativo no Conselho.
 */
export function hasActiveVillageTreasurer(
  world: Pick<WorldState, 'villages' | 'agents'>,
  villageId: string
): boolean {
  const village = world.villages.find((v) => v.id === villageId);
  const treasurerId = village?.council?.treasurerAgentId;
  if (!treasurerId) return false;
  return world.agents.some(
    (a) =>
      a.id === treasurerId &&
      a.alive &&
      a.species === 'human' &&
      a.villageId === villageId &&
      !a.unconscious &&
      !a.captiveInStructureId
  );
}

/**
 * Bônus reais do Marechal para reunião de milícia e mobilização defensiva da vila.
 */
export function getMarshalMilitiaBonus(
  world: Pick<WorldState, 'villages' | 'agents'>,
  villageId: string
): {
  active: boolean;
  energyBonus: number;
  healthBonus: number;
  rallyRadiusBonus: number;
  extraDefenders: number;
} {
  if (!hasActiveVillageMarshal(world, villageId)) {
    return {
      active: false,
      energyBonus: 0,
      healthBonus: 0,
      rallyRadiusBonus: 0,
      extraDefenders: 0,
    };
  }
  return {
    active: true,
    energyBonus: 6,
    healthBonus: 5,
    rallyRadiusBonus: 90,
    extraDefenders: 1,
  };
}

/**
 * Bônus reais do Tesoureiro no comércio com a Caravana Errante e na prioridade/ritmo da Forja da própria vila.
 */
export function getTreasurerCaravanModifiers(
  world: Pick<WorldState, 'villages' | 'agents'>,
  villageId: string
): {
  active: boolean;
  buybackBonusRatio: number;
  purchaseDiscountMultiplier: number;
  forgeSpeedMultiplier: number;
  forgeUtilityBonus: number;
} {
  if (!hasActiveVillageTreasurer(world, villageId)) {
    return {
      active: false,
      buybackBonusRatio: 0,
      purchaseDiscountMultiplier: 1.0,
      forgeSpeedMultiplier: 1.0,
      forgeUtilityBonus: 0,
    };
  }
  return {
    active: true,
    // Eleva revenda de excedentes para a Caravana (0.65 -> 0.78) e reduz ágio de compra em ~10%
    buybackBonusRatio: 0.13,
    purchaseDiscountMultiplier: 0.9,
    forgeSpeedMultiplier: 1.15,
    forgeUtilityBonus: 9,
  };
}

/**
 * Calcula pontuação de prestígio eleitoral de um clã dentro da própria vila
 * (membros vivos, riqueza/moedas, maestria/fama, atributos do líder e alianças locais).
 */
export function evaluateClanElectionScore(
  world: WorldState,
  clan: Clan,
  villageId: string
): number {
  const members = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === villageId && a.clanId === clan.id
  );
  if (members.length === 0) return 0;

  let totalCoins = 0;
  let famePoints = 0;
  let alliancePoints = 0;
  const villageById = new Map(
    world.agents
      .filter((a) => a.alive && a.species === 'human' && a.villageId === villageId)
      .map((a) => [a.id, a])
  );

  for (const m of members) {
    totalCoins += m.coins ?? 0;
    famePoints +=
      m.level * 4 +
      (m.mastery === 'Mestre' ? 14 : m.mastery === 'Experiente' ? 7 : 0) +
      (m.guildMember ? 5 : 0) +
      (hasAcquiredTrait(m, 'Veterano') ? 6 : 0) +
      (m.isProtagonist ? 5 : 0);

    for (const rel of Object.values(m.relationships)) {
      if (rel.affinity < 30) continue;
      const other = villageById.get(rel.targetId);
      if (other && other.clanId !== clan.id) {
        alliancePoints += 2.5;
      }
    }
  }

  const leader = members.find((m) => m.id === clan.leaderId) ?? members[0];
  const leaderPrestige = leader
    ? leader.stats.ast * 1.6 +
      leader.stats.cor * 1.4 +
      (leader.personality === 'Ambicioso' ? 8 : leader.personality === 'Sociável' ? 6 : 0)
    : 0;

  const historyBonus = Math.min(12, (clan.history?.length ?? 0) * 2);

  // v0.38.0: Penalidade eleitoral real acumulada por resistências repetidas ao Profeta
  const village = world.villages.find((v) => v.id === villageId);
  const rawTension =
    village?.council?.chiefClanId === clan.id
      ? Math.max(0, Math.min(MAX_COUNCIL_FAITH_TENSION, Math.floor(village.council.faithTension ?? 0)))
      : 0;
  const faithPenalty = rawTension * FAITH_TENSION_ELECTION_PENALTY_PER_STACK;

  return Math.max(
    1,
    Math.round(
      members.length * 14 +
        totalCoins * 0.25 +
        famePoints +
        leaderPrestige +
        Math.min(20, alliancePoints) +
        historyBonus -
        faithPenalty
    )
  );
}

function scoreMarshalCandidate(agent: Agent): number {
  return (
    agent.stats.cor * 4 +
    agent.stats.vig * 3 +
    agent.level * 4 +
    (agent.profession === 'Caçador' ? 12 : 0) +
    (agent.guildClass === 'Cavaleiro' || agent.guildClass === 'Paladino' ? 10 : 0) +
    (hasAcquiredTrait(agent, 'Veterano') ? 10 : 0) +
    (agent.personality === 'Corajoso' ? 8 : 0)
  );
}

function scoreTreasurerCandidate(agent: Agent): number {
  return (
    agent.stats.ast * 4 +
    Math.min(25, (agent.coins ?? 0) * 0.35) +
    agent.level * 3 +
    (agent.profession === 'Mercador' ? 18 : agent.profession === 'Ferreiro' ? 13 : 0) +
    (agent.mastery === 'Mestre' ? 10 : agent.mastery === 'Experiente' ? 5 : 0) +
    (agent.personality === 'Ambicioso' ? 6 : agent.personality === 'Cauteloso' ? 5 : 0)
  );
}

function scoreChiefFallbackCandidate(agent: Agent): number {
  return (
    agent.level * 4 +
    agent.stats.ast * 2 +
    agent.stats.cor * 2 +
    (agent.mastery === 'Mestre' ? 15 : agent.mastery === 'Experiente' ? 8 : 0) +
    agent.tasksCompleted * 0.5 +
    agent.age * 0.3
  );
}

/**
 * Define o `rulingFocus` do Conselho com base no perfil do Chefe eleito e no momento da vila.
 */
export function deriveCouncilRulingFocus(
  chief: Agent | undefined,
  world: WorldState,
  village: Village
): CouncilRulingFocus {
  if (!chief) return 'balanced';
  if (
    world.activeGoblinRaid?.targetVillageId === village.id ||
    (world.activeBossThreat && world.activeBossThreat.state !== 'defeated')
  ) {
    return 'defense';
  }
  if (
    chief.personality === 'Corajoso' ||
    chief.profession === 'Caçador' ||
    hasAcquiredTrait(chief, 'Veterano') ||
    chief.guildClass === 'Cavaleiro' ||
    chief.guildClass === 'Paladino'
  ) {
    return 'defense';
  }
  if (
    chief.personality === 'Ambicioso' ||
    chief.profession === 'Mercador' ||
    chief.profession === 'Ferreiro' ||
    (chief.coins ?? 0) >= 60
  ) {
    return 'trade';
  }
  if (
    chief.personality === 'Curioso' ||
    chief.profession === 'Construtor' ||
    chief.profession === 'Fazendeiro'
  ) {
    return 'expansion';
  }
  return 'balanced';
}

function pickDistinctCouncilCandidate(
  adults: Agent[],
  excludedIds: Set<string>,
  scorer: (a: Agent) => number
): Agent | undefined {
  const distinct = adults.filter((a) => !excludedIds.has(a.id));
  const pool = distinct.length > 0 ? distinct : adults;
  if (pool.length === 0) return undefined;
  return [...pool].sort((a, b) => {
    const diff = scorer(b) - scorer(a);
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  })[0];
}

/**
 * Executa a eleição autônoma do Conselho da Vila entre os clãs ativos da mesma vila,
 * preenchendo Chefe, Marechal e Tesoureiro, definindo `rulingFocus` e atualizando rivalidades.
 */
export function runVillageCouncilElection(
  world: WorldState,
  village: Village,
  emitEvent?: CouncilEventEmitter
): VillageCouncilState | null {
  const adults = getAliveVillageAdults(world, village.id);
  if (adults.length === 0) return null;

  const villageClans = getActiveClans(world, village.id).filter((c) =>
    adults.some((a) => a.clanId === c.id)
  );

  // Sem clãs ativos, só forma conselho informal se a vila já tiver >= 4 adultos
  if (villageClans.length === 0 && adults.length < 4) {
    return null;
  }

  let winnerClan: Clan | null = null;
  let rankedClans: Array<{ clan: Clan; score: number }> = [];

  if (villageClans.length > 0) {
    rankedClans = villageClans
      .map((clan) => ({ clan, score: evaluateClanElectionScore(world, clan, village.id) }))
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.clan.id.localeCompare(b.clan.id)));
    winnerClan = rankedClans[0]?.clan ?? null;
  }

  let chief: Agent | undefined;
  if (winnerClan) {
    const clanAdults = adults.filter((a) => a.clanId === winnerClan!.id);
    chief =
      clanAdults.find((a) => a.id === winnerClan!.leaderId) ??
      pickDistinctCouncilCandidate(clanAdults, new Set(), scoreChiefFallbackCandidate) ??
      pickDistinctCouncilCandidate(adults, new Set(), scoreChiefFallbackCandidate);
  } else {
    chief = pickDistinctCouncilCandidate(adults, new Set(), scoreChiefFallbackCandidate);
  }
  if (!chief) return null;

  const taken = new Set<string>([chief.id]);
  const marshal =
    adults.length >= 2
      ? pickDistinctCouncilCandidate(adults, taken, scoreMarshalCandidate) ?? null
      : null;
  if (marshal) taken.add(marshal.id);

  const treasurer =
    adults.length >= 3
      ? pickDistinctCouncilCandidate(adults, taken, scoreTreasurerCandidate) ?? null
      : null;

  const rulingFocus = deriveCouncilRulingFocus(chief, world, village);
  const termSpan =
    hashStringDeterministic(`${world.seed}:${village.id}:${world.time.year}`) % 2 === 0
      ? COUNCIL_ELECTION_MIN_YEARS
      : COUNCIL_ELECTION_MAX_YEARS;

  const prevCouncil = village.council;
  const effectiveChiefClanId = chief.clanId ?? null;
  const sameRulingClan = Boolean(
    prevCouncil?.chiefClanId &&
      effectiveChiefClanId &&
      prevCouncil.chiefClanId === effectiveChiefClanId
  );
  const nextTension = sameRulingClan
    ? Math.max(0, (prevCouncil?.faithTension ?? 0) - 1)
    : 0;

  const council: VillageCouncilState = {
    chiefAgentId: chief.id,
    marshalAgentId: marshal?.id ?? null,
    treasurerAgentId: treasurer?.id ?? null,
    chiefClanId: effectiveChiefClanId,
    nextElectionYear: world.time.year + termSpan,
    rulingFocus,
    ...(nextTension > 0 ? { faithTension: nextTension } : {}),
    ...(prevCouncil?.lastFaithClashDay !== undefined
      ? { lastFaithClashDay: prevCouncil.lastFaithClashDay }
      : {}),
    ...(prevCouncil?.lastFaithDispute ? { lastFaithDispute: prevCouncil.lastFaithDispute } : {}),
  };
  village.council = council;
  syncVillageCouncilRoles(world, village);

  withBackstageCause(
    'council',
    'council_election',
    {
      actorId: chief.id,
      villageId: village.id,
      summary: `Conselho eleito em ${village.name}: ${chief.name} (${rulingFocus})`,
      data: {
        chiefId: chief.id,
        marshalId: marshal?.id ?? null,
        treasurerId: treasurer?.id ?? null,
        chiefClanId: effectiveChiefClanId,
        rulingFocus,
        nextElectionYear: council.nextElectionYear,
      },
      time: world.time,
    },
    () => {
      if (winnerClan) {
        addClanHistoryMilestone(
          winnerClan,
          `Venceu o Conselho de ${village.name} no Ano ${world.time.year} (${getVillageCouncilFocusLabel(rulingFocus)})`
        );
      }
      if (marshal?.clanId && marshal.clanId !== winnerClan?.id) {
        const marshalClan = getClanById(world, marshal.clanId);
        if (marshalClan) {
          addClanHistoryMilestone(
            marshalClan,
            `${marshal.name} assumiu como Marechal de ${village.name} no Ano ${world.time.year}`
          );
        }
      }
      if (treasurer?.clanId && treasurer.clanId !== winnerClan?.id && treasurer.clanId !== marshal?.clanId) {
        const treasClan = getClanById(world, treasurer.clanId);
        if (treasClan) {
          addClanHistoryMilestone(
            treasClan,
            `${treasurer.name} assumiu como Tesoureiro de ${village.name} no Ano ${world.time.year}`
          );
        }
      }
      pushVillageHistory(
        village,
        `Ano ${world.time.year}: Conselho eleito — Chefe ${chief.name} (${getVillageCouncilFocusLabel(rulingFocus)}).`
      );
    }
  );

  // Atualiza rivalidade entre clãs derrotados e o clã vencedor na mesma vila
  if (winnerClan && rankedClans.length >= 2) {
    for (let i = 1; i < rankedClans.length; i++) {
      const loser = rankedClans[i].clan;
      const loserMembers = world.agents.filter(
        (a) => a.alive && a.species === 'human' && a.villageId === village.id && a.clanId === loser.id
      );
      const loserLeader = loserMembers.find((m) => m.id === loser.leaderId) ?? loserMembers[0];
      const avgMood =
        loserMembers.length > 0
          ? loserMembers.reduce((sum, m) => sum + (m.moodScore ?? 60), 0) / loserMembers.length
          : 60;
      const lowMood = avgMood < 48 || (loserLeader?.moodScore ?? 60) < 45;
      const ambitiousLeader =
        loserLeader?.personality === 'Ambicioso' ||
        (loserLeader?.relationships[chief.id]?.affinity ?? 0) < -10;
      const delta = (lowMood ? 26 : 16) + (ambitiousLeader ? 10 : 0);
      loser.rivalryScore = Math.min(100, (loser.rivalryScore ?? 0) + delta);
      loser.rivalClanId = winnerClan.id;

      if ((loser.rivalryScore ?? 0) >= 40 && !winnerClan.rivalClanId) {
        winnerClan.rivalClanId = loser.id;
        winnerClan.rivalryScore = Math.min(100, Math.max(winnerClan.rivalryScore ?? 0, Math.round(loser.rivalryScore * 0.6)));
      }

      // v0.29.3: Ciúme / inconformismo leve pós-eleição (pós-Dia 7, sem custo por tick nem RNG global)
      if (
        world.time.totalDays > 7 &&
        loserLeader &&
        loserLeader.alive &&
        (ambitiousLeader || (loser.rivalryScore ?? 0) >= 25)
      ) {
        addMoodMemory(loserLeader, 'social_friction', world.time.totalDays, {
          label: 'Inconformado com o Conselho',
          delta: -5,
          durationDays: 1,
        });
        if (!loserLeader.speech || loserLeader.speech.priority < 4.5) {
          loserLeader.speech = {
            text: `${chief.name} ganhou hoje, mas nosso clã merecia liderar!`,
            timer: 4.0,
            priority: 4.5,
          };
        }
        if (i === 1) {
          addWorldRumor(
            world,
            'general',
            `${loserLeader.name} não escondeu o incômodo com a vitória de ${chief.name}.`,
            { ttlDays: 2, witnessIds: [loserLeader.id, chief.id] }
          );
        }
      }
    }
  }

  addDiaryEntry(
    chief,
    world.time,
    `Assumiu como Chefe do Conselho de ${village.name} (foco: ${getVillageCouncilFocusLabel(rulingFocus)}).`,
    'clan'
  );

  const campfire = getVillageCampfire(world, village.id);
  const roleDetails = [
    `Chefe: ${chief.name}`,
    marshal ? `Marechal: ${marshal.name}` : null,
    treasurer ? `Tesoureiro: ${treasurer.name}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  emitEvent?.(
    'clan',
    `Conselho de ${village.name} eleito (${getVillageCouncilFocusLabel(rulingFocus)}) — ${roleDetails}.`,
    {
      agentId: chief.id,
      structureId: campfire?.id,
      x: campfire?.x ?? village.centerX,
      y: campfire?.y ?? village.centerY,
    },
    winnerClan?.crest
  );

  return council;
}

/**
 * Garante sucessão automática imediata se algum conselheiro (Chefe, Marechal ou Tesoureiro)
 * tiver morrido ou deixado a vila.
 */
export function handleCouncilSuccessionForVillage(
  world: WorldState,
  village: Village,
  deceasedId?: string,
  emitEvent?: CouncilEventEmitter
): boolean {
  const council = village.council;
  if (!council) return false;

  const adults = getAliveVillageAdults(world, village.id).filter((a) => a.id !== deceasedId);
  const aliveSet = new Set(adults.map((a) => a.id));
  const campfire = getVillageCampfire(world, village.id);
  let changed = false;

  const wasChiefVacant =
    Boolean(council.chiefAgentId && !aliveSet.has(council.chiefAgentId)) ||
    Boolean(
      !council.chiefAgentId &&
        adults.length > 0 &&
        (Boolean(council.chiefClanId) ||
          Boolean(council.marshalAgentId) ||
          Boolean(council.treasurerAgentId) ||
          Boolean(deceasedId))
    );
  const isCouncilConstituted = Boolean(council.chiefAgentId || wasChiefVacant);
  const wasMarshalVacant =
    Boolean(council.marshalAgentId && !aliveSet.has(council.marshalAgentId)) ||
    Boolean(!council.marshalAgentId && isCouncilConstituted && adults.length >= 2);
  const wasTreasurerVacant =
    Boolean(council.treasurerAgentId && !aliveSet.has(council.treasurerAgentId)) ||
    Boolean(!council.treasurerAgentId && isCouncilConstituted && adults.length >= 3);

  if (!wasChiefVacant && !wasMarshalVacant && !wasTreasurerVacant) {
    return false;
  }

  if (wasChiefVacant) council.chiefAgentId = null;
  if (wasMarshalVacant) council.marshalAgentId = null;
  if (wasTreasurerVacant) council.treasurerAgentId = null;

  const taken = new Set<string>(
    [council.chiefAgentId, council.marshalAgentId, council.treasurerAgentId].filter(
      (id): id is string => Boolean(id)
    )
  );

  if (wasChiefVacant) {
    const rulingClan = council.chiefClanId ? getClanById(world, council.chiefClanId) : null;
    let successor: Agent | undefined;
    if (rulingClan && !rulingClan.extinct && (rulingClan.villageId ?? world.villages[0]?.id) === village.id) {
      const clanAdults = adults.filter((a) => a.clanId === rulingClan.id);
      successor =
        clanAdults.find((a) => a.id === rulingClan.leaderId) ??
        pickDistinctCouncilCandidate(clanAdults, taken, scoreChiefFallbackCandidate);
    }
    if (!successor) {
      successor = pickDistinctCouncilCandidate(adults, taken, scoreChiefFallbackCandidate);
      council.chiefClanId = successor?.clanId ?? null;
    }
    if (successor) {
      council.chiefAgentId = successor.id;
      taken.add(successor.id);
      const newFocus = deriveCouncilRulingFocus(successor, world, village);
      council.rulingFocus = newFocus;
      changed = true;
      withBackstageCause(
        'council',
        'council_succession_chief',
        {
          actorId: successor.id,
          villageId: village.id,
          summary: `${successor.name} assumiu como Chefe de ${village.name} (${newFocus})`,
          data: { deceasedId, chiefClanId: council.chiefClanId, rulingFocus: newFocus },
          time: world.time,
        },
        () => {
          pushVillageHistory(
            village,
            `Ano ${world.time.year}: ${successor.name} assumiu como novo Chefe do Conselho.`
          );
          if (successor.clanId) {
            const succClan = getClanById(world, successor.clanId);
            if (succClan) {
              addClanHistoryMilestone(
                succClan,
                `${successor.name} assumiu a chefia do Conselho de ${village.name} no Ano ${world.time.year}`
              );
            }
          }
          emitEvent?.(
            'clan',
            `Sucessão no Conselho de ${village.name}: ${successor.name} assumiu como novo Chefe.`,
            {
              agentId: successor.id,
              structureId: campfire?.id,
              x: campfire?.x ?? village.centerX,
              y: campfire?.y ?? village.centerY,
            },
            rulingClan?.crest
          );
        }
      );
    }
  }

  if (wasMarshalVacant) {
    const nextMarshal = pickDistinctCouncilCandidate(adults, taken, scoreMarshalCandidate);
    if (nextMarshal && nextMarshal.id !== council.chiefAgentId) {
      council.marshalAgentId = nextMarshal.id;
      taken.add(nextMarshal.id);
      changed = true;
      emitEvent?.(
        'clan',
        `Sucessão no Conselho de ${village.name}: ${nextMarshal.name} assumiu como novo Marechal.`,
        {
          agentId: nextMarshal.id,
          structureId: campfire?.id,
          x: campfire?.x ?? village.centerX,
          y: campfire?.y ?? village.centerY,
        }
      );
    }
  }

  if (wasTreasurerVacant) {
    const nextTreasurer = pickDistinctCouncilCandidate(adults, taken, scoreTreasurerCandidate);
    if (
      nextTreasurer &&
      nextTreasurer.id !== council.chiefAgentId &&
      nextTreasurer.id !== council.marshalAgentId
    ) {
      council.treasurerAgentId = nextTreasurer.id;
      taken.add(nextTreasurer.id);
      changed = true;
      emitEvent?.(
        'clan',
        `Sucessão no Conselho de ${village.name}: ${nextTreasurer.name} assumiu como novo Tesoureiro.`,
        {
          agentId: nextTreasurer.id,
          structureId: campfire?.id,
          x: campfire?.x ?? village.centerX,
          y: campfire?.y ?? village.centerY,
        }
      );
    }
  }

  syncVillageCouncilRoles(world, village);
  return changed || wasChiefVacant || wasMarshalVacant || wasTreasurerVacant;
}

/**
 * Gancho imediato chamado ao falecer um habitante para acionar sucessão no Conselho de sua vila.
 */
export function handleCouncilMemberDeath(
  deceased: Agent,
  world: WorldState,
  emitEvent?: CouncilEventEmitter
): boolean {
  if (deceased.species !== 'human') return false;
  const village = world.villages.find((v) => v.id === deceased.villageId);
  if (!village || !village.council) return false;
  const c = village.council;
  if (
    c.chiefAgentId !== deceased.id &&
    c.marshalAgentId !== deceased.id &&
    c.treasurerAgentId !== deceased.id
  ) {
    return false;
  }
  return handleCouncilSuccessionForVillage(world, village, deceased.id, emitEvent);
}

/**
 * Atualiza a rivalidade entre clãs dentro da mesma vila (1×/dia, determinístico).
 */
export function updateClanRivalriesDaily(world: WorldState): void {
  if (!Array.isArray(world.clans) || world.clans.length < 2) return;

  for (const village of world.villages) {
    const clans = getActiveClans(world, village.id);
    if (clans.length < 2) continue;

    const alivePop = world.agents.filter(
      (a) => a.alive && a.species === 'human' && a.villageId === village.id
    ).length;
    const crowded = alivePop >= 16;

    for (const clan of clans) {
      if (clan.rivalClanId) {
        const rival = clans.find((other) => other.id === clan.rivalClanId);
        if (!rival) {
          clan.rivalClanId = null;
          clan.rivalryScore = Math.max(0, (clan.rivalryScore ?? 0) - 10);
          continue;
        }
        const members = world.agents.filter(
          (a) => a.alive && a.species === 'human' && a.villageId === village.id && a.clanId === clan.id
        );
        const avgMood =
          members.length > 0
            ? members.reduce((s, m) => s + (m.moodScore ?? 60), 0) / members.length
            : 60;
        const leader = members.find((m) => m.id === clan.leaderId) ?? members[0];
        const rivalLeader = world.agents.find((a) => a.id === rival.leaderId && a.alive);
        const leaderAff =
          leader && rivalLeader ? (leader.relationships[rivalLeader.id]?.affinity ?? 0) : 0;

        let delta = 0;
        if (crowded) delta += 3;
        if (avgMood < 50) delta += 3;
        if (leaderAff < -15) delta += 3;
        if (village.council?.chiefClanId === rival.id && avgMood < 58) delta += 2;
        if (delta === 0 && avgMood >= 70 && !crowded) {
          delta = -1;
        }
        const prevScore = clan.rivalryScore ?? 0;
        const nextScore = Math.max(0, Math.min(100, prevScore + delta));
        clan.rivalryScore = nextScore;
        if (Math.abs(nextScore - prevScore) >= 3) {
          emitBackstageEvent('clans', 'clan_rivalry_update', {
            actorId: clan.id,
            targetId: rival.id,
            villageId: village.id,
            summary: `Rivalidade ${clan.name} -> ${rival.name}: ${prevScore} -> ${nextScore}`,
            data: { prevScore, nextScore, delta: nextScore - prevScore, crowded, avgMood: Math.round(avgMood) },
            time: world.time,
          });
        }
      } else if (crowded && village.council?.chiefClanId && village.council.chiefClanId !== clan.id) {
        // Superlotação começa a criar atrito contra o clã governante
        const ruling = clans.find((other) => other.id === village.council?.chiefClanId);
        if (ruling) {
          const prevScore = clan.rivalryScore ?? 0;
          clan.rivalClanId = ruling.id;
          clan.rivalryScore = Math.min(100, prevScore + 12);
          emitBackstageEvent('clans', 'clan_rivalry_started', {
            actorId: clan.id,
            targetId: ruling.id,
            villageId: village.id,
            summary: `Rivalidade iniciada: ${clan.name} vs ${ruling.name}`,
            data: { prevScore, nextScore: clan.rivalryScore, crowded },
            time: world.time,
          });
        }
      }

      // Sincroniza a pior relação negativa da matriz Clã × Clã com os campos legados
      if (world.clanRelations) {
        let worstOtherId: string | null = null;
        let worstAbsScore = 0;
        for (const other of clans) {
          if (other.id === clan.id) continue;
          const key = clan.id < other.id ? `${clan.id}::${other.id}` : `${other.id}::${clan.id}`;
          const entry = world.clanRelations[key];
          if (entry && entry.score <= -15) {
            const abs = Math.min(100, Math.round(Math.abs(entry.score)));
            if (abs > worstAbsScore) {
              worstAbsScore = abs;
              worstOtherId = other.id;
            }
          }
        }
        if (worstOtherId && worstAbsScore > (clan.rivalryScore ?? 0)) {
          clan.rivalClanId = worstOtherId;
          clan.rivalryScore = worstAbsScore;
        }
      }
    }
  }
}

/**
 * Localiza um ponto seco e seguro em um chunk periférico livre para fundação de uma nova vila:
 * longe de água, montanhas, outras vilas, portais de dungeon, acampamentos hostis e estrada principal.
 */
export function findNewVillageSite(
  world: WorldState,
  motherVillage?: Village | null,
  preferredThemes?: ChunkBiomeRegion['theme'][]
): { x: number; y: number; chunkKey: string } | null {
  const occupiedChunks = new Set<string>();
  const claimedChunks = new Set<string>();
  for (const v of world.villages) {
    occupiedChunks.add(getChunkKeyFromPosition(v.centerX, v.centerY, world.map));
    for (const key of v.claimedChunks ?? []) {
      claimedChunks.add(key);
    }
  }

  const motherX = motherVillage?.centerX ?? world.villages[0]?.centerX ?? world.map.width * 0.5;
  const motherY = motherVillage?.centerY ?? world.villages[0]?.centerY ?? world.map.height * 0.5;
  const themeSet = preferredThemes && preferredThemes.length > 0 ? new Set(preferredThemes) : null;
  const { cols, rows } = getMapGridDims(world.map);
  const centerChunk = getCenterChunk(world.map);

  const peripheralChunks: Array<{
    col: number;
    row: number;
    key: string;
    claimed: boolean;
    hasTheme: boolean;
    distToMother: number;
  }> = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (col === centerChunk.col && row === centerChunk.row) continue; // Nunca funda outra vila no chunk central
      const key = `${col},${row}`;
      if (occupiedChunks.has(key)) continue;
      const cx = col * CHUNK_WIDTH + CHUNK_WIDTH * 0.5;
      const cy = row * CHUNK_HEIGHT + CHUNK_HEIGHT * 0.5;
      const chunkBiome = getChunkBiomeAt(cx, cy, world.map);
      const hasTheme = Boolean(themeSet && chunkBiome && themeSet.has(chunkBiome.theme));
      peripheralChunks.push({
        col,
        row,
        key,
        claimed: claimedChunks.has(key),
        hasTheme,
        distToMother: Math.hypot(cx - motherX, cy - motherY),
      });
    }
  }

  // Prefere biomas temáticos da raça, depois chunks livres (não reivindicados) e distância moderada
  peripheralChunks.sort((a, b) => {
    if (a.hasTheme !== b.hasTheme) return a.hasTheme ? -1 : 1;
    if (a.claimed !== b.claimed) return a.claimed ? 1 : -1;
    return a.distToMother - b.distToMother;
  });

  const tradeRoad = world.map.tradeRoad ?? [];
  const dungeons = world.dungeons ?? [];
  const goblinCamps = (world.goblinCamps ?? []).filter((c) => c.state === 'active');
  const banditCamps = (world.banditCamps ?? []).filter((c) => c.state === 'active');

  const isSpotSafe = (x: number, y: number, strictRoad: boolean): boolean => {
    if (x < 240 || x > world.map.width - 240) return false;
    if (y < MOUNTAIN_BAND_Y + 150 || y > world.map.height - 240) return false;
    if (isPointInWater(x, y, world.map, 68)) return false;
    if (
      isBridgeActive(world.map.bridge) &&
      Math.hypot(x - world.map.bridge.x, y - world.map.bridge.y) < 220
    ) {
      return false;
    }
    for (const v of world.villages) {
      if (Math.hypot(x - v.centerX, y - v.centerY) < 1050) return false;
    }
    for (const d of dungeons) {
      if (Math.hypot(x - d.x, y - d.y) < 420) return false;
    }
    for (const c of goblinCamps) {
      if (Math.hypot(x - c.centerX, y - c.centerY) < 380) return false;
    }
    for (const b of banditCamps) {
      if (Math.hypot(x - b.centerX, y - b.centerY) < 340) return false;
    }
    if (strictRoad) {
      for (const pt of tradeRoad) {
        if (Math.hypot(x - pt.x, y - pt.y) < 160) return false;
      }
    }
    if (overlapsBuiltObjects(x, y, 'campfire', world.structures, world.farmPlots)) {
      return false;
    }
    return true;
  };

  for (const strictRoad of [true, false]) {
    for (const ch of peripheralChunks) {
      const baseX = ch.col * CHUNK_WIDTH;
      const baseY = ch.row * CHUNK_HEIGHT;
      const offsets: Array<[number, number]> = [
        [0.5, 0.52],
        [0.35, 0.45],
        [0.65, 0.45],
        [0.35, 0.65],
        [0.65, 0.65],
        [0.5, 0.35],
        [0.5, 0.72],
        [0.25, 0.55],
        [0.75, 0.55],
      ];
      for (const [fx, fy] of offsets) {
        const x = Math.round(baseX + CHUNK_WIDTH * fx);
        const y = Math.round(baseY + CHUNK_HEIGHT * fy);
        if (isSpotSafe(x, y, strictRoad)) {
          return { x, y, chunkKey: ch.key };
        }
      }
    }
  }

  return null;
}

/**
 * Avalia se uma vila cumpre todas as travas obrigatórias para Cisão Orgânica:
 * - teto global < 5 vilas
 * - vila-mãe com >= 18 habitantes vivos
 * - rivalidade alta (>= 65) OU superlotação clara
 */
export function canVillageTriggerOrganicSplit(
  world: WorldState,
  village: Village
): {
  eligible: boolean;
  reason?: 'rivalry' | 'overcrowding';
  rivalClan?: Clan | null;
  blocker?: string;
} {
  if (world.villages.length >= MAX_WORLD_VILLAGES) {
    return { eligible: false, blocker: 'max_villages_reached' };
  }

  const aliveInVillage = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === village.id
  );
  if (aliveInVillage.length < ORGANIC_SPLIT_MIN_POP) {
    return { eligible: false, blocker: 'population_below_18' };
  }

  // Não cinde novamente no mesmo ano em que já gerou uma vila-filha
  const recentChild = world.villages.some(
    (v) => v.parentVillageId === village.id && v.foundedYear === world.time.year
  );
  if (recentChild) {
    return { eligible: false, blocker: 'split_cooldown_year' };
  }

  const activeClans = getActiveClans(world, village.id);
  const highRivalryClan =
    activeClans
      .filter((c) => {
        if ((c.rivalryScore ?? 0) < HIGH_RIVALRY_THRESHOLD) return false;
        // Prefere o clã desafiante (não o governante), mas aceita qualquer clã rivalizado se >= 2 clãs
        return activeClans.length >= 2;
      })
      .sort((a, b) => {
        const aIsChief = village.council?.chiefClanId === a.id ? 1 : 0;
        const bIsChief = village.council?.chiefClanId === b.id ? 1 : 0;
        if (aIsChief !== bIsChief) return aIsChief - bIsChief;
        return (b.rivalryScore ?? 0) - (a.rivalryScore ?? 0);
      })[0] ?? null;

  if (highRivalryClan) {
    return { eligible: true, reason: 'rivalry', rivalClan: highRivalryClan };
  }

  const housingCapacity = world.structures
    .filter((s) => s.villageId === village.id && s.kind === 'house' && (s.complete || s.upgrading))
    .reduce((sum, s) => sum + s.capacity, 0);

  if (aliveInVillage.length >= 20 || (housingCapacity > 0 && aliveInVillage.length >= housingCapacity + 3)) {
    const candidateClan =
      activeClans.find((c) => c.id !== village.council?.chiefClanId) ?? activeClans[0] ?? null;
    return { eligible: true, reason: 'overcrowding', rivalClan: candidateClan };
  }

  return { eligible: false, blocker: 'no_rivalry_or_overcrowding' };
}

/**
 * Executa a Cisão Orgânica de 5–6 dissidentes da vila-mãe para fundar uma nova vila
 * em um chunk periférico seco e seguro, preservando o nível tecnológico global,
 * erguendo fogueira + clã/estandarte próprio e registrando marco clicável na Crônica.
 */
export function tryTriggerOrganicVillageSplit(
  world: WorldState,
  motherVillage: Village,
  emitEvent?: CouncilEventEmitter
): Village | null {
  const check = canVillageTriggerOrganicSplit(world, motherVillage);
  if (!check.eligible) return null;

  const site = findNewVillageSite(world, motherVillage);
  if (!site) return null;

  const chiefId = motherVillage.council?.chiefAgentId ?? null;
  const eligibleAgents = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      a.villageId === motherVillage.id &&
      a.id !== chiefId &&
      !isSacredProphet(a) &&
      !a.partyId &&
      !a.diplomaticMission &&
      !a.vendettaMission &&
      !a.inDungeonId &&
      !a.captiveInStructureId &&
      !a.unconscious
  );
  if (eligibleAgents.length < 5) return null;

  const targetCount = eligibleAgents.length >= 8 ? 6 : 5;
  const rivalClan = check.rivalClan ?? null;
  const dissidents: Agent[] = [];
  const chosenIds = new Set<string>();

  const pushUnique = (ag: Agent | undefined) => {
    if (!ag || chosenIds.has(ag.id) || dissidents.length >= targetCount) return;
    chosenIds.add(ag.id);
    dissidents.push(ag);
  };

  // 1. Prioriza membros do clã rival/perdedor (líder + adultos + parceiros/jovens)
  if (rivalClan) {
    const clanMembers = eligibleAgents
      .filter((a) => a.clanId === rivalClan.id)
      .sort((a, b) => {
        if (a.id === rivalClan.leaderId) return -1;
        if (b.id === rivalClan.leaderId) return 1;
        const aAdult = a.lifeStage === 'adult' ? 1 : 0;
        const bAdult = b.lifeStage === 'adult' ? 1 : 0;
        if (aAdult !== bAdult) return bAdult - aAdult;
        return b.age - a.age;
      });
    for (const m of clanMembers) {
      pushUnique(m);
      if (m.partnerId) {
        const partner = eligibleAgents.find((p) => p.id === m.partnerId);
        pushUnique(partner);
      }
    }
  }

  // 2. Completa até 5–6 dissidentes priorizando adultos ambiciosos/sem-clã/insatisfeitos
  const remaining = eligibleAgents
    .filter((a) => !chosenIds.has(a.id))
    .sort((a, b) => {
      const score = (ag: Agent) =>
        (ag.lifeStage === 'adult' ? 20 : ag.lifeStage === 'youth' ? 8 : 0) +
        (ag.personality === 'Ambicioso' || ag.personality === 'Corajoso' ? 10 : 0) +
        (!ag.clanId ? 8 : 0) +
        Math.max(0, 60 - (ag.moodScore ?? 60)) * 0.2;
      return score(b) - score(a);
    });
  for (const r of remaining) {
    pushUnique(r);
  }

  if (dissidents.length < 5) return null;
  // Garante pelo menos 3 adultos no grupo fundador para a nova vila ser viável
  const adultDissidents = dissidents.filter(
    (a) => a.lifeStage !== 'child' && a.lifeStage !== 'youth'
  );
  if (adultDissidents.length < 2) return null;

  const subRng = createRng(
    ((world.seed || 1) ^ hashStringDeterministic(`${motherVillage.id}:${world.time.totalDays}:${site.chunkKey}`)) >>> 0
  );

  // Escolhe nome único para a nova vila
  const usedNames = new Set(world.villages.map((v) => v.name));
  const villageName =
    SECONDARY_VILLAGE_NAMES.find((n) => !usedNames.has(n)) ??
    `Colônia ${world.villages.length + 1}`;

  const newVillageId = `vil_${world.nextId++}`;
  const newVillage: Village = {
    id: newVillageId,
    name: villageName,
    centerX: site.x,
    centerY: site.y,
    food: 24,
    wood: 22,
    pelts: 0,
    materials: {},
    nextHouseNumber: 1,
    race: motherVillage.race ?? 'human',
    settlementOrigin: 'split',
    parentVillageId: motherVillage.id,
    foundedYear: world.time.year,
    foundedDay: world.time.totalDays,
    influence: 0,
    claimedChunks: [site.chunkKey],
    history: [
      buildLegacyVillageFoundingEntry(
        {
          name: villageName,
          foundedYear: world.time.year,
          settlementOrigin: 'split',
          race: motherVillage.race ?? 'human',
          parentVillageId: motherVillage.id,
        },
        motherVillage.name
      ),
    ],
    council: createDefaultVillageCouncil(world.time.year + 2),
  };

  withBackstageCause(
    'council',
    'village_organic_split',
    {
      villageId: newVillage.id,
      targetId: motherVillage.id,
      summary: `Cisão de ${motherVillage.name}: ${dissidents.length} fundaram ${villageName}`,
      data: { dissidentsCount: dissidents.length, motherVillageId: motherVillage.id },
      time: world.time,
    },
    () => {
      pushVillageHistory(
        motherVillage,
        `Ano ${world.time.year}: Cisão orgânica — ${dissidents.length} dissidentes fundaram ${villageName}.`
      );
    }
  );

  // Libera o chunk da nova vila de reivindicações antigas (se houver)
  for (const existingV of world.villages) {
    if (Array.isArray(existingV.claimedChunks)) {
      existingV.claimedChunks = existingV.claimedChunks.filter((k) => k !== site.chunkKey);
    }
  }

  world.villages.push(newVillage);
  if (newVillage.food > 0) {
    recordLedgerFlow('food', 'created', 'external', 'village_stock', newVillage.food, 'village_split_initial_stock', {
      villageId: newVillage.id,
      time: world.time,
    });
  }
  if (newVillage.wood > 0) {
    recordLedgerFlow('wood', 'created', 'external', 'village_stock', newVillage.wood, 'village_split_initial_stock', {
      villageId: newVillage.id,
      time: world.time,
    });
  }
  if ((newVillage.pelts ?? 0) > 0) {
    recordLedgerFlow('pelts', 'created', 'external', 'village_stock', newVillage.pelts ?? 0, 'village_split_initial_stock', {
      villageId: newVillage.id,
      time: world.time,
    });
  }

  // Ergue fogueira central já acesa e limpa obstáculos naturais no footprint
  clearNaturalObstaclesInFootprint(world, site.x, site.y, 'campfire', newVillage);
  const campfire: Structure = {
    id: `str_${world.nextId++}`,
    kind: 'campfire',
    name: `Fogueira de ${villageName}`,
    villageId: newVillage.id,
    x: site.x,
    y: site.y,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#C25934',
    woodTone: '#8C5B32',
    variant: 0,
  };
  world.structures.push(campfire);

  // Garante descobertas compatíveis (não regride para Era Primitiva se a vila-mãe já passou dela)
  if (!world.discoveries.fire) {
    world.discoveries.fire = true;
    world.discoveries.fireProgress = 100;
  }

  // Transfere os 5–6 dissidentes para a nova vila em posições secas ao redor da fogueira
  for (let i = 0; i < dissidents.length; i++) {
    const ag = dissidents[i];
    const angle = (i / dissidents.length) * Math.PI * 2;
    let px = site.x + Math.cos(angle) * 54;
    let py = site.y + Math.sin(angle) * 44;
    if (isPointInWater(px, py, world.map, 16)) {
      px = site.x;
      py = site.y + 34;
    }
    ag.villageId = newVillage.id;
    ag.homeId = null;
    ag.isInsideHouse = false;
    ag.x = px;
    ag.y = py;
    ag.vx = 0;
    ag.vy = 0;
    ag.targetId = null;
    ag.targetPos = null;
    ag.action = 'wandering';
    ag.actionLabel = `Fundando ${villageName}`;
    ag.councilRole = null;
    ag.militiaRallyBannerId = undefined;
    ag.militiaRallyUntilSec = undefined;
    addDiaryEntry(
      ag,
      world.time,
      `Partiu de ${motherVillage.name} em cisão para fundar ${villageName}.`,
      'milestone'
    );
  }

  // Clã próprio e `clan_banner` na nova vila (`structure.clanId` + `structure.villageId`)
  const dissidentLeader =
    (rivalClan && dissidents.find((d) => d.id === rivalClan.leaderId)) ||
    adultDissidents[0];

  let foundedClan: Clan | null = null;
  const isMotherChiefClan = Boolean(
    rivalClan && motherVillage.council?.chiefClanId === rivalClan.id
  );
  if (rivalClan && !isMotherChiefClan && dissidentLeader && rivalClan.leaderId === dissidentLeader.id) {
    // O clã rival inteiro migra sua sede para a nova vila (nunca migra o chiefClanId da vila-mãe)
    rivalClan.villageId = newVillage.id;
    rivalClan.rivalryScore = 15;
    rivalClan.rivalClanId = null;
    // Remove antigo estandarte na vila-mãe para reconstruí-lo na nova vila
    world.structures = world.structures.filter(
      (s) => !(s.kind === 'clan_banner' && (s.clanId ?? s.villageId) === rivalClan.id)
    );
    // Garante que dissidentes sem clã se unam ao clã fundador da nova vila
    for (const d of dissidents) {
      if (!d.clanId) d.clanId = rivalClan.id;
    }
    // Membros que ficaram para trás na vila-mãe ficam livres de vínculo com o clã migrado
    for (const stayer of world.agents) {
      if (stayer.alive && stayer.villageId === motherVillage.id && stayer.clanId === rivalClan.id) {
        stayer.clanId = null;
      }
    }
    addClanHistoryMilestone(
      rivalClan,
      `Liderou cisão de ${motherVillage.name} e fundou ${villageName} no Ano ${world.time.year}`
    );
    foundedClan = rivalClan;
  } else if (dissidentLeader) {
    // Cria um novo clã dissidente exclusivo da nova vila
    for (const d of dissidents) {
      d.clanId = null;
    }
    foundedClan = foundClan(dissidentLeader, world, subRng, {
      reason: 'rebellion',
      originClan: rivalClan ?? null,
      initialMembers: dissidents.filter((d) => d.id !== dissidentLeader.id),
    });
    if (foundedClan) {
      foundedClan.villageId = newVillage.id;
    }
  }

  // Reduz tensão residual nos clãs que ficaram na vila-mãe
  for (const c of getActiveClans(world, motherVillage.id)) {
    if (c.rivalClanId === foundedClan?.id) {
      c.rivalClanId = null;
      c.rivalryScore = Math.max(0, Math.round((c.rivalryScore ?? 0) * 0.35));
    }
  }

  // Ergue o `clan_banner` da nova vila com `structure.clanId` + `structure.villageId`
  syncClanBanners(world, subRng);

  // Atualiza eventual sucessão no conselho da vila-mãe se Marechal/Tesoureiro tiverem partido na cisão
  handleCouncilSuccessionForVillage(world, motherVillage, undefined, emitEvent);

  // Revela Névoa de Guerra ao redor da nova vila para o observador poder acompanhá-la
  if (!world.fogOfWar) {
    world.fogOfWar = createInitialFog(
      world.map.width * 0.5,
      world.map.height * 0.5,
      undefined,
      world.map
    );
  }
  const fogBytes = getCachedFogBytes(world.fogOfWar);
  if (
    revealFogAroundPosition(
      fogBytes,
      site.x,
      site.y,
      460,
      world.fogOfWar.cols,
      world.fogOfWar.rows,
      world.fogOfWar.cellSize
    )
  ) {
    world.fogOfWar.exploredData = uint8ArrayToBase64(fogBytes);
  }

  const reasonLabel =
    check.reason === 'rivalry'
      ? `após intensa rivalidade dinástica`
      : `diante do crescimento populacional`;

  emitEvent?.(
    'settlement',
    `Cisão Orgânica! ${dissidents.length} dissidentes de ${motherVillage.name} fundaram ${villageName} ${reasonLabel}!`,
    {
      structureId: campfire.id,
      agentId: dissidentLeader?.id,
      x: campfire.x,
      y: campfire.y,
    },
    foundedClan?.crest
  );

  return newVillage;
}

/**
 * Orquestrador diário da Fase 5B (1×/dia, nunca no sub-stepping):
 * 1) Sucessão e eleições autônomas do Conselho por vila (a cada 2–3 anos);
 * 2) Rivalidade entre dinastias da mesma vila;
 * 3) Cisão Orgânica quando elegível (>= 18 hab., teto global 5 vilas).
 */
export function updateCouncilsAndSplitsDaily(
  world: WorldState,
  emitEvent?: CouncilEventEmitter
): void {
  if (!Array.isArray(world.villages) || world.villages.length === 0) return;

  for (const village of world.villages) {
    if (!village.council) {
      village.council = createDefaultVillageCouncil(Math.max(2, world.time.year + 1));
    }

    // 1. Sucessão automática se algum cargo ficou vago
    handleCouncilSuccessionForVillage(world, village, undefined, emitEvent);

    // 2. Eleição automática a cada 2–3 anos (a partir do Ano 2)
    if (world.time.year >= village.council.nextElectionYear) {
      const elected = runVillageCouncilElection(world, village, emitEvent);
      if (!elected) {
        // Sem adultos/clãs suficientes ainda — adia para o próximo ano sem spam
        village.council.nextElectionYear = world.time.year + 1;
      }
    } else {
      syncVillageCouncilRoles(world, village);
    }
  }

  // 3. Rivalidade dinástica diária
  updateClanRivalriesDaily(world);

  // 4. Avalia Cisão Orgânica (no máximo 1 nova vila por dia)
  if (world.villages.length < MAX_WORLD_VILLAGES) {
    for (const village of [...world.villages]) {
      const spawned = tryTriggerOrganicVillageSplit(world, village, emitEvent);
      if (spawned) break;
    }
  }
}

function getVillageDiplomaticPeers(
  world: Pick<WorldState, 'diplomacy'>,
  villageId: string
): Array<{ state: string; trust: number }> {
  if (!world.diplomacy) return [];
  const res: Array<{ state: string; trust: number }> = [];
  for (const rel of Object.values(world.diplomacy)) {
    if (!rel) continue;
    if (rel.villageAId === villageId || rel.villageBId === villageId) {
      res.push({ state: rel.state, trust: rel.trust });
    }
  }
  return res;
}

function adjustBidirectionalAffinity(a: Agent, b: Agent, delta: number): void {
  const applyOne = (src: Agent, dst: Agent) => {
    const existing = src.relationships[dst.id];
    const nextAffinity = Math.max(-100, Math.min(100, (existing?.affinity ?? 0) + delta));
    src.relationships[dst.id] = {
      targetId: dst.id,
      affinity: nextAffinity,
      relation: existing?.relation ?? 'stranger',
      ...(existing?.lastFriction ? { lastFriction: existing.lastFriction } : {}),
    };
  };
  applyOne(a, b);
  applyOne(b, a);
}

function resolveDoctrinalClashProposal(
  aspect: LostGodAspect,
  currentFocus: CouncilRulingFocus,
  opts: {
    isAtWar: boolean;
    isSevereWinter: boolean;
    foodCritical: boolean;
    alivePop: number;
    hasRivalryOrThreat: boolean;
    altRoll: number;
  }
): { requestedFocus: CouncilRulingFocus; reason: string } | null {
  // Trava de bom senso: nunca pressiona contra Defesa em guerra ativa ou inverno severo
  if (currentFocus === 'defense' && (opts.isAtWar || opts.isSevereWinter)) {
    return null;
  }

  switch (aspect) {
    case 'light':
      if (currentFocus === 'expansion') {
        const wantTrade = !opts.isAtWar && !opts.isSevereWinter && opts.altRoll < 45;
        return {
          requestedFocus: wantTrade ? 'trade' : 'balanced',
          reason: wantTrade
            ? 'A Luz pediu comércio pacífico em vez de expansão'
            : 'A Luz contestou a expansão e pediu equilíbrio',
        };
      }
      return null;
    case 'flame':
      if (currentFocus === 'balanced' && opts.hasRivalryOrThreat) {
        const allowExpansion =
          !opts.foodCritical && !opts.isSevereWinter && opts.alivePop >= 8 && opts.altRoll < 35;
        return {
          requestedFocus: allowExpansion ? 'expansion' : 'defense',
          reason: allowExpansion
            ? 'A Chama exigiu expansão firme frente aos rivais'
            : 'A Chama cobrou defesa diante de ameaças e rivais',
        };
      }
      return null;
    case 'nature':
      if (currentFocus === 'expansion') {
        const wantDefense = opts.hasRivalryOrThreat && opts.altRoll < 45;
        return {
          requestedFocus: wantDefense ? 'defense' : 'balanced',
          reason: wantDefense
            ? 'A Natureza contestou expansão e pediu defesa da terra'
            : 'A Natureza rejeitou expansão predatória por equilíbrio',
        };
      }
      return null;
    case 'shadow':
      if (currentFocus === 'expansion') {
        const wantDefense = opts.hasRivalryOrThreat || opts.isAtWar || opts.altRoll < 60;
        return {
          requestedFocus: wantDefense ? 'defense' : 'balanced',
          reason: wantDefense
            ? 'A Sombra alertou contra expansão aberta e pediu defesa'
            : 'A Sombra condenou a exposição e pediu equilíbrio',
        };
      }
      if (currentFocus === 'trade' && opts.hasRivalryOrThreat) {
        return {
          requestedFocus: 'defense',
          reason: 'A Sombra alertou contra rotas expostas com rivais',
        };
      }
      return null;
    default:
      return null;
  }
}

export interface FaithClashOutcome {
  villageId: string;
  outcome: 'yielded' | 'resisted';
  dispute: CouncilFaithDispute;
}

/**
 * Fase 8A / Cut 1 (`v0.38.0`): Avalia diariamente choques de rumo entre o Profeta vivo
 * e o Conselho constituído de cada vila (100% determinístico, ZERO RNG global, sem poluir
 * a Crônica Global com marcos `isMilestone: true`).
 */
export function evaluateProphetCouncilClashesDaily(
  world: WorldState,
  _emitEvent?: CouncilEventEmitter
): FaithClashOutcome[] {
  if (!Array.isArray(world.villages) || world.villages.length === 0) return [];
  const results: FaithClashOutcome[] = [];
  const totalDays = world.time.totalDays;
  const isSevereWinter = world.time.season === 'Inverno';

  for (const village of world.villages) {
    const council = village.council;
    if (!council || !council.chiefAgentId) continue;

    const prophet = world.agents.find(
      (a) => a.alive && a.species === 'human' && a.villageId === village.id && isSacredProphet(a)
    );
    if (!prophet || !prophet.prophet) continue;

    const chief = world.agents.find(
      (a) =>
        a.id === council.chiefAgentId &&
        a.alive &&
        a.species === 'human' &&
        a.villageId === village.id &&
        !isSacredProphet(a)
    );
    if (!chief) continue;

    if (!village.primaryFaith) {
      village.primaryFaith = prophet.prophet.aspect;
    }
    const aspect = getVillageAnchoredFaith(world, village) ?? prophet.prophet.aspect;

    // v0.39.0 / v0.40.1: Verifica incidentes sagrados pendentes ANTES do cooldown rotineiro (5–7d)
    // para que profanação / Terra Santa furem o cooldown e preservem pendingSacredReason/VillageId até a diplomacia consumir.
    let pendingRel: NonNullable<WorldState['diplomacy']>[string] | null = null;
    if (world.diplomacy) {
      for (const rel of Object.values(world.diplomacy)) {
        if (!rel.pendingSacredCouncilReview) continue;
        if (rel.villageAId !== village.id && rel.villageBId !== village.id) continue;
        if (rel.pendingSacredVillageId && rel.pendingSacredVillageId !== village.id) continue;
        pendingRel = rel;
        break;
      }
    }

    // Cooldown determinístico de 5–7 dias por vila (incidentes sagrados pendentes furam o cooldown rotineiro)
    const cooldownHash = hashStringDeterministic(`${world.seed}:${village.id}:faithCd:${council.lastFaithClashDay ?? 0}`);
    const cooldownDays =
      FAITH_CLASH_MIN_COOLDOWN_DAYS +
      (cooldownHash % (FAITH_CLASH_MAX_COOLDOWN_DAYS - FAITH_CLASH_MIN_COOLDOWN_DAYS + 1));
    if (
      !pendingRel?.pendingSacredCouncilReview &&
      council.lastFaithClashDay !== undefined &&
      totalDays - council.lastFaithClashDay < cooldownDays
    ) {
      continue;
    }

    const aliveVillageHumans = world.agents.filter(
      (a) => a.alive && a.species === 'human' && a.villageId === village.id
    );
    const alivePop = aliveVillageHumans.length;
    const foodCritical = village.food < Math.max(12, alivePop * 1.5) || alivePop <= 5;
    const peers = getVillageDiplomaticPeers(world, village.id);
    const isAtWar = peers.some((p) => p.state === 'war');
    const villageClans = getActiveClans(world, village.id);
    const hasRivalryOrThreat =
      isAtWar ||
      world.activeGoblinRaid?.targetVillageId === village.id ||
      Boolean(world.activeBossThreat && world.activeBossThreat.state !== 'defeated') ||
      villageClans.some((c) => (c.rivalryScore ?? 0) >= 30) ||
      peers.some((p) => p.trust <= -20);

    const clashSeed = hashStringDeterministic(`${world.seed}:${village.id}:faith:${totalDays}`);
    const altRoll = clashSeed % 100;
    let proposal: { requestedFocus: CouncilRulingFocus; reason: string } | null = null;
    if (pendingRel?.pendingSacredReason) {
      const targetFocus: CouncilRulingFocus =
        pendingRel.pendingSacredReason === 'zeal'
          ? isSevereWinter || foodCritical
            ? 'defense'
            : 'expansion'
          : council.rulingFocus === 'defense'
            ? isSevereWinter || isAtWar
              ? 'defense'
              : 'expansion'
            : 'defense';
      if (targetFocus !== council.rulingFocus) {
        proposal = {
          requestedFocus: targetFocus,
          reason:
            pendingRel.pendingSacredReason === 'desecration'
              ? 'Reação à profanação sagrada'
              : pendingRel.pendingSacredReason === 'sacred_land'
                ? 'Disputa pela Terra Santa'
                : 'Zelo doutrinário da fé',
        };
      }
      // Limpa apenas a revisão do Conselho; preserva pendingSacredReason/pendingSacredVillageId
      // para que updateDiplomacyDaily leia o gatilho de Guerra Santa no mesmo dia.
      delete pendingRel.pendingSacredCouncilReview;
    }
    if (!proposal) {
      proposal = resolveDoctrinalClashProposal(aspect, council.rulingFocus, {
        isAtWar,
        isSevereWinter,
        foodCritical,
        alivePop,
        hasRivalryOrThreat,
        altRoll,
      });
    }
    if (!proposal || proposal.requestedFocus === council.rulingFocus) continue;

    // Decide ceder vs. resistir via sub-RNG determinístico (zero RNG global)
    const outcomeRoll = (hashStringDeterministic(`${world.seed}:${village.id}:faithOut:${totalDays}`) % 100);
    const chiefAffinity = chief.relationships[prophet.id]?.affinity ?? 0;
    const prevTension = Math.max(0, Math.min(MAX_COUNCIL_FAITH_TENSION, Math.floor(council.faithTension ?? 0)));
    let resistChance = 54;
    if (chief.personality === 'Ambicioso') resistChance += 18;
    else if (chief.personality === 'Corajoso') resistChance += 8;
    else if (chief.personality === 'Pacífico' || chief.personality === 'Cauteloso') resistChance -= 18;
    else if (chief.personality === 'Sociável') resistChance -= 8;
    if (chiefAffinity >= 30) resistChance -= 20;
    else if (chiefAffinity <= -15) resistChance += 16;
    if (prophet.acquiredTraits.includes('Devoto')) resistChance -= 8;
    if (prophet.stats.cor >= 8) resistChance -= 6;
    resistChance -= prevTension * 10;
    resistChance = Math.max(15, Math.min(88, resistChance));

    const outcome: 'yielded' | 'resisted' = outcomeRoll < resistChance ? 'resisted' : 'yielded';
    const focusBefore = council.rulingFocus;
    const focusAfter = outcome === 'yielded' ? proposal.requestedFocus : focusBefore;
    const trimmedReason = proposal.reason.slice(0, 96);
    const meta = LOST_GOD_STATUE_CATALOG[aspect];

    if (outcome === 'yielded') {
      council.rulingFocus = proposal.requestedFocus;
      const nextTension = Math.max(0, prevTension - 1);
      council.faithTension = nextTension > 0 ? nextTension : undefined;
      addMoodMemory(prophet, 'miracle_awe', totalDays, {
        label: 'Conselho ouviu a fé',
        delta: 3,
        durationDays: 2,
      });
    } else {
      const nextTension = Math.min(MAX_COUNCIL_FAITH_TENSION, prevTension + 1);
      council.faithTension = nextTension;
      adjustBidirectionalAffinity(prophet, chief, -12);
      addMoodMemory(prophet, 'social_friction', totalDays, {
        label: 'Atrito com o Conselho',
        delta: -4,
        durationDays: 2,
      });
      // Impacta até 3 discípulos fiéis (Devoto ou afinidade >= 35 com o Profeta)
      const disciples = aliveVillageHumans
        .filter(
          (a) =>
            a.id !== prophet.id &&
            a.id !== chief.id &&
            (a.acquiredTraits.includes('Devoto') ||
              (a.relationships[prophet.id]?.affinity ?? 0) >= 35)
        )
        .slice(0, 3);
      for (const disc of disciples) {
        addMoodMemory(disc, 'social_friction', totalDays, {
          label: 'Atrito com o Conselho',
          delta: -4,
          durationDays: 2,
        });
      }
    }

    const dispute: CouncilFaithDispute = {
      day: totalDays,
      aspect,
      prophetName: prophet.name.slice(0, 32),
      requestedFocus: proposal.requestedFocus,
      councilFocusBefore: focusBefore,
      councilFocusAfter: focusAfter,
      outcome,
      reason: trimmedReason,
    };
    council.lastFaithClashDay = totalDays;
    council.lastFaithDispute = dispute;

    const reqLabel = getVillageCouncilFocusLabel(proposal.requestedFocus);
    const historyLine =
      outcome === 'yielded'
        ? `Dia ${totalDays}: ${prophet.name} (${meta.aspectLabel}) pediu ${reqLabel}; Conselho cedeu.`
        : `Dia ${totalDays}: ${prophet.name} (${meta.aspectLabel}) pediu ${reqLabel}; Conselho resistiu (${council.faithTension}/3).`;
    pushVillageHistory(village, historyLine.slice(0, 115));

    addWorldRumor(
      world,
      'general',
      outcome === 'yielded'
        ? `${chief.name} acatou ${prophet.name} e ajustou ${village.name} para ${reqLabel}.`
        : `${chief.name} resistiu ao apelo de ${prophet.name} pela fé da ${meta.aspectLabel}.`,
      { ttlDays: 2, witnessIds: [prophet.id, chief.id] }
    );

    results.push({ villageId: village.id, outcome, dispute });
  }

  return results;
}

/**
 * v0.40.0: Derruba o Conselho da vila zerando os 3 assentos e `agent.councilRole` em todos
 * os moradores; opcionalmente convoca nova eleição imediata (respeitando adultos >= 4 sem clãs).
 */
export function overthrowVillageCouncil(
  world: WorldState,
  village: Village,
  reelect = false
): { ok: boolean; reelected: boolean; message: string } {
  const council = village.council ?? createDefaultVillageCouncil(world.time.year + 2);
  council.chiefAgentId = null;
  council.marshalAgentId = null;
  council.treasurerAgentId = null;
  council.chiefClanId = null;
  village.council = council;

  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (a.villageId === village.id && a.councilRole) {
      a.councilRole = null;
    }
  }

  let reelected = false;
  if (reelect) {
    const nextCouncil = runVillageCouncilElection(world, village);
    reelected = Boolean(nextCouncil?.chiefAgentId);
  }
  pushVillageHistory(
    village,
    reelected
      ? `Ano ${world.time.year}: Conselho derrubado e renovado por decreto.`
      : `Ano ${world.time.year}: Conselho da vila foi derrubado.`
  );
  return {
    ok: true,
    reelected,
    message: reelected
      ? `Conselho de ${village.name} derrubado e novas lideranças eleitas.`
      : `Conselho de ${village.name} derrubado (assentos vagos).`,
  };
}

/**
 * v0.40.0: Dispara imediatamente um Choque de Rumo entre Profeta vivo e Chefe do Conselho
 * sem criar relação diplomática fictícia.
 */
export function triggerImmediateCouncilClash(
  world: WorldState,
  village: Village,
  requestedFocus?: CouncilRulingFocus
): { ok: boolean; dispute?: CouncilFaithDispute; message: string } {
  const council = village.council;
  if (!council || !council.chiefAgentId) {
    return { ok: false, message: `${village.name} não possui Conselho constituído.` };
  }
  const prophet = world.agents.find(
    (a) => a.alive && a.species === 'human' && a.villageId === village.id && isSacredProphet(a)
  );
  if (!prophet?.prophet) {
    return { ok: false, message: `${village.name} não possui Profeta vivo para confrontar o Conselho.` };
  }
  const chief = world.agents.find(
    (a) =>
      a.id === council.chiefAgentId &&
      a.alive &&
      a.species === 'human' &&
      a.villageId === village.id &&
      !isSacredProphet(a)
  );
  if (!chief) {
    return { ok: false, message: `${village.name} não possui Chefe do Conselho ativo.` };
  }

  const aspect = getVillageAnchoredFaith(world, village) ?? prophet.prophet.aspect;
  const focusBefore = council.rulingFocus;
  const targetFocus: CouncilRulingFocus =
    requestedFocus && requestedFocus !== focusBefore
      ? requestedFocus
      : focusBefore === 'defense'
        ? 'expansion'
        : 'defense';
  const nextTension = Math.min(MAX_COUNCIL_FAITH_TENSION, (council.faithTension ?? 0) + 1);
  council.faithTension = nextTension;
  council.lastFaithClashDay = world.time.totalDays;
  const dispute: CouncilFaithDispute = {
    day: world.time.totalDays,
    aspect,
    prophetName: prophet.name.slice(0, 32),
    requestedFocus: targetFocus,
    councilFocusBefore: focusBefore,
    councilFocusAfter: focusBefore,
    outcome: 'resisted',
    reason: 'Decreto divino inflamou o choque de rumo',
  };
  council.lastFaithDispute = dispute;
  pushVillageHistory(
    village,
    `Dia ${world.time.totalDays}: Choque de rumo entre ${prophet.name} e Conselho (${nextTension}/3).`.slice(0, 115)
  );
  return {
    ok: true,
    dispute,
    message: `Choque de rumo instaurado em ${village.name} (tensão ${nextTension}/${MAX_COUNCIL_FAITH_TENSION}).`,
  };
}
