import test from 'node:test';
import assert from 'node:assert/strict';
import type { Agent, Monster, Structure, Village, WorldState } from '../types/world';
import { createWorldState } from './engine';
import { createRng } from './mapGenerator';
import {
  CARAVAN_FOG_MAP_BASE_PRICE,
  buildCaravanRoute,
  getCaravanCooldownDays,
  getCaravanTargetVillage,
  sellSurplusToCaravan,
  spawnMerchantCaravan,
  stepMerchantCaravan,
  tradeVillageWithCaravan,
  tryTriggerCaravanAmbush,
} from './caravan';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';

function makeTestVillage(
  id: string,
  name: string,
  centerX: number,
  centerY: number,
  race: Village['race'] = 'human'
): Village {
  return {
    id,
    name,
    centerX,
    centerY,
    food: 60,
    wood: 40,
    pelts: 1,
    materials: {},
    nextHouseNumber: 1,
    race,
    settlementOrigin: 'racial',
    foundedYear: 1,
    foundedDay: 1,
    claimedChunks: ['0,0'],
    council: {
      chiefAgentId: null,
      marshalAgentId: null,
      treasurerAgentId: null,
      chiefClanId: null,
      nextElectionYear: 2,
      rulingFocus: 'balanced',
    },
  };
}

function addHumanResident(world: WorldState, village: Village, id: string, coins = 0, loot = 0): Agent {
  const base = structuredClone(world.agents.find((a) => a.species === 'human')!);
  base.id = id;
  base.name = `Morador ${id}`;
  base.alive = true;
  base.species = 'human';
  base.lifeStage = 'adult';
  base.age = 24;
  base.villageId = village.id;
  base.race = village.race ?? 'human';
  base.x = village.centerX + 20;
  base.y = village.centerY + 20;
  base.coins = coins;
  base.bag = {
    hasCampTent: false,
    travelRations: 0,
    dungeonLoot: loot,
    spareRelic: null,
    materials: {},
  };
  world.agents.push(base);
  return base;
}

function addCompletedStructure(
  world: WorldState,
  kind: Structure['kind'],
  village: Village,
  id: string,
  offsetX = 40,
  offsetY = 30
): Structure {
  const st: Structure = {
    id,
    kind,
    name: `${kind}_${village.id}`,
    x: village.centerX + offsetX,
    y: village.centerY + offsetY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#8B4513',
    woodTone: '#A67B5B',
    variant: 0,
    villageId: village.id,
    stallCoins: kind === 'market_stall' ? 200 : undefined,
    stallPelts: 0,
    stallFood: 0,
    stallTents: 0,
    medicineStock: kind === 'herbalist_hut' ? 0 : undefined,
  };
  world.structures.push(st);
  return st;
}

function makeTestMonster(id: string, x: number, y: number, dangerTier: 1 | 2 | 3, isBoss = false): Monster {
  return {
    id,
    species: dangerTier >= 3 ? 'skeleton_knight' : 'slime',
    name: dangerTier >= 3 ? 'Cavaleiro Esqueleto' : 'Slime',
    isBoss,
    dangerTier,
    dungeonId: null,
    homeX: x,
    homeY: y,
    leashRadius: 240,
    x,
    y,
    vx: 0,
    vy: 0,
    facing: 1,
    walkPhase: 0,
    state: 'idle',
    stateTimer: 0,
    targetPos: null,
    aggroTargetId: null,
    stats: { vig: 4, agi: 4, ast: 2, cor: 3 },
    hp: 40,
    maxHp: 40,
    armorClass: 12,
    attackBonus: 3,
    damageDie: 6,
    damageBonus: 1,
    attackCooldownMax: 1.5,
    combatCooldown: 0,
    attackAnimTimer: 0,
    hitAnimTimer: 0,
    attackCount: 0,
    regenTimer: 0,
    fireSuppressedTimer: 0,
    fadeTimer: 0,
  };
}

function clearMapWater(world: WorldState): void {
  world.map.lakes = [];
  world.map.river = [];
  world.map.bridge = { ...world.map.bridge, enabled: false };
}

