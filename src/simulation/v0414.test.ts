import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import { createRng, getNearestVillageDistance, isPointNearTradeRoad } from './mapGenerator';
import { createNewbornAgent } from './villages';
import {
  GOBLIN_ANIMAL_MEAT_TABLE,
  GOBLIN_CANNIBALISM_COOLDOWN_DAYS,
  GOBLIN_CANNIBALISM_FOOD_CAP,
  GOBLIN_CANNIBALISM_FOOD_GAIN,
  GOBLIN_CANNIBALISM_RECRUIT_LOCK_DAYS,
  GOBLIN_CAPTIVE_DEVOUR_FOOD,
  GOBLIN_EXTENDED_HUNT_MAX_HUNTERS_PER_CAMP,
  GOBLIN_EXTENDED_HUNT_RADIUS,
  GOBLIN_OPPORTUNISTIC_CAPTURE_MIN_VILLAGE_DIST,
  dropGoblinCarriedCarcass,
  findDryGoblinCampSite,
  foundGoblinCamp,
  getAliveCampGoblins,
  getGoblinAnimalMeatYield,
  getGoblinCarcassCarryState,
  getGoblinCorpseMeatYield,
  getGoblinExtendedHuntState,
  resolveAgentVsAgentAttack,
  stepGoblinWorld,
  updateGoblinCampsDaily,
} from './goblins';
import {
  BANDIT_CAMP_MIN_INTER_CAMP_DIST_7X7,
  BANDIT_RELOCATE_MAX_DAYS,
  BANDIT_RELOCATE_MIN_DAYS,
  BANDIT_RELOCATE_SCARCITY_MIN_DAYS,
  BANDIT_RELOCATE_WITNESS_RADIUS,
  findDryBanditCampSite,
  foundBanditCamp,
  getBanditCampRelocationIntervalDays,
  getBanditsOfCamp,
  tryMigrateNomadicBanditCamp,
  updateBanditCampsDaily,
} from './bandits';
import { retreatDungeonRunEarly } from './dungeons';
import { parseWorldSaveJson, serializeWorldSave, SAVE_VERSION } from '../storage/saveManager';
import type { ActiveDungeonRun, Animal, AnimalSpecies, Structure, WorldState } from '../types/world';
import { getCenterChunk } from '../types/world';

function makeAnimal(
  id: string,
  species: AnimalSpecies,
  x: number,
  y: number,
  health: number,
  maxHealth = health
): Animal {
  return {
    id,
    species,
    x,
    y,
    vx: 0,
    vy: 0,
    facing: 1,
    walkPhase: 0,
    state: 'wandering',
    stateTimer: 4,
    targetPos: null,
    health,
    maxHealth,
    armorClass: 11,
    hasAntlers: species === 'deer' || species === 'elk',
    scale: 1,
    coatColor: '#7A5B3E',
    hitAnimTimer: 0,
    fadeTimer: 0,
  };
}

function addCompleteHouse(world: WorldState, villageId: string, id: string, x: number, y: number): void {
  const house: Structure = {
    id,
    kind: 'house',
    name: `Casa ${id}`,
    villageId,
    x,
    y,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 4,
    roofColor: '#9E4B3A',
    woodTone: '#7B5436',
    variant: 0,
  };
  world.structures.push(house);
}

