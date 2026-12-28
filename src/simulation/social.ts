import type {
  Agent,
  BanditCamp,
  BasePersonality,
  FrictionCode,
  RelationshipEntry,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import { recordLedgerFlow, withBackstageCause } from './backstageHistory';
import {
  applyAgentHpDelta,
  getStatModifier,
  pushCombatTextCue,
  pushVisualEffectCue,
} from './combat';
import {
  addClanHistoryMilestone,
  adjustClanRelation,
  applyIntraClanAmbitionFriction,
  getClanById,
  handleClanSuccession,
  inheritChildClan,
  resolveCoupleClanMerge,
  type ClanEventEmitter,
} from './clans';
import { handleCouncilMemberDeath } from './council';
import { addAcquiredTrait, addDiaryEntry, hasInnateTrait } from './traits';
import { addMoodMemory } from './mood';
import { notifyProtagonistEvent } from './protagonists';
import { createNewbornAgent, getAgentVillage, getHouseDoorPosition } from './villages';
import {
  detachAgentFromParty,
  handleGuildPartyMemberLoss,
  resolveEquipmentInheritance,
  settleHuntQuestsOnAgentDeath,
} from './guild';
import {
  creditNemesisHumanKill,
  grantNemesisKillRewards,
  hasNemesisRareOrBetterCarriedItem,
} from './nemesis';
import { recordDeceasedInMemorial } from './settlement6A';
import { areVillagesAllied, areVillagesAtWar, getOrCreateDiplomaticRelation } from './diplomacy';
import { getAgentRace } from './races';
import { addWorldRumor } from './dialogue';
import { createDailyLifeRng, recordBondMemory, triggerVillageRite } from './lifeMilestones';
import {
  BANDIT_MAX_PER_CAMP,
  MAX_BANDIT_CAMPS,
  foundBanditCamp,
  getActiveBanditCamps,
  getBanditsOfCamp,
} from './bandits';
import { handleProphetLoss, isSacredProphet } from './lostGod';
import { dropNpcPreservedValuablesOnDeath, spawnLootPouch } from './monsters';

export const FRIEND_AFFINITY_THRESHOLD = 28;
export const PARTNER_AFFINITY_THRESHOLD = 44;
export const RIVAL_AFFINITY_THRESHOLD = -24;

export const CONFLICT_MIN_DAY = 10;
export const CONFLICT_ARGUMENT_THRESHOLD = -20;
export const CONFLICT_BRAWL_THRESHOLD = -45;
export const CONFLICT_SABOTAGE_THRESHOLD = -68;
export const CONFLICT_EXILE_THRESHOLD = -85;
export const CONFLICT_MIN_VILLAGE_ADULTS_FOR_EXILE = 8;
export const CONFLICT_PAIR_COOLDOWN_DAYS = 2;

export const FRICTION_LABELS: Record<FrictionCode, string> = {
  argument: 'Discussão acalorada',
  brawl: 'Briga física',
  sabotage: 'Sabotagem / traição',
  duel: 'Duelo na vila',
  exile: 'Exílio para os bandidos',
  theft: 'Furto / desconfiança',
  rivalry: 'Rivalidade aberta',
  trait_clash: 'Choque de valores',
  culture_clash: 'Atrito cultural',
  ambition_clash: 'Disputa de ambição',
};

export function getFrictionLabel(code: FrictionCode): string {
  return FRICTION_LABELS[code] ?? 'Desentendimento';
}

export type ConflictEscalationStep = 'none' | 'argument' | 'brawl' | 'sabotage' | 'duel' | 'exile';

const conflictCooldownByWorld = new WeakMap<WorldState, Map<string, number>>();

function getCanonicalPairKey(idA: string, idB: string): string {
  return idA < idB ? `${idA}|${idB}` : `${idB}|${idA}`;
}

function getConflictCooldownUntilDay(world: WorldState, idA: string, idB: string): number {
  const map = conflictCooldownByWorld.get(world);
  if (!map) return -1;
  return map.get(getCanonicalPairKey(idA, idB)) ?? -1;
}

function setConflictCooldownUntilDay(
  world: WorldState,
  idA: string,
  idB: string,
  untilDay: number
): void {
  let map = conflictCooldownByWorld.get(world);
  if (!map) {
    map = new Map<string, number>();
    conflictCooldownByWorld.set(world, map);
  }
  map.set(getCanonicalPairKey(idA, idB), untilDay);
}

function recordLastFriction(
  entry: RelationshipEntry,
  code: FrictionCode,
  day: number,
  force = false
): void {
  if (!force && entry.lastFriction) {
    if (entry.lastFriction.code === code && day - entry.lastFriction.day < 2) {
      return;
    }
    const severity: Record<FrictionCode, number> = {
      trait_clash: 1,
      culture_clash: 1,
      ambition_clash: 1,
      rivalry: 2,
      theft: 2,
      argument: 3,
      brawl: 4,
      sabotage: 5,
      duel: 6,
      exile: 7,
    };
    if (
      day - entry.lastFriction.day < 3 &&
      (severity[code] ?? 0) < (severity[entry.lastFriction.code] ?? 0)
    ) {
      return;
    }
  }
  entry.lastFriction = { code, day };
}

// Referência em segundos simulados por dia (espelha SECONDS_PER_DAY = 150 em engine.ts)
const SECONDS_PER_DAY_SOCIAL = 150;
export const FERTILITY_COOLDOWN_DAYS_MIN = 12;
export const FERTILITY_COOLDOWN_DAYS_MAX = 16;

const PERSONALITY_SYNERGY: Record<BasePersonality, BasePersonality[]> = {
  Corajoso: ['Ambicioso', 'Sociável', 'Corajoso'],
  Cauteloso: ['Pacífico', 'Curioso', 'Cauteloso'],
  Curioso: ['Sociável', 'Cauteloso', 'Ambicioso'],
  Sociável: ['Pacífico', 'Curioso', 'Corajoso', 'Sociável'],
  Ambicioso: ['Corajoso', 'Curioso'],
  Pacífico: ['Sociável', 'Cauteloso', 'Pacífico'],
};

export function areCloseKin(a: Agent, b: Agent): boolean {
  if (a.id === b.id) return true;
  if (a.parents && (a.parents[0] === b.id || a.parents[1] === b.id)) return true;
  if (b.parents && (b.parents[0] === a.id || b.parents[1] === a.id)) return true;
  if (a.childrenIds.includes(b.id) || b.childrenIds.includes(a.id)) return true;
  if (
    a.parents &&
    b.parents &&
    (a.parents[0] === b.parents[0] ||
      a.parents[0] === b.parents[1] ||
      a.parents[1] === b.parents[0] ||
      a.parents[1] === b.parents[1])
  ) {
    return true;
  }
  return false;
}

export function computeCompatibilityFactor(a: Agent, b: Agent, world?: WorldState): number {
  let factor = 1.0;

  if (PERSONALITY_SYNERGY[a.personality].includes(b.personality)) {
    factor += 0.35;
  }

  if (a.personality === 'Sociável' || b.personality === 'Sociável') {
    factor += 0.25;
  }

  // Conflito clássico de valores: Generoso vs Ganancioso gera atrito real
  const generousVsGreedy =
    (hasInnateTrait(a, 'Generoso') && hasInnateTrait(b, 'Ganancioso')) ||
    (hasInnateTrait(a, 'Ganancioso') && hasInnateTrait(b, 'Generoso'));

  if (generousVsGreedy) {
    return -0.75;
  }

  // Trabalhador vs Preguiçoso gera leve atrito quando trabalham juntos
  const workClash =
    (hasInnateTrait(a, 'Trabalhador') && hasInnateTrait(b, 'Preguiçoso')) ||
    (hasInnateTrait(a, 'Preguiçoso') && hasInnateTrait(b, 'Trabalhador'));

  if (workClash) {
    factor -= 0.45;
  }

  // Convivência inter-racial orgânica: pode gerar tanto grandes amizades quanto rivalidades culturais leves
  if (getAgentRace(a) !== getAgentRace(b)) {
    const sameParty = Boolean(a.partyId && b.partyId && a.partyId === b.partyId);
    const vA = a.isUnsettled ? undefined : (a.villageId || world?.villages[0]?.id);
    const vB = b.isUnsettled ? undefined : (b.villageId || world?.villages[0]?.id);
    const allied = Boolean(world && vA && vB && (vA === vB || areVillagesAllied(world, vA, vB)));
    const trust =
      world && vA && vB && vA !== vB ? getOrCreateDiplomaticRelation(world, vA, vB).trust : 0;

    if (
      (a.personality === 'Cauteloso' && b.personality === 'Ambicioso') ||
      (a.personality === 'Ambicioso' && b.personality === 'Cauteloso') ||
      trust < -12
    ) {
      factor = Math.min(factor, -0.5);
    } else if (sameParty || allied || trust >= 20) {
      factor += 0.2;
    } else {
      factor -= 0.15;
    }
  }

  return factor;
}

function getOrCreateRelation(agent: Agent, targetId: string): RelationshipEntry {
  let entry = agent.relationships[targetId];
  if (!entry) {
    entry = { targetId, affinity: 0, relation: 'stranger' };
    agent.relationships[targetId] = entry;
  }
  return entry;
}

/**
 * Ajusta afinidade mútua entre dois habitantes e promove Amizade ou Rivalidade
 * organicamente, com registro no Diário Vivo.
 */
export function adjustAffinity(
  a: Agent,
  b: Agent,
  baseDelta: number,
  world: WorldState,
  context: 'campfire' | 'work' | 'childhood' | 'heal' | 'divine' = 'work'
): number {
  if (a.id === b.id || !a.alive || !b.alive) return 0;
  if (a.species !== b.species) return 0;

  const compat = computeCompatibilityFactor(a, b, world);
  // Cura e Sussurro Divino sempre geram aproximação positiva mesmo entre opostos
  const effectiveDelta =
    context === 'heal'
      ? Math.abs(baseDelta) * 1.4
      : context === 'divine'
        ? Math.abs(baseDelta) * (compat < 0 ? 0.55 : Math.max(0.55, compat))
        : baseDelta * (compat < 0 && context !== 'childhood' ? compat : Math.max(0.35, compat));

  const relA = getOrCreateRelation(a, b.id);
  const relB = getOrCreateRelation(b, a.id);

  const prevA = relA.relation;
  const prevB = relB.relation;

  relA.affinity = Math.max(-100, Math.min(100, relA.affinity + effectiveDelta));
  relB.affinity = Math.max(-100, Math.min(100, relB.affinity + effectiveDelta));

  if (effectiveDelta < -0.15) {
    const generousVsGreedy =
      (hasInnateTrait(a, 'Generoso') && hasInnateTrait(b, 'Ganancioso')) ||
      (hasInnateTrait(a, 'Ganancioso') && hasInnateTrait(b, 'Generoso'));
    const workClash =
      (hasInnateTrait(a, 'Trabalhador') && hasInnateTrait(b, 'Preguiçoso')) ||
      (hasInnateTrait(a, 'Preguiçoso') && hasInnateTrait(b, 'Trabalhador'));
    const frictionCode: FrictionCode =
      generousVsGreedy || workClash
        ? 'trait_clash'
        : getAgentRace(a) !== getAgentRace(b)
          ? 'culture_clash'
          : 'rivalry';
    recordLastFriction(relA, frictionCode, world.time.totalDays);
    recordLastFriction(relB, frictionCode, world.time.totalDays);
  }

  const updateLabel = (entry: RelationshipEntry, owner: Agent, other: Agent, prev: RelationshipEntry['relation']) => {
    if (owner.partnerId === other.id) {
      entry.relation = 'partner';
      return;
    }
    if (entry.affinity >= FRIEND_AFFINITY_THRESHOLD) {
      entry.relation = 'friend';
      if (prev !== 'friend' && !areCloseKin(owner, other)) {
        withBackstageCause(
          'social',
          'relation_became_friend',
          {
            actorId: owner.id,
            targetId: other.id,
            villageId: owner.villageId,
            summary: `${owner.name} e ${other.name} tornaram-se amigos`,
            data: { context, affinity: Math.round(entry.affinity) },
            time: world.time,
          },
          () => {
            addDiaryEntry(
              owner,
              world.time,
              `Tornou-se grande amigo de ${other.name} após muitas conversas e jornadas juntos.`,
              'social'
            );
            recordBondMemory(owner, other.id, 'long_talk', world.time.totalDays);
          }
        );
      }
    } else if (entry.affinity <= RIVAL_AFFINITY_THRESHOLD) {
      entry.relation = 'rival';
      if (prev !== 'rival' && !areCloseKin(owner, other)) {
        withBackstageCause(
          'social',
          'relation_became_rival',
          {
            actorId: owner.id,
            targetId: other.id,
            villageId: owner.villageId,
            summary: `${owner.name} e ${other.name} tornaram-se rivais`,
            data: { context, affinity: Math.round(entry.affinity) },
            time: world.time,
          },
          () => {
            addDiaryEntry(
              owner,
              world.time,
              `Teve desentendimentos sérios com ${other.name}, nascendo uma rivalidade.`,
              'social'
            );
          }
        );
        recordBondMemory(owner, other.id, 'rivalry', world.time.totalDays);
        recordLastFriction(entry, entry.lastFriction?.code ?? 'rivalry', world.time.totalDays);
      }
    } else if (entry.relation !== 'partner') {
      // Histerese leve para evitar oscilação friend/rival ↔ stranger perto da fronteira
      if (prev === 'friend' && entry.affinity >= 14) {
        entry.relation = 'friend';
      } else if (prev === 'rival' && entry.affinity <= -10) {
        entry.relation = 'rival';
      } else {
        entry.relation = 'stranger';
      }
    }
  };

  updateLabel(relA, a, b, prevA);
  updateLabel(relB, b, a, prevB);

  return effectiveDelta;
}

/**
 * Trava anti-extinção para exílio social virando bandido:
 * - Nunca exila crianças, jovens ou idosos.
 * - Nunca exila protagonistas.
 * - Exige >= 8 adultos vivos na vila de origem.
 */
export function canExileAgentToBandit(agent: Agent, world: WorldState): boolean {
  if (!agent.alive || agent.species !== 'human') return false;
  if (agent.lifeStage !== 'adult') return false;
  if (agent.isProtagonist || (world.protagonistIds ?? []).includes(agent.id)) return false;
  if (isSacredProphet(agent)) return false;
  if (agent.captiveInStructureId || agent.inDungeonId) return false;

  if (agent.isUnsettled || agent.villageId === '') return false;
  const villageId = agent.villageId || world.villages[0]?.id;
  if (!villageId) return false;
  let adultCount = 0;
  for (let i = 0; i < world.agents.length; i++) {
    const other = world.agents[i];
    if (
      other.alive &&
      other.species === 'human' &&
      !other.isUnsettled &&
      other.lifeStage === 'adult' &&
      (other.villageId || world.villages[0]?.id) === villageId
    ) {
      adultCount++;
      if (adultCount >= CONFLICT_MIN_VILLAGE_ADULTS_FOR_EXILE) return true;
    }
  }
  return false;
}

function findOrCreateExileBanditCamp(
  world: WorldState,
  subRng: () => number
): BanditCamp | null {
  const activeCamps = getActiveBanditCamps(world);
  for (const camp of activeCamps) {
    if (getBanditsOfCamp(world, camp.id, true).length < BANDIT_MAX_PER_CAMP) {
      return camp;
    }
  }
  if (activeCamps.length >= MAX_BANDIT_CAMPS) {
    return null;
  }
  return foundBanditCamp(world, subRng);
}

/**
 * Converte um humano adulto elegível em bandido exilado, limpando vínculos civis,
 * liderança de clã, conselho, guilda e torres. Respeita `canExileAgentToBandit`.
 */
export function exileAgentToBanditCamp(
  loser: Agent,
  world: WorldState,
  subRng: () => number,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void,
  options?: {
    rivalClanId?: string | null;
    reasonText?: string;
    thoughtText?: string;
  }
): BanditCamp | null {
  if (!canExileAgentToBandit(loser, world)) return null;
  const camp = findOrCreateExileBanditCamp(world, subRng);
  if (!camp) return null;

  const village = getAgentVillage(world, loser);
  const prevVillageName = village?.name ?? 'a aldeia';
  const exileAngle = subRng() * Math.PI * 2;
  const exileX = Math.round(camp.centerX + Math.cos(exileAngle) * 52);
  const exileY = Math.round(camp.centerY + Math.sin(exileAngle) * 38);

  const prevLoserClan = loser.clanId;
  if (loser.partnerId) {
    const exPartner = world.agents.find((p) => p.id === loser.partnerId);
    if (exPartner && exPartner.partnerId === loser.id) {
      exPartner.partnerId = null;
    }
    loser.partnerId = null;
  }
  return withBackstageCause(
    'social',
    'agent_exiled_to_bandits',
    {
      actorId: loser.id,
      campId: camp.id,
      villageId: village?.id,
      summary: `${loser.name} exilado de ${prevVillageName} para ${camp.name}`,
      data: { reason: options?.reasonText },
      time: world.time,
    },
    () => {
      handleClanSuccession(loser, world, emitEvent);
      handleCouncilMemberDeath(loser, world, emitEvent);

  if (Array.isArray(world.adventurerParties)) {
    for (const party of world.adventurerParties) {
      if (party.memberIds.includes(loser.id)) {
        party.memberIds = party.memberIds.filter((id) => id !== loser.id);
      }
    }
  }
  handleGuildPartyMemberLoss(world, loser.id, 'exílio', emitEvent);
  if (Array.isArray(world.structures)) {
    for (const st of world.structures) {
      if (st.kind === 'watchtower_wood' && st.assignedWatcherId === loser.id) {
        st.assignedWatcherId = null;
      }
    }
  }

  loser.species = 'bandit';
  loser.banditCampId = camp.id;
  loser.banditRole = 'raider';
  loser.banditState = 'patrolling';
  loser.villageId = camp.id;
  loser.homeId = camp.tentIds[0] ?? null;
  loser.clanId = null;
  loser.partyId = null;
  loser.councilRole = null;
  loser.vendettaMission = undefined;
  loser.diplomaticMission = undefined;
  loser.isInsideHouse = false;
  loser.activeCamp = null;
  loser.x = exileX;
  loser.y = exileY;
  loser.vx = 0;
  loser.vy = 0;
  loser.targetId = null;
  loser.targetPos = null;
  loser.action = 'wandering';
  loser.actionLabel = options?.reasonText ?? 'Exilado — bando de salteadores';
  loser.thought = options?.thoughtText ?? `Nunca mais volto para ${prevVillageName}...`;

      if (options?.rivalClanId && prevLoserClan && options.rivalClanId !== prevLoserClan) {
        adjustClanRelation(world, options.rivalClanId, prevLoserClan, -24, 'exile');
      }
      return camp;
    }
  );
}

/**
 * Escada orgânica de conflito social em 4 degraus pós-Dia 10, usando sub-RNG isolado e cooldown em WeakMap:
 * 1. <= -20: Discussão (`argument`)
 * 2. <= -45: Briga física não-letal (`brawl`, piso >= 25% HP)
 * 3. <= -68: Traição / sabotagem (`sabotage`)
 * 4. <= -85: Duelo (`duel`) e exílio virando Bandido (`exile`) com travas anti-extinção e limite MAX_BANDIT_CAMPS.
 */
export function evaluateConflictEscalation(
  a: Agent,
  b: Agent,
  world: WorldState,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void,
  options?: { bypassCooldown?: boolean }
): ConflictEscalationStep {
  if (world.time.totalDays < CONFLICT_MIN_DAY) return 'none';
  if (a.id === b.id || !a.alive || !b.alive) return 'none';
  if (a.species !== 'human' || b.species !== 'human') return 'none';
  if (a.partnerId === b.id || areCloseKin(a, b)) return 'none';
  if (a.lifeStage === 'child' || b.lifeStage === 'child') return 'none';
  if (a.unconscious || b.unconscious || a.captiveInStructureId || b.captiveInStructureId) {
    return 'none';
  }
  if (a.inDungeonId || b.inDungeonId || a.diplomaticMission || b.diplomaticMission) {
    return 'none';
  }

  const today = world.time.totalDays;
  if (!options?.bypassCooldown && getConflictCooldownUntilDay(world, a.id, b.id) > today) {
    return 'none';
  }

  const relA = a.relationships[b.id];
  const relB = b.relationships[a.id];
  if (!relA && !relB) return 'none';

  const affinity = Math.min(relA?.affinity ?? 0, relB?.affinity ?? 0);
  if (affinity > CONFLICT_ARGUMENT_THRESHOLD) return 'none';

  const pairKey = getCanonicalPairKey(a.id, b.id);
  const subRng = createDailyLifeRng(world, pairKey, Math.round(Math.abs(affinity)) + 701);
  const village = getAgentVillage(world, a) ?? getAgentVillage(world, b);
  const entryA = getOrCreateRelation(a, b.id);
  const entryB = getOrCreateRelation(b, a.id);

  setConflictCooldownUntilDay(world, a.id, b.id, today + CONFLICT_PAIR_COOLDOWN_DAYS);

  // Degrau 4: Duelo / Exílio (<= -85, apenas adultos)
  if (
    affinity <= CONFLICT_EXILE_THRESHOLD &&
    a.lifeStage === 'adult' &&
    b.lifeStage === 'adult'
  ) {
    const scoreA =
      a.hp + getStatModifier(a.stats.vig) * 6 + Math.floor(subRng() * 8);
    const scoreB =
      b.hp + getStatModifier(b.stats.vig) * 6 + Math.floor(subRng() * 8);
    const winner = scoreA >= scoreB ? a : b;
    const loser = winner === a ? b : a;
    const winnerEntry = winner === a ? entryA : entryB;
    const loserEntry = winner === a ? entryB : entryA;

    const duelFloor = Math.max(2, Math.round(loser.maxHp * 0.2));
    const dmg = Math.max(3, Math.round(loser.maxHp * 0.28));
    applyAgentHpDelta(loser, -dmg, duelFloor);
    applyAgentHpDelta(winner, -Math.max(1, Math.round(winner.maxHp * 0.1)), Math.max(2, Math.round(winner.maxHp * 0.3)));

    recordLastFriction(winnerEntry, 'duel', today, true);
    recordLastFriction(loserEntry, 'duel', today, true);
    winnerEntry.affinity = Math.max(-100, winnerEntry.affinity - 4);
    loserEntry.affinity = Math.max(-100, loserEntry.affinity - 4);

    if (canExileAgentToBandit(loser, world)) {
      const camp = findOrCreateExileBanditCamp(world, subRng);
      if (camp) {
        const prevVillageName = village?.name ?? 'a aldeia';
        const exileAngle = subRng() * Math.PI * 2;
        const exileX = Math.round(camp.centerX + Math.cos(exileAngle) * 52);
        const exileY = Math.round(camp.centerY + Math.sin(exileAngle) * 38);

        // Limpa vínculos civis, grupos da guilda, torres e liderança antes da conversão em Bandido
        const prevWinnerClan = winner.clanId;
        const prevLoserClan = loser.clanId;
        if (loser.partnerId) {
          const exPartner = world.agents.find((p) => p.id === loser.partnerId);
          if (exPartner && exPartner.partnerId === loser.id) {
            exPartner.partnerId = null;
          }
          loser.partnerId = null;
        }
        handleClanSuccession(loser, world, emitEvent);
        handleCouncilMemberDeath(loser, world, emitEvent);

        if (Array.isArray(world.adventurerParties)) {
          for (const party of world.adventurerParties) {
            if (party.memberIds.includes(loser.id)) {
              party.memberIds = party.memberIds.filter((id) => id !== loser.id);
            }
          }
        }
        handleGuildPartyMemberLoss(world, loser.id, 'exílio', emitEvent);
        if (Array.isArray(world.structures)) {
          for (const st of world.structures) {
            if (st.kind === 'watchtower_wood' && st.assignedWatcherId === loser.id) {
              st.assignedWatcherId = null;
            }
          }
        }

        loser.species = 'bandit';
        loser.banditCampId = camp.id;
        loser.banditRole = 'raider';
        loser.banditState = 'patrolling';
        loser.villageId = camp.id;
        loser.homeId = camp.tentIds[0] ?? null;
        loser.clanId = null;
        loser.partyId = null;
        loser.councilRole = null;
        loser.isInsideHouse = false;
        loser.activeCamp = null;
        loser.x = exileX;
        loser.y = exileY;
        loser.vx = 0;
        loser.vy = 0;
        loser.targetId = null;
        loser.targetPos = null;
        loser.action = 'wandering';
        loser.actionLabel = 'Exilado — bando de salteadores';
        loser.thought = `Nunca mais volto para ${prevVillageName}...`;

        if (prevWinnerClan && prevLoserClan && prevWinnerClan !== prevLoserClan) {
          adjustClanRelation(world, prevWinnerClan, prevLoserClan, -24, 'exile');
        }
        recordLastFriction(winnerEntry, 'exile', today, true);
        recordLastFriction(loserEntry, 'exile', today, true);

        return withBackstageCause(
          'social',
          'conflict_exile',
          {
            actorId: winner.id,
            targetId: loser.id,
            campId: camp.id,
            villageId: village?.id,
            summary: `${loser.name} exilado após duelo contra ${winner.name}`,
            time: world.time,
          },
          () => {
            addDiaryEntry(
              winner,
              world.time,
              `Venceu um duelo amargo contra ${loser.name}, que foi exilado de ${prevVillageName}.`,
              'social'
            );
            addDiaryEntry(
              loser,
              world.time,
              `Após perder um duelo contra ${winner.name}, foi exilado de ${prevVillageName} e juntou-se ao ${camp.name}.`,
              'social'
            );
            notifyProtagonistEvent(
              world,
              winner,
              'danger',
              `${loser.name} foi exilado após duelo contra ${winner.name}!`
            );
            addWorldRumor(
              world,
              'general',
              `${loser.name} foi banido de ${prevVillageName} após duelarem!`,
              { ttlDays: 4, witnessIds: [winner.id] }
            );
            if (emitEvent) {
              emitEvent(
                'social',
                `${loser.name} foi exilado de ${prevVillageName} após duelo contra ${winner.name} e rumou para o ${camp.name}.`,
                { agentId: loser.id, x: camp.centerX, y: camp.centerY }
              );
            }
            return 'exile' as const;
          }
        );
      }
    }

    // Duelo contido sem exílio (trava anti-extinção, protagonista ou teto de acampamentos)
    if (winner.clanId && loser.clanId && winner.clanId !== loser.clanId) {
      adjustClanRelation(world, winner.clanId, loser.clanId, -18, 'duel');
    }
    addMoodMemory(loser, 'social_friction', today);
    addMoodMemory(winner, 'social_friction', today);
    loser.speech = { text: `Isso ainda não acabou, ${winner.name}!`, timer: 4, priority: 5 };
    winner.speech = { text: `Recue antes que a vila sofra mais.`, timer: 4, priority: 5 };
    return withBackstageCause(
      'social',
      'conflict_duel',
      {
        actorId: winner.id,
        targetId: loser.id,
        villageId: village?.id,
        summary: `Duelo contido entre ${winner.name} e ${loser.name}`,
        time: world.time,
      },
      () => {
        addDiaryEntry(
          winner,
          world.time,
          `Enfrentou ${loser.name} em duelo; a vila impediu o exílio para preservar sua gente.`,
          'social'
        );
        addDiaryEntry(
          loser,
          world.time,
          `Perdeu um duelo tenso contra ${winner.name}, mas permaneceu na vila.`,
          'social'
        );
        if (emitEvent) {
          emitEvent(
            'social',
            `${winner.name} e ${loser.name} travaram um duelo acirrado em ${village?.name ?? 'a vila'}, mas foram contidos sem exílio.`,
            { agentId: winner.id, x: winner.x, y: winner.y }
          );
        }
        return 'duel' as const;
      }
    );
  }

  // Degrau 3: Traição / Sabotagem (<= -68, apenas adultos)
  if (
    affinity <= CONFLICT_SABOTAGE_THRESHOLD &&
    a.lifeStage === 'adult' &&
    b.lifeStage === 'adult'
  ) {
    const saboteur = a.personality === 'Ambicioso' || hasInnateTrait(a, 'Ganancioso') ? a : b;
    const victim = saboteur === a ? b : a;
    const stolenCoins = Math.min(Math.max(0, Math.floor(victim.coins ?? 0)), 3);
    if (stolenCoins > 0) {
      victim.coins = Math.max(0, (victim.coins ?? 0) - stolenCoins);
      saboteur.coins = (saboteur.coins ?? 0) + stolenCoins;
    } else if (village && village.food > 6) {
      const prevF = village.food;
      village.food = Math.max(4, village.food - 2);
      recordLedgerFlow('food', 'consumed', 'village_stock', 'external', prevF - village.food, 'social_sabotage_food', {
        entityId: saboteur.id,
        villageId: village.id,
        time: world.time,
      });
    }

    entryA.affinity = Math.max(-100, entryA.affinity - 6);
    entryB.affinity = Math.max(-100, entryB.affinity - 6);
    if (saboteur.clanId && victim.clanId && saboteur.clanId !== victim.clanId) {
      adjustClanRelation(world, saboteur.clanId, victim.clanId, -12, 'sabotage');
    }
    recordLastFriction(entryA, 'sabotage', today, true);
    recordLastFriction(entryB, 'sabotage', today, true);
    addMoodMemory(victim, 'social_friction', today);

    victim.speech = {
      text: `${saboteur.name} sabotou o que era meu!`,
      timer: 4,
      priority: 8,
    };
    return withBackstageCause(
      'social',
      'conflict_sabotage',
      {
        actorId: saboteur.id,
        targetId: victim.id,
        villageId: village?.id,
        summary: `${saboteur.name} sabotou ${victim.name}`,
        data: { stolenCoins },
        time: world.time,
      },
      () => {
        addDiaryEntry(
          victim,
          world.time,
          `Foi vítima de sabotagem e traição por parte de ${saboteur.name}.`,
          'social'
        );
        addDiaryEntry(
          saboteur,
          world.time,
          `Desviou recursos de ${victim.name} durante uma disputa acirrada.`,
          'social'
        );
        addWorldRumor(
          world,
          'general',
          `Rumores de sabotagem entre ${saboteur.name} e ${victim.name}!`,
          { ttlDays: 3, witnessIds: [saboteur.id, victim.id] }
        );
        if (emitEvent) {
          emitEvent(
            'social',
            `${saboteur.name} sabotou ${victim.name}${stolenCoins > 0 ? ` (tomou ${stolenCoins} moedas)` : ' no armazém da vila'}.`,
            { agentId: victim.id, x: victim.x, y: victim.y }
          );
        }
        return 'sabotage' as const;
      }
    );
  }

  // Degrau 2: Briga física não-letal (<= -45)
  if (affinity <= CONFLICT_BRAWL_THRESHOLD) {
    const floorA = Math.max(2, Math.round(a.maxHp * 0.25));
    const floorB = Math.max(2, Math.round(b.maxHp * 0.25));
    const dmgToB = Math.max(1, Math.min(4, 2 + Math.max(0, getStatModifier(a.stats.vig) - 1)));
    const dmgToA = Math.max(1, Math.min(4, 2 + Math.max(0, getStatModifier(b.stats.vig) - 1)));
    applyAgentHpDelta(b, -dmgToB, floorB);
    applyAgentHpDelta(a, -dmgToA, floorA);

    entryA.affinity = Math.max(-100, entryA.affinity - 5);
    entryB.affinity = Math.max(-100, entryB.affinity - 5);
    if (a.clanId && b.clanId && a.clanId !== b.clanId) {
      adjustClanRelation(world, a.clanId, b.clanId, -6, 'brawl');
    }
    recordLastFriction(entryA, 'brawl', today, true);
    recordLastFriction(entryB, 'brawl', today, true);
    addMoodMemory(a, 'social_friction', today);
    addMoodMemory(b, 'social_friction', today);

    pushCombatTextCue(world, {
      x: b.x,
      y: b.y - 34,
      text: `-${dmgToB}`,
      outcome: 'hit',
      targetAgentId: b.id,
    });
    a.speech = { text: `Chega de conversa, ${b.name}!`, timer: 3.8, priority: 7 };
    b.speech = { text: `Tire as mãos de mim!`, timer: 3.8, priority: 7 };
    return withBackstageCause(
      'social',
      'conflict_brawl',
      {
        actorId: a.id,
        targetId: b.id,
        villageId: village?.id,
        summary: `Briga física entre ${a.name} e ${b.name}`,
        data: { dmgToA, dmgToB },
        time: world.time,
      },
      () => {
        addDiaryEntry(
          a,
          world.time,
          `Entrou em briga física com ${b.name} no calor da discussão.`,
          'social'
        );
        addDiaryEntry(
          b,
          world.time,
          `Trocaram empurrões e golpes leves com ${a.name}.`,
          'social'
        );
        if (emitEvent) {
          emitEvent(
            'social',
            `${a.name} e ${b.name} brigaram fisicamente em ${village?.name ?? 'a vila'} (sem ferimentos graves).`,
            { agentId: a.id, x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 }
          );
        }
        return 'brawl' as const;
      }
    );
  }

  // Degrau 1: Discussão acalorada (<= -20)
  entryA.affinity = Math.max(-100, entryA.affinity - 3);
  entryB.affinity = Math.max(-100, entryB.affinity - 3);
  recordLastFriction(entryA, 'argument', today, true);
  recordLastFriction(entryB, 'argument', today, true);
  addMoodMemory(a, 'social_friction', today);
  addMoodMemory(b, 'social_friction', today);
  a.speech = { text: `Não concordo com você, ${b.name}!`, timer: 3.5, priority: 5 };
  b.speech = { text: `Cuide da própria vida, ${a.name}!`, timer: 3.5, priority: 5 };
  return withBackstageCause(
    'social',
    'conflict_argument',
    {
      actorId: a.id,
      targetId: b.id,
      villageId: village?.id,
      summary: `Discussão entre ${a.name} e ${b.name}`,
      time: world.time,
    },
    () => {
      addDiaryEntry(
        a,
        world.time,
        `Teve uma discussão acalorada com ${b.name}.`,
        'social'
      );
      addDiaryEntry(
        b,
        world.time,
        `Discutiu seriamente com ${a.name}.`,
        'social'
      );
      return 'argument' as const;
    }
  );
}

const COMBAT_ACTIONS_NO_ROMANCE: ReadonlySet<Agent['action']> = new Set([
  'defending',
  'fleeing',
  'raiding',
  'retreating',
]);

function hasNearbyHostileForRomance(agent: Agent, world: WorldState, radius = 190): boolean {
  const monsters = world.monsters;
  if (monsters) {
    for (let i = 0; i < monsters.length; i++) {
      const m = monsters[i];
      if (m.state === 'dead' || m.hp <= 0 || m.dungeonId) continue;
      if (Math.hypot(m.x - agent.x, m.y - agent.y) <= radius) {
        return true;
      }
    }
  }
  const agents = world.agents;
  for (let i = 0; i < agents.length; i++) {
    const other = agents[i];
    if (!other.alive || other.id === agent.id || other.inDungeonId) continue;
    if (
      (other.species === 'goblin' && other.goblinRaidState === 'raiding') ||
      (other.species === 'bandit' && other.banditState === 'fighting')
    ) {
      if (Math.hypot(other.x - agent.x, other.y - agent.y) <= radius) {
        return true;
      }
    }
    if (
      other.species === 'human' &&
      other.diplomaticMission?.kind === 'war_raid' &&
      other.villageId !== agent.villageId
    ) {
      if (Math.hypot(other.x - agent.x, other.y - agent.y) <= radius) {
        return true;
      }
    }
  }
  return false;
}

function isAgentInCombatOrDanger(agent: Agent, world: WorldState): boolean {
  if (agent.unconscious || agent.action === 'unconscious') return true;
  if (COMBAT_ACTIONS_NO_ROMANCE.has(agent.action)) return true;
  if ((agent.action as string) === 'fighting') return true;
  return hasNearbyHostileForRomance(agent, world);
}

/**
 * Une dois adultos solteiros compatíveis em casal e os acomoda sob o mesmo teto.
 */
export function formCouple(
  a: Agent,
  b: Agent,
  world: WorldState,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): boolean {
  if (!a.alive || !b.alive) return false;
  if (a.species !== 'human' || b.species !== 'human') return false;
  if (isAgentInCombatOrDanger(a, world) || isAgentInCombatOrDanger(b, world)) return false;
  if (a.isUnsettled || b.isUnsettled) return false;
  const vA = a.villageId || world.villages[0]?.id;
  const vB = b.villageId || world.villages[0]?.id;
  if (vA && vB && vA !== vB && areVillagesAtWar(world, vA, vB)) return false;
  if (a.diplomaticMission || b.diplomaticMission) return false;
  if (
    a.lifeStage === 'child' ||
    a.lifeStage === 'youth' ||
    b.lifeStage === 'child' ||
    b.lifeStage === 'youth'
  ) {
    return false;
  }
  if (a.gender === b.gender) return false;
  if (a.partnerId || b.partnerId) return false;
  if (areCloseKin(a, b)) return false;

  a.partnerId = b.id;
  b.partnerId = a.id;

  const preClanAId = a.clanId;
  const preClanBId = b.clanId;
  if (preClanAId && preClanBId && preClanAId !== preClanBId) {
    const clanA = getClanById(world, preClanAId);
    const clanB = getClanById(world, preClanBId);
    if (clanA && clanB) {
      withBackstageCause(
        'social',
        'couple_formed',
        {
          actorId: a.id,
          targetId: b.id,
          villageId: vA,
          summary: `${a.name} e ${b.name} formaram um casal`,
          data: { clanA: clanA.id, clanB: clanB.id },
          time: world.time,
        },
        () => {
          addClanHistoryMilestone(
            clanA,
            `Casamento entre ${a.name} e ${b.name} uniu laços com ${clanB.name} no Ano ${world.time.year}`
          );
          addClanHistoryMilestone(
            clanB,
            `Casamento entre ${b.name} e ${a.name} uniu laços com ${clanA.name} no Ano ${world.time.year}`
          );
        }
      );
    }
  }

  // Casamentos entre clãs: cônjuge que não é líder adota o clã e a cor do parceiro
  resolveCoupleClanMerge(a, b, world);

  const relA = getOrCreateRelation(a, b.id);
  const relB = getOrCreateRelation(b, a.id);
  relA.relation = 'partner';
  relB.relation = 'partner';
  relA.affinity = Math.max(relA.affinity, 72);
  relB.affinity = Math.max(relB.affinity, 72);

  // Compartilham a mesma casa assim que existir abrigo disponível, protegendo líderes/conselheiros em casamentos inter-vilas
  const isVillageProtectedLead = (ag: Agent): boolean => {
    const isCouncil = (world.villages ?? []).some(
      (v) =>
        v.council &&
        (v.council.chiefAgentId === ag.id ||
          v.council.marshalAgentId === ag.id ||
          v.council.treasurerAgentId === ag.id)
    );
    const isClanLead = Boolean(
      ag.clanId &&
        (world.clans ?? []).some((c) => !c.extinct && c.id === ag.clanId && c.leaderId === ag.id)
    );
    return isCouncil || isClanLead;
  };
  const crossVillage = Boolean(vA && vB && vA !== vB);
  const aProtected = crossVillage && isVillageProtectedLead(a);
  const bProtected = crossVillage && isVillageProtectedLead(b);
  const bothProtectedDifferent = aProtected && bProtected;

  let sharedHome: string | null = null;
  if (!bothProtectedDifferent) {
    const preferredAnchor = bProtected && !aProtected ? b : a;
    const secondaryAnchor = preferredAnchor === a ? b : a;
    const candidateHomeIds = [preferredAnchor.homeId, secondaryAnchor.homeId].filter(
      (id): id is string => Boolean(id)
    );
    for (const hId of candidateHomeIds) {
      const house = world.structures.find((s) => s.id === hId && s.kind === 'house' && s.complete);
      if (!house) continue;
      if (bProtected && !aProtected && house.villageId !== vB) continue;
      if (aProtected && !bProtected && house.villageId !== vA) continue;
      const occupants = world.agents.filter((ag) => ag.alive && ag.homeId === house.id);
      const alreadyBoth = occupants.some((o) => o.id === a.id) && occupants.some((o) => o.id === b.id);
      if (alreadyBoth || occupants.length < house.capacity) {
        sharedHome = house.id;
        break;
      }
      // Se a casa estiver cheia com um solteiro e houver outra casa com vaga, realoca o solteiro
      const movableSingle = occupants.find(
        (o) => o.id !== a.id && o.id !== b.id && !o.partnerId
      );
      const altHouse = world.structures.find(
        (s) =>
          s.kind === 'house' &&
          s.complete &&
          s.id !== house.id &&
          s.villageId === preferredAnchor.villageId &&
          world.agents.filter((ag) => ag.alive && ag.homeId === s.id).length < s.capacity
      );
      if (movableSingle && altHouse) {
        movableSingle.homeId = altHouse.id;
        sharedHome = house.id;
        break;
      }
    }

    if (!sharedHome) {
      sharedHome =
        world.structures.find(
          (s) =>
            s.kind === 'house' &&
            s.complete &&
            s.villageId === preferredAnchor.villageId &&
            world.agents.filter((ag) => ag.alive && ag.homeId === s.id).length + 2 <= s.capacity
        )?.id ?? null;
    }

    if (sharedHome) {
      const homeVillage = world.structures.find((s) => s.id === sharedHome)?.villageId;
      a.homeId = sharedHome;
      b.homeId = sharedHome;
      if (homeVillage) {
        if (!aProtected) a.villageId = homeVillage;
        if (!bProtected) b.villageId = homeVillage;
      }
    }
  }

  // Cooldown curto inicial para o 1º filho chegar com ritmo fluido logo após formarem lar
  a.fertilityCooldown = 10;
  b.fertilityCooldown = 10;

  a.speech = {
    text: `${b.name}, quero construir nossa vida juntos.`,
    timer: 4.5,
    priority: 9,
  };
  b.speech = {
    text: `Juntos seremos mais fortes, ${a.name}!`,
    timer: 4.5,
    priority: 9,
  };

  withBackstageCause(
    'social',
    'couple_formed',
    {
      actorId: a.id,
      targetId: b.id,
      villageId: vA,
      summary: `${a.name} e ${b.name} formaram um casal`,
      time: world.time,
    },
    () => {
      addDiaryEntry(
        a,
        world.time,
        `Formou um casal com ${b.name} e decidiram compartilhar a vida na aldeia.`,
        'family'
      );
      addDiaryEntry(
        b,
        world.time,
        `Formou um casal com ${a.name} e decidiram compartilhar a vida na aldeia.`,
        'family'
      );
      notifyProtagonistEvent(world, a, 'family', `${a.name} e ${b.name} formaram um casal!`);
      notifyProtagonistEvent(world, b, 'family', `${b.name} e ${a.name} formaram um casal!`);

      pushVisualEffectCue(world, {
        kind: 'love_heart',
        x: (a.x + b.x) * 0.5,
        y: (a.y + b.y) * 0.5 - 28,
      });

      if (emitEvent) {
        const coupleVillageName = getAgentVillage(world, a)?.name ?? world.villages[0]?.name ?? 'a aldeia';
        emitEvent(
          'social',
          `${a.name} e ${b.name} formaram um casal em ${coupleVillageName}.`,
          { agentId: a.id, x: a.x, y: a.y }
        );
      }
    }
  );
  recordBondMemory(a, b.id, 'married', world.time.totalDays);
  recordBondMemory(b, a.id, 'married', world.time.totalDays);
  triggerVillageRite(
    world,
    getAgentVillage(world, a),
    'wedding',
    `Celebração de ${a.name} e ${b.name}`
  );
  addWorldRumor(world, 'marriage', `${a.name} e ${b.name} formaram um casal!`, {
    ttlDays: 2,
    witnessIds: [a.id, b.id],
  });

  return true;
}

/**
 * Rebalanceia casas superlotadas (ex.: saves legados 5/4) realocando excedentes
 * para casas com vaga disponível na mesma aldeia, sem desfazer lares <= capacity.
 */
export function rebalanceVillageHousing(world: WorldState): boolean {
  let changed = false;
  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human');
  const houses = world.structures.filter((s) => s.kind === 'house');

  const countResidents = (houseId: string): number =>
    aliveHumans.filter((a) => a.homeId === houseId).length;

  for (const house of houses) {
    const occupants = aliveHumans.filter((a) => a.homeId === house.id);
    if (occupants.length <= house.capacity) continue;

    // Prioriza manter casais com filhos juntos; move primeiro solteiros/sem dependentes
    const ranked = [...occupants].sort((a, b) => {
      const score = (ag: Agent): number => {
        let s = 0;
        if (!ag.partnerId) s += 40;
        if (ag.lifeStage !== 'child' && ag.lifeStage !== 'youth') s += 20;
        const hasChildHere = occupants.some(
          (o) =>
            (o.lifeStage === 'child' || o.lifeStage === 'youth') &&
            (ag.childrenIds.includes(o.id) || (o.parents && (o.parents[0] === ag.id || o.parents[1] === ag.id)))
        );
        if (!hasChildHere) s += 15;
        return s;
      };
      return score(b) - score(a);
    });

    let excess = occupants.length - house.capacity;
    for (const candidate of ranked) {
      if (excess <= 0) break;
      const altHouse = houses.find(
        (s) =>
          s.id !== house.id &&
          s.complete &&
          !s.upgrading &&
          s.villageId === house.villageId &&
          countResidents(s.id) < s.capacity
      );
      candidate.homeId = altHouse ? altHouse.id : null;
      if (candidate.isInsideHouse && (candidate.targetId === house.id || !candidate.targetId)) {
        const door = getHouseDoorPosition(house);
        candidate.isInsideHouse = false;
        candidate.x = door.x;
        candidate.y = door.y + 8;
        candidate.targetId = null;
      }
      excess--;
      changed = true;
    }
  }

  // Garante também limite físico de ocupantes dormindo simultaneamente dentro de cada casa
  for (const house of houses) {
    const inside = aliveHumans.filter(
      (a) => a.isInsideHouse && (a.targetId === house.id || (!a.targetId && a.homeId === house.id))
    );
    if (inside.length > house.capacity) {
      const door = getHouseDoorPosition(house);
      for (let i = house.capacity; i < inside.length; i++) {
        inside[i].isInsideHouse = false;
        inside[i].x = door.x;
        inside[i].y = door.y + 8;
        if (inside[i].targetId === house.id) inside[i].targetId = null;
        changed = true;
      }
    }
  }

  return changed;
}

/**
 * Gera um filho orgânico para um casal com herança genética 40/40/20 + aparência dos pais,
 * respeitando estritamente a capacidade máxima da casa.
 */
export function spawnChildForCouple(
  parentA: Agent,
  parentB: Agent,
  world: WorldState,
  rng: () => number,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): Agent | null {
  if (parentA.gender === parentB.gender) return null;
  if (parentA.isUnsettled || parentB.isUnsettled) return null;
  const village = world.villages.find((v) => v.id === parentA.villageId) ?? world.villages[0];
  if (!village) return null;

  const getOccupants = (houseId: string) =>
    world.agents.filter((a) => a.alive && a.species === 'human' && a.homeId === houseId);

  const completedHouses = world.structures.filter(
    (s) => s.kind === 'house' && s.complete && !s.upgrading && s.villageId === village.id
  );
  if (completedHouses.length === 0) return null;

  const parentHouse = completedHouses.find((s) => s.id === (parentA.homeId ?? parentB.homeId));
  let homeStructure =
    parentHouse && getOccupants(parentHouse.id).length < parentHouse.capacity
      ? parentHouse
      : undefined;

  // Se a casa dos pais está na capacidade máxima, tenta realocar 1 solteiro adulto sem dependentes para outra casa livre
  if (!homeStructure && parentHouse) {
    const parentHouseOccupants = getOccupants(parentHouse.id);
    const movableSingle = parentHouseOccupants.find(
      (o) =>
        o.id !== parentA.id &&
        o.id !== parentB.id &&
        !o.partnerId &&
        o.lifeStage !== 'child' &&
        o.lifeStage !== 'youth'
    );
    const altHouse = completedHouses.find(
      (s) => s.id !== parentHouse.id && getOccupants(s.id).length < s.capacity
    );
    if (movableSingle && altHouse) {
      movableSingle.homeId = altHouse.id;
      if (movableSingle.isInsideHouse) {
        const door = getHouseDoorPosition(parentHouse);
        movableSingle.isInsideHouse = false;
        movableSingle.x = door.x;
        movableSingle.y = door.y + 8;
        movableSingle.targetId = null;
      }
      if (getOccupants(parentHouse.id).length < parentHouse.capacity) {
        homeStructure = parentHouse;
      }
    }
  }

  // Fallback seguro: escolhe outra casa da vila com vaga livre sem nunca estourar capacity
  if (!homeStructure) {
    homeStructure = completedHouses.find((s) => getOccupants(s.id).length < s.capacity);
  }

  if (!homeStructure) return null;

  // Só alinha o homeId dos pais à mesma casa se houver espaço para eles + o recém-nascido
  const currentOcc = getOccupants(homeStructure.id).length;
  const needA = parentA.homeId !== homeStructure.id ? 1 : 0;
  const needB = parentB.homeId !== homeStructure.id ? 1 : 0;
  if (currentOcc + needA + needB + 1 <= homeStructure.capacity) {
    parentA.homeId = homeStructure.id;
    parentB.homeId = homeStructure.id;
  }

  const father = parentA.gender === 'male' ? parentA : parentB;
  const mother = parentA.gender === 'female' ? parentA : parentB;

  const door = getHouseDoorPosition(homeStructure);
  const existingNames = new Set(world.agents.map((a) => a.name));

  const raceA = parentA.race ?? village.race ?? 'human';
  const raceB = parentB.race ?? village.race ?? 'human';
  const childRace = raceA === raceB ? raceA : rng() < 0.5 ? raceA : raceB;

  const child = createNewbornAgent(
    `agt_${world.nextId++}`,
    village.id,
    homeStructure.id,
    door.x + (rng() - 0.5) * 20,
    door.y + 10 + rng() * 10,
    existingNames,
    rng,
    { father, mother, time: world.time, race: childRace }
  );

  // Herança de clã e cor da túnica da Casa Familiar
  inheritChildClan(child, parentA, parentB, world);

  // Vincula laços familiares recíprocos
  parentA.childrenIds.push(child.id);
  parentB.childrenIds.push(child.id);
  parentA.relationships[child.id] = { targetId: child.id, affinity: 85, relation: 'friend' };
  parentB.relationships[child.id] = { targetId: child.id, affinity: 85, relation: 'friend' };
  child.relationships[parentA.id] = { targetId: parentA.id, affinity: 85, relation: 'friend' };
  child.relationships[parentB.id] = { targetId: parentB.id, affinity: 85, relation: 'friend' };

  // Irmãos nascem com afinidade fraterna inicial
  for (const siblingId of parentA.childrenIds) {
    if (siblingId === child.id) continue;
    const sibling = world.agents.find((a) => a.id === siblingId && a.alive);
    if (sibling) {
      sibling.relationships[child.id] = { targetId: child.id, affinity: 55, relation: 'friend' };
      child.relationships[sibling.id] = { targetId: sibling.id, affinity: 55, relation: 'friend' };
    }
  }

  const cooldownDays =
    FERTILITY_COOLDOWN_DAYS_MIN +
    Math.floor(rng() * (FERTILITY_COOLDOWN_DAYS_MAX - FERTILITY_COOLDOWN_DAYS_MIN + 1));
  const cooldownSeconds = cooldownDays * SECONDS_PER_DAY_SOCIAL;
  parentA.fertilityCooldown = cooldownSeconds;
  parentB.fertilityCooldown = cooldownSeconds;

  addDiaryEntry(
    parentA,
    world.time,
    `Nasceu ${child.name}, seu filho com ${parentB.name}.`,
    'family'
  );
  addDiaryEntry(
    parentB,
    world.time,
    `Nasceu ${child.name}, seu filho com ${parentA.name}.`,
    'family'
  );
  notifyProtagonistEvent(
    world,
    parentA,
    'family',
    `Nasceu ${child.name}, filho de ${parentA.name} e ${parentB.name}!`
  );
  notifyProtagonistEvent(
    world,
    parentB,
    'family',
    `Nasceu ${child.name}, filho de ${parentB.name} e ${parentA.name}!`
  );

  world.agents.push(child);
  const prevF = village.food;
  village.food = Math.max(4, village.food - 4);
  if (prevF - village.food > 0) {
    recordLedgerFlow('food', 'consumed', 'village_stock', 'external', prevF - village.food, 'birth_provision', {
      entityId: child.id,
      villageId: village.id,
      time: world.time,
    });
  }

  pushVisualEffectCue(world, {
    kind: 'love_heart',
    x: child.x,
    y: child.y - 24,
  });

  recordBondMemory(parentA, child.id, 'parent_child', world.time.totalDays);
  recordBondMemory(parentB, child.id, 'parent_child', world.time.totalDays);
  recordBondMemory(child, parentA.id, 'parent_child', world.time.totalDays);
  recordBondMemory(child, parentB.id, 'parent_child', world.time.totalDays);
  triggerVillageRite(
    world,
    village,
    'birth',
    `Chegada de ${child.name}`
  );

  withBackstageCause(
    'social',
    'birth',
    {
      actorId: child.id,
      targetId: parentA.id,
      villageId: village.id,
      summary: `Nascimento de ${child.name} em ${village.name}`,
      data: { parentA: parentA.id, parentB: parentB.id, race: childRace },
      time: world.time,
    },
    () => {
      if (emitEvent) {
        emitEvent(
          'birth',
          `Nasceu ${child.name}, filho de ${parentA.name} e ${parentB.name} em ${village.name}!`,
          { agentId: child.id, x: child.x, y: child.y }
        );
      }
    }
  );

  return child;
}

/**
 * Ritmo fluido de interações sociais: proximidade em trabalho/fogueira constrói afinidade,
 * forma primeiros casais organicamente nos dias 2 a 4 e gera filhos quando há lar e comida.
 */
export function updateSocialLife(
  world: WorldState,
  simDt: number,
  rng: () => number,
  emitEvent: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): void {
  const alive = world.agents.filter(
    (a) => a.alive && a.species === 'human' && !a.unconscious && !a.captiveInStructureId && !a.inDungeonId
  );
  if (alive.length < 2) return;

  // Atualiza cooldown de fertilidade e pré-indexa contagem viva por clã / fogueira por vila (evita O(n^3))
  const livingClanCount = new Map<string, number>();
  for (const a of alive) {
    if (a.fertilityCooldown > 0) {
      a.fertilityCooldown = Math.max(0, a.fertilityCooldown - simDt);
    }
    if (a.clanId) {
      livingClanCount.set(a.clanId, (livingClanCount.get(a.clanId) ?? 0) + 1);
    }
  }
  const campfireByVillage = new Map<string, (typeof world.structures)[number]>();
  let fallbackCampfire: (typeof world.structures)[number] | undefined;
  for (let sIdx = 0; sIdx < world.structures.length; sIdx++) {
    const s = world.structures[sIdx];
    if (s.kind !== 'campfire') continue;
    if (!fallbackCampfire) fallbackCampfire = s;
    if (s.villageId && !campfireByVillage.has(s.villageId)) {
      campfireByVillage.set(s.villageId, s);
    }
  }

  // 1. Interação por proximidade (fogueira, trabalho lado a lado, crescer juntos)
  for (let i = 0; i < alive.length; i++) {
    const a = alive[i];
    if (a.isUnsettled || a.villageId === '' || a.isInsideHouse || a.diplomaticMission || isAgentInCombatOrDanger(a, world)) continue;
    const aVillageId = a.villageId || world.villages[0]?.id;
    const campfire = (aVillageId ? campfireByVillage.get(aVillageId) : undefined) ?? fallbackCampfire;

    for (let j = i + 1; j < alive.length; j++) {
      const b = alive[j];
      if (b.isUnsettled || b.villageId === '' || b.isInsideHouse || b.diplomaticMission || isAgentInCombatOrDanger(b, world)) continue;
      const bVillageId = b.villageId || world.villages[0]?.id;
      const sameVillage = aVillageId === bVillageId;
      const sameParty = Boolean(a.partyId && b.partyId && a.partyId === b.partyId);
      const alliedVillages =
        Boolean(aVillageId && bVillageId && !sameVillage && areVillagesAllied(world, aVillageId, bVillageId));
      if (!sameVillage && !sameParty && !alliedVillages) continue;
      if (aVillageId && bVillageId && !sameVillage && areVillagesAtWar(world, aVillageId, bVillageId)) continue;

      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (dist > 136) continue;

      const nearFire =
        campfire &&
        Math.hypot(a.x - campfire.x, a.y - campfire.y) < 145 &&
        Math.hypot(b.x - campfire.x, b.y - campfire.y) < 145;

      const bothSocializing = a.action === 'socializing' || b.action === 'socializing';
      const bothChildren =
        (a.lifeStage === 'child' || a.lifeStage === 'youth') &&
        (b.lifeStage === 'child' || b.lifeStage === 'youth');

      let rate = sameParty ? 1.85 : 1.35; // trabalho / jornada em grupo / convívio próximo
      let context: 'campfire' | 'work' | 'childhood' = 'work';

      if (nearFire || bothSocializing) {
        rate = bothSocializing ? 4.2 : 2.6;
        context = 'campfire';
      } else if (bothChildren) {
        rate = 1.8;
        context = 'childhood';
      }

      const sameClanAmbitionTension =
        sameVillage &&
        Boolean(a.clanId) &&
        a.clanId === b.clanId &&
        world.clans.some(
          (c) =>
            c.id === a.clanId &&
            !c.extinct &&
            ((c.leaderId === a.id &&
              (b.personality === 'Ambicioso' || hasInnateTrait(b, 'Ganancioso'))) ||
              (c.leaderId === b.id &&
                (a.personality === 'Ambicioso' || hasInnateTrait(a, 'Ganancioso'))))
        );
      adjustAffinity(a, b, (sameClanAmbitionTension ? rate * 0.2 : rate) * simDt, world, context);
      if (sameVillage && a.clanId && a.clanId === b.clanId) {
        applyIntraClanAmbitionFriction(a, b, world, simDt, livingClanCount.get(a.clanId));
      }
      if (sameVillage && world.time.totalDays >= CONFLICT_MIN_DAY) {
        const pairAff = Math.min(
          a.relationships[b.id]?.affinity ?? 0,
          b.relationships[a.id]?.affinity ?? 0
        );
        if (pairAff <= CONFLICT_ARGUMENT_THRESHOLD) {
          evaluateConflictEscalation(a, b, world, emitEvent);
        }
      }

      // 2. Formação orgânica de casais (permitida inclusive entre vilas em pacto/aliança; bloqueada apenas em guerra)
      if (
        !a.partnerId &&
        !b.partnerId &&
        a.lifeStage !== 'child' &&
        a.lifeStage !== 'youth' &&
        b.lifeStage !== 'child' &&
        b.lifeStage !== 'youth' &&
        (a.lifeStage === 'adult') === (b.lifeStage === 'adult') &&
        a.gender !== b.gender &&
        !areCloseKin(a, b)
      ) {
        const aff = a.relationships[b.id]?.affinity ?? 0;
        const ageDiff = Math.abs(a.age - b.age);
        if (aff >= PARTNER_AFFINITY_THRESHOLD && ageDiff <= 30) {
          formCouple(a, b, world, emitEvent);
        }
      }
    }
  }

  // 3. Mantém parceiros morando juntos assim que a aldeia constrói abrigos ou abre vagas
  for (const a of alive) {
    if (!a.partnerId) continue;
    const partner = alive.find((p) => p.id === a.partnerId);
    if (!partner) continue;

    if (a.homeId && partner.homeId !== a.homeId) {
      const home = world.structures.find((s) => s.id === a.homeId && s.complete);
      if (home) {
        const occupants = alive.filter((ag) => ag.homeId === home.id).length;
        if (occupants < home.capacity) {
          partner.homeId = home.id;
        }
      }
    } else if (!a.homeId && !partner.homeId) {
      const freeHouse = world.structures.find(
        (s) =>
          s.kind === 'house' &&
          s.complete &&
          s.villageId === a.villageId &&
          alive.filter((ag) => ag.homeId === s.id).length + 2 <= s.capacity
      );
      if (freeHouse) {
        a.homeId = freeHouse.id;
        partner.homeId = freeHouse.id;
      }
    }
  }

  // 4. Chegada orgânica de filhos por vila (censo inclui cativos/inconscientes para não furar teto)
  const GLOBAL_CIVILIZED_POP_CAP = 58;
  const VILLAGE_POP_SOFT_CAP = 18;
  const VILLAGE_POP_HARD_CAP = 22;
  const allLivingHumans = world.agents.filter((a) => a.alive && a.species === 'human');
  if (allLivingHumans.length >= GLOBAL_CIVILIZED_POP_CAP) return;

  for (const village of world.villages) {
    const villageCensus = allLivingHumans.filter((ag) => ag.villageId === village.id);
    if (villageCensus.length === 0) continue;
    const villageAlive = alive.filter((ag) => ag.villageId === village.id);
    if (villageAlive.length === 0) continue;

    const totalCapacity = world.structures
      .filter((s) => s.kind === 'house' && (s.complete || s.upgrading) && s.villageId === village.id)
      .reduce((sum, s) => sum + s.capacity, 0);

    // Freio habitacional rígido por vila: 0% se sem abrigos, déficit >= +2, teto da vila ou comida baixa
    if (
      totalCapacity <= 0 ||
      villageCensus.length >= totalCapacity + 2 ||
      villageCensus.length >= VILLAGE_POP_HARD_CAP ||
      village.food < 8
    ) {
      continue;
    }

    // Freio demográfico e habitacional suave por vila (<= 10% de taxa se >= soft cap, déficit ou excesso de dependentes)
    const dependentCount = villageCensus.filter(
      (x) => x.lifeStage === 'child' || x.lifeStage === 'youth'
    ).length;
    const childrenRatio = dependentCount / Math.max(1, villageCensus.length);
    const softDemographicBrake =
      villageCensus.length >= VILLAGE_POP_SOFT_CAP ||
      villageCensus.length >= totalCapacity + 1 ||
      childrenRatio > 0.45;
    const baseBirthRatePerSec = 0.09;
    const effectiveBirthRate = softDemographicBrake ? baseBirthRatePerSec * 0.08 : baseBirthRatePerSec;

    const checked = new Set<string>();
    for (const a of villageAlive) {
      if (!a.partnerId || checked.has(a.id)) continue;
      const b = villageAlive.find((p) => p.id === a.partnerId);
      if (!b || !b.alive) continue;
      checked.add(a.id);
      checked.add(b.id);

      if (a.lifeStage !== 'adult' || b.lifeStage !== 'adult') continue;
      if (Math.max(a.age / Math.max(60, a.maxAge), b.age / Math.max(60, b.maxAge)) >= 0.78) {
        continue;
      }
      if (a.fertilityCooldown > 0 || b.fertilityCooldown > 0) continue;
      if (a.childrenIds.length >= 4 || b.childrenIds.length >= 4) continue;
      if (a.needs.hunger > 70 || b.needs.hunger > 70) continue;

      // Chance orgânica unificada controlada pelo freio habitacional e cooldown em dias reais
      if (rng() < simDt * effectiveBirthRate) {
        spawnChildForCouple(a, b, world, rng, emitEvent);
        break;
      }
    }
  }
}

/**
 * Reação emocional real à perda de um ente querido (parceiro, pai/mãe, filho ou grande amigo):
 * concede o traço adquirido `Luto` e registra no Diário Vivo.
 */
export type AgentDeathCause =
  | 'combat'
  | 'downed'
  | 'captive'
  | 'natural'
  | 'starvation'
  | 'disease'
  | 'monster'
  | 'animal'
  | 'caravan'
  | 'divine';

export function handleAgentLoss(
  deceased: Agent,
  world: WorldState,
  emitEvent?: ClanEventEmitter,
  options?: { deathCause?: AgentDeathCause; killerAgent?: Agent | null; rng?: () => number }
): void {
  if (deceased.deathYear === undefined) {
    deceased.deathYear = world.time.year;
  }
  withBackstageCause(
    'social',
    'agent_loss',
    {
      actorId: deceased.id,
      targetId: options?.killerAgent?.id ?? deceased.downedByAgentId ?? undefined,
      villageId: deceased.villageId,
      summary: `Perda de ${deceased.name} (${options?.deathCause ?? 'unknown'})`,
      data: {
        species: deceased.species,
        deathCause: options?.deathCause ?? 'unknown',
        age: Math.round(deceased.age),
      },
      time: world.time,
    },
    () => {
  const wasClanLeader = Boolean(
    deceased.clanId &&
      (world.clans ?? []).some((c) => c.id === deceased.clanId && c.leaderId === deceased.id)
  );
  const wasProtagonist = Boolean(
    deceased.isProtagonist || (world.protagonistIds ?? []).includes(deceased.id)
  );
  if (deceased.clanId) {
    let creditedKiller = false;
    if (deceased.downedByAgentId) {
      const killer = world.agents.find((ag) => ag.alive && ag.id === deceased.downedByAgentId);
      if (killer?.clanId && killer.clanId !== deceased.clanId) {
        adjustClanRelation(world, deceased.clanId, killer.clanId, -18, 'blood_feud');
        const key =
          deceased.clanId < killer.clanId
            ? `${deceased.clanId}::${killer.clanId}`
            : `${killer.clanId}::${deceased.clanId}`;
        if (world.clanRelations?.[key]) {
          world.clanRelations[key].feudInstigatorAgentId = killer.id;
        }
        creditedKiller = true;
      }
    }
    if (!creditedKiller) {
      for (const rel of Object.values(deceased.relationships)) {
        if (
          rel.affinity <= -35 &&
          rel.lastFriction &&
          world.time.totalDays - rel.lastFriction.day <= 5
        ) {
          const suspect = world.agents.find((ag) => ag.alive && ag.id === rel.targetId);
          if (suspect?.clanId && suspect.clanId !== deceased.clanId) {
            adjustClanRelation(world, deceased.clanId, suspect.clanId, -10, 'blood_feud');
          }
        }
      }
    }
  }
  handleClanSuccession(deceased, world, emitEvent);
  handleCouncilMemberDeath(deceased, world, emitEvent);
  if (deceased.species === 'human') {
    // v0.41.0: Crédito limpo de abate tardio Nêmesis (NUNCA em velhice, fome, doença, monstro, animal ou divino)
    const cause = options?.deathCause;
    const isLegitCombatCause =
      cause === 'combat' ||
      cause === 'downed' ||
      cause === 'captive' ||
      (cause === undefined &&
        !deceased.inDungeonId &&
        deceased.age < deceased.maxAge &&
        !(deceased.needs.hunger >= 95 && !deceased.downedByLabel) &&
        (!deceased.condition || deceased.condition.kind === 'wound_severe'));
    if (isLegitCombatCause && deceased.lastAttackerId) {
      const attackerId = deceased.lastAttackerId;
      deceased.lastAttackerId = null;
      const killer = world.agents.find((ag) => ag.id === attackerId && ag.alive);
      if (killer && (killer.species === 'goblin' || killer.species === 'bandit')) {
        creditNemesisHumanKill(
          world,
          killer,
          deceased,
          options?.rng ?? Math.random,
          (type, msg, target) => emitEvent?.(type, msg, target)
        );
      }
    } else {
      deceased.lastAttackerId = null;
    }

    const lossReason = deceased.downedByLabel
      ? `baixa contra ${deceased.downedByLabel}`
      : 'baixa em serviço';
    detachAgentFromParty(world, deceased, { notifyLossReason: lossReason, emitEvent });
    handleProphetLoss(deceased, world, emitEvent);
    resolveEquipmentInheritance(deceased, world, emitEvent);
    recordDeceasedInMemorial(world, deceased, undefined, undefined, {
      protected: wasClanLeader || wasProtagonist,
    });
  } else if (deceased.species === 'goblin' || deceased.species === 'bandit') {
    const cause = options?.deathCause;
    const isNonCombatDeath =
      cause === 'natural' ||
      cause === 'starvation' ||
      cause === 'disease' ||
      cause === 'divine' ||
      (cause === undefined &&
        (deceased.age >= deceased.maxAge || deceased.needs.hunger >= 95));
    const isCombatDeath = !isNonCombatDeath;

    if (deceased.nemesis) {
      if (deceased.nemesis.deathDay == null) {
        deceased.nemesis.deathDay = world.time.totalDays;
      }
      deceased.nemesis.hiddenUntilDay = undefined;
    }

    // Inspeciona itens valiosos carregados ANTES de dropNpcPreservedValuablesOnDeath limpar os slots
    const alreadyCarriedRareOrBetter = deceased.nemesis
      ? hasNemesisRareOrBetterCarriedItem(deceased)
      : false;

    const huntResult = settleHuntQuestsOnAgentDeath(world, deceased, emitEvent, {
      isCombatDeath,
    });

    if (isCombatDeath && deceased.nemesis && !deceased.nemesis.rewardGranted) {
      const isNonAgentKillerCause =
        cause === 'caravan' || cause === 'monster' || cause === 'animal';
      const hasExplicitKiller = Boolean(options && 'killerAgent' in options);
      const slayer = isNonAgentKillerCause
        ? null
        : hasExplicitKiller
          ? (options?.killerAgent ?? null)
          : deceased.lastAttackerId
            ? world.agents.find((ag) => ag.id === deceased.lastAttackerId && ag.alive) ?? null
            : null;
      deceased.lastAttackerId = null;
      grantNemesisKillRewards(world, deceased, slayer, options?.rng ?? Math.random, {
        isCombatDeath,
        alreadyCarriedRareOrBetter,
        contractFameByPartyId: huntResult.contractFameByPartyId,
        involvedPartyIds: huntResult.involvedPartyIds,
        emitEvent: emitEvent
          ? (type, msg, target, opts) => emitEvent(type, msg, target, undefined, opts)
          : undefined,
        spawnPouch: spawnLootPouch,
      });
    } else {
      deceased.lastAttackerId = null;
    }

    dropNpcPreservedValuablesOnDeath(deceased, world);
  }

  for (const other of world.agents) {
    if (!other.alive || other.id === deceased.id || other.species !== deceased.species) continue;

    const isPartner = other.partnerId === deceased.id;
    const isParentOf = other.childrenIds.includes(deceased.id);
    const isChildOf =
      other.parents !== null &&
      (other.parents[0] === deceased.id || other.parents[1] === deceased.id);
    const rel = other.relationships[deceased.id];
    const isCloseFriend = rel && rel.affinity >= 45;

    if (isPartner) {
      other.partnerId = null;
    }

    if (isPartner || isParentOf || isChildOf || isCloseFriend) {
      addAcquiredTrait(other, 'Luto');
      addMoodMemory(other, 'lost_loved_one', world.time.totalDays);

      const roleText = isPartner
        ? `seu companheiro ${deceased.name}`
        : isParentOf
          ? `seu filho ${deceased.name}`
          : isChildOf
            ? `seu ente querido ${deceased.name}`
            : `seu grande amigo ${deceased.name}`;

      addDiaryEntry(
        other,
        world.time,
        `Sofreu a perda de ${roleText} e carrega o luto na memória.`,
        'loss'
      );
      notifyProtagonistEvent(
        world,
        other,
        'family',
        `${other.name} entrou em luto pela perda de ${roleText}.`
      );

      other.thought = `Sentindo muita falta de ${deceased.name}...`;
      other.speech = {
        text: `Nunca vou me esquecer de você, ${deceased.name}.`,
        timer: 4.5,
        priority: 8,
      };
    }
  }
    }
  );
}
