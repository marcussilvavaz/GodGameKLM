import type { Agent, Structure, Village, WorldState } from '../types/world';
import { isPointInWater } from './mapGenerator';
import { getAgentVillage } from './villages';
import { addMoodMemory } from './mood';
import { grantCharacterXp, pushVisualEffectCue, syncAgentHpFromHealthPct } from './combat';
import { grantMasteryXp } from './professions';
import { findMemorialToVisit } from './settlement6A';
import { schedulePendingReply, triggerContextualSpeech } from './dialogue';
import {
  createDailyLifeRng,
  leaveFlowerAtMemorial,
  tryRunElderMentoring,
} from './lifeMilestones';

export { createDailyLifeRng };

export type TimeOfDayPeriod = 'morning' | 'afternoon' | 'evening' | 'night';

export type DailyHobbyKind =
  | 'children_play'
  | 'stance_training'
  | 'stargazing'
  | 'memorial_visit'
  | 'miracle_prayer';

export interface ActiveHobbyState {
  kind: DailyHobbyKind;
  label: string;
  remainingSec: number;
  targetX: number;
  targetY: number;
  appliedMood?: boolean;
}

export interface ActiveFarewellState {
  kind: 'departure' | 'reunion_joy' | 'reunion_worry';
  partyId: string;
  targetX: number;
  targetY: number;
  remainingSec: number;
}

export interface CareGestureResult {
  caregiverId: string;
  recipientId: string;
  deliveredAtSec: number;
}

export type SocialDramaKind = 'courtship_rejection' | 'campfire_quarrel';

export interface SocialDramaResult {
  kind: SocialDramaKind;
  initiatorId: string;
  targetId: string;
  peacemakerId?: string;
}

export interface ActiveQuarrelState {
  partnerId: string;
  remainingSec: number;
}

/**
 * Todo estado transitório da v0.29.1 / v0.29.3 fica em WeakMaps (zero bytes no localStorage).
 */
const activeHobbyByAgent = new WeakMap<Agent, ActiveHobbyState>();
const hobbyCooldownUntilSec = new WeakMap<Agent, number>();
const careCooldownUntilSec = new WeakMap<Agent, number>();
const activeFarewellByAgent = new WeakMap<Agent, ActiveFarewellState>();
const dramaCooldownUntilSec = new WeakMap<Agent, number>();
const activeQuarrelByAgent = new WeakMap<Agent, ActiveQuarrelState>();

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * Classifica o ritmo do dia em 4 faixas suaves (Manhã / Tarde / Fim de Tarde / Noite).
 */
export function getTimeOfDayPeriod(dayProgress: number): TimeOfDayPeriod {
  const p = ((dayProgress % 1) + 1) % 1;
  if (p >= 0.22 && p < 0.46) return 'morning';
  if (p >= 0.46 && p < 0.65) return 'afternoon';
  if (p >= 0.65 && p < 0.80) return 'evening';
  return 'night';
}

/**
 * Modificadores leves de Utility AI por período do dia (±3 a ±6) para manter ritmo orgânico
 * sem deslocar decisões de sobrevivência ou quebrar equilíbrio econômico.
 */
export function getDailyRhythmBonus(
  period: TimeOfDayPeriod,
  intent:
    | 'building'
    | 'hunting'
    | 'exploring'
    | 'fishing'
    | 'farming'
    | 'forging'
    | 'mining'
    | 'chopping'
    | 'trading'
    | 'herbalism'
    | 'visiting_memorial'
    | 'socializing'
    | 'wandering'
): number {
  if (period === 'morning') {
    if (
      intent === 'building' ||
      intent === 'farming' ||
      intent === 'forging' ||
      intent === 'chopping' ||
      intent === 'mining' ||
      intent === 'trading' ||
      intent === 'herbalism'
    ) {
      return 3;
    }
    if (intent === 'socializing') return -2;
    return 0;
  }
  if (period === 'afternoon') {
    if (intent === 'hunting' || intent === 'fishing' || intent === 'exploring') {
      return 3;
    }
    return 0;
  }
  if (period === 'evening') {
    if (intent === 'socializing') return 5;
    if (intent === 'visiting_memorial') return 4;
    if (intent === 'chopping' || intent === 'mining') return -3;
    return 0;
  }
  // night
  if (intent === 'socializing') return 4;
  if (intent === 'visiting_memorial') return 2;
  if (intent === 'chopping' || intent === 'mining' || intent === 'farming') return -4;
  return 0;
}

