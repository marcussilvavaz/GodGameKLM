import type { Agent, WorldState } from '../types/world';

export type FollowLifeExitReason = 'missing' | 'dead' | 'entered_dungeon';

export interface FollowLifeStatus {
  active: boolean;
  reason?: FollowLifeExitReason;
  agent?: Agent;
  dungeonRunId?: string | null;
}

/**
 * Determina se um aldeão está elegível para o modo "Seguir Vida" na superfície.
 * Somente humanos vivos fora de dungeons podem ser acompanhados no modo imersivo.
 */
export function isEligibleFollowLifeAgent(agent: Agent | null | undefined): agent is Agent {
  return Boolean(agent && agent.alive && agent.species === 'human' && !agent.inDungeonId);
}

/**
 * Avalia em tempo real se o alvo atual do modo "Seguir Vida" continua válido
 * ou se o modo deve encerrar (morte, entrada em dungeon ou ausência).
 * Se entrou em uma dungeon, devolve o `dungeonRunId` ativo para oferecer atalho "Assistir".
 */
export function evaluateFollowLifeStatus(
  world: WorldState,
  agentId: string | null,
): FollowLifeStatus {
  if (!agentId) {
    return { active: false, reason: 'missing', dungeonRunId: null };
  }
  const agent = world.agents.find((a) => a.id === agentId);
  if (!agent) {
    return { active: false, reason: 'missing', dungeonRunId: null };
  }
  if (!agent.alive) {
    return { active: false, reason: 'dead', agent, dungeonRunId: null };
  }
  if (agent.inDungeonId) {
    const activeRun = (world.dungeonRuns ?? []).find(
      (run) => run.dungeonId === agent.inDungeonId || run.memberIds.includes(agent.id),
    );
    return {
      active: false,
      reason: 'entered_dungeon',
      agent,
      dungeonRunId: activeRun ? activeRun.id : null,
    };
  }
  if (agent.species !== 'human') {
    return { active: false, reason: 'missing', agent, dungeonRunId: null };
  }
  return { active: true, agent, dungeonRunId: null };
}

/**
 * Lista determinística de aldeões elegíveis para alternância ("Trocar") no modo "Seguir Vida":
 * 1. Protagonistas vivos na superfície primeiro;
 * 2. Moradores da mesma vila preferencial em seguida;
 * 3. Demais humanos vivos na superfície;
 * Empates resolvidos de forma determinística pelo `id` do agente.
 */
export function getFollowLifeCandidates(
  world: WorldState,
  preferredVillageId?: string | null,
): Agent[] {
  const eligible: Agent[] = [];
  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (isEligibleFollowLifeAgent(a)) {
      eligible.push(a);
    }
  }
  eligible.sort((a, b) => {
    const aProt = a.isProtagonist ? 0 : 1;
    const bProt = b.isProtagonist ? 0 : 1;
    if (aProt !== bProt) return aProt - bProt;
    if (preferredVillageId) {
      const aSame = a.villageId === preferredVillageId ? 0 : 1;
      const bSame = b.villageId === preferredVillageId ? 0 : 1;
      if (aSame !== bSame) return aSame - bSame;
    }
    return a.id.localeCompare(b.id);
  });
  return eligible;
}

/**
 * Escolhe o próximo (ou anterior) aldeão elegível para o botão "Trocar" no modo "Seguir Vida".
 * Retorna `null` se não houver nenhum aldeão elegível.
 */
export function pickNextFollowLifeTarget(
  world: WorldState,
  currentAgentId: string | null,
  direction: 1 | -1 = 1,
): Agent | null {
  const current = currentAgentId ? world.agents.find((a) => a.id === currentAgentId) : undefined;
  const candidates = getFollowLifeCandidates(world, current?.villageId ?? null);
  if (candidates.length === 0) return null;
  if (!currentAgentId) return candidates[0];
  const idx = candidates.findIndex((a) => a.id === currentAgentId);
  if (idx === -1) return candidates[0];
  if (candidates.length === 1) return candidates[0];
  const nextIdx = (idx + direction + candidates.length) % candidates.length;
  return candidates[nextIdx];
}
