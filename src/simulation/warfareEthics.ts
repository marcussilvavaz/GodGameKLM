import type {
  Agent,
  LostGodAspect,
  LostGodStatue,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import {
  arePointsSameSideOfRiver,
  createRng,
  isBridgeActive,
  isPointInAnyVillageChunk,
  moveEntityTowardWithBridge,
} from './mapGenerator';
import {
  areVillagesAtWar,
  getDiplomaticKey,
  getHolyWarCombatBonus,
  getOrCreateDiplomaticRelation,
  recordSacredGrievanceOnRelation,
} from './diplomacy';
import { addClanHistoryMilestone, adjustClanRelation, getClanById } from './clans';
import { pushVillageHistory } from './villages';
import { addMoodMemory } from './mood';
import { addDiaryEntry } from './traits';
import { canExileAgentToBandit, exileAgentToBanditCamp } from './social';
import { isSacredProphet, LOST_GOD_STATUE_CATALOG } from './lostGod';
import { withBackstageCause } from './backstageHistory';
import {
  isAgentBusyInExclusiveMission,
  isWorldCooldownTickManaged,
  pushCombatTextCue,
  resolveArcherWeaponStance,
} from './combat';
import { resolveAgentVsAgentAttack } from './goblins';
import { notifyProtagonistEvent } from './protagonists';

export type WildernessMoralReaction = 'attack' | 'intimidate' | 'spare' | 'retreat';

export type WarfareEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget
) => void;

export const WILDERNESS_ENCOUNTER_COOLDOWN_SEC = 45;
export const WILDERNESS_ENCOUNTER_RADIUS = 150;
export const WILDERNESS_SPATIAL_CELL_SIZE = 160;
export const FEUD_DUEL_COOLDOWN_DAYS = 10;
export const MAX_ACTIVE_VENDETTA_DUELS = 2;
export const FEUD_DUEL_TRIGGER_SCORE = -75;
export const STATUE_DESECRATION_DURATION_DAYS = 8;
export const STATUE_DESECRATION_PROXIMITY = 140;
export const STATUE_PURIFICATION_RADIUS = 96;

/** Cooldowns transitórios de encontro no ermo (45s por par) — 0 bytes no save. */
const wildernessCooldownsByWorld = new WeakMap<WorldState, Map<string, number>>();

/** Bucket espacial reutilizável para evitar alocações recorrentes no loop. */
const spatialBuckets = new Map<number, Agent[]>();
const activeBucketKeys: number[] = [];

function hashStringSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeSubRng(world: WorldState, salt: string): () => number {
  const base = (world.seed ^ hashStringSeed(`${salt}:${world.time.totalDays}`)) >>> 0;
  return createRng(base || 1);
}

function getCanonicalPairKey(idA: string, idB: string): string {
  return idA < idB ? `${idA}::${idB}` : `${idB}::${idA}`;
}

function getCooldownMap(world: WorldState): Map<string, number> {
  let map = wildernessCooldownsByWorld.get(world);
  if (!map) {
    map = new Map<string, number>();
    wildernessCooldownsByWorld.set(world, map);
  }
  return map;
}

function hasAnyActiveWar(world: WorldState): boolean {
  if (!world.diplomacy) return false;
  for (const rel of Object.values(world.diplomacy)) {
    if (rel.state === 'war') return true;
  }
  return false;
}

function isCombatantRole(agent: Agent): boolean {
  return (
    Boolean(agent.guildMember) ||
    agent.profession === 'Caçador' ||
    agent.personality === 'Corajoso'
  );
}

function pickWeightedReaction(
  weights: Record<WildernessMoralReaction, number>,
  subRng: () => number
): WildernessMoralReaction {
  const total =
    Math.max(0, weights.attack) +
    Math.max(0, weights.intimidate) +
    Math.max(0, weights.spare) +
    Math.max(0, weights.retreat);
  if (total <= 0) return 'spare';
  let roll = subRng() * total;
  const order: WildernessMoralReaction[] = ['attack', 'intimidate', 'spare', 'retreat'];
  for (const key of order) {
    roll -= Math.max(0, weights[key]);
    if (roll <= 0) return key;
  }
  return 'spare';
}

/**
 * Resolve a vertente de fé dominante de uma vila:
 * 1) Fé primária ancorada (`village.primaryFaith`);
 * 2) Profeta sagrado vivo da vila;
 * 3) Primeira estátua em `village.discoveredStatues`;
 * 4) Primeira estátua descoberta em `world.lostGodStatues`;
 * 5) null.
 */
export function getVillageFaithAspect(
  world: WorldState,
  villageId: string | undefined | null
): LostGodAspect | null {
  if (!villageId) return null;
  const village = world.villages.find((v) => v.id === villageId);
  if (village?.primaryFaith) {
    return village.primaryFaith;
  }
  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (a.alive && a.species === 'human' && a.villageId === villageId && isSacredProphet(a)) {
      return a.prophet!.aspect;
    }
  }
  if (village?.discoveredStatues && village.discoveredStatues.length > 0) {
    return village.discoveredStatues[0];
  }
  const statues = world.lostGodStatues ?? [];
  for (let i = 0; i < statues.length; i++) {
    const s = statues[i];
    if (s.discoveredByVillageIds.includes(villageId)) {
      return s.aspect;
    }
  }
  return null;
}

/**
 * Matriz moral para encontros hostis no ermo estritamente entre reinos em guerra.
 * Combina vertente de fé, humor (RimWorld), personalidade e condição do alvo.
 * Trava rígida: crianças NUNCA sofrem ataque letal.
 */