export function getAgentActiveHobby(agent: Agent): ActiveHobbyState | null {
  return activeHobbyByAgent.get(agent) ?? null;
}

export function clearAgentHobby(agent: Agent): void {
  activeHobbyByAgent.delete(agent);
}

export function getAgentActiveFarewell(agent: Agent): ActiveFarewellState | null {
  return activeFarewellByAgent.get(agent) ?? null;
}

export function clearAgentFarewell(agent: Agent): void {
  activeFarewellByAgent.delete(agent);
}

export function getAgentActiveQuarrel(agent: Agent): ActiveQuarrelState | null {
  return activeQuarrelByAgent.get(agent) ?? null;
}

/**
 * Reseta estado transitório da v0.29.1 / v0.29.3 para um agente (usado em testes e transições).
 */
export function resetAgentDailyLifeState(agent: Agent): void {
  activeHobbyByAgent.delete(agent);
  hobbyCooldownUntilSec.delete(agent);
  careCooldownUntilSec.delete(agent);
  activeFarewellByAgent.delete(agent);
  dramaCooldownUntilSec.delete(agent);
  activeQuarrelByAgent.delete(agent);
}

function isVillageUnderThreat(world: WorldState, village: Village | undefined): boolean {
  if (!village) return false;
  if (
    world.activeGoblinRaid &&
    world.agents.some(
      (g) =>
        g.alive &&
        g.species === 'goblin' &&
        g.goblinRaidState === 'raiding' &&
        Math.hypot(g.x - village.centerX, g.y - village.centerY) <= 600
    )
  ) {
    return true;
  }
  if (
    (world.monsters ?? []).some(
      (m) =>
        m.state !== 'dead' &&
        m.hp > 0 &&
        Math.hypot(m.x - village.centerX, m.y - village.centerY) <= 520
    )
  ) {
    return true;
  }
  if (
    world.agents.some(
      (b) =>
        b.alive &&
        b.species === 'bandit' &&
        !b.unconscious &&
        (b.banditState === 'fighting' || b.banditState === 'extorting') &&
        Math.hypot(b.x - village.centerX, b.y - village.centerY) <= 600
    )
  ) {
    return true;
  }
  return false;
}

export function isAgentInDailyLifeCrisis(agent: Agent, world: WorldState): boolean {
  if (!agent.alive || agent.species !== 'human') return true;
  if (
    agent.unconscious ||
    agent.isInsideHouse ||
    Boolean(agent.inDungeonId) ||
    Boolean(agent.captiveInStructureId) ||
    Boolean(agent.partyId) ||
    Boolean(agent.diplomaticMission) ||
    Boolean(agent.mentalBreak)
  ) {
    return true;
  }
  if (agent.needs.hunger >= 60 || agent.needs.health <= 55) return true;
  if (
    agent.action === 'defending' ||
    agent.action === 'fleeing' ||
    agent.action === 'rescuing' ||
    agent.action === 'captive' ||
    agent.action === 'raiding' ||
    agent.action === 'unconscious' ||
    agent.action === 'mental_break'
  ) {
    return true;
  }
  const village = getAgentVillage(world, agent);
  return isVillageUnderThreat(world, village);
}

/**
 * Proteção dos Dias 1–7 para não atrasar fundadores na primeira semana.
 */
export function canStartDailyLifeActivity(agent: Agent, world: WorldState): boolean {
  if (world.time.totalDays <= 7) return false;
  return !isAgentInDailyLifeCrisis(agent, world);
}

function setGentleSpeech(
  agent: Agent,
  world: WorldState,
  text: string,
  priority = 2.5,
  duration = 3.8
): void {
  if (!agent.alive || world.showActionBubbles === false) return;
  if (agent.speech && agent.speech.priority >= 7 && agent.speech.timer > 0) return;
  if (agent.speech && agent.speech.priority > priority && agent.speech.timer > 0) return;
  agent.speech = {
    text,
    timer: duration,
    priority,
  };
}

function isClearNight(world: WorldState): boolean {
  const period = getTimeOfDayPeriod(world.time.dayProgress);
  if (period !== 'night') return false;
  return !world.naturalWeather && !world.divineWeather;
}

function findSafeVillagePoint(
  world: WorldState,
  originX: number,
  originY: number,
  minR: number,
  maxR: number,
  rng: () => number
): { x: number; y: number } {
  for (let i = 0; i < 6; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = minR + rng() * (maxR - minR);
    const tx = Math.max(80, Math.min(world.map.width - 80, originX + Math.cos(angle) * dist));
    const ty = Math.max(80, Math.min(world.map.height - 80, originY + Math.sin(angle) * dist));
    if (!isPointInWater(tx, ty, world.map, 28)) {
      return { x: tx, y: ty };
    }
  }
  return { x: originX, y: originY };
}

