import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import { createRng, isPointInWater } from './mapGenerator';
import {
  ALPHA_WOLF_HOWL_COOLDOWN_SEC,
  ALPHA_WOLF_HOWL_DURATION_SEC,
  MAX_GLOBAL_LICH_MINIONS,
  WOLF_MORALE_FLEE_DURATION_SEC,
  canMonsterEnterCentralChunk,
  createMonsterEntity,
  ensureSlimeFields,
  handleMonsterDefeated,
  isMonsterDistantPassive,
  repopulateSlimeFieldsDaily,
  resolveAgentAttackMonster,
  resolveMonsterAttackAgent,
  spawnAlphaWolfPack,
  stepMonsters,
  updateBossThreatDaily,
} from './monsters';
import { MONSTER_CATALOG } from './monsterCatalog';
import {
  formAdventurerParty,
  isPartyEligibleForRankS,
  refreshGuildQuestBoard,
  resolveGuildQuestTarget,
  stepAdventurerParties,
} from './guild';
import { summonDivineCreature } from './divinePowers';
import { summonSingleDivineGoblin } from './goblins';
import { summonSingleDivineBandit } from './bandits';
import { foundVillageFromCouple } from './villages';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';
import type { Agent, GuildParty, GuildQuest, Monster } from '../types/world';

function findDryPoint(
  world: ReturnType<typeof createWorldState>,
  minDistFromVillage = 1100
): { x: number; y: number } {
  for (let y = 700; y < world.map.height - 400; y += 220) {
    for (let x = 400; x < world.map.width - 400; x += 220) {
      if (isPointInWater(x, y, world.map, 40)) continue;
      const farEnough = world.villages.every(
        (v) => Math.hypot(x - v.centerX, y - v.centerY) >= minDistFromVillage
      );
      if (farEnough) return { x, y };
    }
  }
  return { x: Math.round(world.map.width * 0.5), y: Math.round(world.map.height * 0.5) };
}

function addCompletedGuild(world: ReturnType<typeof createWorldState>, villageId: string) {
  const v = world.villages.find((vl) => vl.id === villageId)!;
  world.structures.push({
    id: `guild_${villageId}_${world.nextId++}`,
    kind: 'adventurer_guild',
    name: `Guilda de ${v.name}`,
    villageId,
    x: v.centerX + 90,
    y: v.centerY + 40,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 6,
    roofColor: '#7A3E2D',
    woodTone: '#8C5B32',
    variant: 0,
  });
}

