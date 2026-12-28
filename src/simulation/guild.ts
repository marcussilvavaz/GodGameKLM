import type {
  AdventurerParty,
  Agent,
  CraftedItem,
  FarmPlot,
  GuildClass,
  GuildParty,
  GuildPartyRank,
  GuildQuest,
  GuildQuestKind,
  GuildRank,
  Monster,
  ResourceNode,
  Structure,
  Village,
  WorldEventTarget,
  WorldEventType,
  WorldMapData,
  WorldState,
} from '../types/world';
import { CHUNK_HEIGHT, CHUNK_WIDTH } from '../types/world';
import {
  recordBackstageAttachment,
  recordCoinDelta,
  recordLedgerFlow,
  withBackstageCause,
} from './backstageHistory';
import {
  STRUCTURE_ECONOMY_COSTS,
  UNIQUE_SUNBLADE_ID,
  createUniqueSunbladeItem,
} from './economyTable';
import {
  applyAgentHpDelta,
  BOW_HUNTER_RANGE,
  canEquip,
  enforceAgentEquipmentProficiency,
  getHunterWeapon,
  grantCharacterXp,
  isAgentBusyInExclusiveMission,
  isWorldCooldownTickManaged,
  pushCombatTextCue,
  recoverFromUnconscious,
  resolveArcherWeaponStance,
  scoreCraftedItemForAgent,
  scoreEquippedSlotForAgent,
  stepRangedKiting,
  syncAgentHpFromHealthPct,
  tryCastClericHealingPrayer,
  tryConsumeHealingPotion,
  tryWarriorGapCloserCharge,
} from './combat';
import {
  applyCraftedItemToAgent,
  createMonsterEntity,
  getMaxGlobalMonsters,
  resolveAgentAttackMonster,
  spawnAlphaWolfPack,
  spawnLootPouch,
} from './monsters';
import { resolveAgentVsAgentAttack } from './goblins';
import { getNemesisContractRank, getNemesisFameCap, isNemesisHidden } from './nemesis';
import { ensureAgentEquipment } from './economy';
import { ensureAgentBag, MAX_AGENT_POTIONS } from './inventory';
import { syncAgentEquipmentSlots } from './equipmentSets';
import {
  isPointInWater,
  MOUNTAIN_BAND_Y,
  moveEntityTowardWithBridge,
} from './mapGenerator';
import { evaluateNaturalObstacles, overlapsBuiltObjects } from './placement';
import { getWorldRules } from './worldRules';
import { addMoodMemory } from './mood';
import { recordBondMemory } from './lifeMilestones';
import { addDiaryEntry, hasInnateTrait } from './traits';
import { notifyProtagonistEvent } from './protagonists';
import { getAgentVillage } from './villages';
import { startDungeonRun } from './dungeons';
import { areVillagesAllied, areVillagesAtWar } from './diplomacy';
import { getAgentRace } from './races';
import { notifyGuildPartyDeparture, notifyGuildPartyReturn } from './dailyLife';
import { BOTICA_POTION_PRICE, getCompletedHerbalistHut } from './medicine';
import { CARAVAN_POTION_BASE_PRICE } from './caravan';

export const GUILD_LV1_WOOD_COST = STRUCTURE_ECONOMY_COSTS.adventurer_guild_lv1.wood;
export const GUILD_LV1_MIN_POPULATION = STRUCTURE_ECONOMY_COSTS.adventurer_guild_lv1.minPopulation;
export const GUILD_LV2_WOOD_COST = STRUCTURE_ECONOMY_COSTS.adventurer_guild_lv2.wood;
export const GUILD_LV2_MIN_POPULATION = STRUCTURE_ECONOMY_COSTS.adventurer_guild_lv2.minPopulation;

export type GuildEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget
) => void;

export function findAdventurerGuildSite(
  village: Village,
  structures: Structure[],
  resources: ResourceNode[],
  map: WorldMapData,
  rng: () => number,
  farmPlots: FarmPlot[] = []
): { x: number; y: number } | null {
  const rings = [185, 225, 265, 310, 355];
  const slots = 16;

  for (const strictClear of [true, false]) {
    let bestSite: { x: number; y: number } | null = null;
    let bestScore = Infinity;

    for (const radius of rings) {
      for (let i = 0; i < slots; i++) {
        const angle = (i / slots) * Math.PI * 2 + (rng() - 0.5) * 0.16;
        const x = Math.round(village.centerX + Math.cos(angle) * radius);
        const y = Math.round(village.centerY + Math.sin(angle) * radius * 0.72);

        if (x < 120 || x > map.width - 120) continue;
        if (y < MOUNTAIN_BAND_Y + 90 || y > map.height - 120) continue;
        if (isPointInWater(x, y, map, 44)) continue;
        if (overlapsBuiltObjects(x, y, 'adventurer_guild', structures, farmPlots)) continue;

        const obs = evaluateNaturalObstacles(x, y, 'adventurer_guild', resources, map.decor);
        if (strictClear && obs.count > 0) continue;

        const score = obs.costScore * 60 + Math.abs(radius - 225);
        if (score < bestScore) {
          bestScore = score;
          bestSite = { x, y };
        }
      }
      if (bestSite) return bestSite;
    }
  }
  return null;
}

const GUILD_PARTY_NAMES = [
  'Companhia do Sol',
  'Vanguarda do Carvalho',
  'Lâminas da Aurora',
  'Sentinelas do Vale',
  'Ordem da Ponte',
  'Escudo da Clareira',
] as const;

const MAX_GUILD_PARTY_HISTORY = 6;
export const MAX_PLAYER_GUILD_CONTRACTS = 3;

function appendGuildPartyHistory(party: GuildParty, entry: string): void {
  if (!Array.isArray(party.history)) party.history = [];
  party.history.unshift(entry);
  if (party.history.length > MAX_GUILD_PARTY_HISTORY) {
    party.history.length = MAX_GUILD_PARTY_HISTORY;
  }
  recordBackstageAttachment('guildParty.history', entry, {
    data: { partyId: party.id },
  });
}

export function determineGuildClass(agent: Agent): GuildClass {
  const hasMagic = hasInnateTrait(agent, 'Afinidade Mágica');
  const isDevoutOrKind =
    hasInnateTrait(agent, 'Generoso') || agent.acquiredTraits.includes('Devoto');

  if (
    agent.profession === 'Curandeiro' ||
    (hasMagic && (agent.personality === 'Pacífico' || isDevoutOrKind))
  ) {
    return 'Clérigo';
  }
  if (
    agent.stats.vig >= 6 &&
    agent.stats.cor >= 6 &&
    (isDevoutOrKind || agent.equipment?.weaponKind === 'mace')
  ) {
    return 'Paladino';
  }
  if (
    hasMagic ||
    (agent.stats.ast >= 7 &&
      agent.stats.ast > agent.stats.agi &&
      agent.equipment?.weaponKind !== 'dagger' &&
      agent.profession !== 'Mercador')
  ) {
    return 'Mago';
  }
  if (
    agent.equipment?.weaponKind === 'dagger' ||
    hasInnateTrait(agent, 'Ganancioso') ||
    agent.profession === 'Mercador' ||
    (agent.stats.agi >= 6 &&
      agent.stats.ast >= 6 &&
      agent.profession !== 'Caçador' &&
      agent.equipment?.weaponKind !== 'bow' &&
      agent.equipment?.weaponKind !== 'crossbow')
  ) {
    return 'Ladrão';
  }
  if (
    agent.profession === 'Caçador' ||
    agent.equipment?.weaponKind === 'bow' ||
    agent.equipment?.weaponKind === 'crossbow' ||
    agent.stats.agi >= 6
  ) {
    return 'Arqueiro';
  }
  return 'Cavaleiro';
}

export function computeGuildRankForAgent(agent: Agent): GuildRank {
  const completed = agent.guildQuestsCompleted ?? 0;
  if (getAgentRace(agent) === 'human') {
    if (completed >= 4 || (agent.level >= 6 && completed >= 2)) return 'Ouro';
    if (completed >= 1 || agent.level >= 4) return 'Prata';
    return 'Bronze';
  }
  if (completed >= 5 || (agent.level >= 7 && completed >= 3)) return 'Ouro';
  if (completed >= 2 || agent.level >= 5) return 'Prata';
  return 'Bronze';
}

/**
 * Rank derivado puro do grupo (`GuildParty`) com base em `fame` e `questsCompleted`.
 * Nunca é gravado no save para evitar dessincronia em saves antigos.
 */
export function getGuildPartyRank(
  gp: Pick<GuildParty, 'fame' | 'questsCompleted'>
): GuildPartyRank {
  const fame = Math.max(0, gp.fame ?? 0);
  const completed = Math.max(0, gp.questsCompleted ?? 0);
  if (fame >= 24 || (fame >= 16 && completed >= 8)) return 'Lendário';
  if (fame >= 12 || (fame >= 8 && completed >= 4)) return 'Ouro';
  if (fame >= 4 || completed >= 2) return 'Prata';
  return 'Bronze';
}

export interface ResolvedGuildQuestTarget {
  status: 'alive' | 'dead' | 'missing';
  x: number;
  y: number;
}

/**
 * Raio canônico de zonas de perigo ("Limpar área de extração" / `dz_*`).
 * Definido aqui para evitar import circular entre `guild.ts` e `engine.ts`.
 */
export const DANGER_ZONE_RADIUS = 260;

/**
 * v0.41.2b: Reconhece contratos de limpeza de área de extração (`dz_*`),
 * com retrocompatibilidade total para saves antigos sem `targetEntityKind: 'zone'`.
 */
export function isDangerZoneHuntQuest(
  quest: Pick<GuildQuest, 'kind' | 'targetEntityKind' | 'targetZoneId' | 'targetId'>
): boolean {
  if (quest.kind !== 'hunt') return false;
  if (quest.targetEntityKind === 'zone') return true;
  if (typeof quest.targetZoneId === 'string' && quest.targetZoneId.startsWith('dz_')) return true;
  if (typeof quest.targetId === 'string' && quest.targetId.startsWith('dz_')) return true;
  return false;
}

export type DangerZoneHostile =
  | { kind: 'monster'; monster: Monster; x: number; y: number }
  | { kind: 'agent'; agent: Agent; x: number; y: number };

/**
 * Lista fechada de hostis elegíveis dentro de `DANGER_ZONE_RADIUS` (260px) de `(quest.targetX, quest.targetY)`.
 * Nunca depende de `world.dangerZones` existir em memória.
 */
export function getDangerZoneHostiles(
  world: WorldState,
  quest: Pick<GuildQuest, 'targetX' | 'targetY'>
): DangerZoneHostile[] {
  const hostiles: DangerZoneHostile[] = [];
  const zx = quest.targetX;
  const zy = quest.targetY;
  for (const mon of world.monsters ?? []) {
    if (
      mon.state !== 'dead' &&
      mon.hp > 0 &&
      !mon.dungeonId &&
      Math.hypot(mon.x - zx, mon.y - zy) <= DANGER_ZONE_RADIUS
    ) {
      hostiles.push({ kind: 'monster', monster: mon, x: mon.x, y: mon.y });
    }
  }
  for (const ag of world.agents) {
    if (
      ag.alive &&
      (ag.species === 'goblin' || ag.species === 'bandit') &&
      !ag.unconscious &&
      !ag.inDungeonId &&
      !ag.captiveInStructureId &&
      !isNemesisHidden(ag, world) &&
      Math.hypot(ag.x - zx, ag.y - zy) <= DANGER_ZONE_RADIUS
    ) {
      hostiles.push({ kind: 'agent', agent: ag, x: ag.x, y: ag.y });
    }
  }
  return hostiles;
}

export function findNearestDangerZoneHostile(
  world: WorldState,
  quest: Pick<GuildQuest, 'targetX' | 'targetY'>,
  fromX: number,
  fromY: number
): DangerZoneHostile | null {
  const hostiles = getDangerZoneHostiles(world, quest);
  if (hostiles.length === 0) return null;
  let best = hostiles[0];
  let bestDist = Math.hypot(best.x - fromX, best.y - fromY);
  for (let i = 1; i < hostiles.length; i++) {
    const h = hostiles[i];
    const d = Math.hypot(h.x - fromX, h.y - fromY);
    if (d < bestDist) {
      best = h;
      bestDist = d;
    }
  }
  return best;
}

/**
 * v0.40.9 / v0.41.2b: Resolvedor canônico de alvos de contrato.
 */
export function resolveGuildQuestTarget(
  world: WorldState,
  quest: GuildQuest
): ResolvedGuildQuestTarget {
  // v0.41.2b: Contratos de área de extração (`dz_*`) nunca retornam 'dead'/'missing'
  // (evita expiração prematura em encontros na estrada ou quando a zona já está limpa antes da chegada).
  if (isDangerZoneHuntQuest(quest)) {
    return { status: 'alive', x: quest.targetX, y: quest.targetY };
  }

  const kind =
    quest.targetEntityKind ??
    (quest.kind === 'hunt'
      ? 'monster'
      : quest.kind === 'clear_camp'
        ? 'camp'
        : quest.kind === 'clear_dungeon'
          ? 'dungeon'
          : quest.kind === 'mining'
            ? 'resource'
            : quest.kind === 'escort'
              ? 'caravan'
              : 'monster');

  if (kind === 'monster') {
    const cleanTargetId = typeof quest.targetId === 'string' ? quest.targetId.trim() : '';
    if (!cleanTargetId) return { status: 'missing', x: quest.targetX, y: quest.targetY };
    const m = (world.monsters ?? []).find((mo) => mo.id === cleanTargetId);
    if (!m) return { status: 'missing', x: quest.targetX, y: quest.targetY };
    return {
      status: m.hp > 0 && m.state !== 'dead' ? 'alive' : 'dead',
      x: m.x,
      y: m.y,
    };
  }
  if (kind === 'camp' && quest.targetId) {
    const c = (world.goblinCamps ?? []).find((cp) => cp.id === quest.targetId);
    if (!c) return { status: 'missing', x: quest.targetX, y: quest.targetY };
    return {
      status: c.state === 'active' ? 'alive' : 'dead',
      x: c.centerX,
      y: c.centerY,
    };
  }
  if (kind === 'dungeon' && quest.targetId) {
    const d = (world.dungeons ?? []).find((dg) => dg.id === quest.targetId);
    if (!d) return { status: 'missing', x: quest.targetX, y: quest.targetY };
    return {
      status: d.state === 'active' ? 'alive' : 'dead',
      x: d.x,
      y: d.y,
    };
  }
  if (kind === 'resource' && quest.targetId) {
    const r = world.resources.find((res) => res.id === quest.targetId);
    if (!r) return { status: 'missing', x: quest.targetX, y: quest.targetY };
    return { status: r.amount > 0 ? 'alive' : 'dead', x: r.x, y: r.y };
  }
  if (kind === 'caravan') {
    const car = world.merchantCaravan;
    if (!car) return { status: 'missing', x: quest.targetX, y: quest.targetY };
    return {
      status: car.travelerAlive !== false ? 'alive' : 'dead',
      x: car.x,
      y: car.y,
    };
  }
  if (kind === 'agent') {
    const cleanTargetId = typeof quest.targetId === 'string' ? quest.targetId.trim() : '';
    if (!cleanTargetId) return { status: 'missing', x: quest.targetX, y: quest.targetY };
    const ag = world.agents.find((a) => a.id === cleanTargetId);
    if (!ag || isNemesisHidden(ag, world)) {
      return { status: 'missing', x: quest.targetX, y: quest.targetY };
    }
    return { status: ag.alive ? 'alive' : 'dead', x: ag.x, y: ag.y };
  }
  return { status: 'missing', x: quest.targetX, y: quest.targetY };
}

/**
 * v0.40.9: Elegibilidade fechada para contratos Rank S (não exige nova escala de patentes):
 * >= 3 membros + (patente do grupo Ouro+ OU nível médio >= 6 dos membros selecionados que vão sair).
 */
export function isPartyEligibleForRankS(
  members: Agent[],
  guildParty?: Pick<GuildParty, 'fame' | 'questsCompleted'> | null
): boolean {
  if (members.length < 3) return false;
  if (guildParty) {
    const rank = getGuildPartyRank(guildParty);
    if (rank === 'Ouro' || rank === 'Lendário') return true;
  }
  const avgLevel =
    members.reduce((sum, m) => sum + (m.level ?? 1), 0) / Math.max(1, members.length);
  return avgLevel >= 6;
}

function isQuestLockedByLivingReturnParty(world: WorldState, questId: string): boolean {
  return (world.adventurerParties ?? []).some(
    (p) =>
      p.questId === questId &&
      (p.state === 'returning' || p.state === 'retreating') &&
      p.memberIds.some((id) => world.agents.some((a) => a.id === id && a.alive))
  );
}

export interface SettleHuntQuestsResult {
  contractFameByPartyId: Map<string, number>;
  involvedPartyIds: string[];
}

/**
 * v0.40.9 / v0.41.0 / v0.41.1: Liquida contratos hunt/Rank S/crise/Nêmesis quando o alvo
 * (monstro ou agente) morre (idempotente, sem WeakMap).
 * - Exige dano real (`hasDealtDamageToTarget === true`) E morte em combate (`isCombatDeath !== false`)
 *   para pagar recompensa.
 * - Se o alvo morrer por causas naturais (idade, fome, doença), expira sem pagamento mesmo com dano prévio.
 */
function settleHuntQuestsOnTargetDeath(
  world: WorldState,
  target: { id: string; kind: 'monster' | 'agent'; x: number; y: number },
  emitEvent?: GuildEventEmitter,
  options?: { isCombatDeath?: boolean }
): SettleHuntQuestsResult {
  const result: SettleHuntQuestsResult = {
    contractFameByPartyId: new Map<string, number>(),
    involvedPartyIds: [],
  };
  const quests = world.guildQuests;
  if (!quests || quests.length === 0) return result;
  const isCombatDeath = options?.isCombatDeath !== false;

  const targetAgent =
    target.kind === 'agent'
      ? world.agents.find((a) => a.id === target.id) ?? null
      : null;
  const targetNemesis = targetAgent?.nemesis ?? null;
  const nemesisFameCap = targetNemesis ? getNemesisFameCap(targetNemesis.rank) : null;

  for (const quest of quests) {
    if (quest.kind !== 'hunt' || quest.targetId !== target.id) continue;
    if (isDangerZoneHuntQuest(quest)) continue;
    const expectedKind = quest.targetEntityKind ?? 'monster';
    if (expectedKind !== target.kind) continue;
    if (quest.status === 'completed' || quest.status === 'expired') continue;

    if (targetNemesis) {
      const alignedRank = getNemesisContractRank(targetNemesis.rank);
      quest.questRank = alignedRank;
      quest.dangerTier = alignedRank === 'S' ? 4 : alignedRank === 'A' ? 3 : 2;
    }

    if (quest.status === 'open') {
      quest.status = 'expired';
      quest.assignedPartyId = null;
      continue;
    }

    const party = (world.adventurerParties ?? []).find(
      (p) => p.questId === quest.id || (quest.assignedPartyId && p.id === quest.assignedPartyId)
    );
    const guildParty = (world.guildParties ?? []).find(
      (gp) => gp.activeQuestId === quest.id || (party && gp.id === party.id)
    );

    if (isCombatDeath && quest.hasDealtDamageToTarget) {
      quest.status = 'completed';
      if (party) {
        party.state = 'returning';
      }
      if (guildParty) {
        guildParty.status = 'retreating';
        const rawFameGain =
          quest.questRank === 'S' || quest.isGlobalCrisis ? 4 : quest.dangerTier >= 3 ? 2 : 1;
        const fameGain =
          nemesisFameCap !== null ? Math.min(rawFameGain, nemesisFameCap) : rawFameGain;
        guildParty.fame += fameGain;
        guildParty.questsCompleted = (guildParty.questsCompleted ?? 0) + 1;
        result.contractFameByPartyId.set(
          guildParty.id,
          (result.contractFameByPartyId.get(guildParty.id) ?? 0) + fameGain
        );
        if (!result.involvedPartyIds.includes(guildParty.id)) {
          result.involvedPartyIds.push(guildParty.id);
        }
        appendGuildPartyHistory(
          guildParty,
          `Dia ${world.time.totalDays}: Concluiu "${quest.title}" (+${fameGain} Fama).`
        );
      }
      const rewardRecipients = party
        ? party.memberIds
            .map((id) => world.agents.find((a) => a.id === id))
            .filter((a): a is Agent => Boolean(a && a.alive && !a.unconscious))
        : [];
      const recipients =
        rewardRecipients.length > 0
          ? rewardRecipients
          : party
            ? party.memberIds
                .map((id) => world.agents.find((a) => a.id === id))
                .filter((a): a is Agent => Boolean(a && a.alive))
            : [];
      withBackstageCause(
        'guild',
        'guild_quest_completed',
        {
          actorId: recipients[0]?.id,
          targetId: quest.id,
          villageId: guildParty?.villageId,
          summary: `Contrato concluído: "${quest.title}"`,
          data: { kind: quest.kind, rewardCoins: quest.rewardCoins, rewardXp: quest.rewardXp },
          time: world.time,
        },
        () => {
          for (const m of recipients) {
            const share = Math.round(quest.rewardCoins / Math.max(1, recipients.length));
            m.coins += share;
            recordCoinDelta('guild_contracts', share);
            m.guildQuestsCompleted = (m.guildQuestsCompleted ?? 0) + 1;
            m.guildRank = computeGuildRankForAgent(m);
            grantCharacterXp(m, quest.rewardXp, world, emitEvent);
          }
          emitEvent?.(
            'guild',
            `Contrato "${quest.title}" concluído pelo ${guildParty ? guildParty.name : 'grupo da Guilda'}!`,
            {
              agentId: recipients[0]?.id,
              ...(target.kind === 'monster' ? { monsterId: target.id } : {}),
              x: target.x,
              y: target.y,
            }
          );
        }
      );
    } else {
      // Sem dano real causado por esta vila OU morte não-combate (idade/fome/doença):
      // encerra como 'expired' sem recompensa e sem penalidade.
      quest.status = 'expired';
      quest.assignedPartyId = null;
      const reason = !isCombatDeath
        ? 'alvo faleceu por causas naturais'
        : 'alvo abatido antes do engajamento';
      if (party && party.state !== 'returning' && party.state !== 'retreating') {
        party.state = 'returning';
        party.retreatReason = reason;
      }
      if (guildParty && guildParty.activeQuestId === quest.id) {
        guildParty.status = 'retreating';
        appendGuildPartyHistory(
          guildParty,
          `Dia ${world.time.totalDays}: "${quest.title}" encerrado (${reason}).`
        );
      }
    }
  }

  return result;
}