function findVillageStructure(
  world: WorldState,
  villageId: string,
  kind: Structure['kind']
): Structure | undefined {
  return world.structures.find(
    (s) => s.villageId === villageId && s.kind === kind && s.complete
  );
}

/**
 * Tenta iniciar um hobby interrompível quando o agente está em calma/tempo livre.
 */
export function tryAssignDailyHobby(
  agent: Agent,
  world: WorldState,
  options?: { bypassDayGuard?: boolean; bypassCooldown?: boolean }
): ActiveHobbyState | null {
  if (options?.bypassDayGuard) {
    if (isAgentInDailyLifeCrisis(agent, world)) return null;
  } else if (!canStartDailyLifeActivity(agent, world)) {
    return null;
  }

  const nowSec = world.elapsedRealSeconds ?? 0;
  if (!options?.bypassCooldown && nowSec < (hobbyCooldownUntilSec.get(agent) ?? 0)) {
    return null;
  }

  const village = getAgentVillage(world, agent);
  if (!village) return null;

  const isFreeAction =
    agent.action === 'wandering' || agent.action === 'socializing';
  if (!isFreeAction) return null;

  const rng = createDailyLifeRng(world, agent.id, Math.floor(nowSec * 0.25) + 17);

  // 1. Crianças brincam de pega-pega com segurança perto das casas/fogueira (longe da água)
  if (agent.lifeStage === 'child') {
    const anchor =
      findVillageStructure(world, village.id, 'campfire') ??
      findVillageStructure(world, village.id, 'house');
    const ax = anchor?.x ?? village.centerX;
    const ay = anchor?.y ?? village.centerY;
    const target = findSafeVillagePoint(world, ax, ay, 38, 118, rng);
    const hobby: ActiveHobbyState = {
      kind: 'children_play',
      label: 'Brincando de pega-pega',
      remainingSec: 6.5 + rng() * 3.5,
      targetX: target.x,
      targetY: target.y,
    };
    activeHobbyByAgent.set(agent, hobby);
    hobbyCooldownUntilSec.set(agent, nowSec + 28 + rng() * 14);
    agent.actionLabel = hobby.label;
    agent.targetPos = { x: target.x, y: target.y };
    if (rng() < 0.45) {
      setGentleSpeech(agent, world, 'Me pega se conseguir!', 2.4, 3.2);
    }
    return hobby;
  }

  // 2. Luto: visita silenciosa ao memorial/cemitério da vila
  const hasGrief =
    agent.acquiredTraits.includes('Luto') ||
    (agent.moodMemories ?? []).some(
      (m) => m.kind === 'lost_loved_one' && m.expiresDay >= world.time.totalDays
    );
  if (hasGrief) {
    const memorial = findMemorialToVisit(world, village.id, agent);
    if (memorial) {
      const hobby: ActiveHobbyState = {
        kind: 'memorial_visit',
        label: 'Visitando o memorial em silêncio',
        remainingSec: 5.0 + rng() * 2.5,
        targetX: memorial.x + (agent.x < memorial.x ? -20 : 20),
        targetY: memorial.y + 12,
      };
      activeHobbyByAgent.set(agent, hobby);
      hobbyCooldownUntilSec.set(agent, nowSec + 42 + rng() * 20);
      agent.actionLabel = hobby.label;
      agent.targetPos = { x: hobby.targetX, y: hobby.targetY };
      leaveFlowerAtMemorial(memorial);
      setGentleSpeech(agent, world, 'Nunca esquecerei você...', 2.8, 3.6);
      return hobby;
    }
  }

  // 2b. v0.29.3: Devotos rezam próximos ao local de um milagre recente (<= 12 dias, <= 420px da vila)
  if (agent.acquiredTraits.includes('Devoto') && (world.miracleMemories?.length ?? 0) > 0) {
    const recentMiracle = world.miracleMemories!.find(
      (m) =>
        world.time.totalDays - m.day <= 12 &&
        Math.hypot(m.x - village.centerX, m.y - village.centerY) <= 420
    );
    if (recentMiracle) {
      const campfire = findVillageStructure(world, village.id, 'campfire');
      const useSpot = !isPointInWater(recentMiracle.x, recentMiracle.y, world.map, 22);
      const baseX = useSpot ? recentMiracle.x : campfire?.x ?? village.centerX;
      const baseY = useSpot ? recentMiracle.y : campfire?.y ?? village.centerY;
      const target = findSafeVillagePoint(world, baseX, baseY, 16, 44, rng);
      const hobby: ActiveHobbyState = {
        kind: 'miracle_prayer',
        label: 'Rezando no local do sinal',
        remainingSec: 5.5 + rng() * 2.5,
        targetX: target.x,
        targetY: target.y,
        appliedMood: true,
      };
      activeHobbyByAgent.set(agent, hobby);
      hobbyCooldownUntilSec.set(agent, nowSec + 46 + rng() * 18);
      agent.actionLabel = hobby.label;
      agent.targetPos = { x: target.x, y: target.y };
      addMoodMemory(agent, 'miracle_awe', world.time.totalDays);
      pushVisualEffectCue(world, {
        kind: 'divine_blessing',
        x: recentMiracle.x,
        y: recentMiracle.y - 10,
      });
      setGentleSpeech(
        agent,
        world,
        recentMiracle.positive
          ? 'Gratidão pelos céus que abençoaram este chão...'
          : 'Guardai nosso vale de novas provações...',
        3.1,
        4.0
      );
      return hobby;
    }
  }

  // 3. Devotos ou Curiosos observam estrelas à noite com céu limpo (+humor)
  if (
    isClearNight(world) &&
    (agent.acquiredTraits.includes('Devoto') || agent.personality === 'Curioso')
  ) {
    const anchor =
      findVillageStructure(world, village.id, 'campfire') ??
      findVillageStructure(world, village.id, 'house');
    const target = findSafeVillagePoint(
      world,
      anchor?.x ?? village.centerX,
      anchor?.y ?? village.centerY,
      24,
      90,
      rng
    );
    const hobby: ActiveHobbyState = {
      kind: 'stargazing',
      label: 'Observando as estrelas',
      remainingSec: 5.5 + rng() * 3.0,
      targetX: target.x,
      targetY: target.y,
      appliedMood: false,
    };
    activeHobbyByAgent.set(agent, hobby);
    hobbyCooldownUntilSec.set(agent, nowSec + 36 + rng() * 18);
    agent.actionLabel = hobby.label;
    agent.targetPos = { x: target.x, y: target.y };
    if (!hobby.appliedMood) {
      addMoodMemory(agent, 'stargazing', world.time.totalDays);
      hobby.appliedMood = true;
    }
    setGentleSpeech(
      agent,
      world,
      agent.acquiredTraits.includes('Devoto')
        ? 'O céu está tão sereno hoje...'
        : 'Quantas constelações novas!',
      2.6,
      3.8
    );
    return hobby;
  }

  // 4. Aventureiros/veteranos treinam postura/golpes perto da Guilda ou estandarte de clã
  const isMartial =
    Boolean(agent.guildMember) ||
    agent.acquiredTraits.includes('Veterano') ||
    agent.profession === 'Caçador';
  if (isMartial && (agent.lifeStage === 'adult' || agent.lifeStage === 'youth')) {
    const ground =
      findVillageStructure(world, village.id, 'adventurer_guild') ??
      world.structures.find(
        (s) =>
          s.villageId === village.id &&
          s.kind === 'clan_banner' &&
          s.complete &&
          (!agent.clanId || !s.clanId || s.clanId === agent.clanId)
      );
    if (ground) {
      const target = findSafeVillagePoint(world, ground.x, ground.y + 18, 28, 72, rng);
      const hobby: ActiveHobbyState = {
        kind: 'stance_training',
        label: 'Treinando postura e guarda',
        remainingSec: 5.0 + rng() * 2.5,
        targetX: target.x,
        targetY: target.y,
      };
      activeHobbyByAgent.set(agent, hobby);
      hobbyCooldownUntilSec.set(agent, nowSec + 34 + rng() * 16);
      agent.actionLabel = hobby.label;
      agent.targetPos = { x: target.x, y: target.y };
      if (rng() < 0.4) {
        setGentleSpeech(agent, world, 'Um, dois... base firme!', 2.4, 3.2);
      }
      return hobby;
    }
  }

  return null;
}