test('v0.41.4 (1): tabela de carne goblin (8 espécies + carcaças por subKind + cativo 16)', () => {
  assert.deepEqual(GOBLIN_ANIMAL_MEAT_TABLE, {
    rabbit: 2,
    duck: 2,
    pheasant: 3,
    goat: 5,
    deer: 6,
    boar: 7,
    elk: 10,
    bear: 14,
  });
  assert.equal(getGoblinAnimalMeatYield('rabbit'), 2);
  assert.equal(getGoblinAnimalMeatYield('duck'), 2);
  assert.equal(getGoblinAnimalMeatYield('pheasant'), 3);
  assert.equal(getGoblinAnimalMeatYield('goat'), 5);
  assert.equal(getGoblinAnimalMeatYield('deer'), 6);
  assert.equal(getGoblinAnimalMeatYield('boar'), 7);
  assert.equal(getGoblinAnimalMeatYield('elk'), 10);
  assert.equal(getGoblinAnimalMeatYield('bear'), 14);
  assert.equal(GOBLIN_CAPTIVE_DEVOUR_FOOD, 16);

  // Carcaças proporcionais via subKind + fallback seguro 3
  assert.equal(getGoblinCorpseMeatYield({ kind: 'animal', subKind: 'rabbit' }), 2);
  assert.equal(getGoblinCorpseMeatYield({ kind: 'animal', subKind: 'deer' }), 4);
  assert.equal(getGoblinCorpseMeatYield({ kind: 'animal', subKind: 'boar' }), 5);
  assert.equal(getGoblinCorpseMeatYield({ kind: 'animal', subKind: 'elk' }), 7);
  assert.equal(getGoblinCorpseMeatYield({ kind: 'animal', subKind: 'bear' }), 9);
  assert.equal(getGoblinCorpseMeatYield({ kind: 'human' }), 8);
  assert.equal(getGoblinCorpseMeatYield({ kind: 'monster', subKind: 'wolf' }), 5);
  assert.equal(getGoblinCorpseMeatYield({ kind: 'animal' }), 3);
});

