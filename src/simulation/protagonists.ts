import type {
  Agent,
  ProtagonistAlert,
  ProtagonistAlertKind,
  WorldEvent,
  WorldState,
} from '../types/world';
import { isNemesisHidden } from './nemesis';

export const MAX_PROTAGONISTS = 4;
export const MAX_PROTAGONIST_ALERTS = 12;
export const PROTAGONIST_DANGER_COOLDOWN_DAYS = 1;
export const PROTAGONIST_CRITICAL_HEALTH = 45;
export const PROTAGONIST_CRITICAL_HUNGER = 90;

export type ToggleProtagonistResult = 'pinned' | 'unpinned' | 'limit_reached' | 'not_found';

export function isAgentInDanger(agent: Pick<Agent, 'alive' | 'needs'>): boolean {
  return (
    agent.alive &&
    (agent.needs.health < PROTAGONIST_CRITICAL_HEALTH ||
      agent.needs.hunger >= PROTAGONIST_CRITICAL_HUNGER)
  );
}

/**
 * Retorna os Protagonistas atualmente fixados na barra (vivos ou memoriais ainda não dispensados),
 * preservando a ordem em `world.protagonistIds` e operando de forma agnóstica à espécie.
 */
export function getProtagonists(
  world: Pick<WorldState, 'agents' | 'protagonistIds'>
): Agent[] {
  const byId = new Map(world.agents.map((a) => [a.id, a]));
  const result: Agent[] = [];
  const seen = new Set<string>();

  for (const id of world.protagonistIds) {
    const found = byId.get(id);
    if (found) {
      result.push(found);
      seen.add(id);
    }
  }

  // Salvaguarda caso algum fluxo ou teste marque `agent.isProtagonist = true` diretamente
  for (const agent of world.agents) {
    if (agent.isProtagonist && !seen.has(agent.id)) {
      result.push(agent);
      seen.add(agent.id);
    }
  }

  return result;
}

/**
 * v0.41.2: Projeção visível na barra de Protagonistas — oculta temporariamente Nêmesis
 * em Cheated Death (`isNemesisHidden`) sem remover o vínculo em `world.protagonistIds`.
 */
export function getVisibleProtagonists(world: WorldState): Agent[] {
  return getProtagonists(world).filter((agent) => !isNemesisHidden(agent, world));
}

/**
 * v0.41.2: Resolve clique em Protagonista bloqueando seleção/câmera para Nêmesis oculto.
 */
export function resolveSelectableProtagonist(
  world: WorldState,
  agentId: string
): Agent | null {
  const agent = world.agents.find(
    (a) => a.id === agentId && (a.alive || world.protagonistIds.includes(a.id))
  );
  if (!agent) return null;
  if (isNemesisHidden(agent, world)) return null;
  return agent;
}

/**
 * v0.41.2 (micro-patch): Verifica se um evento do mundo referencia um Nêmesis atualmente
 * oculto em Cheated Death (`isNemesisHidden`), para suprimir alertas urgentes e cliques de câmera.
 */
export function isWorldEventHiddenNemesis(
  world: WorldState,
  event: Pick<WorldEvent, 'target'> | null | undefined
): boolean {
  const agentId = event?.target?.agentId;
  if (!agentId) return false;
  const agent = world.agents.find((a) => a.id === agentId);
  return Boolean(agent && isNemesisHidden(agent, world));
}

export function markProtagonistAlertsRead(
  world: Pick<WorldState, 'protagonistAlerts'>,
  agentId: string
): void {
  for (const alert of world.protagonistAlerts) {
    if (alert.agentId === agentId && alert.unread) {
      alert.unread = false;
    }
  }
}

export function getUnreadAlertsForAgent(
  world: Pick<WorldState, 'protagonistAlerts'>,
  agentId: string
): ProtagonistAlert[] {
  return world.protagonistAlerts.filter((a) => a.agentId === agentId && a.unread);
}

/**
 * Fixa ou remove qualquer `Agent` (humano ou futura espécie) como Protagonista,
 * respeitando o teto mobile `MAX_PROTAGONISTS = 4` contando memoriais ativos na barra.
 */