export function settleHuntQuestsOnMonsterDeath(
  world: WorldState,
  monster: Monster,
  emitEvent?: GuildEventEmitter,
  options?: { isCombatDeath?: boolean }
): SettleHuntQuestsResult {
  return settleHuntQuestsOnTargetDeath(
    world,
    { id: monster.id, kind: 'monster', x: monster.x, y: monster.y },
    emitEvent,
    options
  );
}

export function settleHuntQuestsOnAgentDeath(
  world: WorldState,
  agent: Agent,
  emitEvent?: GuildEventEmitter,
  options?: { isCombatDeath?: boolean }
): SettleHuntQuestsResult {
  return settleHuntQuestsOnTargetDeath(
    world,
    { id: agent.id, kind: 'agent', x: agent.x, y: agent.y },
    emitEvent,
    options
  );
}

const GUILD_GATHER_TIMEOUT_SEC = 25;
const GUILD_GATHER_RESCUE_TIMEOUT_SEC = 12;
const GUILD_MARCH_LAG_TIMEOUT_SEC = 12;
const GUILD_PORTAL_WAIT_TIMEOUT_SEC = 10;
const GUILD_TRAVEL_STUCK_SEC = 6;
const GUILD_TRAVEL_MACRO_STUCK_SEC = 22;
const GUILD_TRAVEL_PROGRESS_MIN_PX = 18;
const GUILD_TRAVEL_ANCHOR_MOVE_MIN_PX = 24;
const GUILD_TRAVEL_DETOUR_DURATION_SEC = 2.5;
const GUILD_TRAVEL_MAX_DETOURS = 2;

interface PartyGatherRuntime {
  elapsedSec: number;
  preparedIds: Set<string>;
}

interface PartyTravelProgressRuntime {
  phase: 'departing' | 'executing' | 'returning';
  targetKey: string;
  bestDist: number;
  anchorX: number;
  anchorY: number;
  blockedSec: number;
  macroStagnantSec: number;
  detourRemainingSec: number;
  detourSign: 1 | -1;
  detourAttempts: number;
}

const partyGatherStateByWorld = new WeakMap<WorldState, Map<string, PartyGatherRuntime>>();
const partyMarchLagByWorld = new WeakMap<WorldState, Map<string, Map<string, number>>>();
const partyPortalWaitByWorld = new WeakMap<WorldState, Map<string, number>>();
const partyTravelProgressByWorld = new WeakMap<WorldState, Map<string, PartyTravelProgressRuntime>>();

function getOrCreateGatherState(world: WorldState, partyId: string): PartyGatherRuntime {
  let map = partyGatherStateByWorld.get(world);
  if (!map) {
    map = new Map();
    partyGatherStateByWorld.set(world, map);
  }
  let state = map.get(partyId);
  if (!state) {
    state = { elapsedSec: 0, preparedIds: new Set() };
    map.set(partyId, state);
  }
  return state;
}

function getOrCreateMarchLagMap(world: WorldState, partyId: string): Map<string, number> {
  let map = partyMarchLagByWorld.get(world);
  if (!map) {
    map = new Map();
    partyMarchLagByWorld.set(world, map);
  }
  let inner = map.get(partyId);
  if (!inner) {
    inner = new Map();
    map.set(partyId, inner);
  }
  return inner;
}

function clearPartyTravelProgress(world: WorldState, partyId: string): void {
  partyTravelProgressByWorld.get(world)?.delete(partyId);
}

function computeDryDetourPoint(
  world: WorldState,
  leader: Agent,
  targetX: number,
  targetY: number,
  preferredSign: 1 | -1
): { x: number; y: number } {
  const dx = targetX - leader.x;
  const dy = targetY - leader.y;
  const dist = Math.hypot(dx, dy);
  const ux = dist > 0.01 ? dx / dist : 1;
  const uy = dist > 0.01 ? dy / dist : 0;
  const px = -uy;
  const py = ux;
  const candidates: Array<{ x: number; y: number }> = [
    { x: leader.x + px * preferredSign * 115 + ux * 28, y: leader.y + py * preferredSign * 115 + uy * 28 },
    { x: leader.x - px * preferredSign * 115 + ux * 28, y: leader.y - py * preferredSign * 115 + uy * 28 },
    { x: leader.x + px * preferredSign * 100 - ux * 45, y: leader.y + py * preferredSign * 100 - uy * 45 },
    { x: leader.x - px * preferredSign * 100 - ux * 45, y: leader.y - py * preferredSign * 100 - uy * 45 },
  ];
  const maxX = Math.max(40, world.map.width - 40);
  const maxY = Math.max(40, world.map.height - 40);
  for (const cand of candidates) {
    const cx = Math.max(40, Math.min(maxX, cand.x));
    const cy = Math.max(40, Math.min(maxY, cand.y));
    if (!isPointInWater(cx, cy, world.map)) {
      return { x: cx, y: cy };
    }
  }
  return {
    x: Math.max(40, Math.min(maxX, candidates[0].x)),
    y: Math.max(40, Math.min(maxY, candidates[0].y)),
  };
}

/**
 * Watchdog real de progresso de marcha (v0.40.4):
 * detecta bloqueio físico (sem deslocamento efetivo em 6s) ou oscilação prolongada
 * sem redução da distância ao destino (22s, respeitando desvios naturais até pontes),
 * tenta até 2 desvios perpendiculares em terreno seco e, persistindo,
 * sinaliza `'stuck'` para retorno seguro sem penalizar fracasso de combate.
 */
function stepPartyTravelWatchdog(
  world: WorldState,
  partyId: string,
  phase: 'departing' | 'executing' | 'returning',
  targetX: number,
  targetY: number,
  leader: Agent,
  simDt: number,
  targetKeyOverride?: string
): { status: 'ok' | 'detouring' | 'stuck'; detourX?: number; detourY?: number } {
  let map = partyTravelProgressByWorld.get(world);
  if (!map) {
    map = new Map();
    partyTravelProgressByWorld.set(world, map);
  }
  const targetKey =
    targetKeyOverride ?? `${Math.round(targetX / 16)}:${Math.round(targetY / 16)}`;
  const curDist = Math.hypot(targetX - leader.x, targetY - leader.y);
  let state = map.get(partyId);
  if (!state || state.phase !== phase || state.targetKey !== targetKey) {
    state = {
      phase,
      targetKey,
      bestDist: curDist,
      anchorX: leader.x,
      anchorY: leader.y,
      blockedSec: 0,
      macroStagnantSec: 0,
      detourRemainingSec: 0,
      detourSign: 1,
      detourAttempts: 0,
    };
    map.set(partyId, state);
    return { status: 'ok' };
  }

  if (curDist <= state.bestDist - GUILD_TRAVEL_PROGRESS_MIN_PX) {
    state.bestDist = curDist;
    state.anchorX = leader.x;
    state.anchorY = leader.y;
    state.blockedSec = 0;
    state.macroStagnantSec = 0;
    state.detourRemainingSec = 0;
    state.detourAttempts = 0;
    return { status: 'ok' };
  }

  if (state.detourRemainingSec > 0) {
    state.detourRemainingSec = Math.max(0, state.detourRemainingSec - simDt);
    state.anchorX = leader.x;
    state.anchorY = leader.y;
    const pt = computeDryDetourPoint(world, leader, targetX, targetY, state.detourSign);
    return { status: 'detouring', detourX: pt.x, detourY: pt.y };
  }

  const movedFromAnchor = Math.hypot(leader.x - state.anchorX, leader.y - state.anchorY);
  if (movedFromAnchor >= GUILD_TRAVEL_ANCHOR_MOVE_MIN_PX) {
    // Está caminhando ativamente (ex.: contornando rio até a ponte): reseta bloqueio físico, mantém cronômetro macro
    state.anchorX = leader.x;
    state.anchorY = leader.y;
    state.blockedSec = 0;
  } else {
    state.blockedSec += simDt;
  }
  state.macroStagnantSec += simDt;

  if (state.blockedSec >= GUILD_TRAVEL_STUCK_SEC || state.macroStagnantSec >= GUILD_TRAVEL_MACRO_STUCK_SEC) {
    if (state.detourAttempts < GUILD_TRAVEL_MAX_DETOURS) {
      state.detourAttempts += 1;
      state.blockedSec = 0;
      state.macroStagnantSec = 0;
      state.anchorX = leader.x;
      state.anchorY = leader.y;
      state.detourSign = state.detourAttempts % 2 === 1 ? 1 : -1;
      state.detourRemainingSec = GUILD_TRAVEL_DETOUR_DURATION_SEC;
      const pt = computeDryDetourPoint(world, leader, targetX, targetY, state.detourSign);
      return { status: 'detouring', detourX: pt.x, detourY: pt.y };
    }
    map.delete(partyId);
    return { status: 'stuck' };
  }

  return { status: 'ok' };
}

function clearPartyRuntimeState(world: WorldState, partyId: string): void {
  partyGatherStateByWorld.get(world)?.delete(partyId);
  partyMarchLagByWorld.get(world)?.delete(partyId);
  partyPortalWaitByWorld.get(world)?.delete(partyId);
  partyTravelProgressByWorld.get(world)?.delete(partyId);
}

/**
 * Aciona retorno seguro padrão por rota obstruída, reabrindo o contrato sem recompensa nem derrota de combate.
 */
function triggerPartyObstructedRetreat(
  world: WorldState,
  party: AdventurerParty,
  quest: GuildQuest,
  guildParty: GuildParty | undefined,
  leader: Agent,
  emitEvent?: GuildEventEmitter
): void {
  party.state = 'returning';
  party.retreatReason = 'rota obstruída — retorno seguro';
  if (quest.status === 'active') {
    quest.status = 'open';
    quest.assignedPartyId = null;
  }
  if (guildParty) {
    guildParty.status = 'retreating';
    appendGuildPartyHistory(
      guildParty,
      `Dia ${world.time.totalDays}: Retornou com segurança de "${quest.title}" (rota obstruída).`
    );
  }
  emitEvent?.(
    'guild',
    `${guildParty ? guildParty.name : 'Grupo da Guilda'} não conseguiu avançar até "${quest.title}" por rota obstruída e iniciou retorno seguro.`,
    { agentId: leader.id, x: leader.x, y: leader.y }
  );
}

/**
 * Preparo único executado quando o membro chega fisicamente à Guilda durante `'forming'`:
 * - equipa item do cofre da Guilda;
 * - reabastece rações até 2;
 * - compra até `MAX_AGENT_POTIONS = 2` poções (Botica primeiro, depois Caravana estacionada);
 * - pequena refeição/descanso se chegou cansado ou com fome.
 */
export function prepareMemberAtGuild(
  world: WorldState,
  member: Agent,
  guild: Structure | undefined,
  village: Village | undefined
): { potionsBought: number } {
  if (guild) {
    equipAgentFromGuildVault(
      member,
      guild,
      getWorldRules(world).strictClassProficiency
    );
  }
  const bag = ensureAgentBag(member);
  if (village && village.food >= 16) {
    const neededRations = Math.max(0, 2 - bag.travelRations);
    const pack = Math.min(neededRations, Math.max(0, Math.floor(village.food - 12)));
    if (pack > 0) {
      const prevF = village.food;
      bag.travelRations += pack;
      village.food = Math.max(0, village.food - pack);
      recordLedgerFlow('food', 'consumed', 'village_stock', 'external', prevF - village.food, 'guild_ration_pack', {
        entityId: member.id,
        villageId: village.id,
        time: world.time,
      });
    }
  }
  // Pequeno ajuste de prontidão ao descansar na Guilda
  if (member.needs.hunger >= 55 && village && village.food >= 2) {
    const prevF = village.food;
    village.food = Math.max(0, village.food - 1);
    recordLedgerFlow('food', 'consumed', 'village_stock', 'external', prevF - village.food, 'guild_rest_meal', {
      entityId: member.id,
      villageId: village.id,
      time: world.time,
    });
    member.needs.hunger = Math.max(0, member.needs.hunger - 32);
  }
  if (member.needs.energy < 55) {
    member.needs.energy = Math.min(100, member.needs.energy + 18);
  }

  let potionsBought = 0;
  // 1. Compra na Botica (`potionStock`) primeiro (mais barata: 8 moedas)
  const hut = village ? getCompletedHerbalistHut(world, village.id) : undefined;
  while (
    hut &&
    (hut.potionStock ?? 0) > 0 &&
    (bag.potions ?? 0) < MAX_AGENT_POTIONS &&
    (member.coins ?? 0) >= BOTICA_POTION_PRICE
  ) {
    member.coins = (member.coins ?? 0) - BOTICA_POTION_PRICE;
    hut.potionStock = Math.max(0, (hut.potionStock ?? 0) - 1);
    bag.potions = Math.min(MAX_AGENT_POTIONS, (bag.potions ?? 0) + 1);
    potionsBought += 1;
  }

  // 2. Complemento na Caravana estacionada (`potionOffer`, preço 12 moedas)
  const caravan = world.merchantCaravan;
  const caravanReady =
    caravan &&
    caravan.phase === 'parked' &&
    caravan.travelerAlive !== false &&
    (!village || !caravan.targetVillageId || caravan.targetVillageId === village.id);
  while (
    caravanReady &&
    (caravan.potionOffer ?? 0) > 0 &&
    (bag.potions ?? 0) < MAX_AGENT_POTIONS &&
    (member.coins ?? 0) >= CARAVAN_POTION_BASE_PRICE
  ) {
    member.coins = (member.coins ?? 0) - CARAVAN_POTION_BASE_PRICE;
    caravan.coins = (caravan.coins ?? 0) + CARAVAN_POTION_BASE_PRICE;
    caravan.potionOffer = Math.max(0, (caravan.potionOffer ?? 0) - 1);
    bag.potions = Math.min(MAX_AGENT_POTIONS, (bag.potions ?? 0) + 1);
    potionsBought += 1;
  }

  return { potionsBought };
}

function isEligibleForGuildCore(
  agent: Agent | undefined,
  villageId: string,
  world?: WorldState
): agent is Agent {
  if (
    !agent ||
    !agent.alive ||
    agent.species !== 'human' ||
    agent.lifeStage === 'child' ||
    agent.lifeStage === 'youth' ||
    Boolean(agent.captiveInStructureId) ||
    agent.action === 'captive' ||
    Boolean(agent.inDungeonId)
  ) {
    return false;
  }
  if (agent.villageId === villageId) return true;
  if (world && agent.villageId && areVillagesAllied(world, villageId, agent.villageId)) {
    return true;
  }
  return false;
}

/**
 * Helper único (v0.37.2): desvincula um agente de qualquer `AdventurerParty` de superfície,
 * limpa `agent.partyId = null` e opcionalmente aciona `handleGuildPartyMemberLoss`.
 */
export function detachAgentFromParty(
  world: WorldState,
  agent: Agent,
  options?: {
    notifyLossReason?: string;
    emitEvent?: GuildEventEmitter;
  }
): void {
  const prevPartyId = agent.partyId;
  if (prevPartyId && Array.isArray(world.adventurerParties)) {
    const party = world.adventurerParties.find((p) => p.id === prevPartyId);
    if (party) {
      party.memberIds = party.memberIds.filter((id) => id !== agent.id);
      if (party.leaderId === agent.id && party.memberIds.length > 0) {
        party.leaderId = party.memberIds[0];
      }
    }
  }
  agent.partyId = null;
  if (options?.notifyLossReason) {
    handleGuildPartyMemberLoss(world, agent.id, options.notifyLossReason, options.emitEvent);
  }
}

/**
 * Helper único (v0.37.2): varre e limpa `partyId` órfãos em agentes que não pertencem a
 * nenhuma `AdventurerParty` ativa na superfície nem a uma `ActiveDungeonRun` em curso.
 */
export function clearOrphanPartyIds(world: WorldState): number {
  const validMembersByParty = new Map<string, Set<string>>();
  for (const p of world.adventurerParties ?? []) {
    validMembersByParty.set(p.id, new Set(p.memberIds));
  }
  const activeDungeonMemberIds = new Set<string>();
  for (const run of world.dungeonRuns ?? []) {
    for (const id of run.memberIds) {
      activeDungeonMemberIds.add(id);
    }
  }

  let cleared = 0;
  for (const ag of world.agents) {
    if (!ag.partyId) continue;
    const inActiveDungeon = Boolean(ag.inDungeonId) && activeDungeonMemberIds.has(ag.id);
    const inSurfaceParty = Boolean(validMembersByParty.get(ag.partyId)?.has(ag.id));
    if (!inActiveDungeon && !inSurfaceParty) {
      ag.partyId = null;
      cleared++;
    }
  }
  return cleared;
}

/**
 * Garante sucessão automática caso o líder ou vice-líder de um grupo persistente morra/aposente.
 */
export function handleGuildPartyMemberLoss(
  world: WorldState,
  lostAgentId: string,
  reason = 'baixa em serviço',
  emitEvent?: GuildEventEmitter
): void {
  const parties = world.guildParties;
  if (!parties || parties.length === 0) return;

  for (let i = parties.length - 1; i >= 0; i--) {
    const gp = parties[i];
    const wasLeader = gp.leaderId === lostAgentId;
    const wasVice = gp.viceLeaderId === lostAgentId;
    const wasContractor = gp.contractorIds.includes(lostAgentId);
    if (!wasLeader && !wasVice && !wasContractor) continue;

    gp.contractorIds = gp.contractorIds.filter((id) => id !== lostAgentId);
    const lostAgent = world.agents.find((a) => a.id === lostAgentId);

    if (wasLeader) {
      let promotedLeader: Agent | undefined;
      if (gp.viceLeaderId) {
        const vice = world.agents.find((a) => a.id === gp.viceLeaderId);
        if (isEligibleForGuildCore(vice, gp.villageId, world)) {
          promotedLeader = vice;
        }
      }
      if (!promotedLeader) {
        const takenIds = new Set<string>();
        for (const other of parties) {
          if (other.id === gp.id) continue;
          takenIds.add(other.leaderId);
          if (other.viceLeaderId) takenIds.add(other.viceLeaderId);
        }
        const pool = world.agents
          .filter(
            (a) =>
              isEligibleForGuildCore(a, gp.villageId, world) &&
              a.id !== lostAgentId &&
              !takenIds.has(a.id) &&
              (gp.contractorIds.includes(a.id) || a.guildMember)
          )
          .sort((a, b) => b.level * 10 + b.xp - (a.level * 10 + a.xp));
        promotedLeader = pool[0];
      }

      if (!promotedLeader) {
        parties.splice(i, 1);
        continue;
      }

      gp.leaderId = promotedLeader.id;
      gp.contractorIds = gp.contractorIds.filter((id) => id !== promotedLeader!.id);
      promotedLeader.guildMember = true;
      if (gp.viceLeaderId === promotedLeader.id) {
        gp.viceLeaderId = null;
      }
      appendGuildPartyHistory(
        gp,
        `Dia ${world.time.totalDays}: ${promotedLeader.name} assumiu a liderança após ${lostAgent?.name ?? 'líder anterior'} (${reason}).`
      );
      emitEvent?.(
        'guild',
        `${promotedLeader.name} assumiu a liderança de ${gp.name} após ${reason}.`,
        { agentId: promotedLeader.id, x: promotedLeader.x, y: promotedLeader.y }
      );
    }

    if (wasVice && gp.viceLeaderId === lostAgentId) {
      gp.viceLeaderId = null;
    }

    if (!gp.viceLeaderId) {
      const takenIds = new Set<string>();
      for (const other of parties) {
        takenIds.add(other.leaderId);
        if (other.viceLeaderId) takenIds.add(other.viceLeaderId);
      }
      const nextVice = world.agents
        .filter(
          (a) =>
            isEligibleForGuildCore(a, gp.villageId, world) &&
            a.id !== gp.leaderId &&
            !takenIds.has(a.id) &&
            (gp.contractorIds.includes(a.id) || a.guildMember)
        )
        .sort(
          (a, b) =>
            (gp.contractorIds.includes(b.id) ? 20 : 0) +
            b.level * 10 +
            (b.guildQuestsCompleted ?? 0) * 5 -
            ((gp.contractorIds.includes(a.id) ? 20 : 0) +
              a.level * 10 +
              (a.guildQuestsCompleted ?? 0) * 5)
        )[0];
      if (nextVice) {
        gp.viceLeaderId = nextVice.id;
        gp.contractorIds = gp.contractorIds.filter((id) => id !== nextVice.id);
        nextVice.guildMember = true;
      }
    }
  }
}