test('v0.41.4 (2): patrulha estendida (escassez, teto de caçadores, leash, proteção de vila e urso) + arrasto de carcaça sem duplicação', () => {
  const world = createWorldState(41401, 'winding_river', 'classic', { mapSize: '5x5' });
  const camp = world.goblinCamps![0];
  const village = world.villages[0];
  camp.food = 4; // < 12 (escassez)
  world.animals = [];
  world.corpses = [];

  const goblins = getAliveCampGoblins(world, camp.id);
  const warriors = goblins.filter((g) => g.lifeStage !== 'child');
  for (const g of goblins) {
    g.x = camp.centerX + 20;
    g.y = camp.centerY;
    g.hp = g.maxHp;
    g.needs.hunger = 65;
    g.needs.energy = 90;
    g.carryingFood = 0;
    g.carryingWood = 0;
    g.isInsideHouse = false;
  }

  // Presa a 1.300px do acampamento (fora de 720px, dentro de 2.200px) e > 700px de qualquer vila
  const dxFromVillage = camp.centerX - village.centerX;
  const dyFromVillage = camp.centerY - village.centerY;
  const norm = Math.max(1, Math.hypot(dxFromVillage, dyFromVillage));
  const farX = Math.max(300, Math.min(world.map.width - 300, camp.centerX + (dxFromVillage / norm) * 1250));
  const farY = Math.max(450, Math.min(world.map.height - 300, camp.centerY + (dyFromVillage / norm) * 1250));
  const distFar = Math.hypot(farX - camp.centerX, farY - camp.centerY);
  assert.ok(distFar > 720 && distFar <= GOBLIN_EXTENDED_HUNT_RADIUS);
  assert.ok(getNearestVillageDistance(world, farX, farY) >= 700);

  // Também adiciona presa perto da vila (< 700px) que DEVE ser ignorada pela patrulha estendida
  const villageNearPrey = makeAnimal('ani_near_vil', 'deer', village.centerX + 200, village.centerY, 10);
  const farElk = makeAnimal('ani_far_elk', 'elk', farX, farY, 6, 34);
  world.animals.push(villageNearPrey, farElk);

  world.time.dayProgress = 0.45;
  stepGoblinWorld(world, 0.25, createRng(41402));

  const extHunters = goblins.filter((g) => Boolean(getGoblinExtendedHuntState(g)));
  assert.ok(
    extHunters.length >= 1 && extHunters.length <= GOBLIN_EXTENDED_HUNT_MAX_HUNTERS_PER_CAMP,
    `Deve enviar entre 1 e ${GOBLIN_EXTENDED_HUNT_MAX_HUNTERS_PER_CAMP} caçadores em patrulha estendida (atual: ${extHunters.length})`
  );
  for (const h of extHunters) {
    assert.equal(getGoblinExtendedHuntState(h)?.animalId, 'ani_far_elk', 'Nunca deve escolher presa a < 700px da vila');
  }

  // Leash estendido: caçador além de 560px em patrulha estendida NÃO sofre rubber-band de volta ao acampamento
  const hunter = extHunters[0];
  hunter.x = farX - 24;
  hunter.y = farY;
  hunter.combatCooldown = 0;
  const events: string[] = [];
  const questsBefore = (world.guildQuests ?? []).length;

  stepGoblinWorld(world, 0.25, createRng(41403), (_t, msg) => events.push(msg));
  assert.equal(farElk.state, 'dead', 'Caçador em patrulha estendida deve abater o alce sem ser puxado pelo leash de 560px');
  assert.equal(hunter.carryingFood, 10, 'Alce deve conceder +10 carne ao goblin');
  assert.equal(hunter.carryingMeat, true);

  const carryState = getGoblinCarcassCarryState(hunter);
  assert.ok(carryState, 'Abate de alce (>= 6 carne) deve ativar arrasto de carcaça separado');
  assert.equal(carryState!.species, 'elk');
  assert.equal(carryState!.meat, 10);
  // Jamais usa carrying_captive nem gera alerta de sequestro / missão rescue_captive
  assert.notEqual(hunter.action, 'carrying_captive');
  assert.equal((world.guildQuests ?? []).length, questsBefore);
  assert.ok(!events.some((m) => m.toLowerCase().includes('sequestr') || m.toLowerCase().includes('captur')));

  // Próximo passo: goblin entra em delivering arrastando a carcaça
  stepGoblinWorld(world, 0.25, createRng(41404));
  assert.equal(hunter.action, 'delivering');
  assert.ok(hunter.actionLabel.includes('Arrastando carcaça de alce'));

  // Largar carcaça (dano/combate): gera WorldCorpse e zera/desconta carryingFood sem duplicação
  const corpsesBefore = (world.corpses ?? []).length;
  const dropped = dropGoblinCarriedCarcass(hunter, world);
  assert.equal(dropped, true);
  assert.equal(getGoblinCarcassCarryState(hunter), null);
  assert.equal(hunter.carryingFood, 0, 'Carne da carcaça largada deve ser descontada de carryingFood para não duplicar');
  assert.equal(hunter.carryingMeat, false);
  assert.equal((world.corpses ?? []).length, corpsesBefore + 1);
  assert.equal(world.corpses![world.corpses!.length - 1].subKind, 'elk');

  // Proteção contra urso saudável sozinho (1 guerreiro solo longe do acampamento NÃO ataca urso saudável)
  const soloWorld = createWorldState(41405, 'winding_river', 'classic', { mapSize: '3x3' });
  const soloCamp = soloWorld.goblinCamps![0];
  soloCamp.food = 0;
  soloWorld.animals = [];
  soloWorld.corpses = [];
  const soloGoblins = getAliveCampGoblins(soloWorld, soloCamp.id);
  const soleWarrior = soloGoblins.find((g) => g.goblinRole === 'warrior')!;
  for (const g of soloGoblins) {
    if (g.id !== soleWarrior.id) g.alive = false;
  }
  soleWarrior.x = soloCamp.centerX + 40;
  soleWarrior.y = soloCamp.centerY;
  soleWarrior.hp = soleWarrior.maxHp;
  soleWarrior.needs.hunger = 75;
  soleWarrior.needs.energy = 90;
  const healthyBear = makeAnimal('ani_bear_solo', 'bear', soloCamp.centerX + 420, soloCamp.centerY, 55, 55);
  soloWorld.animals.push(healthyBear);
  soloWorld.time.dayProgress = 0.45;
  stepGoblinWorld(soloWorld, 0.25, createRng(41406));
  assert.notEqual(soleWarrior.action, 'hunting', 'Guerreiro goblin sozinho não deve caçar urso saudável fora da zona de autodefesa');
  // Em autodefesa (< 260px do acampamento), pode reagir ao urso
  healthyBear.x = soloCamp.centerX + 180;
  stepGoblinWorld(soloWorld, 0.25, createRng(41407));
  assert.equal(soleWarrior.action, 'hunting', 'Em autodefesa (< 260px do acampamento), guerreiro pode enfrentar urso');

  assert.ok(warriors.length >= 1);
});