/**
 * Gesto de cuidado: cônjuge ou melhor amigo livre leva conforto/ração leve para
 * parceiro ferido ou exausto em casa, na Botica ou na própria vila.
 */
export function tryTriggerCareGesture(
  agent: Agent,
  world: WorldState,
  options?: { bypassDayGuard?: boolean; bypassCooldown?: boolean }
): CareGestureResult | null {
  if (options?.bypassDayGuard) {
    if (isAgentInDailyLifeCrisis(agent, world)) return null;
  } else if (!canStartDailyLifeActivity(agent, world)) {
    return null;
  }

  if (agent.lifeStage === 'child') return null;

  const nowSec = world.elapsedRealSeconds ?? 0;
  if (!options?.bypassCooldown && nowSec < (careCooldownUntilSec.get(agent) ?? 0)) {
    return null;
  }

  const village = getAgentVillage(world, agent);
  if (!village) return null;

  const botica = findVillageStructure(world, village.id, 'herbalist_hut');

  // Prioriza cônjuge vivo na mesma vila; senão melhor amigo próximo
  let recipient: Agent | undefined;
  const isNeedy = (other: Agent) =>
    other.alive &&
    !other.unconscious &&
    other.id !== agent.id &&
    other.species === 'human' &&
    !other.inDungeonId &&
    !other.captiveInStructureId &&
    getAgentVillage(world, other)?.id === village.id &&
    (other.needs.health < 72 || other.needs.energy < 35 || Boolean(other.condition)) &&
    (other.isInsideHouse ||
      Math.hypot(other.x - village.centerX, other.y - village.centerY) <= 340 ||
      Boolean(botica && Math.hypot(other.x - botica.x, other.y - botica.y) <= 150));

  if (agent.partnerId) {
    const partner = world.agents.find((a) => a.id === agent.partnerId);
    if (partner && isNeedy(partner)) {
      recipient = partner;
    }
  }

  if (!recipient) {
    let bestAff = 44;
    for (let i = 0; i < world.agents.length; i++) {
      const other = world.agents[i];
      if (!isNeedy(other)) continue;
      const rel = agent.relationships[other.id];
      if (rel && (rel.relation === 'friend' || rel.relation === 'partner') && rel.affinity > bestAff) {
        bestAff = rel.affinity;
        recipient = other;
      }
    }
  }

  if (!recipient) return null;

  const rng = createDailyLifeRng(world, agent.id, Math.floor(nowSec * 0.2) + 91);
  // Alívio leve de fome/energia/saúde + memória positiva + coração visual
  recipient.needs.hunger = Math.max(0, recipient.needs.hunger - 12);
  recipient.needs.energy = Math.min(100, recipient.needs.energy + 8);
  recipient.needs.health = Math.min(100, recipient.needs.health + 4);
  syncAgentHpFromHealthPct(recipient);
  addMoodMemory(recipient, 'care_comfort', world.time.totalDays);

  agent.actionLabel = `Cuidando de ${recipient.name}`;
  agent.facing = recipient.x >= agent.x ? 1 : -1;
  careCooldownUntilSec.set(agent, nowSec + 55 + rng() * 20);

  pushVisualEffectCue(world, {
    kind: 'love_heart',
    x: recipient.x,
    y: recipient.y - 34,
  });

  if (recipient.needs.health < 55) {
    triggerContextualSpeech(recipient, { kind: 'critical_health' }, world, rng);
  }
  const careLine =
    agent.partnerId === recipient.id
      ? `Trouxe um caldo quente, ${recipient.name}.`
      : `Descanse um pouco, ${recipient.name}. Estou aqui.`;
  setGentleSpeech(agent, world, careLine, 3.2, 4.0);

  return {
    caregiverId: agent.id,
    recipientId: recipient.id,
    deliveredAtSec: nowSec,
  };
}

