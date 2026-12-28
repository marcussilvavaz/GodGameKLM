import type {
  Agent,
  AgentGender,
  BiomeMaterialId,
  CivilizedRace,
  CouncilRulingFocus,
  DiplomaticRelation,
  DiplomaticState,
  HolyWarReason,
  InterVillageCaravan,
  LostGodAspect,
  LostGodStatue,
  Structure,
  Village,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import { getChunkKeyFromPoint } from '../types/world';
import {
  createRng,
  getChunkCoordsAt,
  getChunkBiomeAt,
  isBridgeActive,
  isPointInWater,
  moveEntityTowardWithBridge,
  MOUNTAIN_BAND_Y,
} from './mapGenerator';
import { findNewVillageSite } from './council';
import {
  emitBackstageEvent,
  recordLedgerFlow,
  withBackstageCause,
} from './backstageHistory';
import {
  buildLegacyVillageFoundingEntry,
  createAppearance,
  findNextHouseSite,
  pushVillageHistory,
} from './villages';
import {
  computeAgentMaxHp,
  isAgentBusyInExclusiveMission,
  isWorldCooldownTickManaged,
  rollAgentStats,
} from './combat';
import {
  LOST_GOD_STATUE_CATALOG,
  getVillageLivingProphet,
  isSacredProphet,
  isVillageFaithMobilized,
} from './lostGod';
import { buildVisibleTraits, rollFounderPersonality } from './traits';
import { clearNaturalObstaclesInFootprint, overlapsBuiltObjects } from './placement';
import { resolveAgentVsAgentAttack } from './goblins';
import {
  RACE_PROFILES,
  getInitialCulturalTrust,
  getRaceBorderTensionCost,
  rollRaceMaxAge,
  type RaceProfile,
} from './races';
import { clearSquadRuntime, evaluateSquadRuntime, getDoctrineForRace } from './squads';
import { getWorldRules } from './worldRules';
import {
  isStatueEligibleForDesecration,
  pickRivalStatueForRaid,
  tryDesecrateNearbyRivalStatue,
} from './warfareEthics';
import { createDefaultAgentPersistenceFields, createDefaultBag } from './inventory';

export { RACE_PROFILES, type RaceProfile };

export const INTER_VILLAGE_CARAVAN_COOLDOWN_DAYS = 5;
export const SACRED_LAND_INCIDENT_MIN_COOLDOWN_DAYS = 14;
export const SACRED_LAND_INCIDENT_MAX_COOLDOWN_DAYS = 21;
export const HOLY_WAR_COMBAT_ATTACK_BONUS = 1;
export const HOLY_WAR_COMBAT_DAMAGE_BONUS = 1;
export const HOLY_WAR_EXHAUSTION_FACTOR = 0.75;

export type DiplomacyEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget,
  options?: { isMilestone?: boolean }
) => void;

const CARGO_KIND_LABELS_PT: Record<InterVillageCaravan['cargoKind'], string> = {
  wood: 'madeira',
  stone: 'pedra',
  iron: 'ferro',
  herbs: 'ervas',
  food: 'alimento',
};

const HOLY_WAR_REASON_LABELS: Record<HolyWarReason, string> = {
  desecration: 'profanação de estátua sagrada',
  sacred_land: 'disputa de Terra Santa',
  zeal: 'fervor doutrinário',
  divine_decree: 'decreto divino soberano',
};

export function areFaithsOpposed(a: LostGodAspect, b: LostGodAspect): boolean {
  return (
    (a === 'light' && b === 'shadow') ||
    (a === 'shadow' && b === 'light') ||
    (a === 'flame' && b === 'nature') ||
    (a === 'nature' && b === 'flame')
  );
}

export function getFaithRelationshipPolarity(
  a?: LostGodAspect | null,
  b?: LostGodAspect | null
): 'none' | 'same' | 'opposed' | 'different' {
  if (!a || !b) return 'none';
  if (a === b) return 'same';
  if (areFaithsOpposed(a, b)) return 'opposed';
  return 'different';
}

export interface SacredLandDispute {
  statue: LostGodStatue;
  ownerVillage: Village;
  occupierVillage: Village;
}

/**
 * Encontra estátuas ligadas à `primaryFaith` de uma vila que estejam dentro
 * de `claimedChunks` de outra vila com `primaryFaith` diferente.
 */
export function findSacredLandDisputes(
  world: WorldState,
  vA: Village,
  vB: Village
): SacredLandDispute[] {
  if (!vA.primaryFaith || !vB.primaryFaith || vA.primaryFaith === vB.primaryFaith) {
    return [];
  }
  const statues = world.lostGodStatues ?? [];
  if (statues.length === 0) return [];
  const chunksA = new Set(vA.claimedChunks ?? [getChunkKeyFromPoint(world.map, vA.centerX, vA.centerY)]);
  const chunksB = new Set(vB.claimedChunks ?? [getChunkKeyFromPoint(world.map, vB.centerX, vB.centerY)]);
  const disputes: SacredLandDispute[] = [];

  for (let i = 0; i < statues.length; i++) {
    const s = statues[i];
    const chunkKey = getChunkKeyFromPoint(world.map, s.x, s.y);
    if (vA.primaryFaith === s.aspect && chunksB.has(chunkKey)) {
      disputes.push({ statue: s, ownerVillage: vA, occupierVillage: vB });
    } else if (vB.primaryFaith === s.aspect && chunksA.has(chunkKey)) {
      disputes.push({ statue: s, ownerVillage: vB, occupierVillage: vA });
    }
  }
  return disputes;
}

export function hasActiveSacredLandDisputeForVillage(
  world: WorldState,
  villageId: string
): boolean {
  const village = world.villages.find((v) => v.id === villageId);
  if (!village || !village.primaryFaith) return false;
  for (const other of world.villages) {
    if (other.id === villageId || !other.primaryFaith || other.primaryFaith === village.primaryFaith) {
      continue;
    }
    if (findSacredLandDisputes(world, village, other).length > 0) return true;
  }
  return false;
}

/**
 * Grava um agravante religioso estruturado na relação (sem duplicar humor/exaustão/eventos),
 * pronto para o Profeta pressionar o Conselho e ser reutilizado na v0.40.0.
 */
export function recordSacredGrievanceOnRelation(
  rel: DiplomaticRelation,
  villageId: string,
  reason: HolyWarReason,
  totalDays: number
): void {
  rel.lastSacredIncidentDay = totalDays;
  rel.pendingSacredCouncilReview = true;
  rel.pendingSacredVillageId = villageId;
  rel.pendingSacredReason = reason;
}

/**
 * Retorna bônus modesto de fervor (+1/+1) durante Guerra Santa ativa quando o lado
 * atacante possui Profeta vivo OU Santuário concluído (sem somar em dobro).
 */
export function getHolyWarCombatBonus(
  world: WorldState,
  attackerVillageId?: string | null,
  defenderVillageId?: string | null
): { attack: number; damage: number } {
  if (!attackerVillageId || !defenderVillageId || attackerVillageId === defenderVillageId) {
    return { attack: 0, damage: 0 };
  }
  const rel = world.diplomacy?.[getDiplomaticKey(attackerVillageId, defenderVillageId)];
  if (!rel || rel.state !== 'war' || !rel.holyWar) {
    return { attack: 0, damage: 0 };
  }
  if (!isVillageFaithMobilized(world, attackerVillageId)) {
    return { attack: 0, damage: 0 };
  }
  return {
    attack: HOLY_WAR_COMBAT_ATTACK_BONUS,
    damage: HOLY_WAR_COMBAT_DAMAGE_BONUS,
  };
}

/**
 * Encerra de forma limpa todas as incursões `war_raid` entre um par de vilas
 * (usado na paz automática em exaustão 100 e como guarda defensiva).
 */
export function abortWarRaidMissionsForPair(
  world: WorldState,
  villageAId: string,
  villageBId: string
): number {
  let aborted = 0;
  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    const m = ag.diplomaticMission;
    if (!m || m.kind !== 'war_raid') continue;
    const isPair =
      (ag.villageId === villageAId && m.targetVillageId === villageBId) ||
      (ag.villageId === villageBId && m.targetVillageId === villageAId);
    if (!isPair) continue;
    ag.diplomaticMission = undefined;
    if (ag.alive && !ag.unconscious && !ag.inDungeonId && !ag.captiveInStructureId) {
      ag.action = 'wandering';
      ag.actionLabel = 'Retornando após a paz';
      ag.targetPos = null;
      ag.targetId = null;
    }
    aborted++;
  }
  clearSquadRuntime(world, `dip_war_raid::${villageAId}::${villageBId}`);
  clearSquadRuntime(world, `dip_war_raid::${villageBId}::${villageAId}`);
  return aborted;
}

/**
 * Cancela ou faz retornar imediatamente caravanas inter-vilas de um par que entrou em guerra.
 */
function cancelInterVillageCaravansForPair(
  world: WorldState,
  villageAId: string,
  villageBId: string
): void {
  const caravans = world.interVillageCaravans;
  if (!caravans || caravans.length === 0) return;
  for (let i = caravans.length - 1; i >= 0; i--) {
    const c = caravans[i];
    const isPair =
      (c.fromVillageId === villageAId && c.toVillageId === villageBId) ||
      (c.fromVillageId === villageBId && c.toVillageId === villageAId);
    if (!isPair) continue;
    if (!c.returning) {
      if (c.progress <= 0.05) {
        caravans.splice(i, 1);
      } else {
        c.returning = true;
        c.progress = Math.max(0, 1 - c.progress);
      }
    }
  }
}

export function getDiplomaticKey(idA: string, idB: string): string {
  return idA < idB ? `${idA}::${idB}` : `${idB}::${idA}`;
}

export function getOrCreateDiplomaticRelation(
  world: WorldState,
  villageAId: string,
  villageBId: string
): DiplomaticRelation {
  if (!world.diplomacy) {
    world.diplomacy = {};
  }
  const [first, second] = villageAId < villageBId ? [villageAId, villageBId] : [villageBId, villageAId];
  const key = `${first}::${second}`;
  let rel = world.diplomacy[key];
  if (!rel) {
    rel = {
      villageAId: first,
      villageBId: second,
      state: 'neutral',
      trust: 0,
      warExhaustion: 0,
      truceUntilDay: 0,
      lastStateChangeDay: world.time.totalDays,
      lastSkirmishDay: -999,
      lastCaravanDay: -999,
    };
    world.diplomacy[key] = rel;
  }
  return rel;
}