export function evaluateWildernessMoralReaction(
  attacker: Agent,
  target: Agent,
  world: WorldState,
  subRng: () => number
): WildernessMoralReaction {
  const attackerHpRatio = attacker.hp / Math.max(1, attacker.maxHp);
  const targetHpRatio = target.hp / Math.max(1, target.maxHp);
  const aspect = getVillageFaithAspect(world, attacker.villageId);
  const mood = attacker.moodScore ?? 55;
  const targetIsChild = target.lifeStage === 'child';
  const targetIsCivilian = !isCombatantRole(target);
  const targetIsWounded = targetHpRatio <= 0.45;

  if (attackerHpRatio <= 0.28) {
    return 'retreat';
  }

  // Trava rígida anti-execução de crianças no ermo
  if (targetIsChild) {
    if (aspect === 'light' || aspect === 'nature') return 'spare';
    if (attacker.personality === 'Cauteloso' || attacker.personality === 'Sociável') return 'spare';
    return subRng() < 0.72 ? 'spare' : 'retreat';
  }

  const w: Record<WildernessMoralReaction, number> = {
    attack: 30,
    intimidate: 25,
    spare: 20,
    retreat: 15,
  };

  // Código moral da vertente de fé
  if (aspect === 'light') {
    w.spare += targetIsCivilian || targetIsWounded ? 42 : 16;
    w.attack -= targetIsCivilian ? 18 : 6;
    w.intimidate += 8;
  } else if (aspect === 'nature') {
    w.spare += targetIsCivilian || targetIsWounded ? 34 : 18;
    w.retreat += 16;
    w.attack -= 8;
  } else if (aspect === 'flame') {
    w.attack += targetIsCivilian ? 10 : 34;
    w.intimidate += 12;
    w.spare -= 8;
    w.retreat -= 8;
  } else if (aspect === 'shadow') {
    w.intimidate += 36;
    w.attack += targetIsWounded ? 20 : 12;
    w.spare -= 10;
  }

  // Personalidade
  if (attacker.personality === 'Corajoso') {
    w.attack += 18;
    w.retreat -= 10;
  } else if (attacker.personality === 'Ambicioso') {
    w.intimidate += 20;
    w.attack += 8;
  } else if (attacker.personality === 'Cauteloso') {
    w.retreat += 20;
    w.spare += 10;
    w.attack -= 8;
  } else if (attacker.personality === 'Sociável') {
    w.spare += 22;
    w.attack -= 12;
  } else if (attacker.personality === 'Pacífico') {
    w.retreat += 12;
    w.spare += 14;
    w.attack -= 10;
  }

  // Humor (RimWorld)
  if (mood < 35) {
    w.attack += 16;
    w.intimidate += 10;
    w.spare -= 10;
  } else if (mood >= 72) {
    w.spare += 14;
    w.attack -= 6;
  }

  return pickWeightedReaction(w, subRng);
}

/**
 * Avalia encontros hostis no ermo estritamente entre humanos de reinos em `war`,
 * fora dos chunks das vilas, usando bucket espacial 160px e cooldown 45s em WeakMap.
 */
export function stepWildernessWarEncounters(
  world: WorldState,
  dt: number,
  _rng: () => number,
  emitEvent?: WarfareEventEmitter
): number {
  const cooldowns = getCooldownMap(world);
  if (cooldowns.size > 0) {
    for (const [key, remaining] of cooldowns.entries()) {
      const next = remaining - dt;
      if (next <= 0) {
        cooldowns.delete(key);
      } else {
        cooldowns.set(key, next);
      }
    }
  }

  if (!hasAnyActiveWar(world)) return 0;

  // Coleta apenas humanos vivos fora das vilas e livres de missões exclusivas / estado sagrado
  const candidates: Agent[] = [];
  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    if (
      !ag.alive ||
      ag.species !== 'human' ||
      ag.isInsideHouse ||
      !ag.villageId ||
      isAgentBusyInExclusiveMission(ag) ||
      isSacredProphet(ag)
    ) {
      continue;
    }
    if (isPointInAnyVillageChunk(world, ag.x, ag.y, 20)) continue;
    candidates.push(ag);
  }
  if (candidates.length < 2) return 0;

  // Limpa buckets reutilizáveis
  for (let i = 0; i < activeBucketKeys.length; i++) {
    const bucket = spatialBuckets.get(activeBucketKeys[i]);
    if (bucket) bucket.length = 0;
  }
  activeBucketKeys.length = 0;

  const packKey = (cx: number, cy: number): number => ((cx + 512) << 10) | ((cy + 512) & 0x3ff);

  for (let i = 0; i < candidates.length; i++) {
    const ag = candidates[i];
    const cx = Math.floor(ag.x / WILDERNESS_SPATIAL_CELL_SIZE);
    const cy = Math.floor(ag.y / WILDERNESS_SPATIAL_CELL_SIZE);
    const key = packKey(cx, cy);
    let bucket = spatialBuckets.get(key);
    if (!bucket) {
      bucket = [];
      spatialBuckets.set(key, bucket);
    }
    if (bucket.length === 0) activeBucketKeys.push(key);
    bucket.push(ag);
  }

  let resolvedCount = 0;

  for (let i = 0; i < candidates.length; i++) {
    const a = candidates[i];
    if (!a.alive || a.unconscious) continue;
    const cx = Math.floor(a.x / WILDERNESS_SPATIAL_CELL_SIZE);
    const cy = Math.floor(a.y / WILDERNESS_SPATIAL_CELL_SIZE);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = spatialBuckets.get(packKey(cx + dx, cy + dy));
        if (!bucket || bucket.length === 0) continue;
        for (let j = 0; j < bucket.length; j++) {
          const b = bucket[j];
          if (b.id <= a.id || !b.alive || b.unconscious) continue;
          if (!a.villageId || !b.villageId || a.villageId === b.villageId) continue;
          if (!areVillagesAtWar(world, a.villageId, b.villageId)) continue;

          const dist = Math.hypot(b.x - a.x, b.y - a.y);
          if (dist > WILDERNESS_ENCOUNTER_RADIUS) continue;

          const pairKey = getCanonicalPairKey(a.id, b.id);
          if ((cooldowns.get(pairKey) ?? 0) > 0) continue;

          const subRng = makeSubRng(world, `wild:${pairKey}`);
          const actor = isCombatantRole(a) && !isCombatantRole(b) ? a : isCombatantRole(b) && !isCombatantRole(a) ? b : subRng() < 0.5 ? a : b;
          const other = actor === a ? b : a;
          const reaction = evaluateWildernessMoralReaction(actor, other, world, subRng);

          cooldowns.set(pairKey, WILDERNESS_ENCOUNTER_COOLDOWN_SEC);
          resolvedCount++;

          if (reaction === 'spare') {
            addMoodMemory(actor, 'war_mercy', world.time.totalDays);
            actor.actionLabel = `Poupou ${other.name} no ermo`;
            addDiaryEntry(
              actor,
              world.time,
              `Cruzou com ${other.name} no ermo durante a guerra e escolheu mostrar clemência.`,
              'social'
            );
            emitEvent?.(
              'settlement',
              `${actor.name} poupou ${other.name} em encontro no ermo.`,
              { agentId: actor.id, x: actor.x, y: actor.y }
            );
          } else if (reaction === 'retreat') {
            const awayX = actor.x + (actor.x >= other.x ? 120 : -120);
            const awayY = actor.y + (actor.y >= other.y ? 90 : -90);
            moveEntityTowardWithBridge(actor, awayX, awayY, 44, Math.min(0.8, dt), world);
            actor.actionLabel = 'Recuando de encontro no ermo';
          } else if (reaction === 'intimidate') {
            let lootText = '';
            const coins = other.coins ?? 0;
            if (coins > 0) {
              const take = Math.min(coins, 1 + Math.floor(subRng() * 4));
              other.coins -= take;
              actor.coins = (actor.coins ?? 0) + take;
              lootText = ` (${take} moeda${take > 1 ? 's' : ''})`;
            } else if (other.carryingFood > 0) {
              other.carryingFood -= 1;
              actor.carryingFood += 1;
              lootText = ' (1 alimento)';
            }
            actor.actionLabel = `Intimidou ${other.name}${lootText}`;
            pushCombatTextCue(world, {
              x: other.x,
              y: other.y - 34,
              text: 'Intimidado',
              outcome: 'miss',
              targetAgentId: other.id,
            });
            withBackstageCause(
              'diplomacy',
              'wilderness_intimidate',
              {
                actorId: actor.id,
                targetId: other.id,
                summary: `${actor.name} intimidou ${other.name}${lootText}`,
                time: world.time,
              },
              () => {
                emitEvent?.(
                  'settlement',
                  `${actor.name} intimidou e saqueou ${other.name}${lootText} no ermo.`,
                  { agentId: actor.id, x: actor.x, y: actor.y }
                );
              }
            );
          } else if (other.lifeStage !== 'child') {
            // Ataque real (com sameFactionOnly: true e proteção rígida a crianças acima)
            if (dist > 72) {
              moveEntityTowardWithBridge(actor, other.x, other.y, 40, Math.min(0.8, dt), world);
            }
            if ((actor.combatCooldown ?? 0) <= 0) {
              const fervor = getHolyWarCombatBonus(world, actor.villageId, other.villageId);
              resolveAgentVsAgentAttack(
                actor,
                other,
                world,
                subRng,
                {
                  sameFactionOnly: true,
                  ...(fervor.attack > 0
                    ? { extraAttackBonus: fervor.attack, extraDamageBonus: fervor.damage }
                    : {}),
                },
                emitEvent
              );
              actor.combatCooldown = 1.6;
            }
            actor.actionLabel = `Enfrentando ${other.name} no ermo`;
          }
        }
      }
    }
  }

  return resolvedCount;
}