/**
 * Despedida rápida na partida de uma expedição da Guilda (~220px, 2–3s).
 * NUNCA bloqueia a partida do grupo.
 */
export function notifyGuildPartyDeparture(
  world: WorldState,
  memberIds: string[],
  anchorX: number,
  anchorY: number,
  partyId: string
): number {
  const memberSet = new Set(memberIds);
  const nowSec = world.elapsedRealSeconds ?? 0;
  let count = 0;

  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    if (memberSet.has(ag.id) || isAgentInDailyLifeCrisis(ag, world)) continue;
    if (Math.hypot(ag.x - anchorX, ag.y - anchorY) > 220) continue;

    const isCloseBond =
      (ag.partnerId && memberSet.has(ag.partnerId)) ||
      memberIds.some((mid) => {
        const rel = ag.relationships[mid];
        return rel && (rel.relation === 'partner' || (rel.relation === 'friend' && rel.affinity >= 30));
      });
    if (!isCloseBond) continue;

    const rng = createDailyLifeRng(world, ag.id, hashString(partyId) % 997);
    activeFarewellByAgent.set(ag, {
      kind: 'departure',
      partyId,
      targetX: anchorX,
      targetY: anchorY,
      remainingSec: 2.2 + rng() * 0.8,
    });
    ag.facing = anchorX >= ag.x ? 1 : -1;
    ag.actionLabel = 'Despedindo-se do grupo';
    setGentleSpeech(
      ag,
      world,
      ag.partnerId && memberSet.has(ag.partnerId)
        ? 'Volte inteiro para casa!'
        : 'Boa sorte na expedição!',
      3.5,
      3.0
    );
    count += 1;
    if (count >= 4) break;
  }

  return count;
}