export function syncGuildParties(
  world: WorldState,
  emitEvent?: GuildEventEmitter
): void {
  const parties = world.guildParties;
  if (!parties || parties.length === 0) return;

  for (let i = parties.length - 1; i >= 0; i--) {
    const gp = parties[i];
    if (!gp) continue;
    const leader = world.agents.find((a) => a.id === gp.leaderId);
    if (!isEligibleForGuildCore(leader, gp.villageId, world)) {
      handleGuildPartyMemberLoss(world, gp.leaderId, 'baixa ou afastamento', emitEvent);
      continue;
    }
    if (gp.viceLeaderId) {
      const vice = world.agents.find((a) => a.id === gp.viceLeaderId);
      if (gp.viceLeaderId === gp.leaderId || !isEligibleForGuildCore(vice, gp.villageId, world)) {
        handleGuildPartyMemberLoss(world, gp.viceLeaderId, 'baixa ou afastamento', emitEvent);
      }
    }
  }

  // Deduplica líderes/vices que eventualmente tenham acabado registrados em mais de uma equipe persistente
  const seenCoreIds = new Set<string>();
  for (let i = 0; i < parties.length; i++) {
    const gp = parties[i];
    if (!gp) continue;
    if (seenCoreIds.has(gp.leaderId)) {
      const takenIds = new Set<string>(seenCoreIds);
      for (const other of parties) {
        if (other.id === gp.id) continue;
        takenIds.add(other.leaderId);
        if (other.viceLeaderId) takenIds.add(other.viceLeaderId);
      }
      let replacement: Agent | undefined;
      if (gp.viceLeaderId && !takenIds.has(gp.viceLeaderId)) {
        const vice = world.agents.find((a) => a.id === gp.viceLeaderId);
        if (isEligibleForGuildCore(vice, gp.villageId, world)) {
          replacement = vice;
        }
      }
      if (!replacement) {
        replacement = world.agents
          .filter(
            (a) =>
              isEligibleForGuildCore(a, gp.villageId, world) &&
              !takenIds.has(a.id) &&
              (gp.contractorIds.includes(a.id) || a.guildMember)
          )
          .sort((a, b) => b.level * 10 + b.xp - (a.level * 10 + a.xp))[0];
      }
      if (!replacement) {
        parties.splice(i, 1);
        i--;
        continue;
      }
      gp.leaderId = replacement.id;
      gp.contractorIds = gp.contractorIds.filter((id) => id !== replacement!.id);
      if (gp.viceLeaderId === replacement.id) gp.viceLeaderId = null;
      replacement.guildMember = true;
    }
    seenCoreIds.add(gp.leaderId);

    if (gp.viceLeaderId && (gp.viceLeaderId === gp.leaderId || seenCoreIds.has(gp.viceLeaderId))) {
      gp.viceLeaderId = null;
    }
    if (!gp.viceLeaderId) {
      const takenIds = new Set<string>(seenCoreIds);
      for (const other of parties) {
        takenIds.add(other.leaderId);
        if (other.viceLeaderId) takenIds.add(other.viceLeaderId);
      }
      const nextVice = world.agents
        .filter(
          (a) =>
            isEligibleForGuildCore(a, gp.villageId, world) &&
            a.id !== gp.leaderId &&
            !takenIds.has(a.id) &&
            (gp.contractorIds.includes(a.id) || a.guildMember)
        )
        .sort(
          (a, b) =>
            (gp.contractorIds.includes(b.id) ? 20 : 0) +
            b.level * 10 +
            (b.guildQuestsCompleted ?? 0) * 5 -
            ((gp.contractorIds.includes(a.id) ? 20 : 0) +
              a.level * 10 +
              (a.guildQuestsCompleted ?? 0) * 5)
        )[0];
      if (nextVice) {
        gp.viceLeaderId = nextVice.id;
        gp.contractorIds = gp.contractorIds.filter((id) => id !== nextVice.id);
        nextVice.guildMember = true;
      }
    }
    if (gp.viceLeaderId) {
      seenCoreIds.add(gp.viceLeaderId);
    }
  }
}

export function syncVillageGuildMembership(world: WorldState): void {
  const defaultVillageId = world.villages[0]?.id;
  const completedGuildVillageIds = new Set(
    world.structures
      .filter((s) => s.kind === 'adventurer_guild' && s.complete)
      .map((s) => s.villageId || defaultVillageId)
      .filter((id): id is string => Boolean(id))
  );
  if (completedGuildVillageIds.size === 0) return;

  const strictClassProficiency = getWorldRules(world).strictClassProficiency;
  for (const agent of world.agents) {
    if (
      !agent.alive ||
      agent.species !== 'human' ||
      agent.lifeStage === 'child' ||
      agent.lifeStage === 'youth'
    ) {
      continue;
    }
    if (agent.captiveInStructureId || agent.action === 'captive') continue;

    const agentVillageId = agent.villageId || defaultVillageId;
    if (!agent.guildMember && (!agentVillageId || !completedGuildVillageIds.has(agentVillageId))) {
      continue;
    }

    const eligible =
      agent.guildMember ||
      agent.profession === 'Caçador' ||
      agent.profession === 'Curandeiro' ||
      agent.stats.cor >= 6 ||
      agent.stats.vig >= 6 ||
      agent.stats.agi >= 6 ||
      agent.personality === 'Corajoso';

    if (eligible && !agent.guildMember) {
      agent.guildMember = true;
      agent.guildClass = determineGuildClass(agent);
      agent.guildRank = computeGuildRankForAgent(agent);
      agent.guildQuestsCompleted = agent.guildQuestsCompleted ?? 0;
      enforceAgentEquipmentProficiency(agent, { strictClassProficiency });
    } else if (agent.guildMember) {
      agent.guildClass = agent.guildClass ?? determineGuildClass(agent);
      agent.guildRank = computeGuildRankForAgent(agent);
      enforceAgentEquipmentProficiency(agent, { strictClassProficiency });
    }
  }

  syncGuildParties(world);
}

/**
 * v0.41.1: Alinha contratos de Nêmesis já existentes (inclusive carregados de saves antigos)
 * para o rank estrito de `nemesis.rank` (1->B, 2->A, 3->S), preservando grupos que já aceitaram a missão.
 */
export function syncNemesisQuestRanks(world: WorldState): boolean {
  const quests = world.guildQuests;
  if (!Array.isArray(quests) || quests.length === 0) return false;
  let changed = false;

  for (const quest of quests) {
    if (quest.kind !== 'hunt') continue;
    if (quest.status !== 'open' && quest.status !== 'active') continue;
    const targetId = typeof quest.targetId === 'string' ? quest.targetId.trim() : '';
    if (!targetId) continue;
    if (quest.targetEntityKind && quest.targetEntityKind !== 'agent') continue;

    const target = world.agents.find((a) => a.id === targetId);
    if (!target?.nemesis) continue;

    const expectedRank = getNemesisContractRank(target.nemesis.rank);
    const expectedDangerTier = expectedRank === 'S' ? 4 : expectedRank === 'A' ? 3 : 2;
    if (quest.targetEntityKind !== 'agent') {
      quest.targetEntityKind = 'agent';
      changed = true;
    }
    if (quest.questRank !== expectedRank) {
      quest.questRank = expectedRank;
      changed = true;
    }
    if (quest.dangerTier !== expectedDangerTier) {
      quest.dangerTier = expectedDangerTier;
      changed = true;
    }
  }

  return changed;
}

export function refreshGuildQuestBoard(
  world: WorldState,
  rng: () => number,
  emitEvent?: GuildEventEmitter,
  targetVillageId?: string
): GuildQuest[] {
  const completedGuilds = world.structures.filter(
    (s) =>
      s.kind === 'adventurer_guild' &&
      s.complete &&
      (!targetVillageId || s.villageId === targetVillageId)
  );
  if (completedGuilds.length === 0) return world.guildQuests ?? [];

  if (!Array.isArray(world.guildQuests)) {
    world.guildQuests = [];
  }

  // Expira contratos antigos ou já concluídos
  for (const q of world.guildQuests) {
    if (q.status === 'open' && world.time.totalDays > q.expiresDay) {
      q.status = 'expired';
    }
  }
  world.guildQuests = world.guildQuests.filter(
    (q) => q.status === 'open' || q.status === 'active'
  );
  // v0.41.1: Alinha contratos de Nêmesis já existentes ao nemesis.rank preservando grupos aceitos
  syncNemesisQuestRanks(world);

  for (const guild of completedGuilds) {
    const guildVillageId = guild.villageId;
    const villageQuests = world.guildQuests.filter(
      (q) => !q.villageId || q.villageId === guildVillageId
    );
    const existingKinds = new Set(villageQuests.map((q) => q.kind));
    const existingTargets = new Set(
      villageQuests.map((q) => q.targetId).filter((id): id is string => Boolean(id))
    );
    // v0.40.9: Evita reabrir contrato enquanto grupo vivo anterior ainda está em returning/retreating
    for (const ap of world.adventurerParties ?? []) {
      if (ap.villageId && ap.villageId !== guildVillageId) continue;
      if (ap.state !== 'returning' && ap.state !== 'retreating') continue;
      if (!ap.memberIds.some((id) => world.agents.some((a) => a.id === id && a.alive))) continue;
      if (ap.targetId) existingTargets.add(ap.targetId);
    }

    const maxBoardQuests = guild.level >= 2 ? 4 : 3;
    const nonPlayerCount = () =>
      (world.guildQuests ?? []).filter(
        (q) => q.source !== 'player' && (!q.villageId || q.villageId === guildVillageId)
      ).length;

    // v0.40.9 (Bloco A): Mobilização Global contra Liches vivos (fora da trava Rank S; aceita grupos >= 2)
    for (const lich of world.monsters ?? []) {
      if (lich.species !== 'lich' || lich.hp <= 0 || lich.state === 'dead') continue;
      if (existingTargets.has(lich.id)) continue;
      const q: GuildQuest = {
        id: `quest_${world.nextId++}`,
        villageId: guildVillageId,
        kind: 'hunt',
        title: `Mobilização: ${lich.name}`,
        dangerTier: 4,
        questRank: 'S',
        targetEntityKind: 'monster',
        isGlobalCrisis: true,
        targetX: lich.x,
        targetY: lich.y,
        targetId: lich.id,
        rewardCoins: 60,
        rewardXp: 140,
        createdDay: world.time.totalDays,
        expiresDay: world.time.totalDays + 14,
        status: 'open',
        source: 'board',
      };
      world.guildQuests.unshift(q);
      existingKinds.add('hunt');
      existingTargets.add(lich.id);
    }

    // v0.40.9 (Bloco A): Contratos Rank S para chefes locais vivos (Dragão, Golem, Rei Slime)
    const localBossSpecies = new Set<string>(['dragon', 'golem', 'king_slime']);
    for (const boss of world.monsters ?? []) {
      if (!localBossSpecies.has(boss.species) || boss.hp <= 0 || boss.state === 'dead') continue;
      if (existingTargets.has(boss.id)) continue;
      if (nonPlayerCount() >= maxBoardQuests + 1) break;
      const q: GuildQuest = {
        id: `quest_${world.nextId++}`,
        villageId: guildVillageId,
        kind: 'hunt',
        title: `Contrato Rank S: ${boss.name}`,
        dangerTier: 4,
        questRank: 'S',
        targetEntityKind: 'monster',
        targetX: boss.x,
        targetY: boss.y,
        targetId: boss.id,
        rewardCoins: 55,
        rewardXp: 120,
        createdDay: world.time.totalDays,
        expiresDay: world.time.totalDays + 10,
        status: 'open',
        source: 'board',
      };
      world.guildQuests.push(q);
      existingKinds.add('hunt');
      existingTargets.add(boss.id);
    }

    // v0.41.0: Contratos de recompensa contra Nêmesis vivos e visíveis (escala Rank B -> A -> S; Nêmesis Rank S segue elegibilidade normal)
    const activeNemeses = world.agents
      .filter(
        (a) =>
          a.alive &&
          (a.species === 'goblin' || a.species === 'bandit') &&
          Boolean(a.nemesis) &&
          !isNemesisHidden(a, world) &&
          !existingTargets.has(a.id)
      )
      .sort((a, b) => (b.nemesis?.notoriety ?? 0) - (a.nemesis?.notoriety ?? 0));
    for (const nem of activeNemeses) {
      if (nonPlayerCount() >= maxBoardQuests + 1) break;
      const np = nem.nemesis!;
      // v0.41.1: Alinhamento estrito ao nemesis.rank (1 -> B, 2 -> A, 3 -> S)
      const questRank: GuildQuest['questRank'] = getNemesisContractRank(np.rank);
      const isRankS = questRank === 'S';
      const isRankA = questRank === 'A';
      const dangerTier = isRankS ? 4 : isRankA ? 3 : 2;
      const scarBonusCoins = np.scarred ? 12 : 0;
      const scarBonusXp = np.scarred ? 25 : 0;
      const q: GuildQuest = {
        id: `quest_${world.nextId++}`,
        villageId: guildVillageId,
        kind: 'hunt',
        title: `${np.scarred ? 'Recompensa (Retornado)' : 'Caçada a Nêmesis'}: ${nem.name}, ${np.epithet}`,
        dangerTier,
        questRank,
        targetEntityKind: 'agent',
        targetX: Math.round(nem.x),
        targetY: Math.round(nem.y),
        targetId: nem.id,
        rewardCoins: (isRankS ? 48 : isRankA ? 34 : 24) + scarBonusCoins,
        rewardXp: (isRankS ? 110 : isRankA ? 75 : 52) + scarBonusXp,
        createdDay: world.time.totalDays,
        expiresDay: world.time.totalDays + 9,
        status: 'open',
        source: 'board',
      };
      world.guildQuests.push(q);
      existingKinds.add('hunt');
      existingTargets.add(nem.id);
    }

    // 1. Contrato prioritário de resgate se houver cativa em cativeiro goblin
    const occupiedCage = world.structures.find(
      (s) => s.kind === 'goblin_cage' && Boolean(s.captiveAgentId)
    );
    if (occupiedCage && !existingTargets.has(occupiedCage.id) && nonPlayerCount() < maxBoardQuests) {
      const captive = world.agents.find((a) => a.id === occupiedCage.captiveAgentId && a.alive);
      if (!captive || !captive.villageId || captive.villageId === guildVillageId) {
        const q: GuildQuest = {
          id: `quest_${world.nextId++}`,
          villageId: guildVillageId,
          kind: 'rescue_captive',
          title: `Resgatar ${captive?.name ?? 'Prisioneira'}`,
          dangerTier: 2,
          targetX: occupiedCage.x,
          targetY: occupiedCage.y,
          targetId: occupiedCage.id,
          captiveAgentId: captive?.id ?? occupiedCage.captiveAgentId ?? null,
          rewardCoins: 24,
          rewardXp: 45,
          createdDay: world.time.totalDays,
          expiresDay: world.time.totalDays + 5,
          status: 'open',
          source: 'board',
        };
        world.guildQuests.unshift(q);
        existingKinds.add('rescue_captive');
        existingTargets.add(occupiedCage.id);
        emitEvent?.('guild', `Mural da Guilda: novo contrato "${q.title}"!`, {
          structureId: guild.id,
          x: occupiedCage.x,
          y: occupiedCage.y,
        });
      }
    }

  // 2. Diretriz do Diretor Macro (se aplicável)
  const dir = world.macroDirector?.activeDirective;
  if (
    dir &&
    dir.expiresDay >= world.time.totalDays &&
    dir.questFocus &&
    !existingKinds.has(dir.questFocus) &&
    nonPlayerCount() < maxBoardQuests
  ) {
    const village = getAgentVillage(world, { villageId: guild.villageId, x: guild.x, y: guild.y });
    const tx =
      dir.expeditionTarget?.x ??
      (dir.targetChunk
        ? dir.targetChunk.x * CHUNK_WIDTH + CHUNK_WIDTH * 0.5
        : (village?.centerX ?? world.map.width * 0.5) + (rng() > 0.5 ? 1100 : -1100));
    const ty =
      dir.expeditionTarget?.y ??
      (dir.targetChunk
        ? dir.targetChunk.y * CHUNK_HEIGHT + CHUNK_HEIGHT * 0.5
        : (village?.centerY ?? world.map.height * 0.5) + (rng() > 0.5 ? 600 : -600));
    world.guildQuests.push({
      id: `quest_${world.nextId++}`,
      villageId: guildVillageId,
      kind: dir.questFocus,
      title: dir.missionTitle || 'Expedição Estratégica da Guilda',
      dangerTier: guild.level >= 2 ? 3 : 2,
      targetX: Math.round(tx),
      targetY: Math.round(ty),
      targetChunk: dir.targetChunk,
      rewardCoins: 20,
      rewardXp: 40,
      createdDay: world.time.totalDays,
      expiresDay: Math.min(dir.expiresDay, world.time.totalDays + 4),
      status: 'open',
      source: 'macro',
    });
    existingKinds.add(dir.questFocus);
  }

  // 3. Contrato de Limpeza de Dungeon ativa
  if (!existingKinds.has('clear_dungeon') && nonPlayerCount() < maxBoardQuests) {
    const candidateDungeons = (world.dungeons ?? []).filter(
      (d) =>
        d.state === 'active' &&
        !existingTargets.has(d.id) &&
        (guild.level >= 2 || d.dangerTier <= 2)
    );
    if (candidateDungeons.length > 0) {
      const picked = candidateDungeons[Math.floor(rng() * candidateDungeons.length)];
      world.guildQuests.push({
        id: `quest_${world.nextId++}`,
        villageId: guildVillageId,
        kind: 'clear_dungeon',
        title: `Purgar ${picked.name}`,
        dangerTier: picked.dangerTier,
        targetX: picked.x,
        targetY: picked.y,
        targetId: picked.id,
        targetDungeonId: picked.id,
        rewardCoins: 14 + picked.dangerTier * 6,
        rewardXp: 30 + picked.dangerTier * 15,
        createdDay: world.time.totalDays,
        expiresDay: world.time.totalDays + 6,
        status: 'open',
        source: 'board',
      });
      existingKinds.add('clear_dungeon');
      existingTargets.add(picked.id);
    }
  }

  // 4. Contrato de Mineração em biomas vizinhos
  if (!existingKinds.has('mining') && nonPlayerCount() < maxBoardQuests) {
    const veins = world.resources.filter(
      (r) =>
        (r.kind === 'ore_vein_iron' || r.kind === 'ore_vein_arcane') &&
        r.amount > 0 &&
        !existingTargets.has(r.id)
    );
    if (veins.length > 0) {
      const vein = veins[Math.floor(rng() * veins.length)];
      world.guildQuests.push({
        id: `quest_${world.nextId++}`,
        villageId: guildVillageId,
        kind: 'mining',
        title:
          vein.kind === 'ore_vein_arcane'
            ? 'Extração de Cristal Arcano'
            : 'Expedição de Minério de Ferro',
        dangerTier: vein.kind === 'ore_vein_arcane' ? 3 : 1,
        targetX: vein.x,
        targetY: vein.y,
        targetId: vein.id,
        targetMaterial: vein.kind === 'ore_vein_arcane' ? 'arcaneCrystal' : 'ironOre',
        rewardCoins: vein.kind === 'ore_vein_arcane' ? 22 : 12,
        rewardXp: 26,
        createdDay: world.time.totalDays,
        expiresDay: world.time.totalDays + 5,
        status: 'open',
        source: 'board',
      });
      existingKinds.add('mining');
      existingTargets.add(vein.id);
    }
  }

  // 5. Limpeza de Acampamento Goblin ou Caçada/Escolta
  const activeCamp = (world.goblinCamps ?? []).find(
    (c) => c.state === 'active' && !existingTargets.has(c.id)
  );
  if (
    activeCamp &&
    !existingKinds.has('clear_camp') &&
    nonPlayerCount() < maxBoardQuests &&
    world.agents.filter((a) => a.alive && a.species === 'human').length >= 9
  ) {
    world.guildQuests.push({
      id: `quest_${world.nextId++}`,
      villageId: guildVillageId,
      kind: 'clear_camp',
      title: `Conter ${activeCamp.name}`,
      dangerTier: 3,
      targetX: activeCamp.centerX,
      targetY: activeCamp.centerY,
      targetId: activeCamp.id,
      targetCampId: activeCamp.id,
      rewardCoins: 28,
      rewardXp: 50,
      createdDay: world.time.totalDays,
      expiresDay: world.time.totalDays + 6,
      status: 'open',
      source: 'board',
    });
    existingKinds.add('clear_camp');
  } else if (!existingKinds.has('hunt') && nonPlayerCount() < maxBoardQuests) {
    const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human').length;
    const eliteSet = new Set<string>([
      'king_slime',
      'alpha_wolf',
      'spider_matriarch',
      'skeleton_knight',
    ]);
    let targetMonster = (world.monsters ?? []).find(
      (m) => m.hp > 0 && m.state !== 'dead' && eliteSet.has(m.species) && !existingTargets.has(m.id)
    );

    // Passo 6B.1 + v0.40.7: a partir do Dia 12 e >= 7 humanos vivos, pode surgir contrato de caça a Elites
    // (Rei Slime nasce exclusivamente pelos Campos de Slimes ou masmorras — nunca duplicado pela Guilda)
    if (
      !targetMonster &&
      world.time.totalDays >= 12 &&
      aliveHumans >= 7 &&
      (world.monsters?.filter((m) => m.state !== 'dead').length ?? 0) < getMaxGlobalMonsters(world)
    ) {
      const candidateDungeon = (world.dungeons ?? []).find(
        (d) =>
          d.state === 'active' &&
          !d.isBossLair &&
          (d.guardianSpecies === 'wolf' ||
            d.guardianSpecies === 'spider' ||
            d.guardianSpecies === 'skeleton')
      );
      if (candidateDungeon) {
        const eliteBySpecies: Record<string, 'alpha_wolf' | 'spider_matriarch' | 'skeleton_knight'> = {
          wolf: 'alpha_wolf',
          spider: 'spider_matriarch',
          skeleton: 'skeleton_knight',
        };
        const eliteSp = eliteBySpecies[candidateDungeon.guardianSpecies];
        const alreadyAlive = (world.monsters ?? []).some(
          (m) => m.state !== 'dead' && m.species === eliteSp
        );
        if (eliteSp && !alreadyAlive) {
          if (!world.monsters) world.monsters = [];
          if (eliteSp === 'alpha_wolf') {
            const pack = spawnAlphaWolfPack(
              world,
              candidateDungeon.x,
              candidateDungeon.y + 24,
              candidateDungeon.id,
              rng
            );
            if (pack && pack.length === 3) {
              world.monsters.push(...pack);
              targetMonster = pack[0];
              emitEvent?.(
                'monster',
                `Batedores avistaram a matilha de ${targetMonster.name} rondando ${candidateDungeon.name}!`,
                { monsterId: targetMonster.id, x: targetMonster.x, y: targetMonster.y }
              );
            }
          } else {
            const spawnedElite = createMonsterEntity(
              `mon_elite_${world.nextId++}`,
              eliteSp,
              Math.round(candidateDungeon.x + 28),
              Math.round(candidateDungeon.y + 30),
              candidateDungeon.id,
              rng
            );
            spawnedElite.homeX = candidateDungeon.x;
            spawnedElite.homeY = candidateDungeon.y + 18;
            world.monsters.push(spawnedElite);
            targetMonster = spawnedElite;
            emitEvent?.(
              'monster',
              `Batedores avistaram o Elite ${spawnedElite.name} rondando ${candidateDungeon.name}!`,
              { monsterId: spawnedElite.id, x: spawnedElite.x, y: spawnedElite.y }
            );
          }
        }
      }
    }

    if (!targetMonster) {
      targetMonster = (world.monsters ?? []).find(
        (m) => m.hp > 0 && !m.isBoss && !existingTargets.has(m.id)
      );
    }

    if (targetMonster) {
      const isElite = eliteSet.has(targetMonster.species);
      world.guildQuests.push({
        id: `quest_${world.nextId++}`,
        villageId: guildVillageId,
        kind: 'hunt',
        title: isElite ? `Caçada de Elite: ${targetMonster.name}` : `Caçar ${targetMonster.name}`,
        dangerTier: targetMonster.dangerTier,
        questRank: targetMonster.dangerTier >= 4 ? 'S' : isElite ? 'A' : targetMonster.dangerTier >= 2 ? 'B' : 'C',
        targetEntityKind: 'monster',
        targetX: targetMonster.x,
        targetY: targetMonster.y,
        targetId: targetMonster.id,
        rewardCoins: isElite ? 32 : 12 + targetMonster.dangerTier * 4,
        rewardXp: isElite ? 75 : 24 + targetMonster.dangerTier * 10,
        createdDay: world.time.totalDays,
        expiresDay: world.time.totalDays + (isElite ? 6 : 4),
        status: 'open',
        source: 'board',
      });
      existingKinds.add('hunt');
    }
  }

    guild.lastQuestRefreshDay = world.time.totalDays;
  }

  return world.guildQuests;
}