test('v0.41.4 (3): canibalismo de desespero (teto <= 10, bloqueio de recrutamento 6d, proteção de papéis/crianças, zero loot_pouch)', () => {
  const world = createWorldState(41410, 'winding_river', 'classic', { mapSize: '3x3' });
  const camp = world.goblinCamps![0];
  camp.food = 0;
  world.animals = [];
  world.corpses = [];
  world.lootPouches = [];
  world.time.totalDays = 18;
  world.time.dayProgress = 0.45;

  const goblins = getAliveCampGoblins(world, camp.id);
  // Garante um hobgoblin, uma criança, um Nêmesis, um executor faminto e uma vítima adulta comum fraca
  const executor = goblins[0];
  const victim = goblins[1];
  const protectedHob = goblins[2];
  const protectedChild = goblins[3];
  const protectedNemesis = goblins[4];

  executor.lifeStage = 'adult';
  executor.goblinRole = 'warrior';
  executor.needs.hunger = 94;
  executor.needs.energy = 90;
  executor.hp = executor.maxHp;
  executor.x = camp.centerX;
  executor.y = camp.centerY;

  victim.lifeStage = 'adult';
  victim.goblinRole = 'scavenger';
  victim.nemesis = undefined;
  victim.needs.hunger = 80;
  victim.hp = Math.max(2, Math.round(victim.maxHp * 0.4));
  victim.x = camp.centerX + 16;
  victim.y = camp.centerY;

  protectedHob.lifeStage = 'adult';
  protectedHob.goblinRole = 'hobgoblin';
  protectedHob.hp = 1; // Mesmo com HP 1, Hobgoblin jamais pode ser vítima
  protectedHob.x = camp.centerX + 12;
  protectedHob.y = camp.centerY;

  protectedChild.lifeStage = 'child';
  protectedChild.hp = 1; // Mesmo com HP 1, criança jamais pode ser vítima
  protectedChild.x = camp.centerX + 12;
  protectedChild.y = camp.centerY;

  protectedNemesis.lifeStage = 'adult';
  protectedNemesis.goblinRole = 'archer';
  protectedNemesis.hp = 1;
  protectedNemesis.nemesis = {
    rank: 1,
    epithet: 'o Imortal',
    strength: 'iron_skin',
    weakness: 'weak_to_ranged',
    promotedDay: 10,
    notoriety: 3,
    killsCount: 1,
    guildEncountersSurvived: 1,
    cheatedDeathUsed: false,
    lastCampName: camp.name,
    fugitive: false,
    deeds: [],
  };
  protectedNemesis.x = camp.centerX + 12;
  protectedNemesis.y = camp.centerY;

  const events: string[] = [];
  stepGoblinWorld(world, 0.25, createRng(41411), (_t, msg) => events.push(msg));

  assert.equal(victim.alive, false, 'Vítima adulta comum elegível deve ser abatida no canibalismo de desespero');
  assert.equal(protectedHob.alive, true, 'Hobgoblin Chefe de Guerra nunca pode ser vítima de canibalismo');
  assert.equal(protectedChild.alive, true, 'Criança goblin nunca pode ser vítima de canibalismo');
  assert.equal(protectedNemesis.alive, true, 'Nêmesis ativo nunca pode ser vítima de canibalismo');
  assert.equal(camp.food, Math.min(GOBLIN_CANNIBALISM_FOOD_CAP, GOBLIN_CANNIBALISM_FOOD_GAIN));
  assert.ok(camp.food <= GOBLIN_CANNIBALISM_FOOD_CAP, 'Canibalismo nunca pode ultrapassar o teto 10');
  assert.equal(camp.lastCannibalismDay, world.time.totalDays);
  assert.equal(world.lootPouches.length, 0, 'Canibalismo jamais pode gerar loot_pouch gratuito');
  assert.ok(events.some((m) => m.includes('canibalismo')), 'Crônica deve registrar evento sombrio de canibalismo');

  // Bloqueio de recrutamento por 6 dias mesmo se o estoque for enchido manualmente
  camp.food = 40;
  camp.lastSpawnDay = 0;
  // Completa tendas para garantir capacidade sobrando
  for (const st of world.structures) {
    if (st.kind === 'goblin_tent' && st.villageId === camp.id) {
      st.complete = true;
      st.buildProgress = 100;
    }
  }
  const aliveBefore = getAliveCampGoblins(world, camp.id).length;
  world.time.totalDays += GOBLIN_CANNIBALISM_RECRUIT_LOCK_DAYS - 1; // +5d (< 6d)
  updateGoblinCampsDaily(world, createRng(41412));
  assert.equal(
    getAliveCampGoblins(world, camp.id).length,
    aliveBefore,
    'Recrutamento deve ficar bloqueado durante os 6 dias pós-canibalismo'
  );

  // Cooldown de 4 dias bloqueia segundo canibalismo imediato
  camp.food = 0;
  world.time.totalDays = (camp.lastCannibalismDay ?? 18) + GOBLIN_CANNIBALISM_COOLDOWN_DAYS - 1;
  executor.needs.hunger = 95;
  const aliveBeforeCooldown = getAliveCampGoblins(world, camp.id).length;
  stepGoblinWorld(world, 0.25, createRng(41413));
  assert.equal(
    getAliveCampGoblins(world, camp.id).length,
    aliveBeforeCooldown,
    'Cooldown de 4 dias deve impedir novo canibalismo prematuro'
  );
});

