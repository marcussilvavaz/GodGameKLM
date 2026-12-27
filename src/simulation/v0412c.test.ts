import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorldState,
  GOBLIN_CAMP_FAUNA_GLOBAL_CAP,
  GOBLIN_CAMP_FAUNA_MAX_PER_CAMP,
  GOBLIN_CAMP_FAUNA_RADIUS,
  spawnFaunaNearGoblinCamps,
} from './engine';
import {
  createGoblinAgent,
  ensureFoundingTentBuilder,
  GOBLIN_BUILDER_FAMINE_HUNGER_PAUSE,
  GOBLIN_BUILDER_HUNGER_PAUSE,
  GOBLIN_STARVATION_HUNGER_THRESHOLD,
  shouldTentBuilderPauseForHunger,
  stepGoblinWorld,
  updateGoblinCampsDaily,
} from './goblins';
import {
  canTriggerContinuousSummon,
  DIVINE_COOLDOWN_MS,
  EMERGENCY_MAX_ALIVE_ANIMALS,
  resolveContinuousSummonOutcome,
  SUMMON_CONTINUOUS_COOLDOWN_MS,
  summonDivineCreature,
} from './divinePowers';
import { createRng, isPointInWater } from './mapGenerator';
import { SAVE_VERSION } from '../storage/saveManager';
import type { Animal, GoblinCamp } from '../types/world';

function clearMapWater(world: ReturnType<typeof createWorldState>): void {
  world.map.river = [];
  world.map.lakes = [];
  world.map.coastHarmonics = undefined;
  world.map.islandCenter = undefined;
  world.map.islandRadii = undefined;
}

function makeCamp(
  world: ReturnType<typeof createWorldState>,
  overrides?: Partial<GoblinCamp>
): GoblinCamp {
  const camp: GoblinCamp = {
    id: `gcamp_test_${world.nextId++}`,
    name: 'Toca Teste',
    chunkCol: 1,
    chunkRow: 1,
    biomeTheme: 'whispering_woods',
    centerX: 1200,
    centerY: 1200,
    bannerId: null,
    state: 'active',
    foundedDay: world.time.totalDays,
    food: 4,
    wood: 2,
    plunder: 0,
    nextTentNumber: 1,
    lastSpawnDay: world.time.totalDays,
    lastRaidDay: world.time.totalDays,
    destroyedDay: null,
    respawnAfterDays: 25,
    isDivineAnchor: true,
    ...overrides,
  };
  world.goblinCamps = world.goblinCamps ?? [];
  world.goblinCamps.push(camp);
  return camp;
}

function makeRabbit(
  world: ReturnType<typeof createWorldState>,
  x: number,
  y: number
): Animal {
  const ani: Animal = {
    id: `ani_test_${world.nextId++}`,
    species: 'rabbit',
    x,
    y,
    vx: 0,
    vy: 0,
    facing: 1,
    walkPhase: 0,
    state: 'grazing',
    stateTimer: 2,
    targetPos: null,
    health: 7,
    maxHealth: 7,
    armorClass: 10,
    combatCooldown: 0,
    aggroTargetId: null,
    chargeTimer: 0,
    hasAntlers: false,
    scale: 1,
    coatColor: '#C29A70',
    fadeTimer: 0,
  };
  world.animals.push(ani);
  return ani;
}