export function equipAgentFromGuildVault(
  agent: Agent,
  guild: Structure,
  strictClassProficiency = true
): CraftedItem | null {
  if (!guild.complete || guild.kind !== 'adventurer_guild') return null;
  const vault = guild.guildVault ?? [];
  if (vault.length === 0) return null;

  let bestIdx = -1;
  let bestGain = 0;

  for (let i = 0; i < vault.length; i++) {
    const item = vault[i];
    if (!canEquip(agent, item, { strictClassProficiency }).ok) continue;
    const currentScore = scoreEquippedSlotForAgent(agent, item.slot);
    const candidateScore = scoreCraftedItemForAgent(agent, item);
    const gain = candidateScore - currentScore;
    if (gain > bestGain) {
      bestGain = gain;
      bestIdx = i;
    }
  }

  if (bestIdx < 0) return null;
  const chosen = vault[bestIdx];
  if (
    applyCraftedItemToAgent(
      agent,
      chosen,
      strictClassProficiency ? undefined : { rules: { strictClassProficiency: false } }
    )
  ) {
    vault.splice(bestIdx, 1);
    guild.guildVault = vault;
    return chosen;
  }
  return null;
}

export interface PlayerGuildContractParams {
  kind: GuildQuestKind;
  title?: string;
  dangerTier?: 1 | 2 | 3 | 4;
  targetX: number;
  targetY: number;
  targetId?: string | null;
  targetCampId?: string | null;
  targetDungeonId?: string | null;
  targetZoneId?: string | null;
  fundedBy: 'coins' | 'faith' | 'free';
  villageId?: string;
}

export type PlayerGuildContractResult =
  | { ok: true; quest: GuildQuest; party: AdventurerParty | null }
  | { ok: false; reason: string };

/**
 * Permite ao Jogador postar contratos patrocinados pela Guilda (máx. 3 ativos).
 * Custo por Tier (1 / 2 / 3+): 25 / 45 / 70 moedas (barraca/aldeia) ou 15 / 25 / 35 Fé divina (0 em Modo Livre).
 */
export function postPlayerGuildContract(
  world: WorldState,
  params: PlayerGuildContractParams,
  rng: () => number = Math.random,
  emitEvent?: GuildEventEmitter
): PlayerGuildContractResult {
  const guild = world.structures.find(
    (s) =>
      s.kind === 'adventurer_guild' &&
      s.complete &&
      (!params.villageId || s.villageId === params.villageId)
  );
  if (!guild) {
    return { ok: false, reason: 'É necessário construir uma Guilda dos Aventureiros concluída.' };
  }

  if (!Array.isArray(world.guildQuests)) {
    world.guildQuests = [];
  }

  const activePlayerCount = world.guildQuests.filter(
    (q) => q.source === 'player' && (q.status === 'open' || q.status === 'active')
  ).length;
  if (activePlayerCount >= MAX_PLAYER_GUILD_CONTRACTS) {
    return {
      ok: false,
      reason: `Limite de ${MAX_PLAYER_GUILD_CONTRACTS} contratos ativos do jogador atingido.`,
    };
  }

  const tier: 1 | 2 | 3 | 4 = params.dangerTier ?? 2;
  const fundedBy: 'coins' | 'faith' | 'free' =
    world.freeFaithMode && params.fundedBy === 'free' ? 'free' : params.fundedBy;

  if (fundedBy === 'coins') {
    const costCoins = tier >= 3 ? 70 : tier === 2 ? 45 : 25;
    const stall = world.structures.find(
      (s) => s.kind === 'market_stall' && s.complete && s.villageId === guild.villageId
    );
    const contributors = world.agents
      .filter(
        (a) =>
          a.alive &&
          a.species === 'human' &&
          a.villageId === guild.villageId &&
          a.lifeStage !== 'child' &&
          a.lifeStage !== 'youth' &&
          a.coins > 0
      )
      .sort((a, b) => b.coins - a.coins);

    const totalAvailable =
      (stall?.stallCoins ?? 0) + contributors.reduce((acc, a) => acc + Math.max(0, a.coins), 0);
    if (totalAvailable < costCoins) {
      return {
        ok: false,
        reason: `Moedas insuficientes (${Math.floor(totalAvailable)}/${costCoins}).`,
      };
    }

    let remaining = costCoins;
    if (stall && (stall.stallCoins ?? 0) > 0) {
      const take = Math.min(remaining, stall.stallCoins ?? 0);
      stall.stallCoins = (stall.stallCoins ?? 0) - take;
      remaining -= take;
    }
    for (const c of contributors) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, c.coins);
      c.coins -= take;
      remaining -= take;
    }
    const spent = costCoins - remaining;
    if (spent > 0) {
      recordCoinDelta('guild_contracts', -spent);
    }
  } else if (fundedBy === 'faith') {
    const costFaith = world.freeFaithMode ? 0 : tier >= 3 ? 35 : tier === 2 ? 25 : 15;
    const currentFaith = world.divineFaith ?? 100;
    if (currentFaith < costFaith) {
      return {
        ok: false,
        reason: `Fé insuficiente (${Math.floor(currentFaith)}/${costFaith}).`,
      };
    }
    world.divineFaith = Math.max(0, currentFaith - costFaith);
  } else if (!world.freeFaithMode) {
    return { ok: false, reason: 'Modo Livre desativado; escolha moedas ou Fé.' };
  }

  const defaultTitle =
    params.kind === 'clear_camp'
      ? 'Contrato: Conter Acampamento Goblin'
      : params.kind === 'clear_dungeon'
        ? 'Contrato: Purgar Masmorra'
        : params.kind === 'escort'
          ? 'Contrato: Escolta Estratégica'
          : params.kind === 'mining'
            ? 'Contrato: Extração Periférica'
            : 'Contrato: Caçada Prioritária';

  const quest: GuildQuest = {
    id: `quest_${world.nextId++}`,
    villageId: guild.villageId,
    kind: params.kind,
    title: params.title?.trim() || defaultTitle,
    dangerTier: tier,
    targetX: Math.round(params.targetX),
    targetY: Math.round(params.targetY),
    targetId: params.targetId ?? params.targetCampId ?? params.targetDungeonId ?? null,
    targetCampId: params.targetCampId ?? null,
    targetDungeonId: params.targetDungeonId ?? null,
    targetZoneId: params.targetZoneId ?? null,
    rewardCoins: tier >= 3 ? 38 : tier === 2 ? 24 : 15,
    rewardXp: tier >= 3 ? 65 : tier === 2 ? 42 : 28,
    createdDay: world.time.totalDays,
    expiresDay: world.time.totalDays + 6,
    status: 'open',
    source: 'player',
    fundedBy,
  };
  world.guildQuests.unshift(quest);

  emitEvent?.('guild', `Novo contrato do jogador publicado na Guilda: "${quest.title}".`, {
    structureId: guild.id,
    x: quest.targetX,
    y: quest.targetY,
  });

  const party = formAdventurerParty(world, rng, emitEvent, guild.villageId);
  return { ok: true, quest, party };
}

export function formAdventurerParty(
  world: WorldState,
  rng: () => number,
  emitEvent?: GuildEventEmitter,
  targetVillageId?: string
): AdventurerParty | null {
  const completedGuilds = world.structures.filter(
    (s) =>
      s.kind === 'adventurer_guild' &&
      s.complete &&
      (!targetVillageId || s.villageId === targetVillageId)
  );
  if (completedGuilds.length === 0) return null;

  if (!Array.isArray(world.adventurerParties)) {
    world.adventurerParties = [];
  }
  if (!Array.isArray(world.guildParties)) {
    world.guildParties = [];
  }

  // Teto global leve proporcional às vilas permitindo até 6 grupos em Guilda Lv.2
  const globalPartyCap = Math.min(18, Math.max(2, world.villages.length * 6));
  if (world.adventurerParties.length >= globalPartyCap) return null;

  syncVillageGuildMembership(world);
  const allQuests = refreshGuildQuestBoard(world, rng, emitEvent, targetVillageId);

  for (const guild of completedGuilds) {
    const village = getAgentVillage(world, { villageId: guild.villageId, x: guild.x, y: guild.y });
    const villageId = village?.id ?? guild.villageId;
    const maxPartiesForVillage = guild.level >= 2 ? 6 : 2;
    const villageActiveParties = world.adventurerParties.filter(
      (p) => (p.villageId ?? world.villages[0]?.id) === villageId
    ).length;
    if (villageActiveParties >= maxPartiesForVillage) continue;

    const quests = allQuests.filter(
      (q) =>
        q.status === 'open' &&
        (!q.villageId || q.villageId === villageId) &&
        !isQuestLockedByLivingReturnParty(world, q.id)
    );
    const questPriority = (q: GuildQuest): number => {
      if (q.source === 'player') return 0;
      if (q.isGlobalCrisis) return 1;
      if (q.kind === 'rescue_captive') return 2;
      if (q.kind === 'clear_dungeon') return 3;
      if (q.source === 'macro') return 4;
      if (q.source === 'auto') return 5;
      return 6;
    };
    const orderedOpenQuests = [...quests].sort((a, b) => questPriority(a) - questPriority(b));

    for (const openQuest of orderedOpenQuests) {
      const formed = formAdventurerPartyForGuild(world, guild, village, villageId, openQuest, emitEvent);
      if (formed) return formed;
    }
  }

  return null;
}

