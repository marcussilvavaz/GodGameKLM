import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorldState,
  findSafeWildCampSpot,
  isPointInWilderness,
  pickCampfireSlot,
  pickSocialHangoutSlot,
  stepWorld,
} from './engine';
import { createRng } from './mapGenerator';
import { getStructureFootprintRadius } from './placement';
import { formAdventurerParty, stepAdventurerParties } from './guild';
import { createMonsterEntity } from './monsters';

test('v0.35.8 (1): barraca respeita raio de vilas secundárias, evita estruturas/lavouras e agente dormindo não desliza', () => {
  const world = createWorldState(4242);
  const rng = createRng(4242);
  const mainVillage = world.villages[0];

  // Vila secundária fora do chunk central NÃO é considerada wilderness dentro de 420px
  const secX = mainVillage.centerX + 2600;
  const secY = mainVillage.centerY + 400;
  world.villages.push({
    ...mainVillage,
    id: 'vil_sec',
    name: 'Vila Nova',
    centerX: secX,
    centerY: secY,
  });
  assert.equal(isPointInWilderness(world, secX + 120, secY + 40), false);
  assert.equal(isPointInWilderness(world, secX + 520, secY), true);

  // findSafeWildCampSpot não posiciona barraca em cima da Torre de Vigia, casa ou lavoura
  const towerX = secX + 600;
  const towerY = secY + 200;
  world.structures.push({
    id: 'str_tower_test',
    villageId: 'vil_sec',
    kind: 'watchtower_wood',
    name: 'Torre de Vigia',
    x: towerX,
    y: towerY,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    buildProgress: 100,
    complete: true,
    roofColor: '#7a5a3a',
    woodTone: '#8a6642',
    variant: 0,
  });
  world.farmPlots.push({
    id: 'farm_test_camp',
    villageId: 'vil_sec',
    x: towerX + 120,
    y: towerY,
    width: 96,
    height: 54,
    stage: 'growing',
    growth: 50,
    tended: 80,
    cropKind: 'wheat',
  });

  const spot = findSafeWildCampSpot(world, towerX, towerY, rng);
  assert.ok(spot, 'deve encontrar ponto limpo nos anéis de busca');
  const towerMinDist = getStructureFootprintRadius('watchtower_wood') + 36;
  const farmMinDist = getStructureFootprintRadius('farm_plot') + 36;
  assert.ok(
    Math.hypot(spot.x - towerX, spot.y - towerY) >= towerMinDist,
    'barraca deve manter folga mínima da Torre de Vigia'
  );
  assert.ok(
    Math.hypot(spot.x - (towerX + 120), spot.y - towerY) >= farmMinDist,
    'barraca deve manter folga mínima da lavoura'
  );

  // Agente dormindo sem barraca próximo a outro agente e dentro da elipse da fogueira não deve deslizar
  const campfire = {
    id: 'str_cf_test',
    villageId: mainVillage.id,
    kind: 'campfire' as const,
    name: 'Fogueira',
    x: mainVillage.centerX,
    y: mainVillage.centerY,
    level: 1 as const,
    targetLevel: 1 as const,
    upgrading: false,
    capacity: 0,
    buildProgress: 100,
    complete: true,
    roofColor: '#000',
    woodTone: '#000',
    variant: 0,
  };
  world.structures.push(campfire);
  const sleeper = world.agents[0];
  const passer = world.agents[1];
  sleeper.alive = true;
  sleeper.isInsideHouse = false;
  sleeper.activeCamp = null;
  sleeper.action = 'resting';
  sleeper.targetPos = null;
  sleeper.x = campfire.x + 4;
  sleeper.y = campfire.y + 2;
  sleeper.needs.energy = 20;
  sleeper.needs.hunger = 10;

  passer.alive = true;
  passer.isInsideHouse = false;
  passer.activeCamp = null;
  passer.action = 'socializing';
  passer.targetPos = null;
  passer.x = sleeper.x + 5;
  passer.y = sleeper.y;
  passer.actionTimer = 5;

  const beforeX = sleeper.x;
  const beforeY = sleeper.y;
  stepWorld(world, 0.25);
  assert.equal(sleeper.x, beforeX, 'agente dormindo não deve ser empurrado no eixo X');
  assert.equal(sleeper.y, beforeY, 'agente dormindo não deve ser empurrado no eixo Y');
});