/**
 * Seleciona 1×/dia até 2 duelos de vingança (vendettaMission) ativos globalmente
 * para clãs em rixa de sangue (`score <= -75` ou `lastReason === 'blood_feud'`).
 * Totalmente isolado da diplomacia estadual.
 */
export function evaluateBloodFeudDuelsDaily(
  world: WorldState,
  emitEvent?: WarfareEventEmitter
): number {
  if (!world.clanRelations) return 0;

  let activeDuels = 0;
  for (let i = 0; i < world.agents.length; i++) {
    if (world.agents[i].alive && world.agents[i].vendettaMission) activeDuels++;
  }
  if (activeDuels >= MAX_ACTIVE_VENDETTA_DUELS) return 0;

  const today = world.time.totalDays;
  const bridgeActive = isBridgeActive(world.map.bridge);
  let dispatched = 0;

  for (const [key, entry] of Object.entries(world.clanRelations)) {
    if (activeDuels >= MAX_ACTIVE_VENDETTA_DUELS) break;
    const isFeud = entry.score <= FEUD_DUEL_TRIGGER_SCORE || entry.lastReason === 'blood_feud';
    if (!isFeud) continue;
    if (today - (entry.lastFeudDuelDay ?? -999) < FEUD_DUEL_COOLDOWN_DAYS) continue;

    const [clanAId, clanBId] = key.split('::');
    if (!clanAId || !clanBId) continue;
    const clanA = getClanById(world, clanAId);
    const clanB = getClanById(world, clanBId);
    if (!clanA || !clanB || clanA.extinct || clanB.extinct) continue;

    // Prefere o instigador vivo como alvo do duelo
    const instigator = entry.feudInstigatorAgentId
      ? world.agents.find((a) => a.alive && a.id === entry.feudInstigatorAgentId)
      : undefined;

    let avengerClanId = clanAId;
    let targetClanId = clanBId;
    if (instigator?.clanId === clanAId) {
      avengerClanId = clanBId;
      targetClanId = clanAId;
    }

    const reservedTargetIds = new Set<string>();
    for (let k = 0; k < world.agents.length; k++) {
      const ag = world.agents[k];
      if (ag.alive && ag.vendettaMission) {
        reservedTargetIds.add(ag.id);
        reservedTargetIds.add(ag.vendettaMission.targetAgentId);
      }
    }

    const isEligibleChallenger = (a: Agent): boolean =>
      a.alive &&
      a.species === 'human' &&
      a.clanId === avengerClanId &&
      a.lifeStage === 'adult' &&
      !a.isInsideHouse &&
      !isAgentBusyInExclusiveMission(a) &&
      !reservedTargetIds.has(a.id) &&
      !isSacredProphet(a) &&
      a.needs.hunger < 80 &&
      a.hp > a.maxHp * 0.4;

    const isEligibleTarget = (a: Agent): boolean =>
      a.alive &&
      a.species === 'human' &&
      a.clanId === targetClanId &&
      a.lifeStage === 'adult' &&
      !a.isInsideHouse &&
      !isAgentBusyInExclusiveMission(a) &&
      !reservedTargetIds.has(a.id) &&
      !isSacredProphet(a) &&
      Boolean(a.villageId);

    const avenger = world.agents
      .filter(isEligibleChallenger)
      .sort((a, b) => Number(isCombatantRole(b)) - Number(isCombatantRole(a)))[0];
    if (!avenger) continue;

    const target =
      instigator && isEligibleTarget(instigator)
        ? instigator
        : world.agents.find(isEligibleTarget);
    if (!target || !target.villageId) continue;

    if (!bridgeActive && !arePointsSameSideOfRiver(avenger.x, avenger.y, target.x, target.y, world.map)) {
      continue;
    }

    const dist = Math.hypot(target.x - avenger.x, target.y - avenger.y);
    const missionSec = Math.max(40, Math.min(360, Math.ceil(dist / 36) + 60));

    avenger.vendettaMission = {
      kind: 'duel_challenge',
      targetAgentId: target.id,
      targetVillageId: target.villageId,
      clanRelationKey: key,
      expiresSec: missionSec,
      phase: 'traveling',
    };
    avenger.action = 'defending';
    avenger.actionLabel = `Duelo de vingança contra ${target.name}`;
    entry.lastFeudDuelDay = today;
    activeDuels++;
    dispatched++;

    const avengerClan = getClanById(world, avengerClanId);
    if (avengerClan) {
      addClanHistoryMilestone(
        avengerClan,
        `Ano ${world.time.year}: ${avenger.name} partiu em duelo de vingança contra ${target.name}.`
      );
    }
    emitEvent?.(
      'clan',
      `${avenger.name} partiu em duelo de vingança 1×1 contra ${target.name}.`,
      { agentId: avenger.id, x: avenger.x, y: avenger.y }
    );
  }

  return dispatched;
}