function formAdventurerPartyForGuild(
  world: WorldState,
  guild: Structure,
  village: WorldState['villages'][number] | undefined,
  villageId: string,
  openQuest: GuildQuest,
  emitEvent?: GuildEventEmitter
): AdventurerParty | null {
  const activeParties = world.adventurerParties ?? (world.adventurerParties = []);
  const persistentParties = world.guildParties ?? (world.guildParties = []);
  const busyIds = new Set(activeParties.flatMap((p) => p.memberIds));

  // Calcula reserva civil mínima (>= 2 adultos livres) por vila participante (local + aliadas/pacto comercial)
  const villageSpareSlots = new Map<string, number>();
  const getVillageSpare = (vId: string): number => {
    if (villageSpareSlots.has(vId)) return villageSpareSlots.get(vId)!;
    const totalAdults = world.agents.filter(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        a.villageId === vId &&
        a.lifeStage !== 'child' &&
        a.lifeStage !== 'youth' &&
        !a.captiveInStructureId
    ).length;
    const busyAdults = world.agents.filter(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        a.villageId === vId &&
        a.lifeStage !== 'child' &&
        a.lifeStage !== 'youth' &&
        !a.captiveInStructureId &&
        (busyIds.has(a.id) || Boolean(a.inDungeonId))
    ).length;
    const spare = Math.max(0, totalAdults - busyAdults - 2);
    villageSpareSlots.set(vId, spare);
    return spare;
  };

  const isUrgentCombat =
    openQuest.kind === 'rescue_captive' || openQuest.kind === 'clear_camp';
  const minHealth = isUrgentCombat ? 55 : 65;
  const minEnergy = isUrgentCombat ? 40 : 55;
  const maxHunger = isUrgentCombat ? 65 : 55;

  const rescueCaptive: Agent | null =
    openQuest.kind === 'rescue_captive'
      ? (() => {
          const cage = world.structures.find(
            (s) => s.id === openQuest.targetId && s.kind === 'goblin_cage'
          );
          if (!cage?.captiveAgentId) return null;
          return world.agents.find((a) => a.id === cage.captiveAgentId && a.alive) ?? null;
        })()
      : null;

  const localSpare = getVillageSpare(villageId);
  const alliedVillageIds = (world.villages ?? [])
    .map((v) => v.id)
    .filter((id) => id !== villageId && areVillagesAllied(world, villageId, id));

  let totalDispatchCapacity = localSpare;
  for (const allyId of alliedVillageIds) {
    totalDispatchCapacity += Math.min(2, getVillageSpare(allyId));
  }
  if (localSpare < 1) return null;

  const isEligibleCandidate = (a: Agent) => {
    if (
      !a.alive ||
      a.species !== 'human' ||
      !(
        a.villageId === villageId ||
        (Boolean(a.villageId) && areVillagesAllied(world, villageId, a.villageId))
      ) ||
      a.lifeStage === 'child' ||
      isAgentBusyInExclusiveMission(a) ||
      a.action === 'captive' ||
      (a.action === 'building' && a.profession === 'Construtor') ||
      busyIds.has(a.id)
    ) {
      return false;
    }
    const isDirectFamilyForRescue =
      Boolean(rescueCaptive) &&
      (a.partnerId === rescueCaptive!.id ||
        rescueCaptive!.partnerId === a.id ||
        Boolean(rescueCaptive!.parents?.includes(a.id)) ||
        Boolean(a.parents?.includes(rescueCaptive!.id)) ||
        a.childrenIds.includes(rescueCaptive!.id) ||
        rescueCaptive!.childrenIds.includes(a.id));
    const reqEnergy = isDirectFamilyForRescue ? minEnergy - 8 : minEnergy;
    const reqMaxHunger = isDirectFamilyForRescue ? maxHunger + 10 : maxHunger;
    if (a.needs.health < minHealth || a.needs.energy < reqEnergy || a.needs.hunger >= reqMaxHunger) {
      return false;
    }
    if (a.lifeStage === 'youth') {
      return isUrgentCombat && a.age >= 14;
    }
    return getVillageSpare(a.villageId) > 0;
  };

  const candidates = world.agents.filter(isEligibleCandidate);
  const eligibleYouthCount = isUrgentCombat
    ? candidates.filter((c) => c.lifeStage === 'youth').length
    : 0;
  if (totalDispatchCapacity + Math.min(2, eligibleYouthCount) < 2) return null;
  if (candidates.length < 2) return null;

  const getRescueBondScore = (ag: Agent): number => {
    if (!rescueCaptive) return 0;
    let bonus = 0;
    if (ag.partnerId === rescueCaptive.id || rescueCaptive.partnerId === ag.id) {
      bonus += 32;
    }
    const isParentOrChild =
      Boolean(rescueCaptive.parents?.includes(ag.id)) ||
      Boolean(ag.parents?.includes(rescueCaptive.id)) ||
      ag.childrenIds.includes(rescueCaptive.id) ||
      rescueCaptive.childrenIds.includes(ag.id);
    if (isParentOrChild) {
      bonus += 24;
    }
    const affinity = Math.max(
      ag.relationships?.[rescueCaptive.id]?.affinity ?? 0,
      rescueCaptive.relationships?.[ag.id]?.affinity ?? 0
    );
    if (affinity >= 45) {
      bonus += 14;
    }
    if (ag.personality === 'Corajoso') {
      bonus += 10;
    }
    if (ag.profession === 'Caçador' || ag.profession === 'Curandeiro') {
      bonus += 6;
    }
    return bonus;
  };

  const baseScore = (ag: Agent) =>
    (ag.villageId === villageId ? 4 : 0) +
    (ag.guildMember ? 12 : 0) +
    (ag.profession === 'Caçador' ? 8 : ag.profession === 'Curandeiro' ? 6 : 0) +
    ag.stats.cor +
    ag.stats.vig +
    ag.level * 2 +
    getRescueBondScore(ag) +
    (ag.lifeStage === 'youth' ? -8 : 0);

  const sorted = [...candidates].sort((a, b) => baseScore(b) - baseScore(a));
  const candidateById = new Map(sorted.map((c) => [c.id, c]));
  const maxPersistentGroups = guild.level >= 2 ? 6 : 2;
  const villagePersistentGroups = persistentParties.filter((gp) => gp.villageId === villageId);

  let guildParty = villagePersistentGroups.find(
    (gp) =>
      gp.status === 'idle' &&
      candidateById.has(gp.leaderId) &&
      (!gp.viceLeaderId || candidateById.has(gp.viceLeaderId))
  );

  // Meta dinâmica de tamanho por missão (permite esquadrões de 3–4 mesmo na Guilda Lv.1)
  const desiredSize =
    openQuest.kind === 'rescue_captive' ||
    openQuest.kind === 'clear_camp' ||
    openQuest.kind === 'clear_dungeon'
      ? 4
      : openQuest.kind === 'escort' ||
          (openQuest.kind === 'hunt' && openQuest.dangerTier >= 2)
        ? openQuest.dangerTier >= 3
          ? 4
          : 3
        : guild.level >= 2 && totalDispatchCapacity >= 3
          ? 3
          : 2;

  const takenFromVillage = new Map<string, number>();
  let youthContractorsTaken = 0;
  const canTakeCandidate = (ag: Agent): boolean => {
    if (ag.lifeStage === 'youth') {
      return isUrgentCombat && youthContractorsTaken < 2;
    }
    const used = takenFromVillage.get(ag.villageId) ?? 0;
    return used < getVillageSpare(ag.villageId);
  };
  const registerMember = (ag: Agent) => {
    members.push(ag);
    if (ag.lifeStage === 'youth') {
      youthContractorsTaken += 1;
    } else {
      takenFromVillage.set(ag.villageId, (takenFromVillage.get(ag.villageId) ?? 0) + 1);
    }
  };

  let members: Agent[] = [];
  if (guildParty) {
    const leader = candidateById.get(guildParty.leaderId)!;
    if (leader.lifeStage !== 'youth' && canTakeCandidate(leader)) {
      registerMember(leader);
    }
    const vice = guildParty.viceLeaderId ? candidateById.get(guildParty.viceLeaderId) : undefined;
    if (vice && vice.id !== leader.id && vice.lifeStage !== 'youth' && canTakeCandidate(vice)) {
      registerMember(vice);
    }
  } else {
    const localLeader = sorted.find(
      (c) => c.villageId === villageId && c.lifeStage !== 'youth' && canTakeCandidate(c)
    );
    if (localLeader) registerMember(localLeader);
  }

  // Completa vagas (núcleo adulto primeiro; depois contratados temporários adultos e, em missões urgentes, jovens >= 14)
  while (members.length < desiredSize) {
    const currentRaces = new Set(members.map((m) => getAgentRace(m)));
    const remaining = sorted.filter(
      (c) => !members.some((m) => m.id === c.id) && canTakeCandidate(c)
    );
    if (remaining.length === 0) break;

    const adultRemaining = remaining.filter((c) => c.lifeStage !== 'youth');
    const pool =
      members.length < 2 && adultRemaining.length > 0 ? adultRemaining : remaining;

    const picked =
      openQuest.kind === 'rescue_captive' && getRescueBondScore(pool[0]) >= 14
        ? pool[0]
        : (pool.find((c) => !currentRaces.has(getAgentRace(c))) ?? pool[0]);
    registerMember(picked);
  }

  if (members.length < 2) return null;

  // v0.40.9: Trava Rank S (não aplicada a mobilização global isGlobalCrisis contra Lich)
  if (openQuest.questRank === 'S' && !openQuest.isGlobalCrisis) {
    if (!isPartyEligibleForRankS(members, guildParty)) {
      return null;
    }
  }

  if (!guildParty && villagePersistentGroups.length < maxPersistentGroups) {
    const usedNames = new Set(persistentParties.map((gp) => gp.name));
    const partyName =
      GUILD_PARTY_NAMES.find((n) => !usedNames.has(n)) ??
      `Companhia ${persistentParties.length + 1}`;
    const adultVice = members.slice(1).find((m) => m.lifeStage !== 'youth') ?? null;
    const coreIdSet = new Set([members[0].id, ...(adultVice ? [adultVice.id] : [])]);
    guildParty = {
      id: `gp_${world.nextId++}`,
      name: partyName,
      villageId,
      fame: 0,
      history: [
        adultVice
          ? `Dia ${world.time.totalDays}: Grupo fundado por ${members[0].name} e ${adultVice.name}.`
          : `Dia ${world.time.totalDays}: Grupo fundado sob liderança de ${members[0].name}.`,
      ],
      leaderId: members[0].id,
      viceLeaderId: adultVice?.id ?? null,
      contractorIds: members.filter((m) => !coreIdSet.has(m.id)).map((m) => m.id),
      activeQuestId: openQuest.id,
      status: 'gathering',
      inDungeonId: null,
      activeDungeonRunId: null,
      deepestFloorByTheme: {},
      questsCompleted: 0,
      questsFailed: 0,
      defeatMarks: 0,
    };
    persistentParties.push(guildParty);
  }

  if (members.length < 2) return null;

  const partyId = guildParty?.id ?? `party_${world.nextId++}`;
  const coreIds = new Set(
    guildParty
      ? [guildParty.leaderId, guildParty.viceLeaderId].filter((id): id is string => Boolean(id))
      : members
          .slice(0, 2)
          .filter((m) => m.lifeStage !== 'youth')
          .map((m) => m.id)
  );
  if (guildParty) {
    guildParty.contractorIds = members.filter((m) => !coreIds.has(m.id)).map((m) => m.id);
    guildParty.activeQuestId = openQuest.id;
    guildParty.status = 'gathering';
    guildParty.inDungeonId = null;
  }

  const isExpandedMap = world.map.width > 7200;
  const maxDays = (openQuest.dangerTier >= 3 ? 3 : 2) + (isExpandedMap ? 1 : 0);
  const party: AdventurerParty = {
    id: partyId,
    villageId,
    leaderId: members[0].id,
    memberIds: members.map((m) => m.id),
    questId: openQuest.id,
    state: 'forming',
    targetX: openQuest.targetX,
    targetY: openQuest.targetY,
    targetId: openQuest.targetId ?? null,
    startedDay: world.time.totalDays,
    maxDays,
    carryingUnconsciousId: null,
  };

  clearPartyRuntimeState(world, partyId);
  getOrCreateGatherState(world, partyId);

  for (const member of members) {
    const isCoreMember = coreIds.has(member.id);
    // Apenas o núcleo fixo (leaderId / viceLeaderId) vira guildMember permanente; contratados civis permanecem temporários
    if (isCoreMember) {
      member.guildMember = true;
    }
    member.guildClass = member.guildClass ?? determineGuildClass(member);
    member.guildRank = computeGuildRankForAgent(member);
    enforceAgentEquipmentProficiency(member, {
      strictClassProficiency: getWorldRules(world).strictClassProficiency,
    });
    member.partyId = partyId;
    member.isInsideHouse = false;
    member.action = 'wandering';
    member.actionLabel = `Reunindo para: ${openQuest.title}`;
    member.targetPos = { x: guild.x, y: guild.y };
    member.targetId = guild.id;
  }

  openQuest.status = 'active';
  openQuest.assignedPartyId = partyId;
  activeParties.push(party);

  withBackstageCause(
    'guild',
    'guild_party_gathering',
    {
      actorId: members[0].id,
      targetId: guild.id,
      villageId: guild.villageId,
      time: world.time,
      summary: `${guildParty ? guildParty.name : 'Grupo da Guilda'} reunindo para: ${openQuest.title}`,
      data: { questId: openQuest.id, memberCount: members.length },
    },
    () => {
      emitEvent?.(
        'guild',
        `${guildParty ? guildParty.name : 'Grupo da Guilda'} (${members.map((m) => m.name).join(', ')}) está se reunindo na Guilda para: ${openQuest.title}.`,
        { agentId: members[0].id, structureId: guild.id, x: guild.x, y: guild.y }
      );
    }
  );

  return party;
}

export function shouldPartyRetreatCollectively(
  party: AdventurerParty,
  world: WorldState
): { retreat: boolean; reason: string | null } {
  const members = party.memberIds
    .map((id) => world.agents.find((a) => a.id === id))
    .filter((a): a is Agent => Boolean(a && a.alive));

  if (members.length === 0) {
    return { retreat: true, reason: 'grupo desfeito' };
  }

  const guildParty = (world.guildParties ?? []).find((gp) => gp.id === party.id);
  if (guildParty?.status === 'in_dungeon' || members.some((m) => Boolean(m.inDungeonId))) {
    return { retreat: false, reason: null };
  }

  if (party.carryingUnconsciousId || members.some((m) => m.unconscious)) {
    return { retreat: true, reason: 'carregando aliado inconsciente' };
  }

  if (world.time.totalDays - party.startedDay >= party.maxDays) {
    return { retreat: true, reason: `prazo máximo de ${party.maxDays} dias atingido` };
  }

  const village = getAgentVillage(world, members[0]);
  const vx = village?.centerX ?? world.map.width * 0.5;
  const vy = village?.centerY ?? world.map.height * 0.5;

  const guildStructure = world.structures.find(
    (s) =>
      s.kind === 'adventurer_guild' &&
      s.complete &&
      (!village || s.villageId === village.id)
  );
  const homeAnchorX = guildStructure?.x ?? vx;
  const homeAnchorY = guildStructure?.y ?? vy;

  let lowHpCount = 0;
  let noRationWoundedCount = 0;
  for (const m of members) {
    if (m.needs.health < 35) lowHpCount++;
    const distFromGuild = Math.hypot(m.x - homeAnchorX, m.y - homeAnchorY);
    const exemptFormingNearGuild = party.state === 'forming' && distFromGuild < 250;
    if (
      !exemptFormingNearGuild &&
      !m.unconscious &&
      m.needs.hunger >= 78 &&
      (m.bag?.travelRations ?? 0) <= 0
    ) {
      return { retreat: true, reason: 'fome crítica sem rações de viagem' };
    }
    const distFromHome = Math.hypot(m.x - vx, m.y - vy);
    if (
      !exemptFormingNearGuild &&
      distFromHome > 680 &&
      (m.bag?.travelRations ?? 0) <= 0 &&
      m.needs.health < 65
    ) {
      noRationWoundedCount++;
    }
  }

  const activeQuest = (world.guildQuests ?? []).find((q) => q.id === party.questId);
  const isRescueMission = activeQuest?.kind === 'rescue_captive';
  const lowHpThreshold = isRescueMission
    ? Math.floor(members.length * 0.5) + 1 // Estritamente > 50% em missões de resgate
    : Math.ceil(members.length * 0.5);
  const half = Math.ceil(members.length * 0.5);

  if (lowHpCount >= lowHpThreshold) {
    return { retreat: true, reason: 'baixa vitalidade do grupo (< 35%)' };
  }
  if (noRationWoundedCount >= half) {
    return { retreat: true, reason: 'sem rações de viagem em expedição' };
  }

  return { retreat: false, reason: null };
}