test('v0.41.2c: ensureFoundingTentBuilder promove com 2 goblins priorizando scavenger/warrior comuns sobre shaman/Nêmesis', () => {
  const world = createWorldState(41201, undefined, undefined, { startingMode: 'genesis' });
  clearMapWater(world);
  const rng = createRng(41201);
  const camp = makeCamp(world);

  const shaman = createGoblinAgent(world, camp, 'shaman', camp.centerX - 20, camp.centerY, null, rng);
  const nemesisWarrior = createGoblinAgent(world, camp, 'warrior', camp.centerX + 20, camp.centerY, null, rng);
  nemesisWarrior.nemesis = {
    rank: 1,
    epithet: 'o Cruel',
    strength: 'bloodthirsty',
    weakness: 'cowardly_alone',
    promotedDay: 1,
    notoriety: 10,
    killsCount: 0,
    guildEncountersSurvived: 0,
    cheatedDeathUsed: false,
    deeds: [],
  };
  const commonWarrior = createGoblinAgent(world, camp, 'warrior', camp.centerX, camp.centerY + 18, null, rng);
  const commonScavenger = createGoblinAgent(world, camp, 'scavenger', camp.centerX, camp.centerY - 18, null, rng);

  // 1 goblin não promove
  assert.equal(ensureFoundingTentBuilder(world, camp, [commonScavenger]), null);
  assert.equal(commonScavenger.goblinRole, 'scavenger');

  // Com shaman + Nêmesis + warrior comum + scavenger comum → escolhe scavenger comum
  world.agents.push(shaman, nemesisWarrior, commonWarrior, commonScavenger);
  const picked1 = ensureFoundingTentBuilder(world, camp, [shaman, nemesisWarrior, commonWarrior, commonScavenger]);
  assert.equal(picked1?.id, commonScavenger.id);
  assert.equal(commonScavenger.goblinRole, 'tent_builder');
  assert.equal(shaman.goblinRole, 'shaman');
  assert.equal(nemesisWarrior.goblinRole, 'warrior');

  // Sem scavenger comum → escolhe warrior comum (não toca em shaman/Nêmesis)
  commonScavenger.goblinRole = 'archer';
  commonScavenger.alive = false;
  const picked2 = ensureFoundingTentBuilder(world, camp, [shaman, nemesisWarrior, commonWarrior]);
  assert.equal(picked2?.id, commonWarrior.id);
  assert.equal(commonWarrior.goblinRole, 'tent_builder');
  assert.equal(shaman.goblinRole, 'shaman');
  assert.equal(nemesisWarrior.goblinRole, 'warrior');

  // Já existe tent_builder vivo → não promove segundo
  commonWarrior.goblinRole = 'tent_builder';
  assert.equal(ensureFoundingTentBuilder(world, camp, [shaman, nemesisWarrior, commonWarrior]), null);

  // v0.41.2d: Tenda incompleta sem tent_builder vivo → promove sucessor para concluir a obra
  commonWarrior.goblinRole = 'warrior';
  const incompleteTent = {
    id: `str_t_${world.nextId++}`,
    kind: 'goblin_tent' as const,
    name: 'Tenda #1',
    villageId: camp.id,
    x: camp.centerX + 55,
    y: camp.centerY,
    buildProgress: 20,
    complete: false,
    level: 1 as const,
    targetLevel: 1 as const,
    upgrading: false,
    capacity: 3,
    roofColor: '#7B603F',
    woodTone: '#5A3E29',
    variant: 0,
  };
  world.structures.push(incompleteTent);
  const successor = ensureFoundingTentBuilder(world, camp, [shaman, nemesisWarrior, commonWarrior]);
  assert.equal(successor?.id, commonWarrior.id);
  assert.equal(commonWarrior.goblinRole, 'tent_builder');

  // Todas as tendas completas → não promove
  commonWarrior.goblinRole = 'warrior';
  incompleteTent.complete = true;
  assert.equal(ensureFoundingTentBuilder(world, camp, [shaman, nemesisWarrior, commonWarrior]), null);
});

