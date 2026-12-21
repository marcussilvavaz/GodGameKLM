import type {
  Agent,
  BondMemory,
  BondMemoryCode,
  LifeGoalKind,
  LifeGoalState,
  Structure,
  Village,
  WorldState,
} from '../types/world';
import { createRng } from './mapGenerator';
import { addDiaryEntry } from './traits';
import { addMoodMemory } from './mood';
import { getAgentVillage } from './villages';

export const MAX_BOND_MEMORIES = 4;
export const MAX_MEMORIAL_FLOWERS = 2;
export const LIFE_GOAL_UTILITY_BIAS = 5;
export const VILLAGE_RITE_DURATION_SEC = 4.5;
export const MENTOR_COOLDOWN_SEC = 55;
export const MENTOR_RANGE_PX = 150;
export const MENTOR_XP_BONUS = 6;

export type VillageRiteKind = 'wedding' | 'birth' | 'coming_of_age';

export interface ActiveVillageRite {
  kind: VillageRiteKind;
  label: string;
  x: number;
  y: number;
  remainingSec: number;
  durationSec: number;
}

export type NicknameMilestone =
  | 'boss_slayer'
  | 'master_smith'
  | 'rescuer'
  | 'veteran_level'
  | 'builder_master'
  | 'deep_delver';

export interface MentoringSessionResult {
  elderId: string;
  learnerId: string;
  xpGranted: number;
  masteryXpGranted: number;
}

/**
 * Todo estado transitório da v0.29.2 fica em WeakMaps (zero bytes no localStorage).
 */
const activeRiteByVillage = new WeakMap<Village, ActiveVillageRite>();
const mentorCooldownUntilSec = new WeakMap<Agent, number>();
const brokenHeirloomNotifiedByAgent = new WeakMap<Agent, Set<'weapon' | 'armor' | 'shield'>>();
const goalLastCheckDayByAgent = new WeakMap<Agent, number>();