/**
 * v0.40.0: Força transição diplomática completa mantendo invariantes de trégua, Guerra Santa e missões.
 * - Guerra / Guerra Santa divina sempre zera `truceUntilDay = 0` para furar trégua ativa.
 * - Guerra Santa soberana grava `holyWarReason: 'divine_decree'` (ou motivo informado) e não dispara raid automático.
 * - Paz / Pacto / Aliança limpam `holyWar*`, zeram `warExhaustion` e abortam `war_raid` em marcha.
 */
export function forceDiplomaticState(
  world: WorldState,
  villageAId: string,
  villageBId: string,
  state: DiplomaticState,
  opts?: {
    holyWar?: boolean;
    holyWarReason?: HolyWarReason;
    initiatorId?: string;
    truceDays?: number;
  }
): { ok: boolean; relation?: DiplomaticRelation; abortedRaids: number; message: string } {
  if (villageAId === villageBId) {
    return { ok: false, abortedRaids: 0, message: 'Ação diplomática exige dois reinos distintos.' };
  }
  const vA = world.villages.find((v) => v.id === villageAId);
  const vB = world.villages.find((v) => v.id === villageBId);
  if (!vA || !vB) {
    return { ok: false, abortedRaids: 0, message: 'Um ou ambos os reinos não existem mais.' };
  }

  const rel = getOrCreateDiplomaticRelation(world, villageAId, villageBId);
  const wasWar = rel.state === 'war';
  const totalDays = world.time.totalDays;
  let abortedRaids = 0;

  rel.state = state;
  rel.lastStateChangeDay = totalDays;

  if (state === 'war') {
    rel.truceUntilDay = 0;
    rel.trust = Math.min(rel.trust, -60);
    rel.warExhaustion = 0;
    rel.lastSkirmishDay = totalDays;
    cancelInterVillageCaravansForPair(world, villageAId, villageBId);
    if (opts?.holyWar) {
      const initiatorId =
        opts.initiatorId === villageAId || opts.initiatorId === villageBId
          ? opts.initiatorId
          : villageAId;
      rel.holyWar = true;
      rel.holyWarInitiatorId = initiatorId;
      rel.holyWarReason = opts.holyWarReason ?? 'divine_decree';
      delete rel.pendingSacredCouncilReview;
      delete rel.pendingSacredVillageId;
      delete rel.pendingSacredReason;
      pushVillageHistory(
        vA,
        `Ano ${world.time.year}: Guerra Santa contra ${vB.name} (${HOLY_WAR_REASON_LABELS[rel.holyWarReason]}).`.slice(0, 115)
      );
      pushVillageHistory(
        vB,
        `Ano ${world.time.year}: Guerra Santa contra ${vA.name} (${HOLY_WAR_REASON_LABELS[rel.holyWarReason]}).`.slice(0, 115)
      );
      return {
        ok: true,
        relation: rel,
        abortedRaids: 0,
        message: `Guerra Santa declarada entre ${vA.name} e ${vB.name} (sem incursão automática).`,
      };
    }
    delete rel.holyWar;
    delete rel.holyWarInitiatorId;
    delete rel.holyWarReason;
    pushVillageHistory(vA, `Ano ${world.time.year}: Guerra declarada contra ${vB.name}.`);
    pushVillageHistory(vB, `Ano ${world.time.year}: Guerra declarada contra ${vA.name}.`);
    return {
      ok: true,
      relation: rel,
      abortedRaids: 0,
      message: `Guerra declarada entre ${vA.name} e ${vB.name} (sem incursão automática).`,
    };
  }

  delete rel.holyWar;
  delete rel.holyWarInitiatorId;
  delete rel.holyWarReason;
  delete rel.pendingSacredCouncilReview;
  delete rel.pendingSacredVillageId;
  delete rel.pendingSacredReason;
  rel.warExhaustion = 0;
  if (wasWar) {
    abortedRaids = abortWarRaidMissionsForPair(world, villageAId, villageBId);
  }

  if (state === 'neutral') {
    rel.trust = Math.max(-20, rel.trust);
    let truceDays = 0;
    if (opts?.truceDays !== undefined) {
      truceDays = Math.max(0, Math.round(opts.truceDays));
      rel.truceUntilDay = truceDays > 0 ? totalDays + truceDays : 0;
    } else if (wasWar) {
      truceDays = 8;
      rel.truceUntilDay = totalDays + truceDays;
    } else {
      truceDays = Math.max(0, (rel.truceUntilDay ?? 0) - totalDays);
    }
    if (wasWar) {
      pushVillageHistory(vA, `Ano ${world.time.year}: Paz imposta com ${vB.name} (trégua de ${truceDays}d).`);
      pushVillageHistory(vB, `Ano ${world.time.year}: Paz imposta com ${vA.name} (trégua de ${truceDays}d).`);
    }
    return {
      ok: true,
      relation: rel,
      abortedRaids,
      message: wasWar
        ? `Paz imposta entre ${vA.name} e ${vB.name}${truceDays > 0 ? ` (trégua de ${truceDays} dias)` : ''}${abortedRaids > 0 ? `, ${abortedRaids} guerreiro(s) recuado(s)` : ''}.`
        : `${vA.name} e ${vB.name} voltaram à neutralidade.`,
    };
  }

  rel.truceUntilDay = 0;
  rel.trust = state === 'defensive_alliance' ? Math.max(65, rel.trust) : Math.max(30, rel.trust);
  const label = state === 'defensive_alliance' ? 'Aliança Defensiva' : 'Pacto Comercial';
  pushVillageHistory(vA, `Ano ${world.time.year}: ${label} firmado com ${vB.name}.`);
  pushVillageHistory(vB, `Ano ${world.time.year}: ${label} firmado com ${vA.name}.`);
  return {
    ok: true,
    relation: rel,
    abortedRaids,
    message: `${label} selado entre ${vA.name} e ${vB.name}.`,
  };
}

/**
 * v0.40.0: Despacha imediatamente uma incursão `war_raid` sem teleportar nem ressuscitar moradores.
 */
export function dispatchWarRaidNow(
  world: WorldState,
  attackerId: string,
  defenderId: string
): { ok: boolean; dispatched: number; message: string } {
  if (attackerId === defenderId) {
    return { ok: false, dispatched: 0, message: 'Ataque exige dois reinos distintos.' };
  }
  const attackerV = world.villages.find((v) => v.id === attackerId);
  const defenderV = world.villages.find((v) => v.id === defenderId);
  if (!attackerV || !defenderV) {
    return { ok: false, dispatched: 0, message: 'Um ou ambos os reinos não existem mais.' };
  }
  if (!areVillagesAtWar(world, attackerId, defenderId)) {
    return {
      ok: false,
      dispatched: 0,
      message: `${attackerV.name} e ${defenderV.name} não estão em guerra.`,
    };
  }

  const warriors = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      a.villageId === attackerId &&
      a.lifeStage === 'adult' &&
      !a.isInsideHouse &&
      !isAgentBusyInExclusiveMission(a) &&
      !isSacredProphet(a) &&
      a.needs.hunger < 75 &&
      a.hp > a.maxHp * 0.45 &&
      (a.guildMember ||
        a.profession === 'Caçador' ||
        a.profession === 'Construtor' ||
        a.personality === 'Corajoso')
  );
  if (warriors.length < 2) {
    return {
      ok: false,
      dispatched: 0,
      message: `${attackerV.name} não possui ao menos 2 guerreiros livres para marchar.`,
    };
  }

  const dist = Math.hypot(attackerV.centerX - defenderV.centerX, attackerV.centerY - defenderV.centerY);
  const missionSec = Math.max(28, Math.min(420, Math.ceil(dist / 32) + 45));
  const squadSize = pickDiplomaticSquadSize(warriors.length, 'war_raid');
  const raidSquad = warriors.slice(0, squadSize);
  const rivalStatue = pickRivalStatueForRaid(world, attackerId, defenderId);
  clearSquadRuntime(world, `dip_war_raid::${attackerId}::${defenderId}`);
  for (const soldier of raidSquad) {
    soldier.diplomaticMission = {
      kind: 'war_raid',
      targetVillageId: defenderId,
      expiresSec: missionSec,
      resolved: false,
      initialCount: squadSize,
      arrived: false,
      ...(rivalStatue ? { targetStatueId: rivalStatue.id } : {}),
    };
  }

  const rel = getOrCreateDiplomaticRelation(world, attackerId, defenderId);
  rel.lastSkirmishDay = world.time.totalDays;
  rel.warExhaustion = Math.min(100, rel.warExhaustion + (rel.holyWar ? 4 : 5));
  return {
    ok: true,
    dispatched: squadSize,
    message: `${squadSize} guerreiros de ${attackerV.name} marcharam contra ${defenderV.name}.`,
  };
}

/**
 * v0.40.0: Provoca incidente controlado de Terra Santa sem mover estátuas fisicamente.
 */
export function triggerSacredLandIncident(
  world: WorldState,
  ownerVillageId: string,
  occupierVillageId: string
): { ok: boolean; message: string } {
  if (ownerVillageId === occupierVillageId) {
    return { ok: false, message: 'Terra Santa exige dois reinos distintos.' };
  }
  const ownerV = world.villages.find((v) => v.id === ownerVillageId);
  const occupierV = world.villages.find((v) => v.id === occupierVillageId);
  if (!ownerV || !occupierV) {
    return { ok: false, message: 'Reinos não encontrados para incidente de Terra Santa.' };
  }
  if (!ownerV.primaryFaith) {
    return {
      ok: false,
      message: `${ownerV.name} ainda não possui fé ancorada para disputa de Terra Santa.`,
    };
  }
  const rel = getOrCreateDiplomaticRelation(world, ownerVillageId, occupierVillageId);
  rel.trust = Math.max(-100, rel.trust - 10);
  recordSacredGrievanceOnRelation(rel, ownerVillageId, 'sacred_land', world.time.totalDays);
  const aspectLabel = LOST_GOD_STATUE_CATALOG[ownerV.primaryFaith].aspectLabel;
  pushVillageHistory(
    ownerV,
    `Ano ${world.time.year}: Disputa de Terra Santa (${aspectLabel}) contra ${occupierV.name}.`.slice(0, 115)
  );
  pushVillageHistory(
    occupierV,
    `Ano ${world.time.year}: Tensão de Terra Santa com ${ownerV.name}.`.slice(0, 115)
  );
  return {
    ok: true,
    message: `Incidente de Terra Santa (${aspectLabel}) aberto entre ${ownerV.name} e ${occupierV.name}.`,
  };
}