test('v0.41.4 (4): captura oportunista > 650px (adultos isolados de ambos os sexos, preservando trava de vila jovem e crianças)', () => {
  const world = createWorldState(41420, 'winding_river', 'classic', { mapSize: '5x5' });
  const village = world.villages[0];
  const camp = world.goblinCamps![0];
  const cage = world.structures.find((s) => s.kind === 'goblin_cage' && s.villageId === camp.id)!;
  const warrior = getAliveCampGoblins(world, camp.id).find((g) => g.goblinRole === 'warrior')!;
  warrior.stats = { vig: 9, agi: 6, ast: 4, cor: 6 };
  warrior.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    armorTier: 'wood',
    hasShield: false,
    specialItem: null,
  };

  // Aumenta população para 8 adultos
  const used = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 8) {
    const extra = createNewbornAgent(
      `ag_opp_${world.nextId++}`,
      village.id,
      null,
      village.centerX,
      village.centerY,
      used,
      () => 0.5
    );
    extra.lifeStage = 'adult';
    used.add(extra.name);
    world.agents.push(extra);
  }

  const adultMale = world.agents.find(
    (a) => a.alive && a.species === 'human' && a.gender === 'male' && a.lifeStage === 'adult'
  )!;
  // Longe da vila (> 650px) e fora do chunk da vila, mas longe do acampamento goblin (> 360px)
  const targetX = camp.centerX + 420;
  const targetY = camp.centerY;
  assert.ok(getNearestVillageDistance(world, targetX, targetY) > GOBLIN_OPPORTUNISTIC_CAPTURE_MIN_VILLAGE_DIST);

  // 1) Vila jovem (Dia 2, 0 casas): captura oportunista de adulto masculino no campo DEVE ser bloqueada
  world.time.totalDays = 2;
  adultMale.x = targetX;
  adultMale.y = targetY;
  adultMale.hp = 1;
  adultMale.maxHp = 20;
  adultMale.stats = { vig: 1, agi: 1, ast: 4, cor: 4 };
  warrior.x = targetX + 12;
  warrior.y = targetY;
  warrior.action = 'wandering';
  warrior.goblinRaidState = 'idle';

  resolveAgentVsAgentAttack(warrior, adultMale, world, () => 0.99);
  assert.equal(cage.captiveAgentId ?? null, null, 'Vila jovem não pode sofrer captura oportunista no campo');

  // 2) Vila madura (Dia 12, 2 casas completas): adulto masculino isolado > 650px PODE ser capturado
  world.time.totalDays = 12;
  addCompleteHouse(world, village.id, 'str_opp_h1', village.centerX + 80, village.centerY);
  addCompleteHouse(world, village.id, 'str_opp_h2', village.centerX - 80, village.centerY);

  const adultMale2 = world.agents.find(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      a.gender === 'male' &&
      a.lifeStage === 'adult' &&
      a.id !== adultMale.id
  )!;
  adultMale2.x = targetX;
  adultMale2.y = targetY;
  adultMale2.hp = 1;
  adultMale2.maxHp = 20;
  adultMale2.unconscious = false;
  adultMale2.stats = { vig: 1, agi: 1, ast: 4, cor: 4 };

  resolveAgentVsAgentAttack(warrior, adultMale2, world, () => 0.99);
  assert.equal(
    cage.captiveAgentId,
    adultMale2.id,
    'Adulto masculino isolado > 650px de vila madura deve ser capturável oportunisticamente'
  );

  // 3) Criança jamais é capturada em emboscada oportunista (mesmo em vila madura com jaula livre)
  cage.captiveAgentId = null;
  cage.captiveSinceDay = null;
  const child = createNewbornAgent(
    'ag_opp_child',
    village.id,
    null,
    targetX,
    targetY,
    used,
    () => 0.5
  );
  child.lifeStage = 'child';
  child.hp = 1;
  child.maxHp = 12;
  child.stats = { vig: 1, agi: 1, ast: 4, cor: 4 };
  world.agents.push(child);

  resolveAgentVsAgentAttack(warrior, child, world, () => 0.99);
  assert.equal(cage.captiveAgentId ?? null, null, 'Criança nunca pode ser capturada em captura oportunista');
});