test('v0.36.9 (1): buildCaravanRoute e circuito multi-vila (2d/vila, teto 4 e rotação para 5+ vilas)', () => {
  // Vila única preserva fluxo 2..3 dias
  const singleWorld = createWorldState(36901);
  singleWorld.time.totalDays = 10;
  clearMapWater(singleWorld);
  const singleCaravan = spawnMerchantCaravan(singleWorld, () => 0.9, undefined, true);
  assert.ok(singleCaravan);
  assert.equal(singleCaravan.routeVillageIds?.length ?? 1, 1);
  const singleStay = singleCaravan.departDay - singleCaravan.arrivedDay;
  assert.ok(singleStay >= 2 && singleStay <= 3, `Vila única deve ficar 2..3 dias, veio ${singleStay}`);

  // 4 vilas -> todas no circuito em vizinho mais próximo e 2 dias por parada
  const fourWorld = createWorldState(36902, undefined, undefined, { startingMode: 'four_kingdoms' });
  fourWorld.time.totalDays = 12;
  clearMapWater(fourWorld);
  assert.equal(fourWorld.villages.length, 4);

  const fourCaravan = spawnMerchantCaravan(fourWorld, () => 0.4, undefined, false)!;
  assert.ok(fourCaravan);
  assert.equal(fourCaravan.routeVillageIds?.length, 4, 'Deve incluir as 4 vilas no circuito');
  assert.equal(fourCaravan.routeIndex, 0);

  // Simula chegada na 1a parada
  fourCaravan.x = fourCaravan.anchorX;
  fourCaravan.y = fourCaravan.anchorY;
  fourCaravan.roadIndex = -1;
  const events: string[] = [];
  stepMerchantCaravan(fourWorld, 0.25, (_t, msg) => events.push(msg));
  assert.equal(fourCaravan.phase, 'parked');
  assert.equal(fourCaravan.departDay, fourWorld.time.totalDays + 2, 'Parada multi-vila dura 2 dias');
  assert.ok(events.some((e) => e.includes('Parada 1/4')), 'Evento deve indicar Parada 1/4');

  // Avança para a 2a parada ao atingir departDay
  fourWorld.time.totalDays = fourCaravan.departDay;
  stepMerchantCaravan(fourWorld, 0.25);
  assert.equal(fourCaravan.phase, 'arriving');
  assert.equal(fourCaravan.routeIndex, 1);
  assert.equal(fourCaravan.roadIndex, -1);
  assert.equal(fourCaravan.targetVillageId, fourCaravan.routeVillageIds![1]);

  // 5 vilas -> teto de 4 por tour e rotação visita a 5a vila no tour seguinte
  const fiveWorld = createWorldState(36903, undefined, undefined, { startingMode: 'four_kingdoms' });
  const fifthVillage = makeTestVillage('v_split_5', 'Nova Esperança', 5400, 3600, 'human');
  fiveWorld.villages.push(fifthVillage);
  addHumanResident(fiveWorld, fifthVillage, 'agt_split_5_1');

  const route1 = buildCaravanRoute(fiveWorld, fiveWorld.villages[0]);
  assert.equal(route1.length, 4, 'Circuito deve respeitar teto máximo de 4 vilas por tour');
  fiveWorld.lastCaravanVisitedIds = [...route1];

  const omitted = fiveWorld.villages.find((v) => !route1.includes(v.id));
  assert.ok(omitted, 'Deve existir ao menos 1 vila omitida no tour 1');

  const route2 = buildCaravanRoute(fiveWorld, fiveWorld.villages[0]);
  assert.equal(route2.length, 4);
  assert.ok(
    route2.includes(omitted!.id),
    `Tour 2 deve priorizar a vila omitida (${omitted!.id}) na rotação`
  );
});

