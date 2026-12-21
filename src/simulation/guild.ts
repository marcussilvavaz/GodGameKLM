import type {
  AdventurerParty,
  Agent,
  CraftedItem,
  FarmPlot,
  GuildClass,
  GuildParty,
  GuildQuest,
  GuildQuestKind,
  GuildRank,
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
  pushCombatTextCue,
  recoverFromUnconscious,
  scoreCraftedItemForAgent,
  scoreEquippedSlotForAgent,
  syncAgentHpFromHealthPct,
  tryCastClericHealingPrayer,
} from './combat';
import {
  applyCraftedItemToAgent,
  createMonsterEntity,
  resolveAgentAttackMonster,
  spawnLootPouch,
} from './monsters';
import { resolveAgentVsAgentAttack, stepRangedKiting } from './goblins';
import { ensureAgentEquipment } from './economy';
import { ensureAgentBag } from './inventory';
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
        const pool = world.agents
          .filter(
            (a) =>
              isEligibleForGuildCore(a, gp.villageId, world) &&
              a.id !== lostAgentId &&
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
            (gp.contractorIds.includes(a.id) || (a.guildMember && !takenIds.has(a.id)))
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
    const leader = world.agents.find((a) => a.id === gp.leaderId);
    if (!isEligibleForGuildCore(leader, gp.villageId, world)) {
      handleGuildPartyMemberLoss(world, gp.leaderId, 'baixa ou afastamento', emitEvent);
      continue;
    }
    if (gp.viceLeaderId) {
      const vice = world.agents.find((a) => a.id === gp.viceLeaderId);
      if (!isEligibleForGuildCore(vice, gp.villageId, world)) {
        handleGuildPartyMemberLoss(world, gp.viceLeaderId, 'baixa ou afastamento', emitEvent);
      }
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

  for (const guild of completedGuilds) {
    const guildVillageId = guild.villageId;
    const villageQuests = world.guildQuests.filter(
      (q) => !q.villageId || q.villageId === guildVillageId
    );
    const existingKinds = new Set(villageQuests.map((q) => q.kind));
    const existingTargets = new Set(
      villageQuests.map((q) => q.targetId).filter((id): id is string => Boolean(id))
    );

    const maxBoardQuests = guild.level >= 2 ? 4 : 3;
    const nonPlayerCount = () =>
      (world.guildQuests ?? []).filter(
        (q) => q.source !== 'player' && (!q.villageId || q.villageId === guildVillageId)
      ).length;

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

    // Passo 6B.1: a partir do Dia 12 e >= 7 humanos vivos, pode surgir contrato de caça a um dos 4 Elites
    if (
      !targetMonster &&
      world.time.totalDays >= 12 &&
      aliveHumans >= 7 &&
      (world.monsters?.filter((m) => m.state !== 'dead').length ?? 0) < 36
    ) {
      const candidateDungeon = (world.dungeons ?? []).find(
        (d) =>
          d.state === 'active' &&
          !d.isBossLair &&
          (d.guardianSpecies === 'slime' ||
            d.guardianSpecies === 'wolf' ||
            d.guardianSpecies === 'spider' ||
            d.guardianSpecies === 'skeleton')
      );
      if (candidateDungeon) {
        const eliteBySpecies: Record<string, 'king_slime' | 'alpha_wolf' | 'spider_matriarch' | 'skeleton_knight'> = {
          slime: 'king_slime',
          wolf: 'alpha_wolf',
          spider: 'spider_matriarch',
          skeleton: 'skeleton_knight',
        };
        const eliteSp = eliteBySpecies[candidateDungeon.guardianSpecies];
        const alreadyAlive = (world.monsters ?? []).some(
          (m) => m.state !== 'dead' && m.species === eliteSp
        );
        if (eliteSp && !alreadyAlive) {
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
          if (!world.monsters) world.monsters = [];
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

  // Teto global leve de grupos ativos simultâneos para performance mobile 60 FPS
  const globalPartyCap = Math.min(6, Math.max(2, world.villages.length * 2));
  if (world.adventurerParties.length >= globalPartyCap) return null;

  syncVillageGuildMembership(world);
  const allQuests = refreshGuildQuestBoard(world, rng, emitEvent, targetVillageId);

  for (const guild of completedGuilds) {
    const village = getAgentVillage(world, { villageId: guild.villageId, x: guild.x, y: guild.y });
    const villageId = village?.id ?? guild.villageId;
    const maxPartiesForVillage = guild.level >= 2 ? 2 : 1;
    const villageActiveParties = world.adventurerParties.filter(
      (p) => (p.villageId ?? world.villages[0]?.id) === villageId
    ).length;
    if (villageActiveParties >= maxPartiesForVillage) continue;

    const quests = allQuests.filter((q) => !q.villageId || q.villageId === villageId);
    const openQuest =
      quests.find((q) => q.status === 'open' && q.source === 'player') ??
      quests.find((q) => q.status === 'open' && q.kind === 'rescue_captive') ??
      quests.find((q) => q.status === 'open' && q.kind === 'clear_dungeon') ??
      quests.find((q) => q.status === 'open' && q.source === 'macro') ??
      quests.find((q) => q.status === 'open' && q.source === 'auto') ??
      quests.find((q) => q.status === 'open');
    if (!openQuest) continue;

    const formed = formAdventurerPartyForGuild(world, guild, village, villageId, openQuest, emitEvent);
    if (formed) return formed;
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
      a.unconscious ||
      a.captiveInStructureId ||
      a.inDungeonId ||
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
  const maxPersistentGroups = guild.level >= 2 ? 3 : 2;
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
      status: 'marching',
      inDungeonId: null,
      deepestFloorByTheme: {},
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
    guildParty.status = 'marching';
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
    state: 'executing',
    targetX: openQuest.targetX,
    targetY: openQuest.targetY,
    targetId: openQuest.targetId ?? null,
    startedDay: world.time.totalDays,
    maxDays,
    carryingUnconsciousId: null,
  };

  for (const member of members) {
    const isCoreMember = coreIds.has(member.id);
    // Apenas o núcleo fixo (leaderId / viceLeaderId) vira guildMember permanente; contratados civis permanecem temporários
    if (isCoreMember) {
      member.guildMember = true;
    }
    member.guildClass = member.guildClass ?? determineGuildClass(member);
    if (member.guildMember) {
      member.guildRank = computeGuildRankForAgent(member);
    }
    enforceAgentEquipmentProficiency(member, {
      strictClassProficiency: getWorldRules(world).strictClassProficiency,
    });
    member.partyId = partyId;
    member.isInsideHouse = false;
    member.action = openQuest.kind === 'rescue_captive' ? 'rescuing' : 'exploring';
    member.actionLabel = openQuest.title;
    member.targetPos = { x: openQuest.targetX, y: openQuest.targetY };
    member.targetId = openQuest.targetId ?? null;
    equipAgentFromGuildVault(
      member,
      guild,
      getWorldRules(world).strictClassProficiency
    );
    if (village && village.food >= 16) {
      const bag = ensureAgentBag(member);
      const neededRations = Math.max(0, 2 - bag.travelRations);
      const pack = Math.min(neededRations, Math.max(0, Math.floor(village.food - 12)));
      if (pack > 0) {
        bag.travelRations += pack;
        village.food = Math.max(0, village.food - pack);
      }
    }
  }

  openQuest.status = 'active';
  openQuest.assignedPartyId = partyId;
  activeParties.push(party);

  emitEvent?.(
    'guild',
    `${guildParty ? guildParty.name : 'Grupo da Guilda'} (${members.map((m) => m.name).join(', ')}) partiu para: ${openQuest.title}.`,
    { agentId: members[0].id, structureId: guild.id, x: guild.x, y: guild.y }
  );
  notifyGuildPartyDeparture(
    world,
    party.memberIds,
    guild.x,
    guild.y,
    party.id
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

  let lowHpCount = 0;
  let noRationWoundedCount = 0;
  for (const m of members) {
    if (m.needs.health < 35) lowHpCount++;
    if (!m.unconscious && m.needs.hunger >= 78 && (m.bag?.travelRations ?? 0) <= 0) {
      return { retreat: true, reason: 'fome crítica sem rações de viagem' };
    }
    const distFromHome = Math.hypot(m.x - vx, m.y - vy);
    if (distFromHome > 680 && (m.bag?.travelRations ?? 0) <= 0 && m.needs.health < 65) {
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
  if (!parties || parties.length === 0) return;

  for (let i = parties.length - 1; i >= 0; i--) {
    const party = parties[i];
    const guildParty = (world.guildParties ?? []).find((gp) => gp.id === party.id);
    const hasMembersInDungeon =
      guildParty?.status === 'in_dungeon' ||
      party.memberIds.some((id) => {
        const ag = world.agents.find((a) => a.id === id);
        return Boolean(ag && ag.alive && ag.inDungeonId);
      });

    // Se o grupo já cruzou um portal e está sob controle de `stepDungeonRuns`, apenas remove o wrapper de superfície
    // SEM resetar `guildParty.status` nem `activeQuestId`!
    if (hasMembersInDungeon) {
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
      if (guildParty) {
        guildParty.status = 'idle';
        guildParty.activeQuestId = null;
        guildParty.contractorIds = [];
      }
      parties.splice(i, 1);
      continue;
    }

    const quest = (world.guildQuests ?? []).find((q) => q.id === party.questId);

    // Clérigos ativos lançam Prece de Cura em aliados feridos e membros consomem rações em campo
    const consciousMembers = members.filter((m) => !m.unconscious);
    for (const cm of consciousMembers) {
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
          village.food = Math.max(0, village.food - 1);
          cm.needs.hunger = Math.max(0, cm.needs.hunger - 45);
        }
      }
      if (cm.guildClass === 'Clérigo') {
        tryCastClericHealingPrayer(cm, world, rng);
      }
    }

    // Socorro imediato em campo: Clérigo/companheiro consciente socorre membro inconsciente próximo
    const downedMember = members.find((m) => m.unconscious);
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
        moveEntityTowardWithBridge(carrier, downedMember.x, downedMember.y, 62, simDt, world);
      }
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
          guildParty.lastDefeatReason = party.retreatReason;
          appendGuildPartyHistory(
            guildParty,
            `Dia ${world.time.totalDays}: Recuou de "${quest?.title ?? 'missão'}" (${party.retreatReason}).`
          );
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
          if (leader && !guardsNear && Math.hypot(leader.x - d.x, leader.y - d.y) <= 95) {
            const run = startDungeonRun(world, d, consciousMembers, rng, {
              guildParty: guildParty ?? null,
              emitEvent,
            });
            if (run) {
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
        if (quest.targetId) {
          const m = (world.monsters ?? []).find((mo) => mo.id === quest.targetId);
          if (!m || m.hp <= 0 || m.state === 'dead') missionDone = true;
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
      } else if (quest.kind === 'rescue_captive') {
        const cage = world.structures.find((s) => s.id === quest.targetId);
        const captive = cage?.captiveAgentId
          ? world.agents.find((a) => a.id === cage.captiveAgentId)
          : undefined;
        if (!cage || !cage.captiveAgentId || !captive || !captive.alive) {
          // Prisioneiro já foi perdido/devorado — encerra honestamente sem recompensa nem Fama
          if (cage && cage.captiveAgentId && (!captive || !captive.alive)) {
            cage.captiveAgentId = null;
            cage.captiveSinceDay = null;
          }
          quest.status = 'expired';
          quest.assignedPartyId = null;
          party.state = 'retreating';
          party.retreatReason = 'jaula vazia — prisioneiro perdido antes do resgate';
          if (guildParty) {
            guildParty.status = 'retreating';
            appendGuildPartyHistory(
              guildParty,
              `Dia ${world.time.totalDays}: Chegou tarde demais para "${quest.title}".`
            );
          }
          emitEvent?.(
            'guild',
            `${guildParty ? guildParty.name : 'Grupo da Guilda'} encontrou a jaula vazia em "${quest.title}" e retornou sem sucesso.`,
            { agentId: consciousMembers[0]?.id, structureId: cage?.id, x: cage?.x ?? homeX, y: cage?.y ?? homeY }
          );
        } else {
          // Qualquer membro consciente a <= 78px da jaula pode libertar o prisioneiro
          const rescuer = consciousMembers.find(
            (m) => Math.hypot(m.x - cage.x, m.y - cage.y) <= 78
          );
          if (rescuer) {
            cage.captiveAgentId = null;
            cage.captiveSinceDay = null;
            captive.captiveInStructureId = null;
            captive.needs.health = Math.max(captive.needs.health, 45);
            syncAgentHpFromHealthPct(captive);
            captive.action = 'retreating';
            captive.actionLabel = 'Resgatado(a)!';
            captive.targetPos = { x: homeX, y: homeY };
            addDiaryEntry(
              captive,
              world.time,
              `Foi resgatado(a) do cativeiro goblin por ${rescuer.name}!`,
              'milestone'
            );
            emitEvent?.(
              'guild',
              `${rescuer.name} resgatou ${captive.name} da jaula goblin!`,
              { agentId: captive.id, structureId: cage.id, x: cage.x, y: cage.y }
            );
            missionDone = true;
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
              if (guildParty) guildParty.status = 'retreating';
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
        if (guildParty) {
          guildParty.status = 'retreating';
          guildParty.fame += quest.dangerTier >= 3 ? 2 : 1;
          appendGuildPartyHistory(
            guildParty,
            `Dia ${world.time.totalDays}: Concluiu "${quest.title}" (+${quest.dangerTier >= 3 ? 2 : 1} Fama).`
          );
        }
        for (const m of consciousMembers) {
          m.coins += Math.round(quest.rewardCoins / Math.max(1, consciousMembers.length));
          m.guildQuestsCompleted = (m.guildQuestsCompleted ?? 0) + 1;
          m.guildRank = computeGuildRankForAgent(m);
          grantCharacterXp(m, quest.rewardXp, world, emitEvent);
        }
        emitEvent?.(
          'guild',
          `Contrato "${quest.title}" concluído pelo ${guildParty ? guildParty.name : 'grupo da Guilda'}!`,
          { agentId: consciousMembers[0]?.id, structureId: guild?.id, x: homeX, y: homeY }
        );
      }
    }

    // Movimento de retorno / recuo
    if (party.state === 'retreating' || party.state === 'returning') {
      if (guildParty) guildParty.status = 'retreating';
      let allNearHome = true;
      for (const m of consciousMembers) {
        m.action = 'retreating';
        m.actionLabel = party.state === 'retreating' ? 'Recuo da Guilda' : 'Voltando à Guilda';
        const dist = moveEntityTowardWithBridge(m, homeX, homeY, 64, simDt, world);
        if (dist > 110) allNearHome = false;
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
          if (m.unconscious) {
            recoverFromUnconscious(m, world, rng, consciousMembers[0]?.name);
          } else {
            applyAgentHpDelta(m, 4);
          }
          m.partyId = null;
          m.action = 'wandering';
          m.actionLabel = 'De volta à Guilda';
          m.targetPos = null;
          m.targetId = null;
        }
        if (guildParty) {
          guildParty.contractorIds = [];
          guildParty.activeQuestId = null;
          guildParty.status = 'idle';
          guildParty.inDungeonId = null;
        }
        parties.splice(i, 1);
      }
    } else if (consciousMembers.length > 0 && quest) {
      // Avanço e engajamento coordenado em campo (blindado pelo partyId guard de engine.ts)
      let engagedInCombat = false;
      for (const m of consciousMembers) {
        const nearbyMonster = (world.monsters ?? [])
          .filter(
            (mon) =>
              mon.state !== 'dead' &&
              mon.hp > 0 &&
              (Math.hypot(mon.x - m.x, mon.y - m.y) <= 230 ||
                (quest.targetId && mon.id === quest.targetId && Math.hypot(mon.x - m.x, mon.y - m.y) <= 320))
          )
          .sort((a, b) => Math.hypot(a.x - m.x, a.y - m.y) - Math.hypot(b.x - m.x, b.y - m.y))[0];

        if (nearbyMonster) {
          engagedInCombat = true;
          const isRangedClass = m.guildClass === 'Arqueiro' || m.guildClass === 'Mago';
          const weapon = getHunterWeapon(m);
          const isRangedAttacker = isRangedClass || weapon === 'bow' || weapon === 'crossbow';
          const attackRange = isRangedAttacker ? BOW_HUNTER_RANGE : 36;
          const dMon = Math.hypot(nearbyMonster.x - m.x, nearbyMonster.y - m.y);
          m.action = 'defending';
          m.actionLabel = `Enfrentando ${nearbyMonster.name}`;
          m.facing = nearbyMonster.x >= m.x ? 1 : -1;
          if (isRangedAttacker) {
            const moveState = stepRangedKiting(
              m,
              nearbyMonster.x,
              nearbyMonster.y,
              attackRange,
              simDt,
              world,
              { kiteDist: 56, kiteSpeed: 54, chaseSpeed: 62 }
            );
            if ((moveState === 'hold' || moveState === 'kiting') && (m.combatCooldown ?? 0) <= 0) {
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
          } else if (dMon > attackRange) {
            moveEntityTowardWithBridge(m, nearbyMonster.x, nearbyMonster.y, 62, simDt, world);
          } else {
            m.vx = 0;
            m.vy = 0;
            if ((m.combatCooldown ?? 0) <= 0) {
              resolveAgentAttackMonster(m, nearbyMonster, weapon, world, rng, emitEvent);
              m.combatCooldown = 1.4;
            }
          }
          continue;
        }

        const distToTarget = Math.hypot(quest.targetX - m.x, quest.targetY - m.y);
        // Em resgate próximo à jaula (<= 160px), prioriza correr até a jaula (só engaja goblin se estiver bloqueando corpo-a-corpo <= 48px ou devorando o cativo)
        const rescueCageRush = quest.kind === 'rescue_captive' && distToTarget <= 160;
        const goblinEngageRadius = rescueCageRush ? 48 : 210;

        const nearbyGoblin =
          quest.kind === 'clear_camp' || quest.kind === 'rescue_captive'
            ? world.agents
                .filter(
                  (g) =>
                    g.alive &&
                    (g.species === 'goblin' ||
                      (g.species === 'bandit' &&
                        (g.banditState === 'fighting' || g.banditState === 'extorting'))) &&
                    !g.unconscious &&
                    (Math.hypot(g.x - m.x, g.y - m.y) <= goblinEngageRadius ||
                      (rescueCageRush &&
                        g.actionLabel === 'Devorando prisioneiro' &&
                        Math.hypot(g.x - m.x, g.y - m.y) <= 135))
                )
                .sort((a, b) => Math.hypot(a.x - m.x, a.y - m.y) - Math.hypot(b.x - m.x, b.y - m.y))[0]
            : undefined;

        if (nearbyGoblin) {
          engagedInCombat = true;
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
            const moveState = stepRangedKiting(
              m,
              nearbyGoblin.x,
              nearbyGoblin.y,
              attackRange,
              simDt,
              world,
              { kiteDist: 56, kiteSpeed: 54, chaseSpeed: 62 }
            );
            if ((moveState === 'hold' || moveState === 'kiting') && (m.combatCooldown ?? 0) <= 0) {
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
          } else if (dGob > attackRange) {
            moveEntityTowardWithBridge(m, nearbyGoblin.x, nearbyGoblin.y, 62, simDt, world);
          } else {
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
        if (distToTarget > arriveRadius) {
          moveEntityTowardWithBridge(
            m,
            quest.targetX,
            quest.targetY,
            rescueCageRush ? 64 : 58,
            simDt,
            world
          );
        } else {
          m.vx = 0;
          m.vy = 0;
        }
      }
      if (guildParty) {
        guildParty.status = engagedInCombat ? 'fighting' : 'marching';
      }
    }
  }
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

  for (const item of itemsToInherit) {
    // Limpa o slot do falecido para evitar qualquer duplicação e propaga origem afetiva
    item.heirloomFromName = item.heirloomFromName ?? deadAgent.name;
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

    const strictClassProficiency = getWorldRules(world).strictClassProficiency;
    const compatibleHeir = potentialHeirs.find(
      (h) =>
        canEquip(h, item, { strictClassProficiency }).ok &&
        (item.rarity === 'Único' ||
          scoreCraftedItemForAgent(h, item) > scoreEquippedSlotForAgent(h, item.slot))
    );
    if (compatibleHeir && applyCraftedItemToAgent(compatibleHeir, item, world)) {
      addMoodMemory(compatibleHeir, 'heirloom_equipped', world.time.totalDays);
      recordBondMemory(compatibleHeir, deadAgent.id, 'inherited', world.time.totalDays);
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
      continue;
    }

    if (guild) {
      guild.guildVault = guild.guildVault ?? [];
      guild.guildVault.push(item);
      emitEvent?.(
        'guild',
        `${item.name} [${item.rarity}] de ${deadAgent.name} foi guardado no Cofre da Guilda.`,
        { structureId: guild.id, x: guild.x, y: guild.y }
      );
      continue;
    }

    // Anti-limbo no chão
    spawnLootPouch(world, {
      x: deadAgent.x,
      y: deadAgent.y,
      coins: Math.min(deadAgent.coins, 8),
      craftedItem: item,
      rarity: item.rarity,
      isHighRarity: true,
      neverExpires: item.rarity === 'Único',
      sourceName: `Espólio de ${deadAgent.name}`,
      expireDays: 3,
    });
  }
}