function clearVendettaMission(agent: Agent, actionLabel?: string): void {
  agent.vendettaMission = undefined;
  if (agent.alive && !agent.unconscious && !agent.inDungeonId && !agent.captiveInStructureId) {
    agent.action = 'wandering';
    agent.targetId = null;
    agent.targetPos = null;
    if (actionLabel) {
      agent.actionLabel = actionLabel;
    }
  }
}

function findProphetForDuel(world: WorldState, a: Agent, b: Agent): Agent | null {
  let fallback: Agent | null = null;
  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    if (
      !ag.alive ||
      ag.species !== 'human' ||
      ag.unconscious ||
      ag.inDungeonId ||
      ag.captiveInStructureId ||
      !isSacredProphet(ag)
    ) {
      continue;
    }
    const dA = Math.hypot(ag.x - a.x, ag.y - a.y);
    const dB = Math.hypot(ag.x - b.x, ag.y - b.y);
    if (dA <= 280 || dB <= 280) {
      return ag;
    }
    if (!fallback && (ag.villageId === a.villageId || ag.villageId === b.villageId)) {
      fallback = ag;
    }
  }
  return fallback;
}

/**
 * Avança missões solo de duelo de vingança 1×1 (`vendettaMission`),
 * completamente isoladas de `world.diplomacy`, `warExhaustion` e `ally_reinforce`.
 */