function hashLocal(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * Sub-RNG determinístico isolado — nunca consome o RNG global da simulação.
 */
export function createDailyLifeRng(
  world: WorldState,
  entityId: string,
  salt: number
): () => number {
  const day = world.time.totalDays | 0;
  const seed =
    ((world.seed >>> 0) ^
      Math.imul(day + 1, 2654435761) ^
      hashLocal(entityId) ^
      Math.imul(salt + 1, 0x9e3779b1)) >>>
    0;
  return createRng(seed);
}

export const createMilestoneRng = createDailyLifeRng;

// ============================================================
// 1. MEMÓRIAS DE VÍNCULO COMPACTAS (`<= 4`, `{ t, k, d }`)
// ============================================================

const BOND_LABELS: Record<BondMemoryCode, string> = {
  shared_danger: 'Sobreviveram ao perigo juntos',
  saved_life: 'Salvou a vida um do outro',
  forged_gift: 'Presente forjado com carinho',
  childhood: 'Cresceram juntos na vila',
  mentored: 'Trocaram lições e histórias',
  married: 'Formaram família juntos',
  parent_child: 'Laço de sangue e lar',
  long_talk: 'Longas conversas ao fogo',
  rivalry: 'Rivalidade antiga no vale',
  inherited: 'Legado herdado com honra',
};

export function getBondMemoryLabel(code: BondMemoryCode, targetName?: string): string {
  const base = BOND_LABELS[code] ?? 'Vínculo no vale';
  return targetName ? `${base} (${targetName})` : base;
}

export function getBondDialogueSnippet(
  code: BondMemoryCode,
  targetName: string
): string {
  switch (code) {
    case 'married':
      return `Cada dia ao seu lado vale ouro, ${targetName}.`;
    case 'mentored':
      return `Nunca esqueci seus conselhos, ${targetName}.`;
    case 'saved_life':
      return `Ainda devo minha vida a você, ${targetName}.`;
    case 'rivalry':
      return `Não ache que esqueci nossa disputa, ${targetName}.`;
    case 'inherited':
      return `Carrego esta herança com orgulho, ${targetName}.`;
    case 'parent_child':
      return `Sempre vou cuidar de você, ${targetName}.`;
    case 'shared_danger':
      return `Saímos vivos daquela juntos, ${targetName}!`;
    case 'childhood':
      return `Lembra quando corríamos perto da fogueira, ${targetName}?`;
    case 'forged_gift':
      return `Essa obra sua ficou impecável, ${targetName}.`;
    case 'long_talk':
    default:
      return `Gosto das nossas conversas, ${targetName}.`;
  }
}

export function recordBondMemory(
  agent: Agent,
  targetId: string,
  code: BondMemoryCode,
  day: number
): BondMemory | null {
  if (!agent.alive || agent.species !== 'human' || !targetId || targetId === agent.id) {
    return null;
  }
  const list = agent.bondMemories ? [...agent.bondMemories] : [];
  const d = Math.max(1, Math.floor(day));
  const idx = list.findIndex((m) => m.t === targetId && m.k === code);
  if (idx >= 0) {
    list.splice(idx, 1);
  }
  const entry: BondMemory = { t: targetId, k: code, d };
  list.unshift(entry);
  if (list.length > MAX_BOND_MEMORIES) {
    list.length = MAX_BOND_MEMORIES;
  }
  agent.bondMemories = list;
  return entry;
}

export function findBondMemoryBetween(agent: Agent, targetId: string): BondMemory | null {
  const list = agent.bondMemories;
  if (!list || list.length === 0) return null;
  return list.find((m) => m.t === targetId) ?? null;
}

// ============================================================
// 2. METAS PESSOAIS ATIVAS (1 por adulto vivo, após Dia 7)
// ============================================================

export const LIFE_GOAL_META: Record<
  LifeGoalKind,
  { label: string; target: number; utilityIntent: string }
> = {
  master_craft: { label: 'Aperfeiçoar ofício na forja', target: 3, utilityIntent: 'forging' },
  build_home: { label: 'Ergue-se um lar firme', target: 1, utilityIntent: 'building' },
  raise_family: { label: 'Construir família no vale', target: 1, utilityIntent: 'socializing' },
  guild_glory: { label: 'Conquistar glória na Guilda', target: 2, utilityIntent: 'exploring' },
  protect_village: { label: 'Vigiar e defender a vila', target: 1, utilityIntent: 'hunting' },
  wealth: { label: 'Juntar reserva de moedas', target: 65, utilityIntent: 'trading' },
  lore_seeker: { label: 'Desvendar segredos do vale', target: 3, utilityIntent: 'exploring' },
};

export function getLifeGoalLabel(goal?: LifeGoalState | null): string | null {
  if (!goal) return null;
  return LIFE_GOAL_META[goal.k]?.label ?? null;
}

export function assignSpecificLifeGoal(
  agent: Agent,
  goalKind: LifeGoalKind
): LifeGoalState | null {
  if (!agent.alive || agent.species !== 'human' || agent.lifeStage === 'child') return null;
  const meta = LIFE_GOAL_META[goalKind];
  if (!meta) return null;
  const goal: LifeGoalState = {
    k: goalKind,
    p: 0,
    target: meta.target,
  };
  agent.lifeGoal = goal;
  return goal;
}

export function getLifeGoalUtilityBonus(
  agent: Agent,
  world: WorldState,
  intent: string
): number {
  if (world.time.totalDays <= 7) return 0;
  if (!agent.alive || agent.lifeStage === 'child' || !agent.lifeGoal) return 0;
  const meta = LIFE_GOAL_META[agent.lifeGoal.k];
  return meta && meta.utilityIntent === intent ? LIFE_GOAL_UTILITY_BIAS : 0;
}

export function assignLifeGoalIfNeeded(
  agent: Agent,
  world: WorldState,
  options?: { bypassDayGuard?: boolean }
): LifeGoalState | null {
  if (!agent.alive || agent.species !== 'human' || agent.lifeStage !== 'adult') return null;
  if (!options?.bypassDayGuard && world.time.totalDays <= 7) return null;
  if (agent.lifeGoal) return agent.lifeGoal;

  const rng = createDailyLifeRng(world, agent.id, 2921);
  const pool: LifeGoalKind[] = [];

  if (agent.profession === 'Ferreiro') pool.push('master_craft', 'master_craft');
  if (agent.profession === 'Construtor') pool.push('build_home', 'build_home');
  if (agent.profession === 'Mercador' || agent.innateTraits.includes('Ganancioso')) {
    pool.push('wealth', 'wealth');
  }
  if (agent.profession === 'Caçador' || agent.guildMember) {
    pool.push('guild_glory', 'protect_village');
  }
  if (agent.personality === 'Sociável' || !agent.partnerId) pool.push('raise_family');
  if (agent.personality === 'Curioso' || agent.race === 'elf') pool.push('lore_seeker');
  if (agent.race === 'dwarf') pool.push('master_craft', 'build_home');
  if (agent.race === 'orc') pool.push('protect_village', 'guild_glory');
  if (agent.personality === 'Ambicioso') pool.push('wealth', 'guild_glory');

  if (pool.length === 0) {
    pool.push('build_home', 'raise_family', 'wealth');
  }

  const chosen = pool[Math.floor(rng() * pool.length) % pool.length];
  const meta = LIFE_GOAL_META[chosen];
  const goal: LifeGoalState = {
    k: chosen,
    p: 0,
    target: meta.target,
  };
  agent.lifeGoal = goal;
  return goal;
}

export function completeLifeGoal(agent: Agent, world: WorldState): boolean {
  const goal = agent.lifeGoal;
  if (!goal) return false;
  const label = LIFE_GOAL_META[goal.k]?.label ?? 'meta pessoal';
  agent.lifeGoal = undefined;
  addMoodMemory(agent, 'goal_fulfilled', world.time.totalDays);
  addDiaryEntry(
    agent,
    world.time,
    `Cumpriu sua meta pessoal: ${label.toLowerCase()}.`,
    'milestone'
  );
  if (!agent.speech || agent.speech.priority < 5) {
    agent.speech = {
      text: 'Enfim alcancei o que tanto busquei!',
      timer: 3.4,
      priority: 5,
    };
  }
  return true;
}

export function evaluateLifeGoalCompletion(agent: Agent, world: WorldState): boolean {
  const goal = agent.lifeGoal;
  if (!goal || !agent.alive) return false;
  const target = goal.target ?? LIFE_GOAL_META[goal.k]?.target ?? 1;

  let progress = goal.p ?? 0;
  switch (goal.k) {
    case 'build_home':
      if (agent.homeId && world.structures.some((s) => s.id === agent.homeId && s.complete)) {
        progress = target;
      }
      break;
    case 'raise_family':
      if (agent.partnerId || agent.childrenIds.length > 0) {
        progress = target;
      }
      break;
    case 'wealth':
      progress = Math.min(target, agent.coins ?? 0);
      break;
    case 'guild_glory':
      progress = Math.max(progress, agent.guildQuestsCompleted ?? 0);
      break;
    case 'protect_village':
      if (agent.acquiredTraits.includes('Veterano') || (agent.level ?? 1) >= 3) {
        progress = target;
      }
      break;
    case 'master_craft':
      if (agent.mastery === 'Mestre') {
        progress = target;
      }
      break;
    case 'lore_seeker':
      progress = Math.max(progress, Math.floor((agent.tasksCompleted ?? 0) / 8));
      break;
  }

  goal.p = Math.min(target, Math.max(0, Math.floor(progress)));
  if (goal.p >= target) {
    return completeLifeGoal(agent, world);
  }
  return false;
}

// ============================================================
// 3. APELIDOS ORGÂNICOS (`agent.nickname`, esparso)
// ============================================================

const NICKNAME_BY_MILESTONE: Record<NicknameMilestone, string> = {
  boss_slayer: 'o Matador',
  master_smith: 'Mão de Ferro',
  rescuer: 'o Guardião',
  veteran_level: 'o Veterano',
  builder_master: 'o Arquiteto',
  deep_delver: 'o Intrépido',
};

export function maybeGrantOrganicNickname(
  agent: Agent,
  milestone: NicknameMilestone,
  world: WorldState
): string | null {
  if (!agent.alive || agent.species !== 'human' || agent.nickname) return null;
  const nick = NICKNAME_BY_MILESTONE[milestone];
  if (!nick) return null;
  agent.nickname = nick;
  addDiaryEntry(
    agent,
    world.time,
    `Passou a ser conhecido pelo vale como ${agent.name} "${nick}".`,
    'milestone'
  );
  return nick;
}

// ============================================================
// 4. IDOSOS MENTORES (via `dailyLife.ts`)
// ============================================================

export function tryRunElderMentoring(
  elder: Agent,
  world: WorldState,
  options?: { bypassDayGuard?: boolean; bypassCooldown?: boolean; deferXp?: boolean }
): MentoringSessionResult | null {
  if (!elder.alive || elder.species !== 'human' || elder.lifeStage !== 'elder') return null;
  if (!options?.bypassDayGuard && world.time.totalDays <= 7) return null;
  if (
    elder.isInsideHouse ||
    elder.unconscious ||
    elder.captiveInStructureId ||
    elder.inDungeonId ||
    elder.needs.hunger >= 60 ||
    elder.needs.health <= 55
  ) {
    return null;
  }

  const nowSec = world.elapsedRealSeconds ?? 0;
  if (!options?.bypassCooldown && nowSec < (mentorCooldownUntilSec.get(elder) ?? 0)) {
    return null;
  }

  const village = getAgentVillage(world, elder);
  if (!village) return null;

  const hasAnchorNear = world.structures.some(
    (s) =>
      s.villageId === village.id &&
      (s.kind === 'campfire' || s.kind === 'blacksmith_forge' || s.kind === 'adventurer_guild') &&
      Math.hypot(elder.x - s.x, elder.y - s.y) <= MENTOR_RANGE_PX + 40
  );
  if (!hasAnchorNear) {
    mentorCooldownUntilSec.set(elder, nowSec + 10);
    return null;
  }

  let learner: Agent | undefined;
  let bestDist = MENTOR_RANGE_PX;
  for (let i = 0; i < world.agents.length; i++) {
    const other = world.agents[i];
    if (
      !other.alive ||
      other.id === elder.id ||
      other.species !== 'human' ||
      (other.lifeStage !== 'child' && other.lifeStage !== 'youth') ||
      other.isInsideHouse ||
      other.unconscious ||
      other.inDungeonId ||
      other.captiveInStructureId ||
      getAgentVillage(world, other)?.id !== village.id
    ) {
      continue;
    }
    const dist = Math.hypot(other.x - elder.x, other.y - elder.y);
    if (dist <= bestDist) {
      bestDist = dist;
      learner = other;
    }
  }
  if (!learner) {
    mentorCooldownUntilSec.set(elder, nowSec + 10);
    return null;
  }

  const rng = createDailyLifeRng(world, elder.id, Math.floor(nowSec * 0.1) + 2925);
  recordBondMemory(elder, learner.id, 'mentored', world.time.totalDays);
  recordBondMemory(learner, elder.id, 'mentored', world.time.totalDays);
  addMoodMemory(learner, 'mentored', world.time.totalDays);

  elder.actionLabel = `Orientando ${learner.name}`;
  elder.facing = learner.x >= elder.x ? 1 : -1;
  mentorCooldownUntilSec.set(elder, nowSec + MENTOR_COOLDOWN_SEC + rng() * 20);

  if (!elder.speech || elder.speech.priority < 4) {
    elder.speech = {
      text: `Ouça bem, ${learner.name}: paciência vale ouro.`,
      timer: 3.1,
      priority: 3.8,
    };
  }

  if (!options?.deferXp) {
    learner.xp = (learner.xp ?? 0) + MENTOR_XP_BONUS;
    learner.masteryXp = (learner.masteryXp ?? 0) + 2;
  }

  return {
    elderId: elder.id,
    learnerId: learner.id,
    xpGranted: MENTOR_XP_BONUS,
    masteryXpGranted: 2,
  };
}

// ============================================================
// 5. RITOS VISUAIS BREVES NA FOGUEIRA (`4–5s` em WeakMap)
// ============================================================

export function triggerVillageRite(
  world: WorldState,
  village: Village | null | undefined,
  kind: VillageRiteKind,
  label: string,
  durationSec = VILLAGE_RITE_DURATION_SEC,
  options?: { bypassDayGuard?: boolean }
): ActiveVillageRite | null {
  if (!village) return null;
  if (!options?.bypassDayGuard && world.time.totalDays <= 7) return null;
  if (world.activeGoblinRaid && world.activeGoblinRaid.targetVillageId === village.id) {
    return null;
  }

  const campfire = world.structures.find(
    (s) => s.villageId === village.id && s.kind === 'campfire'
  );
  const rite: ActiveVillageRite = {
    kind,
    label,
    x: campfire?.x ?? village.centerX,
    y: campfire?.y ?? village.centerY,
    remainingSec: Math.max(4, Math.min(5, durationSec)),
    durationSec: Math.max(4, Math.min(5, durationSec)),
  };
  activeRiteByVillage.set(village, rite);
  return rite;
}

export function getActiveVillageRite(
  village: Village,
  world: WorldState
): ActiveVillageRite | null {
  if (world.activeGoblinRaid && world.activeGoblinRaid.targetVillageId === village.id) {
    activeRiteByVillage.delete(village);
    return null;
  }
  const rite = activeRiteByVillage.get(village);
  if (!rite || rite.remainingSec <= 0) return null;
  return rite;
}

export function stepVillageRites(world: WorldState, simDt: number): void {
  for (let i = 0; i < world.villages.length; i++) {
    const v = world.villages[i];
    const rite = activeRiteByVillage.get(v);
    if (!rite) continue;
    if (world.activeGoblinRaid && world.activeGoblinRaid.targetVillageId === v.id) {
      activeRiteByVillage.delete(v);
      continue;
    }
    rite.remainingSec -= simDt;
    if (rite.remainingSec <= 0) {
      activeRiteByVillage.delete(v);
    }
  }
}

// ============================================================
// 6. CEMITÉRIO VIVO (`structure.flowersCount`, máx. 2)
// ============================================================

export function leaveFlowerAtMemorial(structure: Structure): number {
  if (structure.kind !== 'memorial_gravestone' && structure.kind !== 'memorial_family_tomb') {
    return 0;
  }
  const current = structure.flowersCount ?? 0;
  const next = Math.min(MAX_MEMORIAL_FLOWERS, Math.max(0, current + 1));
  if (next > 0) {
    structure.flowersCount = next;
  }
  return next;
}

// ============================================================
// 7. REAÇÃO ÚNICA NA QUEBRA DE HERANÇA (`> 0 → 0`)
// ============================================================

export function clearHeirloomBreakFlag(
  agent: Agent,
  slot: 'weapon' | 'armor' | 'shield'
): void {
  const set = brokenHeirloomNotifiedByAgent.get(agent);
  if (set) set.delete(slot);
}

export function notifyHeirloomBroken(
  agent: Agent,
  slot: 'weapon' | 'armor' | 'shield',
  fromName: string,
  itemName: string | undefined,
  world?: Pick<WorldState, 'time'>
): boolean {
  if (!agent.alive || agent.species !== 'human' || !fromName) return false;
  let set = brokenHeirloomNotifiedByAgent.get(agent);
  if (!set) {
    set = new Set();
    brokenHeirloomNotifiedByAgent.set(agent, set);
  }
  if (set.has(slot)) return false;
  set.add(slot);

  const day = world?.time?.totalDays ?? 1;
  addMoodMemory(agent, 'heirloom_broken', day);
  if (world?.time) {
    addDiaryEntry(
      agent,
      world.time,
      `A relíquia herdada de ${fromName} (${itemName ?? 'equipamento'}) quebrou em batalha.`,
      'loss'
    );
  }
  if (!agent.speech || agent.speech.priority < 6) {
    agent.speech = {
      text: `Não... a herança de ${fromName} quebrou!`,
      timer: 3.6,
      priority: 6,
    };
  }
  return true;
}

// ============================================================
// 8. TICK ENXUTO POR AGENTE (zero RNG global)
// ============================================================

export function stepAgentLifeMilestones(
  agent: Agent,
  world: WorldState,
  _simDt: number
): void {
  if (!agent.alive || agent.species !== 'human' || world.time.totalDays <= 7) return;

  // Verifica marcos de apelido orgânico (sem custo de RNG)
  if (!agent.nickname) {
    if ((agent.level ?? 1) >= 5) {
      maybeGrantOrganicNickname(agent, 'veteran_level', world);
    } else if (agent.profession === 'Ferreiro' && agent.mastery === 'Mestre') {
      maybeGrantOrganicNickname(agent, 'master_smith', world);
    } else if (agent.profession === 'Construtor' && agent.mastery === 'Mestre') {
      maybeGrantOrganicNickname(agent, 'builder_master', world);
    }
  }

  // Reavalia meta pessoal no máximo 1× por dia por agente
  const lastDay = goalLastCheckDayByAgent.get(agent) ?? -1;
  if (lastDay === world.time.totalDays) return;
  goalLastCheckDayByAgent.set(agent, world.time.totalDays);

  if (!agent.lifeGoal) {
    assignLifeGoalIfNeeded(agent, world);
  } else {
    evaluateLifeGoalCompletion(agent, world);
  }
}