test('v0.41.4 (5): geografia 7x7 de Goblins (quadrantes) e Bandidos (faixa saudável + relocação 24–36d bloqueada em 750px)', () => {
  const world = createWorldState(41430, 'winding_river', 'classic', {
    mapSize: '7x7',
    startingMode: 'four_kingdoms',
  });
  const rng = createRng(41431);
  const centerChunk = getCenterChunk(world.map);
  const getQuad = (col: number, row: number) =>
    (col < centerChunk.col ? 0 : 1) + (row < centerChunk.row ? 0 : 2);

  // Funda mais 2 acampamentos goblins até completar 3 naturais no 7x7
  while ((world.goblinCamps ?? []).filter((c) => c.state === 'active').length < 3) {
    const site = findDryGoblinCampSite(world, rng);
    assert.ok(site, 'Deve encontrar sítio seco para acampamento goblin no 7x7');
    foundGoblinCamp(world, rng, site!);
  }
  const activeGoblins = (world.goblinCamps ?? []).filter((c) => c.state === 'active');
  assert.equal(activeGoblins.length, 3);
  const goblinQuads = new Set(activeGoblins.map((c) => getQuad(c.chunkCol, c.chunkRow)));
  assert.ok(
    goblinQuads.size >= 2,
    `Os 3 acampamentos goblins no 7x7 devem se espalhar por quadrantes distintos (atual: ${goblinQuads.size})`
  );
  for (let i = 0; i < activeGoblins.length; i++) {
    for (let j = i + 1; j < activeGoblins.length; j++) {
      const dist = Math.hypot(
        activeGoblins[i].centerX - activeGoblins[j].centerX,
        activeGoblins[i].centerY - activeGoblins[j].centerY
      );
      assert.ok(dist >= 2000, `Acampamentos goblins no 7x7 devem manter espaçamento largo (atual: ${dist.toFixed(0)}px)`);
    }
  }

  // Bandidos no 7x7: faixa saudável perto de vilas ou tradeRoad (nunca 4.700–7.100px no fim do mundo)
  const banditSite1 = findDryBanditCampSite(world, rng);
  assert.ok(banditSite1, 'Deve encontrar sítio para 1º acampamento bandido no 7x7');
  const d1 = getNearestVillageDistance(world, banditSite1!.x, banditSite1!.y);
  const nearRoad1 = isPointNearTradeRoad(banditSite1!.x, banditSite1!.y, world.map.tradeRoad, 900);
  assert.ok(
    (d1 >= 900 && d1 <= 3400) || (nearRoad1 && d1 >= 1000),
    `1º acampamento bandido deve nascer na faixa saudável (dist=${d1.toFixed(0)}px, nearRoad=${nearRoad1})`
  );
  const bCamp1 = foundBanditCamp(world, rng, banditSite1!);
  assert.ok(bCamp1);

  const banditSite2 = findDryBanditCampSite(world, rng);
  assert.ok(banditSite2, 'Deve encontrar sítio para 2º acampamento bandido no 7x7');
  const distBetweenBandits = Math.hypot(
    banditSite2!.x - bCamp1!.centerX,
    banditSite2!.y - bCamp1!.centerY
  );
  assert.ok(
    distBetweenBandits >= BANDIT_CAMP_MIN_INTER_CAMP_DIST_7X7,
    `2 acampamentos bandidos no 7x7 devem ficar >= ${BANDIT_CAMP_MIN_INTER_CAMP_DIST_7X7}px distantes (atual: ${distBetweenBandits.toFixed(0)}px)`
  );

  // Ciclo determinístico 24–36 dias (não teleporta mais aos 12 dias com comida/efetivo saudável)
  const interval = getBanditCampRelocationIntervalDays(bCamp1!);
  assert.ok(
    interval >= BANDIT_RELOCATE_MIN_DAYS && interval <= BANDIT_RELOCATE_MAX_DAYS,
    `Intervalo determinístico deve estar em ${BANDIT_RELOCATE_MIN_DAYS}..${BANDIT_RELOCATE_MAX_DAYS}d (atual: ${interval})`
  );
  bCamp1!.foundedDay = 14;
  bCamp1!.lastMigrationDay = 14;
  bCamp1!.food = 6;
  const origX = bCamp1!.centerX;
  const origY = bCamp1!.centerY;

  // Dia 26 (12 dias depois): com comida = 6 e >1 bandido, NÃO reloca automaticamente
  world.time.totalDays = 26;
  updateBanditCampsDaily(world, createRng(41432));
  assert.equal(bCamp1!.centerX, origX, 'Aos 12 dias com recursos saudáveis não deve mais teleportar');

  // Testemunha não-bandida em <= 750px bloqueia relocação mesmo após intervalo cheio (e NÃO reseta lastMigrationDay)
  const witness = world.agents.find((a) => a.alive && a.species === 'human')!;
  witness.x = bCamp1!.centerX + BANDIT_RELOCATE_WITNESS_RADIUS - 100;
  witness.y = bCamp1!.centerY;
  world.time.totalDays = 14 + interval + 1;
  updateBanditCampsDaily(world, createRng(41433));
  assert.equal(bCamp1!.centerX, origX, 'Presença de não-bandido em <= 750px deve bloquear relocação');
  assert.equal(bCamp1!.lastMigrationDay, 14, 'Bloqueio por testemunha não pode resetar lastMigrationDay');

  // Afastando a testemunha para > 750px, no dia seguinte a relocação acontece imediatamente
  witness.x = world.villages[0].centerX;
  witness.y = world.villages[0].centerY;
  world.time.totalDays += 1;
  updateBanditCampsDaily(world, createRng(41434));
  assert.ok(
    bCamp1!.centerX !== origX || bCamp1!.centerY !== origY,
    'Sem testemunha em 750px, acampamento bandido deve relocar no dia seguinte'
  );
  assert.equal(bCamp1!.lastMigrationDay, world.time.totalDays);

  // Gatilho antecipado de escassez (>= 14d com food <= 1)
  const prevX2 = bCamp1!.centerX;
  const prevY2 = bCamp1!.centerY;
  bCamp1!.food = 1;
  world.time.totalDays += BANDIT_RELOCATE_SCARCITY_MIN_DAYS;
  const movedByScarcity = tryMigrateNomadicBanditCamp(world, bCamp1!, createRng(41435));
  assert.equal(movedByScarcity, true);
  assert.ok(bCamp1!.centerX !== prevX2 || bCamp1!.centerY !== prevY2);
  assert.ok(getBanditsOfCamp(world, bCamp1!.id, true).length >= 1);
});