test('v0.36.9 (2): pulo de vila extinta e saída por borda com moveEntityTowardWithBridge fora da tradeRoad', () => {
  const world = createWorldState(36904);
  clearMapWater(world);
  world.time.totalDays = 10;

  const v1 = world.villages[0];
  const v2Dead = makeTestVillage('v_dead', 'Ruínas', 4600, 2600, 'elf');
  const v3Far = makeTestVillage('v_far', 'Fronteira Norte', 5600, 820, 'dwarf');
  world.villages.push(v2Dead, v3Far);
  // v2Dead não tem humanos vivos; v3Far tem residente vivo e fica > 700px da tradeRoad
  addHumanResident(world, v3Far, 'agt_far_1');

  const caravan = spawnMerchantCaravan(world, () => 0.3, undefined, true)!;
  assert.ok(caravan);
  caravan.routeVillageIds = [v1.id, v2Dead.id, v3Far.id];
  caravan.routeIndex = 0;
  caravan.targetVillageId = v1.id;
  caravan.phase = 'parked';
  caravan.arrivedDay = 10;
  caravan.departDay = 12;

  // Ao partir de v1, deve pular v2Dead diretamente para v3Far
  world.time.totalDays = 12;
  stepMerchantCaravan(world, 0.25);
  assert.equal(caravan.phase, 'arriving');
  assert.equal(caravan.routeIndex, 2, 'Deve pular a vila extinta v2Dead');
  assert.equal(caravan.targetVillageId, v3Far.id);

  // Estaciona em v3Far e vence departDay: v3Far está > 700px da tradeRoad -> sai pela borda (roadIndex = -1)
  caravan.x = caravan.anchorX;
  caravan.y = caravan.anchorY;
  stepMerchantCaravan(world, 0.25);
  assert.equal(caravan.phase, 'parked');

  world.time.totalDays = caravan.departDay;
  stepMerchantCaravan(world, 0.25);
  assert.equal(caravan.phase, 'departing');
  assert.equal(caravan.roadIndex, -1, 'Última parada distante da estrada deve sair sem tradeRoad');

  for (let i = 0; i < 40 && world.merchantCaravan; i++) {
    stepMerchantCaravan(world, 0.5);
  }
  assert.equal(world.merchantCaravan, null, 'Saída pela borda deve encerrar o tour normalmente');
  assert.equal(world.lastCaravanDay, world.time.totalDays);
});

test('v0.36.9 (3): trânsito seguro com ponte em rios e watchdog anti-travamento pula parada bloqueada', () => {
  const world = createWorldState(36905);
  world.time.totalDays = 10;
  const v1 = world.villages[0];
  const v2 = makeTestVillage('v_across', 'Além-Rio', v1.centerX + 360, v1.centerY, 'orc');
  world.villages.push(v2);
  addHumanResident(world, v2, 'agt_across_1');

  // Coloca barreira de rio vertical entre v1 e v2 com ponte deslocada no eixo Y
  world.map.lakes = [];
  world.map.river = [
    { x: v1.centerX + 180, y: 0, width: 56 },
    { x: v1.centerX + 180, y: world.map.height, width: 56 },
  ];
  world.map.riverOrientation = 'vertical';
  world.map.bridge = {
    x: v1.centerX + 180,
    y: v1.centerY + 120,
    width: 72,
    height: 38,
    angle: 0,
    enabled: true,
  };

  const caravan = spawnMerchantCaravan(world, () => 0.3, undefined, true)!;
  caravan.routeVillageIds = [v1.id, v2.id];
  caravan.routeIndex = 1;
  caravan.targetVillageId = v2.id;
  caravan.roadIndex = -1;
  caravan.phase = 'arriving';
  caravan.x = v1.centerX + 80;
  caravan.y = v1.centerY;
  caravan.anchorX = v2.centerX;
  caravan.anchorY = v2.centerY;

  let steeredTowardBridge = false;
  for (let i = 0; i < 60; i++) {
    stepMerchantCaravan(world, 0.25);
    if (caravan.y > v1.centerY + 16) {
      steeredTowardBridge = true;
      break;
    }
  }
  assert.ok(steeredTowardBridge, 'Caravana deve desviar em direção à ponte ao enfrentar rio');

  // Watchdog: bloqueia caravana dentro de bolso cercado por água -> após > 12s pula parada
  const v3 = makeTestVillage('v_third', 'Terceira Vila', v1.centerX + 680, v1.centerY, 'human');
  world.villages.push(v3);
  addHumanResident(world, v3, 'agt_third_1');
  caravan.routeVillageIds = [v1.id, v2.id, v3.id];
  caravan.routeIndex = 1;
  caravan.targetVillageId = v2.id;
  caravan.phase = 'arriving';
  caravan.x = v1.centerX + 40;
  caravan.y = v1.centerY;
  caravan.anchorX = v2.centerX;
  caravan.anchorY = v2.centerY;

  // Barreira de rio vertical sem ponte ativa impedindo a passagem para v2
  world.map.lakes = [];
  world.map.bridge = { ...world.map.bridge, enabled: false };
  world.map.river = [
    { x: caravan.x + 36, y: 0, width: 64 },
    { x: caravan.x + 36, y: world.map.height, width: 64 },
  ];
  world.map.riverOrientation = 'vertical';

  for (let i = 0; i < 45 && caravan.routeIndex === 1; i++) {
    stepMerchantCaravan(world, 0.5);
  }
  assert.equal(caravan.routeIndex, 2, 'Watchdog deve pular parada inalcançável após > 12s travada');
  assert.equal(caravan.targetVillageId, v3.id);
});