export function areVillagesAtWar(world: WorldState, villageAId: string, villageBId: string): boolean {
  if (villageAId === villageBId || !world.diplomacy) return false;
  const key = getDiplomaticKey(villageAId, villageBId);
  return world.diplomacy[key]?.state === 'war';
}

export function areVillagesAllied(world: WorldState, villageAId: string, villageBId: string): boolean {
  if (villageAId === villageBId) return true;
  if (!world.diplomacy) return false;
  const key = getDiplomaticKey(villageAId, villageBId);
  const state = world.diplomacy[key]?.state;
  return state === 'trade_pact' || state === 'defensive_alliance';
}

function deterministicPairHash(seed: number, key: string, day: number): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  h = Math.imul(h ^ day, 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Atualiza diariamente as relações diplomáticas entre todas as vilas conhecidas:
 * - Ajuste orgânico de confiança (comércio, proximidade territorial, foco do Conselho e fé)
 * - Incidentes de Terra Santa com cooldown longo (14–21d) fora de trégua
 * - Trava anti-loop de trégua (piso -35 apenas para queda passiva)
 * - Escalada orgânica para Guerra Santa com bônus de fervor e exaustão calibrada
 * - Exaustão de guerra e armistício automático com trégua obrigatória e aborto de tropas
 */
export function updateDiplomacyDaily(
  world: WorldState,
  emitEvent?: DiplomacyEventEmitter
): void {
  const villages = world.villages ?? [];
  if (villages.length < 2) return;

  if (!world.diplomacy) {
    world.diplomacy = {};
  }

  // Limpeza de relações órfãs
  const validIds = new Set(villages.map((v) => v.id));
  for (const [key, rel] of Object.entries(world.diplomacy)) {
    if (!validIds.has(rel.villageAId) || !validIds.has(rel.villageBId)) {
      delete world.diplomacy[key];
    }
  }

  const rules = getWorldRules(world);
  const mainVillageId = villages[0]?.id;
  const isNewVillageInGrace = (v: Village): boolean =>
    typeof v.foundedDay === 'number' &&
    (v.foundedDay > 1 || v.id !== mainVillageId) &&
    world.time.totalDays - v.foundedDay < rules.diplomaticGraceDays;

  // Sub-RNG determinístico para a virada do dia (nunca consome rng global)
  const rng = createRng((world.seed ^ (world.time.totalDays * 0x85ebca6b)) >>> 0);

  for (let i = 0; i < villages.length; i++) {
    for (let j = i + 1; j < villages.length; j++) {
      const vA = villages[i];
      const vB = villages[j];
      const rel = getOrCreateDiplomaticRelation(world, vA.id, vB.id);

      // 1. Tensão de fronteira por chunks reivindicados adjacentes
      let borderTension = 0;
      const chunksA = vA.claimedChunks ?? [getChunkKeyFromPoint(world.map, vA.centerX, vA.centerY)];
      const chunksB = vB.claimedChunks ?? [getChunkKeyFromPoint(world.map, vB.centerX, vB.centerY)];
      for (const ca of chunksA) {
        const [colA, rowA] = ca.split(',').map(Number);
        for (const cb of chunksB) {
          const [colB, rowB] = cb.split(',').map(Number);
          if (Math.abs(colA - colB) <= 1 && Math.abs(rowA - rowB) <= 1) {
            borderTension = 1;
            break;
          }
        }
        if (borderTension) break;
      }

      // 2. Foco de liderança dos conselhos
      const focusA = vA.council?.rulingFocus ?? 'balanced';
      const focusB = vB.council?.rulingFocus ?? 'balanced';

      const activeCampsCount = (world.goblinCamps ?? []).filter((c) => c.state === 'active').length;
      const activeBossThreat = (world.monsters ?? []).some(
        (m) => m.state !== 'dead' && m.hp > 0 && m.isBoss
      );
      const sharedThreatActive = activeCampsCount >= 2 || activeBossThreat;

      const inTruce = world.time.totalDays < rel.truceUntilDay;
      const faithPolarity = getFaithRelationshipPolarity(vA.primaryFaith, vB.primaryFaith);
      const mobilizedA = isVillageFaithMobilized(world, vA.id);
      const mobilizedB = isVillageFaithMobilized(world, vB.id);

      let trustDelta = 0;
      let activeIncidentTrustDelta = 0;
      let activeSacredTrustDelta = 0;
      if (rel.state === 'trade_pact') {
        trustDelta += 2;
      } else if (rel.state === 'defensive_alliance') {
        trustDelta += 1;
      } else if (rel.state === 'war') {
        // Durante guerra, exaustão acumula passivamente todo dia (Guerra Santa ~25% mais lenta)
        const baseGain = 2 + Math.floor(rng() * 3);
        const gain = rel.holyWar
          ? Math.max(1, Math.round(baseGain * HOLY_WAR_EXHAUSTION_FACTOR))
          : baseGain;
        rel.warExhaustion = Math.min(100, rel.warExhaustion + gain);
      }

      if (focusA === 'trade') trustDelta += 2;
      if (focusB === 'trade') trustDelta += 2;
      if (focusA === 'expansion') trustDelta -= rel.state === 'defensive_alliance' ? 1 : 2;
      if (focusB === 'expansion') trustDelta -= rel.state === 'defensive_alliance' ? 1 : 2;
      if (borderTension > 0) {
        trustDelta -= Math.round(
          getRaceBorderTensionCost(vA.race, vB.race) * rules.borderTensionMultiplier
        );
      }

      // Matriz de afinidade/atrito religioso (v0.39.0): pausada em trégua e neutra sem primaryFaith
      if (rel.state !== 'war') {
        if (faithPolarity === 'same' && (world.time.totalDays + i + j) % 3 === 0) {
          trustDelta += 1;
        } else if (
          !inTruce &&
          faithPolarity === 'opposed' &&
          (mobilizedA || mobilizedB) &&
          (mobilizedA && mobilizedB
            ? (world.time.totalDays + i + j) % 2 === 0
            : (world.time.totalDays + i + j) % 3 === 0)
        ) {
          trustDelta -= 1;
        }
      }

      // Impulsos orgânicos e incidentes diplomáticos determinísticos (1×/dia)
      const inGracePeriod = isNewVillageInGrace(vA) || isNewVillageInGrace(vB);
      if (rel.state !== 'war') {
        const raceA = vA.race ?? 'human';
        const raceB = vB.race ?? 'human';
        const culturalTrust = getInitialCulturalTrust(raceA, raceB);
        if (
          sharedThreatActive &&
          focusA !== 'expansion' &&
          focusB !== 'expansion' &&
          rel.trust >= -30
        ) {
          trustDelta += 1;
        }
        if (rel.state === 'neutral' && focusA !== 'expansion' && focusB !== 'expansion') {
          if (raceA === raceB && (world.time.totalDays + i + j) % 2 === 0) {
            trustDelta += 1;
          } else if (
            raceA !== raceB &&
            culturalTrust <= -10 &&
            focusA !== 'trade' &&
            focusB !== 'trade' &&
            (world.time.totalDays + i + j) % 2 === 0
          ) {
            // Atrito cultural orgânico entre povos historicamente desconfiados (ex.: Orcs vs Elfos/Anões)
            trustDelta -= Math.max(1, Math.round(rules.borderTensionMultiplier));
          } else if (
            (raceA === 'human' || raceB === 'human') &&
            culturalTrust >= 0 &&
            rel.trust > -35 &&
            borderTension === 0 &&
            (world.time.totalDays + i * 3 + j) % 3 === 0
          ) {
            trustDelta += 1;
          } else if (
            raceA !== 'human' &&
            raceB !== 'human' &&
            raceA !== raceB &&
            focusA !== 'trade' &&
            focusB !== 'trade' &&
            (world.time.totalDays + i + j) % 3 === 0
          ) {
            trustDelta -= 1;
          }
        }
        if (
          focusA === 'defense' &&
          focusB === 'defense' &&
          raceA !== raceB &&
          (world.time.totalDays + i + j) % 2 === 0
        ) {
          trustDelta -= 1;
        }

        // Incidentes diplomáticos ativos pós-período de graça (sempre determinísticos pelo sub-RNG diário)
        if (!inGracePeriod && world.time.totalDays >= 4) {
          const incidentRoll = rng();
          const borderFrictionChance =
            (borderTension > 0 ? 0.16 : raceA !== raceB ? 0.08 : 0.04) *
            Math.max(0.5, rules.borderTensionMultiplier);
          if (
            (focusA === 'expansion' || focusB === 'expansion' || (raceA !== raceB && culturalTrust < 0)) &&
            incidentRoll < borderFrictionChance
          ) {
            const penalty = 4 + Math.floor(rng() * 4);
            activeIncidentTrustDelta -= penalty;
            if (rel.trust + trustDelta + activeIncidentTrustDelta <= -25 && rng() < 0.45) {
              emitEvent?.(
                'settlement',
                `Atrito diplomático: guardas de ${vA.name} e ${vB.name} disputaram fronteiras e zonas de caça.`,
                { x: (vA.centerX + vB.centerX) * 0.5, y: (vA.centerY + vB.centerY) * 0.5 }
              );
            }
          } else if (
            (focusA === 'expansion' || focusB === 'expansion') &&
            incidentRoll < borderFrictionChance + 0.08
          ) {
            activeIncidentTrustDelta -= 5;
          } else if (
            (sharedThreatActive || rel.state === 'trade_pact') &&
            focusA !== 'expansion' &&
            focusB !== 'expansion' &&
            incidentRoll > 0.88
          ) {
            trustDelta += 4;
          }
        }
      }

      // Incidente de Terra Santa (v0.39.0): estátua ligada à primaryFaith de A dentro de claimedChunks de B
      const sacredDisputes = findSacredLandDisputes(world, vA, vB);
      if (rel.state !== 'war' && !inTruce && !inGracePeriod && sacredDisputes.length > 0) {
        const pairKey = getDiplomaticKey(vA.id, vB.id);
        const cdHash = deterministicPairHash(
          world.seed,
          `sacred_cd:${pairKey}`,
          rel.lastSacredIncidentDay ?? 0
        );
        const cooldownDays =
          SACRED_LAND_INCIDENT_MIN_COOLDOWN_DAYS +
          (cdHash % (SACRED_LAND_INCIDENT_MAX_COOLDOWN_DAYS - SACRED_LAND_INCIDENT_MIN_COOLDOWN_DAYS + 1));
        if (
          rel.lastSacredIncidentDay === undefined ||
          world.time.totalDays - rel.lastSacredIncidentDay >= cooldownDays
        ) {
          const dispute = sacredDisputes[0];
          activeSacredTrustDelta -= 10;
          recordSacredGrievanceOnRelation(
            rel,
            dispute.ownerVillage.id,
            'sacred_land',
            world.time.totalDays
          );
          const aspectLabel = LOST_GOD_STATUE_CATALOG[dispute.statue.aspect].aspectLabel;
          pushVillageHistory(
            dispute.ownerVillage,
            `Ano ${world.time.year}: Terra Santa (${aspectLabel}) ocupada por ${dispute.occupierVillage.name}.`.slice(0, 115)
          );
          pushVillageHistory(
            dispute.occupierVillage,
            `Ano ${world.time.year}: Fronteira avançou sobre ${dispute.statue.name} (${dispute.ownerVillage.name}).`.slice(0, 115)
          );
          emitEvent?.(
            'settlement',
            `Disputa de Terra Santa: ${dispute.statue.name} (${aspectLabel}), reverenciada por ${dispute.ownerVillage.name}, está em terras de ${dispute.occupierVillage.name}.`,
            { x: dispute.statue.x, y: dispute.statue.y },
            { isMilestone: false }
          );
        }
      }

      // Aplica queda passiva com piso -35 durante trégua (nunca sobe trust se já estiver < -35)
      const trustBeforeDaily = rel.trust;
      if (inTruce && trustDelta < 0) {
        const passiveFloor = Math.min(rel.trust, -35);
        rel.trust = Math.max(passiveFloor, Math.min(100, rel.trust + trustDelta));
      } else {
        rel.trust = Math.max(-100, Math.min(100, rel.trust + trustDelta));
      }
      // Incidentes ativos (fronteira e Terra Santa) podem reduzir trust abaixo de -35 mesmo durante trégua
      const totalActiveDelta = activeIncidentTrustDelta + activeSacredTrustDelta;
      if (totalActiveDelta !== 0) {
        rel.trust = Math.max(-100, Math.min(100, rel.trust + totalActiveDelta));
      }
      const netTrustDelta = rel.trust - trustBeforeDaily;
      if (netTrustDelta !== 0) {
        emitBackstageEvent('diplomacy', 'daily_trust_delta', {
          villageId: vA.id,
          targetId: vB.id,
          data: {
            state: rel.state,
            delta: netTrustDelta,
            passive: trustDelta,
            borderIncident: activeIncidentTrustDelta,
            sacredDispute: activeSacredTrustDelta,
            trustAfter: rel.trust,
          },
          time: world.time,
        });
      }

      // 3. Transições de estado diplomático
      if (rel.state === 'war') {
        if (rel.warExhaustion >= 100) {
          // Armistício / Tratado de Paz forçado por exaustão mútua
          const wasHolyWar = Boolean(rel.holyWar);
          rel.state = 'neutral';
          rel.trust = -20;
          rel.warExhaustion = 0;
          delete rel.holyWar;
          delete rel.holyWarInitiatorId;
          delete rel.holyWarReason;
          delete rel.pendingSacredCouncilReview;
          delete rel.pendingSacredVillageId;
          delete rel.pendingSacredReason;
          rel.truceUntilDay = world.time.totalDays + 16 + Math.floor(rng() * 8);
          rel.lastStateChangeDay = world.time.totalDays;
          abortWarRaidMissionsForPair(world, vA.id, vB.id);
          withBackstageCause(
            'diplomacy',
            'state_transition_armistice',
            {
              villageId: vA.id,
              targetId: vB.id,
              summary: `Tratado de Paz: ${vA.name} & ${vB.name}`,
              data: { from: 'war', to: 'neutral', wasHolyWar, truceUntilDay: rel.truceUntilDay },
              time: world.time,
            },
            () => {
              emitEvent?.(
                'settlement',
                `Tratado de Paz assinado entre ${vA.name} e ${vB.name}! ${wasHolyWar ? 'A Guerra Santa se encerra' : 'Exaustão de guerra encerra o conflito'} com trégua de ${rel.truceUntilDay - world.time.totalDays} dias.`,
                { x: (vA.centerX + vB.centerX) * 0.5, y: (vA.centerY + vB.centerY) * 0.5 }
              );
              pushVillageHistory(vA, `Ano ${world.time.year}: Tratado de Paz selado com ${vB.name}.`);
              pushVillageHistory(vB, `Ano ${world.time.year}: Tratado de Paz selado com ${vA.name}.`);
            }
          );
        } else if (
          !rel.holyWar &&
          vA.primaryFaith &&
          vB.primaryFaith &&
          vA.primaryFaith !== vB.primaryFaith &&
          !inTruce
        ) {
          const prophetA = getVillageLivingProphet(world, vA.id);
          const prophetB = getVillageLivingProphet(world, vB.id);
          if (prophetA || prophetB) {
            const desecratedByPair = (world.lostGodStatues ?? []).find(
              (s) =>
                s.desecratedByVillageId &&
                (s.desecratedUntilDay ?? 0) > world.time.totalDays &&
                ((s.desecratedByVillageId === vA.id && s.aspect === vB.primaryFaith) ||
                  (s.desecratedByVillageId === vB.id && s.aspect === vA.primaryFaith))
            );
            let reason: HolyWarReason | null = null;
            let initiatorId: string | null = null;

            if (rel.pendingSacredReason === 'desecration' || desecratedByPair) {
              reason = 'desecration';
              initiatorId =
                rel.pendingSacredVillageId === vA.id || rel.pendingSacredVillageId === vB.id
                  ? rel.pendingSacredVillageId
                  : desecratedByPair?.desecratedByVillageId === vA.id
                    ? vB.id
                    : vA.id;
            } else if (rel.pendingSacredReason === 'sacred_land' || sacredDisputes.length > 0) {
              reason = 'sacred_land';
              initiatorId =
                rel.pendingSacredVillageId === vA.id || rel.pendingSacredVillageId === vB.id
                  ? rel.pendingSacredVillageId
                  : sacredDisputes[0]?.ownerVillage.id ?? vA.id;
            } else if (
              faithPolarity === 'opposed' &&
              (rel.pendingSacredReason === 'zeal' ||
                (vA.council?.faithTension ?? 0) >= 1 ||
                (vB.council?.faithTension ?? 0) >= 1)
            ) {
              reason = 'zeal';
              initiatorId = prophetA ? vA.id : vB.id;
            }

            if (reason && initiatorId) {
              rel.holyWar = true;
              rel.holyWarInitiatorId = initiatorId;
              rel.holyWarReason = reason;
              delete rel.pendingSacredCouncilReview;
              delete rel.pendingSacredVillageId;
              delete rel.pendingSacredReason;
              const initiatorV = initiatorId === vA.id ? vA : vB;
              const targetV = initiatorId === vA.id ? vB : vA;
              const reasonText = HOLY_WAR_REASON_LABELS[reason];
              withBackstageCause(
                'diplomacy',
                'holy_war_proclaimed',
                {
                  villageId: initiatorV.id,
                  targetId: targetV.id,
                  summary: `Guerra Santa: ${initiatorV.name} -> ${targetV.name} (${reason})`,
                  data: { reason },
                  time: world.time,
                },
                () => {
                  pushVillageHistory(
                    initiatorV,
                    `Ano ${world.time.year}: Guerra Santa proclamada contra ${targetV.name} (${reasonText}).`.slice(0, 115)
                  );
                  pushVillageHistory(
                    targetV,
                    `Ano ${world.time.year}: ${initiatorV.name} proclamou Guerra Santa (${reasonText}).`.slice(0, 115)
                  );
                  emitEvent?.(
                    'settlement',
                    `Guerra Santa! ${initiatorV.name} convocou fervor sagrado contra ${targetV.name} por ${reasonText}.`,
                    { x: (vA.centerX + vB.centerX) * 0.5, y: (vA.centerY + vB.centerY) * 0.5 },
                    { isMilestone: true }
                  );
                }
              );
            }
          }
        }
      } else if (rel.state === 'neutral') {
        if (rel.trust >= 25) {
          rel.state = 'trade_pact';
          rel.lastStateChangeDay = world.time.totalDays;
          withBackstageCause(
            'diplomacy',
            'state_transition_trade_pact',
            {
              villageId: vA.id,
              targetId: vB.id,
              summary: `Pacto Comercial: ${vA.name} & ${vB.name}`,
              data: { from: 'neutral', to: 'trade_pact', trust: rel.trust },
              time: world.time,
            },
            () => {
              emitEvent?.(
                'settlement',
                `Pacto Comercial firmado entre ${vA.name} e ${vB.name}! Rotas de troca e caravanas liberadas.`,
                { x: (vA.centerX + vB.centerX) * 0.5, y: (vA.centerY + vB.centerY) * 0.5 }
              );
              pushVillageHistory(vA, `Ano ${world.time.year}: Pacto Comercial firmado com ${vB.name}.`);
              pushVillageHistory(vB, `Ano ${world.time.year}: Pacto Comercial firmado com ${vA.name}.`);
            }
          );
        } else if (
          !inGracePeriod &&
          rel.trust <= -45 &&
          world.time.totalDays >= rel.truceUntilDay &&
          (focusA === 'expansion' ||
            focusB === 'expansion' ||
            ((vA.race ?? 'human') !== (vB.race ?? 'human') &&
              (focusA === 'defense' || focusB === 'defense')) ||
            rel.trust <= -60)
        ) {
          rel.state = 'war';
          rel.warExhaustion = 0;
          rel.lastStateChangeDay = world.time.totalDays;
          rel.lastSkirmishDay = world.time.totalDays;
          cancelInterVillageCaravansForPair(world, vA.id, vB.id);
          withBackstageCause(
            'diplomacy',
            'state_transition_war',
            {
              villageId: vA.id,
              targetId: vB.id,
              summary: `Guerra declarada: ${vA.name} vs ${vB.name}`,
              data: { from: 'neutral', to: 'war', trust: rel.trust },
              time: world.time,
            },
            () => {
              emitEvent?.(
                'settlement',
                `Declaração de Guerra! Tensões fronteiriças inflamaram combate entre ${vA.name} e ${vB.name}.`,
                { x: (vA.centerX + vB.centerX) * 0.5, y: (vA.centerY + vB.centerY) * 0.5 }
              );
              pushVillageHistory(vA, `Ano ${world.time.year}: Guerra declarada contra ${vB.name}.`);
              pushVillageHistory(vB, `Ano ${world.time.year}: Guerra declarada contra ${vA.name}.`);
            }
          );
        }
      } else if (rel.state === 'trade_pact') {
        if (rel.trust >= 60) {
          rel.state = 'defensive_alliance';
          rel.lastStateChangeDay = world.time.totalDays;
          withBackstageCause(
            'diplomacy',
            'state_transition_alliance',
            {
              villageId: vA.id,
              targetId: vB.id,
              summary: `Aliança Defensiva: ${vA.name} & ${vB.name}`,
              data: { from: 'trade_pact', to: 'defensive_alliance', trust: rel.trust },
              time: world.time,
            },
            () => {
              emitEvent?.(
                'settlement',
                `Aliança Defensiva selada entre ${vA.name} e ${vB.name}! Reforços militares e socorro mútuo garantidos.`,
                { x: (vA.centerX + vB.centerX) * 0.5, y: (vA.centerY + vB.centerY) * 0.5 }
              );
              pushVillageHistory(vA, `Ano ${world.time.year}: Aliança Defensiva selada com ${vB.name}.`);
              pushVillageHistory(vB, `Ano ${world.time.year}: Aliança Defensiva selada com ${vA.name}.`);
            }
          );
        } else if (rel.trust < 15) {
          rel.state = 'neutral';
          rel.lastStateChangeDay = world.time.totalDays;
          withBackstageCause(
            'diplomacy',
            'state_transition_pact_expired',
            {
              villageId: vA.id,
              targetId: vB.id,
              summary: `Pacto Comercial expirou: ${vA.name} & ${vB.name}`,
              data: { from: 'trade_pact', to: 'neutral', trust: rel.trust },
              time: world.time,
            },
            () => {
              emitEvent?.(
                'settlement',
                `Pacto Comercial entre ${vA.name} e ${vB.name} expirou devido ao afastamento entre as comunidades.`,
                { x: (vA.centerX + vB.centerX) * 0.5, y: (vA.centerY + vB.centerY) * 0.5 }
              );
            }
          );
        }
      } else if (rel.state === 'defensive_alliance') {
        if (rel.trust < 40) {
          rel.state = 'trade_pact';
          rel.lastStateChangeDay = world.time.totalDays;
          emitBackstageEvent('diplomacy', 'state_transition_alliance_downgraded', {
            villageId: vA.id,
            targetId: vB.id,
            data: { from: 'defensive_alliance', to: 'trade_pact', trust: rel.trust },
            time: world.time,
          });
        }
      }
    }
  }
}

export interface SpawnRacialSettlementOptions {
  rng?: () => number;
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void;
  updateCooldown?: boolean;
  rulingFocus?: CouncilRulingFocus;
}

/**
 * Funda um assentamento racial (Elfos, Anões ou Orcs) em um chunk periférico adequado,
 * erguendo fogueira, 2 casas iniciais, 4 fundadores e relações diplomáticas iniciais.
 */
export function spawnRacialSettlement(
  world: WorldState,
  raceToSpawn: CivilizedRace,
  options?: SpawnRacialSettlementOptions
): Village | null {
  const profile = RACE_PROFILES[raceToSpawn];
  const site = findNewVillageSite(world, null, profile.preferredBiomeThemes);
  if (!site) return null;

  const rng =
    options?.rng ?? createRng((world.seed ^ (world.time.totalDays * 0x9e3779b9)) >>> 0);
  const villageId = `vil_${raceToSpawn}_${world.nextId++}`;
  const villageNames: Record<CivilizedRace, string[]> = {
    human: ['Nova Colônia', 'Porto Sereno'],
    elf: ['Bosque de Prata', 'Clareira das Brumas', 'Refúgio Silvestre'],
    dwarf: ['Fortaleza de Ferro', 'Forja Ancestral', 'Pico Cinzento'],
    orc: ['Acampamento Presa Negra', 'Fronteira Selvagem', 'Posto do Machado'],
  };
  const namePool = villageNames[raceToSpawn];
  const name = namePool[Math.floor(rng() * namePool.length)];
  const defaultFocus: CouncilRulingFocus =
    raceToSpawn === 'orc' ? 'defense' : 'balanced';

  const village: Village = {
    id: villageId,
    name,
    centerX: site.x,
    centerY: site.y,
    food: 40,
    wood: 40,
    pelts: 6,
    materials: { [profile.tradeSpecialty]: 15 },
    nextHouseNumber: 1,
    race: raceToSpawn,
    settlementOrigin: 'racial',
    parentVillageId: null,
    foundedYear: world.time.year,
    foundedDay: world.time.totalDays,
    influence: 15,
    claimedChunks: [site.chunkKey],
    history: [
      buildLegacyVillageFoundingEntry({
        name,
        foundedYear: world.time.year,
        settlementOrigin: 'racial',
        race: raceToSpawn,
        parentVillageId: null,
      }),
    ],
    council: {
      chiefAgentId: null,
      marshalAgentId: null,
      treasurerAgentId: null,
      chiefClanId: null,
      nextElectionYear: world.time.year + 1,
      rulingFocus: options?.rulingFocus ?? defaultFocus,
    },
  };

  world.villages.push(village);
  recordLedgerFlow('food', 'created', 'external', 'village_stock', village.food, 'racial_settlement_initial_stock', {
    villageId: village.id,
    time: world.time,
  });
  recordLedgerFlow('wood', 'created', 'external', 'village_stock', village.wood, 'racial_settlement_initial_stock', {
    villageId: village.id,
    time: world.time,
  });
  if ((village.pelts ?? 0) > 0) {
    recordLedgerFlow('pelts', 'created', 'external', 'village_stock', village.pelts ?? 0, 'racial_settlement_initial_stock', {
      villageId: village.id,
      time: world.time,
    });
  }

  // 1. Fogueira central
  clearNaturalObstaclesInFootprint(world, site.x, site.y, 'campfire', village);
  const campfire: Structure = {
    id: `str_${world.nextId++}`,
    kind: 'campfire',
    name: `Fogueira de ${village.name}`,
    villageId: village.id,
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

  // 2. Duas casas completas no estilo da raça em anel residencial seguro
  const houseIds: string[] = [];
  for (let hIdx = 0; hIdx < 2; hIdx++) {
    let housePos = findNextHouseSite(
      village,
      world.structures,
      world.resources,
      world.map,
      rng,
      world.farmPlots
    );
    if (!housePos) {
      const fallbackAngles =
        hIdx === 0
          ? [Math.PI * 0.75, Math.PI * 0.25, -Math.PI * 0.75]
          : [-Math.PI * 0.25, -Math.PI * 0.75, Math.PI * 0.25];
      for (const ang of fallbackAngles) {
        const fx = Math.round(site.x + Math.cos(ang) * 215);
        const fy = Math.round(site.y + Math.sin(ang) * 215 * 0.78);
        if (
          fx >= 135 &&
          fx <= world.map.width - 135 &&
          fy >= MOUNTAIN_BAND_Y + 105 &&
          fy <= world.map.height - 135 &&
          !isPointInWater(fx, fy, world.map, 48) &&
          !overlapsBuiltObjects(fx, fy, 'house', world.structures, world.farmPlots)
        ) {
          housePos = { x: fx, y: fy };
          break;
        }
      }
    }
    const houseX = housePos ? housePos.x : site.x + (hIdx === 0 ? -185 : 185);
    const houseY = housePos ? housePos.y : site.y - 70;
    clearNaturalObstaclesInFootprint(world, houseX, houseY, 'house', village);
    const houseNum = village.nextHouseNumber;
    village.nextHouseNumber += 1;
    const house: Structure = {
      id: `str_${world.nextId++}`,
      kind: 'house',
      name: `Casa de Madeira #${houseNum}`,
      villageId: village.id,
      x: houseX,
      y: houseY,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 3,
      roofColor: '#7A3D26',
      woodTone: '#6B4423',
      variant: 0,
    };
    world.structures.push(house);
    houseIds.push(house.id);
  }

  // 3. Fundadores civilizados da nova raça (2 homens e 2 mulheres, com nomes, personalidades e traços variados)
  const existingNames = new Set(world.agents.map((a) => a.name));
  const genders: AgentGender[] = ['male', 'female', 'male', 'female'];
  const founderAges = [24, 23, 31, 28];
  const magicChanceByRace: Record<CivilizedRace, number> = {
    human: 0.1,
    elf: 0.25,
    dwarf: 0.08,
    orc: 0.08,
  };

  for (let idx = 0; idx < 4; idx++) {
    const gender = genders[idx];
    const namePoolByGender = gender === 'female' ? profile.femaleNames : profile.maleNames;
    const available = namePoolByGender.filter((n) => !existingNames.has(n));
    const finalPool = available.length > 0 ? available : namePoolByGender;
    const agentName = finalPool[Math.floor(rng() * finalPool.length)];
    existingNames.add(agentName);

    const skinTone = profile.skinTones[Math.floor(rng() * profile.skinTones.length)];
    const hairColor = profile.hairColors[Math.floor(rng() * profile.hairColors.length)];

    const { personality, innateTraits } = rollFounderPersonality(
      rng,
      undefined,
      magicChanceByRace[raceToSpawn]
    );
    const visibleTraits = buildVisibleTraits(personality, innateTraits, []);

    const stats = rollAgentStats(personality, innateTraits, 'adult', rng, raceToSpawn);
    const maxHp = computeAgentMaxHp({
      stats,
      level: 1,
      innateTraits,
      lifeStage: 'adult',
      race: raceToSpawn,
    });
    const appearance = createAppearance(rng, 'adult', gender);
    appearance.skinTone = skinTone;
    appearance.hairColor = hairColor;

    const angle = (idx / 4) * Math.PI * 2;
    const agentX = site.x + Math.cos(angle) * 35;
    const agentY = site.y + Math.sin(angle) * 30;

    const agent: Agent = {
      ...createDefaultAgentPersistenceFields(),
      id: `agt_${world.nextId++}`,
      name: agentName,
      gender,
      species: 'human',
      race: raceToSpawn,
      isProtagonist: false,
      traits: visibleTraits,
      personality,
      innateTraits,
      acquiredTraits: [],
      profession: idx % 2 === 0 ? 'Caçador' : 'Construtor',
      mastery: 'Aprendiz',
      masteryXp: 15,
      professionMastery: { [idx % 2 === 0 ? 'Caçador' : 'Construtor']: 15 },
      careerHistory: [idx % 2 === 0 ? 'Caçador' : 'Construtor'],
      tasksCompleted: 4,
      villageId: village.id,
      councilRole: null,
      homeId: houseIds[idx % houseIds.length] ?? null,
      isInsideHouse: false,
      age: founderAges[idx],
      lifeStage: 'adult',
      maxAge: rollRaceMaxAge(raceToSpawn, rng),
      alive: true,
      clanId: null,
      parents: null,
      partnerId: null,
      childrenIds: [],
      relationships: {},
      fertilityCooldown: 0,
      thought: `Erguendo as bases de ${village.name}.`,
      speech: null,
      speechCooldown: 5,
      diary: [
        {
          id: `diary_${world.nextId++}`,
          day: world.time.totalDays,
          year: world.time.year,
          season: world.time.season,
          category: 'clan',
          text: `Fundamos o assentamento de ${village.name} no Ano ${world.time.year}.`,
        },
      ],
      stats,
      level: 1,
      xp: 0,
      hp: maxHp,
      maxHp,
      appearance,
      equipment: {
        weaponTier: 'stone',
        armorTier: 'none',
        weaponKind: idx % 2 === 0 ? 'bow' : 'spear',
        ...(idx % 2 === 0 ? { weaponTwoHanded: true } : {}),
        hasShield: false,
        specialItem: null,
      },
      bag: createDefaultBag(),
      needs: {
        hunger: 15,
        energy: 90,
        health: 100,
      },
      x: agentX,
      y: agentY,
      vx: 0,
      vy: 0,
      facing: 1,
      walkPhase: 0,
      action: 'wandering',
      actionLabel: 'Observando a nova terra',
      actionProgress: 0,
      actionTimer: 1.0,
      targetId: null,
      targetPos: null,
      heldItem: 'none',
      coins: 15,
      carryingFood: 0,
      carryingWood: 0,
      carryingPelts: 0,
      carryingMeat: false,
      combatCooldown: 0,
      thoughtCooldown: 2,
      moodScore: 75,
      moodMemories: [],
      mentalBreak: null,
      lowMoodSustainedSec: 0,
    };

    world.agents.push(agent);
  }

  if (options?.updateCooldown !== false) {
    world.lastRacialSettlementDay = world.time.totalDays;
  }

  // Estabelece relações diplomáticas iniciais neutras com leve viés cultural por raça
  for (const existingV of world.villages) {
    if (existingV.id === village.id) continue;
    const rel = getOrCreateDiplomaticRelation(world, existingV.id, village.id);
    rel.state = 'neutral';
    rel.trust = getInitialCulturalTrust(existingV.race, raceToSpawn);
  }

  options?.emitEvent?.(
    'settlement',
    `Povo ${profile.label} fundou o assentamento de ${village.name} nas terras de fronteira!`,
    { structureId: campfire.id, x: village.centerX, y: village.centerY }
  );

  return village;
}

/**
 * Funda organicamente um assentamento racial periférico no mapa (Elfos, Anões ou Orcs)
 * respeitando os biomas temáticos, teto rígido de <= 5 vilas e portão tardio seguro.
 */
export function maybeSpawnRacialSettlementDaily(
  world: WorldState,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): Village | null {
  const rules = getWorldRules(world);
  if (!rules.racialVillagesEnabled) return null;
  if (world.time.totalDays < rules.racialFirstSpawnDay) return null;
  if ((world.villages?.length ?? 0) >= 5) return null;

  const mainVillageId = world.villages[0]?.id;
  const aliveHumansInMain = world.agents.filter(
    (a) => a.alive && a.species === 'human' && (!mainVillageId || a.villageId === mainVillageId)
  ).length;
  if (aliveHumansInMain < 7) return null;

  const daysSinceLast = world.time.totalDays - (world.lastRacialSettlementDay ?? -999);
  if (daysSinceLast < rules.racialSpawnCooldownDays) return null;

  // Procura quais raças ainda não têm vila (máx. 1 por raça -> reserva 1 vaga de 5 para cisão humana)
  const existingRaces = new Set((world.villages ?? []).map((v) => v.race ?? 'human'));
  const candidateRaces: CivilizedRace[] = (['elf', 'dwarf', 'orc'] as CivilizedRace[]).filter(
    (r) => !existingRaces.has(r)
  );
  if (candidateRaces.length === 0) return null;

  const rng = createRng((world.seed ^ (world.time.totalDays * 0x9e3779b9)) >>> 0);
  const raceToSpawn = candidateRaces[Math.floor(rng() * candidateRaces.length)];

  return spawnRacialSettlement(world, raceToSpawn, {
    rng,
    emitEvent,
    updateCooldown: true,
  });
}

function pickDiplomaticSquadSize(freeCount: number, kind: 'war_raid' | 'ally_reinforce'): number {
  if (kind === 'war_raid') {
    if (freeCount <= 3) return 2; // Preserva 2 guerreiros em vilas menores / testes v0.28.3
    if (freeCount <= 5) return 3;
    if (freeCount <= 8) return 4;
    return 5;
  }
  if (freeCount <= 2) return freeCount;
  if (freeCount <= 5) return 3;
  return 4;
}

const diplomaticSlotScratch = { x: 0, y: 0 };

/**
 * Atualiza escaramuças diplomáticas e reforços entre tropas de vilas rivais ou aliadas:
 * - Escala dinamicamente de 2–5 guerreiros (ataque) / 1–4 (reforço)
 * - Integra `evaluateSquadRuntime` (doutrinas raciais, rally, slots de função e moral coletivo)
 * - Tropas nunca executam civis indefesos (nocaute apenas)
 * - Conclusão de escaramuça aumenta a exaustão de guerra da vila-alvo
 */
export function stepDiplomaticMissions(
  world: WorldState,
  simDt: number,
  rng: () => number,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): void {
  const villages = world.villages ?? [];
  if (villages.length < 2) return;

  const villageMap = new Map(villages.map((v) => [v.id, v]));

  // 1. Filtra expirados/inválidos e agrupa esquadrões diplomáticos ativos por (tipo, origem, destino)
  const activeGroups = new Map<
    string,
    {
      kind: 'war_raid' | 'ally_reinforce';
      homeVillageId: string;
      targetVillageId: string;
      members: Agent[];
      initialCount: number;
    }
  >();

  for (const ag of world.agents) {
    if (!ag.alive || !ag.diplomaticMission) continue;

    ag.diplomaticMission.expiresSec -= simDt;
    const mission = ag.diplomaticMission;
    const targetVillage = villageMap.get(mission.targetVillageId);

    // Conclusão de missão por tempo esgotado, saúde crítica, fim de guerra ou alvo inválido
    if (
      mission.expiresSec <= 0 ||
      ag.hp <= ag.maxHp * 0.25 ||
      ag.unconscious ||
      !targetVillage ||
      (mission.kind === 'war_raid' && !areVillagesAtWar(world, ag.villageId, mission.targetVillageId))
    ) {
      ag.diplomaticMission = undefined;
      if (ag.alive && !ag.unconscious && !ag.inDungeonId && !ag.captiveInStructureId) {
        ag.action = 'wandering';
      }
      ag.targetPos = null;
      ag.targetId = null;
      continue;
    }

    const groupKey = `${mission.kind}::${ag.villageId}::${mission.targetVillageId}`;
    let group = activeGroups.get(groupKey);
    if (!group) {
      group = {
        kind: mission.kind,
        homeVillageId: ag.villageId,
        targetVillageId: mission.targetVillageId,
        members: [],
        initialCount: 0,
      };
      activeGroups.set(groupKey, group);
    }
    group.members.push(ag);
    group.initialCount = Math.max(group.initialCount, mission.initialCount ?? 0);
  }

  // 2. Executa cada esquadrão com doutrina racial, formação, rally e moral coletivo
  for (const [groupKey, group] of activeGroups.entries()) {
    const targetVillage = villageMap.get(group.targetVillageId);
    if (!targetVillage) continue;
    const homeVillage = villageMap.get(group.homeVillageId);
    const doctrineId = getDoctrineForRace(homeVillage?.race);
    const squadView = evaluateSquadRuntime({
      world,
      squadId: `dip_${groupKey}`,
      doctrineId,
      members: group.members,
      initialCount: Math.max(group.initialCount, group.members.length),
      targetX: targetVillage.centerX,
      targetY: targetVillage.centerY,
      minSize: 2,
    });

    // Moral coletivo quebrado: todo o esquadrão recua em ordem para casa
    if (squadView?.routing && homeVillage) {
      for (const ag of group.members) {
        const distHome = Math.hypot(ag.x - homeVillage.centerX, ag.y - homeVillage.centerY);
        if (distHome <= 160) {
          ag.diplomaticMission = undefined;
          if (ag.alive && !ag.unconscious && !ag.inDungeonId && !ag.captiveInStructureId) {
            ag.action = 'wandering';
          }
          ag.targetPos = null;
          ag.targetId = null;
          continue;
        }
        moveEntityTowardWithBridge(ag, homeVillage.centerX, homeVillage.centerY, 42, simDt, world);
        ag.action = 'retreating';
        ag.actionLabel = `Recuando para ${homeVillage.name}`;
      }
      continue;
    }

    const groupAlreadyResolved =
      group.kind === 'war_raid' && group.members.some((m) => m.diplomaticMission?.resolved);

    const cooldownManaged = isWorldCooldownTickManaged(world);
    for (const ag of group.members) {
      const mission = ag.diplomaticMission;
      if (!mission) continue;
      if (!cooldownManaged && (ag.combatCooldown ?? 0) > 0) {
        ag.combatCooldown = Math.max(0, (ag.combatCooldown ?? 0) - simDt);
      }

      if (squadView?.phase === 'rallying') {
        squadView.getSlotWorldPos(
          ag.id,
          squadView.rallyX,
          squadView.rallyY,
          diplomaticSlotScratch
        );
        moveEntityTowardWithBridge(
          ag,
          diplomaticSlotScratch.x,
          diplomaticSlotScratch.y,
          38,
          simDt,
          world
        );
        ag.action = 'defending';
        ag.actionLabel = `Reagrupando esquadrão (${doctrineId})`;
        continue;
      }

      if (mission.kind === 'war_raid') {
        if (tryDesecrateNearbyRivalStatue(world, ag, emitEvent)) {
          mission.targetStatueId = undefined;
        }
        if (mission.targetStatueId) {
          const targetStatue = (world.lostGodStatues ?? []).find(
            (s) => s.id === mission.targetStatueId
          );
          if (
            targetStatue &&
            ag.villageId &&
            isStatueEligibleForDesecration(world, targetStatue, ag.villageId, targetVillage.id)
          ) {
            moveEntityTowardWithBridge(ag, targetStatue.x, targetStatue.y, 38, simDt, world);
            ag.action = 'defending';
            ag.actionLabel = `Rumo a ${targetStatue.name}`;
            continue;
          }
          mission.targetStatueId = undefined;
        }

        const distToTarget = Math.hypot(ag.x - targetVillage.centerX, ag.y - targetVillage.centerY);
        if (distToTarget <= 320 && !mission.arrived) {
          mission.arrived = true;
          mission.expiresSec = Math.max(mission.expiresSec, 25);
        }

        if (distToTarget > 160) {
          let destX = targetVillage.centerX;
          let destY = targetVillage.centerY;
          if (squadView) {
            squadView.getSlotWorldPos(
              ag.id,
              targetVillage.centerX,
              targetVillage.centerY,
              diplomaticSlotScratch
            );
            destX = diplomaticSlotScratch.x;
            destY = diplomaticSlotScratch.y;
          }
          // Marcha rápida com travessia de pontes em direção à periferia da vila rival
          moveEntityTowardWithBridge(ag, destX, destY, 36, simDt, world);
          ag.action = 'defending';
          ag.actionLabel = `Marchando contra ${targetVillage.name}`;
        } else {
          // Escaramuça real na borda: engaja defensores próximos sem spammar evento ou exaustão por tick
          ag.action = 'defending';
          ag.vx = 0;
          ag.vy = 0;

          if (!mission.resolved) {
            const rel = getOrCreateDiplomaticRelation(world, ag.villageId, targetVillage.id);
            if (!groupAlreadyResolved && !group.members.some((m) => m.diplomaticMission?.resolved)) {
              rel.warExhaustion = Math.min(100, rel.warExhaustion + (rel.holyWar ? 6 : 8));
              emitEvent?.(
                'settlement',
                `Escaramuça militar nos arredores de ${targetVillage.name}! Incursão liderada por ${ag.name} eleva a tensão.`,
                { x: ag.x, y: ag.y }
              );
            }
            for (const sibling of group.members) {
              if (sibling.diplomaticMission) {
                sibling.diplomaticMission.resolved = true;
                sibling.diplomaticMission.expiresSec = Math.min(
                  sibling.diplomaticMission.expiresSec,
                  12
                );
              }
            }
          }

          if ((ag.combatCooldown ?? 0) <= 0) {
            let nearestDefender: Agent | null = null;
            let bestDist = 180;
            for (const candidate of world.agents) {
              if (
                !candidate.alive ||
                candidate.unconscious ||
                candidate.isInsideHouse ||
                candidate.inDungeonId ||
                candidate.captiveInStructureId ||
                candidate.species !== 'human' ||
                candidate.lifeStage === 'child' ||
                candidate.lifeStage === 'youth' ||
                candidate.personality === 'Pacífico' ||
                candidate.villageId !== targetVillage.id
              ) {
                continue;
              }
              const d = Math.hypot(candidate.x - ag.x, candidate.y - ag.y);
              if (d < bestDist) {
                bestDist = d;
                nearestDefender = candidate;
              }
            }

            if (nearestDefender) {
              const isRanged =
                ag.equipment?.weaponKind === 'bow' ||
                ag.guildClass === 'Arqueiro' ||
                ag.guildClass === 'Mago';
              if (squadView?.isWoundedRetreat(ag.id) && homeVillage && bestDist < 85) {
                moveEntityTowardWithBridge(
                  ag,
                  homeVillage.centerX,
                  homeVillage.centerY,
                  38,
                  simDt,
                  world
                );
              } else if (bestDist > (isRanged ? 130 : 34)) {
                moveEntityTowardWithBridge(
                  ag,
                  nearestDefender.x,
                  nearestDefender.y,
                  38,
                  simDt,
                  world
                );
              } else {
                const fervor = getHolyWarCombatBonus(world, ag.villageId, nearestDefender.villageId);
                resolveAgentVsAgentAttack(
                  ag,
                  nearestDefender,
                  world,
                  rng,
                  {
                    sameFactionOnly: true,
                    ...(fervor.attack > 0
                      ? { extraAttackBonus: fervor.attack, extraDamageBonus: fervor.damage }
                      : {}),
                  },
                  emitEvent
                );
                ag.combatCooldown = 1.6;
              }
            }
          }
        }
      } else if (mission.kind === 'ally_reinforce') {
        const distToTarget = Math.hypot(ag.x - targetVillage.centerX, ag.y - targetVillage.centerY);
        if (distToTarget <= 320 && !mission.arrived) {
          mission.arrived = true;
          mission.expiresSec = Math.max(mission.expiresSec, 35);
        }
        if (distToTarget > 120) {
          let destX = targetVillage.centerX;
          let destY = targetVillage.centerY;
          if (squadView) {
            squadView.getSlotWorldPos(
              ag.id,
              targetVillage.centerX,
              targetVillage.centerY,
              diplomaticSlotScratch
            );
            destX = diplomaticSlotScratch.x;
            destY = diplomaticSlotScratch.y;
          }
          moveEntityTowardWithBridge(ag, destX, destY, 36, simDt, world);
          ag.action = 'defending';
          ag.actionLabel = `Reforçando ${targetVillage.name}`;
        } else {
          ag.action = 'defending';
          ag.vx = 0;
          ag.vy = 0;

          // Ao chegar na vila aliada, engaja invasor goblin ou guerreiro rival próximo
          if ((ag.combatCooldown ?? 0) <= 0) {
            let threat: Agent | null = null;
            let bestDist = 200;
            for (const candidate of world.agents) {
              if (!candidate.alive || candidate.unconscious || candidate.inDungeonId) continue;
              const isHostileGoblin =
                candidate.species === 'goblin' && candidate.goblinRaidState === 'raiding';
              const isHostileRaider =
                candidate.species === 'human' &&
                candidate.diplomaticMission?.kind === 'war_raid' &&
                candidate.diplomaticMission.targetVillageId === targetVillage.id &&
                candidate.villageId !== ag.villageId &&
                (!ag.villageId ||
                  !candidate.villageId ||
                  !areVillagesAllied(world, ag.villageId, candidate.villageId));
              if (!isHostileGoblin && !isHostileRaider) continue;
              const d = Math.hypot(candidate.x - ag.x, candidate.y - ag.y);
              if (d < bestDist) {
                bestDist = d;
                threat = candidate;
              }
            }

            if (threat) {
              const isRanged =
                ag.equipment?.weaponKind === 'bow' ||
                ag.guildClass === 'Arqueiro' ||
                ag.guildClass === 'Mago';
              if (bestDist > (isRanged ? 130 : 34)) {
                moveEntityTowardWithBridge(ag, threat.x, threat.y, 40, simDt, world);
              } else {
                const fervor = getHolyWarCombatBonus(world, ag.villageId, threat.villageId);
                resolveAgentVsAgentAttack(
                  ag,
                  threat,
                  world,
                  rng,
                  {
                    sameFactionOnly: true,
                    ...(fervor.attack > 0
                      ? { extraAttackBonus: fervor.attack, extraDamageBonus: fervor.damage }
                      : {}),
                  },
                  emitEvent
                );
                ag.combatCooldown = 1.5;
              }
            }
          }
        }
      }
    }
  }

  // 3. Disparo periódico bidirecional de escaramuças para vilas em Guerra e reforços de Aliança Defensiva
  if (world.diplomacy) {
    const isFreeWarrior = (a: Agent, villageId: string): boolean =>
      a.alive &&
      !a.unconscious &&
      a.hp > a.maxHp * 0.25 &&
      a.species === 'human' &&
      a.lifeStage === 'adult' &&
      a.villageId === villageId &&
      !a.isInsideHouse &&
      !isAgentBusyInExclusiveMission(a) &&
      !isSacredProphet(a) &&
      (a.guildMember ||
        a.profession === 'Caçador' ||
        a.profession === 'Construtor' ||
        a.personality === 'Corajoso');

    for (const rel of Object.values(world.diplomacy)) {
      if (rel.state === 'war') {
        const daysSinceSkirmish = world.time.totalDays - rel.lastSkirmishDay;
        if (daysSinceSkirmish < 3) continue;

        let launchedAny = false;
        const directions: Array<[string, string]> = [
          [rel.villageAId, rel.villageBId],
          [rel.villageBId, rel.villageAId],
        ];
        for (const [attackerVillageId, defenderVillageId] of directions) {
          const warriors = world.agents.filter((a) => isFreeWarrior(a, attackerVillageId));
          if (warriors.length >= 2) {
            const attackerV = villageMap.get(attackerVillageId);
            const defenderV = villageMap.get(defenderVillageId);
            const dist =
              attackerV && defenderV
                ? Math.hypot(attackerV.centerX - defenderV.centerX, attackerV.centerY - defenderV.centerY)
                : 600;
            const missionSec = Math.max(28, Math.min(420, Math.ceil(dist / 32) + 45));
            const squadSize = pickDiplomaticSquadSize(warriors.length, 'war_raid');
            const raidSquad = warriors.slice(0, squadSize);
            const rivalStatue = pickRivalStatueForRaid(world, attackerVillageId, defenderVillageId);
            clearSquadRuntime(world, `dip_war_raid::${attackerVillageId}::${defenderVillageId}`);
            for (const soldier of raidSquad) {
              soldier.diplomaticMission = {
                kind: 'war_raid',
                targetVillageId: defenderVillageId,
                expiresSec: missionSec,
                resolved: false,
                initialCount: squadSize,
                arrived: false,
                ...(rivalStatue ? { targetStatueId: rivalStatue.id } : {}),
              };
            }
            launchedAny = true;
          }
        }

        if (launchedAny) {
          rel.lastSkirmishDay = world.time.totalDays;
          rel.warExhaustion = Math.min(100, rel.warExhaustion + (rel.holyWar ? 4 : 5));
        }
      } else if (rel.state === 'defensive_alliance') {
        const threatenedByVillage = (vid: string): boolean =>
          world.activeGoblinRaid?.targetVillageId === vid ||
          world.agents.some(
            (a) =>
              a.alive &&
              a.diplomaticMission?.kind === 'war_raid' &&
              a.diplomaticMission.targetVillageId === vid
          );

        const pairDirs: Array<[string, string]> = [
          [rel.villageAId, rel.villageBId],
          [rel.villageBId, rel.villageAId],
        ];
        for (const [allyId, targetId] of pairDirs) {
          if (!threatenedByVillage(targetId)) continue;
          const alreadyReinforcing = world.agents.some(
            (a) =>
              a.alive &&
              a.villageId === allyId &&
              a.diplomaticMission?.kind === 'ally_reinforce' &&
              a.diplomaticMission.targetVillageId === targetId
          );
          if (alreadyReinforcing) continue;

          const defenders = world.agents.filter((a) => isFreeWarrior(a, allyId));
          if (defenders.length >= 1) {
            const allyV = villageMap.get(allyId);
            const targetV = villageMap.get(targetId);
            const dist =
              allyV && targetV
                ? Math.hypot(allyV.centerX - targetV.centerX, allyV.centerY - targetV.centerY)
                : 600;
            const missionSec = Math.max(28, Math.min(420, Math.ceil(dist / 32) + 45));
            const squadSize = pickDiplomaticSquadSize(defenders.length, 'ally_reinforce');
            const squad = defenders.slice(0, squadSize);
            clearSquadRuntime(world, `dip_ally_reinforce::${allyId}::${targetId}`);
            for (const soldier of squad) {
              soldier.diplomaticMission = {
                kind: 'ally_reinforce',
                targetVillageId: targetId,
                expiresSec: missionSec,
                resolved: false,
                initialCount: squadSize,
                arrived: false,
              };
            }
            if (allyV && targetV) {
              emitEvent?.(
                'settlement',
                `${allyV.name} enviou ${squad.length} reforço(s) aliado(s) para proteger ${targetV.name}!`,
                { x: allyV.centerX, y: allyV.centerY }
              );
            }
          }
        }
      }
    }
  }
}

/**
 * Atualiza comboios comerciais leves entre vilas em Pacto Comercial ou Aliança Defensiva:
 * - Máx. 2–3 comboios simultâneos no mundo
 * - Cooldown real de 5 dias (`lastCaravanDay`) por par de vilas
 * - Troca de especialidades regionais e bônus contínuo de confiança mútua
 */
export function stepInterVillageCaravans(
  world: WorldState,
  simDt: number,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): void {
  if (!world.interVillageCaravans) {
    world.interVillageCaravans = [];
  }

  const villageMap = new Map((world.villages ?? []).map((v) => [v.id, v]));
  const rules = getWorldRules(world);

  // 1. Movimentação dos comboios ativos
  for (let idx = world.interVillageCaravans.length - 1; idx >= 0; idx--) {
    const caravan: InterVillageCaravan = world.interVillageCaravans[idx];
    const fromV = villageMap.get(caravan.fromVillageId);
    const toV = villageMap.get(caravan.toVillageId);

    if (!fromV || !toV) {
      world.interVillageCaravans.splice(idx, 1);
      continue;
    }

    // Se o par entrou em guerra enquanto o comboio ia ao destino, aborta entrega e retorna imediatamente
    if (!caravan.returning && areVillagesAtWar(world, fromV.id, toV.id)) {
      if (caravan.progress <= 0.05) {
        world.interVillageCaravans.splice(idx, 1);
      } else {
        caravan.returning = true;
        caravan.progress = Math.max(0, 1 - caravan.progress);
      }
      continue;
    }

    const startX = caravan.returning ? toV.centerX : fromV.centerX;
    const startY = caravan.returning ? toV.centerY : fromV.centerY;
    const destX = caravan.returning ? fromV.centerX : toV.centerX;
    const destY = caravan.returning ? fromV.centerY : toV.centerY;

    const totalDist = Math.hypot(destX - startX, destY - startY) || 1;
    const speed = 48; // px/segundo
    const progressRate = speed / totalDist;
    const useBridgeRouting =
      caravan.progress < 0.99 &&
      world.map.river.length >= 2 &&
      isBridgeActive(world.map.bridge) &&
      progressRate * simDt < 1;

    if (useBridgeRouting) {
      const mover = {
        x: caravan.x,
        y: caravan.y,
        vx: 0,
        vy: 0,
        facing: (destX >= caravan.x ? 1 : -1) as 1 | -1,
        walkPhase: 0,
      };
      const remDist = moveEntityTowardWithBridge(mover, destX, destY, speed, simDt, world);
      caravan.x = mover.x;
      caravan.y = mover.y;
      caravan.progress =
        remDist <= 18
          ? 1
          : Math.min(0.99, Math.max(caravan.progress, 1 - remDist / totalDist));
    } else {
      caravan.progress = Math.min(1, caravan.progress + progressRate * simDt);
      caravan.x = startX + (destX - startX) * caravan.progress;
      caravan.y = startY + (destY - startY) * caravan.progress;
    }

    if (caravan.progress >= 1) {
      if (!caravan.returning) {
        // Chegou ao destino: revalida que não estão em guerra antes de entregar carga ou somar +4 trust
        const rel = getOrCreateDiplomaticRelation(world, fromV.id, toV.id);
        caravan.returning = true;
        caravan.progress = 0;
        if (rel.state === 'war') {
          continue;
        }
        rel.trust = Math.min(100, rel.trust + 4);

        // Entrega recursos na vila de destino (garante `materials` e abastece Botica para ervas)
        let extraRacialText = '';
        if (caravan.cargoKind === 'food') {
          toV.food += 15;
          recordLedgerFlow('food', 'created', 'external', 'village_stock', 15, 'inter_village_caravan_unpaired', {
            villageId: toV.id,
            time: world.time,
          });
        } else if (caravan.cargoKind === 'wood') {
          toV.wood += 15;
          recordLedgerFlow('wood', 'created', 'external', 'village_stock', 15, 'inter_village_caravan_unpaired', {
            villageId: toV.id,
            time: world.time,
          });
        } else if (caravan.cargoKind === 'herbs') {
          const hut = world.structures.find(
            (s) => s.kind === 'herbalist_hut' && s.complete && s.villageId === toV.id
          );
          if (hut) {
            hut.herbStock = (hut.herbStock ?? 0) + 6;
            recordLedgerFlow('herbs', 'created', 'external', 'apothecary', 6, 'inter_village_caravan_unpaired', {
              villageId: toV.id,
              time: world.time,
            });
          } else {
            toV.food += 10;
            recordLedgerFlow('food', 'created', 'external', 'village_stock', 10, 'inter_village_caravan_unpaired', {
              villageId: toV.id,
              time: world.time,
            });
          }
        } else {
          toV.materials = toV.materials ?? {};
          const matKey: BiomeMaterialId = caravan.cargoKind === 'iron' ? 'ironOre' : 'stone';
          toV.materials[matKey] = (toV.materials[matKey] ?? 0) + 8;
        }

        // Bônus artesanal racial quando a regra `caravanRacialItemsEnabled` está ativa
        const fromRace = fromV.race ?? 'human';
        if (rules.caravanRacialItemsEnabled && fromRace !== 'human') {
          toV.materials = toV.materials ?? {};
          const bonusMat: BiomeMaterialId =
            fromRace === 'elf' ? 'hardwood' : fromRace === 'dwarf' ? 'ironOre' : 'monsterPart';
          toV.materials[bonusMat] = (toV.materials[bonusMat] ?? 0) + 2;
          extraRacialText = ' (+ especialidade racial)';
        }

        const cargoLabelPt = CARGO_KIND_LABELS_PT[caravan.cargoKind] ?? caravan.cargoKind;
        withBackstageCause(
          'diplomacy',
          'inter_village_caravan_delivered',
          {
            villageId: toV.id,
            targetId: fromV.id,
            summary: `Comboio de ${fromV.name} entregou ${cargoLabelPt} em ${toV.name}`,
            data: { cargoKind: caravan.cargoKind, fromVillageId: fromV.id, toVillageId: toV.id },
            time: world.time,
          },
          () => {
            emitEvent?.(
              'settlement',
              `Comboio comercial de ${fromV.name} entregou remessa de ${cargoLabelPt} em ${toV.name}${extraRacialText}!`,
              { x: toV.centerX, y: toV.centerY }
            );
          }
        );
      } else {
        // Retornou à base: encerra comboio
        world.interVillageCaravans.splice(idx, 1);
      }
    }
  }

  // 2. Despacho esporádico de novos comboios entre vilas parceiras (máx. 3 simultâneos, cooldown 5 dias por par)
  if (world.interVillageCaravans.length < 3 && world.diplomacy) {
    for (const rel of Object.values(world.diplomacy)) {
      if (rel.state !== 'trade_pact' && rel.state !== 'defensive_alliance') continue;

      const lastDay = typeof rel.lastCaravanDay === 'number' ? rel.lastCaravanDay : -999;
      if (world.time.totalDays - lastDay < INTER_VILLAGE_CARAVAN_COOLDOWN_DAYS) continue;

      const hasActive = world.interVillageCaravans.some(
        (c) =>
          (c.fromVillageId === rel.villageAId && c.toVillageId === rel.villageBId) ||
          (c.fromVillageId === rel.villageBId && c.toVillageId === rel.villageAId)
      );
      if (hasActive) continue;

      const vA = villageMap.get(rel.villageAId);
      const vB = villageMap.get(rel.villageBId);
      if (!vA || !vB) continue;

      const sendFromB =
        rel.lastCaravanFromVillageId === vA.id ||
        (!rel.lastCaravanFromVillageId && lastDay >= 0);
      const fromV = sendFromB ? vB : vA;
      const toV = sendFromB ? vA : vB;
      const fromRace = fromV.race ?? 'human';
      const specialty = RACE_PROFILES[fromRace]?.tradeSpecialty ?? 'wood';

      rel.lastCaravanDay = world.time.totalDays;
      rel.lastCaravanFromVillageId = fromV.id;
      world.interVillageCaravans.push({
        id: `ivc_${world.nextId++}`,
        fromVillageId: fromV.id,
        toVillageId: toV.id,
        x: fromV.centerX,
        y: fromV.centerY,
        progress: 0,
        cargoKind: specialty,
        returning: false,
        startedDay: world.time.totalDays,
      });

      break;
    }
  }
}