export function stepVendettaMissions(
  world: WorldState,
  simDt: number,
  _rng: () => number,
  emitEvent?: WarfareEventEmitter
): void {
  const bridgeActive = isBridgeActive(world.map.bridge);

  for (let i = 0; i < world.agents.length; i++) {
    const challenger = world.agents[i];
    const mission = challenger.vendettaMission;
    if (!challenger.alive || !mission) continue;

    if (challenger.unconscious || challenger.inDungeonId || challenger.captiveInStructureId) {
      clearVendettaMission(challenger);
      continue;
    }

    mission.expiresSec -= simDt;
    const cooldownManaged = isWorldCooldownTickManaged(world);
    if (!cooldownManaged && (challenger.combatCooldown ?? 0) > 0) {
      challenger.combatCooldown = Math.max(0, (challenger.combatCooldown ?? 0) - simDt);
    }

    const target = world.agents.find((a) => a.id === mission.targetAgentId);
    const invalidTarget =
      !target ||
      !target.alive ||
      target.species !== 'human' ||
      Boolean(target.unconscious) ||
      Boolean(target.isInsideHouse) ||
      Boolean(target.inDungeonId) ||
      Boolean(target.captiveInStructureId) ||
      isSacredProphet(target);
    const abortedNeeds =
      challenger.needs.hunger >= 85 || challenger.hp <= challenger.maxHp * 0.25;

    if (mission.expiresSec <= 0 || invalidTarget || abortedNeeds) {
      clearVendettaMission(challenger, 'Retornando da jornada');
      continue;
    }

    if (
      !bridgeActive &&
      !arePointsSameSideOfRiver(challenger.x, challenger.y, target.x, target.y, world.map)
    ) {
      clearVendettaMission(challenger, 'Duelo adiado — rio intransponível');
      continue;
    }

    const dist = Math.hypot(target.x - challenger.x, target.y - challenger.y);

    if (mission.phase === 'traveling') {
      if (dist > 72) {
        moveEntityTowardWithBridge(challenger, target.x, target.y, 40, simDt, world);
        challenger.action = 'defending';
        challenger.actionLabel = `Indo desafiar ${target.name}`;
        continue;
      }

      // Estágio 1: Intercessão/Bênção do Profeta + escolha orgânica do alvo
      const subRng = makeSubRng(world, `vendetta:${challenger.id}:${target.id}`);
      const prophet = findProphetForDuel(world, challenger, target);
      if (prophet?.prophet) {
        if (prophet.prophet.aspect === 'light' || prophet.prophet.aspect === 'nature') {
          mission.prophetInterceded = true;
        } else {
          mission.blessedByAspect = prophet.prophet.aspect;
          if (
            prophet.villageId &&
            challenger.villageId === prophet.villageId &&
            target.villageId !== prophet.villageId
          ) {
            mission.blessedAgentId = challenger.id;
          } else if (
            prophet.villageId &&
            target.villageId === prophet.villageId &&
            challenger.villageId !== prophet.villageId
          ) {
            mission.blessedAgentId = target.id;
          } else {
            const dCh = Math.hypot(prophet.x - challenger.x, prophet.y - challenger.y);
            const dTg = Math.hypot(prophet.x - target.x, prophet.y - target.y);
            mission.blessedAgentId = dCh <= dTg ? challenger.id : target.id;
          }
        }
      }

      const wergildCost = 10 + Math.floor(subRng() * 15); // 10..24 moedas
      const targetCoins = target.coins ?? 0;
      const clanPayers =
        target.clanId
          ? world.agents.filter(
              (a) =>
                a.alive &&
                a.species === 'human' &&
                a.id !== target.id &&
                a.clanId === target.clanId &&
                (a.coins ?? 0) > 0
            )
          : [];
      const clanPoolCoins = clanPayers.reduce((sum, a) => sum + (a.coins ?? 0), 0);
      const canPayWergild = targetCoins + clanPoolCoins >= wergildCost;

      const wergildBias =
        (mission.prophetInterceded ? 0.55 : 0.18) +
        (target.personality === 'Cauteloso' || target.personality === 'Sociável' || target.personality === 'Pacífico' ? 0.25 : 0) +
        (target.hp <= target.maxHp * 0.55 ? 0.2 : 0);

      if (canPayWergild && subRng() < wergildBias) {
        let remaining = wergildCost;
        const fromTarget = Math.min(target.coins ?? 0, remaining);
        target.coins = (target.coins ?? 0) - fromTarget;
        remaining -= fromTarget;
        for (let p = 0; p < clanPayers.length && remaining > 0; p++) {
          const payer = clanPayers[p];
          const take = Math.min(payer.coins ?? 0, remaining);
          payer.coins = (payer.coins ?? 0) - take;
          remaining -= take;
        }
        challenger.coins = (challenger.coins ?? 0) + wergildCost;
        if (challenger.clanId && target.clanId && challenger.clanId !== target.clanId) {
          adjustClanRelation(world, challenger.clanId, target.clanId, 30, 'peace');
        }
        addMoodMemory(challenger, 'vengeance_settled', world.time.totalDays);
        addMoodMemory(target, 'war_mercy', world.time.totalDays);
        clearVendettaMission(challenger, 'Honra paga em wergild');
        emitEvent?.(
          'clan',
          mission.prophetInterceded && prophet
            ? `${prophet.name} intercedeu! ${target.name} pagou wergild (${wergildCost} moedas) a ${challenger.name}.`
            : `${target.name} pagou wergild (${wergildCost} moedas) a ${challenger.name} para encerrar a rixa.`,
          { agentId: challenger.id, x: challenger.x, y: challenger.y }
        );
        continue;
      }

      const wantsFleeExile =
        !mission.blessedByAspect &&
        target.personality === 'Cauteloso' &&
        target.hp <= target.maxHp * 0.5 &&
        subRng() < 0.35;
      if (wantsFleeExile && canExileAgentToBandit(target, world)) {
        const camp = exileAgentToBanditCamp(target, world, subRng, emitEvent, {
          rivalClanId: challenger.clanId,
          reasonText: 'Fugiu de duelo de vingança',
          thoughtText: `Fugi para sobreviver ao duelo com ${challenger.name}...`,
        });
        if (camp) {
          addMoodMemory(challenger, 'vengeance_settled', world.time.totalDays);
          clearVendettaMission(challenger, 'Rival fugiu para o exílio');
          emitEvent?.(
            'clan',
            `${target.name} fugiu para o exílio diante do duelo de vingança de ${challenger.name}.`,
            { agentId: challenger.id, x: challenger.x, y: challenger.y }
          );
          continue;
        }
      }

      // Aceita o duelo 1×1
      mission.phase = 'dueling';
      mission.expiresSec = Math.max(mission.expiresSec, 45);
      emitEvent?.(
        'clan',
        mission.blessedByAspect && prophet
          ? `${prophet.name} abençoou o duelo de vingança entre ${challenger.name} e ${target.name}!`
          : `${target.name} aceitou o duelo de vingança 1×1 contra ${challenger.name}!`,
        { agentId: challenger.id, x: challenger.x, y: challenger.y }
      );
    }

    // Estágio 2: Duelo 1×1 ativo até inconsciência
    if (!cooldownManaged && (target.combatCooldown ?? 0) > 0) {
      target.combatCooldown = Math.max(0, (target.combatCooldown ?? 0) - simDt);
    }

    if (dist > 85) {
      moveEntityTowardWithBridge(challenger, target.x, target.y, 40, simDt, world);
      continue;
    }

    const duelRng = makeSubRng(world, `duel:${challenger.id}:${target.id}:${Math.floor(mission.expiresSec)}`);
    const challengerBlessBonus =
      mission.blessedByAspect && (!mission.blessedAgentId || mission.blessedAgentId === challenger.id)
        ? 2
        : 0;
    const targetBlessBonus =
      mission.blessedByAspect && mission.blessedAgentId === target.id ? 2 : 0;

    const isPhysicalDuelArcher = (agent: Agent): boolean => {
      if (agent.guildClass === 'Mago' || agent.equipment?.weaponKind === 'staff') return false;
      return (
        agent.guildClass === 'Arqueiro' ||
        agent.equipment?.weaponKind === 'bow' ||
        agent.equipment?.weaponKind === 'crossbow' ||
        agent.heldItem === 'bow' ||
        agent.heldItem === 'crossbow'
      );
    };

    if ((challenger.combatCooldown ?? 0) <= 0 && !target.unconscious && target.alive) {
      const challengerIsArcher = isPhysicalDuelArcher(challenger);
      const challengerStance = challengerIsArcher
        ? resolveArcherWeaponStance(challenger, world, { extraTarget: target })
        : 'bow';
      const challengerUsesDagger = challengerIsArcher && challengerStance === 'dagger';
      resolveAgentVsAgentAttack(
        challenger,
        target,
        world,
        duelRng,
        {
          isDuel: true,
          isRanged: challengerIsArcher && !challengerUsesDagger,
          implicitDagger: challengerUsesDagger,
          extraAttackBonus: challengerBlessBonus,
          extraDamageBonus: challengerBlessBonus,
        },
        emitEvent
      );
      challenger.combatCooldown = 1.4;
    }

    if ((target.combatCooldown ?? 0) <= 0 && target.alive && !target.unconscious && challenger.alive) {
      const targetIsArcher = isPhysicalDuelArcher(target);
      const targetStance = targetIsArcher
        ? resolveArcherWeaponStance(target, world, { extraTarget: challenger })
        : 'bow';
      const targetUsesDagger = targetIsArcher && targetStance === 'dagger';
      resolveAgentVsAgentAttack(
        target,
        challenger,
        world,
        duelRng,
        {
          isDuel: true,
          isRanged: targetIsArcher && !targetUsesDagger,
          implicitDagger: targetUsesDagger,
          extraAttackBonus: targetBlessBonus,
          extraDamageBonus: targetBlessBonus,
        },
        emitEvent
      );
      target.combatCooldown = 1.4;
    }

    if (target.unconscious || !target.alive || challenger.unconscious || !challenger.alive) {
      const winner = challenger.alive && !challenger.unconscious ? challenger : target;
      const loser = winner === challenger ? target : challenger;
      addMoodMemory(winner, 'vengeance_settled', world.time.totalDays);
      if (challenger.clanId && target.clanId && challenger.clanId !== target.clanId) {
        adjustClanRelation(world, challenger.clanId, target.clanId, 10, 'duel');
      }
      clearVendettaMission(challenger);
      if (winner.alive && !winner.unconscious) {
        winner.actionLabel = `Venceu duelo contra ${loser.name}`;
      }
      emitEvent?.(
        'clan',
        `${winner.name} venceu o duelo de vingança contra ${loser.name}!`,
        { agentId: winner.id, x: winner.x, y: winner.y }
      );
      notifyProtagonistEvent(
        world,
        winner,
        'milestone',
        `${winner.name} triunfou em duelo de vingança contra ${loser.name}.`
      );
    }
  }
}