test('v0.35.8 (2): clear_dungeon fura fila de macro/auto, ignora monstro errante no portal, conclui covil raso e ganha +1 dia em 5x5', () => {
  const world = createWorldState(5151);
  const rng = createRng(5151);
  const village = world.villages[0];
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;

  // Expande largura simulada para 5x5 (> 7200)
  world.map.width = 12000;
  world.map.height = 8000;

  world.structures.push({
    id: 'str_guild_test',
    villageId: village.id,
    kind: 'adventurer_guild',
    name: 'Guilda dos Aventureiros',
    x: village.centerX + 200,
    y: village.centerY,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    buildProgress: 100,
    complete: true,
    roofColor: '#6b4d32',
    woodTone: '#8a6642',
    variant: 0,
  });

  // Garante adultos saudáveis suficientes (localSpare >= 2)
  for (let i = 0; i < 4; i++) {
    const a = world.agents[i];
    a.alive = true;
    a.species = 'human';
    a.villageId = village.id;
    a.lifeStage = 'adult';
    a.age = 24;
    a.needs.health = 95;
    a.needs.energy = 95;
    a.needs.hunger = 10;
    a.unconscious = false;
    a.isInsideHouse = false;
    a.partyId = null;
  }

  const portal = {
    id: 'dng_portal_test',
    name: 'Toca das Aranhas',
    kind: 'cave' as const,
    biomeTheme: 'whispering_woods' as const,
    x: village.centerX + 600,
    y: village.centerY + 400,
    chunkKey: '2,2',
    chunkCol: 2,
    chunkRow: 2,
    guardianSpecies: 'spider' as const,
    guardianCount: 0,
    dangerTier: 2 as const,
    state: 'active' as const,
    clearedDay: null,
    respawnAfterDays: 18,
    isBossLair: false,
    theme: 'spider_den' as const,
    isInfinitePortal: true,
    activeRunId: null,
    chest: { x: village.centerX + 600, y: village.centerY + 400, opened: false, coins: 0, relic: null, specialItem: null },
  };
  world.dungeons = [portal];
  world.monsters = [
    // Monstro errante SEM dungeonId perto do portal não pode bloquear entrada
    createMonsterEntity('mon_roamer', 'wolf', portal.x + 60, portal.y + 40, null, rng),
  ];

  world.guildQuests = [
    {
      id: 'q_macro',
      villageId: village.id,
      kind: 'mining',
      title: 'Diretriz Macro',
      dangerTier: 1,
      targetX: village.centerX + 500,
      targetY: village.centerY,
      rewardCoins: 10,
      rewardXp: 20,
      createdDay: world.time.totalDays,
      expiresDay: world.time.totalDays + 5,
      status: 'open',
      source: 'macro',
    },
    {
      id: 'q_dungeon',
      villageId: village.id,
      kind: 'clear_dungeon',
      title: 'Purgar Toca das Aranhas',
      dangerTier: 2,
      targetX: portal.x,
      targetY: portal.y,
      targetId: portal.id,
      targetDungeonId: portal.id,
      rewardCoins: 24,
      rewardXp: 50,
      createdDay: world.time.totalDays,
      expiresDay: world.time.totalDays + 6,
      status: 'open',
      source: 'board',
    },
  ];

  const party = formAdventurerParty(world, rng, undefined, village.id);
  assert.ok(party, 'deve formar grupo para a masmorra');
  assert.equal(party.questId, 'q_dungeon', 'clear_dungeon deve ter prioridade sobre macro/auto');
  assert.equal(party.maxDays, 3, 'mapa 5x5 deve conceder +1 dia de folga (2 -> 3)');

  // v0.37.1: grupos iniciam em reunião universal ('forming') antes da marcha/execução
  assert.equal(party.state, 'forming', 'deve iniciar reunindo na Guilda');
  party.state = 'executing';

  // Coloca os membros na entrada do portal e confirma entrada mesmo com monstro errante sem dungeonId
  for (const id of party.memberIds) {
    const m = world.agents.find((a) => a.id === id)!;
    m.x = portal.x + 20;
    m.y = portal.y + 10;
  }
  stepAdventurerParties(world, 0.2, rng);
  assert.ok(
    (world.dungeonRuns?.length ?? 0) >= 1,
    'errante sem dungeonId não deve bloquear entrada no portal infinito'
  );

  // Covil raso (!isInfinitePortal) sem guardiões deve concluir e virar 'cleared'
  const shallowDen = {
    ...portal,
    id: 'dng_shallow_test',
    name: 'Toca da Matilha',
    isInfinitePortal: false,
    dangerTier: 1 as const,
    activeRunId: null,
  };
  world.dungeons!.push(shallowDen);
  world.monsters = [];
  const lead = world.agents[0];
  lead.inDungeonId = null;
  lead.partyId = 'gp_shallow';
  lead.x = shallowDen.x + 30;
  lead.y = shallowDen.y + 20;
  world.guildQuests.push({
    id: 'q_shallow',
    villageId: village.id,
    kind: 'clear_dungeon',
    title: 'Purgar Toca da Matilha',
    dangerTier: 1,
    targetX: shallowDen.x,
    targetY: shallowDen.y,
    targetId: shallowDen.id,
    targetDungeonId: shallowDen.id,
    rewardCoins: 18,
    rewardXp: 40,
    createdDay: world.time.totalDays,
    expiresDay: world.time.totalDays + 6,
    status: 'active',
    source: 'board',
  });
  world.adventurerParties = [
    {
      id: 'gp_shallow',
      villageId: village.id,
      leaderId: lead.id,
      memberIds: [lead.id],
      questId: 'q_shallow',
      state: 'executing',
      targetX: shallowDen.x,
      targetY: shallowDen.y,
      targetId: shallowDen.id,
      startedDay: world.time.totalDays,
      maxDays: 3,
      carryingUnconsciousId: null,
    },
  ];

  stepAdventurerParties(world, 0.2, rng);
  assert.equal(shallowDen.state, 'cleared', 'covil raso sem guardiões deve concluir como cleared');
  assert.equal(
    world.guildQuests.find((q) => q.id === 'q_shallow')?.status,
    'completed',
    'contrato de covil raso deve ser marcado completed'
  );
});

