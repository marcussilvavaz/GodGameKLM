import type { Agent, Monster, WorldState } from '../types/world';
import { isNemesisHidden } from './nemesis';

export type FollowLifeExitReason = 'missing' | 'dead' | 'entered_dungeon';

export interface FollowLifeStatus {
  active: boolean;
  reason?: FollowLifeExitReason;
  agent?: Agent;
  dungeonRunId?: string | null;
}

export type FollowTarget =
  | { type: 'agent'; id: string }
  | { type: 'monster'; id: string };

export type FollowTargetExitReason = 'missing' | 'dead' | 'entered_dungeon' | 'hidden_nemesis';

export interface FollowTargetStatus {
  active: boolean;
  reason?: FollowTargetExitReason;
  target?: FollowTarget;
  agent?: Agent;
  monster?: Monster;
  targetName: string;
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
    if (isEligibleFollowLifeAgent(a) && !isNemesisHidden(a, world)) {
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

/**
 * v0.41.2: Resolve um agente por ID para seleção/câmera bloqueando Nêmesis em ocultação.
 */
export function resolveSelectableAgentById(
  world: WorldState,
  agentId: string | null | undefined,
): Agent | null {
  if (!agentId) return null;
  const agent = world.agents.find((a) => a.id === agentId);
  if (!agent) return null;
  if (isNemesisHidden(agent, world)) return null;
  return agent;
}

/**
 * v0.41.2: Elegibilidade unificada para o botão único "Seguir" (humanos, goblins, bandidos, Nêmesis visíveis e monstros na superfície).
 */
export function isEligibleFollowTarget(
  world: WorldState,
  target: FollowTarget | null | undefined,
): boolean {
  if (!target) return false;
  if (target.type === 'agent') {
    const agent = world.agents.find((a) => a.id === target.id);
    if (!agent) return false;
    return agent.alive && !agent.inDungeonId && !isNemesisHidden(agent, world);
  }
  const monster = (world.monsters ?? []).find((m) => m.id === target.id);
  if (!monster) return false;
  return monster.state !== 'dead' && monster.hp > 0;
}

/**
 * v0.41.2: Avaliação em tempo real do alvo unificado (Agent ou Monster) para desengate limpo.
 */
export function evaluateFollowTargetStatus(
  world: WorldState,
  target: FollowTarget | null | undefined,
): FollowTargetStatus {
  if (!target) {
    return { active: false, reason: 'missing', targetName: 'Alvo', dungeonRunId: null };
  }
  if (target.type === 'agent') {
    const agent = world.agents.find((a) => a.id === target.id);
    if (!agent) {
      return { active: false, reason: 'missing', targetName: 'Alvo', dungeonRunId: null };
    }
    if (isNemesisHidden(agent, world)) {
      return {
        active: false,
        reason: 'hidden_nemesis',
        agent,
        targetName: agent.name,
        dungeonRunId: null,
      };
    }
    if (!agent.alive) {
      return {
        active: false,
        reason: 'dead',
        agent,
        targetName: agent.name,
        dungeonRunId: null,
      };
    }
    if (agent.inDungeonId) {
      const activeRun = (world.dungeonRuns ?? []).find(
        (run) => run.dungeonId === agent.inDungeonId || run.memberIds.includes(agent.id),
      );
      return {
        active: false,
        reason: 'entered_dungeon',
        agent,
        targetName: agent.name,
        dungeonRunId: activeRun ? activeRun.id : null,
      };
    }
    return { active: true, target, agent, targetName: agent.name, dungeonRunId: null };
  }

  const monster = (world.monsters ?? []).find((m) => m.id === target.id);
  if (!monster) {
    return { active: false, reason: 'missing', targetName: 'Criatura', dungeonRunId: null };
  }
  if (monster.state === 'dead' || monster.hp <= 0) {
    return {
      active: false,
      reason: 'dead',
      monster,
      targetName: monster.name,
      dungeonRunId: null,
    };
  }
  return { active: true, target, monster, targetName: monster.name, dungeonRunId: null };
}

/**
 * v0.41.2: Alterna ("Trocar") o alvo do modo Seguir unificado sem jamais selecionar Nêmesis oculto.
 */
export function pickNextFollowTarget(
  world: WorldState,
  currentTarget: FollowTarget | null,
  direction: 1 | -1 = 1,
): FollowTarget | null {
  if (currentTarget?.type === 'monster') {
    const surfaceMonsters = (world.monsters ?? [])
      .filter((m) => m.state !== 'dead' && m.hp > 0)
      .sort((a, b) => a.id.localeCompare(b.id));
    if (surfaceMonsters.length > 1) {
      const idx = surfaceMonsters.findIndex((m) => m.id === currentTarget.id);
      const nextIdx =
        idx === -1 ? 0 : (idx + direction + surfaceMonsters.length) % surfaceMonsters.length;
      return { type: 'monster', id: surfaceMonsters[nextIdx].id };
    }
    const fallbackHuman = pickNextFollowLifeTarget(world, null, direction);
    if (fallbackHuman) return { type: 'agent', id: fallbackHuman.id };
    return surfaceMonsters[0] ? { type: 'monster', id: surfaceMonsters[0].id } : null;
  }

  if (currentTarget?.type === 'agent') {
    const currentAgent = world.agents.find((a) => a.id === currentTarget.id);
    if (currentAgent && currentAgent.species !== 'human') {
      const peers = world.agents
        .filter(
          (a) =>
            a.alive &&
            !a.inDungeonId &&
            a.species === currentAgent.species &&
            !isNemesisHidden(a, world),
        )
        .sort((a, b) => {
          const aNem = a.nemesis ? 0 : 1;
          const bNem = b.nemesis ? 0 : 1;
          if (aNem !== bNem) return aNem - bNem;
          return a.id.localeCompare(b.id);
        });
      if (peers.length > 1) {
        const idx = peers.findIndex((a) => a.id === currentAgent.id);
        const nextIdx = idx === -1 ? 0 : (idx + direction + peers.length) % peers.length;
        return { type: 'agent', id: peers[nextIdx].id };
      }
      const fallbackHuman = pickNextFollowLifeTarget(world, null, direction);
      if (fallbackHuman) return { type: 'agent', id: fallbackHuman.id };
      return peers[0] ? { type: 'agent', id: peers[0].id } : null;
    }
  }

  const nextHuman = pickNextFollowLifeTarget(
    world,
    currentTarget?.type === 'agent' ? currentTarget.id : null,
    direction,
  );
  return nextHuman ? { type: 'agent', id: nextHuman.id } : null;
}

/**
 * v0.41.2 (micro-patch): Fonte única de verdade para habilitar o botão "Trocar",
 * garantindo paridade exata com `pickNextFollowTarget` e ignorando Nêmesis ocultos.
 */
export function canSwitchFollowTarget(
  world: WorldState,
  currentTarget: FollowTarget | null,
): boolean {
  if (!currentTarget) return false;
  const next = pickNextFollowTarget(world, currentTarget, 1);
  if (!next) return false;
  return next.type !== currentTarget.type || next.id !== currentTarget.id;
}