/**
 * Recepção rápida no retorno de uma expedição da Guilda (alívio/festa ou preocupação em recuo).
 */
export function notifyGuildPartyReturn(
  world: WorldState,
  memberIds: string[],
  anchorX: number,
  anchorY: number,
  partyId: string,
  outcome: 'victory' | 'retreat'
): number {
  const memberSet = new Set(memberIds);
  let count = 0;

  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    if (memberSet.has(ag.id) || isAgentInDailyLifeCrisis(ag, world)) continue;
    if (Math.hypot(ag.x - anchorX, ag.y - anchorY) > 220) continue;

    const isCloseBond =
      (ag.partnerId && memberSet.has(ag.partnerId)) ||
      memberIds.some((mid) => {
        const rel = ag.relationships[mid];
        return rel && (rel.relation === 'partner' || (rel.relation === 'friend' && rel.affinity >= 25));
      });
    if (!isCloseBond) continue;

    const rng = createDailyLifeRng(world, ag.id, (hashString(partyId) + 31) % 997);
    activeFarewellByAgent.set(ag, {
      kind: outcome === 'retreat' ? 'reunion_worry' : 'reunion_joy',
      partyId,
      targetX: anchorX,
      targetY: anchorY,
      remainingSec: 2.2 + rng() * 0.8,
    });
    ag.facing = anchorX >= ag.x ? 1 : -1;
    ag.actionLabel =
      outcome === 'retreat' ? 'Acolhendo os feridos' : 'Celebrando o retorno';
    if (outcome === 'victory') {
      addMoodMemory(ag, 'daily_joy', world.time.totalDays);
    }
    setGentleSpeech(
      ag,
      world,
      outcome === 'retreat'
        ? 'Ainda bem que voltaram vivos!'
        : 'Que alívio! Voltaram sãos e salvos!',
      3.5,
      3.2
    );
    count += 1;
    if (count >= 4) break;
  }

  return count;
}

function isCloseKinPair(a: Agent, b: Agent): boolean {
  if (a.id === b.id) return true;
  if (a.parents?.includes(b.id) || b.parents?.includes(a.id)) return true;
  if (a.childrenIds?.includes(b.id) || b.childrenIds?.includes(a.id)) return true;
  if (a.parents && b.parents && a.parents.some((pid: string) => b.parents?.includes(pid))) {
    return true;
  }
  return false;
}

function hasOpposingTraits(a: Agent, b: Agent): boolean {
  const aTraits = a.innateTraits;
  const bTraits = b.innateTraits;
  const greedyClash =
    (aTraits.includes('Generoso') && bTraits.includes('Ganancioso')) ||
    (aTraits.includes('Ganancioso') && bTraits.includes('Generoso'));
  const workClash =
    (aTraits.includes('Trabalhador') && bTraits.includes('Preguiçoso')) ||
    (aTraits.includes('Preguiçoso') && bTraits.includes('Trabalhador'));
  return greedyClash || workClash;
}

/**
 * v0.29.3: Pequenos dramas sociais cotidianos perto da fogueira (100% transitório + sub-RNG isolado):
 * - Flerte recusado na faixa de afinidade 26..42 (nunca bloqueia formCouple em >= 44).
 * - Discussão breve entre traços opostos ou rivais, com 3º amigo apaziguador opcional (+2 afinidade).
 */