export function stepAdventurerParties(
  world: WorldState,
  simDt: number,
  rng: () => number,
  emitEvent?: GuildEventEmitter
): void {
  syncGuildParties(world, emitEvent);

  const parties = world.adventurerParties;
  if (!parties || parties.length === 0) {
    clearOrphanPartyIds(world);
    return;
  }

  for (let i = parties.length - 1; i >= 0; i--) {
    const party = parties[i];
    const guildParty = (world.guildParties ?? []).find((gp) => gp.id === party.id);
    const hasMembersInDungeon =
      guildParty?.status === 'in_dungeon' ||
      party.memberIds.some((id) => {
        const ag = world.agents.find((a) => a.id === id);
        return Boolean(ag && ag.alive && ag.inDungeonId);
      });

    // Se o grupo já cruzou um portal e está sob controle de `stepDungeonRuns`, remove o wrapper de superfície
    // liberando `partyId` de membros atrasados/inconscientes que ficaram fora, SEM resetar `guildParty`.
    if (hasMembersInDungeon) {
      for (const id of party.memberIds) {
        const ag = world.agents.find((a) => a.id === id);
        if (ag && !ag.inDungeonId && ag.partyId === party.id) {
          ag.partyId = null;
          if (ag.alive && !ag.unconscious && !ag.captiveInStructureId) {
            ag.action = 'wandering';
            ag.actionLabel = 'Retornando à vila';
          }
        }
      }
      clearPartyRuntimeState(world, party.id);
      parties.splice(i, 1);
      continue;
    }

    const members = party.memberIds
      .map((id) => world.agents.find((a) => a.id === id))
      .filter((a): a is Agent => Boolean(a && a.alive && !a.inDungeonId));

    const village =
      (party.villageId ? world.villages.find((v) => v.id === party.villageId) : undefined) ??
      getAgentVillage(world, members[0]);
    const guild =
      world.structures.find(
        (s) => s.kind === 'adventurer_guild' && s.complete && (!village || s.villageId === village.id)
      ) ?? world.structures.find((s) => s.kind === 'adventurer_guild' && s.complete);
    const homeX = guild?.x ?? village?.centerX ?? world.map.width * 0.5;
    const homeY = guild?.y ?? village?.centerY ?? world.map.height * 0.5;

    if (members.length === 0) {
      // v0.40.9: Em TPK real (0 membros vivos), destrava o contrato para outro grupo assumir
      if (party.questId) {
        const failedQuest = (world.guildQuests ?? []).find((q) => q.id === party.questId);
        if (failedQuest && failedQuest.status === 'active') {
          failedQuest.status = 'open';
          failedQuest.assignedPartyId = null;
        }
      }
      if (guildParty) {
        guildParty.status = 'idle';
        guildParty.activeQuestId = null;
        guildParty.contractorIds = [];
      }
      clearPartyRuntimeState(world, party.id);
      parties.splice(i, 1);
      continue;
    }

    const quest = (world.guildQuests ?? []).find((q) => q.id === party.questId);

    // Clérigos ativos lançam Prece de Cura em aliados feridos e membros consomem rações em campo
    const consciousMembers = members.filter((m) => !m.unconscious);
    const cooldownManaged = isWorldCooldownTickManaged(world);
    for (const cm of consciousMembers) {
      if (!cooldownManaged) {
        if ((cm.combatCooldown ?? 0) > 0) {
          cm.combatCooldown = Math.max(0, (cm.combatCooldown ?? 0) - simDt);
        }
        if ((cm.potionCooldownSec ?? 0) > 0) {
          cm.potionCooldownSec = Math.max(0, (cm.potionCooldownSec ?? 0) - simDt);
        }
      }
      if (cm.needs.hunger >= 60) {
        if ((cm.bag?.travelRations ?? 0) > 0 && cm.bag) {
          cm.bag.travelRations -= 1;
          cm.needs.hunger = Math.max(0, cm.needs.hunger - 48);
          cm.needs.energy = Math.min(100, cm.needs.energy + 8);
        } else if (
          village &&
          village.food >= 1 &&
          Math.hypot(cm.x - village.centerX, cm.y - village.centerY) <= 260
        ) {
          const prevF = village.food;
          village.food = Math.max(0, village.food - 1);
          recordLedgerFlow('food', 'consumed', 'village_stock', 'external', prevF - village.food, 'guild_party_eat', {
            entityId: cm.id,
            villageId: village.id,
            time: world.time,
          });
          cm.needs.hunger = Math.max(0, cm.needs.hunger - 45);
        }
      }
      if (cm.guildClass === 'Clérigo') {
        tryCastClericHealingPrayer(cm, world, rng);
      }
    }

    // Fase 1: Reunião universal e preparo na Guilda (`forming`) antes de qualquer missão externa
    if (party.state === 'forming') {
      if (guildParty) guildParty.status = 'gathering';
      const gatherState = getOrCreateGatherState(world, party.id);
      gatherState.elapsedSec += simDt;
      const maxGatherSec =
        quest?.kind === 'rescue_captive'
          ? GUILD_GATHER_RESCUE_TIMEOUT_SEC
          : GUILD_GATHER_TIMEOUT_SEC;

      let allAtGuild = consciousMembers.length > 0;
      for (const m of consciousMembers) {
        const dist = moveEntityTowardWithBridge(m, homeX, homeY, 62, simDt, world);
        m.action = 'wandering';
        m.actionLabel = quest ? `Reunindo para: ${quest.title}` : 'Reunindo na Guilda';
        m.targetPos = { x: homeX, y: homeY };
        if (dist <= 110 && !gatherState.preparedIds.has(m.id)) {
          gatherState.preparedIds.add(m.id);
          prepareMemberAtGuild(world, m, guild, village);
        }
        if (dist > 120) {
          allAtGuild = false;
        }
      }

      if (allAtGuild || gatherState.elapsedSec >= maxGatherSec) {
        // Na saída, descarta retardatários presos/inconscientes fora do raio da Guilda
        const readyMembers = consciousMembers.filter(
          (m) => Math.hypot(m.x - homeX, m.y - homeY) <= 120
        );
        const droppedMembers = members.filter((m) => !readyMembers.includes(m));
        const isRankSDepartureBlocked =
          Boolean(quest && quest.questRank === 'S' && !quest.isGlobalCrisis) &&
          !isPartyEligibleForRankS(readyMembers, guildParty);
        if (readyMembers.length < 2 || isRankSDepartureBlocked) {
          // Cancela saída sem penalizar defeatMarks nem questsFailed
          for (const m of members) {
            m.partyId = null;
            if (m.alive && !m.unconscious && !m.captiveInStructureId) {
              m.action = 'wandering';
              m.actionLabel = 'Reunião cancelada';
            }
            m.targetPos = null;
            m.targetId = null;
          }
          if (quest && quest.status === 'active') {
            quest.status = 'open';
            quest.assignedPartyId = null;
          }
          if (guildParty) {
            guildParty.status = 'idle';
            guildParty.activeQuestId = null;
            guildParty.contractorIds = [];
          }
          clearPartyRuntimeState(world, party.id);
          parties.splice(i, 1);
          continue;
        }

        for (const dm of droppedMembers) {
          dm.partyId = null;
          if (dm.alive && !dm.unconscious && !dm.captiveInStructureId) {
            dm.action = 'wandering';
          }
          dm.targetPos = null;
          dm.targetId = null;
        }
        party.memberIds = readyMembers.map((m) => m.id);
        party.leaderId = readyMembers[0].id;
        if (guildParty) {
          const coreIds = new Set(
            [guildParty.leaderId, guildParty.viceLeaderId].filter((id): id is string => Boolean(id))
          );
          guildParty.contractorIds = readyMembers
            .filter((m) => !coreIds.has(m.id))
            .map((m) => m.id);
          guildParty.status = 'marching';
        }
        party.state = 'departing';
        partyGatherStateByWorld.get(world)?.delete(party.id);
        for (const m of readyMembers) {
          if (!gatherState.preparedIds.has(m.id)) {
            prepareMemberAtGuild(world, m, guild, village);
          }
          m.action = quest?.kind === 'rescue_captive' ? 'rescuing' : 'exploring';
          m.actionLabel = quest?.title ?? 'Em marcha';
          m.targetPos = { x: party.targetX, y: party.targetY };
          m.targetId = party.targetId ?? null;
        }
        emitEvent?.(
          'guild',
          `${guildParty ? guildParty.name : 'Grupo da Guilda'} (${readyMembers.map((m) => m.name).join(', ')}) partiu unido para: ${quest?.title ?? 'missão'}.`,
          { agentId: readyMembers[0].id, structureId: guild?.id, x: homeX, y: homeY }
        );
        notifyGuildPartyDeparture(world, party.memberIds, homeX, homeY, party.id);
      }
      continue;
    }

    // Socorro imediato em campo: Clérigo/companheiro consciente socorre membro inconsciente próximo
    // Mantém precedência única de movimento ao carregador até alcançar o aliado caído.
    let carrierFetchingDownedId: string | null = null;
    const downedMember =
      (party.carryingUnconsciousId
        ? members.find((m) => m.id === party.carryingUnconsciousId && m.unconscious)
        : undefined) ?? members.find((m) => m.unconscious);
    if (downedMember && consciousMembers.length > 0) {
      party.carryingUnconsciousId = downedMember.id;
      const carrier =
        consciousMembers.find(
          (m) => m.guildClass === 'Clérigo' || m.profession === 'Curandeiro'
        ) ?? consciousMembers[0];
      const d = Math.hypot(downedMember.x - carrier.x, downedMember.y - carrier.y);
      if (d <= 44 && downedMember.deathSaves && !downedMember.deathSaves.stable) {
        downedMember.deathSaves.stable = true;
        downedMember.actionLabel = 'Estabilizado em campo';
      }
      if (d <= 56) {
        downedMember.x = carrier.x - carrier.facing * 14;
        downedMember.y = carrier.y + 4;
      } else {
        carrierFetchingDownedId = carrier.id;
        carrier.action = 'rescuing';
        carrier.actionLabel = `Socorrendo ${downedMember.name}`;
        moveEntityTowardWithBridge(carrier, downedMember.x, downedMember.y, 62, simDt, world);
      }
    } else {
      party.carryingUnconsciousId = null;
    }

    // Verifica condição de Recuo Coletivo
    if (party.state !== 'retreating' && party.state !== 'returning') {
      const retreatCheck = shouldPartyRetreatCollectively(party, world);
      if (retreatCheck.retreat) {
        party.state = 'retreating';
        party.retreatReason = retreatCheck.reason ?? 'recuo tático';
        if (guildParty) {
          guildParty.status = 'retreating';
          guildParty.defeatMarks = (guildParty.defeatMarks ?? 0) + 1;
          guildParty.questsFailed = (guildParty.questsFailed ?? 0) + 1;
          guildParty.lastDefeatReason = party.retreatReason;
          appendGuildPartyHistory(
            guildParty,
            `Dia ${world.time.totalDays}: Recuou de "${quest?.title ?? 'missão'}" (${party.retreatReason}).`
          );
        }
        for (const m of members) {
          m.guildQuestsFailed = (m.guildQuestsFailed ?? 0) + 1;
        }
        if (quest && quest.status === 'active') {
          quest.status = 'open';
          quest.assignedPartyId = null;
        }
        emitEvent?.(
          'guild',
          `${guildParty ? guildParty.name : 'Grupo da Guilda'} iniciou recuo coletivo (${party.retreatReason}).`,
          {
            agentId: consciousMembers[0]?.id,
            x: consciousMembers[0]?.x ?? homeX,
            y: consciousMembers[0]?.y ?? homeY,
          }
        );
      }
    }

    // Fase 2: Marcha unida (`departing`) — líder espera retardatários (> 110px) com watchdog 12s
    if (party.state === 'departing' && consciousMembers.length > 0 && quest) {
      if (guildParty) guildParty.status = 'marching';
      const leader = consciousMembers[0];
      const lagMap = getOrCreateMarchLagMap(world, party.id);

      // Se qualquer membro encontrar hostil próximo na estrada, entra em combate/execução imediatamente
      const spottedHostile = consciousMembers.some((m) =>
        (world.monsters ?? []).some(
          (mon) => mon.state !== 'dead' && mon.hp > 0 && Math.hypot(mon.x - m.x, mon.y - m.y) <= 220
        )
      );

      let waitingForLagging = false;
      for (let mi = 1; mi < consciousMembers.length; mi++) {
        const follower = consciousMembers[mi];
        const distToLeader = Math.hypot(follower.x - leader.x, follower.y - leader.y);
        if (distToLeader > 110) {
          const prevLag = lagMap.get(follower.id) ?? 0;
          const nextLag = prevLag + simDt;
          lagMap.set(follower.id, nextLag);
          if (nextLag < GUILD_MARCH_LAG_TIMEOUT_SEC) {
            waitingForLagging = true;
          }
        } else {
          lagMap.set(follower.id, 0);
        }
      }

      const leaderDistTarget = Math.hypot(quest.targetX - leader.x, quest.targetY - leader.y);
      const leaderSpeed = waitingForLagging ? 0 : 58;
      let departingMoveX = quest.targetX;
      let departingMoveY = quest.targetY;
      if (!waitingForLagging && leaderDistTarget > 135) {
        const travelWatch = stepPartyTravelWatchdog(
          world,
          party.id,
          'departing',
          quest.targetX,
          quest.targetY,
          leader,
          simDt
        );
        if (travelWatch.status === 'stuck') {
          partyMarchLagByWorld.get(world)?.delete(party.id);
          party.state = 'returning';
          party.retreatReason = 'rota obstruída — retorno seguro';
          if (quest.status === 'active') {
            quest.status = 'open';
            quest.assignedPartyId = null;
          }
          if (guildParty) {
            guildParty.status = 'retreating';
            appendGuildPartyHistory(
              guildParty,
              `Dia ${world.time.totalDays}: Retornou com segurança de "${quest.title}" (rota obstruída).`
            );
          }
          emitEvent?.(
            'guild',
            `${guildParty ? guildParty.name : 'Grupo da Guilda'} encontrou rota obstruída em "${quest.title}" e iniciou retorno seguro.`,
            { agentId: leader.id, x: leader.x, y: leader.y }
          );
          continue;
        }
        if (travelWatch.status === 'detouring' && travelWatch.detourX !== undefined && travelWatch.detourY !== undefined) {
          departingMoveX = travelWatch.detourX;
          departingMoveY = travelWatch.detourY;
        }
      } else {
        clearPartyTravelProgress(world, party.id);
      }

      if (leaderDistTarget > 135) {
        if (leaderSpeed > 0) {
          moveEntityTowardWithBridge(leader, departingMoveX, departingMoveY, leaderSpeed, simDt, world);
        } else {
          leader.vx = 0;
          leader.vy = 0;
        }
      }
      leader.action = quest.kind === 'rescue_captive' ? 'rescuing' : 'exploring';
      leader.actionLabel = waitingForLagging
        ? `Aguardando grupo: ${quest.title}`
        : `Marchando para: ${quest.title}`;

      let allNearTarget = leaderDistTarget <= 180;
      const rescueVanguardAtCage =
        quest.kind === 'rescue_captive' &&
        consciousMembers.some(
          (m) => Math.hypot(m.x - quest.targetX, m.y - quest.targetY) <= 95
        );
      for (let mi = 1; mi < consciousMembers.length; mi++) {
        const follower = consciousMembers[mi];
        const distTarget = Math.hypot(quest.targetX - follower.x, quest.targetY - follower.y);
        const bypassed = (lagMap.get(follower.id) ?? 0) >= GUILD_MARCH_LAG_TIMEOUT_SEC;
        if (distTarget > 135) {
          moveEntityTowardWithBridge(follower, departingMoveX, departingMoveY, 64, simDt, world);
        }
        follower.action = quest.kind === 'rescue_captive' ? 'rescuing' : 'exploring';
        follower.actionLabel = `Marchando para: ${quest.title}`;
        if (!bypassed && distTarget > 180) {
          allNearTarget = false;
        }
      }

      if (spottedHostile || allNearTarget || rescueVanguardAtCage) {
        partyMarchLagByWorld.get(world)?.delete(party.id);
        clearPartyTravelProgress(world, party.id);
        party.state = 'executing';
      }
      continue;
    }

    // Checa se a missão já foi cumprida em campo
    if (quest && party.state === 'executing') {
      let missionDone = false;
      if (quest.kind === 'clear_dungeon') {
        const d = (world.dungeons ?? []).find((dg) => dg.id === quest.targetId);
        if (!d || d.state !== 'active') {
          missionDone = true;
        } else if (d.isInfinitePortal) {
          const leader = consciousMembers[0];
          const guardsNear =
            getWorldRules(world).portalEntryGuardsEnabled &&
            (world.monsters ?? []).some(
              (mo) =>
                mo.state !== 'dead' &&
                mo.hp > 0 &&
                mo.dungeonId === d.id &&
                Math.hypot(mo.x - d.x, mo.y - d.y) < 160
            );
          const leaderDistToPortal = leader ? Math.hypot(leader.x - d.x, leader.y - d.y) : Infinity;
          let portalReady = false;
          if (leader && !guardsNear && leaderDistToPortal <= 135) {
            const allAtPortal = consciousMembers.every(
              (cm) => Math.hypot(cm.x - d.x, cm.y - d.y) <= 135
            );
            let waitMap = partyPortalWaitByWorld.get(world);
            if (!waitMap) {
              waitMap = new Map();
              partyPortalWaitByWorld.set(world, waitMap);
            }
            const waited = (waitMap.get(party.id) ?? 0) + simDt;
            waitMap.set(party.id, waited);
            if (allAtPortal || waited >= GUILD_PORTAL_WAIT_TIMEOUT_SEC) {
              portalReady = true;
              waitMap.delete(party.id);
            }
          }
          if (portalReady && leader) {
            const occupiedByOtherRun =
              Boolean(d.activeRunId) &&
              (world.dungeonRuns ?? []).some((r) => {
                if (r.id !== d.activeRunId) return false;
                if (guildParty) return r.guildPartyId !== guildParty.id;
                return !r.memberIds.some((id) => party.memberIds.includes(id));
              });
            if (occupiedByOtherRun) {
              const partyLabel = guildParty?.name ?? 'A expedição';
              // Outro grupo já está no portal: reatribui contrato para outra masmorra ativa ou encerra como cancelado
              const altDungeon = (world.dungeons ?? []).find(
                (cand) =>
                  cand.id !== d.id &&
                  cand.state === 'active' &&
                  !cand.activeRunId
              );
              if (altDungeon) {
                quest.targetId = altDungeon.id;
                quest.targetX = altDungeon.x;
                quest.targetY = altDungeon.y;
                quest.title = `Purgar ${altDungeon.name}`;
                emitEvent?.(
                  'dungeon',
                  `${partyLabel} encontrou ${d.name} já ocupado e rumou para ${altDungeon.name}.`,
                  { x: altDungeon.x, y: altDungeon.y }
                );
                continue;
              }
              quest.status = 'expired';
              quest.assignedPartyId = null;
              party.state = 'returning';
              if (guildParty) {
                guildParty.questsFailed = (guildParty.questsFailed ?? 0) + 1;
                appendGuildPartyHistory(
                  guildParty,
                  `Dia ${world.time.totalDays}: Abortou "${quest.title}" (portal ocupado).`
                );
              }
              for (const m of members) {
                m.guildQuestsFailed = (m.guildQuestsFailed ?? 0) + 1;
              }
              emitEvent?.(
                'dungeon',
                `${partyLabel} recuou de ${d.name}: outro grupo já explora o portal.`,
                { x: d.x, y: d.y }
              );
              continue;
            }
            const entrants = consciousMembers.filter(
              (cm) => Math.hypot(cm.x - d.x, cm.y - d.y) <= 135
            );
            const run = startDungeonRun(
              world,
              d,
              entrants.length > 0 ? entrants : consciousMembers,
              rng,
              {
                guildParty: guildParty ?? null,
                emitEvent,
              }
            );
            if (run) {
              const enteredIds = new Set(run.memberIds);
              for (const id of party.memberIds) {
                if (enteredIds.has(id)) continue;
                const leftBehind = world.agents.find((a) => a.id === id);
                if (leftBehind && leftBehind.partyId === party.id) {
                  leftBehind.partyId = null;
                  if (leftBehind.alive && !leftBehind.unconscious && !leftBehind.captiveInStructureId) {
                    leftBehind.action = 'wandering';
                    leftBehind.actionLabel = 'Retornando à vila';
                  }
                }
              }
              const partyIdx = parties.findIndex((p) => p.id === party.id);
              if (partyIdx >= 0) {
                parties.splice(partyIdx, 1);
              }
              clearPartyRuntimeState(world, party.id);
              continue;
            }
          }
        } else {
          // Covil raso (!isInfinitePortal): se o grupo chegou sem guardiões vivos/alinhados, conclui a limpeza
          const leader = consciousMembers[0];
          if (leader && Math.hypot(leader.x - d.x, leader.y - d.y) <= 95) {
            const guardiansAlive = (world.monsters ?? []).some(
              (mo) =>
                mo.state !== 'dead' &&
                mo.hp > 0 &&
                (mo.dungeonId === d.id || Math.hypot(mo.x - d.x, mo.y - d.y) < 160)
            );
            if (!guardiansAlive) {
              d.state = 'cleared';
              d.clearedDay = world.time.totalDays;
              missionDone = true;
            }
          }
        }
      } else if (quest.kind === 'clear_camp') {
        const c = (world.goblinCamps ?? []).find((cp) => cp.id === quest.targetId);
        if (!c || c.state !== 'active') missionDone = true;
      } else if (quest.kind === 'hunt') {
        if (isDangerZoneHuntQuest(quest)) {
          const leader = consciousMembers[0];
          if (leader && Math.hypot(leader.x - quest.targetX, leader.y - quest.targetY) <= 120) {
            if (getDangerZoneHostiles(world, quest).length === 0) {
              missionDone = true;
            }
          }
        } else {
          const cleanTargetId = typeof quest.targetId === 'string' ? quest.targetId.trim() : '';
          if (cleanTargetId) {
            const resolved = resolveGuildQuestTarget(world, quest);
            if (resolved.status === 'alive') {
              // Atualiza coordenadas em tempo real para chefes móveis e Nêmesis
              quest.targetX = Math.round(resolved.x);
              quest.targetY = Math.round(resolved.y);
              party.targetX = quest.targetX;
              party.targetY = quest.targetY;
          } else if (resolved.status === 'dead') {
            if (quest.hasDealtDamageToTarget) {
              missionDone = true;
            } else {
              quest.status = 'expired';
              quest.assignedPartyId = null;
              party.state = 'returning';
              party.retreatReason = 'alvo abatido antes do engajamento';
              clearPartyTravelProgress(world, party.id);
              if (guildParty) guildParty.status = 'retreating';
            }
          } else {
            // 'missing' (inclui Nêmesis oculto após Cheated Death): fecha como expired sem recompensa/penalidade
            quest.status = 'expired';
            quest.assignedPartyId = null;
            party.state = 'returning';
            party.retreatReason = 'alvo desapareceu';
            clearPartyTravelProgress(world, party.id);
            if (guildParty) guildParty.status = 'retreating';
          }
        } else if (quest.questRank === 'S' || quest.targetEntityKind === 'agent') {
          // Carona v0.40.9: contrato Rank S ou de agente sem targetId válido nunca cai em caça de área
          quest.status = 'expired';
          quest.assignedPartyId = null;
          party.state = 'returning';
          party.retreatReason = 'alvo inválido ou desaparecido';
          clearPartyTravelProgress(world, party.id);
          if (guildParty) guildParty.status = 'retreating';
        } else {
          const leader = consciousMembers[0];
          if (leader && Math.hypot(leader.x - quest.targetX, leader.y - quest.targetY) <= 105) {
            const hostilesNear = (world.monsters ?? []).some(
              (mo) =>
                mo.state !== 'dead' &&
                mo.hp > 0 &&
                Math.hypot(mo.x - quest.targetX, mo.y - quest.targetY) <= 220
            );
              if (!hostilesNear) missionDone = true;
            }
          }
        }
      } else if (quest.kind === 'rescue_captive') {
        const cage = world.structures.find((s) => s.id === quest.targetId);
        // Retrocompatibilidade com contratos criados antes de v0.40.4: vincula o cativo específico assim que conhecido
        if (quest.captiveAgentId === undefined && cage?.captiveAgentId) {
          quest.captiveAgentId = cage.captiveAgentId;
        }
        const inspectX = cage ? cage.x : quest.targetX;
        const inspectY = cage ? cage.y : quest.targetY;
        // Opção B (sem telepatia): o grupo só constata a situação da jaula ao chegar fisicamente ao local
        const inspector = consciousMembers.find(
          (m) => Math.hypot(m.x - inspectX, m.y - inspectY) <= 85
        );
        if (inspector) {
          const targetCaptiveId = quest.captiveAgentId ?? cage?.captiveAgentId ?? null;
          const targetCaptive = targetCaptiveId
            ? world.agents.find((a) => a.id === targetCaptiveId)
            : undefined;
          const isTargetCaptiveAliveInCage = Boolean(
            cage &&
              targetCaptive &&
              targetCaptive.alive &&
              cage.captiveAgentId === targetCaptive.id
          );

          if (isTargetCaptiveAliveInCage && cage && targetCaptive) {
            cage.captiveAgentId = null;
            cage.captiveSinceDay = null;
            targetCaptive.captiveInStructureId = null;
            targetCaptive.needs.health = Math.max(targetCaptive.needs.health, 45);
            syncAgentHpFromHealthPct(targetCaptive);
            targetCaptive.action = 'retreating';
            targetCaptive.actionLabel = 'Resgatado(a)!';
            targetCaptive.targetPos = { x: homeX, y: homeY };
            withBackstageCause(
              'guild',
              'captive_rescued',
              {
                actorId: inspector.id,
                targetId: targetCaptive.id,
                villageId: targetCaptive.villageId,
                time: world.time,
                summary: `${inspector.name} resgatou ${targetCaptive.name} da jaula goblin`,
                data: { cageId: cage.id },
              },
              () => {
                addDiaryEntry(
                  targetCaptive,
                  world.time,
                  `Foi resgatado(a) do cativeiro goblin por ${inspector.name}!`,
                  'milestone'
                );
                emitEvent?.(
                  'guild',
                  `${inspector.name} resgatou ${targetCaptive.name} da jaula goblin!`,
                  { agentId: targetCaptive.id, structureId: cage.id, x: cage.x, y: cage.y }
                );
              }
            );
            missionDone = true;
          } else {
            const campForCage = cage?.villageId
              ? (world.goblinCamps ?? []).find((c) => c.id === cage.villageId)
              : undefined;
            const freedAliveByCampFall = Boolean(
              targetCaptive &&
                targetCaptive.alive &&
                !targetCaptive.captiveInStructureId &&
                (!campForCage || campForCage.state !== 'active')
            );

            if (freedAliveByCampFall && targetCaptive) {
              // Onda 1 preservada: prisioneiro específico foi libertado vivo com a queda do acampamento — encerra sem fracasso
              quest.status = 'completed';
              quest.assignedPartyId = null;
              party.state = 'returning';
              clearPartyTravelProgress(world, party.id);
              if (guildParty) {
                guildParty.status = 'retreating';
                appendGuildPartyHistory(
                  guildParty,
                  `Dia ${world.time.totalDays}: Prisioneiro ${targetCaptive.name} já estava livre após a queda do acampamento em "${quest.title}".`
                );
              }
              emitEvent?.(
                'guild',
                `${guildParty ? guildParty.name : 'Grupo da Guilda'} encerrou "${quest.title}" após confirmar que ${targetCaptive.name} foi libertado(a) com a queda do acampamento goblin.`,
                { agentId: inspector.id, structureId: cage?.id, x: inspectX, y: inspectY }
              );
            } else {
              // Opção B: chegaram tarde demais — limpa jaula apenas se ainda apontava para o cativo morto deste contrato
              if (
                cage &&
                cage.captiveAgentId &&
                cage.captiveAgentId === targetCaptiveId &&
                (!targetCaptive || !targetCaptive.alive)
              ) {
                cage.captiveAgentId = null;
                cage.captiveSinceDay = null;
              }
              quest.status = 'expired';
              quest.assignedPartyId = null;
              party.state = 'returning';
              party.retreatReason = 'chegaram tarde demais — prisioneiro perdido antes do resgate';
              clearPartyTravelProgress(world, party.id);
              if (guildParty) {
                guildParty.status = 'retreating';
                appendGuildPartyHistory(
                  guildParty,
                  `Dia ${world.time.totalDays}: Chegaram tarde demais para "${quest.title}".`
                );
              }
              emitEvent?.(
                'guild',
                `${guildParty ? guildParty.name : 'Grupo da Guilda'} chegaram tarde demais e encontraram a jaula vazia em "${quest.title}", iniciando retorno seguro à Guilda.`,
                { agentId: inspector.id, structureId: cage?.id, x: inspectX, y: inspectY }
              );
            }
          }
        }
      } else if (quest.kind === 'mining') {
        const leader = consciousMembers[0];
        if (leader && Math.hypot(leader.x - quest.targetX, leader.y - quest.targetY) <= 85) {
          leader.action = 'mining';
          leader.actionLabel = 'Minerando para a Guilda';
          leader.actionProgress = (leader.actionProgress ?? 0) + simDt;
          if (leader.actionProgress >= 2.5) {
            leader.actionProgress = 0;
            const vein = world.resources.find((r) => r.id === quest.targetId);
            if (vein && vein.amount > 0 && village) {
              const dwarfBonus = getAgentRace(leader) === 'dwarf' ? 1 : 0;
              const harvested = Math.min(2 + dwarfBonus, vein.amount);
              vein.amount -= harvested;
              if (vein.amount <= 0) {
                vein.depletedUntilDay = world.time.totalDays + 14;
              }
              const mat = quest.targetMaterial ?? 'ironOre';
              village.materials = village.materials ?? {};
              village.materials[mat] = (village.materials[mat] ?? 0) + harvested;
            }
            missionDone = true;
          }
        }
      } else if (quest.kind === 'escort') {
        const car = world.merchantCaravan;
        const isCaravanEscort =
          quest.targetId === 'caravan' || Boolean(car && quest.targetId === car.id);
        if (isCaravanEscort) {
          if (!car || car.travelerAlive === false) {
            if (car) {
              car.escortPartyId = null;
              car.markupMultiplier = 1.2;
            }
            if (car?.travelerAlive === false) {
              quest.status = 'expired';
              quest.assignedPartyId = null;
              party.state = 'retreating';
              party.retreatReason = 'viajante da caravana abatido';
              if (guildParty) {
                guildParty.status = 'retreating';
                guildParty.questsFailed = (guildParty.questsFailed ?? 0) + 1;
                appendGuildPartyHistory(
                  guildParty,
                  `Dia ${world.time.totalDays}: Falhou escolta "${quest.title}" (viajante abatido).`
                );
              }
              for (const m of members) {
                m.guildQuestsFailed = (m.guildQuestsFailed ?? 0) + 1;
              }
            } else {
              missionDone = true;
            }
          } else {
            car.escortPartyId = party.id;
            car.markupMultiplier = 1.0;
            quest.targetX = car.x;
            quest.targetY = car.y;
            const leader = consciousMembers[0];
            if (!car.ambushActive && leader) {
              const distCar = Math.hypot(leader.x - car.x, leader.y - car.y);
              if (distCar <= 140) {
                leader.actionProgress = (leader.actionProgress ?? 0) + simDt;
                if (leader.actionProgress >= 1.5 || car.phase === 'parked') {
                  leader.actionProgress = 0;
                  car.escortPartyId = null;
                  car.markupMultiplier = 1.2;
                  missionDone = true;
                }
              }
            }
          }
        } else {
          const leader = consciousMembers[0];
          if (leader && Math.hypot(leader.x - quest.targetX, leader.y - quest.targetY) <= 90) {
            const hostilesNear = (world.monsters ?? []).some(
              (m) =>
                m.state !== 'dead' &&
                m.hp > 0 &&
                Math.hypot(m.x - quest.targetX, m.y - quest.targetY) <= 220
            );
            if (!hostilesNear) {
              leader.action = 'defending';
              leader.actionLabel = 'Assegurando rota';
              leader.actionProgress = (leader.actionProgress ?? 0) + simDt;
              if (leader.actionProgress >= 2.0) {
                leader.actionProgress = 0;
                missionDone = true;
              }
            }
          }
        }
      }

      if (missionDone) {
        quest.status = 'completed';
        party.state = 'returning';
        if (
          isDangerZoneHuntQuest(quest) &&
          Array.isArray(world.dangerZones) &&
          world.dangerZones.length > 0
        ) {
          const zoneId = quest.targetZoneId ?? quest.targetId ?? null;
          world.dangerZones = world.dangerZones.filter(
            (z) =>
              !(
                (zoneId && z.id === zoneId) ||
                Math.hypot(z.x - quest.targetX, z.y - quest.targetY) <= 120
              )
          );
        }
        withBackstageCause(
          'guild',
          'guild_quest_completed',
          {
            actorId: consciousMembers[0]?.id,
            targetId: quest.id,
            villageId: guildParty?.villageId,
            summary: `Contrato concluído: "${quest.title}"`,
            data: { kind: quest.kind, rewardCoins: quest.rewardCoins, rewardXp: quest.rewardXp },
            time: world.time,
          },
          () => {
            if (guildParty) {
              guildParty.status = 'retreating';
              guildParty.fame += quest.dangerTier >= 3 ? 2 : 1;
              guildParty.questsCompleted = (guildParty.questsCompleted ?? 0) + 1;
              appendGuildPartyHistory(
                guildParty,
                `Dia ${world.time.totalDays}: Concluiu "${quest.title}" (+${quest.dangerTier >= 3 ? 2 : 1} Fama).`
              );
            }
            for (const m of consciousMembers) {
              const share = Math.round(quest.rewardCoins / Math.max(1, consciousMembers.length));
              m.coins += share;
              recordCoinDelta('guild_contracts', share);
              m.guildQuestsCompleted = (m.guildQuestsCompleted ?? 0) + 1;
              m.guildRank = computeGuildRankForAgent(m);
              if (quest.kind !== 'mining') {
                grantCharacterXp(m, quest.rewardXp, world, emitEvent);
              }
            }
            emitEvent?.(
              'guild',
              `Contrato "${quest.title}" concluído pelo ${guildParty ? guildParty.name : 'grupo da Guilda'}!`,
              { agentId: consciousMembers[0]?.id, structureId: guild?.id, x: homeX, y: homeY }
            );
          }
        );
      }
    }

    // Movimento de retorno / recuo
    if (party.state === 'retreating' || party.state === 'returning') {
      if (guildParty) guildParty.status = 'retreating';
      // TPK real: se todos estiverem inconscientes (consciousMembers === 0), nunca concluir retorno por vacuidade
      let allNearHome = consciousMembers.length > 0;
      const returnLeader = consciousMembers[0];
      let returnMoveX = homeX;
      let returnMoveY = homeY;
      let forceCompleteStuckReturn = false;
      if (
        returnLeader &&
        !carrierFetchingDownedId &&
        Math.hypot(homeX - returnLeader.x, homeY - returnLeader.y) > 110
      ) {
        const returnWatch = stepPartyTravelWatchdog(
          world,
          party.id,
          'returning',
          homeX,
          homeY,
          returnLeader,
          simDt
        );
        if (returnWatch.status === 'stuck') {
          forceCompleteStuckReturn = true;
        } else if (
          returnWatch.status === 'detouring' &&
          returnWatch.detourX !== undefined &&
          returnWatch.detourY !== undefined
        ) {
          returnMoveX = returnWatch.detourX;
          returnMoveY = returnWatch.detourY;
        }
      } else {
        clearPartyTravelProgress(world, party.id);
      }

      if (forceCompleteStuckReturn) {
        // Evita soft-lock permanente no retorno por terreno bloqueado: conclui retorno seguro na Guilda
        // preservando a regra v0.40.1 (apenas quem está sendo carregado volta com o grupo; 2º+ inconsciente fica em campo)
        const carriedId = party.carryingUnconsciousId;
        for (const m of consciousMembers) {
          m.x = homeX;
          m.y = homeY;
          m.vx = 0;
          m.vy = 0;
        }
        if (carriedId) {
          const carried = members.find((m) => m.id === carriedId && m.unconscious);
          if (carried) {
            carried.x = homeX;
            carried.y = homeY;
          }
        }
        allNearHome = consciousMembers.length > 0;
      } else {
        for (const m of consciousMembers) {
          if (m.id === carrierFetchingDownedId) {
            // Precedência única ao carregador até alcançar o aliado caído
            allNearHome = false;
            continue;
          }
          m.action = 'retreating';
          m.actionLabel = party.state === 'retreating' ? 'Recuo da Guilda' : 'Voltando à Guilda';
          moveEntityTowardWithBridge(m, returnMoveX, returnMoveY, 64, simDt, world);
          if (Math.hypot(homeX - m.x, homeY - m.y) > 110) allNearHome = false;
        }
      }

      if (allNearHome) {
        const returnOutcome: 'victory' | 'retreat' =
          party.state === 'retreating' || members.some((m) => m.unconscious)
            ? 'retreat'
            : 'victory';
        notifyGuildPartyReturn(
          world,
          party.memberIds,
          homeX,
          homeY,
          party.id,
          returnOutcome
        );
        for (const m of members) {
          const nearGuild = Math.hypot(m.x - homeX, m.y - homeY) <= 145;
          if (m.unconscious) {
            if (nearGuild) {
              recoverFromUnconscious(m, world, rng, consciousMembers[0]?.name);
              m.partyId = null;
              m.action = 'wandering';
              m.actionLabel = 'De volta à Guilda';
              m.targetPos = null;
              m.targetId = null;
            } else {
              // 2º+ inconsciente deixado em campo permanece sob Death Saves reais até novo resgate
              m.partyId = null;
              m.targetPos = null;
              m.targetId = null;
            }
          } else {
            applyAgentHpDelta(m, 4);
            m.partyId = null;
            m.action = 'wandering';
            m.actionLabel = 'De volta à Guilda';
            m.targetPos = null;
            m.targetId = null;
          }
        }
        if (guildParty) {
          guildParty.contractorIds = [];
          guildParty.activeQuestId = null;
          guildParty.status = 'idle';
          guildParty.inDungeonId = null;
        }
        clearPartyRuntimeState(world, party.id);
        parties.splice(i, 1);
      }
    } else if (consciousMembers.length > 0 && quest) {
      // Avanço e engajamento coordenado em campo (blindado pelo partyId guard de engine.ts)
      const isDangerZoneHunt = isDangerZoneHuntQuest(quest);
      const isAgentHunt = quest.kind === 'hunt' && quest.targetEntityKind === 'agent';
      let engagedInCombat = false;
      for (const m of consciousMembers) {
        if (m.id === carrierFetchingDownedId) continue;
        let nearbyMonster = (world.monsters ?? [])
          .filter(
            (mon) =>
              mon.state !== 'dead' &&
              mon.hp > 0 &&
              (!isDangerZoneHunt || !mon.dungeonId) &&
              (Math.hypot(mon.x - m.x, mon.y - m.y) <= 230 ||
                (!isDangerZoneHunt &&
                  quest.targetId &&
                  mon.id === quest.targetId &&
                  Math.hypot(mon.x - m.x, mon.y - m.y) <= 320))
          )
          .sort((a, b) => Math.hypot(a.x - m.x, a.y - m.y) - Math.hypot(b.x - m.x, b.y - m.y))[0];

        const distToTarget = Math.hypot(quest.targetX - m.x, quest.targetY - m.y);
        // Em resgate próximo à jaula (<= 160px), prioriza correr até a jaula (só engaja goblin se estiver bloqueando corpo-a-corpo <= 48px ou devorando o cativo)
        const rescueCageRush = quest.kind === 'rescue_captive' && distToTarget <= 160;
        const goblinEngageRadius = rescueCageRush ? 48 : 210;

        let nearbyGoblin =
          !nearbyMonster &&
          (quest.kind === 'clear_camp' ||
            quest.kind === 'rescue_captive' ||
            isAgentHunt ||
            isDangerZoneHunt)
            ? world.agents
                .filter((g) => {
                  if (!g.alive || g.unconscious || isNemesisHidden(g, world)) return false;
                  if (isDangerZoneHunt && (g.inDungeonId || g.captiveInStructureId)) return false;
                  if (
                    isAgentHunt &&
                    quest.targetId &&
                    g.id === quest.targetId &&
                    Math.hypot(g.x - m.x, g.y - m.y) <= 340
                  ) {
                    return true;
                  }
                  const isEligibleBandit =
                    g.species === 'bandit' &&
                    (isAgentHunt ||
                      (isDangerZoneHunt &&
                        Math.hypot(g.x - quest.targetX, g.y - quest.targetY) <=
                          DANGER_ZONE_RADIUS) ||
                      g.banditState === 'fighting' ||
                      g.banditState === 'extorting');
                  if (g.species !== 'goblin' && !isEligibleBandit) return false;
                  return (
                    Math.hypot(g.x - m.x, g.y - m.y) <= goblinEngageRadius ||
                    (rescueCageRush &&
                      g.actionLabel === 'Devorando prisioneiro' &&
                      Math.hypot(g.x - m.x, g.y - m.y) <= 135)
                  );
                })
                .sort((a, b) => {
                  if (isAgentHunt && quest.targetId) {
                    if (a.id === quest.targetId && b.id !== quest.targetId) return -1;
                    if (b.id === quest.targetId && a.id !== quest.targetId) return 1;
                  }
                  return Math.hypot(a.x - m.x, a.y - m.y) - Math.hypot(b.x - m.x, b.y - m.y);
                })[0]
            : undefined;

        // v0.41.2b: Fecha ponto cego da borda da zona (230/210px vs 260px) quando já perto da zona
        if (
          isDangerZoneHunt &&
          !nearbyMonster &&
          !nearbyGoblin &&
          distToTarget <= DANGER_ZONE_RADIUS + 200
        ) {
          const zoneHostile = findNearestDangerZoneHostile(world, quest, m.x, m.y);
          if (zoneHostile?.kind === 'monster') {
            nearbyMonster = zoneHostile.monster;
          } else if (zoneHostile?.kind === 'agent') {
            nearbyGoblin = zoneHostile.agent;
          }
        }

        if (nearbyMonster) {
          engagedInCombat = true;
          const isLeaderDzChase = isDangerZoneHunt && m === consciousMembers[0];
          const dzTargetKey = `dz_chase:${nearbyMonster.id}`;
          if ((m.combatCooldown ?? 0) <= 0) {
            const pot = tryConsumeHealingPotion(m);
            if (pot.used) {
              if (isLeaderDzChase) clearPartyTravelProgress(world, party.id);
              pushCombatTextCue(world, {
                x: m.x,
                y: m.y - 26,
                text: `+${pot.healed} 🧪`,
                outcome: 'heal',
                targetAgentId: m.id,
              });
              continue;
            }
          }
          const isRangedClass = m.guildClass === 'Arqueiro' || m.guildClass === 'Mago';
          const weapon = getHunterWeapon(m);
          const isRangedAttacker = isRangedClass || weapon === 'bow' || weapon === 'crossbow';
          const attackRange = isRangedAttacker ? BOW_HUNTER_RANGE : 36;
          const dMon = Math.hypot(nearbyMonster.x - m.x, nearbyMonster.y - m.y);
          m.action = 'defending';
          m.actionLabel = `Enfrentando ${nearbyMonster.name}`;
          m.facing = nearbyMonster.x >= m.x ? 1 : -1;
          if (isRangedAttacker) {
            const isPhysicalRanged = m.guildClass !== 'Mago' && (weapon === 'bow' || weapon === 'crossbow' || m.guildClass === 'Arqueiro');
            const stance = isPhysicalRanged
              ? resolveArcherWeaponStance(m, world, { extraTarget: nearbyMonster })
              : 'bow';
            const useDagger = isPhysicalRanged && stance === 'dagger';
            if (useDagger) {
              if (dMon > 36) {
                if (isLeaderDzChase) {
                  const dzWatch = stepPartyTravelWatchdog(
                    world,
                    party.id,
                    'executing',
                    nearbyMonster.x,
                    nearbyMonster.y,
                    m,
                    simDt,
                    dzTargetKey
                  );
                  if (dzWatch.status === 'stuck') {
                    triggerPartyObstructedRetreat(world, party, quest, guildParty, m, emitEvent);
                    break;
                  }
                  if (
                    dzWatch.status === 'detouring' &&
                    dzWatch.detourX !== undefined &&
                    dzWatch.detourY !== undefined
                  ) {
                    moveEntityTowardWithBridge(m, dzWatch.detourX, dzWatch.detourY, 62, simDt, world);
                  } else {
                    moveEntityTowardWithBridge(m, nearbyMonster.x, nearbyMonster.y, 62, simDt, world);
                  }
                } else {
                  moveEntityTowardWithBridge(m, nearbyMonster.x, nearbyMonster.y, 62, simDt, world);
                }
              } else {
                if (isLeaderDzChase) clearPartyTravelProgress(world, party.id);
                m.vx = 0;
                m.vy = 0;
              }
              if (dMon <= 36 && (m.combatCooldown ?? 0) <= 0) {
                resolveAgentAttackMonster(m, nearbyMonster, weapon, world, rng, emitEvent, {
                  implicitDagger: true,
                });
                m.combatCooldown = 1.4;
              }
            } else {
              const moveState = stepRangedKiting(
                m,
                nearbyMonster.x,
                nearbyMonster.y,
                attackRange,
                simDt,
                world,
                { kiteDist: 56, kiteSpeed: 54, chaseSpeed: 62 }
              );
              const postMoveDist = Math.hypot(nearbyMonster.x - m.x, nearbyMonster.y - m.y);
              if (isLeaderDzChase) {
                if (moveState === 'closing' && postMoveDist > attackRange) {
                  const dzWatch = stepPartyTravelWatchdog(
                    world,
                    party.id,
                    'executing',
                    nearbyMonster.x,
                    nearbyMonster.y,
                    m,
                    simDt,
                    dzTargetKey
                  );
                  if (dzWatch.status === 'stuck') {
                    triggerPartyObstructedRetreat(world, party, quest, guildParty, m, emitEvent);
                    break;
                  }
                } else {
                  clearPartyTravelProgress(world, party.id);
                }
              }
              if (
                (moveState === 'hold' ||
                  moveState === 'kiting' ||
                  moveState === 'paused' ||
                  postMoveDist <= attackRange) &&
                (m.combatCooldown ?? 0) <= 0
              ) {
                resolveAgentAttackMonster(
                  m,
                  nearbyMonster,
                  isRangedClass && m.guildClass === 'Arqueiro' && weapon !== 'crossbow' ? 'bow' : weapon,
                  world,
                  rng,
                  emitEvent
                );
                m.combatCooldown = 1.4;
              }
            }
          } else if (dMon > attackRange) {
            if (isLeaderDzChase) {
              const dzWatch = stepPartyTravelWatchdog(
                world,
                party.id,
                'executing',
                nearbyMonster.x,
                nearbyMonster.y,
                m,
                simDt,
                dzTargetKey
              );
              if (dzWatch.status === 'stuck') {
                triggerPartyObstructedRetreat(world, party, quest, guildParty, m, emitEvent);
                break;
              }
              if (
                dzWatch.status === 'detouring' &&
                dzWatch.detourX !== undefined &&
                dzWatch.detourY !== undefined
              ) {
                moveEntityTowardWithBridge(m, dzWatch.detourX, dzWatch.detourY, 62, simDt, world);
                continue;
              }
            }
            const preMoveX = m.x;
            const preMoveY = m.y;
            moveEntityTowardWithBridge(m, nearbyMonster.x, nearbyMonster.y, 62, simDt, world);
            const movedDist = Math.hypot(m.x - preMoveX, m.y - preMoveY);
            const postMoveDist = Math.hypot(nearbyMonster.x - m.x, nearbyMonster.y - m.y);
            // Só desliza perpendicularmente se realmente travou (não quando moveEntityTowardWithBridge contorna rio até a ponte)
            if (postMoveDist >= dMon - 0.35 && movedDist < Math.max(0.5, 62 * simDt * 0.35)) {
              const dx = nearbyMonster.x - m.x;
              const dy = nearbyMonster.y - m.y;
              const inv = postMoveDist > 0.01 ? 1 / postMoveDist : 1;
              moveEntityTowardWithBridge(
                m,
                m.x - dy * inv * 44,
                m.y + dx * inv * 44,
                58,
                simDt,
                world
              );
            }
          } else {
            if (isLeaderDzChase) clearPartyTravelProgress(world, party.id);
            m.vx = 0;
            m.vy = 0;
            if ((m.combatCooldown ?? 0) <= 0) {
              resolveAgentAttackMonster(m, nearbyMonster, weapon, world, rng, emitEvent);
              m.combatCooldown = 1.4;
            }
          }
          continue;
        }

        if (nearbyGoblin) {
          engagedInCombat = true;
          const isLeaderDzChase = isDangerZoneHunt && m === consciousMembers[0];
          const dzTargetKey = `dz_chase:${nearbyGoblin.id}`;
          if ((m.combatCooldown ?? 0) <= 0) {
            const pot = tryConsumeHealingPotion(m);
            if (pot.used) {
              if (isLeaderDzChase) clearPartyTravelProgress(world, party.id);
              pushCombatTextCue(world, {
                x: m.x,
                y: m.y - 26,
                text: `+${pot.healed} 🧪`,
                outcome: 'heal',
                targetAgentId: m.id,
              });
              continue;
            }
          }
          const isRangedClass = m.guildClass === 'Arqueiro' || m.guildClass === 'Mago';
          const isRangedWeapon =
            m.equipment?.weaponKind === 'bow' || m.equipment?.weaponKind === 'crossbow';
          const isRangedAttacker = isRangedClass || isRangedWeapon;
          const attackRange = isRangedAttacker ? BOW_HUNTER_RANGE : 36;
          const dGob = Math.hypot(nearbyGoblin.x - m.x, nearbyGoblin.y - m.y);
          m.action = 'defending';
          m.actionLabel = `Enfrentando ${nearbyGoblin.name}`;
          m.facing = nearbyGoblin.x >= m.x ? 1 : -1;
          if (isRangedAttacker) {
            const isPhysicalRanged = m.guildClass !== 'Mago' && (m.guildClass === 'Arqueiro' || isRangedWeapon);
            const stance = isPhysicalRanged
              ? resolveArcherWeaponStance(m, world, { extraTarget: nearbyGoblin })
              : 'bow';
            const useDagger = isPhysicalRanged && stance === 'dagger';
            if (useDagger) {
              if (dGob > 36) {
                if (isLeaderDzChase) {
                  const dzWatch = stepPartyTravelWatchdog(
                    world,
                    party.id,
                    'executing',
                    nearbyGoblin.x,
                    nearbyGoblin.y,
                    m,
                    simDt,
                    dzTargetKey
                  );
                  if (dzWatch.status === 'stuck') {
                    triggerPartyObstructedRetreat(world, party, quest, guildParty, m, emitEvent);
                    break;
                  }
                  if (
                    dzWatch.status === 'detouring' &&
                    dzWatch.detourX !== undefined &&
                    dzWatch.detourY !== undefined
                  ) {
                    moveEntityTowardWithBridge(m, dzWatch.detourX, dzWatch.detourY, 62, simDt, world);
                  } else {
                    moveEntityTowardWithBridge(m, nearbyGoblin.x, nearbyGoblin.y, 62, simDt, world);
                  }
                } else {
                  moveEntityTowardWithBridge(m, nearbyGoblin.x, nearbyGoblin.y, 62, simDt, world);
                }
              } else {
                if (isLeaderDzChase) clearPartyTravelProgress(world, party.id);
                m.vx = 0;
                m.vy = 0;
              }
              if (dGob <= 36 && (m.combatCooldown ?? 0) <= 0) {
                resolveAgentVsAgentAttack(
                  m,
                  nearbyGoblin,
                  world,
                  rng,
                  { isMagic: false, isRanged: false, implicitDagger: true },
                  emitEvent
                );
                m.combatCooldown = 1.45;
              }
            } else {
              const moveState = stepRangedKiting(
                m,
                nearbyGoblin.x,
                nearbyGoblin.y,
                attackRange,
                simDt,
                world,
                { kiteDist: 56, kiteSpeed: 54, chaseSpeed: 62 }
              );
              const postMoveDist = Math.hypot(nearbyGoblin.x - m.x, nearbyGoblin.y - m.y);
              if (isLeaderDzChase) {
                if (moveState === 'closing' && postMoveDist > attackRange) {
                  const dzWatch = stepPartyTravelWatchdog(
                    world,
                    party.id,
                    'executing',
                    nearbyGoblin.x,
                    nearbyGoblin.y,
                    m,
                    simDt,
                    dzTargetKey
                  );
                  if (dzWatch.status === 'stuck') {
                    triggerPartyObstructedRetreat(world, party, quest, guildParty, m, emitEvent);
                    break;
                  }
                } else {
                  clearPartyTravelProgress(world, party.id);
                }
              }
              if (
                (moveState === 'hold' || moveState === 'kiting' || moveState === 'paused') &&
                (m.combatCooldown ?? 0) <= 0
              ) {
                resolveAgentVsAgentAttack(
                  m,
                  nearbyGoblin,
                  world,
                  rng,
                  {
                    isMagic: m.guildClass === 'Mago',
                    isRanged: m.guildClass === 'Arqueiro' || isRangedWeapon,
                  },
                  emitEvent
                );
                m.combatCooldown = 1.45;
              }
            }
          } else if (dGob > attackRange) {
            if (isLeaderDzChase) {
              const dzWatch = stepPartyTravelWatchdog(
                world,
                party.id,
                'executing',
                nearbyGoblin.x,
                nearbyGoblin.y,
                m,
                simDt,
                dzTargetKey
              );
              if (dzWatch.status === 'stuck') {
                triggerPartyObstructedRetreat(world, party, quest, guildParty, m, emitEvent);
                break;
              }
              if (
                dzWatch.status === 'detouring' &&
                dzWatch.detourX !== undefined &&
                dzWatch.detourY !== undefined
              ) {
                moveEntityTowardWithBridge(m, dzWatch.detourX, dzWatch.detourY, 62, simDt, world);
                continue;
              }
            }
            tryWarriorGapCloserCharge(m, nearbyGoblin, world, simDt);
            moveEntityTowardWithBridge(m, nearbyGoblin.x, nearbyGoblin.y, 62, simDt, world);
          } else {
            if (isLeaderDzChase) clearPartyTravelProgress(world, party.id);
            m.vx = 0;
            m.vy = 0;
            if ((m.combatCooldown ?? 0) <= 0) {
              resolveAgentVsAgentAttack(
                m,
                nearbyGoblin,
                world,
                rng,
                { isMagic: false, isRanged: false },
                emitEvent
              );
              m.combatCooldown = 1.45;
            }
          }
          continue;
        }

        const isWorkingMining =
          quest.kind === 'mining' && distToTarget <= 85 && m === consciousMembers[0];
        if (!isWorkingMining) {
          m.action = quest.kind === 'rescue_captive' ? 'rescuing' : 'exploring';
          m.actionLabel = quest.title;
        }
        m.targetPos = { x: quest.targetX, y: quest.targetY };
        const arriveRadius = quest.kind === 'rescue_captive' ? 56 : 78;
        let execMoveX = quest.targetX;
        let execMoveY = quest.targetY;
        if (
          m === consciousMembers[0] &&
          !engagedInCombat &&
          !isWorkingMining &&
          distToTarget > arriveRadius &&
          !(quest.kind === 'clear_dungeon' && distToTarget <= 135) &&
          !(quest.kind === 'escort' && distToTarget <= 140)
        ) {
          const execWatch = stepPartyTravelWatchdog(
            world,
            party.id,
            'executing',
            quest.targetX,
            quest.targetY,
            m,
            simDt
          );
          if (execWatch.status === 'stuck') {
            triggerPartyObstructedRetreat(world, party, quest, guildParty, m, emitEvent);
            break;
          }
          if (execWatch.status === 'detouring' && execWatch.detourX !== undefined && execWatch.detourY !== undefined) {
            execMoveX = execWatch.detourX;
            execMoveY = execWatch.detourY;
          }
        } else if (m === consciousMembers[0] && (engagedInCombat || distToTarget <= arriveRadius)) {
          clearPartyTravelProgress(world, party.id);
        }

        if (distToTarget > arriveRadius) {
          moveEntityTowardWithBridge(
            m,
            execMoveX,
            execMoveY,
            rescueCageRush ? 64 : 58,
            simDt,
            world
          );
        } else {
          m.vx = 0;
          m.vy = 0;
        }
      }
      if (guildParty && party.state === 'executing') {
        guildParty.status = engagedInCombat ? 'fighting' : 'marching';
      }
    }
  }

  clearOrphanPartyIds(world);
}