/**
 * Verifica se uma estátua pode ser profanada por `attackerVillageId`:
 * - não pode estar já profanada;
 * - não pode ser venerada pelo atacante;
 * - não pode abrigar o Profeta vivo do atacante;
 * - deve ser venerada por uma vila inimiga em `war`.
 */
export function isStatueEligibleForDesecration(
  world: WorldState,
  statue: LostGodStatue,
  attackerVillageId: string,
  defenderVillageId?: string
): boolean {
  if (
    statue.desecratedByVillageId &&
    (statue.desecratedUntilDay ?? 0) > world.time.totalDays
  ) {
    return false;
  }
  const hasAttackerProphet = world.agents.some(
    (a) =>
      a.alive &&
      isSacredProphet(a) &&
      a.villageId === attackerVillageId &&
      a.prophet?.statueId === statue.id
  );
  if (hasAttackerProphet) return false;

  const attackerV = world.villages.find((v) => v.id === attackerVillageId);
  const attackerDiscovered = statue.discoveredByVillageIds.includes(attackerVillageId);

  const isDefenderFaithTarget = (vid: string): boolean => {
    if (!statue.discoveredByVillageIds.includes(vid)) return false;
    if (!areVillagesAtWar(world, attackerVillageId, vid)) return false;
    const defV = world.villages.find((v) => v.id === vid);
    if (attackerDiscovered) {
      // Estátua compartilhada: só libera se AMBAS tiverem primaryFaith e a do atacante divergir da estátua
      return Boolean(
        attackerV?.primaryFaith &&
          defV?.primaryFaith &&
          attackerV.primaryFaith !== statue.aspect &&
          defV.primaryFaith === statue.aspect
      );
    }
    // Bloqueio/elegibilidade legada (v0.37.0): se a vila defensora já ancorou outra fé, não é alvo válido
    if (defV?.primaryFaith && defV.primaryFaith !== statue.aspect) {
      return false;
    }
    return true;
  };

  if (attackerDiscovered && !attackerV?.primaryFaith) {
    return false;
  }
  if (attackerV?.primaryFaith === statue.aspect) {
    return false;
  }

  if (defenderVillageId) {
    return isDefenderFaithTarget(defenderVillageId);
  }
  return statue.discoveredByVillageIds.some((vid) => vid !== attackerVillageId && isDefenderFaithTarget(vid));
}

/**
 * Escolhe uma estátua rival elegível para uma incursão `war_raid`, respeitando
 * travessia do rio e chance ponderada pela fé (flame/shadow mais propensos).
 */
export function pickRivalStatueForRaid(
  world: WorldState,
  attackerVillageId: string,
  defenderVillageId: string,
  subRng?: () => number
): LostGodStatue | null {
  const statues = world.lostGodStatues ?? [];
  if (statues.length === 0) return null;
  const attackerV = world.villages.find((v) => v.id === attackerVillageId);
  if (!attackerV) return null;

  const aspect = getVillageFaithAspect(world, attackerVillageId);
  const chance = aspect === 'flame' || aspect === 'shadow' ? 0.3 : 0.25;
  const rng = subRng ?? makeSubRng(world, `raid_statue:${attackerVillageId}:${defenderVillageId}`);
  if (rng() > chance) return null;

  const bridgeActive = isBridgeActive(world.map.bridge);
  for (let i = 0; i < statues.length; i++) {
    const s = statues[i];
    if (!isStatueEligibleForDesecration(world, s, attackerVillageId, defenderVillageId)) continue;
    if (
      !bridgeActive &&
      !arePointsSameSideOfRiver(attackerV.centerX, attackerV.centerY, s.x, s.y, world.map)
    ) {
      continue;
    }
    return s;
  }
  return null;
}