export function tryTriggerCampfireDrama(
  agent: Agent,
  world: WorldState,
  options?: { bypassDayGuard?: boolean; bypassCooldown?: boolean; forceKind?: SocialDramaKind }
): SocialDramaResult | null {
  if (options?.bypassDayGuard) {
    if (isAgentInDailyLifeCrisis(agent, world)) return null;
  } else if (!canStartDailyLifeActivity(agent, world)) {
    return null;
  }

  if (agent.lifeStage === 'child') return null;

  const nowSec = world.elapsedRealSeconds ?? 0;
  if (!options?.bypassCooldown && nowSec < (dramaCooldownUntilSec.get(agent) ?? 0)) {
    return null;
  }

  const village = getAgentVillage(world, agent);
  if (!village) return null;

  const campfire = findVillageStructure(world, village.id, 'campfire');
  const anchorX = campfire?.x ?? village.centerX;
  const anchorY = campfire?.y ?? village.centerY;
  if (Math.hypot(agent.x - anchorX, agent.y - anchorY) > 185) {
    return null;
  }

  const rng = createDailyLifeRng(world, agent.id, Math.floor(nowSec * 0.2) + 313);

  // Coleta vizinhos adultos elegíveis próximos na mesma vila
  const peers: Agent[] = [];
  for (let i = 0; i < world.agents.length; i++) {
    const other = world.agents[i];
    if (
      other.id === agent.id ||
      other.lifeStage === 'child' ||
      isAgentInDailyLifeCrisis(other, world)
    ) {
      continue;
    }
    if (getAgentVillage(world, other)?.id !== village.id) continue;
    if (Math.hypot(other.x - agent.x, other.y - agent.y) <= 145) {
      peers.push(other);
    }
  }
  if (peers.length === 0) return null;

  // 1. Discussão breve na fogueira (traços opostos ou rivalidade) + 3º amigo apaziguador
  if (!options?.forceKind || options.forceKind === 'campfire_quarrel') {
    const opponent = peers.find((other) => {
      const rel = agent.relationships[other.id];
      return hasOpposingTraits(agent, other) || rel?.relation === 'rival';
    });
    if (opponent && (options?.forceKind === 'campfire_quarrel' || rng() < 0.35)) {
      const aGreedy = agent.innateTraits.includes('Ganancioso') || opponent.innateTraits.includes('Ganancioso');
      const lineA = aGreedy
        ? `${opponent.name}, você só pensa em repartir o que mal temos!`
        : `${opponent.name}, já passou da hora de ajudar mais a aldeia!`;
      const lineB = aGreedy
        ? `Melhor dividir do que acumular sozinho, ${agent.name}!`
        : `Cada um tem seu ritmo, ${agent.name}, não me apresse!`;

      setGentleSpeech(agent, world, lineA, 4.5, 3.8);
      schedulePendingReply(opponent, agent.id, lineB, nowSec + 1.8, 4.5);
      agent.facing = opponent.x >= agent.x ? 1 : -1;
      opponent.facing = agent.x >= opponent.x ? 1 : -1;

      activeQuarrelByAgent.set(agent, { partnerId: opponent.id, remainingSec: 4.0 });
      activeQuarrelByAgent.set(opponent, { partnerId: agent.id, remainingSec: 4.0 });
      dramaCooldownUntilSec.set(agent, nowSec + 68 + rng() * 24);
      dramaCooldownUntilSec.set(opponent, nowSec + 68 + rng() * 24);

      addMoodMemory(agent, 'social_friction', world.time.totalDays, {
        label: 'Discussão na fogueira',
        delta: -4,
        durationDays: 1,
      });

      // Procura 3º amigo (Pacífico/Sociável ou amigo próximo) para apaziguar
      const peacemaker = peers.find(
        (cand) =>
          cand.id !== opponent.id &&
          (cand.personality === 'Pacífico' ||
            cand.personality === 'Sociável' ||
            cand.relationships[agent.id]?.relation === 'friend' ||
            cand.relationships[opponent.id]?.relation === 'friend')
      );
      if (peacemaker) {
        schedulePendingReply(
          peacemaker,
          agent.id,
          'Calma, pessoal! Somos do mesmo vale, respirem fundo.',
          nowSec + 3.0,
          4.4
        );
        const relAB = agent.relationships[opponent.id];
        if (relAB) relAB.affinity = Math.min(100, relAB.affinity + 2);
        const relBA = opponent.relationships[agent.id];
        if (relBA) relBA.affinity = Math.min(100, relBA.affinity + 2);
      }

      return {
        kind: 'campfire_quarrel',
        initiatorId: agent.id,
        targetId: opponent.id,
        ...(peacemaker ? { peacemakerId: peacemaker.id } : {}),
      };
    }
  }

  // 2. Flerte recusado leve na faixa 26..42 (NUNCA impede formCouple em >= 44)
  if (!options?.forceKind || options.forceKind === 'courtship_rejection') {
    if (!agent.partnerId) {
      const crush = peers.find((other) => {
        if (other.partnerId || isCloseKinPair(agent, other)) return false;
        const aff = agent.relationships[other.id]?.affinity ?? 0;
        if (aff < 26 || aff > 42) return false;
        return options?.forceKind === 'courtship_rejection' || (other.moodScore ?? 60) < 62 || rng() < 0.25;
      });
      if (crush) {
        setGentleSpeech(
          agent,
          world,
          `${crush.name}, gosto muito da sua companhia junto ao fogo...`,
          4.2,
          3.8
        );
        schedulePendingReply(
          crush,
          agent.id,
          'Gosto de você, mas prefiro seguirmos como amigos por ora.',
          nowSec + 1.8,
          4.2
        );
        agent.facing = crush.x >= agent.x ? 1 : -1;
        crush.facing = agent.x >= crush.x ? 1 : -1;

        addMoodMemory(agent, 'social_friction', world.time.totalDays, {
          label: 'Cortejo recusado',
          delta: -4,
          durationDays: 1,
        });
        dramaCooldownUntilSec.set(agent, nowSec + 75 + rng() * 30);
        dramaCooldownUntilSec.set(crush, nowSec + 55 + rng() * 20);

        return {
          kind: 'courtship_rejection',
          initiatorId: agent.id,
          targetId: crush.id,
        };
      }
    }
  }

  return null;
}