test('v0.41.4 (6): round-trip de save (SAVE_VERSION = 1) para lastCannibalismDay e lastMigrationDay + entrega de materiais no recuo de masmorra', () => {
  const world = createWorldState(41440, 'winding_river', 'classic', { mapSize: '5x5' });
  const gCamp = world.goblinCamps![0];
  gCamp.lastCannibalismDay = 19;

  const bCamp = foundBanditCamp(world, createRng(41441));
  assert.ok(bCamp);
  bCamp!.lastMigrationDay = 28;

  const serialized = serializeWorldSave(world);
  const parsed = JSON.parse(serialized.json);
  assert.equal(parsed.saveVersion, SAVE_VERSION);
  assert.equal(SAVE_VERSION, 1);

  const loaded = parseWorldSaveJson(serialized.json);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.envelope.world.goblinCamps![0].lastCannibalismDay, 19);
  assert.equal(loaded.envelope.world.banditCamps![0].lastMigrationDay, 28);

  // Sanitização defensiva: valores corrompidos (NaN/-3/string) são descartados
  parsed.world.goblinCamps[0].lastCannibalismDay = -3;
  parsed.world.banditCamps[0].lastMigrationDay = 'corrompido';
  const sanitized = parseWorldSaveJson(JSON.stringify(parsed));
  assert.equal(sanitized.ok, true);
  assert.equal(sanitized.envelope.world.goblinCamps![0].lastCannibalismDay, undefined);
  assert.equal(sanitized.envelope.world.banditCamps![0].lastMigrationDay, undefined);

  // Recuo antecipado de dungeon com securedLoot contendo APENAS materiais consolidados
  const village = world.villages[0];
  const heroes = world.agents.filter((a) => a.alive && a.species === 'human').slice(0, 2);
  const dungeon = (world.dungeons ?? []).find((d) => Boolean(d.theme)) ?? (world.dungeons ?? [])[0];
  assert.ok(dungeon);
  const crystalBefore = village.materials?.arcaneCrystal ?? 0;
  const run: ActiveDungeonRun = {
    id: 'run_v0414_mat_only',
    dungeonId: dungeon.id,
    theme: dungeon.theme ?? 'spider_den',
    villageId: village.id,
    guildPartyId: null,
    memberIds: heroes.map((h) => h.id),
    floor: 7,
    startFloor: 1,
    roomIndex: 1,
    totalRooms: 4,
    seed: 41442,
    phase: 'combat',
    phaseTimerSec: 1,
    startedDay: 3,
    blockLoot: { coins: 12, materials: { stone: 3 }, rarityBoost: 0 },
    securedLoot: { coins: 0, materials: { arcaneCrystal: 3 }, items: [] },
    roomMonsters: [],
  };
  for (const h of heroes) h.inDungeonId = dungeon.id;
  world.dungeonRuns = [run];

  retreatDungeonRunEarly(world, run, 'exaustão', createRng(41443));
  assert.equal(
    village.materials?.arcaneCrystal ?? 0,
    crystalBefore + 3,
    'Materiais consolidados em securedLoot devem ser entregues à aldeia no recuo antecipado'
  );
});