test('v0.41.2c: pausa combinada de obra/coleta preserva carga parcial de lenha, entrega comida e libera caça com fome alta', () => {
  const world = createWorldState(41202, undefined, undefined, { startingMode: 'genesis' });
  clearMapWater(world);
  const rng = createRng(41202);
  world.time.dayProgress = 0.45;
  const camp = makeCamp(world, { food: 0, wood: 2 });

  const builder = createGoblinAgent(world, camp, 'tent_builder', camp.centerX + 60, camp.centerY, null, rng);
  builder.needs.hunger = GOBLIN_BUILDER_FAMINE_HUNGER_PAUSE;
  builder.carryingWood = 2; // carga parcial
  builder.carryingFood = 0;

  assert.equal(shouldTentBuilderPauseForHunger(camp, builder), true);
  assert.equal(
    shouldTentBuilderPauseForHunger({ ...camp, food: 12 }, { ...builder, needs: { ...builder.needs, hunger: GOBLIN_BUILDER_HUNGER_PAUSE - 1 } }),
    false
  );
  assert.equal(
    shouldTentBuilderPauseForHunger({ ...camp, food: 12 }, { ...builder, needs: { ...builder.needs, hunger: GOBLIN_BUILDER_HUNGER_PAUSE } }),
    true
  );

  const tent = {
    id: `str_tent_${world.nextId++}`,
    kind: 'goblin_tent' as const,
    name: 'Tenda Goblin #1',
    villageId: camp.id,
    x: camp.centerX + 60,
    y: camp.centerY - 24,
    buildProgress: 25,
    complete: false,
    level: 1 as const,
    targetLevel: 1 as const,
    upgrading: false,
    capacity: 3,
    roofColor: '#7B603F',
    woodTone: '#5A3E29',
    variant: 0,
  };
  world.structures.push(tent);
  world.resources.push({
    id: `res_tree_${world.nextId++}`,
    kind: 'tree',
    variant: 'oak',
    treeStage: 'adult',
    x: camp.centerX + 75,
    y: camp.centerY + 10,
    scale: 1,
    flipX: 1,
    amount: 5,
    maxAmount: 5,
    regenTimer: 0,
    swayOffset: 0,
    hitFlash: 0,
    fallProgress: 0,
    fallDirection: 1,
    growthProgress: 1,
    shakeTimer: 0,
  });
  const rabbit = makeRabbit(world, camp.centerX + 180, camp.centerY);
  world.agents.push(builder);

  // Com fome >= 70 e food === 0: pausa obra (buildProgress intacto), pausa corte de lenha,
  // preserva carryingWood = 2 e vai caçar o coelho!
  stepGoblinWorld(world, 0.25, rng);
  assert.equal(tent.buildProgress, 25, 'obra deve pausar quando builder está faminto');
  assert.equal(builder.carryingWood, 2, 'carga parcial de lenha deve ser preservada');
  assert.equal(builder.action, 'hunting', 'builder faminto deve entrar em caça');
  assert.notEqual(builder.action, 'chopping');

  // Com comida já carregada (parcial carryingFood = 2) e longe do centro → entrega comida sem perder lenha parcial
  world.animals = world.animals.filter((a) => a.id !== rabbit.id);
  builder.carryingFood = 2;
  builder.x = camp.centerX + 10;
  builder.y = camp.centerY + 16;
  builder.needs.hunger = GOBLIN_BUILDER_FAMINE_HUNGER_PAUSE + 4;
  stepGoblinWorld(world, 0.1, rng);
  assert.equal(builder.carryingFood, 0, 'comida parcial deve ser entregue');
  assert.equal(builder.carryingWood, 2, 'lenha parcial deve permanecer preservada');
  assert.ok(camp.food >= 1, 'comida entregue entra no estoque e pode ser consumida');

  // Mesmo com camp.food >= 10, se o builder estiver com fome >= 75 (após reatribuir/bypass), não fica preso no gatilho antigo
  assert.equal(
    shouldTentBuilderPauseForHunger({ ...camp, food: 15 }, { ...builder, needs: { ...builder.needs, hunger: 80 } }),
    true
  );
});