test('v0.36.9 (4): escopo estrito por vila, reabastecimento conservador e teto de 2 Mapas da Névoa por tour', () => {
  const world = createWorldState(36906);
  clearMapWater(world);
  world.time.totalDays = 10;

  const v1 = world.villages[0];
  const v2 = makeTestVillage('v_two', 'Vila Dois', v1.centerX + 420, v1.centerY, 'elf');
  const v3 = makeTestVillage('v_three', 'Vila Três', v1.centerX + 820, v1.centerY, 'dwarf');
  world.villages.push(v2, v3);

  // Limpa agentes da v1 com loot e cria residente rico/com loot APENAS na v2
  for (const ag of world.agents) {
    if (ag.bag) ag.bag.dungeonLoot = 0;
    ag.coins = 0;
  }
  const v1Buyer = addHumanResident(world, v1, 'agt_v1_poor', 5, 0);
  const v2Rich = addHumanResident(world, v2, 'agt_v2_rich', 900, 3);
  addHumanResident(world, v3, 'agt_v3_res', 50, 0);

  const caravan = spawnMerchantCaravan(world, () => 0.4, undefined, true)!;
  caravan.routeVillageIds = [v1.id, v2.id, v3.id];
  caravan.routeIndex = 0;
  caravan.targetVillageId = v1.id;
  caravan.phase = 'parked';
  caravan.x = caravan.anchorX;
  caravan.y = caravan.anchorY;
  caravan.fogMapOffer = 1;
  caravan.fogMapsOfferedThisTour = 1;

  // 1. Estando em v1, não pode vender tesouro nem comprar mapa/item usando moedas do residente de v2!
  const surplusV1 = sellSurplusToCaravan(world);
  assert.equal(surplusV1.treasuresSold, 0, 'Não pode vender dungeonLoot de residente da outra vila');
  assert.equal(v2Rich.bag?.dungeonLoot, 3);

  const tradeV1 = tradeVillageWithCaravan(world, createRng(36910));
  assert.equal(tradeV1.boughtFogMap, false, 'Residente rico de v2 não pode comprar Mapa da Névoa em v1');
  assert.equal(v2Rich.coins, 900);
  assert.equal(v1Buyer.coins, 5);

  // 2. Agora comprador de v1 compra o 1o mapa e esgota estoque forjado e materiais
  v1Buyer.coins = CARAVAN_FOG_MAP_BASE_PRICE * 2;
  const tradeV1WithBuyer = tradeVillageWithCaravan(world, createRng(36911));
  assert.equal(tradeV1WithBuyer.boughtFogMap, true, 'Comprador da vila atual compra o 1o Mapa da Névoa');
  assert.equal(caravan.fogMapOffer, 0);

  // Prepara estoque para testar reabastecimento conservador na parada 2 (índice 1 -> metade de 3)
  caravan.coins = 30;
  caravan.materialsOffer = { ironOre: 1, arcaneCrystal: 3 };
  caravan.medicineOffer = 1;
  caravan.craftedStock = [];
  const origSpecial = caravan.specialItem;
  caravan.fogMapOffer = 0;

  world.time.totalDays = caravan.departDay;
  stepMerchantCaravan(world, 0.25); // vai para v2 (routeIndex = 1)
  caravan.x = caravan.anchorX;
  caravan.y = caravan.anchorY;
  stepMerchantCaravan(world, 0.25); // estaciona em v2 e reabastece

  assert.equal(caravan.coins, 80, 'Caixa deve subir até o piso 80 (não somar cumulativamente)');
  assert.equal(caravan.materialsOffer.ironOre, 2, 'Material < 2 recebe +1');
  assert.equal(caravan.materialsOffer.arcaneCrystal, 3, 'Material >= 2 mantém teto 3');
  assert.equal(caravan.medicineOffer, 2, 'Remédios sobem +1 até teto 2');
  assert.equal(caravan.craftedStock.length, 1, 'Repõe 1 item forjado quando estoque está vazio');
  assert.equal(caravan.specialItem, origSpecial, 'Não deve gerar specialItem extra');
  assert.equal(caravan.fogMapOffer, 1, 'Na metade do circuito repõe 2o Mapa se o 1o foi vendido');
  assert.equal(caravan.fogMapsOfferedThisTour, 2);

  // Se não vender em v2, em v3 NÃO deve passar do teto de 2 mapas por tour, nem adicionar item se já tem 1
  const existingItem = caravan.craftedStock[0];
  world.time.totalDays = caravan.departDay;
  stepMerchantCaravan(world, 0.25); // vai para v3 (routeIndex = 2)
  caravan.x = caravan.anchorX;
  caravan.y = caravan.anchorY;
  stepMerchantCaravan(world, 0.25);

  assert.equal(caravan.fogMapsOfferedThisTour, 2, 'Teto rígido de 2 mapas no tour inteiro');
  assert.equal(caravan.fogMapOffer, 1, 'Não adiciona 3o mapa');
  assert.equal(caravan.craftedStock.length, 1);
  assert.equal(caravan.craftedStock[0], existingItem, 'Não adiciona outro item se craftedStock não zerou');
});