test('v0.35.8 (3): pickSocialHangoutSlot espalha excedente fora da fogueira lotada e pickCampfireSlot usa 2º anel', () => {
  const world = createWorldState(6060);
  const rng = createRng(6060);
  const village = world.villages[0];
  const campfire = {
    id: 'str_cf_crowd',
    villageId: village.id,
    kind: 'campfire' as const,
    name: 'Fogueira',
    x: village.centerX,
    y: village.centerY,
    level: 1 as const,
    targetLevel: 1 as const,
    upgrading: false,
    capacity: 0,
    buildProgress: 100,
    complete: true,
    roofColor: '#000',
    woodTone: '#000',
    variant: 0,
  };
  const well = {
    ...campfire,
    id: 'str_well_crowd',
    kind: 'water_well' as const,
    name: 'Poço',
    x: village.centerX + 180,
    y: village.centerY - 40,
  };
  const market = {
    ...campfire,
    id: 'str_mkt_crowd',
    kind: 'market_stall' as const,
    name: 'Mercado',
    x: village.centerX - 180,
    y: village.centerY + 40,
  };
  world.structures.push(campfire, well, market);

  // Lota a fogueira com 8 moradores ocupando o anel interno
  const baseAgent = world.agents[0];
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + 0.28;
    const x = campfire.x + Math.cos(ang) * 60;
    const y = campfire.y + Math.sin(ang) * 42;
    world.agents.push({
      ...baseAgent,
      id: `crowd_${i}`,
      x,
      y,
      targetPos: { x, y },
      alive: true,
      isInsideHouse: false,
      inDungeonId: null,
    });
  }

  const extra = { ...baseAgent, id: 'extra_villager', x: campfire.x + 80, y: campfire.y + 80 };
  const outer = pickCampfireSlot(world, village, campfire, extra);
  const normInner = Math.hypot((outer.x - campfire.x) / 60, (outer.y - campfire.y) / 42);
  assert.ok(normInner > 1.25, `quando anel interno está cheio, pickCampfireSlot deve usar 2º anel (norm=${normInner.toFixed(2)})`);

  const hangout = pickSocialHangoutSlot(world, village, campfire, extra, rng);
  assert.ok(
    hangout.targetId === well.id || hangout.targetId === market.id,
    `fogueira lotada deve espalhar para poço/mercado (recebido: ${hangout.targetId})`
  );
});