test('v0.41.2c: fome real (>= 95 e food === 0) causa morte por inanição mesmo dentro da tenda; fugitivos seguem isentos', () => {
  const world = createWorldState(41203, undefined, undefined, { startingMode: 'genesis' });
  clearMapWater(world);
  const rng = createRng(41203);
  world.animals = []; // sem animais: o alívio artificial em 92 foi removido
  world.time.dayProgress = 0.92; // noite

  const camp = makeCamp(world, { food: 0, wood: 0 });
  const starving = createGoblinAgent(world, camp, 'warrior', camp.centerX, camp.centerY, null, rng);
  starving.needs.hunger = GOBLIN_STARVATION_HUNGER_THRESHOLD;
  starving.needs.health = 20;
  starving.hp = Math.round((20 / 100) * starving.maxHp);
  starving.isInsideHouse = true; // dentro da tenda — cura não pode anular dano de fome
  starving.nemesis = {
    rank: 2,
    epithet: 'o Faminto',
    strength: 'bloodthirsty',
    weakness: 'cowardly_alone',
    promotedDay: 1,
    notoriety: 25,
    killsCount: 1,
    guildEncountersSurvived: 0,
    cheatedDeathUsed: false,
    deeds: [],
  };

  const fugitive = createGoblinAgent(world, camp, 'warrior', camp.centerX + 300, camp.centerY + 300, null, rng);
  fugitive.goblinCampId = null;
  fugitive.needs.hunger = 98;
  fugitive.needs.health = 100;
  fugitive.hp = fugitive.maxHp;

  world.agents.push(starving, fugitive);

  // Passo curto: hunger não recebe -8 artificial em 92 e saúde dentro da tenda cai
  const healthBefore = starving.needs.health;
  stepGoblinWorld(world, 2.0, rng);
  assert.ok(starving.needs.hunger >= GOBLIN_STARVATION_HUNGER_THRESHOLD, 'sem alívio artificial de fome');
  assert.ok(starving.needs.health < healthBefore, 'cura da tenda não deve anular dano de inanição');

  // Fugitivo segue isento de dano de fome e recebe alívio em >= 75
  assert.equal(fugitive.alive, true);
  assert.equal(fugitive.needs.health, 100);
  assert.ok(fugitive.needs.hunger < 98, 'fugitivo mantém alívio de forrageio em >= 75');

  // Continua até morrer por inanição (sem prêmio de abate em combate Nêmesis)
  for (let i = 0; i < 12 && starving.alive; i++) {
    stepGoblinWorld(world, 1.0, rng);
  }
  assert.equal(starving.alive, false, 'goblin faminto deve morrer por inanição em >= 95 com food === 0');
  assert.equal(Boolean(starving.nemesis?.rewardGranted), false, 'morte por inanição não concede prêmio Nêmesis de combate');
});

