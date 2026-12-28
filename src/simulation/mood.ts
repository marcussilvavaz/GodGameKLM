import type {
  Agent,
  AgentInspiration,
  InspirationKind,
  MentalBreakKind,
  MoodMemory,
  MoodMemoryKind,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import { addDiaryEntry } from './traits';
import { isSacredProphet } from './lostGod';
import { withBackstageCause } from './backstageHistory';

export const MAX_MOOD_MEMORIES = 6;
export const MENTAL_BREAK_MOOD_THRESHOLD = 22;
export const MENTAL_BREAK_SUSTAINED_SEC = 15;
export const MENTAL_BREAK_MIN_SEC = 12;
export const MENTAL_BREAK_MAX_SEC = 18;
export const MENTAL_BREAK_COOLDOWN_DAYS = 2;
export const INSPIRATION_MOOD_THRESHOLD = 78;

interface MemoryPreset {
  label: string;
  delta: number;
  durationDays: number;
}

export const MOOD_MEMORY_PRESETS: Record<MoodMemoryKind, MemoryPreset> = {
  good_meal: { label: 'Boa refeição', delta: 8, durationDays: 2 },
  injured: { label: 'Ferido em batalha', delta: -12, durationDays: 2 },
  slept_outdoors: { label: 'Dormiu ao relento', delta: -9, durationDays: 2 },
  lost_loved_one: { label: 'Perdeu ente querido', delta: -24, durationDays: 6 },
  combat_victory: { label: 'Vitória heroica', delta: 12, durationDays: 3 },
  rescued: { label: 'Resgatado com vida', delta: 14, durationDays: 3 },
  festival: { label: 'Espírito festivo', delta: 14, durationDays: 3 },
  recovered_illness: { label: 'Recuperado da enfermidade', delta: 10, durationDays: 2 },
  inspired_work: { label: 'Orgulho do ofício', delta: 9, durationDays: 2 },
  memorial_comfort: { label: 'Conforto no memorial', delta: 8, durationDays: 2 },
  stargazing: { label: 'Noite estrelada', delta: 6, durationDays: 2 },
  care_comfort: { label: 'Cuidado de ente querido', delta: 8, durationDays: 2 },
  daily_joy: { label: 'Alegria no vale', delta: 6, durationDays: 2 },
  goal_fulfilled: { label: 'Meta pessoal cumprida', delta: 14, durationDays: 4 },
  heirloom_equipped: { label: 'Honrando uma herança', delta: 7, durationDays: 3 },
  heirloom_broken: { label: 'Relíquia avariada', delta: -10, durationDays: 3 },
  mentored: { label: 'Sabedoria compartilhada', delta: 6, durationDays: 2 },
  social_friction: { label: 'Atrito recente', delta: -5, durationDays: 1 },
  visitor_cheer: { label: 'Histórias de viajante', delta: 6, durationDays: 2 },
  miracle_awe: { label: 'Paz após prece', delta: 7, durationDays: 2 },
  statue_desecrated: { label: 'Santuário profanado', delta: -10, durationDays: 4 },
  war_mercy: { label: 'Clemência na guerra', delta: 6, durationDays: 2 },
  vengeance_settled: { label: 'Honra reparada', delta: 8, durationDays: 3 },
};

export function getMoodLabel(score: number): string {
  if (score >= 78) return 'Radiante';
  if (score >= 58) return 'Contente';
  if (score >= 38) return 'Estável';
  if (score >= 22) return 'Abatido';
  return 'No limite';
}

export function getInspirationLabel(kind: InspirationKind): string {
  if (kind === 'forge_masterwork') return 'Obra-Prima na Forja';
  return 'Clareza de Aprendizado (+XP)';
}

export function getMentalBreakLabel(kind: MentalBreakKind): string {
  if (kind === 'daze_wander') return 'Vagando atordoado';
  if (kind === 'hide_in_room') return 'Recolhido em silêncio';
  return 'Comendo por ansiedade';
}

/**
 * Recalcula o moodScore (0..100) do agente a partir de necessidades, condições e memórias ativas.
 */
export function computeMoodScore(agent: Agent, currentDay = 1): number {
  let base = 58;

  // Necessidades físicas
  if (agent.needs.hunger >= 80) base -= 16;
  else if (agent.needs.hunger >= 60) base -= 7;
  else if (agent.needs.hunger <= 20) base += 5;

  if (agent.needs.energy <= 20) base -= 12;
  else if (agent.needs.energy <= 35) base -= 5;
  else if (agent.needs.energy >= 75) base += 4;

  if (agent.needs.health < 45) base -= 14;
  else if (agent.needs.health < 70) base -= 6;
  else if (agent.needs.health >= 90) base += 4;

  // Condições médicas (Passo 6A.1)
  if (agent.condition) {
    base -= agent.condition.kind === 'wound_severe' ? 12 : 10;
  }

  // Traços adquiridos & bênção do Deus Perdido (Luz)
  if (agent.acquiredTraits.includes('Traumatizado')) base -= 6;
  if (agent.acquiredTraits.includes('Luto')) base -= 6;
  if (agent.acquiredTraits.includes('Devoto')) base += 4;
  if (isSacredProphet(agent) && agent.prophet?.aspect === 'light') base += 6;

  // Memórias temporárias válidas
  const memories = agent.moodMemories ?? [];
  for (let i = 0; i < memories.length; i++) {
    const m = memories[i];
    if (m.expiresDay >= currentDay) {
      base += m.delta;
    }
  }

  return Math.max(0, Math.min(100, Math.round(base)));
}

/**
 * Adiciona (ou renova por deduplicação de `kind`) uma memória de humor com teto rígido de 6 memórias.
 */
export function addMoodMemory(
  agent: Agent,
  kind: MoodMemoryKind,
  currentDay: number,
  overrides?: { label?: string; delta?: number; durationDays?: number }
): MoodMemory {
  if (!agent.moodMemories) {
    agent.moodMemories = [];
  }

  const preset = MOOD_MEMORY_PRESETS[kind];
  const entry: MoodMemory = {
    kind,
    label: overrides?.label ?? preset.label,
    delta: overrides?.delta ?? preset.delta,
    expiresDay: currentDay + Math.max(1, Math.round(overrides?.durationDays ?? preset.durationDays)),
  };

  // Deduplica por `kind`, renovando duração e mantendo o mais recente no topo
  const existingIdx = agent.moodMemories.findIndex((m) => m.kind === kind);
  if (existingIdx >= 0) {
    agent.moodMemories.splice(existingIdx, 1);
  }
  agent.moodMemories.unshift(entry);

  // Teto rígido de 6 memórias por agente
  if (agent.moodMemories.length > MAX_MOOD_MEMORIES) {
    agent.moodMemories.length = MAX_MOOD_MEMORIES;
  }

  agent.moodScore = computeMoodScore(agent, currentDay);
  return entry;
}

/**
 * Remove memórias vencidas e expira inspirações antigas.
 */
export function pruneExpiredMoodEntries(agent: Agent, currentDay: number): void {
  if (agent.moodMemories && agent.moodMemories.length > 0) {
    agent.moodMemories = agent.moodMemories.filter((m) => m.expiresDay >= currentDay);
    if (agent.moodMemories.length > MAX_MOOD_MEMORIES) {
      agent.moodMemories.length = MAX_MOOD_MEMORIES;
    }
  }
  if (agent.inspiration && currentDay > agent.inspiration.expiresDay) {
    agent.inspiration = null;
  }
  agent.moodScore = computeMoodScore(agent, currentDay);
}

/**
 * Concede ou sorteia uma Inspiração quando o agente está com humor elevado.
 */
export function grantInspiration(
  agent: Agent,
  world: WorldState,
  kind?: InspirationKind
): AgentInspiration {
  const chosenKind: InspirationKind =
    kind ??
    (agent.profession === 'Ferreiro' ? 'forge_masterwork' : 'xp_surge');
  const inspiration: AgentInspiration = {
    kind: chosenKind,
    expiresDay: world.time.totalDays + 3,
  };
  agent.inspiration = inspiration;
  addDiaryEntry(
    agent,
    world.time,
    chosenKind === 'forge_masterwork'
      ? 'Sente-se profundamente inspirado para forjar uma obra excepcional.'
      : 'Alcançou grande clareza mental e aprende com muito mais rapidez.',
    'milestone'
  );
  return inspiration;
}

/**
 * Avalia diariamente expiração de memórias e chance orgânica de Inspiração em humor alto.
 */
export function updateAgentMoodDaily(
  world: WorldState,
  rng: () => number,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): void {
  const currentDay = world.time.totalDays;
  for (let i = 0; i < world.agents.length; i++) {
    const agent = world.agents[i];
    if (!agent.alive || agent.species !== 'human' || agent.inDungeonId) continue;

    pruneExpiredMoodEntries(agent, currentDay);

    if (
      !agent.inspiration &&
      !agent.mentalBreak &&
      agent.lifeStage !== 'child' &&
      (agent.moodScore ?? 60) >= INSPIRATION_MOOD_THRESHOLD &&
      rng() < 0.24
    ) {
      const insp = grantInspiration(agent, world);
      withBackstageCause(
        'social',
        'agent_inspired',
        {
          actorId: agent.id,
          villageId: agent.villageId,
          time: world.time,
          summary: `${agent.name} inspirado (${getInspirationLabel(insp.kind)})`,
          data: { kind: insp.kind },
        },
        () => {
          emitEvent?.(
            'social',
            `${agent.name} está inspirado (${getInspirationLabel(insp.kind)})!`,
            { agentId: agent.id, x: agent.x, y: agent.y }
          );
        }
      );
    }
  }
}

/**
 * Cancela imediatamente qualquer colapso leve em caso de emergência (ataque ou fome crítica).
 */
export function cancelMentalBreakOnEmergency(agent: Agent): boolean {
  if (!agent.mentalBreak) return false;
  agent.mentalBreak = null;
  agent.lowMoodSustainedSec = 0;
  if (agent.action === 'mental_break') {
    agent.action = 'wandering';
    agent.actionLabel = 'Retomando o foco';
    agent.actionTimer = 0.5;
  }
  return true;
}

/**
 * Atualiza continuamente o humor do agente e avalia disparo/término seguro de Colapsos Leves (Mental Breaks).
 * Proteções obrigatórias:
 * - Nunca dispara nos Dias 1–7 nem quando há <= 6 humanos vivos.
 * - Só dispara após `moodScore < 22` sustentado por >= 15s, com cooldown pessoal de 2 dias.
 * - Cancela imediatamente em fome crítica (`hunger >= 85`), combate ou inconsciência.
 */
export function stepAgentMoodAndMentalBreak(
  agent: Agent,
  world: WorldState,
  simDt: number,
  rng: () => number,
  aliveHumanCount: number,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): void {
  if (!agent.alive || agent.species !== 'human' || agent.inDungeonId) return;

  const score = computeMoodScore(agent, world.time.totalDays);
  agent.moodScore = score;

  // Emergência cancela colapso leve imediatamente
  const inEmergency =
    agent.unconscious ||
    Boolean(agent.captiveInStructureId) ||
    agent.needs.hunger >= 85 ||
    agent.action === 'defending' ||
    agent.action === 'fleeing' ||
    agent.action === 'rescuing';

  if (inEmergency) {
    if (agent.mentalBreak) {
      cancelMentalBreakOnEmergency(agent);
    }
    agent.lowMoodSustainedSec = 0;
    return;
  }

  // Avança colapso ativo
  if (agent.mentalBreak) {
    agent.mentalBreak.remainingSec = Math.max(0, agent.mentalBreak.remainingSec - simDt);
    if (agent.mentalBreak.remainingSec <= 0) {
      agent.mentalBreak = null;
      agent.lowMoodSustainedSec = 0;
      if (agent.action === 'mental_break') {
        agent.action = 'wandering';
        agent.actionLabel = 'Recuperando a calma';
        agent.actionTimer = 1.0;
      }
    }
    return;
  }

  // Trava de segurança inicial (Dias 1–7 ou <= 6 humanos vivos) e crianças/dormindo em casa
  if (
    world.time.totalDays < 8 ||
    aliveHumanCount <= 6 ||
    agent.lifeStage === 'child' ||
    agent.isInsideHouse
  ) {
    agent.lowMoodSustainedSec = 0;
    return;
  }

  if (score < MENTAL_BREAK_MOOD_THRESHOLD) {
    agent.lowMoodSustainedSec = (agent.lowMoodSustainedSec ?? 0) + simDt;
  } else {
    agent.lowMoodSustainedSec = Math.max(0, (agent.lowMoodSustainedSec ?? 0) - simDt * 1.5);
  }

  const lastBreakDay = agent.lastMentalBreakDay ?? -999;
  if (
    (agent.lowMoodSustainedSec ?? 0) >= MENTAL_BREAK_SUSTAINED_SEC &&
    world.time.totalDays - lastBreakDay >= MENTAL_BREAK_COOLDOWN_DAYS
  ) {
    const village = world.villages.find((v) => v.id === agent.villageId) ?? world.villages[0];
    const hasHome = Boolean(
      agent.homeId && world.structures.some((s) => s.id === agent.homeId && s.complete)
    );
    const hasFood = (village?.food ?? 0) >= 3;

    const candidates: MentalBreakKind[] = ['daze_wander'];
    if (hasHome) candidates.push('hide_in_room');
    if (hasFood) candidates.push('binge_eat');
    const chosen = candidates[Math.floor(rng() * candidates.length) % candidates.length];
    const duration =
      MENTAL_BREAK_MIN_SEC + rng() * (MENTAL_BREAK_MAX_SEC - MENTAL_BREAK_MIN_SEC);

    agent.mentalBreak = {
      kind: chosen,
      remainingSec: Number(duration.toFixed(1)),
    };
    agent.lastMentalBreakDay = world.time.totalDays;
    agent.lowMoodSustainedSec = 0;
    agent.action = 'mental_break';
    agent.actionLabel = getMentalBreakLabel(chosen);
    agent.targetId = null;
    agent.targetPos = null;
    agent.actionTimer = duration;
    agent.thought =
      chosen === 'hide_in_room'
        ? 'Preciso ficar sozinho por um momento...'
        : chosen === 'binge_eat'
          ? 'Comer um pouco vai me acalmar...'
          : 'Minha cabeça está pesada demais agora...';

    emitEvent?.(
      'social',
      `${agent.name} teve um colapso leve (${getMentalBreakLabel(chosen).toLowerCase()}).`,
      { agentId: agent.id, x: agent.x, y: agent.y }
    );
  }
}