test('v0.36.9 (5): blindagem de emboscada contra T3/Chefe, Guilda mais próxima, 1/perna, timeout e travelerAlive=false', () => {
  const world = createWorldState(36907);
  clearMapWater(world);
  world.time.totalDays = 14;

  const v1 = world.villages[0];
  const v2 = makeTestVillage('v_east', 'Leste', v1.centerX + 800, v1.centerY, 'orc');
  world.villages.push(v2);
  addHumanResident(world, v2, 'agt_east_1');
  addHumanResident(world, v2, 'agt_east_2');

  addCompletedStructure(world, 'adventurer_guild', v1, 'guild_v1', 30, 20);
  addCompletedStructure(world, 'adventurer_guild', v2, 'guild_v2', 30, 20);

  const caravan = spawnMerchantCaravan(world, () => 0.4, undefined, true)!;
  caravan.routeVillageIds = [v1.id, v2.id];
  caravan.routeIndex = 1;
  caravan.targetVillageId = v2.id;
  caravan.phase = 'arriving';
  caravan.x = v2.centerX - 300;
  caravan.y = v2.centerY;

  // 1. T3 / Chefe próximo (<= 420px) bloqueia emboscada natural
  const t3Nearby = makeTestMonster('mon_t3_block', caravan.x + 150, caravan.y, 3, true);
  world.monsters = [t3Nearby];
  const blockedByT3 = tryTriggerCaravanAmbush(world, () => 0.05, undefined, false);
  assert.equal(blockedByT3.triggered, false, 'Emboscada natural não dispara com T3/Chefe a <= 420px');

  // 2. Sem Guilda a <= 3200px também não dispara naturalmente
  world.monsters = [];
  const savedGuilds = world.structures.filter((s) => s.kind === 'adventurer_guild');
  world.structures = world.structures.filter((s) => s.kind !== 'adventurer_guild');
  const blockedNoGuild = tryTriggerCaravanAmbush(world, () => 0.05, undefined, false);
  assert.equal(blockedNoGuild.triggered, false, 'Emboscada natural exige Guilda concluída a <= 3200px');

  // 3. Com Guildas presentes, posta escolta na Guilda mais próxima (v2) e respeita trava 1/perna
  world.structures.push(...savedGuilds);
  const res = tryTriggerCaravanAmbush(world, () => 0.05, undefined, false);
  assert.equal(res.triggered, true);
  const escortQuest = (world.guildQuests ?? []).find((q) => q.id === res.escortQuestId);
  assert.ok(escortQuest);
  assert.equal(escortQuest.villageId, v2.id, 'Contrato escort deve ir para a Guilda mais próxima');

  const secondSameLeg = tryTriggerCaravanAmbush(world, () => 0.05, undefined, false);
  assert.equal(secondSameLeg.triggered, false, 'Máximo de 1 emboscada por perna inter-vila');

  // 4. Timeout desengaja emboscada se monstro vivo permanecer próximo > 32s, ignorando T3/Chefe
  world.agents = world.agents.filter((a) => a.species === 'human');
  caravan.ambushActive = true;
  world.monsters = [makeTestMonster('mon_t3_ignore', caravan.x + 60, caravan.y, 3, true)];
  stepMerchantCaravan(world, 0.25);
  assert.equal(caravan.ambushActive, false, 'stepMerchantCaravan deve ignorar T3/Chefe ao avaliar cerco');

  caravan.ambushActive = true;
  world.monsters = [makeTestMonster('mon_t1_stall', caravan.x + 120, caravan.y, 1, false)];
  const breakoutEvents: string[] = [];
  for (let i = 0; i < 70 && caravan.ambushActive; i++) {
    stepMerchantCaravan(world, 0.5, (_t, msg) => breakoutEvents.push(msg));
  }
  assert.equal(caravan.ambushActive, false, 'Emboscada deve romper cerco após timeout');
  assert.ok(breakoutEvents.some((m) => m.includes('romper o cerco')));

  // 5. Preserva travelerAlive === false congelada e recolhida com lastCaravanDay
  caravan.travelerAlive = false;
  caravan.arrivedDay = 14;
  caravan.departDay = 16;
  const frozenX = caravan.x;
  stepMerchantCaravan(world, 0.5);
  assert.equal(caravan.x, frozenX);
  world.time.totalDays = 16;
  stepMerchantCaravan(world, 0.5);
  assert.equal(world.merchantCaravan, null);
  assert.equal(world.lastCaravanDay, 16);
});