test('v0.41.2c: spawnFaunaNearGoblinCamps respeita raio 720px, terra seca e tetos 99, 100 e 120 (0 vilas e 1 vila distante)', () => {
  assert.equal(GOBLIN_CAMP_FAUNA_RADIUS, 720);
  assert.equal(GOBLIN_CAMP_FAUNA_MAX_PER_CAMP, 4);
  assert.equal(GOBLIN_CAMP_FAUNA_GLOBAL_CAP, 100);
  assert.equal(EMERGENCY_MAX_ALIVE_ANIMALS, 120);

  // Caso A: 0 vilas no Modo Gênesis
  const genesis = createWorldState(41204, undefined, undefined, { startingMode: 'genesis' });
  clearMapWater(genesis);
  const rngA = createRng(41204);
  genesis.villages = [];
  genesis.animals = [];
  genesis.time.season = 'Primavera';
  const campA = makeCamp(genesis, { centerX: 1600, centerY: 1600 });

  const spawned1 = spawnFaunaNearGoblinCamps(genesis, rngA);
  assert.equal(spawned1, 1);
  assert.equal(genesis.animals.length, 1);
  const ani = genesis.animals[0];
  assert.ok(Math.hypot(ani.x - campA.centerX, ani.y - campA.centerY) <= GOBLIN_CAMP_FAUNA_RADIUS);
  assert.equal(isPointInWater(ani.x, ani.y, genesis.map, 45), false);

  // Inverno: piso é 2 (com 2 vivos no raio, não gera mais)
  genesis.time.season = 'Inverno';
  makeRabbit(genesis, campA.centerX + 120, campA.centerY + 80);
  assert.equal(spawnFaunaNearGoblinCamps(genesis, rngA), 0);

  // Primavera com 3 vivos no raio: não excede o piso/teto
  genesis.time.season = 'Primavera';
  makeRabbit(genesis, campA.centerX - 120, campA.centerY + 80);
  assert.equal(spawnFaunaNearGoblinCamps(genesis, rngA), 0);

  // Caso B: 1 vila distante + limites globais 99, 100 e 120
  const worldB = createWorldState(41205);
  clearMapWater(worldB);
  const rngB = createRng(41205);
  worldB.animals = [];
  worldB.goblinCamps = [];
  const distantCamp = makeCamp(worldB, {
    centerX: worldB.map.width - 600,
    centerY: worldB.map.height - 600,
  });

  // 99 animais vivos distantes → repõe exatamente 1 (atingindo 100)
  for (let i = 0; i < 99; i++) {
    makeRabbit(worldB, 300 + (i % 10) * 20, 900 + Math.floor(i / 10) * 20);
  }
  assert.equal(worldB.animals.length, 99);
  assert.equal(spawnFaunaNearGoblinCamps(worldB, rngB), 1);
  assert.equal(worldB.animals.length, 100);
  assert.ok(
    Math.hypot(
      worldB.animals[99].x - distantCamp.centerX,
      worldB.animals[99].y - distantCamp.centerY
    ) <= GOBLIN_CAMP_FAUNA_RADIUS
  );

  // 100 animais vivos → bloqueia reposição goblin (0)
  assert.equal(spawnFaunaNearGoblinCamps(worldB, rngB), 0);
  assert.equal(worldB.animals.length, 100);

  // 120 animais vivos → bloqueia reposição goblin (0) e também bloqueia invocação divina (safety_cap)
  for (let i = 0; i < 20; i++) {
    makeRabbit(worldB, 300 + (i % 10) * 20, 1200 + Math.floor(i / 10) * 20);
  }
  assert.equal(worldB.animals.length, 120);
  assert.equal(spawnFaunaNearGoblinCamps(worldB, rngB), 0);
  const cappedSummon = summonDivineCreature(worldB, 'rabbit', 900, 900, true, rngB);
  assert.equal(cappedSummon.ok, false);
  assert.equal(cappedSummon.blockedReason, 'safety_cap');
});

test('v0.41.2c: bloqueio de respawn automático no Gênesis antes e após fundar vila, preservando mundos normais', () => {
  // Gênesis com 0 vilas
  const g0 = createWorldState(41206, undefined, undefined, { startingMode: 'genesis' });
  clearMapWater(g0);
  const rng0 = createRng(41206);
  g0.time.totalDays = 60;
  makeCamp(g0, { state: 'destroyed', destroyedDay: 10, respawnAfterDays: 25 });
  updateGoblinCampsDaily(g0, rng0);
  assert.equal(g0.goblinCamps?.filter((c) => c.state === 'active').length, 0);

  // Gênesis com 1 vila já fundada — continua bloqueando porque startingMode persiste!
  const g1 = createWorldState(41207, undefined, undefined, { startingMode: 'genesis' });
  clearMapWater(g1);
  const rng1 = createRng(41207);
  g1.villages.push({
    id: 'vil_genesis_1',
    name: 'Aldeia Nova',
    race: 'human',
    centerX: 800,
    centerY: 900,
    chunkCol: 0,
    chunkRow: 0,
    stockpile: { food: 20, wood: 20, stone: 5, herbs: 0, iron: 0, gold: 0 },
    techLevel: 1,
    history: [],
    reputation: 0,
  } as unknown as (typeof g1.villages)[number]);
  g1.time.totalDays = 60;
  makeCamp(g1, { state: 'destroyed', destroyedDay: 10, respawnAfterDays: 25 });
  updateGoblinCampsDaily(g1, rng1);
  assert.equal(g1.goblinCamps?.filter((c) => c.state === 'active').length, 0);

  // Mundo normal (mesmo com villages = []) continua refundando normalmente
  const normal = createWorldState(41208);
  clearMapWater(normal);
  const rngN = createRng(41208);
  normal.villages = [];
  normal.goblinCamps = [];
  normal.time.totalDays = 60;
  makeCamp(normal, { state: 'destroyed', destroyedDay: 10, respawnAfterDays: 25 });
  updateGoblinCampsDaily(normal, rngN);
  assert.equal(normal.goblinCamps?.filter((c) => c.state === 'active').length, 1);
  assert.equal(SAVE_VERSION, 1);
});