export function hasUniqueItemSpawned(world: WorldState, uniqueId: string): boolean {
  return Boolean(world.uniqueItemsSpawned?.includes(uniqueId));
}

export function registerUniqueItemSpawned(world: WorldState, uniqueId: string): void {
  if (!Array.isArray(world.uniqueItemsSpawned)) {
    world.uniqueItemsSpawned = [];
  }
  if (!world.uniqueItemsSpawned.includes(uniqueId)) {
    world.uniqueItemsSpawned.push(uniqueId);
  }
}

/**
 * Rola queda da Lâmina Solar Única (1 por mundo, 30% de chance em Chefes/baús T3).
 */
export function tryRollUniqueSunblade(
  world: WorldState,
  rng: () => number
): CraftedItem | null {
  if (hasUniqueItemSpawned(world, UNIQUE_SUNBLADE_ID)) return null;
  if (rng() >= 0.3) return null;
  registerUniqueItemSpawned(world, UNIQUE_SUNBLADE_ID);
  return createUniqueSunbladeItem(`uniq_${world.nextId++}`);
}

function buildCraftedItemFromSlot(
  agent: Agent,
  slot: 'weapon' | 'armor' | 'shield'
): CraftedItem | null {
  const eq = agent.equipment;
  if (!eq) return null;

  if (slot === 'weapon' && (eq.weaponRarity === 'Único' || eq.weaponRarity === 'Lendário' || eq.weaponRarity === 'Raro')) {
    return {
      id: `heir_${agent.id}_w`,
      recipeId: eq.weaponRarity === 'Único' ? UNIQUE_SUNBLADE_ID : `heir_${eq.weaponKind}`,
      name: eq.weaponName ?? 'Arma Forjada',
      slot: 'weapon',
      weaponKind: eq.weaponKind,
      tier: eq.weaponTier,
      rarity: eq.weaponRarity,
      craftedByName: eq.weaponCraftedBy ?? agent.name,
      durability: eq.weaponDurability ?? 120,
      maxDurability: eq.weaponMaxDurability ?? 120,
      baseValue: eq.weaponRarity === 'Único' ? 65 : 36,
      price: eq.weaponRarity === 'Único' ? 290 : 85,
      bonuses: { ...(eq.weaponBonuses ?? {}) },
      requirements: { ...(eq.weaponRequirements ?? {}) },
      specialEffect: eq.specialItem?.effect,
      spriteKey: eq.weaponSpriteKey,
      ...(eq.weaponTwoHanded ? { twoHanded: eq.weaponTwoHanded } : {}),
      ...(eq.weaponDamageDie ? { damageDie: eq.weaponDamageDie } : {}),
      ...(eq.weaponHeirloomFrom ? { heirloomFromName: eq.weaponHeirloomFrom } : {}),
    };
  }

  if (slot === 'armor' && eq.armorTier !== 'none' && (eq.armorRarity === 'Único' || eq.armorRarity === 'Lendário' || eq.armorRarity === 'Raro')) {
    return {
      id: `heir_${agent.id}_a`,
      recipeId: `heir_armor_${eq.armorTier}`,
      name: eq.armorName ?? 'Armadura Forjada',
      slot: 'armor',
      tier: eq.armorTier,
      rarity: eq.armorRarity,
      craftedByName: eq.armorCraftedBy ?? agent.name,
      durability: eq.armorDurability ?? 120,
      maxDurability: eq.armorMaxDurability ?? 120,
      baseValue: 36,
      price: 80,
      bonuses: { ...(eq.armorBonuses ?? {}) },
      requirements: { ...(eq.armorRequirements ?? {}) },
      ...(eq.armorCategory ? { armorCategory: eq.armorCategory } : {}),
      ...(eq.armorSpriteKey ? { spriteKey: eq.armorSpriteKey } : {}),
      ...(eq.armorHeirloomFrom ? { heirloomFromName: eq.armorHeirloomFrom } : {}),
    };
  }

  if (slot === 'shield' && eq.hasShield && (eq.shieldRarity === 'Único' || eq.shieldRarity === 'Lendário' || eq.shieldRarity === 'Raro')) {
    return {
      id: `heir_${agent.id}_s`,
      recipeId: 'heir_shield',
      name: eq.shieldName ?? 'Escudo Forjado',
      slot: 'shield',
      tier: 'iron',
      rarity: eq.shieldRarity,
      craftedByName: eq.shieldCraftedBy ?? agent.name,
      durability: eq.shieldDurability ?? 120,
      maxDurability: eq.shieldMaxDurability ?? 120,
      baseValue: 26,
      price: 55,
      bonuses: { ...(eq.shieldBonuses ?? {}) },
      requirements: { ...(eq.shieldRequirements ?? {}) },
      requiresShieldProficiency: true,
      ...(eq.shieldKind ? { shieldKind: eq.shieldKind } : {}),
      ...(eq.shieldSpriteKey ? { spriteKey: eq.shieldSpriteKey } : {}),
      ...(eq.shieldHeirloomFrom ? { heirloomFromName: eq.shieldHeirloomFrom } : {}),
    };
  }

  return null;
}