test('v0.36.9 (6): cooldown pós-saída (+2d em tours >= 3 vilas) e round-trip saveManager (novo e legado)', () => {
  const world = createWorldState(36908, undefined, undefined, { startingMode: 'four_kingdoms' });
  clearMapWater(world);
  world.time.totalDays = 20;

  const baseCooldown = getCaravanCooldownDays(world);
  const caravan = spawnMerchantCaravan(world, () => 0.4, undefined, true)!;
  assert.equal(caravan.routeVillageIds?.length, 4);

  // Simula passagem pelas 3 primeiras paradas
  caravan.phase = 'arriving';
  for (let stop = 0; stop < 3; stop++) {
    caravan.x = caravan.anchorX;
    caravan.y = caravan.anchorY;
    stepMerchantCaravan(world, 0.25); // parked
    if (stop < 2) {
      world.time.totalDays = caravan.departDay;
      stepMerchantCaravan(world, 0.25); // next leg
    }
  }

  // Round-trip de save em meio ao circuito (incluindo roadIndex: -1)
  caravan.phase = 'arriving';
  caravan.roadIndex = -1;
  const saved = serializeWorldSave(world);
  const loaded = parseWorldSaveJson(saved.json);
  assert.equal(loaded.ok, true);
  if (loaded.ok) {
    const lc = loaded.envelope.world.merchantCaravan!;
    assert.deepEqual(lc.routeVillageIds, caravan.routeVillageIds);
    assert.equal(lc.routeIndex, caravan.routeIndex);
    assert.equal(lc.targetVillageId, caravan.targetVillageId);
    assert.equal(lc.fogMapsOfferedThisTour, caravan.fogMapsOfferedThisTour);
    assert.equal(lc.roadIndex, -1, 'roadIndex -1 deve sobreviver ao round-trip');
  }

  // Termina tour com >= 3 paradas visitadas -> +2 dias de cooldown
  caravan.phase = 'departing';
  caravan.roadIndex = -1;
  caravan.x = 70; // atBorder
  stepMerchantCaravan(world, 0.25);
  assert.equal(world.merchantCaravan, null);
  assert.equal(world.lastCaravanDay, world.time.totalDays);
  assert.equal(world.lastCaravanCooldownExtraDays, 2);
  assert.equal(getCaravanCooldownDays(world), baseCooldown + 2);

  // Save legado sem routeVillageIds/targetVillageId preserva fallback por distância
  const legacyRaw = JSON.parse(saved.json);
  delete legacyRaw.world.lastCaravanVisitedIds;
  delete legacyRaw.world.lastCaravanCooldownExtraDays;
  legacyRaw.world.merchantCaravan.x = world.villages[1].centerX;
  legacyRaw.world.merchantCaravan.y = world.villages[1].centerY;
  legacyRaw.world.merchantCaravan.anchorX = world.villages[1].centerX;
  legacyRaw.world.merchantCaravan.anchorY = world.villages[1].centerY;
  delete legacyRaw.world.merchantCaravan.routeVillageIds;
  delete legacyRaw.world.merchantCaravan.routeIndex;
  delete legacyRaw.world.merchantCaravan.targetVillageId;
  delete legacyRaw.world.merchantCaravan.fogMapsOfferedThisTour;

  const loadedLegacy = parseWorldSaveJson(JSON.stringify(legacyRaw));
  assert.equal(loadedLegacy.ok, true);
  if (loadedLegacy.ok) {
    const resolved = getCaravanTargetVillage(loadedLegacy.envelope.world);
    assert.equal(resolved?.id, world.villages[1].id, 'Fallback legado por distância preservado');
  }
});