test('v0.41.2c: invocar contínuo respeita 299ms vs 300ms, mantém em ok/invalid_terrain e desarma em insufficient_faith/safety_cap', () => {
  assert.equal(SUMMON_CONTINUOUS_COOLDOWN_MS, 300);
  assert.equal(DIVINE_COOLDOWN_MS, 1500);

  const t0 = 10_000;
  const okOutcome = resolveContinuousSummonOutcome({ ok: true }, t0, 0);
  assert.equal(okOutcome.keepArmed, true);
  assert.equal(okOutcome.accepted, true);
  assert.equal(okOutcome.nextCooldownUntilMs, t0 + 300);

  // 299 ms bloqueia; 300 ms libera
  assert.equal(canTriggerContinuousSummon(t0 + 299, okOutcome.nextCooldownUntilMs), false);
  assert.equal(canTriggerContinuousSummon(t0 + 300, okOutcome.nextCooldownUntilMs), true);

  // invalid_terrain mantém armado sem avançar cooldown
  const terrainOutcome = resolveContinuousSummonOutcome(
    { ok: false, blockedReason: 'invalid_terrain' },
    t0 + 350,
    okOutcome.nextCooldownUntilMs
  );
  assert.equal(terrainOutcome.keepArmed, true);
  assert.equal(terrainOutcome.accepted, false);
  assert.equal(terrainOutcome.nextCooldownUntilMs, okOutcome.nextCooldownUntilMs);

  // insufficient_faith desarma (e consulta freeFaithMode real em summonDivineCreature)
  const worldFaith = createWorldState(41209, undefined, undefined, { startingMode: 'genesis' });
  worldFaith.freeFaithMode = false;
  worldFaith.divineFaith = 0;
  const failFaith = summonDivineCreature(worldFaith, 'goblin', 1000, 1000, worldFaith.freeFaithMode);
  assert.equal(failFaith.ok, false);
  assert.equal(failFaith.blockedReason, 'insufficient_faith');
  const faithOutcome = resolveContinuousSummonOutcome(failFaith, t0 + 400, 0);
  assert.equal(faithOutcome.keepArmed, false);

  // Com freeFaithMode = true, summonDivineCreature ignora custo mesmo com 0 Fé e mantém armado
  worldFaith.freeFaithMode = true;
  clearMapWater(worldFaith);
  const okFree = summonDivineCreature(worldFaith, 'rabbit', 1000, 1000, worldFaith.freeFaithMode);
  assert.equal(okFree.ok, true);
  assert.equal(resolveContinuousSummonOutcome(okFree, t0 + 450, 0).keepArmed, true);

  // safety_cap desarma
  const capOutcome = resolveContinuousSummonOutcome(
    { ok: false, blockedReason: 'safety_cap' },
    t0 + 500,
    okOutcome.nextCooldownUntilMs
  );
  assert.equal(capOutcome.keepArmed, false);
});