/**
 * Executa a profanação de uma estátua rival em guerra (+8 dias de duração reversível).
 */
export function tryDesecrateStatue(
  world: WorldState,
  statue: LostGodStatue,
  attackerVillageId: string,
  actor?: Agent | null,
  emitEvent?: WarfareEventEmitter
): boolean {
  if (!isStatueEligibleForDesecration(world, statue, attackerVillageId)) return false;

  const attackerV = world.villages.find((v) => v.id === attackerVillageId);
  if (!attackerV) return false;

  statue.desecratedByVillageId = attackerVillageId;
  statue.desecratedDay = world.time.totalDays;
  statue.desecratedUntilDay = world.time.totalDays + STATUE_DESECRATION_DURATION_DAYS;

  const victimNames: string[] = [];
  const affectedRelKeys = new Set<string>();
  const attackerDiscovered = statue.discoveredByVillageIds.includes(attackerVillageId);
  for (const vid of statue.discoveredByVillageIds) {
    if (vid === attackerVillageId) continue;
    if (!areVillagesAtWar(world, attackerVillageId, vid)) continue;
    const victimV = world.villages.find((v) => v.id === vid);
    if (!victimV) continue;
    // Consciência de fé na execução: não penaliza vila ancorada em outro aspecto
    if (attackerDiscovered) {
      if (!attackerV.primaryFaith || !victimV.primaryFaith || victimV.primaryFaith !== statue.aspect) {
        continue;
      }
    } else if (victimV.primaryFaith && victimV.primaryFaith !== statue.aspect) {
      continue;
    }
    const relKey = getDiplomaticKey(attackerVillageId, vid);
    if (affectedRelKeys.has(relKey)) continue;
    affectedRelKeys.add(relKey);
    victimNames.push(victimV.name);

    const rel = getOrCreateDiplomaticRelation(world, attackerVillageId, vid);
    rel.warExhaustion = Math.min(100, rel.warExhaustion + 6);
    // v0.39.0: grava agravante estruturado sem duplicar humor/exaustão/evento
    recordSacredGrievanceOnRelation(rel, vid, 'desecration', world.time.totalDays);

    pushVillageHistory(
      victimV,
      `Ano ${world.time.year}: A estátua ${statue.name} foi profanada por ${attackerV.name}!`
    );
    for (let i = 0; i < world.agents.length; i++) {
      const believer = world.agents[i];
      if (believer.alive && believer.species === 'human' && believer.villageId === vid) {
        addMoodMemory(believer, 'statue_desecrated', world.time.totalDays);
      }
    }

    if (actor?.clanId) {
      const victimLeader = world.agents.find(
        (a) => a.alive && a.villageId === vid && a.clanId && a.clanId !== actor.clanId
      );
      if (victimLeader?.clanId) {
        adjustClanRelation(world, actor.clanId, victimLeader.clanId, -8, 'rivalry');
      }
    }
  }

  withBackstageCause(
    'diplomacy',
    'statue_desecrated',
    {
      actorId: actor?.id,
      villageId: attackerV.id,
      summary: `${statue.name} profanada por ${attackerV.name}`,
      data: { statueId: statue.id, victims: victimNames },
      time: world.time,
    },
    () => {
      pushVillageHistory(
        attackerV,
        `Ano ${world.time.year}: ${actor ? actor.name : 'Incursores'} profanaram ${statue.name}.`
      );
      emitEvent?.(
        'settlement',
        `${statue.name} (${LOST_GOD_STATUE_CATALOG[statue.aspect].aspectLabel}) foi profanada por ${attackerV.name}${victimNames.length > 0 ? ` — luto em ${victimNames.join(', ')}` : ''}!`,
        { x: statue.x, y: statue.y, agentId: actor?.id }
      );
    }
  );
  return true;
}

/**
 * Tenta profanar oportunisticamente qualquer estátua rival elegível a <= 140px.
 * Decisão de design (v0.39.1): se uma tropa em marcha contra uma Vila A passar perto
 * de uma estátua de outra Vila B com quem o atacante também está em guerra, a profanação
 * no caminho é comportamento desejado (mundo duro e emergente), respeitando as regras de
 * `primaryFaith` e sem duplicar humor, exaustão ou evento.
 */
export function tryDesecrateNearbyRivalStatue(
  world: WorldState,
  agent: Agent,
  emitEvent?: WarfareEventEmitter
): boolean {
  if (!agent.alive || !agent.villageId || !world.lostGodStatues?.length) return false;
  for (let i = 0; i < world.lostGodStatues.length; i++) {
    const s = world.lostGodStatues[i];
    if (Math.hypot(s.x - agent.x, s.y - agent.y) > STATUE_DESECRATION_PROXIMITY) continue;
    if (tryDesecrateStatue(world, s, agent.villageId, agent, emitEvent)) {
      return true;
    }
  }
  return false;
}

function clearPendingDesecrationIfNoActiveForPair(
  world: WorldState,
  desecratorVillageId: string
): void {
  if (!world.diplomacy) return;
  const statues = world.lostGodStatues ?? [];
  const today = world.time.totalDays;
  for (const rel of Object.values(world.diplomacy)) {
    if (rel.pendingSacredReason !== 'desecration') continue;
    if (rel.villageAId !== desecratorVillageId && rel.villageBId !== desecratorVillageId) continue;
    const victimVillageId =
      rel.villageAId === desecratorVillageId ? rel.villageBId : rel.villageAId;
    const victimV = world.villages.find((v) => v.id === victimVillageId);
    const hasAnotherActiveDesecration = statues.some(
      (st) =>
        st.desecratedByVillageId === desecratorVillageId &&
        (st.desecratedUntilDay ?? 0) > today &&
        (st.discoveredByVillageIds.includes(victimVillageId) ||
          (victimV?.primaryFaith && st.aspect === victimV.primaryFaith))
    );
    if (!hasAnotherActiveDesecration) {
      delete rel.pendingSacredCouncilReview;
      delete rel.pendingSacredVillageId;
      delete rel.pendingSacredReason;
    }
  }
}