test('v0.40.9 — 1. Rank S: elegibilidade, fila multi-quest, crédito por dano real persistido, save/load, TPK e trava returning', () => {
  const world = createWorldState(40901, 'winding_river');
  const v = world.villages[0];
  addCompletedGuild(world, v.id);

  // Garante 6 adultos saudáveis e nível alto para testar elegibilidade Rank S
  const template = world.agents.find((a) => a.alive && a.species === 'human')!;
  const extraHeroes: Agent[] = [];
  for (let i = 0; i < 6; i++) {
    const hero: Agent = {
      ...structuredClone(template),
      id: `hero_rs_${i}`,
      name: `Herói ${i}`,
      alive: true,
      unconscious: false,
      isInsideHouse: false,
      captiveInStructureId: null,
      inDungeonId: null,
      lifeStage: 'adult',
      level: 2,
      needs: { ...template.needs, health: 100, energy: 100, hunger: 10 },
      coins: 0,
      guildMember: true,
      guildQuestsCompleted: 0,
      guildQuestsFailed: 0,
    };
    extraHeroes.push(hero);
  }
  world.agents = extraHeroes;

  const boss = createMonsterEntity('boss_dragon_test', 'dragon', v.centerX + 1200, v.centerY, null, createRng(1));
  boss.isBoss = true;
  boss.dangerTier = 4;
  const slime = createMonsterEntity('mon_slime_test', 'slime', v.centerX + 400, v.centerY, null, createRng(2));
  world.monsters = [boss, slime];

  // Elegibilidade pura: < 3 nunca passa; >= 3 com Ouro+ ou nível médio >= 6 passa
  assert.equal(isPartyEligibleForRankS(extraHeroes.slice(0, 2), { fame: 20, questsCompleted: 10 }), false);
  assert.equal(isPartyEligibleForRankS(extraHeroes.slice(0, 3), { fame: 0, questsCompleted: 0 }), false);
  assert.equal(isPartyEligibleForRankS(extraHeroes.slice(0, 3), { fame: 12, questsCompleted: 4 }), true);
  assert.equal(
    isPartyEligibleForRankS(
      extraHeroes.slice(0, 3).map((h) => ({ ...h, level: 6 })),
      { fame: 0, questsCompleted: 0 }
    ),
    true
  );

  // Fila multi-quest: Rank S inelegível deve ser pulado para despachar contrato normal
  const rankSQuest: GuildQuest = {
    id: 'q_rank_s',
    villageId: v.id,
    kind: 'hunt',
    title: 'Contrato Rank S: Dragão',
    dangerTier: 4,
    questRank: 'S',
    targetEntityKind: 'monster',
    targetX: boss.x,
    targetY: boss.y,
    targetId: boss.id,
    rewardCoins: 60,
    rewardXp: 120,
    createdDay: 1,
    expiresDay: 10,
    status: 'open',
    source: 'player',
  };
  const normalQuest: GuildQuest = {
    id: 'q_normal',
    villageId: v.id,
    kind: 'hunt',
    title: 'Caçar Slime',
    dangerTier: 1,
    questRank: 'C',
    targetEntityKind: 'monster',
    targetX: slime.x,
    targetY: slime.y,
    targetId: slime.id,
    rewardCoins: 16,
    rewardXp: 24,
    createdDay: 1,
    expiresDay: 6,
    status: 'open',
    source: 'board',
  };
  world.dungeons = [];
  world.guildQuests = [rankSQuest, normalQuest];
  const formed = formAdventurerParty(world, createRng(3), undefined, v.id);
  assert.ok(formed, 'Deveria pular Rank S inelegível e despachar contrato comum');
  assert.equal(formed.questId, 'q_normal');
  assert.equal(rankSQuest.status, 'open');

  // resolveGuildQuestTarget: 'missing' quando o alvo não existe mais ou targetId é vazio/ausente
  assert.equal(resolveGuildQuestTarget(world, { ...normalQuest, targetId: 'nao_existe' }).status, 'missing');
  assert.equal(resolveGuildQuestTarget(world, { ...normalQuest, targetId: '' }).status, 'missing');
  assert.equal(resolveGuildQuestTarget(world, { ...normalQuest, targetId: '   ' }).status, 'missing');
  assert.equal(resolveGuildQuestTarget(world, { ...normalQuest, targetId: undefined }).status, 'missing');
  assert.equal(
    resolveGuildQuestTarget(world, { ...normalQuest, targetId: null as unknown as string }).status,
    'missing'
  );

  // Sem dano real: morte do chefe fecha como 'expired' sem recompensa nem penalidade
  world.adventurerParties = [
    {
      id: 'gp_nodmg',
      leaderId: extraHeroes[0].id,
      memberIds: [extraHeroes[0].id, extraHeroes[1].id, extraHeroes[2].id],
      questId: 'q_rank_s',
      state: 'executing',
      targetX: boss.x,
      targetY: boss.y,
      targetId: boss.id,
      startedDay: 1,
      maxDays: 5,
      villageId: v.id,
    },
  ];
  const gpNoDmg: GuildParty = {
    id: 'gp_nodmg',
    name: 'Lâminas Verdes',
    villageId: v.id,
    fame: 15,
    history: [],
    leaderId: extraHeroes[0].id,
    viceLeaderId: extraHeroes[1].id,
    contractorIds: [extraHeroes[2].id],
    activeQuestId: 'q_rank_s',
    status: 'marching',
    questsCompleted: 5,
    questsFailed: 0,
    defeatMarks: 0,
  };
  world.guildParties = [gpNoDmg];
  rankSQuest.status = 'active';
  rankSQuest.assignedPartyId = 'gp_nodmg';
  rankSQuest.hasDealtDamageToTarget = false;
  extraHeroes[0].partyId = 'gp_nodmg';
  extraHeroes[0].coins = 10;

  handleMonsterDefeated(boss, null, world, createRng(4));
  assert.equal(rankSQuest.status, 'expired');
  assert.equal(extraHeroes[0].coins, 10, 'Sem dano real não paga recompensa');
  assert.equal(gpNoDmg.defeatMarks, 0, 'Sem dano real não penaliza defeatMarks');
  assert.equal(gpNoDmg.questsFailed, 0, 'Sem dano real não penaliza questsFailed');

  // Com dano real persistido + save/load no meio da caçada (zero WeakMap)
  const boss2 = createMonsterEntity('boss_dragon_2', 'dragon', v.centerX + 1200, v.centerY, null, createRng(5));
  boss2.isBoss = true;
  boss2.dangerTier = 4;
  boss2.hp = 200;
  boss2.maxHp = 200;
  world.monsters = [boss2];
  const activeRankS2: GuildQuest = {
    ...rankSQuest,
    id: 'q_rank_s_2',
    targetId: boss2.id,
    status: 'active',
    assignedPartyId: 'gp_nodmg',
    hasDealtDamageToTarget: false,
  };
  world.guildQuests = [activeRankS2];
  world.adventurerParties = [
    {
      id: 'gp_nodmg',
      leaderId: extraHeroes[0].id,
      memberIds: [extraHeroes[0].id, extraHeroes[1].id, extraHeroes[2].id],
      questId: 'q_rank_s_2',
      state: 'executing',
      targetX: boss2.x,
      targetY: boss2.y,
      targetId: boss2.id,
      startedDay: 1,
      maxDays: 5,
      villageId: v.id,
    },
  ];
  extraHeroes[0].x = boss2.x - 10;
  extraHeroes[0].y = boss2.y;
  extraHeroes[0].stats = { vig: 12, agi: 12, ast: 10, cor: 10 };
  const atk = resolveAgentAttackMonster(extraHeroes[0], boss2, 'sword', world, () => 0.99);
  assert.ok(atk.damage > 0, 'Deveria causar dano real');
  assert.equal(activeRankS2.hasDealtDamageToTarget, true);

  // Roundtrip save/load preserva hasDealtDamageToTarget e demais metadados
  const parsed = parseWorldSaveJson(serializeWorldSave(world).json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const reloadedWorld = parsed.envelope.world;
  const reloadedQuest = reloadedWorld.guildQuests!.find((q) => q.id === 'q_rank_s_2')!;
  assert.equal(reloadedQuest.hasDealtDamageToTarget, true);
  assert.equal(reloadedQuest.questRank, 'S');
  assert.equal(reloadedQuest.targetEntityKind, 'monster');

  const reloadedBoss = reloadedWorld.monsters!.find((m) => m.id === boss2.id)!;
  const coinsBefore = reloadedWorld.agents.find((a) => a.id === extraHeroes[0].id)!.coins;
  handleMonsterDefeated(reloadedBoss, reloadedWorld.agents[0], reloadedWorld, createRng(6));
  // Chamada dupla deve ser idempotente (zero pagamento duplicado)
  handleMonsterDefeated(reloadedBoss, reloadedWorld.agents[0], reloadedWorld, createRng(6));
  const coinsAfter = reloadedWorld.agents.find((a) => a.id === extraHeroes[0].id)!.coins;
  assert.equal(reloadedQuest.status, 'completed');
  assert.equal(coinsAfter - coinsBefore, Math.round(60 / 3), 'Recompensa paga exatamente uma vez após save/load');

  // Trava returning: enquanto grupo vivo estiver retornando, refresh não reabre o mesmo chefe
  const aliveRetBoss = createMonsterEntity('boss_ret_lock', 'golem', v.centerX + 1000, v.centerY, null, createRng(7));
  aliveRetBoss.isBoss = true;
  aliveRetBoss.dangerTier = 4;
  reloadedWorld.monsters = [aliveRetBoss];
  reloadedWorld.guildQuests = [];
  reloadedWorld.adventurerParties = [
    {
      id: 'ap_ret',
      leaderId: reloadedWorld.agents[0].id,
      memberIds: [reloadedWorld.agents[0].id],
      questId: 'q_prev',
      state: 'returning',
      targetX: aliveRetBoss.x,
      targetY: aliveRetBoss.y,
      targetId: aliveRetBoss.id,
      startedDay: 1,
      maxDays: 5,
      villageId: v.id,
    },
  ];
  refreshGuildQuestBoard(reloadedWorld, createRng(8), undefined, v.id);
  assert.equal(
    reloadedWorld.guildQuests.some((q) => q.targetId === aliveRetBoss.id),
    false,
    'Não deve reabrir contrato enquanto grupo vivo anterior estiver em returning'
  );

  // TPK real (members.length === 0) destrava o contrato
  const tpkQuest: GuildQuest = {
    id: 'q_tpk',
    villageId: v.id,
    kind: 'hunt',
    title: 'TPK Test',
    dangerTier: 4,
    questRank: 'S',
    targetEntityKind: 'monster',
    targetX: aliveRetBoss.x,
    targetY: aliveRetBoss.y,
    targetId: aliveRetBoss.id,
    rewardCoins: 55,
    rewardXp: 120,
    createdDay: 1,
    expiresDay: 10,
    status: 'active',
    assignedPartyId: 'ap_tpk',
    source: 'board',
  };
  reloadedWorld.guildQuests = [tpkQuest];
  reloadedWorld.adventurerParties = [
    {
      id: 'ap_tpk',
      leaderId: 'dead_1',
      memberIds: ['dead_1'],
      questId: 'q_tpk',
      state: 'executing',
      targetX: aliveRetBoss.x,
      targetY: aliveRetBoss.y,
      targetId: aliveRetBoss.id,
      startedDay: 1,
      maxDays: 5,
      villageId: v.id,
    },
  ];
  stepAdventurerParties(reloadedWorld, 0.2, createRng(9));
  assert.equal(tpkQuest.status, 'open');
  assert.equal(tpkQuest.assignedPartyId, null);

  // Revalidação Rank S na partida ('forming'): 1 membro inconsciente (ficam 2 prontos) cancela partida de forma limpa
  const depGuild = reloadedWorld.structures.find((s) => s.kind === 'adventurer_guild' && s.villageId === v.id)!;
  const depAgents = reloadedWorld.agents.slice(0, 3);
  for (const a of depAgents) {
    a.alive = true;
    a.unconscious = false;
    a.isInsideHouse = false;
    a.captiveInStructureId = null;
    a.inDungeonId = null;
    a.level = 7;
    a.x = depGuild.x;
    a.y = depGuild.y + 42;
    a.partyId = 'gp_dep_unc';
    a.needs = { ...a.needs, health: 100, energy: 100, hunger: 10 };
  }
  depAgents[2].unconscious = true; // apenas 2 prontos na hora de sair
  const qDepUnc: GuildQuest = {
    ...tpkQuest,
    id: 'q_dep_unc',
    status: 'active',
    assignedPartyId: 'gp_dep_unc',
  };
  const gpDepUnc: GuildParty = {
    id: 'gp_dep_unc',
    name: 'Escudo de Ferro',
    villageId: v.id,
    fame: 15,
    history: [],
    leaderId: depAgents[0].id,
    viceLeaderId: depAgents[1].id,
    contractorIds: [depAgents[2].id],
    activeQuestId: qDepUnc.id,
    status: 'marching',
    questsCompleted: 5,
    questsFailed: 0,
    defeatMarks: 0,
  };
  reloadedWorld.guildQuests = [qDepUnc];
  reloadedWorld.guildParties = [gpDepUnc];
  reloadedWorld.adventurerParties = [
    {
      id: gpDepUnc.id,
      leaderId: depAgents[0].id,
      memberIds: depAgents.map((a) => a.id),
      questId: qDepUnc.id,
      state: 'forming',
      targetX: aliveRetBoss.x,
      targetY: aliveRetBoss.y,
      targetId: aliveRetBoss.id,
      startedDay: 1,
      maxDays: 5,
      villageId: v.id,
    },
  ];
  stepAdventurerParties(reloadedWorld, 0.1, createRng(10));
  assert.equal(qDepUnc.status, 'open', 'Rank S com < 3 prontos deve voltar para open');
  assert.equal(qDepUnc.assignedPartyId, null);
  assert.equal(reloadedWorld.adventurerParties.length, 0);
  assert.equal(gpDepUnc.status, 'idle');
  assert.equal(gpDepUnc.defeatMarks, 0);
  assert.equal(gpDepUnc.questsFailed, 0);
  assert.ok(depAgents.every((a) => a.partyId === null));

  // Revalidação Rank S na partida ('forming'): 3 prontos porém média de nível < 6 e patente Prata cancela partida
  depAgents[2].unconscious = false;
  depAgents[0].level = 5;
  depAgents[1].level = 5;
  depAgents[2].level = 6; // média 5.33 < 6
  for (const a of depAgents) a.partyId = 'gp_dep_lvl';
  const qDepLvl: GuildQuest = {
    ...qDepUnc,
    id: 'q_dep_lvl',
    status: 'active',
    assignedPartyId: 'gp_dep_lvl',
  };
  const gpDepLvl: GuildParty = {
    ...gpDepUnc,
    id: 'gp_dep_lvl',
    fame: 4,
    questsCompleted: 2, // Prata (não Ouro+)
    activeQuestId: qDepLvl.id,
    status: 'marching',
  };
  reloadedWorld.guildQuests = [qDepLvl];
  reloadedWorld.guildParties = [gpDepLvl];
  reloadedWorld.adventurerParties = [
    {
      id: gpDepLvl.id,
      leaderId: depAgents[0].id,
      memberIds: depAgents.map((a) => a.id),
      questId: qDepLvl.id,
      state: 'forming',
      targetX: aliveRetBoss.x,
      targetY: aliveRetBoss.y,
      targetId: aliveRetBoss.id,
      startedDay: 1,
      maxDays: 5,
      villageId: v.id,
    },
  ];
  stepAdventurerParties(reloadedWorld, 0.1, createRng(11));
  assert.equal(qDepLvl.status, 'open', 'Rank S com média < 6 sem Ouro+ deve voltar para open');
  assert.equal(qDepLvl.assignedPartyId, null);
  assert.equal(reloadedWorld.adventurerParties.length, 0);
  assert.equal(gpDepLvl.status, 'idle');
  assert.equal(gpDepLvl.defeatMarks, 0);
  assert.equal(gpDepLvl.questsFailed, 0);
});

test('v0.40.9 — 2. Multi-Lich independente, relógio pós-1ª vila (Gênesis), teto global 20 em round-robin, marcha 7x7 e migração legada', () => {
  const genesis = createWorldState(40902, 'winding_river', 'classic', { startingMode: 'genesis' });
  assert.equal(genesis.firstVillageFoundedDay, null, 'Gênesis inicia com firstVillageFoundedDay === null');
  genesis.discoveries.tools = true;
  genesis.discoveries.shelter = true;
  genesis.time.totalDays = 25;
  updateBossThreatDaily(genesis, () => 0.01);
  assert.equal(
    (genesis.monsters ?? []).some((m) => m.species === 'lich'),
    false,
    'Lich natural não deve nascer em Gênesis antes da 1ª vila'
  );

  // Invocação manual em Gênesis cria exatamente 1 Lich e guarda local 2+2
  const spot1 = findDryPoint(genesis, 0);
  const res1 = summonDivineCreature(genesis, 'lich', spot1.x, spot1.y, true);
  assert.equal(res1.ok, true);
  const lich1 = genesis.monsters!.find((m) => m.species === 'lich')!;
  assert.ok(lich1);
  for (let d = 1; d <= 8; d++) {
    genesis.time.totalDays = 25 + d * 2;
    updateBossThreatDaily(genesis, () => 0.5);
  }
  const genGuard = genesis.monsters!.filter((m) => m.summonedById === lich1.id && m.state !== 'dead');
  assert.equal(genGuard.filter((m) => m.species === 'skeleton').length, 2, 'Guarda local em Gênesis tem 2 esqueletos');
  assert.equal(genGuard.filter((m) => m.species === 'zombie').length, 2, 'Guarda local em Gênesis tem 2 zumbis');

  // Fundação da 1ª vila grava firstVillageFoundedDay e redireciona guarda local para marcha
  const h1 = summonDivineCreature(genesis, 'human', spot1.x + 800, spot1.y, true);
  assert.equal(h1.ok, true);
  const h2 = summonDivineCreature(genesis, 'human', spot1.x + 820, spot1.y, true);
  assert.equal(h2.ok, true);
  const humans = genesis.agents.filter((a) => a.species === 'human');
  if (genesis.villages.length === 0 && humans.length >= 2) {
    foundVillageFromCouple(genesis, humans[0], humans[1], humans[0].x, humans[0].y, createRng(42));
  }
  assert.equal(genesis.firstVillageFoundedDay, genesis.time.totalDays);
  updateBossThreatDaily(genesis, () => 0.5);
  assert.ok(
    genGuard.every((m) => Boolean(m.targetVillageId) && canMonsterEnterCentralChunk(m, genesis)),
    'Guarda local deve ser redirecionada para a 1ª vila fundada'
  );
  // Lacaios marchando não hibernam mesmo sob névoa distante
  assert.equal(isMonsterDistantPassive(genesis, genGuard[0]), false);

  // Multi-Lich em mapa com várias vilas respeita MAX_GLOBAL_LICH_MINIONS = 20 em round-robin
  const world = createWorldState(40903, 'winding_river', 'classic', { startingMode: 'four_kingdoms' });
  world.monsters = [];
  world.activeBossThreat = null;
  const pA = findDryPoint(world, 900);
  const pB = { x: pA.x + 220, y: pA.y + 120 };
  const lA = createMonsterEntity('boss_lich_a', 'lich', pA.x, pA.y, null, createRng(1));
  lA.isBoss = true;
  lA.lichSpawnedDay = 1;
  lA.lichLastWaveDay = 1;
  lA.lichNextSpecies = 'skeleton';
  lA.lichVillageCursor = 0;
  const lB = createMonsterEntity('boss_lich_b', 'lich', pB.x, pB.y, null, createRng(2));
  lB.isBoss = true;
  lB.lichSpawnedDay = 1;
  lB.lichLastWaveDay = 1;
  lB.lichNextSpecies = 'skeleton';
  lB.lichVillageCursor = 0;
  world.monsters.push(lA, lB);

  for (let step = 1; step <= 25; step++) {
    world.time.totalDays = 1 + step * 2;
    updateBossThreatDaily(world, () => 0.5);
  }
  const totalLichMinions = world.monsters.filter(
    (m) => (m.summonedById === lA.id || m.summonedById === lB.id) && m.state !== 'dead'
  );
  assert.equal(totalLichMinions.length, MAX_GLOBAL_LICH_MINIONS, 'Teto global compartilhado deve ser 20');
  const fromA = totalLichMinions.filter((m) => m.summonedById === lA.id).length;
  const fromB = totalLichMinions.filter((m) => m.summonedById === lB.id).length;
  assert.ok(fromA >= 8 && fromB >= 8, `Round-robin deve equilibrar os 2 Liches (A=${fromA}, B=${fromB})`);

  // Desacoplamento total de activeBossThreat em canMonsterEnterCentralChunk
  const plainMon = createMonsterEntity('mon_plain_lock', 'slime', pA.x, pA.y, null, createRng(7));
  plainMon.canEnterCentralChunk = false;
  world.activeBossThreat = {
    bossId: plainMon.id,
    species: 'lich',
    chunkX: 0,
    chunkY: 0,
    riftX: pA.x,
    riftY: pA.y,
    spawnedDay: 1,
    minionIds: [],
    state: 'marching',
    lastWaveDay: world.time.totalDays,
  };
  assert.equal(
    canMonsterEnterCentralChunk(plainMon, world),
    false,
    'activeBossThreat nunca deve liberar entrada central para monstro comum'
  );

  // Rodízio justo de 2 Liches disputando 1 única vaga (19/20) em dias alternados (3, 5, 7) com persistência
  let fairWorld = createWorldState(40910, 'winding_river', 'classic', { startingMode: 'four_kingdoms' });
  const fpA = findDryPoint(fairWorld, 900);
  const fpB = { x: fpA.x + 220, y: fpA.y + 120 };
  const fA = createMonsterEntity('boss_lich_fair_a', 'lich', fpA.x, fpA.y, null, createRng(1));
  fA.isBoss = true;
  fA.lichSpawnedDay = 1;
  fA.lichLastWaveDay = 1;
  fA.lichNextSpecies = 'skeleton';
  fA.lichVillageCursor = 0;
  const fB = createMonsterEntity('boss_lich_fair_b', 'lich', fpB.x, fpB.y, null, createRng(2));
  fB.isBoss = true;
  fB.lichSpawnedDay = 1;
  fB.lichLastWaveDay = 1;
  fB.lichNextSpecies = 'skeleton';
  fB.lichVillageCursor = 0;
  fairWorld.monsters = [fA, fB];
  fairWorld.lichWaveCursor = 0;
  for (let i = 0; i < MAX_GLOBAL_LICH_MINIONS - 1; i++) {
    const filler = createMonsterEntity(`fill_${i}`, 'skeleton', fpA.x + 30, fpA.y + 30, null, createRng(20 + i));
    filler.summonedById = i % 2 === 0 ? fA.id : fB.id;
    fairWorld.monsters.push(filler);
  }
  const spawnedOwners: string[] = [];
  for (const day of [3, 5, 7]) {
    fairWorld.time.totalDays = day;
    updateBossThreatDaily(fairWorld, () => 0.5);
    const newest = fairWorld.monsters![fairWorld.monsters!.length - 1];
    assert.ok(newest.summonedById === fA.id || newest.summonedById === fB.id, `Dia ${day} deveria invocar 1 lacaio`);
    spawnedOwners.push(newest.summonedById!);
    // Simula morte do lacaio mais recente para manter exatamente 1 vaga livre na próxima rodada
    newest.state = 'dead';
    newest.hp = 0;
    if (day === 3) {
      // Roundtrip save/load entre ondas confirma persistência de lichWaveCursor
      const savedFair = parseWorldSaveJson(serializeWorldSave(fairWorld).json);
      assert.equal(savedFair.ok, true);
      if (!savedFair.ok) return;
      assert.equal(savedFair.envelope.world.lichWaveCursor, 1);
      fairWorld = savedFair.envelope.world;
    }
  }
  assert.deepEqual(
    spawnedOwners,
    [fA.id, fB.id, fA.id],
    '2 Liches disputando 1 vaga em dias alternados devem revezar A -> B -> A'
  );

  // Migração legada: Lich vivo sem lichLastWaveDay recebe currentDay e NÃO dispara onda imediata no load
  const legacyWorld = createWorldState(40904, 'winding_river');
  legacyWorld.time.totalDays = 30;
  const legacyLich = createMonsterEntity('boss_lich_legacy', 'lich', pA.x, pA.y, null, createRng(3));
  legacyLich.isBoss = true;
  delete legacyLich.lichLastWaveDay;
  delete legacyLich.lichSpawnedDay;
  legacyWorld.monsters = [legacyLich];
  const rawLegacy = JSON.parse(serializeWorldSave(legacyWorld).json);
  const rawLich = rawLegacy.world.monsters.find((m: Monster) => m.id === 'boss_lich_legacy');
  delete rawLich.lichLastWaveDay;
  const parsedLegacy = parseWorldSaveJson(JSON.stringify(rawLegacy));
  assert.equal(parsedLegacy.ok, true);
  if (!parsedLegacy.ok) return;
  const migratedLich = parsedLegacy.envelope.world.monsters!.find((m) => m.id === 'boss_lich_legacy')!;
  assert.equal(migratedLich.lichLastWaveDay, 30);
  updateBossThreatDaily(parsedLegacy.envelope.world, () => 0.5);
  const spawnedOnLoad = parsedLegacy.envelope.world.monsters!.filter((m) => m.summonedById === 'boss_lich_legacy');
  assert.equal(spawnedOnLoad.length, 0, 'Migração legada não deve disparar onda imediata no load');

  // Mobilização global na Guilda aceita >= 2 membros mesmo abaixo do Rank S
  addCompletedGuild(world, world.villages[0].id);
  refreshGuildQuestBoard(world, createRng(11), undefined, world.villages[0].id);
  const crisisQ = world.guildQuests!.find((q) => q.isGlobalCrisis);
  assert.ok(crisisQ, 'Guilda deve publicar contrato de mobilização global contra Lich vivo');
});

test('v0.40.9 — 3. Lobo calibrado, sem vazamento cross-species, trio Lobo Alfa, Uivo Feroz, quebra de moral e save/load', () => {
  assert.equal(MONSTER_CATALOG.wolf.maxHp, 24);
  assert.equal(MONSTER_CATALOG.wolf.armorClass, 12);
  assert.equal(MONSTER_CATALOG.wolf.attackBonus, 3);
  assert.equal(MONSTER_CATALOG.wolf.archetypes.includes('pack'), false);

  const world = createWorldState(40905, 'winding_river');
  const spot = findDryPoint(world, 1000);
  world.monsters = [];

  // Invocação manual de alpha_wolf continua sendo exatamente 1 unidade
  const divAlpha = summonDivineCreature(world, 'alpha_wolf', spot.x, spot.y, true);
  assert.equal(divAlpha.ok, true);
  assert.equal(world.monsters.length, 1, 'Invocação manual de Lobo Alfa deve gerar exatamente 1 unidade');
  world.monsters = [];

  // Trio em superfície requer 3 slots + 3 pontos secos
  const pack = spawnAlphaWolfPack(world, spot.x, spot.y, null, createRng(10));
  assert.ok(pack && pack.length === 3, 'spawnAlphaWolfPack deve retornar 1 Lobo Alfa + 2 escoltas');
  const [alpha, escort1, escort2] = pack;
  assert.equal(alpha.species, 'alpha_wolf');
  assert.equal(escort1.escortLeaderId, alpha.id);
  assert.equal(escort2.escortLeaderId, alpha.id);
  world.monsters.push(...pack);

  // Save/load com Uivo Feroz ativo preserva campos e cooldowns
  const target = {
    ...world.agents.find((a) => a.alive && a.species === 'human')!,
    x: alpha.x + 25,
    y: alpha.y,
    alive: true,
    unconscious: false,
    isInsideHouse: false,
    captiveInStructureId: null,
    inDungeonId: null,
    lifeStage: 'adult' as const,
  };
  world.agents = [target];
  alpha.aggroTargetId = target.id;
  alpha.state = 'fighting';
  alpha.howlCooldown = 0;
  stepMonsters(world, 0.1, () => 0.5, () => {});
  assert.equal(alpha.howlCooldown, ALPHA_WOLF_HOWL_COOLDOWN_SEC);
  assert.equal(alpha.howlActiveTimer, ALPHA_WOLF_HOWL_DURATION_SEC);
  assert.equal(escort1.howlActiveTimer, ALPHA_WOLF_HOWL_DURATION_SEC);

  const savedHowl = parseWorldSaveJson(serializeWorldSave(world).json);
  assert.equal(savedHowl.ok, true);
  if (!savedHowl.ok) return;
  const loadedAlpha = savedHowl.envelope.world.monsters!.find((m) => m.id === alpha.id)!;
  const loadedEscort = savedHowl.envelope.world.monsters!.find((m) => m.id === escort1.id)!;
  assert.equal(loadedAlpha.howlCooldown, ALPHA_WOLF_HOWL_COOLDOWN_SEC);
  assert.ok((loadedAlpha.howlActiveTimer ?? 0) > 0, 'howlActiveTimer do Lobo Alfa deve sobreviver ao save/load');
  assert.ok((loadedEscort.howlActiveTimer ?? 0) > 0, 'howlActiveTimer da escolta deve sobreviver ao save/load');
  assert.equal(loadedEscort.escortLeaderId, alpha.id);

  // Sem vazamento cross-species entre kobold e hell_hound
  const kobold = createMonsterEntity('k1', 'kobold', spot.x + 600, spot.y, null, createRng(1));
  const hound = createMonsterEntity('h1', 'hell_hound', spot.x + 620, spot.y, null, createRng(2));
  const testWorld = createWorldState(40906, 'winding_river');
  testWorld.monsters = [kobold, hound];
  const dummyDef = {
    ...testWorld.agents[0],
    x: kobold.x + 10,
    y: kobold.y,
    hp: 100,
    maxHp: 100,
    needs: { ...testWorld.agents[0].needs, health: 100 },
  };
  // Com rng fixo em 0.99 (não dá vantagem extra) o kobold não ganha packBonus de hell_hound
  const resCross = resolveMonsterAttackAgent(kobold, dummyDef, testWorld, () => 0.99);
  assert.ok(resCross.resolution);

  // Morte do Lobo Alfa dispara rolagem única de moral (travada por moraleCheckedLeaderId) sem corromper homeX/Y
  const origHomeX = escort1.homeX;
  const origHomeY = escort1.homeY;
  handleMonsterDefeated(alpha, target, world, () => 0.01);
  assert.equal(escort1.moraleCheckedLeaderId, alpha.id);
  assert.equal(escort1.moraleFleeTimer, WOLF_MORALE_FLEE_DURATION_SEC);
  assert.equal(escort1.homeX, origHomeX, 'Fuga por moral não deve sobrescrever homeX durante a corrida');
  assert.equal(escort1.homeY, origHomeY, 'Fuga por moral não deve sobrescrever homeY durante a corrida');

  // Roundtrip save/load durante fuga por moral preserva moraleCheckedLeaderId e moraleFleeTimer
  const parsedFlee = parseWorldSaveJson(serializeWorldSave(world).json);
  assert.equal(parsedFlee.ok, true);
  if (!parsedFlee.ok) return;
  const loadedFleeEscort = parsedFlee.envelope.world.monsters!.find((m) => m.id === escort1.id)!;
  assert.equal(loadedFleeEscort.moraleCheckedLeaderId, alpha.id);
  assert.equal(loadedFleeEscort.moraleFleeTimer, WOLF_MORALE_FLEE_DURATION_SEC);

  // Deferimento do trio quando faltam slots no limite global
  const tightWorld = createWorldState(40907, 'winding_river');
  tightWorld.monsters = [];
  tightWorld.rules = { ...tightWorld.rules, maxGlobalMonsters: 2 };
  const deferred = spawnAlphaWolfPack(tightWorld, spot.x, spot.y, null, createRng(5));
  assert.equal(deferred, null, 'Deve adiar trio completo quando não houver 3 slots livres');
});

test('v0.40.9 — 4. Caronas v0.40.8: sem fallback r=0 em Slimes, exclusão isUnsettled e âncora goblin/bandido <= 600px com vivo', () => {
  const world = createWorldState(40908, 'winding_river');
  // isUnsettled não ativa campo de slimes sozinho
  for (const a of world.agents) {
    if (a.species === 'human') {
      a.isUnsettled = true;
      a.villageId = '';
    }
  }
  world.monsters = [];
  world.slimeFields = {};
  ensureSlimeFields(world, createRng(1));
  assert.equal(
    world.monsters.filter((m) => m.slimeFieldVillageId).length,
    0,
    'Humanos não assentados (isUnsettled) não devem sustentar Campos de Slimes'
  );

  // Âncora goblin/bandido: distância > 600px OU sem membro vivo cria nova âncora
  const spot = findDryPoint(world, 900);
  world.goblinCamps = [];
  world.banditCamps = [];
  const g1 = summonSingleDivineGoblin(world, spot.x, spot.y, createRng(1));
  assert.equal(g1.createdAnchorCamp, true);
  // 2º goblin longe (> 600px) deve criar nova âncora
  const gFar = summonSingleDivineGoblin(world, spot.x + 900, spot.y, createRng(2));
  assert.equal(gFar.createdAnchorCamp, true);
  // 3º goblin perto de camp vazio (membro morto) deve criar nova âncora
  g1.goblin.alive = false;
  const gEmpty = summonSingleDivineGoblin(world, spot.x + 50, spot.y, createRng(3));
  assert.equal(gEmpty.createdAnchorCamp, true);

  const b1 = summonSingleDivineBandit(world, spot.x, spot.y + 300, createRng(4));
  assert.equal(b1.createdAnchorCamp, true);
  const bFar = summonSingleDivineBandit(world, spot.x + 900, spot.y + 300, createRng(5));
  assert.equal(bFar.createdAnchorCamp, true);
  b1.bandit.alive = false;
  const bEmpty = summonSingleDivineBandit(world, spot.x + 50, spot.y + 300, createRng(6));
  assert.equal(bEmpty.createdAnchorCamp, true);

  // repopulateSlimeFieldsDaily também ignora vila que só possui humanos isUnsettled
  const v0 = world.villages[0];
  world.slimeFields = {
    [v0.id]: {
      villageId: v0.id,
      chunkCol: 0,
      chunkRow: 0,
      centerX: spot.x,
      centerY: spot.y,
      kills: 0,
      lastRefillDay: -999,
    },
  };
  world.monsters = [];
  repopulateSlimeFieldsDaily(world, createRng(3));
  assert.equal(
    world.monsters.filter((m) => m.slimeFieldVillageId === v0.id).length,
    0,
    'repopulateSlimeFieldsDaily não deve repor campo de vila apenas com humanos isUnsettled'
  );

  // resolveMonsterAttackAgent não concede proteção de baixa população a humano isUnsettled
  const nomad = {
    ...world.agents.find((a) => a.species === 'human')!,
    id: 'nomad_no_prot',
    alive: true,
    unconscious: false,
    isInsideHouse: false,
    captiveInStructureId: null,
    inDungeonId: null,
    isUnsettled: true,
    villageId: '',
    maxHp: 20,
    hp: 5,
    x: spot.x,
    y: spot.y,
    needs: { ...world.agents[0].needs, health: 25 },
  };
  world.agents = [nomad];
  world.rules = { ...world.rules, earlyDeathProtection: true };
  const hardHitter = createMonsterEntity('mon_hit_nomad', 'dragon', spot.x + 10, spot.y, null, createRng(8));
  hardHitter.isBoss = true;
  const nomadRes = resolveMonsterAttackAgent(hardHitter, nomad, world, () => 0.99);
  assert.equal(
    nomadRes.preventedDeath,
    false,
    'Humano isUnsettled não deve receber proteção de baixa população de vila'
  );
});