/**
 * Herança de equipamentos ao morrer (priorizando Únicos e Lendários assinados):
 * 1. Filho adulto compatível (`canEquip`)
 * 2. Parceiro ou companheiro de Guilda/Party compatível (`canEquip`)
 * 3. Cofre da Guilda (`adventurer_guild`) se existir
 * 4. Saquinho físico anti-limbo (`neverExpires: true` se Único)
 */
export function resolveEquipmentInheritance(
  deadAgent: Agent,
  world: WorldState,
  emitEvent?: GuildEventEmitter
): void {
  if (deadAgent.species !== 'human') return;
  const eq = ensureAgentEquipment(deadAgent);
  const itemsToInherit: CraftedItem[] = [];

  for (const slot of ['weapon', 'armor', 'shield'] as const) {
    const built = buildCraftedItemFromSlot(deadAgent, slot);
    if (built) {
      itemsToInherit.push(built);
    }
  }
  if (deadAgent.bag?.spareCraftedItem) {
    itemsToInherit.push(deadAgent.bag.spareCraftedItem);
    deadAgent.bag.spareCraftedItem = null;
  }

  // Ordena Únicos primeiro, depois Lendários, depois Raros
  const rarityWeight = (r: CraftedItem['rarity']) =>
    r === 'Único' ? 4 : r === 'Lendário' ? 3 : r === 'Raro' ? 2 : 1;
  itemsToInherit.sort((a, b) => rarityWeight(b.rarity) - rarityWeight(a.rarity));

  const defaultVillageId = world.villages[0]?.id;
  const deadVillageId = deadAgent.villageId || defaultVillageId;
  const completedGuilds = world.structures.filter(
    (s) => s.kind === 'adventurer_guild' && s.complete
  );
  const guild =
    completedGuilds.find((s) => (s.villageId || defaultVillageId) === deadVillageId) ??
    completedGuilds.find(
      (s) =>
        deadVillageId &&
        s.villageId &&
        areVillagesAllied(world, deadVillageId, s.villageId)
    ) ??
    completedGuilds.find(
      (s) =>
        !deadVillageId ||
        !s.villageId ||
        !areVillagesAtWar(world, deadVillageId, s.villageId)
    );

  const isFriendlyVillage = (candidateVillageId?: string): boolean => {
    const cid = candidateVillageId || defaultVillageId;
    if (!deadVillageId || !cid || cid === deadVillageId) return true;
    return !areVillagesAtWar(world, deadVillageId, cid);
  };

  const potentialHeirs: Agent[] = [];
  for (const childId of deadAgent.childrenIds) {
    const c = world.agents.find(
      (a) =>
        a.id === childId &&
        a.alive &&
        a.lifeStage !== 'child' &&
        a.lifeStage !== 'youth' &&
        isFriendlyVillage(a.villageId)
    );
    if (c) potentialHeirs.push(c);
  }
  if (deadAgent.partnerId) {
    const p = world.agents.find(
      (a) =>
        a.id === deadAgent.partnerId &&
        a.alive &&
        a.lifeStage !== 'child' &&
        a.lifeStage !== 'youth' &&
        isFriendlyVillage(a.villageId)
    );
    if (p) potentialHeirs.push(p);
  }
  if (deadAgent.partyId) {
    for (const mate of world.agents) {
      if (
        mate.alive &&
        mate.id !== deadAgent.id &&
        mate.partyId === deadAgent.partyId &&
        mate.lifeStage !== 'child' &&
        mate.lifeStage !== 'youth' &&
        isFriendlyVillage(mate.villageId)
      ) {
        potentialHeirs.push(mate);
      }
    }
  }
  const sameVillageGuildHeirs: Agent[] = [];
  const alliedGuildHeirs: Agent[] = [];
  for (const other of world.agents) {
    if (
      other.alive &&
      other.species === 'human' &&
      other.lifeStage !== 'child' &&
      other.lifeStage !== 'youth' &&
      other.id !== deadAgent.id &&
      other.guildMember
    ) {
      const otherVid = other.villageId || defaultVillageId;
      if (!deadVillageId || otherVid === deadVillageId) {
        sameVillageGuildHeirs.push(other);
      } else if (otherVid && areVillagesAllied(world, deadVillageId, otherVid)) {
        alliedGuildHeirs.push(other);
      }
    }
  }
  potentialHeirs.push(...sameVillageGuildHeirs, ...alliedGuildHeirs);

  let remainingDeathPouchCoins = Math.max(0, Math.floor(deadAgent.coins ?? 0));
  let droppedDeathCoinsPouch = false;

  const clearDeadAgentSlotForItem = (item: CraftedItem) => {
    if (item.slot === 'weapon' && eq.weaponName === item.name) {
      eq.weaponRarity = 'Comum';
      eq.weaponName = undefined;
      eq.weaponSpriteKey = undefined;
      eq.weaponTwoHanded = undefined;
      eq.weaponDamageDie = undefined;
      eq.weaponHeirloomFrom = undefined;
      eq.weaponTier = 'wood';
      if (eq.specialItem && eq.specialItem.name === item.name) {
        eq.specialItem = null;
      }
    } else if (item.slot === 'armor' && eq.armorName === item.name) {
      eq.armorRarity = 'Comum';
      eq.armorName = undefined;
      eq.armorCategory = 'none';
      eq.armorSpriteKey = undefined;
      eq.armorHeirloomFrom = undefined;
      eq.armorTier = 'none';
    } else if (item.slot === 'shield' && eq.shieldName === item.name) {
      eq.shieldRarity = 'Comum';
      eq.shieldName = undefined;
      eq.shieldKind = undefined;
      eq.shieldSpriteKey = undefined;
      eq.shieldHeirloomFrom = undefined;
      eq.hasShield = false;
      syncAgentEquipmentSlots(deadAgent, 'shield');
    }
    if (item.slot === 'weapon' && !eq.weaponName) {
      syncAgentEquipmentSlots(deadAgent, 'weapon');
    } else if (item.slot === 'armor' && eq.armorTier === 'none') {
      syncAgentEquipmentSlots(deadAgent, 'armor');
    }
  };

  for (const item of itemsToInherit) {
    item.heirloomFromName = item.heirloomFromName ?? deadAgent.name;

    const strictClassProficiency = getWorldRules(world).strictClassProficiency;
    const compatibleHeir = potentialHeirs.find(
      (h) =>
        canEquip(h, item, { strictClassProficiency }).ok &&
        (item.rarity === 'Único' ||
          scoreCraftedItemForAgent(h, item) > scoreEquippedSlotForAgent(h, item.slot))
    );
    if (compatibleHeir && applyCraftedItemToAgent(compatibleHeir, item, world)) {
      clearDeadAgentSlotForItem(item);
      addMoodMemory(compatibleHeir, 'heirloom_equipped', world.time.totalDays);
      recordBondMemory(compatibleHeir, deadAgent.id, 'inherited', world.time.totalDays);
      withBackstageCause(
        'guild',
        'heirloom_inherited',
        {
          actorId: compatibleHeir.id,
          targetId: deadAgent.id,
          villageId: compatibleHeir.villageId,
          time: world.time,
          summary: `${compatibleHeir.name} herdou ${item.name} [${item.rarity}] de ${deadAgent.name}`,
          data: { itemName: item.name, rarity: item.rarity },
        },
        () => {
          addDiaryEntry(
            compatibleHeir,
            world.time,
            `Herdou ${item.name} [${item.rarity}] de ${deadAgent.name}.`,
            'milestone'
          );
          notifyProtagonistEvent(
            world,
            compatibleHeir,
            'milestone',
            `${compatibleHeir.name} herdou ${item.name} de ${deadAgent.name}!`
          );
          emitEvent?.(
            'guild',
            `${compatibleHeir.name} herdou ${item.name} [${item.rarity}] de ${deadAgent.name}.`,
            { agentId: compatibleHeir.id, x: compatibleHeir.x, y: compatibleHeir.y }
          );
        }
      );
      continue;
    }

    if (guild) {
      guild.guildVault = guild.guildVault ?? [];
      guild.guildVault.push(item);
      clearDeadAgentSlotForItem(item);
      emitEvent?.(
        'guild',
        `${item.name} [${item.rarity}] de ${deadAgent.name} foi guardado no Cofre da Guilda.`,
        { structureId: guild.id, x: guild.x, y: guild.y }
      );
      continue;
    }

    // Anti-limbo no chão: cria/valida a bolsinha protegida ANTES de limpar o slot do falecido
    const pouchCoins = !droppedDeathCoinsPouch
      ? Math.min(remainingDeathPouchCoins, 8)
      : 0;
    const pouch = spawnLootPouch(world, {
      x: deadAgent.x,
      y: deadAgent.y,
      coins: pouchCoins,
      craftedItem: item,
      rarity: item.rarity,
      isHighRarity: true,
      neverExpires: item.rarity === 'Único',
      sourceName: `Espólio de ${deadAgent.name}`,
      expireDays: 3,
    });
    if (Array.isArray(world.lootPouches) && world.lootPouches.includes(pouch)) {
      if (!droppedDeathCoinsPouch) {
        droppedDeathCoinsPouch = true;
        if (pouchCoins > 0) {
          remainingDeathPouchCoins = Math.max(0, remainingDeathPouchCoins - pouchCoins);
          deadAgent.coins = Math.max(0, Math.floor(deadAgent.coins ?? 0) - pouchCoins);
          // Compensa o mint em spawnLootPouch: transferência de deadAgent -> pouch é zero-net em coinsAggregate.
          recordCoinDelta('loot_and_dungeons', -pouchCoins);
        }
      }
      clearDeadAgentSlotForItem(item);
    }
  }
}