/**
 * Tick síncrono e leve chamado para cada humano vivo ao ar livre (zero RNG global).
 */
export function stepAgentDailyLife(
  agent: Agent,
  world: WorldState,
  simDt: number
): void {
  if (!agent.alive || agent.species !== 'human') return;

  // Emergência ou crise interrompe imediatamente qualquer hobby/despedida/discussão ativa
  if (isAgentInDailyLifeCrisis(agent, world)) {
    if (activeHobbyByAgent.has(agent)) {
      activeHobbyByAgent.delete(agent);
    }
    if (activeFarewellByAgent.has(agent)) {
      activeFarewellByAgent.delete(agent);
    }
    if (activeQuarrelByAgent.has(agent)) {
      activeQuarrelByAgent.delete(agent);
    }
    return;
  }

  // Atualiza temporizador leve de discussão ativa
  const quarrel = activeQuarrelByAgent.get(agent);
  if (quarrel) {
    quarrel.remainingSec -= simDt;
    if (quarrel.remainingSec <= 0) {
      activeQuarrelByAgent.delete(agent);
    }
  }

  // Atualiza despedida/reencontro breve (2–3s)
  const farewell = activeFarewellByAgent.get(agent);
  if (farewell) {
    farewell.remainingSec -= simDt;
    agent.facing = farewell.targetX >= agent.x ? 1 : -1;
    if (farewell.remainingSec <= 0) {
      activeFarewellByAgent.delete(agent);
    }
    return;
  }

  // Atualiza hobby ativo (cancela se o agente assumiu tarefa crítica/produtiva)
  const hobby = activeHobbyByAgent.get(agent);
  if (hobby) {
    if (agent.action !== 'wandering' && agent.action !== 'socializing') {
      activeHobbyByAgent.delete(agent);
      return;
    }
    hobby.remainingSec -= simDt;
    agent.actionLabel = hobby.label;
    if (hobby.kind === 'stance_training') {
      agent.actionProgress += simDt * 3.8;
    }
    if (hobby.remainingSec <= 0) {
      activeHobbyByAgent.delete(agent);
    }
    return;
  }

  // Proteção da primeira semana (Dias 1–7)
  if (world.time.totalDays <= 7) return;

  // Verifica gesto de cuidado primeiro (leve, gated por cooldown + backoff curto em falha)
  if (agent.action === 'wandering' || agent.action === 'socializing') {
    const nowSec = world.elapsedRealSeconds ?? 0;
    const retryAt = failedDailyCheckCooldownSec.get(agent) ?? 0;
    if (nowSec < retryAt) return;

    const care = tryTriggerCareGesture(agent, world);
    if (care) return;
    if (agent.lifeStage === 'elder') {
      const mentored = tryRunElderMentoring(agent, world, { deferXp: true });
      if (mentored) {
        const learner = world.agents.find((a) => a.id === mentored.learnerId && a.alive);
        if (learner) {
          grantCharacterXp(learner, mentored.xpGranted, world);
          grantMasteryXp(learner, mentored.masteryXpGranted, world);
        }
        return;
      }
    }
    const drama = tryTriggerCampfireDrama(agent, world);
    if (drama) return;
    const assignedHobby = tryAssignDailyHobby(agent, world);
    if (!assignedHobby) {
      failedDailyCheckCooldownSec.set(agent, nowSec + 6);
    }
  }
}

const failedDailyCheckCooldownSec = new WeakMap<Agent, number>();