export function toggleProtagonist(
  world: WorldState,
  agentId: string
): ToggleProtagonistResult {
  const agent = world.agents.find((a) => a.id === agentId);
  if (!agent) return 'not_found';
  if (isNemesisHidden(agent, world)) return 'not_found';

  const existingIdx = world.protagonistIds.indexOf(agentId);
  if (existingIdx >= 0 || agent.isProtagonist) {
    if (existingIdx >= 0) {
      world.protagonistIds.splice(existingIdx, 1);
    }
    agent.isProtagonist = false;
    markProtagonistAlertsRead(world, agentId);
    return 'unpinned';
  }

  if (!agent.alive) return 'not_found';

  const currentCount = getProtagonists(world).length;
  if (currentCount >= MAX_PROTAGONISTS) {
    return 'limit_reached';
  }

  agent.isProtagonist = true;
  if (!world.protagonistIds.includes(agentId)) {
    world.protagonistIds.push(agentId);
  }
  return 'pinned';
}

/**
 * Dispensa um Protagonista falecido do modo Memorial na barra rápida, liberando sua vaga.
 */
export function dismissProtagonistMemorial(world: WorldState, agentId: string): boolean {
  const idx = world.protagonistIds.indexOf(agentId);
  const agent = world.agents.find((a) => a.id === agentId);
  const wasPinned = idx >= 0 || Boolean(agent?.isProtagonist);
  if (!wasPinned) return false;

  if (idx >= 0) {
    world.protagonistIds.splice(idx, 1);
  }
  if (agent) {
    agent.isProtagonist = false;
  }
  markProtagonistAlertsRead(world, agentId);
  return true;
}

/**
 * Registra alerta biográfico/perigo para um Protagonista ativo, evitando duplicatas no mesmo dia.
 */
export function notifyProtagonistEvent(
  world: WorldState,
  agent: Pick<Agent, 'id' | 'name' | 'isProtagonist'> & { nemesis?: Agent['nemesis'] },
  kind: ProtagonistAlertKind,
  message: string
): ProtagonistAlert | null {
  if (!agent.isProtagonist) return null;
  const fullAgent = world.agents.find((a) => a.id === agent.id);
  if (fullAgent && isNemesisHidden(fullAgent, world)) return null;

  const duplicate = world.protagonistAlerts.find(
    (a) =>
      a.agentId === agent.id &&
      a.kind === kind &&
      a.day === world.time.totalDays &&
      a.message === message
  );
  if (duplicate) return null;

  const alert: ProtagonistAlert = {
    id: `pal_${world.nextId++}`,
    agentId: agent.id,
    agentName: agent.name,
    kind,
    message,
    day: world.time.totalDays,
    year: world.time.year,
    season: world.time.season,
    unread: true,
  };

  world.protagonistAlerts.unshift(alert);
  if (world.protagonistAlerts.length > MAX_PROTAGONIST_ALERTS) {
    world.protagonistAlerts.length = MAX_PROTAGONIST_ALERTS;
  }

  return alert;
}

/**
 * Monitora perigo crítico (saúde < 45 ou fome >= 90) com cooldown de 1 dia por indivíduo
 * para impedir spam por frame no loop de simulação.
 */
export function checkProtagonistDanger(
  world: WorldState,
  agent: Pick<Agent, 'id' | 'name' | 'alive' | 'isProtagonist' | 'needs' | 'lastDangerAlertDay'>
): ProtagonistAlert | null {
  if (!agent.isProtagonist || !agent.alive) return null;
  const fullAgent = world.agents.find((a) => a.id === agent.id);
  if (fullAgent && isNemesisHidden(fullAgent, world)) return null;
  if (!isAgentInDanger(agent)) return null;

  if (
    agent.lastDangerAlertDay !== undefined &&
    world.time.totalDays - agent.lastDangerAlertDay < PROTAGONIST_DANGER_COOLDOWN_DAYS
  ) {
    return null;
  }

  agent.lastDangerAlertDay = world.time.totalDays;

  let msg: string;
  if (
    agent.needs.health < PROTAGONIST_CRITICAL_HEALTH &&
    agent.needs.hunger >= PROTAGONIST_CRITICAL_HUNGER
  ) {
    msg = `${agent.name} está em perigo crítico (saúde baixa e fome extrema)!`;
  } else if (agent.needs.health < PROTAGONIST_CRITICAL_HEALTH) {
    msg = `${agent.name} está gravemente enfraquecido (${Math.round(agent.needs.health)}% de saúde)!`;
  } else {
    msg = `${agent.name} está sofrendo de fome extrema!`;
  }

  return notifyProtagonistEvent(world, agent, 'danger', msg);
}