/**
 * Purifica uma estátua profanada por ação do Profeta sagrado de uma vila veneradora.
 */
export function tryPurifyStatueByProphet(
  world: WorldState,
  statue: LostGodStatue,
  prophet: Agent,
  emitEvent?: WarfareEventEmitter
): boolean {
  if (!statue.desecratedByVillageId) return false;
  if (
    !prophet.alive ||
    prophet.unconscious ||
    prophet.inDungeonId ||
    prophet.captiveInStructureId ||
    !isSacredProphet(prophet) ||
    !prophet.villageId
  ) {
    return false;
  }
  if (prophet.prophet?.aspect !== statue.aspect) return false;
  if (!statue.discoveredByVillageIds.includes(prophet.villageId)) return false;
  if (statue.desecratedByVillageId === prophet.villageId) return false;

  const prevDesecratorId = statue.desecratedByVillageId;
  delete statue.desecratedByVillageId;
  delete statue.desecratedDay;
  delete statue.desecratedUntilDay;
  clearPendingDesecrationIfNoActiveForPair(world, prevDesecratorId);

  const village = world.villages.find((v) => v.id === prophet.villageId);
  if (village) {
    pushVillageHistory(
      village,
      `Ano ${world.time.year}: O Profeta ${prophet.name} purificou ${statue.name}!`
    );
  }
  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (a.alive && a.species === 'human' && a.villageId === prophet.villageId) {
      addMoodMemory(a, 'miracle_awe', world.time.totalDays);
    }
  }
  addDiaryEntry(
    prophet,
    world.time,
    `Purificou ${statue.name} e restaurou a honra do santuário.`,
    'milestone'
  );
  emitEvent?.(
    'discovery',
    `O Profeta ${prophet.name} purificou ${statue.name}, restaurando a fé de ${village?.name ?? 'sua vila'}!`,
    { agentId: prophet.id, x: statue.x, y: statue.y }
  );
  return true;
}

/**
 * Tick leve (0.5s): verifica se algum Profeta vivo alcançou uma estátua profanada para purificá-la.
 */
export function stepStatuePurificationByProphets(
  world: WorldState,
  emitEvent?: WarfareEventEmitter
): void {
  const statues = world.lostGodStatues ?? [];
  if (statues.length === 0) return;

  for (let i = 0; i < statues.length; i++) {
    const s = statues[i];
    if (!s.desecratedByVillageId) continue;
    for (let j = 0; j < world.agents.length; j++) {
      const a = world.agents[j];
      if (
        !a.alive ||
        a.unconscious ||
        a.inDungeonId ||
        a.captiveInStructureId ||
        !isSacredProphet(a) ||
        a.prophet?.aspect !== s.aspect
      ) {
        continue;
      }
      if (Math.hypot(a.x - s.x, a.y - s.y) <= STATUE_PURIFICATION_RADIUS) {
        if (tryPurifyStatueByProphet(world, s, a, emitEvent)) {
          break;
        }
      }
    }
  }
}

/**
 * Expira automaticamente profanações após `desecratedUntilDay` (+8 dias).
 */
export function expireDesecratedStatuesDaily(
  world: WorldState,
  emitEvent?: WarfareEventEmitter
): number {
  const statues = world.lostGodStatues ?? [];
  let expired = 0;
  for (let i = 0; i < statues.length; i++) {
    const s = statues[i];
    if (!s.desecratedByVillageId) continue;
    if (world.time.totalDays >= (s.desecratedUntilDay ?? 0)) {
      const prevDesecratorId = s.desecratedByVillageId;
      delete s.desecratedByVillageId;
      delete s.desecratedDay;
      delete s.desecratedUntilDay;
      clearPendingDesecrationIfNoActiveForPair(world, prevDesecratorId);
      expired++;
      emitEvent?.(
        'discovery',
        `O tempo apagou as marcas profanas de ${s.name}.`,
        { x: s.x, y: s.y }
      );
    }
  }
  return expired;
}

/**
 * v0.40.0: Acende uma Rixa de Sangue entre dois clãs ativos (exige >= 2 clãs não-extintos),
 * respeitando `!isSacredProphet` e `isAgentBusyInExclusiveMission` no despacho imediato.
 */
export function igniteClanBloodFeud(
  world: WorldState,
  opts?: { villageId?: string; clanAId?: string; clanBId?: string }
): { ok: boolean; duelDispatched: number; message: string } {
  const activeClans = (world.clans ?? []).filter((c) => {
    if (c.extinct) return false;
    if (opts?.villageId && c.villageId !== opts.villageId) return false;
    return world.agents.some((a) => a.alive && a.species === 'human' && a.clanId === c.id);
  });

  const clanA = opts?.clanAId
    ? activeClans.find((c) => c.id === opts.clanAId) ?? null
    : activeClans[0] ?? null;
  const clanB = opts?.clanBId
    ? activeClans.find((c) => c.id === opts.clanBId) ?? null
    : activeClans.find((c) => c.id !== clanA?.id) ?? null;

  if (!clanA || !clanB || clanA.id === clanB.id || clanA.extinct || clanB.extinct) {
    return {
      ok: false,
      duelDispatched: 0,
      message: 'São necessários dois clãs ativos distintos para acender uma Rixa de Sangue.',
    };
  }

  if (!world.clanRelations) {
    world.clanRelations = {};
  }
  const key = clanA.id < clanB.id ? `${clanA.id}::${clanB.id}` : `${clanB.id}::${clanA.id}`;
  const prev = world.clanRelations[key];
  world.clanRelations[key] = {
    score: Math.min(prev?.score ?? 0, -80),
    lastReason: 'blood_feud',
    lastDay: world.time.totalDays,
    lastFeudDuelDay: -999,
  };
  const duelDispatched = evaluateBloodFeudDuelsDaily(world);
  return {
    ok: true,
    duelDispatched,
    message: `Rixa de Sangue acesa entre ${clanA.name} e ${clanB.name}${duelDispatched > 0 ? ' (duelo iniciado)' : ''}.`,
  };
}
