import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorldState,
  DAYS_PER_SEASON,
  getDayPhase,
  isNightTime,
  pickCampfireSlot,
  pushWorldEvent,
  SECONDS_PER_DAY,
  setSimulationSpeed,
  stepWorld,
} from './engine';
import {
  arePointsSameSideOfRiver,
  formatSeedCode,
  getBridgeCrossingAxis,
  isBridgeActive,
  isPointInLake,
  isPointInWater,
  isPointOnBridge,
  sampleIslandRadiusScale,
  sampleRiverAtY,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from './mapGenerator';
import {
  FOUNDER_COUNT,
  HOUSE_CAPACITY,
  HOUSE_WOOD_COST,
  HUT_CAPACITY,
  HUT_WOOD_COST,
  UPGRADE_WOOD_COST,
} from './villages';
import type { ActiveBossThreat, GoblinRaidState, MapArchetype, Structure, Village } from '../types/world';
import { computeAgentMaxHp, getAnimalCombatProfile } from './combat';

test('inicia na Era Primitiva com Bando Fundador de 5 humanos, sem estruturas prontas e Seed VALE-XXXX', () => {
  const world = createWorldState(424242);

  assert.equal(world.map.width, WORLD_WIDTH);
  assert.equal(world.map.height, WORLD_HEIGHT);
  assert.match(world.seedCode, /^VALE-[A-Z0-9]{4}$/);
  assert.equal(world.seedCode, formatSeedCode(424242));
  assert.equal(world.eraLabel, 'Era Primitiva');

  const humanStructures = world.structures.filter(
    (s) =>
      s.kind !== 'goblin_tent' &&
      s.kind !== 'goblin_banner' &&
      s.kind !== 'goblin_totem' &&
      s.kind !== 'goblin_cage'
  );
  assert.equal(humanStructures.length, 0);
  assert.equal(world.discoveries.fire, false);
  assert.equal(world.discoveries.tools, false);
  assert.equal(world.discoveries.shelter, false);

  const founders = world.agents.filter((a) => a.species === 'human');
  assert.equal(founders.length, FOUNDER_COUNT);
  const uniqueNames = new Set(founders.map((a) => a.name));
  assert.equal(uniqueNames.size, FOUNDER_COUNT);
  assert.ok(
    founders.some((a) => a.traits.includes('Curioso')),
    'bando fundador deve incluir ao menos um habitante Curioso'
  );

  for (const agent of founders) {
    assert.equal(agent.species, 'human');
    assert.equal(agent.isInsideHouse, false);
    assert.equal(typeof agent.isProtagonist, 'boolean');
    assert.ok(Array.isArray(agent.traits));
    assert.equal(
      isPointInWater(agent.x, agent.y, world.map, 0),
      false,
      `fundador ${agent.name} não pode nascer dentro da água`
    );
  }
});

test('todos os 3 arquétipos procedurais cumprem garantias mínimas e Ilha Verde possui costa orgânica não-oval', () => {
  const archetypes: MapArchetype[] = ['winding_river', 'lake_basin', 'green_island'];

  for (const archetype of archetypes) {
    const world = createWorldState(123456, archetype);
    assert.equal(world.map.archetype, archetype);

    const center = world.villages[0];
    assert.equal(
      isPointInWater(center.centerX, center.centerY, world.map, 20),
      false,
      `centro do bando no arquétipo ${archetype} deve estar em terra firme`
    );

    const hasWater =
      world.map.river.length > 0 ||
      world.map.lakes.length > 0 ||
      Boolean(world.map.islandCenter);
    assert.equal(hasWater, true, `arquétipo ${archetype} deve possuir água`);

    const nearbyTrees = world.resources.filter(
      (r) => r.kind === 'tree' && Math.hypot(r.x - center.centerX, r.y - center.centerY) <= 460
    );
    const nearbyBushes = world.resources.filter(
      (r) =>
        r.kind === 'berry_bush' &&
        Math.hypot(r.x - center.centerX, r.y - center.centerY) <= 460
    );

    assert.ok(
      nearbyTrees.length >= 6,
      `arquétipo ${archetype}: esperava >= 6 árvores alcançáveis, obteve ${nearbyTrees.length}`
    );
    assert.ok(
      nearbyBushes.length >= 5,
      `arquétipo ${archetype}: esperava >= 5 arbustos alcançáveis, obteve ${nearbyBushes.length}`
    );
    assert.ok(
      world.animals.length >= 8,
      `arquétipo ${archetype}: esperava >= 8 cervos, obteve ${world.animals.length}`
    );

    if (archetype === 'green_island') {
      assert.ok(
        world.map.coastHarmonics && world.map.coastHarmonics.length >= 4,
        'Ilha Verde deve possuir harmônicos orgânicos na costa'
      );
      let minR = Infinity;
      let maxR = -Infinity;
      for (let i = 0; i < 64; i++) {
        const s = sampleIslandRadiusScale((i / 64) * Math.PI * 2, world.map.coastHarmonics);
        if (s < minR) minR = s;
        if (s > maxR) maxR = s;
      }
      assert.ok(
        maxR - minR >= 0.14,
        `costa da Ilha Verde deve variar organicamente (diff=${(maxR - minR).toFixed(3)})`
      );
    }
  }
});

test('descobertas orgânicas evoluem Fogo -> Ferramentas/Lanças -> Primeiros Abrigos e acendem fogueira', () => {
  const world = createWorldState(88888, 'winding_river');
  setSimulationSpeed(world, 5);

  for (let i = 0; i < 1100; i++) {
    stepWorld(world, 0.05);
    if (world.discoveries.fire && world.discoveries.tools && world.discoveries.shelter) {
      break;
    }
  }

  assert.equal(world.discoveries.fire, true, 'deve descobrir o Fogo organicamente');
  assert.equal(world.discoveries.tools, true, 'deve descobrir Ferramentas/Lanças organicamente');
  assert.equal(world.discoveries.shelter, true, 'deve descobrir Primeiros Abrigos organicamente');

  const campfire = world.structures.find((s) => s.kind === 'campfire');
  assert.ok(campfire, 'descoberta do Fogo deve criar a fogueira central');

  const discoveryEvents = world.events.filter((e) => e.type === 'discovery');
  assert.ok(
    discoveryEvents.length >= 3,
    `esperava >= 3 eventos de descoberta, obteve ${discoveryEvents.length}`
  );
  assert.ok(
    world.pendingSounds.includes('discovery'),
    'descobertas devem enfileirar o sino sonoro'
  );
});

test('construções iniciam como canteiro 0% -> Abrigo Primitivo (Nível 1) e evoluem para Casa de Madeira (Nível 2)', () => {
  const world = createWorldState(777, 'winding_river');
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.villages[0].wood = HUT_WOOD_COST + 4;
  setSimulationSpeed(world, 5);

  // Passo 1: primeira obra inicia em 0% (nunca nasce pronta)
  let sawUnderConstruction = false;
  let sawBuildDust = false;
  for (let i = 0; i < 320; i++) {
    stepWorld(world, 0.045);
    const site = world.structures.find((s) => s.kind === 'house' && !s.complete);
    if (site) sawUnderConstruction = true;
    if (world.pendingEffects.some((e) => e.kind === 'build_dust')) sawBuildDust = true;
    if (world.structures.some((s) => s.kind === 'house' && s.complete)) break;
  }

  assert.equal(sawUnderConstruction, true, 'casa deve passar por canteiro de obras antes de ficar pronta');
  assert.equal(sawBuildDust, true, 'construção deve emitir partículas de serragem/poeira');

  const firstHut = world.structures.find((s) => s.kind === 'house' && s.complete);
  assert.ok(firstHut, 'primeiro abrigo deve ser concluído');
  assert.equal(firstHut.level, 1, 'primeiro abrigo deve ser Abrigo Primitivo (Nível 1)');
  assert.equal(firstHut.capacity, HUT_CAPACITY);

  // Passo 2: com mais madeira, constrói o 2º abrigo e evolui/constrói Casa de Madeira (Nível 2)
  world.villages[0].wood = HUT_WOOD_COST + HOUSE_WOOD_COST + UPGRADE_WOOD_COST + 30;
  for (let i = 0; i < 1200; i++) {
    stepWorld(world, 0.045);
    if (world.structures.some((s) => s.kind === 'house' && s.complete && s.level === 2)) {
      break;
    }
  }

  const level2House = world.structures.find(
    (s) => s.kind === 'house' && s.complete && s.level === 2
  );
  assert.ok(level2House, 'aldeia madura deve evoluir/construir Casa de Madeira (Nível 2)');
  assert.equal(level2House.capacity, HOUSE_CAPACITY);
  assert.ok(
    world.eraLabel === 'Aldeia de Madeira' || world.eraLabel === 'Aldeia Agrícola',
    `esperava era madura, obteve ${world.eraLabel}`
  );
});

test('corte vivo de árvores gera tremor/lascas e completa ciclo adult -> falling -> stump -> sapling -> adult', () => {
  const world = createWorldState(321, 'winding_river');
  world.discoveries.fire = true;
  world.discoveries.tools = true;

  const tree = world.resources.find((r) => r.kind === 'tree')!;
  tree.amount = 1;
  tree.treeStage = 'adult';

  const chopper = world.agents.find((a) => a.lifeStage === 'adult')!;
  chopper.action = 'chopping';
  chopper.targetId = tree.id;
  chopper.x = tree.x - 16;
  chopper.y = tree.y;
  chopper.needs.hunger = 10;
  chopper.needs.energy = 90;

  setSimulationSpeed(world, 2);

  const getStage = () => tree.treeStage;
  let sawChopChips = false;
  let sawFalling = false;
  let sawStump = false;
  for (let i = 0; i < 160; i++) {
    stepWorld(world, 0.05);
    if (world.pendingEffects.some((e) => e.kind === 'chop_chips')) sawChopChips = true;
    if (getStage() === 'falling') sawFalling = true;
    if (getStage() === 'stump') {
      sawStump = true;
      break;
    }
  }

  assert.equal(sawChopChips, true, 'machadada deve emitir lascas/folhas');
  assert.equal(sawFalling, true, 'árvore derrubada deve animar queda (falling)');
  assert.equal(sawStump, true, 'após tombar, árvore deve virar toco (stump)');

  // Avança o temporizador do toco -> broto (sapling) -> adulta (adult)
  setSimulationSpeed(world, 5);
  let sawSapling = false;
  for (let i = 0; i < 1600; i++) {
    stepWorld(world, 0.05);
    if (getStage() === 'sapling') sawSapling = true;
    if (sawSapling && getStage() === 'adult') break;
  }

  assert.equal(sawSapling, true, 'toco deve rebrotar como muda (sapling)');
  assert.equal(tree.treeStage, 'adult', 'muda deve crescer de volta para árvore adulta');
  assert.equal(tree.amount, tree.maxAmount);
});

test('à noite moradores entram fisicamente em casa (isInsideHouse), saem ao amanhecer e sem-teto nunca dormem na ponte', () => {
  const world = createWorldState(555, 'winding_river');
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.villages[0].wood = HUT_WOOD_COST + 10;
  setSimulationSpeed(world, 5);

  // Constrói primeira casa
  for (let i = 0; i < 400; i++) {
    stepWorld(world, 0.045);
    if (world.structures.some((s) => s.kind === 'house' && s.complete)) break;
  }
  const home = world.structures.find((s) => s.kind === 'house' && s.complete)!;
  assert.ok(home, 'deve existir casa concluída para teste de abrigo');

  // Garante noite e baixa energia para recolhimento imediato
  world.time.dayProgress = 0.86;
  for (const ag of world.agents) {
    ag.needs.hunger = 10;
    ag.needs.energy = 35;
  }

  setSimulationSpeed(world, 2);
  let sawInside = false;
  for (let i = 0; i < 240; i++) {
    stepWorld(world, 0.05);
    if (world.agents.some((a) => a.isInsideHouse)) {
      sawInside = true;
      break;
    }
  }
  assert.equal(sawInside, true, 'moradores com casa devem entrar fisicamente para dormir à noite');

  // Nenhum habitante descansando pode estar sobre a ponte ou água
  for (const ag of world.agents) {
    if (ag.action === 'resting' && !ag.isInsideHouse) {
      assert.equal(
        isPointOnBridge(ag.x, ag.y, world.map.bridge),
        false,
        `${ag.name} não pode dormir sobre a ponte`
      );
      assert.equal(
        isPointInWater(ag.x, ag.y, world.map, 0),
        false,
        `${ag.name} não pode dormir dentro da água`
      );
    }
  }

  // Amanhecer: moradores acordam e saem de casa pela porta
  world.time.dayProgress = 0.25;
  for (const ag of world.agents) {
    ag.needs.energy = 95;
  }
  for (let i = 0; i < 40; i++) {
    stepWorld(world, 0.05);
  }
  assert.equal(
    world.agents.some((a) => a.isInsideHouse),
    false,
    'moradores devem sair de casa ao amanhecer'
  );
});

test('ciclo contínuo Dia/Noite de 150s, fases do dia, pausa e mudança de estação funcionam', () => {
  assert.equal(SECONDS_PER_DAY, 150);
  assert.equal(getDayPhase(0.26), 'Manhã');
  assert.equal(getDayPhase(0.5), 'Meio-Dia');
  assert.equal(getDayPhase(0.74), 'Entardecer');
  assert.equal(getDayPhase(0.9), 'Noite');
  assert.equal(isNightTime(0.9), true);
  assert.equal(isNightTime(0.5), false);

  const world = createWorldState(10101);
  const initialDayProgress = world.time.dayProgress;

  setSimulationSpeed(world, 0);
  stepWorld(world, 0.05);
  assert.equal(world.time.dayProgress, initialDayProgress);

  world.discoveries.fire = true;
  world.time.dayProgress = 0.85;
  setSimulationSpeed(world, 2);
  for (let i = 0; i < 40; i++) {
    stepWorld(world, 0.05);
  }
  assert.equal(world.time.dayPhase, 'Noite');
  assert.ok(
    world.agents.some((a) => a.action === 'resting' || a.heldItem === 'torch'),
    'à noite habitantes devem se recolher para descansar ou portar tocha'
  );

  setSimulationSpeed(world, 5);
  const stepsForSeason = Math.ceil((SECONDS_PER_DAY * DAYS_PER_SEASON) / (0.05 * 5)) + 10;
  for (let i = 0; i < stepsForSeason; i++) {
    stepWorld(world, 0.05);
  }

  assert.equal(world.time.season, 'Verão');
  assert.ok(
    world.events.some((e) => e.type === 'season'),
    'mudança de estação deve gerar evento na crônica'
  );
});

test('arbustos regeneram após colheita, cervos fogem de caçadores e velhice registra morte natural', () => {
  const world = createWorldState(999);
  const bush = world.resources.find((r) => r.kind === 'berry_bush')!;
  bush.amount = 0;
  bush.regenTimer = 0;

  const deer = world.animals[0];
  const adult = world.agents.find((a) => a.lifeStage === 'adult')!;
  adult.action = 'hunting';
  adult.heldItem = 'spear';
  adult.targetId = deer.id;
  adult.x = deer.x - 60;
  adult.y = deer.y;

  setSimulationSpeed(world, 2);
  stepWorld(world, 0.05);
  assert.equal(deer.state, 'fleeing', 'cervo deve fugir quando caçador se aproxima');

  let sawBushRegen = false;
  for (let i = 0; i < 260; i++) {
    stepWorld(world, 0.05);
    if (bush.amount >= 1) {
      sawBushRegen = true;
      break;
    }
  }
  assert.equal(sawBushRegen, true, 'arbusto vazio deve regenerar frutas com o tempo');

  const elder = world.agents.find((a) => a.lifeStage === 'elder') ?? world.agents[0];
  elder.age = elder.maxAge - 0.0001;
  setSimulationSpeed(world, 5);
  for (let i = 0; i < 30; i++) {
    stepWorld(world, 0.05);
  }
  assert.equal(elder.alive, false);
  assert.ok(
    world.events.some((e) => e.type === 'death' && e.message.includes(elder.name)),
    'morte natural deve registrar evento com nome do habitante'
  );
});

test('herança genética segue distribuição 40% pai / 40% mãe / 20% inédita e eleva chance de Afinidade Mágica', async () => {
  const { inheritPersonalityAndTraits, inheritAppearance } = await import('./traits');
  const { createRng } = await import('./mapGenerator');

  const rng = createRng(202605);
  const father = {
    personality: 'Corajoso' as const,
    innateTraits: ['Trabalhador' as const, 'Afinidade Mágica' as const],
    appearance: {
      skinTone: '#F0C6A2',
      hairColor: '#3B281E',
      originalHairColor: '#3B281E',
      tunicColor: '#BA5A3D',
      tunicAccent: '#E5B47A',
      hairStyle: 'short' as const,
      beardStyle: 'short' as const,
      outfitDetail: 'vest' as const,
    },
  };
  const mother = {
    personality: 'Pacífico' as const,
    innateTraits: ['Generoso' as const],
    appearance: {
      skinTone: '#8D5A3B',
      hairColor: '#BC8640',
      originalHairColor: '#BC8640',
      tunicColor: '#4A745E',
      tunicAccent: '#C6D4B4',
      hairStyle: 'braids' as const,
      beardStyle: 'none' as const,
      outfitDetail: 'apron' as const,
    },
  };

  let fromFather = 0;
  let fromMother = 0;
  let novel = 0;
  let magicCount = 0;
  const samples = 400;

  for (let i = 0; i < samples; i++) {
    const childTraits = inheritPersonalityAndTraits(father, mother, rng);
    if (childTraits.personality === father.personality) fromFather++;
    else if (childTraits.personality === mother.personality) fromMother++;
    else novel++;

    if (childTraits.innateTraits.includes('Afinidade Mágica')) magicCount++;

    const childApp = inheritAppearance(father, mother, rng, 'child');
    assert.ok(childApp.skinTone.startsWith('#'));
    assert.ok(childApp.originalHairColor.startsWith('#'));
  }

  assert.ok(fromFather >= 125 && fromFather <= 195, `esperava ~40% pai, obteve ${fromFather}/${samples}`);
  assert.ok(fromMother >= 125 && fromMother <= 195, `esperava ~40% mãe, obteve ${fromMother}/${samples}`);
  assert.ok(novel >= 50 && novel <= 115, `esperava ~20% inédita, obteve ${novel}/${samples}`);
  assert.ok(
    magicCount >= 180 && magicCount <= 265,
    `Afinidade Mágica de 1 dos pais deve herdar em ~55% dos filhos, obteve ${magicCount}/${samples}`
  );
});

test('casais formam-se organicamente sem parentesco próximo, geram filhos com vínculos e sofrem Luto na perda', async () => {
  const { adjustAffinity, formCouple, spawnChildForCouple, handleAgentLoss, areCloseKin } =
    await import('./social');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(314159, 'winding_river');
  const rng = createRng(98765);

  // Casa concluída para acomodar casal e filho
  world.structures.push({
    id: `str_${world.nextId++}`,
    kind: 'house',
    name: 'Abrigo Primitivo 1',
    villageId: world.villages[0].id,
    x: world.villages[0].centerX + 120,
    y: world.villages[0].centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 4,
    roofColor: '#C69750',
    woodTone: '#B28256',
    variant: 0,
  });

  const adults = world.agents.filter((a) => a.lifeStage === 'adult');
  assert.ok(adults.length >= 2);
  const [a, b] = adults;

  adjustAffinity(a, b, 55, world, 'campfire');
  assert.ok((a.relationships[b.id]?.affinity ?? 0) > 30);

  const formed = formCouple(a, b, world);
  assert.equal(formed, true, 'dois adultos sem parentesco devem formar casal');
  assert.equal(a.partnerId, b.id);
  assert.equal(b.partnerId, a.id);
  assert.ok(a.homeId && a.homeId === b.homeId, 'casal deve compartilhar a mesma casa');

  const child = spawnChildForCouple(a, b, world, rng);
  assert.ok(child, 'casal com casa deve poder ter filho');
  assert.deepEqual(child.parents, [a.id, b.id]);
  assert.ok(a.childrenIds.includes(child.id));
  assert.equal(areCloseKin(a, child), true, 'pai e filho devem ser bloqueados para romance');
  assert.ok(
    child.diary.some((d) => d.category === 'birth' && d.text.includes(a.name)),
    'diário do filho deve registrar o nascimento com o nome dos pais'
  );

  // Perda do parceiro gera Luto e registro no Diário Vivo
  b.alive = false;
  handleAgentLoss(b, world);
  assert.equal(a.partnerId, null);
  assert.ok(a.acquiredTraits.includes('Luto'), 'parceiro enlutado deve receber o traço adquirido Luto');
  assert.ok(
    a.diary.some((d) => d.category === 'loss' && d.text.includes(b.name)),
    'diário deve registrar a perda do ente querido'
  );
});

test('descoberta orgânica da Agricultura cria hortas, profissões são atribuídas e Maestria evolui Aprendiz -> Experiente -> Mestre', async () => {
  const { grantMasteryXp, updateVillageProfessions } = await import('./professions');
  const world = createWorldState(606060, 'winding_river');
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.discoveries.agricultureProgress = 96;
  world.villages[0].wood = 20;

  setSimulationSpeed(world, 5);
  for (let i = 0; i < 60; i++) {
    stepWorld(world, 0.05);
    if (world.discoveries.agriculture) break;
  }

  assert.equal(world.discoveries.agriculture, true, 'Agricultura deve desbloquear organicamente');
  assert.ok(world.farmPlots.length >= 2, `Agricultura deve criar hortas na aldeia (obteve ${world.farmPlots.length})`);
  assert.equal(world.eraLabel, 'Aldeia Agrícola');

  updateVillageProfessions(world);
  const adults = world.agents.filter((a) => a.species === 'human' && a.lifeStage !== 'child');
  assert.ok(
    adults.some((a) => a.profession === 'Fazendeiro'),
    'após Agricultura, ao menos um adulto deve assumir o ofício de Fazendeiro'
  );
  assert.ok(
    adults.every((a) => a.profession !== 'Sobrevivente'),
    'adultos devem evoluir de Sobrevivente para profissões reais'
  );

  const worker = adults[0];
  worker.mastery = 'Aprendiz';
  worker.masteryXp = 0;
  grantMasteryXp(worker, 120, world);
  assert.equal(worker.mastery, 'Experiente');
  grantMasteryXp(worker, 240, world);
  assert.equal(worker.mastery, 'Mestre');
  assert.ok(
    worker.diary.some((d) => d.category === 'profession' && d.text.includes('Mestre')),
    'promoção a Mestre deve ser registrada no Diário Vivo'
  );
});

test('Utility AI reflete Personalidade Base e Traços Inatos nas pontuações e limiar de descanso', async () => {
  const { scoreProductiveActivities, getDayRestEnergyThreshold } = await import('./utilityAI');
  const world = createWorldState(717171, 'winding_river');
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.discoveries.agriculture = true;
  world.farmPlots.push({
    id: 'farm_test_1',
    villageId: world.villages[0].id,
    x: world.villages[0].centerX + 100,
    y: world.villages[0].centerY + 40,
    width: 68,
    height: 44,
    stage: 'ripe',
    growth: 100,
    tended: 80,
    cropKind: 'wheat',
  });

  const baseAgent = world.agents.find((a) => a.lifeStage === 'adult')!;
  baseAgent.profession = 'Sobrevivente';
  baseAgent.innateTraits = [];

  const braveAgent = { ...baseAgent, personality: 'Corajoso' as const };
  const peacefulAgent = { ...baseAgent, personality: 'Pacífico' as const };
  const socialAgent = { ...baseAgent, personality: 'Sociável' as const };

  const braveScores = scoreProductiveActivities(braveAgent, world);
  const peacefulScores = scoreProductiveActivities(peacefulAgent, world);
  const socialScores = scoreProductiveActivities(socialAgent, world);

  assert.ok(
    braveScores.hunting > peacefulScores.hunting,
    'Corajoso deve pontuar caça acima de Pacífico'
  );
  assert.ok(
    peacefulScores.farming > braveScores.farming && peacefulScores.fishing > braveScores.fishing,
    'Pacífico deve preferir horta e pesca em relação a Corajoso'
  );
  assert.ok(
    socialScores.socializing > braveScores.socializing,
    'Sociável deve priorizar socialização na fogueira'
  );

  const lazyThreshold = getDayRestEnergyThreshold({
    innateTraits: ['Preguiçoso'],
    lifeStage: 'adult',
  });
  const diligentThreshold = getDayRestEnergyThreshold({
    innateTraits: ['Trabalhador'],
    lifeStage: 'adult',
  });
  assert.ok(
    lazyThreshold > diligentThreshold,
    'Preguiçoso deve descansar bem mais cedo que Trabalhador'
  );
});

test('calibração 5 dias: aldeia constrói >1 moradia, evolui para Casa de Madeira (Nv.2) e forma pelo menos 1 casal orgânico', () => {
  const cases: Array<{ seed: number; archetype: MapArchetype }> = [
    { seed: 202610, archetype: 'winding_river' },
    { seed: 8158, archetype: 'green_island' },
  ];

  for (const { seed, archetype } of cases) {
    const world = createWorldState(seed, archetype);
    setSimulationSpeed(world, 5);

    let observedCoupleIds: [string, string] | null = null;
    // Simula até 5 dias completos (5 * 150s = 750s simulados = 3000 passos a 0.05s * 5x)
    const maxSteps = Math.ceil((5 * SECONDS_PER_DAY) / (0.05 * 5));
    for (let i = 0; i < maxSteps; i++) {
      stepWorld(world, 0.05);
      if (!observedCoupleIds) {
        const partnerA = world.agents.find((a) => a.alive && a.species === 'human' && a.partnerId !== null && a.homeId !== null);
        const partnerB = partnerA ? world.agents.find((a) => a.id === partnerA.partnerId) : undefined;
        if (partnerA && partnerB && partnerB.partnerId === partnerA.id && partnerA.homeId === partnerB.homeId) {
          observedCoupleIds = [partnerA.id, partnerB.id];
        }
      }
      if (world.time.totalDays > 5) break;
    }

    const houses = world.structures.filter((s) => s.kind === 'house');
    const completedHouses = houses.filter((s) => s.complete);
    const hasLevel2 = completedHouses.some((s) => s.level >= 2);
    const hasBuilder = world.agents.some((a) => a.alive && a.profession === 'Construtor');

    assert.equal(
      hasBuilder,
      true,
      `[${archetype} #${seed}] após descobrir Abrigos, ao menos 1 adulto deve atuar como Construtor`
    );
    assert.ok(
      houses.length >= 2,
      `[${archetype} #${seed}] em até 5 dias deve construir mais de 1 moradia (obteve ${houses.length})`
    );
    assert.equal(
      hasLevel2,
      true,
      `[${archetype} #${seed}] em até 5 dias deve evoluir/construir Casa de Madeira Nv.2 (casas=${houses.map((h) => `${h.name}:L${h.level}:${h.complete}`).join(', ')})`
    );
    assert.ok(
      observedCoupleIds !== null,
      `[${archetype} #${seed}] em até 5 dias deve formar pelo menos 1 casal orgânico dividindo a mesma casa`
    );
  }
});

test('balões de fala em texto ativam a partir de zoom >= 1.25 e sempre exibem o habitante selecionado (máx. 2)', async () => {
  const { selectActiveTextSpeechIds, SPEECH_TEXT_MIN_ZOOM } = await import(
    '../render/canvasRenderer'
  );
  assert.equal(SPEECH_TEXT_MIN_ZOOM, 1.25);

  const world = createWorldState(40404, 'winding_river');
  const campfireX = world.villages[0].centerX;
  const campfireY = world.villages[0].centerY;
  world.structures.push({
    id: 'str_fire_test',
    kind: 'campfire',
    name: 'Fogueira Central',
    villageId: world.villages[0].id,
    x: campfireX,
    y: campfireY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#8B5A2B',
    woodTone: '#8B5A2B',
    variant: 0,
  });

  const [a0, a1, a2] = world.agents;
  a0.x = campfireX + 300;
  a0.y = campfireY;
  a0.speech = { text: 'Fala do selecionado.', timer: 4, priority: 2 };

  a1.x = campfireX + 30;
  a1.y = campfireY + 10;
  a1.action = 'socializing';
  a1.speech = { text: 'Conversa na fogueira!', timer: 4, priority: 5 };

  a2.x = campfireX + 260;
  a2.y = campfireY + 40;
  a2.speech = { text: 'Outra fala distante.', timer: 4, priority: 3 };

  // 1. Zoom aberto (< 1.25) sem seleção: 0 balões de texto
  const zoomedOutNone = selectActiveTextSpeechIds(
    world,
    { x: campfireX, y: campfireY, zoom: 1.0 },
    null
  );
  assert.equal(zoomedOutNone.size, 0);

  // 2. Zoom aberto (< 1.25) COM habitante selecionado: sempre exibe o selecionado
  const zoomedOutSelected = selectActiveTextSpeechIds(
    world,
    { x: campfireX, y: campfireY, zoom: 1.0 },
    { type: 'agent', id: a0.id }
  );
  assert.equal(zoomedOutSelected.size, 1);
  assert.equal(zoomedOutSelected.has(a0.id), true);

  // 3. Zoom >= 1.25 com 3 falantes: limite de 2 priorizando selecionado + fogueira
  const zoomedIn = selectActiveTextSpeechIds(
    world,
    { x: campfireX, y: campfireY, zoom: 1.3 },
    { type: 'agent', id: a0.id }
  );
  assert.equal(zoomedIn.size, 2);
  assert.equal(zoomedIn.has(a0.id), true, 'deve priorizar o habitante selecionado');
  assert.equal(zoomedIn.has(a1.id), true, 'deve priorizar diálogo na fogueira');
  assert.equal(zoomedIn.has(a2.id), false, 'deve respeitar teto de 2 balões simultâneos');
});

test('Pack 1: arbustos e árvores frutíferas alternam 3 fases visuais, emitem folhas ao colher e entram em dormência no Inverno', async () => {
  const { getForageSpritePhase } = await import('../render/spriteAssets');

  // Regra exata de fases: >60% full, 1..60% half, 0% empty
  assert.equal(getForageSpritePhase(4, 4), 'full');
  assert.equal(getForageSpritePhase(3, 4), 'full');
  assert.equal(getForageSpritePhase(2, 4), 'half');
  assert.equal(getForageSpritePhase(1, 4), 'half');
  assert.equal(getForageSpritePhase(0, 4), 'empty');
  assert.equal(getForageSpritePhase(5, 5), 'full');
  assert.equal(getForageSpritePhase(4, 5), 'full');
  assert.equal(getForageSpritePhase(3, 5), 'half');
  assert.equal(getForageSpritePhase(0, 5), 'empty');

  const world = createWorldState(51515, 'winding_river');
  const fruitTrees = world.resources.filter((r) => r.kind === 'fruit_tree');
  assert.ok(fruitTrees.length >= 6, `esperava >= 6 árvores frutíferas, obteve ${fruitTrees.length}`);

  for (const ft of fruitTrees) {
    assert.ok(ft.scale >= 0.89 && ft.scale <= 1.11, `escala fora de 90%-110%: ${ft.scale}`);
    assert.ok(ft.flipX === 1 || ft.flipX === -1);
  }

  // Colheita em árvore frutífera reduz frutos, balança copa e emite partículas de folhas
  const targetTree = fruitTrees[0];
  targetTree.amount = 4; // 80% -> full
  const forager = world.agents.find((a) => a.lifeStage === 'adult')!;
  forager.action = 'foraging';
  forager.targetId = targetTree.id;
  forager.x = targetTree.x - 16;
  forager.y = targetTree.y + 8;
  forager.needs.hunger = 10;
  forager.needs.energy = 90;
  forager.carryingFood = 0;

  setSimulationSpeed(world, 2);
  let sawLeaves = false;
  for (let i = 0; i < 60; i++) {
    stepWorld(world, 0.05);
    if (world.pendingEffects.some((e) => e.kind === 'forage_leaves')) {
      sawLeaves = true;
      break;
    }
  }
  assert.equal(sawLeaves, true, 'colher frutas deve emitir partículas de folhas');
  assert.equal(targetTree.amount, 3, 'árvore frutífera deve cair de 4 para 3 (fase half)');
  assert.equal(getForageSpritePhase(targetTree.amount, targetTree.maxAmount), 'half');
  assert.ok(forager.carryingFood >= 3, 'árvore frutífera deve render alimento ao coletor');

  // No Inverno, arbustos e árvores frutíferas ficam dormentes (não regeneram)
  world.time.season = 'Inverno';
  targetTree.amount = 0;
  targetTree.regenTimer = 0;
  setSimulationSpeed(world, 5);
  for (let i = 0; i < 200; i++) {
    stepWorld(world, 0.05);
  }
  assert.equal(targetTree.amount, 0, 'no Inverno árvore frutífera não deve regenerar');

  // Na Primavera, regenera organicamente
  world.time.season = 'Primavera';
  for (let i = 0; i < 220; i++) {
    stepWorld(world, 0.05);
    if (targetTree.amount > 0) break;
  }
  assert.ok(targetTree.amount >= 1, 'na Primavera árvore frutífera deve regenerar frutos');
});

test('Pack 1: fauna diversa (cervos, coelhos e javalis) com carne proporcional e rochas pintadas com escala/flip', async () => {
  const { getAnimalSpeciesStats } = await import('./engine');
  const archetypes: MapArchetype[] = ['winding_river', 'lake_basin', 'green_island'];

  for (const archetype of archetypes) {
    const world = createWorldState(90909, archetype);
    const deer = world.animals.filter((a) => a.species === 'deer');
    const rabbits = world.animals.filter((a) => a.species === 'rabbit');
    const boars = world.animals.filter((a) => a.species === 'boar');

    assert.ok(deer.length >= 8, `[${archetype}] esperava >= 8 cervos, obteve ${deer.length}`);
    assert.ok(rabbits.length >= 4, `[${archetype}] esperava >= 4 coelhos, obteve ${rabbits.length}`);
    assert.ok(boars.length >= 3, `[${archetype}] esperava >= 3 javalis, obteve ${boars.length}`);

    const rocks = world.map.decor.filter((d) => d.kind === 'rock' || d.kind === 'coastal_rock');
    assert.ok(rocks.length >= 10, `[${archetype}] esperava >= 10 rochas pintadas, obteve ${rocks.length}`);
    for (const rock of rocks) {
      assert.ok(rock.scale >= 0.79 && rock.scale <= 1.26, `escala de rocha fora de 0.80..1.25: ${rock.scale}`);
      assert.ok(rock.flipX === 1 || rock.flipX === -1);
    }
  }

  const rabbitStats = getAnimalSpeciesStats('rabbit');
  const deerStats = getAnimalSpeciesStats('deer');
  const boarStats = getAnimalSpeciesStats('boar');
  assert.ok(
    rabbitStats.meatYield < deerStats.meatYield && deerStats.meatYield < boarStats.meatYield,
    'rendimento de carne deve escalar: coelho < cervo < javali'
  );

  // Caçar um javali entrega carne proporcional (8) e registra evento específico
  const world = createWorldState(90909, 'winding_river');
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  const boar = world.animals.find((a) => a.species === 'boar')!;
  boar.health = 2;
  const hunter = world.agents.find((a) => a.lifeStage === 'adult')!;
  hunter.action = 'hunting';
  hunter.heldItem = 'spear';
  hunter.targetId = boar.id;
  hunter.actionTimer = 15;
  hunter.carryingFood = 0;
  hunter.x = boar.x - 10;
  hunter.y = boar.y;
  hunter.needs.hunger = 10;
  hunter.needs.energy = 90;

  setSimulationSpeed(world, 2);
  for (let tick = 0; tick < 80 && boar.state !== 'dead'; tick++) {
    stepWorld(world, 0.05);
  }
  assert.equal(boar.state, 'dead', 'javali abatido deve ficar morto');
  assert.equal(hunter.carryingFood, boarStats.meatYield, 'caçador deve carregar carne proporcional do javali');
  assert.equal(hunter.carryingMeat, true, 'caçador deve sinalizar carne de caça após abate');
  assert.ok(
    world.events.some((e) => e.type === 'hunt' && e.message.includes('javali')),
    'evento de caçada deve identificar a espécie abatida'
  );
});

test('v0.11.5: eventos da Crônica carregam target navegável e marcos emitem cues love_heart e mastery_glow', async () => {
  const { formCouple, spawnChildForCouple } = await import('./social');
  const { grantMasteryXp } = await import('./professions');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(202611, 'winding_river');
  assert.ok(
    world.events[0]?.target &&
      typeof world.events[0].target.x === 'number' &&
      typeof world.events[0].target.y === 'number',
    'evento inicial de fundação deve incluir coordenadas target'
  );

  world.structures.push({
    id: `str_${world.nextId++}`,
    kind: 'house',
    name: 'Casa de Madeira 1',
    villageId: world.villages[0].id,
    x: world.villages[0].centerX + 120,
    y: world.villages[0].centerY,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 4,
    roofColor: '#C69750',
    woodTone: '#B28256',
    variant: 0,
  });

  const adults = world.agents.filter((a) => a.lifeStage === 'adult');
  const [a, b] = adults;
  world.pendingEffects.length = 0;

  const emitted: Array<{ type: string; hasTarget: boolean }> = [];
  formCouple(a, b, world, (type, _msg, target) => {
    emitted.push({ type, hasTarget: Boolean(target?.agentId) });
  });
  assert.ok(
    world.pendingEffects.some((e) => e.kind === 'love_heart'),
    'formar casal deve emitir cue visual love_heart'
  );
  assert.ok(emitted.some((e) => e.type === 'social' && e.hasTarget));

  world.pendingEffects.length = 0;
  const child = spawnChildForCouple(a, b, world, createRng(123), (type, _msg, target) => {
    emitted.push({ type, hasTarget: Boolean(target?.agentId) });
  });
  assert.ok(child);
  assert.ok(
    world.pendingEffects.some((e) => e.kind === 'love_heart'),
    'nascimento deve emitir cue visual love_heart'
  );
  assert.ok(emitted.some((e) => e.type === 'birth' && e.hasTarget));

  // Promoção a Mestre emite mastery_glow e target apontando para o habitante
  world.pendingEffects.length = 0;
  a.profession = 'Construtor';
  a.mastery = 'Experiente';
  a.masteryXp = 350;
  grantMasteryXp(a, 15, world, (type, _msg, target) => {
    emitted.push({ type, hasTarget: Boolean(target?.agentId) });
  });
  assert.equal(a.mastery, 'Mestre');
  assert.ok(
    world.pendingEffects.some((e) => e.kind === 'mastery_glow'),
    'promoção a Mestre deve emitir cue visual mastery_glow'
  );
  assert.ok(emitted.some((e) => e.type === 'settlement' && e.hasTarget));
});

test('v0.11.5: economia de Inverno/Outono reduz caça/pesca, cobra +15% de fome ao ar livre e a aldeia sobrevive ao Ano 1 inteiro', async () => {
  const { getSeasonalMeatYield, DAYS_PER_YEAR } = await import('./engine');
  const { scoreProductiveActivities } = await import('./utilityAI');

  // 1. Caça rende ~25-33% menos no Inverno
  assert.equal(getSeasonalMeatYield('rabbit', 'Verão'), 3);
  assert.equal(getSeasonalMeatYield('rabbit', 'Inverno'), 2);
  assert.equal(getSeasonalMeatYield('deer', 'Verão'), 6);
  assert.equal(getSeasonalMeatYield('deer', 'Inverno'), 4);
  assert.equal(getSeasonalMeatYield('boar', 'Verão'), 8);
  assert.equal(getSeasonalMeatYield('boar', 'Inverno'), 6);

  // 2. Outono estimula estocagem preventiva na Utility AI quando comida está intermediária
  const aiWorld = createWorldState(333111, 'winding_river');
  aiWorld.discoveries.fire = true;
  aiWorld.discoveries.tools = true;
  aiWorld.discoveries.shelter = true;
  aiWorld.discoveries.agriculture = true;
  aiWorld.villages[0].food = 50; // abundante no Verão (>= 45), mas abaixo da meta de Outono (< 72.5)
  const testAgent = aiWorld.agents.find((a) => a.lifeStage === 'adult')!;
  testAgent.needs.hunger = 20;

  aiWorld.time.season = 'Verão';
  const summerScores = scoreProductiveActivities(testAgent, aiWorld);
  aiWorld.time.season = 'Outono';
  const autumnScores = scoreProductiveActivities(testAgent, aiWorld);
  assert.ok(
    autumnScores.fishing > summerScores.fishing && autumnScores.foraging > summerScores.foraging,
    'Outono deve incentivar estocagem de comida acima do Verão com estoque intermediário'
  );

  // 3. Fome no Inverno drena +15% ao ar livre vs 1.0x dentro de casa abrigada
  const coldWorld = createWorldState(444222, 'winding_river');
  coldWorld.time.season = 'Inverno';
  coldWorld.time.dayProgress = 0.5;
  coldWorld.structures.push({
    id: 'str_shelter_test',
    kind: 'house',
    name: 'Abrigo Primitivo 1',
    villageId: coldWorld.villages[0].id,
    x: coldWorld.villages[0].centerX + 90,
    y: coldWorld.villages[0].centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 3,
    roofColor: '#C69750',
    woodTone: '#B28256',
    variant: 0,
  });
  const [outdoorAg, indoorAg] = coldWorld.agents.filter((a) => a.lifeStage === 'adult');
  outdoorAg.action = 'resting';
  outdoorAg.targetPos = null;
  outdoorAg.isInsideHouse = false;
  outdoorAg.needs.hunger = 10;
  outdoorAg.needs.energy = 60;

  indoorAg.action = 'resting';
  indoorAg.targetPos = null;
  indoorAg.homeId = 'str_shelter_test';
  indoorAg.isInsideHouse = true;
  indoorAg.needs.hunger = 10;
  indoorAg.needs.energy = 60;

  setSimulationSpeed(coldWorld, 2);
  stepWorld(coldWorld, 0.05);
  assert.ok(
    outdoorAg.needs.hunger > indoorAg.needs.hunger,
    'no Inverno, habitante ao ar livre deve sentir mais fome (+15%) do que abrigado dentro de casa'
  );

  // 4. Simulação completa do Ano 1 inteiro (Primavera -> Verão -> Outono -> Inverno -> Ano 2)
  const yearWorld = createWorldState(202615, 'winding_river');
  setSimulationSpeed(yearWorld, 5);
  const stepsForFullYear = Math.ceil((DAYS_PER_YEAR * SECONDS_PER_DAY) / (0.05 * 5)) + 60;
  let sawWinter = false;
  for (let i = 0; i < stepsForFullYear; i++) {
    stepWorld(yearWorld, 0.05);
    if (yearWorld.time.season === 'Inverno') sawWinter = true;
    if (yearWorld.time.year >= 2) break;
  }

  assert.equal(sawWinter, true, 'simulação do Ano 1 deve atravessar o Inverno completo');
  assert.ok(yearWorld.time.year >= 2, `esperava alcançar o Ano 2, parou em Ano ${yearWorld.time.year} (${yearWorld.time.season})`);
  const starvationDeaths = yearWorld.events.filter(
    (e) => e.type === 'death' && e.message.includes('fome')
  );
  assert.equal(
    starvationDeaths.length,
    0,
    `nenhum morador deve morrer de fome no Ano 1 (mortes=${starvationDeaths.map((d) => d.message).join('; ')})`
  );
  const aliveCount = yearWorld.agents.filter((a) => a.alive).length;
  assert.ok(aliveCount >= 5, `aldeia deve sobreviver saudável ao Ano 1 (vivos=${aliveCount})`);
});

test('v0.12.0 Pack 2: genética de tranças/barba, cinemática procedural (wind-up -> golpe -> retorno) e 19 WebPs no manifest', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const { createAppearance } = await import('./villages');
  const { inheritAppearance } = await import('./traits');
  const { createRng } = await import('./mapGenerator');
  const { computeWorkSwingCurve, computeAgentMotion } = await import('../render/paperDoll');

  // 1. Fundadores sorteiam todos os 11 estilos de cabelo (5 masculinos + 6 femininos) e beardStyle
  const rng = createRng(202612);
  const seenStyles = new Set<string>();
  let beardedCount = 0;
  for (let i = 0; i < 120; i++) {
    const appFemale = createAppearance(rng, 'adult', 'female');
    seenStyles.add(appFemale.hairStyle);
    const appMale = createAppearance(rng, 'adult', 'male');
    seenStyles.add(appMale.hairStyle);
    if (appMale.beardStyle === 'short') beardedCount++;
  }
  assert.equal(seenStyles.has('braids'), true, 'createAppearance deve sortear o estilo braids');
  assert.equal(seenStyles.size, 11, `esperava 11 estilos de cabelo distintos (5 masculinos + 6 femininos), obteve ${seenStyles.size}`);
  assert.ok(beardedCount > 10 && beardedCount < 90, `barba deve variar organicamente (${beardedCount}/120)`);

  // 2. Herança 40/40/20 de hairStyle ('braids') e beardStyle
  const father = {
    appearance: {
      skinTone: '#F0C6A2',
      hairColor: '#3B281E',
      originalHairColor: '#3B281E',
      tunicColor: '#BA5A3D',
      tunicAccent: '#E5B47A',
      hairStyle: 'short' as const,
      beardStyle: 'short' as const,
      outfitDetail: 'vest' as const,
    },
  };
  const mother = {
    appearance: {
      skinTone: '#8D5A3B',
      hairColor: '#BC8640',
      originalHairColor: '#BC8640',
      tunicColor: '#4A745E',
      tunicAccent: '#C6D4B4',
      hairStyle: 'braids' as const,
      beardStyle: 'none' as const,
      outfitDetail: 'apron' as const,
    },
  };
  let braidsChildren = 0;
  let beardChildren = 0;
  for (let i = 0; i < 200; i++) {
    const cFemale = inheritAppearance(father, mother, rng, 'adult', 'female');
    if (cFemale.hairStyle === 'braids') braidsChildren++;
    const cMale = inheritAppearance(father, mother, rng, 'adult', 'male');
    if (cMale.beardStyle === 'short') beardChildren++;
  }
  assert.ok(braidsChildren >= 60 && braidsChildren <= 120, `esperava ~40-44% braids, obteve ${braidsChildren}/200`);
  assert.ok(beardChildren >= 65 && beardChildren <= 130, `esperava ~48% predisposição de barba, obteve ${beardChildren}/200`);

  // 3. Curva de trabalho: antecipação negativa -> golpe firme positivo -> retorno próximo de 0
  const windUp = computeWorkSwingCurve(0.2 * Math.PI * 2);
  const strike = computeWorkSwingCurve(0.52 * Math.PI * 2);
  const settle = computeWorkSwingCurve(0.98 * Math.PI * 2);
  assert.ok(windUp.swing < -0.3, `wind-up deve recuar negativamente (${windUp.swing})`);
  assert.ok(strike.swing > 0.7 && strike.impactSquash > 0, `golpe deve avançar com impacto (${strike.swing})`);
  assert.ok(Math.abs(settle.swing) < 0.08, `retorno deve assentar perto de zero (${settle.swing})`);

  // 4. Cinemática de caminhada sincroniza salto, inclinação e sombra
  const walkMotion = computeAgentMotion(
    {
      action: 'wandering',
      actionProgress: 0,
      walkPhase: Math.PI * 0.5,
      lifeStage: 'adult',
      x: 100,
      vx: 30,
      vy: 0,
    },
    1.0
  );
  assert.ok(walkMotion.hopY > 2, 'caminhada deve ter pulinho rítmico');
  assert.ok(walkMotion.shadowScale < 0.95, 'sombra deve contrair no pico do salto');

  // 5. Manifesto e 19 arquivos WebP em public/sprites/agents/
  const manifestPath = path.resolve(process.cwd(), 'public/sprites/manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as {
    sprites: Record<string, string>;
  };
  const expectedAgentKeys = [
    'body_base',
    'hair_short',
    'hair_braids',
    'hair_long',
    'hair_bun',
    'hair_curly',
    'beard_short',
    'outfit_summer',
    'outfit_autumn',
    'outfit_winter',
    'hat_straw',
    'hat_winter',
    'hood_healer',
    'back_quiver',
    'tool_axe',
    'tool_hoe',
    'tool_fishing_rod',
    'tool_staff',
    'tool_spear',
  ];
  for (const key of expectedAgentKeys) {
    const url = manifest.sprites[key];
    assert.equal(url, `/sprites/agents/${key}.webp`, `manifest deve registrar ${key}`);
    const filePath = path.resolve(process.cwd(), 'public', url.replace(/^\//, ''));
    const stat = await fs.stat(filePath);
    assert.ok(stat.size > 1000 && stat.size < 60_000, `${key}.webp deve ser leve e válido (${stat.size} B)`);
  }
});

test('v0.12.2: balões sem sobreposição/corte lateral, slots/exclusão na fogueira, separação com fauna, machado no corte e caminhada expressiva', async () => {
  const { layoutSpeechBubbles } = await import('../render/drawAgents');
  const { computeAgentMotion } = await import('../render/paperDoll');

  // 1. Balões de fala: clamp horizontal na borda direita + afastamento vertical sem sobreposição
  const placed = layoutSpeechBubbles(
    [
      { id: 'a1', anchorX: 492, baseY: 200, boxW: 110, boxH: 24 },
      { id: 'a2', anchorX: 478, baseY: 206, boxW: 110, boxH: 24 },
    ],
    { minX: 100, maxX: 500, minY: 40 }
  );
  const b1 = placed.find((b) => b.id === 'a1')!;
  const b2 = placed.find((b) => b.id === 'a2')!;
  assert.ok(b1.cx + b1.boxW * 0.5 <= 500.01, `balão 1 não pode cortar na borda direita (${b1.cx + b1.boxW * 0.5})`);
  assert.ok(b2.cx + b2.boxW * 0.5 <= 500.01, `balão 2 não pode cortar na borda direita (${b2.cx + b2.boxW * 0.5})`);
  assert.ok(b1.tailOffsetX > 10, `pontinha do balão 1 deve continuar apontando para o falante (${b1.tailOffsetX})`);
  const upper = b1.bottomY < b2.bottomY ? b1 : b2;
  const lower = upper === b1 ? b2 : b1;
  assert.ok(
    upper.bottomY <= lower.bottomY - lower.boxH - 5,
    `balões não podem se sobrepor verticalmente (upper.bottom=${upper.bottomY}, lower.top=${lower.bottomY - lower.boxH})`
  );

  // 2. Slots radiais fora dos troncos da fogueira + zona de exclusão + separação agente-animal
  const world = createWorldState(77122);
  const village = world.villages[0];
  const campfire = {
    id: 'str_fire_test',
    kind: 'campfire' as const,
    name: 'Fogueira',
    villageId: village.id,
    x: village.centerX,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1 as const,
    targetLevel: 1 as const,
    upgrading: false,
    capacity: 0,
    roofColor: '#B57A42',
    woodTone: '#8C5B38',
    variant: 0,
  };
  world.structures.push(campfire);
  world.discoveries.fire = true;

  const slotA = pickCampfireSlot(world, village, campfire, world.agents[0]);
  const slotNorm = Math.hypot((slotA.x - campfire.x) / 46, (slotA.y - campfire.y) / 30);
  assert.ok(slotNorm >= 1.0, `slot da fogueira deve ficar fora da elipse dos troncos (norm=${slotNorm.toFixed(2)})`);

  // Coloca morador exatamente no centro do fogo e verifica repulsão suave
  const fireAgent = world.agents[0];
  fireAgent.x = campfire.x + 4;
  fireAgent.y = campfire.y + 2;
  fireAgent.vx = 0;
  fireAgent.vy = 0;
  fireAgent.action = 'socializing';
  fireAgent.targetPos = null;
  fireAgent.actionTimer = 5;
  const distFireBefore = Math.hypot(fireAgent.x - campfire.x, fireAgent.y - campfire.y);

  // Coloca outro morador (não caçando) quase no mesmo pixel de um animal vivo
  const sepAgent = world.agents[1];
  const sepAnimal = world.animals.find((a) => a.state !== 'dead')!;
  sepAgent.action = 'socializing';
  sepAgent.targetPos = null;
  sepAgent.actionTimer = 5;
  sepAgent.x = campfire.x + 140;
  sepAgent.y = campfire.y + 40;
  sepAnimal.x = sepAgent.x + 6;
  sepAnimal.y = sepAgent.y + 2;
  sepAnimal.state = 'grazing';
  sepAnimal.stateTimer = 5;
  const distAnimalBefore = Math.hypot(sepAnimal.x - sepAgent.x, sepAnimal.y - sepAgent.y);

  for (let i = 0; i < 12; i++) {
    stepWorld(world, 0.05);
  }
  const distFireAfter = Math.hypot(fireAgent.x - campfire.x, fireAgent.y - campfire.y);
  const distAnimalAfter = Math.hypot(sepAnimal.x - sepAgent.x, sepAnimal.y - sepAgent.y);
  assert.ok(distFireAfter > distFireBefore + 4, `fogueira deve repelir suavemente moradores do fogo (${distFireBefore.toFixed(1)} -> ${distFireAfter.toFixed(1)})`);
  assert.ok(distAnimalAfter > distAnimalBefore + 2, `separação suave deve afastar morador e animal (${distAnimalBefore.toFixed(1)} -> ${distAnimalAfter.toFixed(1)})`);

  // 3. Corte de madeira na Era Primitiva (antes de descobrir Ferramentas) usa machado ('axe'), não 'wood'
  const tree = world.resources.find((r) => r.kind === 'tree' && r.treeStage === 'adult' && r.amount > 0)!;
  const chopper = world.agents[2];
  world.discoveries.tools = false;
  chopper.action = 'chopping';
  chopper.targetId = tree.id;
  chopper.x = tree.x - 24;
  chopper.y = tree.y + 8;
  chopper.heldItem = 'wood';
  stepWorld(world, 0.05);
  assert.equal(chopper.heldItem, 'axe', 'corte de madeira deve priorizar tool_axe mesmo antes de descobrir Ferramentas');

  // 4. Cinemática de caminhada mais expressiva e postura baixa de descanso ao ar livre
  const walkMotion = computeAgentMotion(
    {
      action: 'wandering',
      actionProgress: 0,
      walkPhase: Math.PI * 0.5,
      lifeStage: 'adult',
      x: 100,
      vx: 40,
      vy: 25,
    },
    1.0
  );
  assert.ok(walkMotion.hopY >= 4.0 && walkMotion.bodyTilt >= 0.1, `caminhada v0.12.2 deve ser mais expressiva (hopY=${walkMotion.hopY}, tilt=${walkMotion.bodyTilt})`);

  const restMotion = computeAgentMotion(
    {
      action: 'resting',
      actionProgress: 0,
      walkPhase: 0,
      lifeStage: 'adult',
      x: 100,
      vx: 0,
      vy: 0,
    },
    1.0
  );
  assert.ok(restMotion.hopY <= -7 && restMotion.stretchY <= 0.9, `descanso ao ar livre deve usar postura baixa/recolhida (hopY=${restMotion.hopY})`);

  // 5. Regra de escala proporcional de fauna por altura (referência: humano adulto = 56px)
  const { ANIMAL_TARGET_HEIGHT, HUMAN_ADULT_REF_HEIGHT } = await import('../render/drawAgents');
  assert.equal(HUMAN_ADULT_REF_HEIGHT, 56);
  assert.equal(ANIMAL_TARGET_HEIGHT.deer, 42);
  assert.equal(ANIMAL_TARGET_HEIGHT.boar, 34);
  assert.equal(ANIMAL_TARGET_HEIGHT.rabbit, 17);
  assert.ok(
    ANIMAL_TARGET_HEIGHT.rabbit < ANIMAL_TARGET_HEIGHT.boar &&
      ANIMAL_TARGET_HEIGHT.boar < ANIMAL_TARGET_HEIGHT.deer &&
      ANIMAL_TARGET_HEIGHT.deer < HUMAN_ADULT_REF_HEIGHT,
    'escala proporcional deve respeitar coelho < javali < cervo < humano adulto (56px)'
  );
});

test('v0.12.4: regra de footprint garante zero sobreposição construída, limpeza automática de terreno e bloqueio de rebrote', async () => {
  const { ensureVillageFarmPlots } = await import('./professions');
  const { findNextHouseSite } = await import('./villages');
  const {
    clearNaturalObstaclesInFootprint,
    evaluateNaturalObstacles,
    isBlockedForTreeRegrowth,
    overlapsBuiltObjects,
  } = await import('./placement');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(88124);
  const village = world.villages[0];
  const rng = createRng(88124);
  world.discoveries.fire = true;
  world.discoveries.shelter = true;
  world.discoveries.agriculture = true;

  // Fogueira central + 2 casas já posicionadas
  world.structures.push({
    id: 'str_fire_place',
    kind: 'campfire',
    name: 'Fogueira Central',
    villageId: village.id,
    x: village.centerX,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#C4603C',
    woodTone: '#8B5A3C',
    variant: 0,
  });

  // 1. Planta hortas em terreno normal: nenhuma horta pode sobrepor estruturas, outras hortas ou obstáculos naturais (incluindo tocos e rochas)
  village.wood = 20;
  const createdPlots = ensureVillageFarmPlots(world, rng);
  assert.equal(createdPlots, 3, 'deve criar 3 canteiros de horta');

  for (let i = 0; i < world.farmPlots.length; i++) {
    const plot = world.farmPlots[i];
    const otherPlots = world.farmPlots.filter((_, idx) => idx !== i);
    assert.equal(
      overlapsBuiltObjects(plot.x, plot.y, 'farm_plot', world.structures, otherPlots),
      false,
      `horta ${plot.id} não pode sobrepor fogueira, casas ou outras hortas`
    );
    const obs = evaluateNaturalObstacles(
      plot.x,
      plot.y,
      'farm_plot',
      world.resources,
      world.map.decor
    );
    assert.equal(
      obs.count,
      0,
      `horta ${plot.id} não pode ter toco, árvore, arbusto, frutífera ou rocha dentro do footprint`
    );
  }

  // 2. Nova casa também deve respeitar todas as estruturas E as hortas já existentes
  const houseSite = findNextHouseSite(
    village,
    world.structures,
    world.resources,
    world.map,
    rng,
    world.farmPlots
  );
  assert.ok(houseSite, 'deve encontrar lote válido para nova casa');
  assert.equal(
    overlapsBuiltObjects(houseSite.x, houseSite.y, 'house', world.structures, world.farmPlots),
    false,
    'nova casa não pode sobrepor estruturas nem hortas existentes'
  );

  // 3. Cenário lotado de obstáculos naturais nos anéis da vila -> aciona Passo 2 (limpeza automática do terreno)
  const crowdedWorld = createWorldState(99124);
  const cVillage = crowdedWorld.villages[0];
  const cRng = createRng(99124);
  crowdedWorld.discoveries.fire = true;
  crowdedWorld.discoveries.agriculture = true;
  crowdedWorld.structures.push({
    id: 'str_fire_crowd',
    kind: 'campfire',
    name: 'Fogueira Central',
    villageId: cVillage.id,
    x: cVillage.centerX,
    y: cVillage.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#C4603C',
    woodTone: '#8B5A3C',
    variant: 0,
  });

  // Lota todos os anéis de horta com tocos e pedras para forçar a limpeza automática
  let stumpIdx = 0;
  for (const radius of [118, 156, 198, 240]) {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const sx = cVillage.centerX + Math.cos(a) * radius;
      const sy = cVillage.centerY + Math.sin(a) * radius * 0.78;
      crowdedWorld.resources.push({
        id: `forced_stump_${stumpIdx++}`,
        kind: 'tree',
        x: sx,
        y: sy,
        amount: 0,
        maxAmount: 4,
        regenTimer: 0,
        variant: 'oak',
        scale: 1,
        flipX: 1,
        swayOffset: 0,
        treeStage: 'stump',
        fallProgress: 1,
        fallDirection: 1,
        growthProgress: 0,
        hitFlash: 0,
        shakeTimer: 0,
      });
    }
  }

  // Coloca um habitante mirando especificamente um obstáculo que será limpo
  const woodBefore = cVillage.wood;
  const targetPlotX = cVillage.centerX + 156;
  const targetPlotY = cVillage.centerY;
  const doomedStumpId = 'doomed_stump_test';
  crowdedWorld.resources.push({
    id: doomedStumpId,
    kind: 'tree',
    x: targetPlotX,
    y: targetPlotY,
    amount: 0,
    maxAmount: 4,
    regenTimer: 0,
    variant: 'oak',
    scale: 1,
    flipX: 1,
    swayOffset: 0,
    treeStage: 'stump',
    fallProgress: 1,
    fallDirection: 1,
    growthProgress: 0,
    hitFlash: 0,
    shakeTimer: 0,
  });
  crowdedWorld.map.decor.push({
    kind: 'rock',
    x: targetPlotX + 10,
    y: targetPlotY + 4,
    color: '#8E887E',
    scale: 1,
    flipX: 1,
  });
  crowdedWorld.agents[0].targetId = doomedStumpId;
  crowdedWorld.agents[0].targetPos = { x: targetPlotX, y: targetPlotY };

  const clearRes = clearNaturalObstaclesInFootprint(
    crowdedWorld,
    targetPlotX,
    targetPlotY,
    'farm_plot',
    cVillage
  );
  assert.ok(clearRes.removedResources >= 1, 'limpeza deve remover tocos/árvores sobrepostos');
  assert.ok(clearRes.removedRocks >= 1, 'limpeza deve remover rochas pintadas sobrepostas');
  assert.ok(clearRes.reclaimedWood >= 1 && cVillage.wood > woodBefore, 'madeira aproveitada na limpeza deve ir para o estoque da aldeia');
  assert.equal(crowdedWorld.agents[0].targetId, null, 'habitante que mirava obstáculo limpo deve ter o alvo liberado');

  // Mesmo no terreno lotado de tocos, ensureVillageFarmPlots cria os 3 canteiros limpando a área sem sobrepor nada
  cVillage.wood = 20;
  const createdCrowded = ensureVillageFarmPlots(crowdedWorld, cRng);
  assert.equal(createdCrowded, 3, 'deve criar 3 hortas limpando terreno quando não há lote vazio');
  for (let i = 0; i < crowdedWorld.farmPlots.length; i++) {
    const plot = crowdedWorld.farmPlots[i];
    const otherPlots = crowdedWorld.farmPlots.filter((_, idx) => idx !== i);
    assert.equal(
      overlapsBuiltObjects(plot.x, plot.y, 'farm_plot', crowdedWorld.structures, otherPlots),
      false,
      'hortas em terreno limpo nunca podem sobrepor objetos construídos'
    );
    const remainingObs = evaluateNaturalObstacles(
      plot.x,
      plot.y,
      'farm_plot',
      crowdedWorld.resources,
      crowdedWorld.map.decor
    );
    assert.equal(remainingObs.count, 0, 'após limpeza automática não deve restar nenhum obstáculo sob a horta');
  }

  // 4. Proteção contra rebrote: um toco sob uma horta é removido em vez de virar árvore adulta
  const firstPlot = crowdedWorld.farmPlots[0];
  const blockedStumpId = 'blocked_regrowth_stump';
  crowdedWorld.resources.push({
    id: blockedStumpId,
    kind: 'tree',
    x: firstPlot.x,
    y: firstPlot.y,
    amount: 0,
    maxAmount: 4,
    regenTimer: 999,
    variant: 'oak',
    scale: 1,
    flipX: 1,
    swayOffset: 0,
    treeStage: 'stump',
    fallProgress: 1,
    fallDirection: 1,
    growthProgress: 0,
    hitFlash: 0,
    shakeTimer: 0,
  });
  assert.equal(
    isBlockedForTreeRegrowth(firstPlot.x, firstPlot.y, crowdedWorld.structures, crowdedWorld.farmPlots),
    true,
    'isBlockedForTreeRegrowth deve detectar toco sob horta'
  );
  stepWorld(crowdedWorld, 0.1);
  assert.equal(
    crowdedWorld.resources.some((r) => r.id === blockedStumpId),
    false,
    'updateResources deve remover toco bloqueado por horta/estrutura para impedir rebrote'
  );
});

test('v0.13.0: clãs orgânicos, brasão procedural, herança/casamento, rebelião interna e sucessão', async () => {
  const {
    CLAN_REBELLION_COOLDOWN_DAYS,
    MAX_ACTIVE_CLANS,
    getAgentDisplayName,
    getLivingClanMembers,
    tryTriggerClanRebellion,
    updateClansDaily,
  } = await import('./clans');
  const { createRng } = await import('./mapGenerator');
  const { formCouple, handleAgentLoss, spawnChildForCouple } = await import('./social');

  const world = createWorldState(31300);
  const rng = createRng(31300);

  // 1. Dia 1: nenhum fundador nasce em clã e agent.name é curto/imutável
  assert.equal(world.clans.length, 0);
  for (const a of world.agents) {
    assert.equal(a.clanId, null);
  }

  // Casa concluída + casal + filho no Dia 4 -> funda clã familiar
  const village = world.villages[0];
  const house = {
    id: 'str_clan_house',
    kind: 'house' as const,
    name: 'Casa da Clareira 1',
    villageId: village.id,
    x: village.centerX + 160,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 2 as const,
    targetLevel: 2 as const,
    upgrading: false,
    capacity: 6,
    roofColor: '#C69750',
    woodTone: '#B28256',
    variant: 0,
  };
  world.structures.push(house);

  const [p1, p2, p3, p4, p5] = world.agents;
  p1.homeId = house.id;
  p2.homeId = house.id;
  p1.lifeStage = 'adult';
  p2.lifeStage = 'adult';
  p1.age = 24;
  p2.age = 23;
  p1.profession = 'Construtor';
  formCouple(p1, p2, world);
  const child1 = spawnChildForCouple(p1, p2, world, rng)!;
  assert.ok(child1, 'casal deve gerar primeiro filho');

  // Antes do Dia 4 ainda não funda clã
  world.time.totalDays = 3;
  updateClansDaily(world, rng, (t, m, target, crest) => pushWorldEvent(world, t, m, target, crest));
  assert.equal(world.clans.length, 0, 'antes do Dia 4 não deve fundar clã familiar');

  // No Dia 4 funda o 1º clã unindo pais + filho e aplica cor heráldica
  world.time.totalDays = 4;
  const baseNameBefore = p1.name;
  updateClansDaily(world, rng, (t, m, target, crest) => pushWorldEvent(world, t, m, target, crest));
  assert.equal(world.clans.length, 1, 'no Dia 4 casal com filho e casa concluída deve fundar 1º clã');
  const clan1 = world.clans[0];
  assert.equal(p1.name, baseNameBefore, 'agent.name não deve ser mutado com sobrenome');
  assert.match(getAgentDisplayName(p1, world), new RegExp(`^${p1.name} ${clan1.surname}$`));
  assert.equal(p1.clanId, clan1.id);
  assert.equal(p2.clanId, clan1.id);
  assert.equal(child1.clanId, clan1.id);
  assert.equal(p1.appearance.tunicColor, clan1.crest.primaryColor);
  assert.equal(child1.appearance.tunicColor, clan1.crest.primaryColor);
  assert.equal(clan1.crest.symbol, 'axe', 'fundador Construtor deve gerar brasão com símbolo de machado');

  const clanEvent = world.events.find((e) => e.type === 'clan');
  assert.ok(clanEvent && clanEvent.target?.agentId && clanEvent.crest, 'Crônica deve receber evento clan clicável com brasão');

  // 2. Novo filho nascido do casal herda o clã e a cor automaticamente
  p1.fertilityCooldown = 0;
  p2.fertilityCooldown = 0;
  const child2 = spawnChildForCouple(p1, p2, world, rng)!;
  assert.equal(child2.clanId, clan1.id);
  assert.equal(child2.appearance.tunicColor, clan1.crest.primaryColor);

  // 3. No Dia 6, Mestre sem clã funda 2º clã por renome
  world.time.totalDays = 6;
  p3.lifeStage = 'adult';
  p3.age = 27;
  p3.profession = 'Caçador';
  p3.mastery = 'Mestre';
  updateClansDaily(world, rng, (t, m, target, crest) => pushWorldEvent(world, t, m, target, crest));
  assert.equal(world.clans.length, 2, 'Mestre sem clã no Dia >= 6 deve fundar clã por renome');
  const clan2 = world.clans[1];
  assert.equal(clan2.crest.symbol, 'antler', 'fundador Caçador deve gerar brasão com galhada');

  // 4. Casamento entre membros de clãs diferentes: não-líder adota o clã do parceiro
  p4.lifeStage = 'adult';
  p4.age = 22;
  p4.clanId = clan2.id; // p4 é membro comum do clan2 (não líder)
  p5.lifeStage = 'adult';
  p5.age = 23;
  p5.clanId = clan1.id; // p5 é membro comum do clan1 (não líder)
  // Força líder de clan1 casar com p4 (membro comum de clan2) -> p4 adota clan1
  p1.partnerId = null;
  p4.partnerId = null;
  formCouple(p1, p4, world);
  assert.equal(p4.clanId, clan1.id, 'cônjuge não-líder deve adotar o clã do líder parceiro');
  assert.equal(p4.appearance.tunicColor, clan1.crest.primaryColor);

  // 5. Rebelião interna a partir do Dia 7 com clã >= 3 dias e >= 4 membros vivos
  const rebel = p5;
  rebel.clanId = clan1.id;
  rebel.personality = 'Ambicioso';
  rebel.mastery = 'Experiente';
  rebel.tasksCompleted = 10;
  rebel.partnerId = null;
  const leader = world.agents.find((a) => a.id === clan1.leaderId)!;
  rebel.relationships[leader.id] = { targetId: leader.id, affinity: -28, relation: 'rival' };

  // Amigo próximo dentro do clan1 prefere o rebelde ao líder
  p4.partnerId = null;
  p4.relationships[rebel.id] = { targetId: rebel.id, affinity: 45, relation: 'friend' };
  p4.relationships[leader.id] = { targetId: leader.id, affinity: 5, relation: 'stranger' };

  world.time.totalDays = 8; // clan1 fundado no dia 4 -> idade = 4 dias >= 3
  const effectsBefore = world.pendingEffects.length;
  const dissident = tryTriggerClanRebellion(
    world,
    rng,
    (t, m, target, crest) => pushWorldEvent(world, t, m, target, crest),
    true
  );
  assert.ok(dissident, 'membro Ambicioso/rival em clã >= 4 membros no Dia >= 7 deve fundar clã dissidente');
  assert.equal(dissident!.originClanId, clan1.id);
  assert.notEqual(dissident!.crest.primaryColor, clan1.crest.primaryColor);
  assert.notEqual(dissident!.crest.shield, clan1.crest.shield);
  assert.equal(rebel.clanId, dissident!.id);
  assert.equal(p4.clanId, dissident!.id, 'amigo próximo que prefere o rebelde acompanha a cisão');
  assert.ok(
    world.pendingEffects.slice(effectsBefore).some((ef) => ef.kind === 'mastery_glow'),
    'rebelião deve emitir efeito visual mastery_glow'
  );
  assert.ok(
    rebel.diary.some((d) => d.category === 'clan'),
    'Diário Vivo do rebelde deve registrar a cisão'
  );

  // Cooldown global de 5 dias impede nova rebelião imediata
  world.time.totalDays = 8 + CLAN_REBELLION_COOLDOWN_DAYS - 1;
  const blockedByCooldown = tryTriggerClanRebellion(world, rng, undefined, true);
  assert.equal(blockedByCooldown, null, 'cooldown de 5 dias deve bloquear rebeliões consecutivas');

  // 6. Teto MAX_ACTIVE_CLANS = 4 é respeitado
  assert.ok(world.clans.filter((c) => !c.extinct).length <= MAX_ACTIVE_CLANS);

  // 7. Sucessão automática na morte do líder e extinção ao morrer o último membro
  const oldLeaderId = clan1.leaderId;
  const oldLeader = world.agents.find((a) => a.id === oldLeaderId)!;
  oldLeader.alive = false;
  handleAgentLoss(oldLeader, world, (t, m, target, crest) => pushWorldEvent(world, t, m, target, crest));
  const remainingClan1 = getLivingClanMembers(world, clan1.id);
  assert.ok(remainingClan1.length > 0);
  assert.notEqual(clan1.leaderId, oldLeaderId, 'sucessão deve eleger novo líder vivo do clã');
  assert.equal(clan1.extinct, false);

  // Mata último membro vivo de clan2 e valida extinção
  const lastClan2Members = getLivingClanMembers(world, clan2.id);
  for (const m of lastClan2Members) {
    m.alive = false;
    handleAgentLoss(m, world, (t, m2, target, crest) => pushWorldEvent(world, t, m2, target, crest));
  }
  assert.equal(clan2.extinct, true, 'clã sem membros vivos deve ser marcado como extinct: true');
});

test('v0.13.1: Sistema de Protagonistas (teto 4, alertas orgânicos, cooldown de perigo, caçada e modo Memorial)', async () => {
  const {
    MAX_PROTAGONISTS,
    dismissProtagonistMemorial,
    getProtagonists,
    getUnreadAlertsForAgent,
    isAgentInDanger,
    markProtagonistAlertsRead,
    toggleProtagonist,
  } = await import('./protagonists');
  const { assignOrSwitchProfession, grantMasteryXp } = await import('./professions');
  const { formCouple, spawnChildForCouple } = await import('./social');
  const { foundClan } = await import('./clans');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(31310, 'winding_river');
  const rng = createRng(31310);

  assert.equal(MAX_PROTAGONISTS, 4);
  assert.equal(world.protagonistIds.length, 0);
  assert.equal(getProtagonists(world).length, 0);

  // 1. Marcar 4 protagonistas respeita teto MAX_PROTAGONISTS = 4 e o 5º retorna 'limit_reached'
  const [a0, a1, a2, a3, a4] = world.agents;
  assert.equal(toggleProtagonist(world, a0.id), 'pinned');
  assert.equal(toggleProtagonist(world, a1.id), 'pinned');
  assert.equal(toggleProtagonist(world, a2.id), 'pinned');
  assert.equal(toggleProtagonist(world, a3.id), 'pinned');
  assert.equal(toggleProtagonist(world, a4.id), 'limit_reached');
  assert.equal(getProtagonists(world).length, 4);
  assert.equal(a4.isProtagonist, false);

  // Desmarcar libera vaga
  assert.equal(toggleProtagonist(world, a3.id), 'unpinned');
  assert.equal(a3.isProtagonist, false);
  assert.equal(getProtagonists(world).length, 3);

  // 2. Marcos orgânicos: profissão, maestria, família (sem auto-fixar recém-nascido) e clã geram alertas não-lidos
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  a0.lifeStage = 'adult';
  a0.age = 22;
  a0.profession = 'Sobrevivente';
  assignOrSwitchProfession(a0, world, 'unlock');
  assert.ok(
    getUnreadAlertsForAgent(world, a0.id).some((al) => al.kind === 'profession'),
    'escolha de profissão deve alertar o Protagonista'
  );

  a0.profession = 'Caçador';
  a0.mastery = 'Aprendiz';
  a0.masteryXp = 112;
  grantMasteryXp(a0, 12, world);
  assert.equal(a0.mastery, 'Experiente');
  assert.ok(
    getUnreadAlertsForAgent(world, a0.id).some((al) => al.kind === 'profession' && al.message.includes('Experiente')),
    'promoção de maestria deve alertar o Protagonista'
  );

  markProtagonistAlertsRead(world, a0.id);
  assert.equal(getUnreadAlertsForAgent(world, a0.id).length, 0);

  // Casal e filho geram alerta familiar sem marcar automaticamente o filho como Protagonista
  world.structures.push({
    id: 'str_prot_house',
    kind: 'house',
    name: 'Casa 1',
    villageId: world.villages[0].id,
    x: world.villages[0].centerX + 120,
    y: world.villages[0].centerY,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 6,
    roofColor: '#C69750',
    woodTone: '#B28256',
    variant: 0,
  });
  a1.lifeStage = 'adult';
  a1.age = 21;
  a0.partnerId = null;
  a1.partnerId = null;
  formCouple(a0, a1, world);
  const baby = spawnChildForCouple(a0, a1, world, rng)!;
  assert.ok(baby);
  assert.equal(baby.isProtagonist, false, 'filho recém-nascido não deve consumir vaga automática');
  assert.ok(
    getUnreadAlertsForAgent(world, a0.id).some((al) => al.kind === 'family' && al.message.includes(baby.name)),
    'nascimento de filho deve gerar alerta familiar para o pai Protagonista'
  );

  foundClan(a0, world, rng, { reason: 'family', initialMembers: [a1, baby] });
  assert.ok(
    getUnreadAlertsForAgent(world, a0.id).some((al) => al.kind === 'clan'),
    'fundação de clã deve alertar os Protagonistas membros'
  );

  // 3. Perigo crítico: cooldown de 1 dia evita spam no loop de simulação
  a2.needs.health = 34;
  assert.equal(isAgentInDanger(a2), true);
  stepWorld(world, 0.05);
  stepWorld(world, 0.05);
  stepWorld(world, 0.05);
  const dangerAlertsSameDay = getUnreadAlertsForAgent(world, a2.id).filter(
    (al) => al.kind === 'danger'
  );
  assert.equal(dangerAlertsSameDay.length, 1, 'perigo crítico deve respeitar cooldown de 1 dia sem spam');

  // 4. Dano orgânico na caça ao ganhar Cicatrizado respeita piso seguro health >= 25
  const boar = world.animals.find((an) => an.species === 'boar')!;
  boar.health = 1;
  a0.action = 'hunting';
  a0.targetId = boar.id;
  a0.actionTimer = 15;
  a0.x = boar.x - 6;
  a0.y = boar.y;
  a0.needs.hunger = 10;
  a0.needs.energy = 90;
  a0.needs.health = 32; // 32 - 18 seria 14 -> deve travar em 25
  a0.acquiredTraits = [];
  // Garante rng < scarChance (0.14) no tick usando semente ou math direto?
  // Testamos via world.seed até cair < 0.14 ou verificando que saúde nunca cai abaixo de 25 se Cicatrizado for obtido:
  stepWorld(world, 0.05);
  assert.ok(a0.needs.health >= 25, 'ferimento de caça deve respeitar piso seguro health >= 25');

  // 5. Morte preserva Protagonista em modo Memorial até dispensar manualmente no '×'
  a2.needs.hunger = 20;
  a2.age = a2.maxAge + 0.1;
  stepWorld(world, 0.05);
  assert.equal(a2.alive, false);
  assert.equal(
    world.protagonistIds.includes(a2.id),
    true,
    'protagonista falecido deve permanecer na barra em modo Memorial até dispensa'
  );
  assert.ok(
    getUnreadAlertsForAgent(world, a2.id).some((al) => al.kind === 'death'),
    'morte de Protagonista deve gerar alerta death'
  );
  assert.ok(
    a2.diary.some((d) => d.category === 'loss'),
    'morte deve registrar último marco no Diário Vivo'
  );
  const deathEvt = world.events.find((e) => e.type === 'death' && e.target?.agentId === a2.id);
  assert.ok(deathEvt, 'evento de morte na Crônica deve apontar target.agentId para abrir memorial');

  // Ocupando a 4ª vaga enquanto a2 está em Memorial, depois dispensando a2 e liberando a vaga
  assert.equal(toggleProtagonist(world, a3.id), 'pinned');
  assert.equal(getProtagonists(world).length, 4);
  assert.equal(toggleProtagonist(world, a4.id), 'limit_reached', 'memorial ainda ativo conta no teto de 4');
  assert.equal(dismissProtagonistMemorial(world, a2.id), true);
  assert.equal(world.protagonistIds.includes(a2.id), false);
  assert.equal(a2.isProtagonist, false);
  assert.equal(toggleProtagonist(world, a4.id), 'pinned', 'dispensar memorial deve liberar vaga na barra');
});

test('v0.14.0: Ferramentas de Deus Observador (4 Sussurros com teto/travas + 3 Poderes no Mapa com clima temporário e piso seguro)', async () => {
  const {
    CONTROLLED_STORM_DURATION_SECONDS,
    FERTILE_RAIN_DURATION_SECONDS,
    STORM_SAFE_HEALTH_FLOOR,
    castMapControlledStorm,
    castMapEarthBounty,
    castMapFertileRain,
    castWhisperAwakenGift,
    castWhisperComfort,
    castWhisperInduceMeeting,
    castWhisperInspire,
  } = await import('./divinePowers');
  const { addAcquiredTrait, hasMagicAffinity } = await import('./traits');

  const world = createWorldState(140014, 'winding_river');
  const emit = (
    type: Parameters<typeof pushWorldEvent>[1],
    message: string,
    target?: Parameters<typeof pushWorldEvent>[3]
  ) => pushWorldEvent(world, type, message, target);

  const [a0, a1, a2] = world.agents;

  // 1. Inspirar Ideia: avança descoberta ativa (+22%) e registra no Diário
  const fireBefore = world.discoveries.fireProgress;
  const inspireRes = castWhisperInspire(world, a0.id, emit);
  assert.equal(inspireRes.ok, true);
  assert.equal(world.discoveries.fireProgress, Math.min(100, fireBefore + 22));
  assert.ok(a0.diary.some((d) => d.category === 'milestone'));

  // 2. Alento Divino: restaura saúde/energia/fome e respeita exclusão mútua Devoto vs Cético
  a0.needs.health = 50;
  a0.needs.energy = 30;
  a0.needs.hunger = 60;
  const comfortRes = castWhisperComfort(world, a0.id, () => 0.1, emit);
  assert.equal(comfortRes.ok, true);
  assert.equal(a0.needs.health, 85);
  assert.equal(a0.needs.energy, 55);
  assert.equal(a0.needs.hunger, 42);
  assert.equal(a0.acquiredTraits.includes('Devoto'), true);

  a1.acquiredTraits = [];
  addAcquiredTrait(a1, 'Cético');
  castWhisperComfort(world, a1.id, () => 0.05, emit);
  assert.equal(a1.acquiredTraits.includes('Devoto'), false, 'Cético não pode virar Devoto');

  // 3. Despertar Dom: respeita teto de 2 inatos + 4 visíveis e bloqueia remoção quando Curandeiro
  a1.innateTraits = ['Trabalhador', 'Vigoroso'];
  const giftRes = castWhisperAwakenGift(world, a1.id, emit);
  assert.equal(giftRes.ok, true);
  assert.equal(hasMagicAffinity(a1), true);
  assert.ok(a1.innateTraits.length <= 2, 'innateTraits deve manter teto de 2');
  assert.ok(a1.traits.length <= 4, 'traits visíveis deve manter teto de 4');

  // Remoção permitida antes de virar Curandeiro
  a1.profession = 'Sobrevivente';
  const removeOk = castWhisperAwakenGift(world, a1.id, emit);
  assert.equal(removeOk.ok, true);
  assert.equal(hasMagicAffinity(a1), false);

  // Bloqueio quando já atua como Curandeiro
  castWhisperAwakenGift(world, a1.id, emit);
  a1.profession = 'Curandeiro';
  const blockedHealer = castWhisperAwakenGift(world, a1.id, emit);
  assert.equal(blockedHealer.ok, false);
  assert.equal(blockedHealer.blockedReason, 'healer_locked');
  assert.equal(hasMagicAffinity(a1), true);

  // 4. Induzir Encontro: aproxima pares compatíveis e recusa se todos forem rivais extremos (<= -35)
  const affBefore = a0.relationships[a2.id]?.affinity ?? 0;
  const meetRes = castWhisperInduceMeeting(world, a0.id, emit);
  assert.equal(meetRes.ok, true);
  assert.equal(a0.action, 'socializing');
  assert.ok((a0.relationships[a2.id]?.affinity ?? -999) > affBefore || a0.targetId !== null);

  for (const other of world.agents) {
    if (other.id === a2.id) continue;
    a2.relationships[other.id] = { targetId: other.id, affinity: -45, relation: 'rival' };
  }
  const blockedMeet = castWhisperInduceMeeting(world, a2.id, emit);
  assert.equal(blockedMeet.ok, false);
  assert.equal(blockedMeet.blockedReason, 'no_compatible_peer');

  // 5. Dádiva da Terra: reabastece arbustos e hortas no raio sem criar obstáculos extras
  const bush = world.resources.find((r) => r.kind === 'berry_bush')!;
  bush.amount = 0;
  const resCountBefore = world.resources.length;
  const bountyRes = castMapEarthBounty(world, bush.x, bush.y, emit);
  assert.equal(bountyRes.ok, true);
  assert.equal(bush.amount, bush.maxAmount);
  assert.equal(world.resources.length, resCountBefore, 'não deve criar novos nós sobre construções');

  // 6. Chuva Fértil: clima temporário (~45s) sem alterar o calendário, expirando naturalmente
  const seasonBefore = world.time.season;
  const dayBefore = world.time.dayOfSeason;
  const rainRes = castMapFertileRain(world, world.villages[0].centerX, world.villages[0].centerY, emit);
  assert.equal(rainRes.ok, true);
  assert.equal(world.divineWeather?.kind, 'fertile_rain');
  assert.equal(world.divineWeather?.remainingSeconds, FERTILE_RAIN_DURATION_SECONDS);
  assert.equal(world.time.season, seasonBefore);
  assert.equal(world.time.dayOfSeason, dayBefore);

  setSimulationSpeed(world, 5);
  const stepsToExpire = Math.ceil((FERTILE_RAIN_DURATION_SECONDS + 2) / (0.05 * 5));
  for (let i = 0; i < stepsToExpire; i++) {
    stepWorld(world, 0.05);
    if (!world.divineWeather) break;
  }
  assert.equal(world.divineWeather === null, true, 'Chuva Fértil deve expirar automaticamente ao fim dos 45s');

  // 7. Tempestade Controlada: piso health >= 25, poupa crianças e moradores abrigados, emite evento clicável
  const strikeX = world.villages[0].centerX;
  const strikeY = world.villages[0].centerY;
  const exposedAdult = world.agents.find((a) => a.alive && a.lifeStage === 'adult')!;
  exposedAdult.x = strikeX + 20;
  exposedAdult.y = strikeY;
  exposedAdult.isInsideHouse = false;
  exposedAdult.needs.health = 32; // 32 - 14 seria 18 -> deve travar no piso 25

  const shelteredAdult = world.agents.find(
    (a) => a.alive && a.lifeStage === 'adult' && a.id !== exposedAdult.id
  )!;
  shelteredAdult.x = strikeX + 15;
  shelteredAdult.y = strikeY;
  shelteredAdult.isInsideHouse = true;
  shelteredAdult.needs.health = 80;

  const childVictim = world.agents.find((a) => a.alive) === exposedAdult ? world.agents[4] : world.agents[3];
  childVictim.lifeStage = 'child';
  childVictim.age = 8;
  childVictim.x = strikeX + 10;
  childVictim.y = strikeY;
  childVictim.isInsideHouse = false;
  childVictim.needs.health = 85;

  const stormRes = castMapControlledStorm(world, strikeX, strikeY, () => 0.5, emit);
  assert.equal(stormRes.ok, true);
  assert.equal(world.divineWeather?.kind, 'controlled_storm');
  assert.equal(world.divineWeather?.remainingSeconds, CONTROLLED_STORM_DURATION_SECONDS);
  assert.equal(exposedAdult.needs.health, STORM_SAFE_HEALTH_FLOOR, 'saúde deve respeitar piso seguro >= 25');
  assert.equal(shelteredAdult.needs.health, 80, 'morador abrigado em casa deve ser poupado');
  assert.equal(childVictim.needs.health, 85, 'crianças devem ser poupadas da tempestade');
  assert.ok(
    world.events.some((e) => e.type === 'divine' && typeof e.target?.x === 'number'),
    'poderes no mapa devem registrar evento divine clicável na Crônica'
  );
});

test('v0.14.1: Alinhamento do capuz de Curandeiro + alertas de Alento e encontro Generoso x Ganancioso', async () => {
  const { castWhisperComfort, castWhisperInduceMeeting } = await import('./divinePowers');
  const { toggleProtagonist } = await import('./protagonists');
  const { getEquipmentSummary } = await import('./traits');

  const world = createWorldState(140141, 'winding_river');
  const [a0, a1] = world.agents;

  // 1. getEquipmentSummary: Sobrevivente com Afinidade Mágica NÃO usa capuz; Curandeiro/healing usa
  a0.profession = 'Sobrevivente';
  a0.action = 'wandering';
  a0.innateTraits = ['Afinidade Mágica'];
  assert.equal(getEquipmentSummary(a0, 'Primavera').headgear, 'Descoberto');
  assert.equal(getEquipmentSummary(a0, 'Inverno').headgear, 'Gorro quente de inverno');

  a0.action = 'healing';
  assert.equal(getEquipmentSummary(a0, 'Primavera').headgear, 'Capuz místico');
  assert.equal(getEquipmentSummary(a0, 'Inverno').headgear, 'Capuz místico forrado');

  a0.action = 'wandering';
  a0.profession = 'Curandeiro';
  assert.equal(getEquipmentSummary(a0, 'Primavera').headgear, 'Capuz místico');

  // 2. castWhisperComfort em Protagonista com recuperação real emite alerta mesmo sem rolar Devoto
  a0.profession = 'Sobrevivente';
  a0.innateTraits = [];
  toggleProtagonist(world, a0.id);
  const alertsBefore = world.protagonistAlerts.length;
  a0.needs.health = 52;
  a0.needs.energy = 40;
  castWhisperComfort(world, a0.id, () => 0.95);
  assert.equal(a0.acquiredTraits.includes('Devoto'), false);
  assert.equal(world.protagonistAlerts.length, alertsBefore + 1);

  // 3. castWhisperInduceMeeting dá afinidade positiva em par Generoso x Ganancioso e limpa heldItem
  a0.innateTraits = ['Generoso'];
  a0.heldItem = 'wood';
  a0.relationships = {};
  a1.innateTraits = ['Ganancioso'];
  a1.heldItem = 'basket';
  a1.relationships = {};
  for (const other of world.agents) {
    if (other.id !== a0.id && other.id !== a1.id) {
      other.isInsideHouse = true;
      a0.relationships[other.id] = { targetId: other.id, affinity: -40, relation: 'rival' };
    }
  }
  const meet = castWhisperInduceMeeting(world, a0.id);
  assert.equal(meet.ok, true);
  assert.equal(a0.heldItem, 'none');
  assert.equal(a1.heldItem, 'none');
  assert.ok(
    (a0.relationships[a1.id]?.affinity ?? 0) > 0,
    'Sussurro Induzir Encontro deve gerar ganho positivo mesmo em Generoso x Ganancioso'
  );
});

test('v0.15.0: Auto-Save localStorage, sanitização de filas, câmera, migração e proteção contra corrupção/cota', async () => {
  const {
    AUTOSAVE_STORAGE_KEY,
    SAVE_VERSION,
    buildExportFilename,
    clearAutoSave,
    loadWorldFromLocalStorage,
    parseWorldSaveJson,
    saveWorldToLocalStorage,
  } = await import('../storage/saveManager');

  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };

  const world = createWorldState(150150, 'winding_river');
  world.pendingSounds.push('heal', 'storm');
  world.pendingVoices.push({ agentId: world.agents[0].id, lifeStage: 'adult', x: 500, y: 500 });
  world.pendingEffects.push({ kind: 'divine_blessing', x: 500, y: 500 });

  const writeRes = saveWorldToLocalStorage(
    world,
    { x: 1120.4, y: 760.8, zoom: 2.35 },
    mockStorage
  );
  assert.equal(writeRes.ok, true);
  assert.ok(writeRes.bytes > 10_000);
  // Mundo vivo em memória não deve ser mutado durante a serialização
  assert.equal(world.pendingSounds.length, 2);
  assert.equal(world.pendingEffects.length, 1);

  const loaded = loadWorldFromLocalStorage(mockStorage);
  assert.ok(loaded && loaded.ok);
  assert.equal(loaded.envelope.saveVersion, SAVE_VERSION);
  assert.equal(loaded.envelope.world.seed, world.seed);
  assert.equal(loaded.envelope.world.valleyName, world.valleyName);
  assert.deepEqual(loaded.envelope.camera, { x: 1120.4, y: 760.8, zoom: 2.35 });
  assert.equal(loaded.envelope.world.pendingSounds.length, 0);
  assert.equal(loaded.envelope.world.pendingVoices.length, 0);
  assert.equal(loaded.envelope.world.pendingEffects.length, 0);

  // Export filename padronizado
  const fname = buildExportFilename(world);
  assert.ok(fname.startsWith('projetogod-') && fname.endsWith('.json'));

  // Rejeita JSON corrompido ou versão futura
  assert.equal(parseWorldSaveJson('{corrupted').ok, false);
  assert.equal(
    parseWorldSaveJson(JSON.stringify({ saveVersion: SAVE_VERSION + 1, world })).ok,
    false
  );

  // Migração segura de snapshot antigo sem campos da Fase 3
  const legacySnapshot = JSON.parse(JSON.stringify(world));
  delete legacySnapshot.clans;
  delete legacySnapshot.protagonistIds;
  delete legacySnapshot.protagonistAlerts;
  delete legacySnapshot.divineWeather;
  const migrated = parseWorldSaveJson(JSON.stringify(legacySnapshot));
  assert.ok(migrated.ok);
  assert.equal(migrated.migrated, true);
  assert.deepEqual(migrated.envelope.world.clans, []);
  assert.deepEqual(migrated.envelope.world.protagonistIds, []);

  // QuotaExceededError faz retry compactando apenas diários de mortos não-protagonistas
  const deadRegular = world.agents[1];
  deadRegular.alive = false;
  deadRegular.diary = Array.from({ length: 12 }, (_, i) => ({
    id: `d_reg_${i}`,
    day: i + 1,
    year: 1,
    season: 'Primavera' as const,
    category: 'social' as const,
    text: `Registro antigo ${i}`,
  }));
  const deadProtagonist = world.agents[2];
  deadProtagonist.alive = false;
  deadProtagonist.isProtagonist = true;
  world.protagonistIds.push(deadProtagonist.id);
  deadProtagonist.diary = Array.from({ length: 10 }, (_, i) => ({
    id: `d_mem_${i}`,
    day: i + 1,
    year: 1,
    season: 'Primavera' as const,
    category: 'milestone' as const,
    text: `Marco memorial ${i}`,
  }));

  let setAttempts = 0;
  const quotaStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      setAttempts++;
      if (setAttempts === 1) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
  const compactRes = saveWorldToLocalStorage(world, null, quotaStorage);
  assert.equal(compactRes.ok, true);
  assert.equal(setAttempts, 2);
  const reloadedCompact = loadWorldFromLocalStorage(quotaStorage);
  assert.ok(reloadedCompact && reloadedCompact.ok);
  const reloadedRegular = reloadedCompact.envelope.world.agents.find((a) => a.id === deadRegular.id)!;
  const reloadedMemorial = reloadedCompact.envelope.world.agents.find(
    (a) => a.id === deadProtagonist.id
  )!;
  assert.equal(reloadedRegular.diary.length, 4, 'compactação deve podar falecidos comuns para 4 entradas');
  assert.equal(reloadedMemorial.diary.length, 10, 'compactação deve preservar diário completo do memorial');

  clearAutoSave(mockStorage);
  assert.equal(store.has(AUTOSAVE_STORAGE_KEY), false);
});

test('v0.16.0: atributos enxutos, HP/CA sincronizados, progressão de Nível/XP e resumo de arco/carne', async () => {
  const {
    applyAgentHpDelta,
    computeAgentArmorClass,
    computeAgentMaxHp,
    getHunterWeapon,
    getStatModifier,
    getXpForNextLevel,
    grantCharacterXp,
    syncAgentHpFromHealthPct,
  } = await import('./combat');
  const { grantMasteryXp } = await import('./professions');
  const { getEquipmentSummary } = await import('./traits');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(16016, 'winding_river');
  const agent = world.agents.find((a) => a.lifeStage === 'adult')!;

  assert.ok(
    agent.stats.vig >= 1 && agent.stats.vig <= 10 &&
      agent.stats.agi >= 1 && agent.stats.agi <= 10 &&
      agent.stats.ast >= 1 && agent.stats.ast <= 10 &&
      agent.stats.cor >= 1 && agent.stats.cor <= 10,
    'fundadores devem nascer com atributos na escala 1–10'
  );
  assert.equal(agent.level, 1);
  assert.equal(agent.xp, 0);
  assert.equal(agent.maxHp, computeAgentMaxHp(agent));
  assert.equal(getStatModifier(agent.stats.agi), Math.floor(agent.stats.agi / 2));

  // Curva de XP progressiva (v0.19.2): exige bem mais XP para veteranos Lv.5+ e não infla com turnos de balcão
  assert.equal(getXpForNextLevel(1), 80);
  assert.ok(getXpForNextLevel(5) >= 500, 'nível 5->6 deve exigir pelo menos 500 XP');
  assert.ok(getXpForNextLevel(9) >= 1500, 'nível 9->10 deve exigir pelo menos 1500 XP');

  const prevMerchantProf = agent.profession;
  agent.profession = 'Mercador';
  grantMasteryXp(agent, 4, world);
  assert.equal(agent.xp, 0, 'turno rotineiro do Mercador no balcão não pode conceder XP de nível');
  agent.profession = prevMerchantProf;

  // Sincronização exata entre needs.health (%) e hp absoluto
  agent.needs.health = 50;
  syncAgentHpFromHealthPct(agent);
  assert.ok(Math.abs(agent.hp - agent.maxHp * 0.5) < 0.01);

  applyAgentHpDelta(agent, -4);
  assert.ok(Math.abs(agent.needs.health - (agent.hp / agent.maxHp) * 100) < 0.01);

  // Progressão de Nível e ganho de HP máximo
  const prevMaxHp = agent.maxHp;
  const leveled = grantCharacterXp(agent, getXpForNextLevel(1), world, (type, msg, target) =>
    pushWorldEvent(world, type, msg, target)
  );
  assert.equal(leveled, true, 'ganhar XP total do Nível 1 (80 XP) deve promover do Nível 1 para 2');
  assert.equal(agent.level, 2);
  assert.ok(agent.maxHp > prevMaxHp, 'subir de nível deve aumentar o HP máximo');
  assert.ok(
    agent.diary.some((d) => d.text.includes('Nível 2')),
    'promoção de nível deve registrar marco no Diário Vivo'
  );

  // CA inclui base 10 + AGI/2
  assert.equal(computeAgentArmorClass(agent), 10 + getStatModifier(agent.stats.agi));

  // Seleção de arma: Aprendiz com AGI baixa usa lança; Experiente ou AGI >= 6 usa arco
  agent.profession = 'Caçador';
  agent.mastery = 'Aprendiz';
  agent.stats.agi = 4;
  assert.equal(getHunterWeapon(agent), 'spear');

  agent.mastery = 'Experiente';
  assert.equal(getHunterWeapon(agent), 'bow');
  agent.heldItem = 'bow';
  assert.equal(getEquipmentSummary(agent, 'Primavera').mainHand, 'Arco de caça');

  agent.heldItem = 'meat';
  assert.equal(getEquipmentSummary(agent, 'Primavera').mainHand, 'Carne de caça');

  const rng = createRng(42);
  assert.ok(rng() >= 0 && rng() <= 1);
});

test('v0.16.0: combate D&D (crit/hit/block/dodge/miss), arco com flecha, javali em fighting, proteção <= 6 e morte real > 6', async () => {
  const {
    LOW_POP_SAFE_HP_FLOOR_PCT,
    resolveAgentWeaponAttack,
    resolveAttackRoll,
  } = await import('./combat');

  const fixedRng = (d20Float: number, dmgFloat = 0.5) => {
    let call = 0;
    return () => {
      call++;
      return call === 1 ? d20Float : dmgFloat;
    };
  };
  assert.equal(
    resolveAttackRoll({ attackBonus: 10, damageDie: 6, damageBonus: 2, targetAc: 11 }, fixedRng(0.0)).outcome,
    'miss',
    '1 natural deve sempre errar'
  );
  const critRes = resolveAttackRoll(
    { attackBonus: 0, damageDie: 6, damageBonus: 1, targetAc: 25 },
    fixedRng(0.99)
  );
  assert.equal(critRes.outcome, 'crit', '20 natural deve sempre ser crítico');
  assert.ok(critRes.damage >= 3, 'crítico deve rolar o dado duas vezes + bônus');
  assert.equal(
    resolveAttackRoll(
      { attackBonus: 0, damageDie: 4, damageBonus: 0, targetAc: 14, targetArmorAndShield: 2, targetAgiMod: 2 },
      fixedRng(0.6)
    ).outcome,
    'block'
  );
  assert.equal(
    resolveAttackRoll(
      { attackBonus: 0, damageDie: 4, damageBonus: 0, targetAc: 13, targetArmorAndShield: 0, targetAgiMod: 3 },
      fixedRng(0.5)
    ).outcome,
    'dodge'
  );

  // Caçador com arco dispara arrow_shot e provoca investida do javali
  const world = createWorldState(44556, 'winding_river');
  world.discoveries.fire = true;
  world.discoveries.tools = true;

  const archer = world.agents[0];
  archer.profession = 'Caçador';
  archer.mastery = 'Experiente';
  archer.stats.agi = 8;
  archer.action = 'hunting';
  archer.heldItem = 'bow';
  archer.actionTimer = 15;
  archer.needs.hunger = 5;
  archer.needs.energy = 95;
  archer.needs.health = 100;

  const boar = world.animals.find((a) => a.species === 'boar')!;
  boar.x = archer.x + 85;
  boar.y = archer.y;
  archer.targetId = boar.id;

  const atk = resolveAgentWeaponAttack(archer, boar, 'bow', world, fixedRng(0.85));
  assert.ok(atk.damage > 0);
  assert.ok(
    world.pendingEffects.some((e) => e.kind === 'arrow_shot'),
    'ataque de arco deve emitir cue visual arrow_shot'
  );
  assert.ok(
    world.pendingCombatTexts.length > 0,
    'ataque deve enfileirar texto flutuante em pendingCombatTexts'
  );

  // Javali ignora caminhantes pacíficos
  const peacefulWalker = world.agents[1];
  peacefulWalker.action = 'wandering';
  peacefulWalker.x = boar.x + 25;
  peacefulWalker.y = boar.y;
  boar.aggroTargetId = null;
  boar.state = 'grazing';
  stepWorld(world, 0.05);
  assert.notEqual(boar.aggroTargetId, peacefulWalker.id, 'javali não deve atacar caminhantes pacíficos');

  // Proteção de morte em combate enquanto população viva <= 6 (trava piso em 25%)
  const woundedHunter = world.agents[2];
  woundedHunter.profession = 'Caçador';
  woundedHunter.action = 'hunting';
  woundedHunter.targetId = boar.id;
  woundedHunter.x = boar.x - 18;
  woundedHunter.y = boar.y;
  woundedHunter.needs.health = 28;
  woundedHunter.hp = (woundedHunter.needs.health / 100) * woundedHunter.maxHp;
  woundedHunter.needs.hunger = 10;
  woundedHunter.needs.energy = 90;
  boar.aggroTargetId = woundedHunter.id;
  boar.state = 'fighting';
  boar.combatCooldown = 0;

  setSimulationSpeed(world, 1);
  for (let i = 0; i < 40; i++) {
    stepWorld(world, 0.05);
  }
  assert.equal(woundedHunter.alive, true, 'com <= 6 vivos, proteção parcial impede morte em combate');
  assert.ok(
    woundedHunter.needs.health >= LOW_POP_SAFE_HP_FLOOR_PCT - 0.5,
    `HP com proteção <= 6 deve respeitar piso >= ${LOW_POP_SAFE_HP_FLOOR_PCT}%`
  );

  // Quando população viva > 6, combate real contra javali pode causar morte
  const extra1 = { ...world.agents[3], id: 'extra_1', alive: true };
  const extra2 = { ...world.agents[4], id: 'extra_2', alive: true };
  world.agents.push(extra1, extra2);

  const doomedHunter = world.agents[3];
  doomedHunter.alive = true;
  doomedHunter.isInsideHouse = false;
  doomedHunter.action = 'hunting';
  doomedHunter.targetId = boar.id;
  doomedHunter.x = boar.x - 18;
  doomedHunter.y = boar.y;
  doomedHunter.hp = 1;
  doomedHunter.needs.health = (1 / doomedHunter.maxHp) * 100;
  doomedHunter.needs.hunger = 10;
  doomedHunter.needs.energy = 90;
  boar.state = 'fighting';
  boar.aggroTargetId = doomedHunter.id;
  boar.combatCooldown = 0;
  boar.x = doomedHunter.x + 16;
  boar.y = doomedHunter.y;

  for (let i = 0; i < 200 && doomedHunter.alive; i++) {
    if (doomedHunter.alive) {
      doomedHunter.action = 'hunting';
      doomedHunter.targetId = boar.id;
      doomedHunter.x = boar.x - 16;
      doomedHunter.y = boar.y;
      boar.aggroTargetId = doomedHunter.id;
      boar.state = 'fighting';
      boar.combatCooldown = 0;
    }
    stepWorld(world, 0.05);
  }
  assert.equal(doomedHunter.alive, false, 'com população > 6, golpe fatal de javali deve matar o habitante');
  assert.ok(
    world.events.some((e) => e.type === 'death' && e.message.includes('javali')),
    'morte em combate deve entrar na Crônica'
  );
});

test('v0.16.0: saveManager hidrata saves legados da v0.15.0 sem stats/HP/CA e limpa pendingCombatTexts', async () => {
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');

  const world = createWorldState(77889, 'winding_river');
  world.pendingCombatTexts.push({
    id: 999,
    x: 100,
    y: 100,
    text: '-5',
    outcome: 'hit',
  });

  const serialized = serializeWorldSave(world);
  assert.equal(world.pendingCombatTexts.length, 1);
  const parsedCurrent = JSON.parse(serialized.json);
  assert.deepEqual(parsedCurrent.world.pendingCombatTexts, []);

  delete parsedCurrent.world.pendingCombatTexts;
  for (const ag of parsedCurrent.world.agents) {
    delete ag.stats;
    delete ag.level;
    delete ag.xp;
    delete ag.hp;
    delete ag.maxHp;
    delete ag.combatCooldown;
    delete ag.carryingMeat;
  }
  for (const an of parsedCurrent.world.animals) {
    delete an.armorClass;
    delete an.combatCooldown;
    delete an.aggroTargetId;
    delete an.chargeTimer;
  }

  const migrated = parseWorldSaveJson(JSON.stringify(parsedCurrent));
  assert.equal(migrated.ok, true);
  if (!migrated.ok) return;
  assert.equal(migrated.migrated, true, 'save v0.15.0 sem atributos deve ser sinalizado como migrado');
  assert.deepEqual(migrated.envelope.world.pendingCombatTexts, []);
  for (const ag of migrated.envelope.world.agents) {
    assert.ok(ag.stats && ag.stats.vig >= 1 && ag.stats.agi >= 1);
    assert.equal(ag.level, 1);
    assert.ok(ag.maxHp >= 10 && ag.hp > 0);
  }
  for (const an of migrated.envelope.world.animals) {
    const expectedAc = getAnimalCombatProfile(an.species).armorClass;
    assert.equal(an.armorClass, expectedAc, 'animais legados devem receber armorClass da espécie');
  }
});

test('v0.17.0: moeda inicial (15), maioridade (+10), reserva comunal gratuita e comércio em lote na barraquinha', async () => {
  const {
    COMING_OF_AGE_COINS,
    FOUNDER_STARTING_COINS,
    PELT_PRICE,
    RATION_PRICE,
    initializeMarketStallInventory,
    settleAgentDelivery,
    tryBuyReinforcedRation,
  } = await import('./economy');
  const { createNewbornAgent } = await import('./villages');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(51700, 'winding_river');
  const village = world.villages[0];
  const rng = createRng(51700);

  // 1. Fundadores adultos/idosos nascem com 15 moedas, criança fundadora com 0 e village.pelts = 0
  assert.equal(village.pelts, 0);
  for (const founder of world.agents.filter((a) => a.species === 'human')) {
    const expectedCoins = founder.lifeStage === 'child' ? 0 : FOUNDER_STARTING_COINS;
    assert.equal(founder.coins, expectedCoins);
    assert.equal(founder.carryingPelts, 0);
    assert.ok(founder.equipment);
  }

  // 2. Recém-nascido começa com 0 moedas e ganha +10 ao atingir 15 anos
  const child = createNewbornAgent(
    'child_coin_test',
    village.id,
    null,
    village.centerX,
    village.centerY,
    new Set(world.agents.map((a) => a.name)),
    rng,
    {
      father: world.agents[1],
      mother: world.agents[2],
      time: world.time,
    }
  );
  assert.equal(child.coins, 0);
  assert.equal(child.lifeStage, 'child');
  world.agents.push(child);

  // Avança idade para perto de 15 anos e simula passagem do dia
  child.age = 14.99;
  world.discoveries.fire = true;
  world.time.dayProgress = 0.99;
  setSimulationSpeed(world, 1);
  stepWorld(world, 2.0);
  assert.equal(child.lifeStage, 'adult');
  assert.equal(child.coins, COMING_OF_AGE_COINS);

  // 3. Reserva comunal gratuita: habitante sem moedas e sem barraquinha come de village.food
  const brokeAgent = world.agents.find((a) => a.lifeStage === 'adult')!;
  brokeAgent.coins = 0;
  brokeAgent.needs.hunger = 80;
  brokeAgent.action = 'eating';
  brokeAgent.actionTimer = 0;
  brokeAgent.targetPos = { x: village.centerX, y: village.centerY };
  brokeAgent.x = village.centerX;
  brokeAgent.y = village.centerY;
  village.food = 12;
  for (let i = 0; i < 70; i++) {
    stepWorld(world, 0.05);
  }
  assert.ok(brokeAgent.needs.hunger < 60, 'habitante sem moedas deve comer da reserva comunal gratuita');
  assert.ok(village.food < 12);

  // 4. Barraquinha concluída compra peles/excedentes em lote e vende ração reforçada
  const stall: Structure = {
    id: 'str_stall_econ',
    kind: 'market_stall',
    name: 'Barraquinha do Mercado',
    villageId: village.id,
    x: village.centerX + 110,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1 as const,
    targetLevel: 1 as const,
    upgrading: false,
    capacity: 0,
    roofColor: '#C4573D',
    woodTone: '#8D5B39',
    variant: 0,
  };
  initializeMarketStallInventory(stall, world, rng);
  world.structures.push(stall);

  const trader = world.agents[2];
  trader.coins = 5;
  trader.carryingPelts = 2;
  trader.carryingFood = 5;
  village.food = 25; // acima do piso comunal para gerar excedente vendável

  const stallCoinsBefore = stall.stallCoins ?? 0;
  const settlement = settleAgentDelivery(trader, village, stall, world, rng);
  assert.ok(settlement.peltsSold === 2, 'entrega deve vender peles para a barraquinha');
  assert.ok(settlement.coinsEarned >= 2 * PELT_PRICE);
  assert.equal(trader.coins, 5 + settlement.coinsEarned);
  assert.equal(stall.stallCoins, stallCoinsBefore - settlement.coinsEarned);
  assert.equal(trader.carryingPelts, 0);

  const stallFoodBefore = stall.stallFood ?? 0;
  const coinsBeforeRation = trader.coins;
  assert.equal(tryBuyReinforcedRation(trader, stall), true);
  assert.equal(trader.coins, coinsBeforeRation - RATION_PRICE);
  assert.equal(stall.stallFood, stallFoodBefore - 1);
});

test('v0.17.0: upgrades autônomos de arma/armadura, escudo (+2 CA, nunca com arco) e relíquias especiais', async () => {
  const {
    computeAgentArmorClass,
    resolveAgentWeaponAttack,
    resolveAnimalRetaliationAttack,
  } = await import('./combat');
  const {
    IRON_GEAR_COST,
    SHIELD_COST,
    STONE_GEAR_COST,
    initializeMarketStallInventory,
    tryAutonomousGearUpgrade,
  } = await import('./economy');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(61700, 'winding_river');
  const village = world.villages[0];
  const rng = createRng(61700);
  const stall: Structure = {
    id: 'str_stall_gear',
    kind: 'market_stall',
    name: 'Barraquinha do Mercado',
    villageId: village.id,
    x: village.centerX + 110,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1 as const,
    targetLevel: 1 as const,
    upgrading: false,
    capacity: 0,
    roofColor: '#C4573D',
    woodTone: '#8D5B39',
    variant: 0,
  };
  const { getMarketStallCatalogItems } = await import('./economy');
  initializeMarketStallInventory(stall, world, rng);
  assert.ok(stall.stallGearInventory, 'barraquinha deve inicializar estoque itemizado');
  assert.equal(stall.stallGearInventory!.stoneWeapons, 1);
  assert.equal(stall.stallGearInventory!.shields, 1);
  const initialCatalog = getMarketStallCatalogItems(stall);
  assert.ok(
    initialCatalog.some((item) => item.key === 'stoneWeapons' && item.price === STONE_GEAR_COST),
    'catálogo da barraquinha deve listar itens nominais com preço real'
  );
  stall.stallSpecialItem = null;
  stall.stallGearStock = 8;
  world.structures.push(stall);

  // 1. Guerreiro corpo a corpo evolui madeira -> pedra -> ferro e compra escudo (+2 CA)
  const adults = world.agents.filter((a) => a.lifeStage === 'adult');
  const fighter = adults[0];
  fighter.profession = 'Construtor';
  fighter.guildClass = 'Cavaleiro';
  fighter.stats.agi = 4; // +2
  fighter.coins = STONE_GEAR_COST + IRON_GEAR_COST + SHIELD_COST + 40;
  fighter.equipment = {
    weaponKind: 'sword',
    weaponTier: 'wood',
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };

  assert.equal(computeAgentArmorClass(fighter), 12);

  tryAutonomousGearUpgrade(fighter, stall, world, rng);
  assert.equal(fighter.equipment.weaponTier, 'stone', 'primeiro upgrade deve evoluir arma para pedra');
  assert.equal(
    stall.stallGearStock,
    7,
    'compra de arma de pedra deve manter stallGearStock sincronizado com o estoque itemizado'
  );

  tryAutonomousGearUpgrade(fighter, stall, world, rng);
  assert.equal(fighter.equipment.armorTier, 'wood', 'segundo upgrade deve adquirir proteção inicial');

  fighter.equipment.armorTier = 'stone';
  tryAutonomousGearUpgrade(fighter, stall, world, rng);
  assert.equal(fighter.equipment.hasShield, true, 'combatente sem arco deve poder equipar offhand_shield');
  assert.equal(
    computeAgentArmorClass(fighter),
    10 + 2 + 2 + 2,
    'CA deve incluir AGI/2 (+2) + armadura de pedra (+2) + escudo (+2)'
  );

  // 2. Arqueiro com arco NUNCA equipa escudo
  const archer = adults[1];
  archer.profession = 'Caçador';
  archer.mastery = 'Experiente';
  archer.coins = 100;
  archer.equipment = {
    weaponKind: 'bow',
    weaponTier: 'stone',
    armorTier: 'none',
    hasShield: true, // tentando forçar estado inválido
    specialItem: null,
  };
  assert.equal(
    computeAgentArmorClass({ ...archer, heldItem: 'bow' }),
    10 + Math.floor(archer.stats.agi / 2),
    'arco de duas mãos nunca soma bônus de escudo na CA'
  );
  tryAutonomousGearUpgrade(archer, stall, world, rng);
  assert.equal(archer.equipment.hasShield, false, 'upgrade autônomo deve impedir escudo com arco');

  // 3. Relíquias especiais: fire_damage + lifesteal e thorns
  const boar = world.animals.find((a) => a.species === 'boar')!;
  boar.health = 40;
  boar.maxHealth = 40;
  fighter.hp = 10;
  fighter.maxHp = 24;
  fighter.needs.health = (10 / 24) * 100;
  fighter.equipment.weaponTier = 'iron';
  fighter.equipment.specialItem = {
    id: 'rel_fire',
    name: 'Maça Ígnea',
    effect: 'fire_damage',
    weaponKind: 'mace',
  };
  const fireAtk = resolveAgentWeaponAttack(fighter, boar, 'mace', world, () => 0.8);
  assert.ok(fireAtk.damage >= 3, 'fire_damage deve somar +2 de dano ígneo ao acertar');

  fighter.equipment.specialItem = {
    id: 'rel_blood',
    name: 'Lâmina Sanguínea',
    effect: 'lifesteal',
    weaponKind: 'sword',
  };
  const hpBeforeLifesteal = fighter.hp;
  resolveAgentWeaponAttack(fighter, boar, 'sword', world, () => 0.8);
  assert.ok(fighter.hp > hpBeforeLifesteal, 'lifesteal deve curar parte da vida ao acertar');

  fighter.equipment.specialItem = {
    id: 'rel_thorns',
    name: 'Broquel Espinhoso',
    effect: 'thorns',
  };
  const boarHealthBefore = boar.health;
  resolveAnimalRetaliationAttack(boar, fighter, world, () => 0.9);
  assert.ok(boar.health < boarHealthBefore, 'thorns deve refletir dano no animal atacante');
});

test('v0.17.0: poço e barraquinha orgânicos (sem sobreposição, irrigação da horta e teto de 1 Mercador)', async () => {
  const {
    findMarketStallSite,
    findWaterWellSite,
    isNearCompletedWaterWell,
  } = await import('./economy');
  const { overlapsBuiltObjects } = await import('./placement');
  const { updateFarmPlots, updateVillageProfessions } = await import('./professions');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(71700, 'winding_river');
  const village = world.villages[0];
  const rng = createRng(71700);
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.discoveries.agriculture = true;

  world.structures.push({
    id: 'str_fire_717',
    kind: 'campfire',
    name: 'Fogueira Central',
    villageId: village.id,
    x: village.centerX,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#C4603C',
    woodTone: '#8B5A3C',
    variant: 0,
  });

  // 1. Poço encontra lote válido sem sobrepor nada e acelera crescimento das hortas no raio
  const wellSite = findWaterWellSite(village, world.structures, world.resources, world.map, rng);
  assert.ok(wellSite, 'deve encontrar posição válida para o poço');
  assert.equal(
    overlapsBuiltObjects(wellSite.x, wellSite.y, 'water_well', world.structures, world.farmPlots),
    false
  );
  const well = {
    id: 'str_well_717',
    kind: 'water_well' as const,
    name: 'Poço da Aldeia',
    villageId: village.id,
    x: wellSite.x,
    y: wellSite.y,
    buildProgress: 100,
    complete: true,
    level: 1 as const,
    targetLevel: 1 as const,
    upgrading: false,
    capacity: 0,
    roofColor: '#8C5234',
    woodTone: '#855736',
    variant: 0,
  };
  world.structures.push(well);
  assert.equal(isNearCompletedWaterWell(world, village.id, well.x + 80, well.y), true);

  world.farmPlots.push({
    id: 'plot_irrigated',
    villageId: village.id,
    x: well.x + 90,
    y: well.y,
    width: 56,
    height: 40,
    stage: 'planted',
    cropKind: 'greens',
    growth: 0,
    tended: 20,
  });
  updateFarmPlots(world, 10);
  assert.ok(world.farmPlots[0].growth > 0 && world.farmPlots[0].tended > 20);

  // 2. Barraquinha encontra lote sem sobrepor fogueira/poço/horta
  const stallSite = findMarketStallSite(
    village,
    world.structures,
    world.resources,
    world.map,
    rng,
    world.farmPlots
  );
  assert.ok(stallSite, 'deve encontrar posição válida para a barraquinha');
  assert.equal(
    overlapsBuiltObjects(stallSite.x, stallSite.y, 'market_stall', world.structures, world.farmPlots),
    false
  );
  world.structures.push({
    id: 'str_stall_717',
    kind: 'market_stall',
    name: 'Barraquinha do Mercado',
    villageId: village.id,
    x: stallSite.x,
    y: stallSite.y,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#C4573D',
    woodTone: '#875735',
    variant: 0,
    stallCoins: 35,
    stallFood: 8,
    stallPelts: 2,
    stallGearStock: 4,
    stallSpecialItem: null,
  });

  // 3. Com menos de 3 adultos vivos, não destaca ninguém para Mercador
  for (let i = 2; i < world.agents.length; i++) {
    world.agents[i].lifeStage = 'child';
    world.agents[i].age = 7;
    world.agents[i].profession = 'Sobrevivente';
  }
  updateVillageProfessions(world);
  assert.equal(
    world.agents.filter((a) => a.profession === 'Mercador').length,
    0,
    'com menos de 3 adultos, vila não deve alocar Mercador'
  );

  // Com >= 3 adultos vivos, aloca no máximo 1 Mercador
  for (const ag of world.agents) {
    ag.lifeStage = 'adult';
    ag.age = 22;
    ag.profession = 'Sobrevivente';
  }
  world.agents[2].personality = 'Ambicioso';
  updateVillageProfessions(world);
  const merchantCount = world.agents.filter((a) => a.profession === 'Mercador').length;
  assert.equal(merchantCount, 1, 'vila com barraquinha e >= 3 adultos deve ter exatamente 1 Mercador');
});

test('v0.17.0: saveManager hidrata saves legados sem moedas, peles ou equipamento e preserva market_stall', async () => {
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');

  const world = createWorldState(81700, 'winding_river');
  const village = world.villages[0];
  world.structures.push({
    id: 'str_stall_save',
    kind: 'market_stall',
    name: 'Barraquinha do Mercado',
    villageId: village.id,
    x: village.centerX + 100,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#C4573D',
    woodTone: '#875735',
    variant: 0,
    stallCoins: 42,
    stallFood: 7,
    stallPelts: 3,
    stallGearStock: 5,
    stallSpecialItem: {
      id: 'rel_save_1',
      name: 'Adaga Célere',
      effect: 'swift',
      weaponKind: 'dagger',
    },
  });

  const parsed = JSON.parse(serializeWorldSave(world).json);
  delete parsed.world.villages[0].pelts;
  for (const ag of parsed.world.agents) {
    delete ag.coins;
    delete ag.carryingPelts;
    delete ag.equipment;
  }

  const migrated = parseWorldSaveJson(JSON.stringify(parsed));
  assert.equal(migrated.ok, true);
  if (!migrated.ok) return;
  assert.equal(migrated.migrated, true);
  assert.equal(migrated.envelope.world.villages[0].pelts, 0);
  for (const ag of migrated.envelope.world.agents.filter((a) => a.species === 'human')) {
    assert.equal(ag.coins, ag.lifeStage === 'child' ? 0 : 15);
    assert.equal(ag.carryingPelts, 0);
    assert.ok(ag.equipment && ag.equipment.weaponTier === 'wood');
  }
  const restoredStall = migrated.envelope.world.structures.find((s) => s.id === 'str_stall_save');
  assert.ok(restoredStall);
  assert.equal(restoredStall?.stallCoins, 42);
  assert.equal(restoredStall?.stallSpecialItem?.name, 'Adaga Célere');
});

test('v0.17.1: praça cheia não trava wood em 15–16 e barraquinha/Mercador avançam antes de casa preventiva', async () => {
  const { findMarketStallSite, getCompletedMarketStall } = await import('./economy');
  const { overlapsBuiltObjects } = await import('./placement');
  const { scoreProductiveActivities } = await import('./utilityAI');
  const { createNewbornAgent } = await import('./villages');

  const world = createWorldState(7777, 'winding_river');
  const village = world.villages[0];
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.discoveries.agriculture = true;
  world.time.dayProgress = 0.35; // Meio da manhã
  world.time.dayPhase = 'Manhã';

  const cx = village.centerX;
  const cy = village.centerY;

  world.structures.push(
    {
      id: 'str_fire_7777',
      kind: 'campfire',
      name: 'Fogueira Central',
      villageId: village.id,
      x: cx,
      y: cy,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 0,
      roofColor: '#C4603C',
      woodTone: '#8B5A3C',
      variant: 0,
    },
    {
      id: 'str_h1_7777',
      kind: 'house',
      name: 'Casa de Madeira 1',
      villageId: village.id,
      x: cx - 172,
      y: cy,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: HOUSE_CAPACITY,
      roofColor: '#C69750',
      woodTone: '#B28256',
      variant: 0,
    },
    {
      id: 'str_h2_7777',
      kind: 'house',
      name: 'Casa de Madeira 2',
      villageId: village.id,
      x: cx + 172,
      y: cy,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: HOUSE_CAPACITY,
      roofColor: '#B68845',
      woodTone: '#A5754B',
      variant: 1,
    },
    {
      id: 'str_well_7777',
      kind: 'water_well',
      name: 'Poço da Aldeia',
      villageId: village.id,
      x: cx + 100,
      y: cy - 88,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 0,
      roofColor: '#9C8A74',
      woodTone: '#8C623D',
      variant: 0,
    }
  );

  // Canteiros ocupando boa parte da praça interna
  world.farmPlots.push(
    {
      id: 'farm_1_7777',
      villageId: village.id,
      x: cx,
      y: cy - 108,
      width: 68,
      height: 44,
      stage: 'growing',
      growth: 55,
      tended: 80,
      cropKind: 'greens',
    },
    {
      id: 'farm_2_7777',
      villageId: village.id,
      x: cx - 72,
      y: cy + 102,
      width: 68,
      height: 44,
      stage: 'growing',
      growth: 55,
      tended: 80,
      cropKind: 'wheat',
    },
    {
      id: 'farm_3_7777',
      villageId: village.id,
      x: cx + 72,
      y: cy + 102,
      width: 68,
      height: 44,
      stage: 'growing',
      growth: 55,
      tended: 80,
      cropKind: 'roots',
    }
  );

  // Eleva população humana para 8 (mesma capacidade das 2 casas Nv.2)
  const existingNames = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.species === 'human').length < 8) {
    const child = createNewbornAgent(
      `agt_extra_${world.nextId++}`,
      village.id,
      'str_h2_7777',
      cx + 12,
      cy + 18,
      existingNames,
      () => 0.4
    );
    existingNames.add(child.name);
    world.agents.push(child);
  }
  for (const ag of world.agents) {
    ag.homeId = ag.homeId ?? 'str_h1_7777';
  }
  const adult = world.agents.find((a) => a.lifeStage !== 'child')!;

  // 1. Com wood = 15 (< 16 barraquinha e < 18 casa Nv.2), Utility AI NÃO deve pontuar building falso
  village.wood = 15;
  const scoresAt15 = scoreProductiveActivities(adult, world);
  assert.equal(
    scoresAt15.building,
    0,
    'com 15 de madeira (< 16 e < 18), building não pode bloquear chopping'
  );
  assert.ok(scoresAt15.chopping > 0, 'chopping deve continuar ativo com 15 de madeira');

  // 2. findMarketStallSite deve encontrar terreno válido mesmo com praça interna lotada
  const site = findMarketStallSite(
    village,
    world.structures,
    world.resources,
    world.map,
    () => 0.25,
    world.farmPlots
  );
  assert.ok(site, 'praça cheia ainda deve encontrar anel externo para a Barraquinha');
  assert.equal(
    overlapsBuiltObjects(site!.x, site!.y, 'market_stall', world.structures, world.farmPlots),
    false
  );

  // 3. Mesmo com wood = 20 (>= 18 da 3ª casa), Barraquinha deve sair antes da casa preventiva
  village.wood = 20;
  village.food = 60;
  for (let i = 0; i < 60 * 35; i++) {
    stepWorld(world, 1 / 60);
    if (getCompletedMarketStall(world, village.id)) break;
  }

  const completedStall = getCompletedMarketStall(world, village.id);
  assert.ok(completedStall, 'Barraquinha do Mercador deve ser construída e concluída');
  assert.equal(
    world.agents.filter((a) => a.alive && a.profession === 'Mercador').length,
    1,
    'Mercador deve ser alocado automaticamente assim que a barraquinha concluir'
  );
});

test('v0.17.2: Lote D (water_well.webp e market_stall.webp) no manifest e mapeamento do renderer', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');

  const manifestRaw = await fs.readFile(
    path.resolve(process.cwd(), 'public/sprites/manifest.json'),
    'utf8'
  );
  const manifest = JSON.parse(manifestRaw) as { sprites: Record<string, string> };

  assert.equal(manifest.sprites.water_well, '/sprites/water_well.webp');
  assert.equal(manifest.sprites.market_stall, '/sprites/market_stall.webp');

  // Verifica que os dois WebPs existem fisicamente e têm tamanho otimizado (< 80 KB)
  const wellStat = await fs.stat(
    path.resolve(process.cwd(), 'public/sprites/water_well.webp')
  );
  const stallStat = await fs.stat(
    path.resolve(process.cwd(), 'public/sprites/market_stall.webp')
  );

  assert.ok(wellStat.size > 20000 && wellStat.size < 85000, `water_well.webp tamanho esperado (~56KB): ${wellStat.size}`);
  assert.ok(stallStat.size > 25000 && stallStat.size < 90000, `market_stall.webp tamanho esperado (~66KB): ${stallStat.size}`);

  // Verifica que os JPEGs brutos da raiz e de public/sprites foram removidos
  await assert.rejects(
    fs.stat(path.resolve(process.cwd(), 'public/sprites/water_well.jpg')),
    'water_well.jpg bruto deve ter sido excluído após conversão'
  );
  await assert.rejects(
    fs.stat(path.resolve(process.cwd(), 'public/sprites/market_stall.jpg')),
    'market_stall.jpg bruto deve ter sido excluído após conversão'
  );
});

test('v0.18.0: mapa 3x3 (~7200x4800), 9 chunks, Névoa de Guerra inicial, Olho Divino e migração com translação (+2400, +1600)', async () => {
  const { isWorldPointExplored, updateFogOfWarAgents } = await import('./fogOfWar');
  const { parseWorldSaveJson } = await import('../storage/saveManager');

  // 1. Geração procedural com escala 3x3
  const world = createWorldState(101);
  assert.equal(world.map.width, 7200, 'Largura global do mundo deve ser 7200px');
  assert.equal(world.map.height, 4800, 'Altura global do mundo deve ser 4800px');
  assert.equal(world.map.chunks?.length, 9, 'Deve registrar os 9 chunks biomas do mundo 3x3');

  // A aldeia inicial fica posicionada no Chunk Central (1, 1) -> x: 2400..4800, y: 1600..3200
  const village = world.villages[0];
  assert.ok(village, 'Deve haver uma aldeia inicial');
  assert.ok(village.centerX >= 2400 && village.centerX <= 4800, `Centro X da aldeia (${village.centerX}) deve estar no Chunk 1`);
  assert.ok(village.centerY >= 1600 && village.centerY <= 3200, `Centro Y da aldeia (${village.centerY}) deve estar no Chunk 1`);

  // 2. Névoa de Guerra por bitset
  assert.ok(world.fogOfWar, 'WorldState deve possuir estrutura de névoa de guerra');
  assert.equal(world.fogOfWar.cols, 60, 'Grade de névoa deve ter 60 colunas');
  assert.equal(world.fogOfWar.rows, 40, 'Grade de névoa deve ter 40 linhas');
  assert.equal(world.fogOfWar.cellSize, 120, 'Célula de névoa deve medir 120px');

  // Clareira da aldeia inicial deve estar revelada
  assert.equal(
    isWorldPointExplored(world.fogOfWar, village.centerX, village.centerY),
    true,
    'O centro da aldeia deve começar explorado na névoa de guerra'
  );

  // Ponto remoto em outro chunk deve estar coberto pela névoa
  assert.equal(
    isWorldPointExplored(world.fogOfWar, 500, 500),
    false,
    'Chunk distante (0, 0) deve começar inexplorado'
  );

  // 3. Olho Divino
  assert.equal(world.divineEyeActive, false, 'Olho Divino deve iniciar desativado por padrão');
  world.divineEyeActive = true;
  assert.equal(world.divineEyeActive, true, 'Olho Divino pode ser alternado para visão total instantânea');
  world.divineEyeActive = false;

  // Revelação de névoa ao mover habitante
  const scout = world.agents[0];
  scout.x = 800;
  scout.y = 800;
  const revealed = updateFogOfWarAgents(world);
  assert.equal(revealed, true, 'Deslocar agente para nova área deve revelar novas células');
  assert.equal(
    isWorldPointExplored(world.fogOfWar, 800, 800),
    true,
    'Posição do habitante explorador agora deve estar revelada'
  );

  // 4. Migração de saves legados (map.width === 2400) com translação (+2400, +1600)
  const legacyWorld = createWorldState(42);
  legacyWorld.map.width = 2400;
  legacyWorld.map.height = 1600;
  delete (legacyWorld as any).fogOfWar;
  delete (legacyWorld as any).divineEyeActive;
  legacyWorld.villages[0].centerX = 1000;
  legacyWorld.villages[0].centerY = 855;
  legacyWorld.structures = [
    {
      id: 'str_1',
      villageId: legacyWorld.villages[0].id,
      kind: 'campfire',
      x: 1000,
      y: 855,
      complete: true,
      level: 1,
    } as any,
  ];
  legacyWorld.agents[0].x = 980;
  legacyWorld.agents[0].y = 840;
  legacyWorld.agents[0].targetPos = { x: 990, y: 850 };
  legacyWorld.animals[0].x = 700;
  legacyWorld.animals[0].y = 650;
  legacyWorld.animals[0].targetPos = { x: 750, y: 680 };
  legacyWorld.resources[0].x = 850;
  legacyWorld.resources[0].y = 750;

  const legacySave = JSON.stringify({
    saveVersion: 1,
    savedAt: new Date().toISOString(),
    camera: { x: 1000, y: 855, zoom: 2.15 },
    world: legacyWorld,
  });

  const parsed = parseWorldSaveJson(legacySave);
  assert.equal(parsed.ok, true, 'Save legado deve ser importado com sucesso');
  if (!parsed.ok) return;

  assert.equal(parsed.migrated, true, 'Deve marcar como migrado');
  const migratedWorld = parsed.envelope.world;
  assert.equal(migratedWorld.map.width, 7200, 'Largura migrada deve ser 7200');
  assert.equal(migratedWorld.map.height, 4800, 'Altura migrada deve ser 4800');
  assert.equal(migratedWorld.villages[0].centerX, 1000 + 2400, 'Centro da aldeia transladado em (+2400, +1600)');
  assert.equal(migratedWorld.villages[0].centerY, 855 + 1600, 'Centro da aldeia transladado em (+2400, +1600)');
  assert.equal(migratedWorld.structures[0].x, 1000 + 2400, 'Estrutura transladada em (+2400, +1600)');
  assert.equal(migratedWorld.structures[0].y, 855 + 1600, 'Estrutura transladada em (+2400, +1600)');
  assert.equal(migratedWorld.agents[0].x, 980 + 2400, 'Habitante transladado em (+2400, +1600)');
  assert.equal(migratedWorld.agents[0].y, 840 + 1600, 'Habitante transladado em (+2400, +1600)');
  assert.equal(migratedWorld.agents[0].targetPos?.x, 990 + 2400, 'Alvo do habitante transladado em (+2400, +1600)');
  assert.equal(migratedWorld.animals[0].x, 700 + 2400, 'Animal transladado em (+2400, +1600)');
  assert.equal(migratedWorld.animals[0].targetPos?.x, 750 + 2400, 'Alvo do animal transladado em (+2400, +1600)');
  assert.equal(migratedWorld.resources[0].x, 850 + 2400, 'Recurso transladado em (+2400, +1600)');
  assert.equal(parsed.envelope.camera?.x, 1000 + 2400, 'Câmera transladada em (+2400, +1600)');
  assert.equal(parsed.envelope.camera?.y, 855 + 1600, 'Câmera transladada em (+2400, +1600)');
  assert.ok(migratedWorld.fogOfWar, 'Save legado migrado deve ganhar Névoa de Guerra inicial na clareira');
  assert.equal(
    isWorldPointExplored(migratedWorld.fogOfWar, migratedWorld.villages[0].centerX, migratedWorld.villages[0].centerY),
    true,
    'Clareira da aldeia migrada deve estar revelada'
  );
});

test('v0.18.1: gênero em todo habitante, nomes coerentes, barba exclusiva masculina e casais/reprodução male + female', async () => {
  const { formCouple, spawnChildForCouple, adjustAffinity } = await import('./social');
  const { createRng } = await import('./mapGenerator');
  const world = createWorldState(77);
  for (const agent of world.agents) {
    assert.ok(agent.gender === 'male' || agent.gender === 'female');
    if (agent.gender === 'female' || agent.lifeStage === 'child') {
      assert.equal(agent.appearance.beardStyle, 'none');
    }
  }

  const adults = world.agents.filter((a) => a.lifeStage === 'adult');
  const male = adults.find((a) => a.gender === 'male');
  const female = adults.find((a) => a.gender === 'female');
  assert.ok(male && female);

  const sameGenderAdults = adults.filter((a) => a.gender === male!.gender);
  if (sameGenderAdults.length >= 2) {
    assert.equal(formCouple(sameGenderAdults[0], sameGenderAdults[1], world), false);
  }

  adjustAffinity(male!, female!, 80, world, 'campfire');
  const formed = formCouple(male!, female!, world);
  assert.equal(formed, true);

  const house = {
    id: 'h_test',
    villageId: world.villages[0].id,
    kind: 'house' as const,
    x: world.villages[0].centerX,
    y: world.villages[0].centerY,
    complete: true,
    level: 1,
    capacity: 4,
  } as any;
  world.structures.push(house);

  const child = spawnChildForCouple(male!, female!, world, createRng(123));
  assert.ok(child);
  assert.ok(child!.gender === 'male' || child!.gender === 'female');
  assert.deepEqual(child!.parents!.slice().sort(), [male!.id, female!.id].sort());
});

test('v0.18.8: tetos econômicos (com exceção de Outono), reposição de Mercador, hortas organizadas com custo de madeira, Curandeiro 3x e Fog defensivo', async () => {
  const {
    MAX_STALL_FOOD,
    MAX_STALL_PELTS,
    getVillageFoodCap,
    settleAgentDelivery,
  } = await import('./economy');
  const {
    FARM_PLOT_WOOD_COST,
    FARM_ISO_STEP_X,
    FARM_ISO_STEP_Y,
    ensureVillageFarmPlots,
    updateVillageProfessions,
  } = await import('./professions');
  const { findHealingPatient, scoreProductiveActivities } = await import('./utilityAI');
  const { overlapsBuiltObjects } = await import('./placement');
  const { createRng } = await import('./mapGenerator');
  const { parseWorldSaveJson } = await import('../storage/saveManager');
  const { isWorldPointExplored } = await import('./fogOfWar');

  const world = createWorldState(188018, 'winding_river');
  const village = world.villages[0];
  const alivePop = world.agents.filter((a) => a.alive).length;

  // 1. Teto de comida regular (pop*8) e reserva de Outono (pop*12) + deficit puro sem forçar +1
  assert.equal(getVillageFoodCap(alivePop, 'Primavera'), alivePop * 8);
  assert.equal(getVillageFoodCap(alivePop, 'Outono'), alivePop * 12);

  const stall = {
    id: 'stall_v188',
    villageId: village.id,
    kind: 'market_stall' as const,
    name: 'Barraquinha',
    x: village.centerX + 90,
    y: village.centerY + 40,
    buildProgress: 100,
    complete: true,
    level: 1 as const,
    targetLevel: 1 as const,
    upgrading: false,
    capacity: 0,
    roofColor: '#C45B43',
    woodTone: '#8C6239',
    variant: 0,
    stallCoins: 30,
    stallFood: MAX_STALL_FOOD - 2,
    stallPelts: MAX_STALL_PELTS - 1,
    stallGearStock: 2,
    stallSpecialItem: null,
  };
  world.structures.push(stall);

  const capSpring = getVillageFoodCap(alivePop, 'Primavera');
  village.food = capSpring; // já no teto
  const carrier = world.agents[0];
  const deliveryRng = createRng(1880);
  carrier.carryingFood = 5;
  carrier.carryingPelts = 4;
  const delivery = settleAgentDelivery(carrier, village, stall, world, deliveryRng);
  assert.equal(delivery.foodToCommunal, 0, 'com estoque no teto, deficit puro não deve forçar +1 na fogueira');
  assert.equal(delivery.surplusFoodSold, 2, 'venda à barraquinha deve respeitar MAX_STALL_FOOD = 30');
  assert.equal(stall.stallFood, MAX_STALL_FOOD);
  assert.equal(delivery.peltsSold, 1, 'compra de peles pela barraquinha deve respeitar MAX_STALL_PELTS = 20');
  assert.equal(stall.stallPelts, MAX_STALL_PELTS);

  // Pausa natural na Utility AI quando comida/madeira atingem o teto (sem obras pendentes)
  village.wood = 70;
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.discoveries.agriculture = true;
  world.structures.push(
    {
      id: 'house_cap_v188_a',
      villageId: village.id,
      kind: 'house',
      name: 'Casa Grande 1',
      x: village.centerX - 110,
      y: village.centerY,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: 12,
      roofColor: '#C69750',
      woodTone: '#B28256',
      variant: 0,
    },
    {
      id: 'house_cap_v188_b',
      villageId: village.id,
      kind: 'house',
      name: 'Casa Grande 2',
      x: village.centerX - 190,
      y: village.centerY + 40,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: 12,
      roofColor: '#C69750',
      woodTone: '#B28256',
      variant: 1,
    },
    {
      id: 'well_cap_v188',
      villageId: village.id,
      kind: 'water_well',
      name: 'Poço da Praça',
      x: village.centerX + 40,
      y: village.centerY - 70,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 0,
      roofColor: '#7B6855',
      woodTone: '#8C6239',
      variant: 0,
    }
  );
  carrier.needs.hunger = 10;
  const idleScores = scoreProductiveActivities(carrier, world);
  assert.ok(idleScores.foraging <= 6, `Utility AI deve pausar coleta no teto alimentar (obteve ${idleScores.foraging})`);
  assert.ok(idleScores.chopping <= 10, `Utility AI deve pausar corte quando wood >= 55 sem obra (obteve ${idleScores.chopping})`);

  // 2. Reposição automática de Mercador após morte e proteção da vaga
  updateVillageProfessions(world);
  const merchant = world.agents.find((a) => a.alive && a.profession === 'Mercador');
  assert.ok(merchant, 'vila com Barraquinha completa deve eleger um Mercador');
  merchant!.alive = false;
  merchant!.profession = 'Sobrevivente';
  updateVillageProfessions(world);
  const replacement = world.agents.find((a) => a.alive && a.profession === 'Mercador');
  assert.ok(replacement && replacement.id !== merchant!.id, 'morte do Mercador deve preencher a vaga com outro adulto');

  // 3. Hortas em grade isométrica losangular (±64, ±34) + 1º canteiro inaugural gratuito + 6 madeira por expansão
  world.farmPlots = [];
  world.resources = world.resources.filter(
    (r) => Math.hypot(r.x - village.centerX, r.y - village.centerY) > 420
  );
  village.wood = 4; // insuficiente para expansão, mas permite 1º canteiro inaugural
  const rng = createRng(188);
  const createdInitial = ensureVillageFarmPlots(world, rng);
  assert.equal(createdInitial, 1, 'com madeira < 6 deve criar apenas o 1º canteiro inaugural gratuito');
  assert.equal(village.wood, 4, '1º canteiro inaugural não deve drenar a madeira inicial');

  village.wood = 14;
  const createdExtra = ensureVillageFarmPlots(world, rng);
  assert.equal(createdExtra, 2, 'com madeira = 14 deve expandir para 3 canteiros (2 extras × 6 madeira)');
  assert.equal(village.wood, 14 - 2 * FARM_PLOT_WOOD_COST);
  assert.equal(world.farmPlots.length, 3);
  const dx01 = Math.abs(world.farmPlots[0].x - world.farmPlots[1].x);
  const dy01 = Math.abs(world.farmPlots[0].y - world.farmPlots[1].y);
  assert.ok(
    Math.abs(dx01 - FARM_ISO_STEP_X) < 2 && Math.abs(dy01 - FARM_ISO_STEP_Y) < 2,
    `canteiros devem encaixar na diagonal isométrica (±${FARM_ISO_STEP_X}, ±${FARM_ISO_STEP_Y}), obteve (${dx01.toFixed(1)}, ${dy01.toFixed(1)})`
  );
  // Checagem losangular (Manhattan): bloqueia sobreposição real e libera o 4º vértice do bloco 2×2
  const p0 = world.farmPlots[0];
  assert.equal(
    overlapsBuiltObjects(p0.x + 48, p0.y + 22, 'farm_plot', [], [p0]),
    true,
    'colisão losangular deve barrar dois canteiros sobrepostos na diagonal'
  );
  assert.equal(
    overlapsBuiltObjects(p0.x + FARM_ISO_STEP_X, p0.y + FARM_ISO_STEP_Y, 'farm_plot', [], [p0]),
    false,
    'colisão losangular deve permitir encaixe diagonal aresta com aresta'
  );

  // 4. Curandeiro prioriza ferido (3x), respeita healCooldown e não persegue caçador distante
  const healer = world.agents.find((a) => a.alive && a.lifeStage === 'adult')!;
  const others = world.agents.filter((a) => a.alive && a.id !== healer.id);
  for (const ag of others) {
    ag.needs.health = 100;
    ag.needs.energy = 100;
    ag.healCooldown = 0;
    ag.action = 'wandering';
  }
  const tiredAgent = others[0];
  const injuredAgent = others[1];
  const farHunter = others[2];
  tiredAgent.x = healer.x + 20;
  tiredAgent.y = healer.y;
  tiredAgent.needs.health = 95;
  tiredAgent.needs.energy = 25;

  injuredAgent.x = healer.x + 40;
  injuredAgent.y = healer.y;
  injuredAgent.needs.health = 55;
  injuredAgent.needs.energy = 85;

  farHunter.x = healer.x + 360;
  farHunter.y = healer.y;
  farHunter.action = 'hunting';
  farHunter.needs.health = 35;

  const picked1 = findHealingPatient(healer, world);
  assert.equal(picked1?.id, injuredAgent.id, 'Curandeiro deve priorizar ferido sobre cansado e ignorar caçador distante');

  injuredAgent.healCooldown = 12;
  const picked2 = findHealingPatient(healer, world);
  assert.equal(picked2?.id, tiredAgent.id, 'Curandeiro deve respeitar healCooldown do paciente recém-curado');

  // 5. Recuperação defensiva de Fog of War corrompido no saveManager
  const corruptSnapshot = JSON.parse(JSON.stringify(world));
  corruptSnapshot.fogOfWar = { cols: 60, rows: 40, cellSize: 120, exploredData: '!!!BASE64_INVALIDO!!!' };
  const parsedCorrupt = parseWorldSaveJson(
    JSON.stringify({ saveVersion: 1, savedAt: new Date().toISOString(), camera: null, world: corruptSnapshot })
  );
  assert.equal(parsedCorrupt.ok, true, 'save com fogOfWar corrompido deve recuperar sem travar');
  if (parsedCorrupt.ok && parsedCorrupt.envelope.world.fogOfWar) {
    assert.equal(
      isWorldPointExplored(
        parsedCorrupt.envelope.world.fogOfWar,
        village.centerX,
        village.centerY
      ),
      true,
      'fallback de fogOfWar deve revelar a clareira central da aldeia'
    );
  }
});

test('v0.19.0: biomas periféricos (tree_swamp), Dungeons em terra seca na Ilha Verde e migração repovoando saves antigos 1x1 sem tocar Chunk (1,1)', async () => {
  const { isPointInCentralChunk } = await import('./mapGenerator');
  const { parseWorldSaveJson } = await import('../storage/saveManager');

  // 1. Todos os arquétipos (incluindo Ilha Verde) geram Dungeons & Monstros fora do Chunk Central (1,1) e em terra seca
  const archetypes: MapArchetype[] = ['winding_river', 'lake_basin', 'green_island'];
  for (const arch of archetypes) {
    const world = createWorldState(19001, arch);
    assert.ok(
      (world.dungeons?.length ?? 0) >= 5,
      `${arch}: esperava >= 5 dungeons periféricas, obteve ${world.dungeons?.length ?? 0}`
    );
    assert.ok(
      (world.monsters?.length ?? 0) >= 8,
      `${arch}: esperava >= 8 monstros periféricos, obteve ${world.monsters?.length ?? 0}`
    );

    for (const d of world.dungeons ?? []) {
      assert.equal(
        isPointInCentralChunk(d.x, d.y, 0),
        false,
        `${arch}: dungeon ${d.name} não pode nascer no Chunk Central (1,1)`
      );
      assert.equal(
        isPointInWater(d.x, d.y, world.map, 10),
        false,
        `${arch}: dungeon ${d.name} deve ficar em terra firme`
      );
      assert.equal(
        isPointInWater(d.chest.x, d.chest.y, world.map, 4),
        false,
        `${arch}: baú de ${d.name} deve ficar em terra firme`
      );
    }

    for (const m of world.monsters ?? []) {
      assert.equal(
        isPointInCentralChunk(m.x, m.y, 0),
        false,
        `${arch}: monstro ${m.name} não pode nascer no Chunk Central (1,1)`
      );
    }
  }

  // 2. Pântano (localizado dinamicamente na roleta de biomas) possui árvores `swamp` no arquétipo winding_river
  const riverWorld = createWorldState(19002, 'winding_river');
  const swampChunk = riverWorld.map.chunks?.find((c) => c.theme === 'sunken_marshes');
  assert.ok(swampChunk, 'winding_river deve conter o chunk de bioma sunken_marshes');
  const swMinX = swampChunk.col * 2400;
  const swMaxX = (swampChunk.col + 1) * 2400;
  const swMinY = swampChunk.row * 1600;
  const swMaxY = (swampChunk.row + 1) * 1600;
  const swampTrees = riverWorld.resources.filter(
    (r) =>
      r.kind === 'tree' &&
      r.variant === 'swamp' &&
      r.x >= swMinX &&
      r.x < swMaxX &&
      r.y >= swMinY &&
      r.y < swMaxY
  );
  assert.ok(
    swampTrees.length >= 4,
    `Pântano (${swampChunk.col},${swampChunk.row}) deve conter árvores 'swamp', encontrou ${swampTrees.length}`
  );

  // 3. Migração de save legado 1x1 (2400x1600) sem monstros/dungeons repovoa os 8 chunks periféricos preservando Chunk (1,1)
  const legacyWorld = JSON.parse(JSON.stringify(riverWorld));
  legacyWorld.map.width = 2400;
  legacyWorld.map.height = 1600;
  delete legacyWorld.monsters;
  delete legacyWorld.dungeons;
  delete legacyWorld.fogOfWar;
  // Mantém apenas entidades no interior de 2400x1600 como num save pré-v0.18
  legacyWorld.villages[0].centerX = 1180;
  legacyWorld.villages[0].centerY = 820;
  legacyWorld.agents = legacyWorld.agents.map((a: { x: number; y: number }) => ({
    ...a,
    x: 1180,
    y: 820,
    targetPos: null,
  }));
  legacyWorld.resources = legacyWorld.resources
    .filter((r: { x: number; y: number }) => r.x >= 2400 && r.x < 4800 && r.y >= 1600 && r.y < 3200)
    .map((r: { x: number; y: number }) => ({ ...r, x: r.x - 2400, y: r.y - 1600 }));
  const centralResourceCountBefore = legacyWorld.resources.length;

  const parsed = parseWorldSaveJson(
    JSON.stringify({ saveVersion: 1, savedAt: new Date().toISOString(), world: legacyWorld })
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.migrated, true);
  if (parsed.ok) {
    const migrated = parsed.envelope.world;
    const centralAfter = migrated.resources.filter((r) => isPointInCentralChunk(r.x, r.y, 0)).length;
    assert.equal(
      centralAfter,
      centralResourceCountBefore,
      'migração periférica não deve alterar recursos do Chunk Central (1,1)'
    );
    const peripheralAfter = migrated.resources.filter((r) => !isPointInCentralChunk(r.x, r.y, 0)).length;
    assert.ok(peripheralAfter >= 40, 'migração de save legado 1x1 deve repovoar recursos nos 8 chunks periféricos');
    assert.ok((migrated.dungeons?.length ?? 0) >= 5, 'migração deve gerar Dungeons periféricas');
    assert.ok((migrated.monsters?.length ?? 0) >= 8, 'migração deve gerar Monstros periféricos');
  }
});

test('v0.19.0: Bestiário D&D (Troll regen+fogo, Esqueleto+maça, Golem -2, coleira, recuo de Chefe, baú, respawn migratório e boar_hit)', async () => {
  const { createRng, isPointInCentralChunk } = await import('./mapGenerator');
  const {
    createMonsterEntity,
    MONSTER_CATALOG,
    recordMonsterSightingRetreat,
    resolveAgentAttackMonster,
    shouldAgentFleeMonster,
    stepMonsters,
    tryLootDungeonChest,
    updateDungeonsDaily,
  } = await import('./monsters');
  const { resolveAgentWeaponAttack } = await import('./combat');

  const world = createWorldState(19010, 'winding_river');
  const hero = world.agents.find((a) => a.lifeStage === 'adult')!;
  hero.stats = { vig: 6, agi: 6, ast: 5, cor: 6 };
  hero.level = 1;
  hero.needs.health = 100;
  hero.hp = hero.maxHp;
  hero.equipment = {
    weaponKind: 'mace',
    weaponTier: 'stone',
    armorTier: 'wood',
    hasShield: true,
    specialItem: null,
  };

  // 1. Esqueleto recebe +2 de vulnerabilidade contra Maça vs Espada com mesma rolagem
  const skelA = createMonsterEntity('mon_skel_a', 'skeleton', 800, 800, null, () => 0.5);
  const skelB = createMonsterEntity('mon_skel_b', 'skeleton', 800, 800, null, () => 0.5);
  const fixedHitRng = () => 0.85; // garante acerto d20=18 e dano consistente
  const resMace = resolveAgentAttackMonster(hero, skelA, 'mace', world, fixedHitRng);
  const resSword = resolveAgentAttackMonster(hero, skelB, 'sword', world, fixedHitRng);
  assert.equal(
    resMace.damage,
    resSword.damage + 2,
    'Esqueleto deve sofrer +2 de dano com Maça em relação à Espada'
  );

  // 2. Golem reduz dano físico comum em -2 (mínimo 1)
  const golem = createMonsterEntity('mon_golem_t', 'golem', 800, 800, null, () => 0.5);
  const golemRes = resolveAgentAttackMonster(hero, golem, 'sword', world, () => 0.99);
  assert.ok(golemRes.damage >= 1 && golem.hp < golem.maxHp, 'Golem deve mitigar dano físico mantendo mínimo 1');
  assert.ok(golem.hitAnimTimer > 0, 'monstro atingido deve acionar hitAnimTimer para frame _hit');

  // 3. Troll regenera +3 HP a cada 4s, bloqueado por 8s quando atingido por fire_damage
  const troll = createMonsterEntity('mon_troll_t', 'troll', 800, 800, null, () => 0.5);
  troll.hp = 50;
  world.monsters = [troll];
  stepMonsters(world, 4.1, createRng(19), () => {});
  assert.equal(troll.hp, 53, 'Troll sem fogo deve regenerar +3 HP após 4s');

  hero.equipment.specialItem = { id: 'sp_fire', name: 'Brasa Viva', effect: 'fire_damage' };
  resolveAgentAttackMonster(hero, troll, 'sword', world, () => 0.85);
  assert.ok(troll.fireSuppressedTimer >= 7.5, 'fire_damage deve bloquear regeneração do Troll por 8s');
  const hpAfterFire = troll.hp;
  stepMonsters(world, 4.1, createRng(20), () => {});
  assert.equal(troll.hp, hpAfterFire, 'Troll cauterizado por fogo não deve regenerar durante bloqueio');

  // 4. Coleira territorial impede monstro de invadir o Chunk Central (1,1)
  const borderWolf = createMonsterEntity('mon_wolf_leash', 'wolf', 2360, 2200, null, () => 0.5);
  borderWolf.aggroTargetId = hero.id;
  borderWolf.state = 'chasing';
  hero.x = 2520; // dentro do Chunk Central (1,1)
  hero.y = 2200;
  world.monsters = [borderWolf];
  for (let i = 0; i < 20; i++) {
    stepMonsters(world, 0.2, createRng(21 + i), () => {});
  }
  assert.equal(
    isPointInCentralChunk(borderWolf.x, borderWolf.y, 0),
    false,
    'coleira territorial deve impedir que monstros entrem no Chunk Central (1,1)'
  );

  // 5. Avaliação de risco + recuo com registro no Diário e Crônica ao avistar Chefe
  const dragon = createMonsterEntity('mon_dragon_t', 'dragon', 6400, 700, null, () => 0.5);
  hero.level = 1;
  hero.equipment.specialItem = null;
  hero.equipment.weaponTier = 'wood';
  assert.equal(
    shouldAgentFleeMonster(hero, dragon, 0),
    true,
    'habitante Tier 1 deve recuar ao avistar Dragão Tier 4'
  );
  const eventsBefore = world.events.length;
  const diaryBefore = hero.diary.length;
  const recorded = recordMonsterSightingRetreat(hero, dragon, world, (type, msg, target) =>
    pushWorldEvent(world, type, msg, target)
  );
  assert.equal(recorded, true);
  assert.equal(hero.diary.length, diaryBefore + 1);
  assert.equal(world.events.length, eventsBefore + 1);
  assert.equal(world.events[0].type, 'monster');

  // 6. Baú de Dungeon bloqueado enquanto há guardião vivo e saqueável após limpeza
  const dungeon = world.dungeons![0];
  const guard = createMonsterEntity('mon_guard_t', dungeon.guardianSpecies, dungeon.chest.x + 20, dungeon.chest.y, dungeon.id, () => 0.5);
  world.monsters = [guard];
  assert.equal(
    tryLootDungeonChest(hero, dungeon, world),
    false,
    'baú não pode ser saqueado enquanto houver guardião vivo'
  );
  guard.hp = 0;
  guard.state = 'dead';
  const coinsBefore = hero.coins;
  assert.equal(
    tryLootDungeonChest(hero, dungeon, world, (type, msg, target) =>
      pushWorldEvent(world, type, msg, target)
    ),
    true,
    'baú deve ser saqueável após derrota dos guardiões'
  );
  assert.equal(dungeon.chest.opened, true);
  assert.ok(hero.coins > coinsBefore);

  // 7. Ciclo de respawn em covil raso T1 (10–14d) + 4 Portais de Dungeons Infinitas (v0.27.0a)
  const commonDungeon = world.dungeons!.find((d) => !d.isBossLair && !d.isInfinitePortal)!;
  const infinitePortals = world.dungeons!.filter((d) => d.isInfinitePortal);
  assert.ok(commonDungeon, 'deve existir ao menos 1 covil raso T1 na superfície');
  assert.equal(infinitePortals.length, 4, 'devem existir exatamente 4 portais temáticos de Dungeons Infinitas');
  assert.ok(commonDungeon.respawnAfterDays >= 10 && commonDungeon.respawnAfterDays <= 14);

  commonDungeon.state = 'cleared';
  commonDungeon.clearedDay = 10;

  // Afasta habitantes dos covis para permitir respawn limpo
  for (const a of world.agents) {
    a.x = 3600;
    a.y = 2400;
  }
  world.time.totalDays = 25; // +15 dias -> covil raso T1 repovoa, portais infinitos seguem ativos sem guardiões de superfície
  updateDungeonsDaily(world, createRng(190), (type, msg, target) =>
    pushWorldEvent(world, type, msg, target)
  );
  assert.equal(commonDungeon.state, 'active', 'covil raso T1 deve repovoar após 10–14 dias');
  for (const portal of infinitePortals) {
    assert.equal(portal.state, 'active', `portal infinito ${portal.name} deve permanecer ativo`);
    const worldMonsters = (world.monsters ?? []) as Array<{
      dungeonId?: string | null;
      state: string;
      leashRadius?: number;
    }>;
    const guards = worldMonsters.filter((m) => m.dungeonId === portal.id && m.state !== 'dead');
    assert.ok(
      guards.length >= 1 && guards.length <= 2,
      `portal infinito ${portal.name} deve manter 1–2 guardas T1/T2 na entrada (obteve ${guards.length})`
    );
    for (const g of guards) {
      assert.ok((g.leashRadius ?? 0) <= 175, `guarda de entrada deve ter leash curto (obteve ${g.leashRadius})`);
    }
  }

  // 8. Javali aciona hitAnimTimer (`boar_hit.webp`) quando sofre dano
  const boar = world.animals.find((a) => a.species === 'boar' && a.state !== 'dead')!;
  boar.hitAnimTimer = 0;
  const boarAtk = resolveAgentWeaponAttack(hero, boar, 'spear', world, () => 0.9);
  assert.ok(boarAtk.damage > 0 && (boar.hitAnimTimer ?? 0) > 0, 'javali atingido deve ativar hitAnimTimer para boar_hit');
  assert.equal(MONSTER_CATALOG.dragon.targetHeight, 112);
});

test('v0.19.1: Bolsa Individual (VIG, 4/slot, reserva permanente da barraca), suprimentos na Barraquinha e liquidação de despojos', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const {
    ensureAgentBag,
    getAgentBagCapacity,
    getAgentBagDisplayItems,
    getAgentUsedBagSlots,
    isAgentBagFull,
    packAgentCampTent,
  } = await import('./inventory');
  const {
    CAMP_TENT_PRICE,
    DUNGEON_LOOT_SELL_PRICE,
    MAX_STALL_TENTS,
    SPARE_RELIC_SELL_PRICE,
    TRAVEL_RATION_PACK_PRICE,
    restockMarketStallDaily,
    settleAgentDelivery,
    tryBuyCampTent,
    tryBuyTravelRationPack,
  } = await import('./economy');
  const { scoreProductiveActivities } = await import('./utilityAI');
  const { createNewbornAgent } = await import('./villages');

  // 1. Asset camp_tent.webp otimizado e sincronizado no manifest.json
  const manifestRaw = await fs.readFile(
    path.resolve(process.cwd(), 'public/sprites/manifest.json'),
    'utf8'
  );
  const manifest = JSON.parse(manifestRaw) as { sprites: Record<string, string> };
  assert.equal(manifest.sprites.camp_tent, '/sprites/camp_tent.webp');
  assert.ok(Object.keys(manifest.sprites).length >= 96);
  const tentStat = await fs.stat(path.resolve(process.cwd(), 'public/sprites/camp_tent.webp'));
  assert.ok(tentStat.size > 10000 && tentStat.size < 90000);

  // 2. Capacidade da Bolsa por VIG e empilhamento exato
  const world = createWorldState(19101);
  const village = world.villages[0];
  const hero = world.agents.find((a) => a.lifeStage === 'adult')!;
  const bag = ensureAgentBag(hero);

  hero.stats.vig = 4;
  assert.equal(getAgentBagCapacity(hero), 6);
  hero.stats.vig = 7;
  assert.equal(getAgentBagCapacity(hero), 7);
  hero.stats.vig = 9;
  assert.equal(getAgentBagCapacity(hero), 8);

  hero.carryingFood = 4;
  hero.carryingWood = 0;
  hero.carryingPelts = 0;
  assert.equal(getAgentUsedBagSlots(hero), 1, '4 unidades de recurso ocupam 1 espaço');
  hero.carryingFood = 5;
  assert.equal(getAgentUsedBagSlots(hero), 2, '5 unidades de recurso ocupam 2 espaços');

  bag.hasCampTent = true;
  bag.travelRations = 4;
  bag.dungeonLoot = 2;
  bag.spareRelic = {
    id: 'relic_test_spare',
    name: 'Lâmina Solar',
    effect: 'fire_damage',
    weaponKind: 'sword',
  };
  // 2 (food) + 1 (tent) + 1 (4 rations) + 1 (2 dungeonLoot) + 1 (spareRelic) = 6 slots
  assert.equal(getAgentUsedBagSlots(hero), 6);

  // Barraca armada no chão continua reservando seu 1 espaço na bolsa
  hero.activeCamp = { x: 1400, y: 1200, pitchedDay: 2, cookedMeal: false };
  assert.equal(
    getAgentUsedBagSlots(hero),
    6,
    'barraca armada no chão deve continuar reservando 1 espaço permanente na bolsa'
  );
  const labels = getAgentBagDisplayItems(hero).map((i) => i.label);
  assert.ok(labels.some((l) => l.includes('Barraca (armada)')));
  packAgentCampTent(hero);
  assert.equal(hero.activeCamp, null);
  assert.equal(bag.hasCampTent, true);

  // 3. Compra de Rações (6 moedas) e Barraca (16 moedas, exige arma de Pedra+) na Barraquinha
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  const stall: Structure = {
    id: 'str_stall_191',
    kind: 'market_stall',
    name: 'Barraquinha do Mercador',
    villageId: village.id,
    x: village.centerX + 80,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#9C5C34',
    woodTone: '#8C623D',
    variant: 0,
    stallCoins: 80,
    stallFood: 14,
    stallPelts: 4,
    stallGearStock: 4,
    stallTents: 0,
    stallSpecialItem: null,
  };
  world.structures.push(stall);

  restockMarketStallDaily(stall, village, world, () => 0.4);
  assert.equal(stall.stallTents, 1, 'reposição diária deve reabastecer barracas até o teto');
  restockMarketStallDaily(stall, village, world, () => 0.4);
  restockMarketStallDaily(stall, village, world, () => 0.4);
  assert.equal(stall.stallTents, MAX_STALL_TENTS, 'estoque de barracas deve respeitar MAX_STALL_TENTS = 2');

  const buyer = world.agents.find((a) => a.lifeStage === 'adult' && a.id !== hero.id)!;
  const buyerBag = ensureAgentBag(buyer);
  buyer.coins = 40;
  buyerBag.hasCampTent = false;
  buyerBag.travelRations = 0;
  buyer.equipment!.weaponTier = 'wood';

  assert.equal(
    tryBuyCampTent(buyer, stall, world),
    false,
    'não deve comprar barraca antes de evoluir arma para Pedra'
  );
  buyer.equipment!.weaponTier = 'stone';
  const coinsBeforeTent = buyer.coins;
  assert.equal(tryBuyCampTent(buyer, stall, world), true, 'deve comprar barraca após arma de Pedra');
  assert.equal(buyer.coins, coinsBeforeTent - CAMP_TENT_PRICE);
  assert.equal(buyerBag.hasCampTent, true);
  assert.equal(stall.stallTents, MAX_STALL_TENTS - 1);

  const stallFoodBefore = stall.stallFood ?? 0;
  const coinsBeforeRation = buyer.coins;
  assert.equal(tryBuyTravelRationPack(buyer, stall), true, 'deve comprar pacote de 4 rações por 6 moedas');
  assert.equal(buyer.coins, coinsBeforeRation - TRAVEL_RATION_PACK_PRICE);
  assert.equal(buyerBag.travelRations, 4);
  assert.equal(stall.stallFood, stallFoodBefore - 2);
  // 2º pacote leva até o teto de 8 cargas; 3º bloqueia
  assert.equal(tryBuyTravelRationPack(buyer, stall), true);
  assert.equal(buyerBag.travelRations, 8);
  assert.equal(tryBuyTravelRationPack(buyer, stall), false, 'teto máximo de 8 cargas de ração');

  // 4. Liquidação de dungeonLoot e spareRelic na entrega
  hero.carryingFood = 0;
  hero.carryingWood = 0;
  hero.carryingPelts = 0;
  hero.coins = 10;
  stall.stallCoins = 90;
  stall.stallSpecialItem = null;
  const settlement = settleAgentDelivery(hero, village, stall, world, () => 0.4);
  assert.equal(settlement.lootSold, 2);
  assert.equal(settlement.relicSold, true);
  assert.equal(
    settlement.coinsEarned,
    2 * DUNGEON_LOOT_SELL_PRICE + SPARE_RELIC_SELL_PRICE
  );
  assert.equal(hero.bag!.dungeonLoot, 0);
  assert.equal(hero.bag!.spareRelic, null);
  assert.equal(
    (stall.stallSpecialItem as { name?: string } | null)?.name,
    'Lâmina Solar',
    'relíquia reserva vendida deve ir para a vitrine da barraquinha quando vazia'
  );

  // 5. Bolsa cheia desativa exploração na Utility AI para forçar retorno à aldeia
  const existingNames = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive).length < 8) {
    const extra = createNewbornAgent(
      `agt_pop_${world.nextId++}`,
      village.id,
      null,
      village.centerX,
      village.centerY,
      existingNames,
      () => 0.5
    );
    extra.lifeStage = 'adult';
    existingNames.add(extra.name);
    world.agents.push(extra);
  }
  hero.stats.vig = 4; // capacidade 6
  hero.needs.health = 95;
  hero.needs.energy = 90;
  hero.needs.hunger = 15;
  hero.equipment!.weaponTier = 'stone';
  hero.bag!.hasCampTent = true; // 1
  hero.bag!.travelRations = 4; // 1
  hero.bag!.dungeonLoot = 4; // 2
  hero.carryingPelts = 8; // 2 -> total 6/6 cheia!
  assert.equal(isAgentBagFull(hero), true);
  const fullScores = scoreProductiveActivities(hero, world);
  assert.equal(fullScores.exploring, 0, 'bolsa cheia deve bloquear nova pontuação de exploração');
});

test('v0.19.1: Barraca portátil (Descanso Longo + carne assada + imunidade ao frio), porta suave, Emboscada Noturna e migração de save', async () => {
  const { ensureAgentBag, packAgentCampTent } = await import('./inventory');
  const { MONSTER_CATALOG, getAmbushSpeciesForBiome, tryTriggerNightAmbush } = await import('./monsters');
  const { scoreProductiveActivities } = await import('./utilityAI');
  const { createNewbornAgent } = await import('./villages');
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');

  const world = createWorldState(19102);
  const village = world.villages[0];
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.discoveries.agriculture = true;
  village.food = 50;

  // Casas para atender a moradia sem déficit
  world.structures.push(
    {
      id: 'str_h1_191b',
      kind: 'house',
      name: 'Casa 1',
      villageId: village.id,
      x: village.centerX - 110,
      y: village.centerY,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: HOUSE_CAPACITY,
      roofColor: '#B68845',
      woodTone: '#A5754B',
      variant: 0,
    },
    {
      id: 'str_h2_191b',
      kind: 'house',
      name: 'Casa 2',
      villageId: village.id,
      x: village.centerX - 200,
      y: village.centerY + 40,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: HOUSE_CAPACITY,
      roofColor: '#B68845',
      woodTone: '#A5754B',
      variant: 1,
    }
  );

  const explorer = world.agents.find((a) => a.species === 'human' && a.lifeStage === 'adult')!;
  explorer.personality = 'Corajoso';
  explorer.needs.health = 95;
  explorer.needs.energy = 90;
  explorer.needs.hunger = 15;
  explorer.equipment!.weaponTier = 'stone';
  ensureAgentBag(explorer).travelRations = 0;

  // 1. Porta suave de partida: sem barraquinha / <= 6 vivos bloqueia exploração sem ração
  assert.equal(
    scoreProductiveActivities(explorer, world).exploring,
    0,
    'com <= 6 vivos e sem barraquinha, não deve explorar sem ração'
  );

  // Eleva população humana para 8 e adiciona barraquinha concluída -> corajoso pode sair sem ração
  const names = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 8) {
    const extra = createNewbornAgent(
      `agt_exp_${world.nextId++}`,
      village.id,
      'str_h2_191b',
      village.centerX,
      village.centerY,
      names,
      () => 0.4
    );
    extra.lifeStage = 'adult';
    names.add(extra.name);
    world.agents.push(extra);
  }
  world.structures.push({
    id: 'str_stall_191b',
    kind: 'market_stall',
    name: 'Barraquinha do Mercador',
    villageId: village.id,
    x: village.centerX + 86,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#9C5C34',
    woodTone: '#8C623D',
    variant: 0,
    stallCoins: 60,
    stallFood: 16,
    stallPelts: 4,
    stallGearStock: 4,
    stallTents: 2,
    stallSpecialItem: null,
  });
  assert.ok(
    scoreProductiveActivities(explorer, world).exploring > 0,
    'com > 6 vivos e barraquinha pronta, explorador corajoso pode partir mesmo sem ração'
  );

  // 2. Fome em campo consome ração de viagem sem obrigar retorno à aldeia
  explorer.x = 1200; // Chunk periférico (0,0)
  explorer.y = 800;
  explorer.bag!.travelRations = 3;
  explorer.needs.hunger = 80;
  explorer.action = 'wandering';
  explorer.actionTimer = 0;
  world.time.dayProgress = 0.42; // dia
  for (let i = 0; i < 55; i++) {
    stepWorld(world, 0.05);
  }
  assert.equal(explorer.bag!.travelRations, 2, 'deve consumir 1 carga de ração de viagem em campo');
  assert.ok(explorer.needs.hunger < 45, 'ração de viagem deve aliviar a fome em campo');

  // 3. Armar barraca à noite em chunk periférico (fora de world.structures), assar carne no Descanso Longo, imunidade ao frio e desmontar ao amanhecer
  const structuresCountBefore = world.structures.length;
  explorer.x = 1600;
  explorer.y = 1200;
  explorer.bag!.hasCampTent = true;
  explorer.carryingFood = 4;
  explorer.carryingMeat = true;
  explorer.needs.hunger = 45;
  explorer.needs.energy = 35;
  explorer.needs.health = 70;
  explorer.hp = Math.round((70 / 100) * explorer.maxHp);
  explorer.action = 'wandering';
  explorer.actionTimer = 0;
  world.time.dayProgress = 0.85; // noite

  for (let i = 0; i < 6; i++) {
    stepWorld(world, 0.05);
  }
  assert.ok(explorer.activeCamp, 'explorador com barraca à noite em campo deve armar activeCamp');
  assert.equal(
    world.structures.length,
    structuresCountBefore,
    'barraca armada NÃO pode poluir world.structures'
  );
  assert.equal(explorer.activeCamp!.cookedMeal, true, 'Descanso Longo deve preparar refeição quente');
  assert.equal(explorer.carryingFood, 3, 'carne crua carregada deve consumir 1 unidade ao assar na fogueira da barraca');
  assert.ok(explorer.needs.hunger < 25, 'refeição assada na barraca deve restaurar saciedade');

  // Compara dreno de fome no Inverno: dentro da barraca (1.0x) vs ao ar livre (1.15x)
  const outdoorVillager = world.agents.find((a) => a.lifeStage === 'adult' && a.id !== explorer.id)!;
  outdoorVillager.x = 1500;
  outdoorVillager.y = 900;
  outdoorVillager.isInsideHouse = false;
  outdoorVillager.activeCamp = null;
  outdoorVillager.action = 'resting';
  outdoorVillager.actionTimer = 10;
  outdoorVillager.needs.hunger = 20;
  explorer.needs.hunger = 20;
  explorer.needs.energy = 50;
  world.time.season = 'Inverno';
  world.time.dayProgress = 0.88;
  stepWorld(world, 1.0);
  assert.ok(
    explorer.needs.hunger < outdoorVillager.needs.hunger,
    'barraca armada deve conceder imunidade ao dreno extra de +15% de fome no Inverno'
  );

  // Ao amanhecer com energia cheia, desmonta a barraca automaticamente
  world.time.dayProgress = 0.3;
  explorer.needs.energy = 96;
  explorer.needs.health = 100;
  stepWorld(world, 0.25);
  assert.equal(explorer.activeCamp, null, 'barraca deve ser recolhida automaticamente ao acordar');
  assert.equal(explorer.bag!.hasCampTent, true, 'barraca recolhida volta intacta para a bolsa');

  // 4. Emboscada Noturna: bloqueada em barraca e com <= 6 vivos; ativa ao relento em chunk periférico (Tier 1–2 apenas, 1x por noite)
  const camper = world.agents.find((a) => a.lifeStage === 'adult' && a.id !== explorer.id)!;
  camper.x = 1200; // Chunk (0,0)
  camper.y = 850;
  camper.isInsideHouse = false;
  camper.activeCamp = { x: 1200, y: 850, pitchedDay: world.time.totalDays, cookedMeal: true };
  assert.equal(
    tryTriggerNightAmbush(camper, world, () => 0.05),
    null,
    'habitante dentro da barraca deve ser imune a emboscadas noturnas'
  );

  // Ao relento no Pântano (0,2) com > 6 vivos -> emboscada Tier 1–2 coerente com bioma
  packAgentCampTent(camper);
  let dryX = 1200;
  let dryY = 3800;
  for (let gx = 400; gx <= 2000; gx += 120) {
    let foundDry = false;
    for (let gy = 3500; gy <= 4400; gy += 120) {
      if (!isPointInWater(gx, gy, world.map, 90)) {
        dryX = gx;
        dryY = gy;
        foundDry = true;
        break;
      }
    }
    if (foundDry) break;
  }
  camper.x = dryX;
  camper.y = dryY;
  camper.action = 'resting';
  camper.lastAmbushDay = 0;
  world.time.dayProgress = 0.88;
  const diaryBefore = camper.diary.length;
  const eventsBefore = world.events.length;
  const ambusher = tryTriggerNightAmbush(camper, world, () => 0.05, (type, msg, target) =>
    pushWorldEvent(world, type, msg, target)
  );
  assert.ok(ambusher, 'dormir ao relento na periferia com > 6 vivos deve poder sofrer emboscada');
  assert.ok(
    MONSTER_CATALOG[ambusher!.species].dangerTier <= 2 && !ambusher!.isBoss,
    'emboscada noturna só pode invocar criaturas Tier 1–2 (nunca Troll ou Chefe)'
  );
  assert.equal(camper.lastAmbushDay, world.time.totalDays);
  assert.equal(camper.diary.length, diaryBefore + 1);
  assert.equal(world.events.length, eventsBefore + 1);
  assert.equal(
    tryTriggerNightAmbush(camper, world, () => 0.01),
    null,
    'deve respeitar no máximo 1 rolagem de emboscada por noite (lastAmbushDay)'
  );

  // Verifica que getAmbushSpeciesForBiome nunca retorna Troll nem Chefes
  const biomes = [
    'sunken_marshes',
    'whispering_woods',
    'northern_mountains',
    'beast_plains',
    'south_coast',
    'ancient_wilds',
  ] as const;
  for (const biome of biomes) {
    const sp = getAmbushSpeciesForBiome(biome, () => 0.5);
    assert.ok(
      sp === 'slime' || sp === 'wolf' || sp === 'spider' || sp === 'skeleton',
      `espécie de emboscada inválida (${sp}) para bioma ${biome}`
    );
  }

  // 5. Migração de save (campos bag, activeCamp, lastAmbushDay, stallTents, stallGearInventory + clamp seguro de XP)
  explorer.activeCamp = { x: 1180, y: 840, pitchedDay: 4, cookedMeal: false };
  const doomed = world.agents[world.agents.length - 1];
  doomed.alive = false;
  doomed.activeCamp = { x: 1300, y: 900, pitchedDay: 4, cookedMeal: false };
  const saved = serializeWorldSave(world, { x: 3600, y: 2400, zoom: 1.5 });
  const parsedObj = JSON.parse(saved.json);
  delete parsedObj.world.agents[0].bag;
  parsedObj.world.agents[0].level = 1;
  parsedObj.world.agents[0].xp = 999;
  delete parsedObj.world.structures[0].stallTents;
  const savedStall = parsedObj.world.structures.find(
    (s: { kind: string }) => s.kind === 'market_stall'
  );
  if (savedStall) {
    delete savedStall.stallGearInventory;
    savedStall.stallGearStock = 4;
  }
  const loaded = parseWorldSaveJson(JSON.stringify(parsedObj));
  assert.equal(loaded.ok, true, 'save hidratado deve carregar sem erros');
  if (loaded.ok) {
    assert.ok(loaded.envelope.world.agents[0].bag, 'save legado sem bag deve receber AgentBag padrão');
    assert.ok(
      loaded.envelope.world.agents[0].xp < 80,
      'save carregado deve ajustar XP excedente abaixo do teto da nova curva de nível'
    );
    const loadedStall = loaded.envelope.world.structures.find((s) => s.kind === 'market_stall');
    assert.ok(
      loadedStall?.stallGearInventory && loadedStall.stallGearStock === 4,
      'save legado sem stallGearInventory deve derivar estoque itemizado coerente com stallGearStock'
    );
    const loadedDoomed = loaded.envelope.world.agents.find((a) => a.id === doomed.id)!;
    assert.equal(
      loadedDoomed.activeCamp,
      null,
      'habitante morto não pode manter barraca armada ao recarregar save'
    );
  }
});

test('v0.19.5: Acampamento Goblin periférico (terra seca em todos arquétipos), isolamento humano, sprites lazy e migração de saves', async () => {
  const {
    GOBLIN_CAMP_INITIAL_COUNT,
    getAliveCampGoblins,
    getCampTents,
  } = await import('./goblins');
  const { isWorldPointExplored, updateFogOfWarAgents } = await import('./fogOfWar');
  const { updateOrganicDiscoveries } = await import('./discoveries');
  const { updateClansDaily } = await import('./clans');
  const { formCouple, adjustAffinity } = await import('./social');
  const { LAZY_SPRITE_FALLBACK_PATHS } = await import('../render/spriteAssets');
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');
  const { CHUNK_HEIGHT, CHUNK_WIDTH } = await import('../types/world');

  // 1. Em todos os 3 arquétipos (incluindo Ilha Verde), nasce 1 Acampamento Goblin ativo em chunk periférico seco
  const archetypes: MapArchetype[] = ['winding_river', 'lake_basin', 'green_island'];
  for (const archetype of archetypes) {
    const w = createWorldState(19501, archetype);
    const camps = w.goblinCamps ?? [];
    assert.equal(camps.length, 1, `${archetype}: deve inicializar 1 Acampamento Goblin`);
    const camp = camps[0];
    assert.equal(camp.state, 'active');
    assert.equal(
      camp.chunkCol === 1 && camp.chunkRow === 1,
      false,
      `${archetype}: acampamento goblin NUNCA pode nascer no Chunk Central (1,1)`
    );
    assert.equal(
      isPointInWater(camp.centerX, camp.centerY, w.map, 32),
      false,
      `${archetype}: centro do acampamento goblin deve ficar em terra seca`
    );

    const banner = w.structures.find(
      (s) => s.id === camp.bannerId && s.kind === 'goblin_banner'
    );
    assert.ok(banner, `${archetype}: acampamento deve possuir estandarte goblin_banner`);
    const tents = getCampTents(w, camp.id);
    assert.equal(tents.length, 2, `${archetype}: acampamento inicial deve ter 2 goblin_tent`);

    const goblins = getAliveCampGoblins(w, camp.id);
    assert.equal(
      goblins.length,
      GOBLIN_CAMP_INITIAL_COUNT,
      `${archetype}: acampamento deve iniciar com ${GOBLIN_CAMP_INITIAL_COUNT} goblins`
    );
    const roles = new Set(goblins.map((g) => g.goblinRole));
    for (const reqRole of ['scavenger', 'tent_builder', 'warrior', 'archer', 'shaman'] as const) {
      assert.ok(roles.has(reqRole), `${archetype}: bando inicial deve conter papel ${reqRole}`);
    }
    const shaman = goblins.find((g) => g.goblinRole === 'shaman')!;
    assert.equal(shaman.heldItem, 'staff', 'Xamã Goblin deve empunhar cajado');
    assert.ok(shaman.traits.includes('Afinidade Mágica'), 'Xamã Goblin deve possuir Afinidade Mágica');
    const archer = goblins.find((g) => g.goblinRole === 'archer')!;
    assert.equal(archer.equipment?.weaponKind, 'bow', 'Arqueiro Goblin deve usar arco');
    assert.equal(archer.equipment?.hasShield, false, 'Arqueiro Goblin nunca equipa escudo');
  }

  // 2. Os 5 sprites WebP de goblins estão estritamente na tabela lazy-load (sem inflar boot mobile)
  for (const key of [
    'body_goblin',
    'outfit_goblin',
    'hat_shaman',
    'goblin_tent',
    'goblin_banner',
  ] as const) {
    assert.ok(
      typeof LAZY_SPRITE_FALLBACK_PATHS[key] === 'string' &&
        LAZY_SPRITE_FALLBACK_PATHS[key]!.endsWith('.webp'),
      `sprite ${key} deve estar registrado estritamente em LAZY_SPRITE_FALLBACK_PATHS`
    );
  }

  // 3. Isolamento humano: goblins não revelam Névoa de Guerra, não avançam descobertas, não formam clã humano nem casal com humanos
  const world = createWorldState(19502, 'winding_river');
  const camp = world.goblinCamps![0];
  const goblins = getAliveCampGoblins(world, camp.id);
  assert.equal(
    isWorldPointExplored(world.fogOfWar!, camp.centerX, camp.centerY),
    false,
    'acampamento goblin periférico deve começar oculto sob a Névoa de Guerra'
  );
  updateFogOfWarAgents(world);
  assert.equal(
    isWorldPointExplored(world.fogOfWar!, camp.centerX, camp.centerY),
    false,
    'goblins NUNCA devem revelar a Névoa de Guerra do jogador'
  );

  // Mesmo com todos humanos dormindo em casa e goblins ativos, descobertas humanas não avançam
  for (const h of world.agents.filter((a) => a.species === 'human')) {
    h.alive = false;
  }
  const fireBefore = world.discoveries.fireProgress;
  updateOrganicDiscoveries(
    world,
    3.0,
    (type, msg, target) => pushWorldEvent(world, type, msg, target),
    () => 0.5
  );
  assert.equal(
    world.discoveries.fireProgress,
    fireBefore,
    'goblins não podem avançar descobertas da aldeia humana'
  );

  // Casal humano × goblin é estritamente bloqueado e clãs ignoram goblins
  const world2 = createWorldState(19503, 'winding_river');
  const humanAdult = world2.agents.find((a) => a.species === 'human' && a.lifeStage === 'adult')!;
  const goblinAdult = world2.agents.find((a) => a.species === 'goblin')!;
  goblinAdult.gender = humanAdult.gender === 'male' ? 'female' : 'male';
  adjustAffinity(humanAdult, goblinAdult, 90, world2, 'work');
  assert.equal(
    formCouple(humanAdult, goblinAdult, world2),
    false,
    'humano e goblin nunca podem formar casal'
  );
  world2.time.totalDays = 12;
  goblinAdult.mastery = 'Mestre';
  updateClansDaily(world2, () => 0.1);
  assert.equal(goblinAdult.clanId, null, 'goblins não fundam clãs humanos');

  // 4. Migração de save legado (sem goblinCamps nem monstros errantes) hidrata automaticamente sem tocar Chunk (1,1)
  const serialized = serializeWorldSave(world2);
  const legacyObj = JSON.parse(serialized.json);
  delete legacyObj.world.goblinCamps;
  delete legacyObj.world.activeGoblinRaid;
  delete legacyObj.world.lastGoblinRaidDay;
  legacyObj.world.agents = legacyObj.world.agents.filter((a: { species?: string }) => a.species !== 'goblin');
  legacyObj.world.structures = legacyObj.world.structures.filter(
    (s: { kind: string }) =>
      s.kind !== 'goblin_tent' &&
      s.kind !== 'goblin_banner' &&
      s.kind !== 'goblin_totem' &&
      s.kind !== 'goblin_cage'
  );
  legacyObj.world.monsters = legacyObj.world.monsters.filter((m: { dungeonId?: string | null }) => m.dungeonId !== null);

  const migrated = parseWorldSaveJson(JSON.stringify(legacyObj));
  assert.equal(migrated.ok, true, 'save legado sem goblins deve migrar sem erros');
  if (migrated.ok) {
    assert.equal(migrated.migrated, true);
    const mw = migrated.envelope.world;
    assert.ok((mw.goblinCamps?.length ?? 0) >= 1, 'migração deve hidratar 1 Acampamento Goblin');
    assert.ok(
      mw.agents.some((a) => a.species === 'goblin' && a.alive),
      'migração deve popular os goblins do acampamento'
    );
    const roaming = (mw.monsters ?? []).filter((m) => m.dungeonId === null && m.state !== 'dead');
    assert.ok(roaming.length >= 4, 'migração deve repovoar patrulhas errantes Tier 1–2');
    for (const r of roaming) {
      const col = Math.floor(r.x / CHUNK_WIDTH);
      const row = Math.floor(r.y / CHUNK_HEIGHT);
      assert.equal(col === 1 && row === 1, false, 'monstro errante não pode nascer no Chunk Central (1,1)');
    }
  }
});

test('v0.19.5: Sussurros/Protagonista em Goblins, Raids Periódicos com travas e recuo, Refundação Migratória e Patrulhas Errantes Tier 1–2', async () => {
  const {
    GOBLIN_CAMP_RESPAWN_MAX_DAYS,
    GOBLIN_RAID_MIN_DAY,
    canTriggerGoblinRaid,
    getAliveCampGoblins,
    resolveAgentVsAgentAttack,
    startGoblinRaid,
    stepGoblinWorld,
    updateGoblinCampsDaily,
  } = await import('./goblins');
  const {
    MAX_ROAMING_MONSTERS,
    MONSTER_CATALOG,
    getMaxGlobalMonsters,
  } = await import('./monsters');
  const {
    castWhisperAwakenGift,
    castWhisperComfort,
    castWhisperInduceMeeting,
    castWhisperInspire,
  } = await import('./divinePowers');
  const { toggleProtagonist } = await import('./protagonists');
  const { createNewbornAgent } = await import('./villages');
  const { CHUNK_HEIGHT, CHUNK_WIDTH } = await import('../types/world');

  const world = createWorldState(19504, 'winding_river');
  const village = world.villages[0];
  const camp = world.goblinCamps![0];
  const goblins = getAliveCampGoblins(world, camp.id);

  // 1. Protagonista & 4 Sussurros Divinos adaptados a goblins (sempre intra-tribo)
  const warrior = goblins.find((g) => g.goblinRole === 'warrior')!;
  const scavenger = goblins.find((g) => g.goblinRole === 'scavenger')!;
  const pinRes = toggleProtagonist(world, warrior.id);
  assert.equal(pinRes, 'pinned', 'goblin vivo deve poder ser marcado como Protagonista');
  assert.equal(warrior.isProtagonist, true);

  const xpBefore = warrior.xp;
  const inspireRes = castWhisperInspire(world, warrior.id);
  assert.equal(inspireRes.ok, true, 'Sussurro Inspirar Ideia deve funcionar em goblin');
  assert.ok(warrior.xp > xpBefore, 'Inspirar em goblin deve conceder XP de nível/evolução');

  warrior.needs.health = 50;
  const comfortRes = castWhisperComfort(world, warrior.id, () => 0.9);
  assert.equal(comfortRes.ok, true, 'Sussurro Alento Divino deve curar goblin');
  assert.ok(warrior.needs.health > 75);

  const awakenRes = castWhisperAwakenGift(world, scavenger.id);
  assert.equal(awakenRes.ok, true, 'Sussurro Despertar Dom deve promover goblin a Xamã');
  assert.equal(scavenger.goblinRole, 'shaman', 'goblin desperto deve assumir classe Xamã');
  assert.equal(scavenger.heldItem, 'staff', 'novo Xamã deve empunhar cajado');
  const blockRemove = castWhisperAwakenGift(world, scavenger.id);
  assert.equal(blockRemove.ok, false, 'não deve remover dom de goblin que já atua como Xamã');

  const meetRes = castWhisperInduceMeeting(world, warrior.id);
  assert.equal(meetRes.ok, true, 'Induzir Encontro em goblin deve parear apenas com membro da mesma tribo');
  const humanPartnered = world.agents.some(
    (a) => a.species === 'human' && (a.targetId === warrior.id || warrior.targetId === a.id)
  );
  assert.equal(humanPartnered, false, 'Induzir Encontro em goblin nunca pode parear com humano');

  // 2. Patrulhas Errantes Tier 1–2: apenas slime/wolf/spider/skeleton, nunca no Chunk (1,1), respeitando tetos
  const roaming = (world.monsters ?? []).filter(
    (m) => m.dungeonId === null && !m.slimeFieldVillageId && m.state !== 'dead'
  );
  assert.ok(roaming.length >= 6 && roaming.length <= MAX_ROAMING_MONSTERS);
  assert.ok((world.monsters?.length ?? 0) <= getMaxGlobalMonsters(world));
  for (const m of roaming) {
    assert.ok(
      m.species === 'slime' || m.species === 'wolf' || m.species === 'spider' || m.species === 'skeleton',
      `monstro errante não pode ser Tier 3+ ou Chefe (obteve ${m.species})`
    );
    assert.ok(MONSTER_CATALOG[m.species].dangerTier <= 2 && !m.isBoss);
    const col = Math.floor(m.x / CHUNK_WIDTH);
    const row = Math.floor(m.y / CHUNK_HEIGHT);
    assert.equal(col === 1 && row === 1, false, 'patrulha errante nunca invade o Chunk Central (1,1)');
  }

  // 3. Travas de segurança das Invasões Periódicas (Raids)
  assert.equal(
    canTriggerGoblinRaid(world, camp),
    false,
    'com 5 humanos no Dia 1 sem abrigos, raid deve ficar estritamente bloqueado'
  );

  // Satisfaz pré-requisitos: >= 7 humanos, shelter + tools, >= 2 casas prontas, Dia >= 10
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.time.totalDays = GOBLIN_RAID_MIN_DAY + 1;
  world.structures.push(
    {
      id: 'str_raid_h1',
      kind: 'house',
      name: 'Casa 1',
      villageId: village.id,
      x: village.centerX - 120,
      y: village.centerY,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: HOUSE_CAPACITY,
      roofColor: '#B68845',
      woodTone: '#A5754B',
      variant: 0,
    },
    {
      id: 'str_raid_h2',
      kind: 'house',
      name: 'Casa 2',
      villageId: village.id,
      x: village.centerX + 120,
      y: village.centerY,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: HOUSE_CAPACITY,
      roofColor: '#B68845',
      woodTone: '#A5754B',
      variant: 1,
    }
  );
  const existingNames = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 8) {
    const extra = createNewbornAgent(
      `agt_def_${world.nextId++}`,
      village.id,
      'str_raid_h2',
      village.centerX + 20,
      village.centerY + 15,
      existingNames,
      () => 0.4
    );
    extra.lifeStage = 'adult';
    extra.age = 24;
    existingNames.add(extra.name);
    world.agents.push(extra);
  }
  assert.equal(
    canTriggerGoblinRaid(world, camp),
    true,
    'com >= 7 humanos, 2 casas, ferramentas e Dia >= 10, raid deve destravar'
  );

  // Dispara Raid: grupo de 2–4 goblins incluindo classes de combate
  const raid = startGoblinRaid(world, camp, () => 0.5, (type, msg, target) =>
    pushWorldEvent(world, type, msg, target)
  );
  assert.ok(raid, 'startGoblinRaid deve criar invasão ativa');
  assert.ok(raid!.raiderIds.length >= 2 && raid!.raiderIds.length <= 4);
  assert.equal(world.activeGoblinRaid?.id, raid!.id);

  // Xamã dispara magic_bolt esmeralda em combate
  const shaman = goblins.find((g) => g.goblinRole === 'shaman')!;
  const defender = world.agents.find((a) => a.species === 'human' && a.lifeStage === 'adult')!;
  shaman.x = defender.x + 80;
  shaman.y = defender.y;
  resolveAgentVsAgentAttack(shaman, defender, world, () => 0.85, { isMagic: true });
  assert.ok(
    world.pendingEffects.some((e) => e.kind === 'magic_bolt'),
    'ataque do Xamã Goblin deve emitir projétil visual magic_bolt'
  );

  // Invasores respeitam proteção inicial (Dia <= 7) e crianças abrigadas dentro de casa; ao perder >= 50% do bando entram em fuga (retreating)
  const child = world.agents.find((a) => a.species === 'human' && a.lifeStage === 'child')!;
  const childHpBefore = child.hp;
  for (const h of world.agents.filter((a) => a.species === 'human' && a.id !== child.id)) {
    h.isInsideHouse = true;
  }
  const raiders = raid!.raiderIds
    .map((id) => world.agents.find((a) => a.id === id)!)
    .filter(Boolean);
  for (const r of raiders) {
    r.x = village.centerX + 25;
    r.y = village.centerY;
  }
  village.food = 30;
  // Durante proteção inicial (Dia <= 7) ou dentro de casa fechada, crianças permanecem protegidas
  world.time.totalDays = 6;
  stepGoblinWorld(world, 0.25, () => 0.5, (type, msg, target) =>
    pushWorldEvent(world, type, msg, target)
  );
  assert.equal(child.hp, childHpBefore, 'invasores goblins não atacam crianças durante a proteção inicial (Dia <= 7)');
  world.time.totalDays = GOBLIN_RAID_MIN_DAY + 1;
  child.isInsideHouse = true;
  stepGoblinWorld(world, 0.25, () => 0.5, (type, msg, target) =>
    pushWorldEvent(world, type, msg, target)
  );
  assert.equal(child.hp, childHpBefore, 'invasores goblins nunca atacam crianças abrigadas dentro de casa fechada');
  child.isInsideHouse = false;

  // Abate metade dos invasores -> força retirada do bando restante
  const half = Math.ceil(raiders.length / 2);
  for (let i = 0; i < half; i++) {
    raiders[i].alive = false;
    raiders[i].hp = 0;
  }
  stepGoblinWorld(world, 0.25, () => 0.5, (type, msg, target) =>
    pushWorldEvent(world, type, msg, target)
  );
  assert.equal(
    world.activeGoblinRaid?.phase,
    'retreating',
    'perder >= 50% dos invasores deve acionar retirada tática do bando'
  );

  // 4. Refundação migratória após extermínio total do acampamento (25–30 dias)
  const oldCol = camp.chunkCol;
  const oldRow = camp.chunkRow;
  for (const g of getAliveCampGoblins(world, camp.id)) {
    g.alive = false;
    g.hp = 0;
  }
  updateGoblinCampsDaily(world, () => 0.5, (type, msg, target) =>
    pushWorldEvent(world, type, msg, target)
  );
  assert.equal(camp.state, 'destroyed', 'acampamento sem goblins vivos deve marcar state = destroyed');
  assert.ok(
    camp.respawnAfterDays >= 25 && camp.respawnAfterDays <= GOBLIN_CAMP_RESPAWN_MAX_DAYS,
    'prazo de refundação migratória deve ficar entre 25 e 30 dias'
  );

  world.time.totalDays += camp.respawnAfterDays + 1;
  updateGoblinCampsDaily(world, () => 0.5, (type, msg, target) =>
    pushWorldEvent(world, type, msg, target)
  );
  const newActiveCamp = world.goblinCamps!.find((c) => c.state === 'active');
  assert.ok(newActiveCamp, 'após o prazo migratório, novo bando nômade deve fundar novo acampamento');
  assert.equal(
    newActiveCamp!.chunkCol === oldCol && newActiveCamp!.chunkRow === oldRow,
    false,
    'acampamento refundado deve migrar para outro chunk periférico'
  );
  assert.equal(
    newActiveCamp!.chunkCol === 1 && newActiveCamp!.chunkRow === 1,
    false,
    'acampamento refundado nunca nasce no Chunk Central (1,1)'
  );
  assert.equal(
    isPointInWater(newActiveCamp!.centerX, newActiveCamp!.centerY, world.map, 32),
    false,
    'acampamento refundado deve nascer em terra seca'
  );
  assert.equal(
    getAliveCampGoblins(world, newActiveCamp!.id).length,
    5,
    'novo acampamento nômade nasce com 5 goblins'
  );
});

test('biomas periféricos (6 sprites): webps lazy no manifest, distribuição seca nos 3 arquétipos e hidratação sem tocar (1,1)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { LAZY_SPRITE_FALLBACK_PATHS } = await import('../render/spriteAssets');
  const { isPointInCentralChunk, isPointInWater } = await import('./mapGenerator');
  const { hydratePeripheralWorld } = await import('./monsters');

  const biomeSpriteKeys = [
    'tree_amber_grove',
    'tree_ash_dead',
    'highland_frost_shrub',
    'swamp_reeds',
    'swamp_mushrooms',
    'ruins_pillar_arch',
  ] as const;

  const manifestPath = path.resolve(process.cwd(), 'public/sprites/manifest.json');
  const manifestRaw = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as {
    sprites: Record<string, string>;
  };

  const spriteAssetsSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/render/spriteAssets.ts'),
    'utf-8'
  );
  const defaultBlockMatch = spriteAssetsSource.match(
    /const DEFAULT_SPRITE_PATHS[\s\S]*?=\s*\{([\s\S]*?)\};/
  );
  const defaultBlock = defaultBlockMatch?.[1] ?? '';

  for (const key of biomeSpriteKeys) {
    assert.ok(LAZY_SPRITE_FALLBACK_PATHS[key], `${key} deve estar em LAZY_SPRITE_FALLBACK_PATHS`);
    assert.equal(
      defaultBlock.includes(`${key}:`),
      false,
      `${key} NÃO deve entrar no pré-carregamento de boot`
    );
    const url = manifestRaw.sprites[key];
    assert.equal(url, `/sprites/${key}.webp`, `${key} deve constar no manifest.json`);
    const filePath = path.resolve(process.cwd(), 'public', url.replace(/^\//, ''));
    assert.equal(fs.existsSync(filePath), true, `arquivo ${url} deve existir em public/sprites`);
  }

  // 2. Todos os 3 arquétipos geram variantes amber/ash e os 4 props fora do Chunk Central (1,1) em terra seca
  for (const archetype of ['winding_river', 'lake_basin', 'green_island'] as const) {
    const world = createWorldState(42424, archetype);
    const centralAmberOrAsh = world.resources.filter(
      (r) => (r.variant === 'amber' || r.variant === 'ash') && isPointInCentralChunk(r.x, r.y)
    );
    assert.equal(
      centralAmberOrAsh.length,
      0,
      `[${archetype}] árvores amber/ash nunca devem nascer no Chunk Central (1,1)`
    );

    const peripheralAmber = world.resources.filter(
      (r) => r.variant === 'amber' && !isPointInCentralChunk(r.x, r.y)
    );
    const peripheralAsh = world.resources.filter(
      (r) => r.variant === 'ash' && !isPointInCentralChunk(r.x, r.y)
    );
    assert.ok(peripheralAmber.length > 0, `[${archetype}] deve ter árvores amber periféricas`);
    assert.ok(peripheralAsh.length > 0, `[${archetype}] deve ter árvores ash periféricas`);

    for (const kind of ['frost_shrub', 'swamp_reeds', 'swamp_mushrooms', 'ruins_pillar'] as const) {
      const props = world.map.decor.filter((d) => d.kind === kind);
      assert.ok(props.length > 0, `[${archetype}] deve gerar props periféricos de ${kind}`);
      for (const prop of props) {
        assert.equal(
          isPointInCentralChunk(prop.x, prop.y),
          false,
          `[${archetype}] ${kind} não pode invadir o Chunk Central (1,1)`
        );
        assert.equal(
          isPointInWater(prop.x, prop.y, world.map, 20),
          false,
          `[${archetype}] ${kind} deve ficar em terra seca`
        );
      }
    }
  }

  // 3. Hidratação idempotente em save legado sem perder integridade do Chunk Central (1,1)
  const legacyWorld = createWorldState(51515, 'winding_river');
  const centralResourcesBefore = legacyWorld.resources
    .filter((r) => isPointInCentralChunk(r.x, r.y))
    .map((r) => `${r.id}:${r.variant}`);
  const centralDecorBefore = legacyWorld.map.decor.filter((d) => isPointInCentralChunk(d.x, d.y)).length;

  for (const r of legacyWorld.resources) {
    if (r.kind === 'tree' && (r.variant === 'amber' || r.variant === 'ash')) {
      r.variant = 'oak';
    }
  }
  legacyWorld.map.decor = legacyWorld.map.decor.filter(
    (d) =>
      d.kind !== 'frost_shrub' &&
      d.kind !== 'swamp_reeds' &&
      d.kind !== 'swamp_mushrooms' &&
      d.kind !== 'ruins_pillar'
  );

  const hydrated = hydratePeripheralWorld(legacyWorld);
  assert.equal(hydrated, true, 'save legado sem os 6 elementos deve ser hidratado');
  assert.ok(legacyWorld.resources.some((r) => r.variant === 'amber'));
  assert.ok(legacyWorld.resources.some((r) => r.variant === 'ash'));
  assert.ok(legacyWorld.map.decor.some((d) => d.kind === 'frost_shrub'));
  assert.ok(legacyWorld.map.decor.some((d) => d.kind === 'swamp_reeds'));
  assert.ok(legacyWorld.map.decor.some((d) => d.kind === 'swamp_mushrooms'));
  assert.ok(legacyWorld.map.decor.some((d) => d.kind === 'ruins_pillar'));

  const centralResourcesAfter = legacyWorld.resources
    .filter((r) => isPointInCentralChunk(r.x, r.y))
    .map((r) => `${r.id}:${r.variant}`);
  const centralDecorAfter = legacyWorld.map.decor.filter((d) => isPointInCentralChunk(d.x, d.y)).length;
  assert.deepEqual(centralResourcesAfter, centralResourcesBefore, 'Chunk Central (1,1) deve permanecer intacto');
  assert.equal(centralDecorAfter, centralDecorBefore, 'decor do Chunk Central (1,1) deve permanecer intacto');

  // Segunda passagem idempotente
  const hydratedAgain = hydratePeripheralWorld(legacyWorld);
  assert.equal(hydratedAgain, false, 'segunda chamada a hydratePeripheralWorld deve ser no-op idempotente');
});

test('v0.19.5 polish: 14 sprites novos lazy, Casa de Pedra Nv.3, Estandarte de Clã, Totem Goblin, defesa civil com ferramentas e demografia', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { LAZY_SPRITE_FALLBACK_PATHS } = await import('../render/spriteAssets');
  const { getDefaultProfessionTool } = await import('./professions');
  const { updateHumanDefenseVsGoblins, stepGoblinWorld, hydrateGoblinCamps, GOBLIN_CAMP_MAX_POP, GOBLIN_CAMP_MAX_TENTS } = await import('./goblins');
  const { foundClan, handleClanSuccession } = await import('./clans');
  const { formCouple, updateSocialLife } = await import('./social');
  const { getEquipmentSummary } = await import('./traits');
  const { createNewbornAgent, HOUSE_STONE_UPGRADE_WOOD_COST, STONE_HOUSE_CAPACITY } = await import('./villages');

  // 1. Todos os 14 novos sprites WebP estão em LAZY_SPRITE_FALLBACK_PATHS e existem em public/sprites/
  const newLazyKeys = [
    'back_cape',
    'armor_leather',
    'armor_plate',
    'robe_cleric',
    'robe_mage',
    'hat_helmet',
    'hat_wizard',
    'hat_crown',
    'house_stone',
    'clan_banner',
    'swamp_mud_pool',
    'ruins_flagstone',
    'alpine_boulder_cluster',
    'goblin_totem',
  ] as const;

  const manifestRaw = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public/sprites/manifest.json'), 'utf-8')
  ) as { sprites: Record<string, string> };

  for (const key of newLazyKeys) {
    assert.ok(LAZY_SPRITE_FALLBACK_PATHS[key], `${key} deve constar em LAZY_SPRITE_FALLBACK_PATHS`);
    const url = manifestRaw.sprites[key];
    assert.ok(url && url.endsWith('.webp'), `${key} deve constar no manifest.json`);
    const filePath = path.resolve(process.cwd(), 'public', url.replace(/^\//, ''));
    assert.equal(fs.existsSync(filePath), true, `arquivo ${url} deve existir em public/sprites`);
  }

  // 2. Novos adereços de terreno + goblin_totem nos 3 arquétipos sem invadir o Chunk Central (1,1)
  const world = createWorldState(19510, 'winding_river');
  for (const kind of ['swamp_mud', 'ruins_flagstone', 'alpine_boulder'] as const) {
    assert.ok(
      world.map.decor.some((d) => d.kind === kind),
      `mundo deve conter adereço de terreno ${kind}`
    );
  }
  const camp = world.goblinCamps![0];
  assert.equal(camp.food, 22, 'acampamento goblin deve iniciar com estoque de comida ampliado (22)');
  assert.equal(camp.wood, 14, 'acampamento goblin deve iniciar com estoque de madeira ampliado (14)');
  assert.equal(GOBLIN_CAMP_MAX_POP, 12);
  assert.equal(GOBLIN_CAMP_MAX_TENTS, 5);
  const campBanner = world.structures.find((s) => s.kind === 'goblin_banner' && s.villageId === camp.id);
  const campTotem = world.structures.find((s) => s.kind === 'goblin_totem' && s.villageId === camp.id);
  assert.ok(campBanner, 'acampamento goblin deve gerar estrutura goblin_banner');
  assert.ok(campTotem, 'acampamento goblin deve gerar estrutura goblin_totem');
  assert.ok(
    Math.hypot(campTotem!.x - campBanner!.x, campTotem!.y - campBanner!.y) >= 85,
    'goblin_totem deve manter distância mínima de 85px do goblin_banner'
  );
  // Realocação automática se save antigo tiver totem colado ao estandarte
  campTotem!.x = campBanner!.x - 54;
  campTotem!.y = campBanner!.y - 14;
  const relocated = hydrateGoblinCamps(world);
  assert.equal(relocated, true, 'hydrateGoblinCamps deve realocar totem sobreposto ao estandarte');
  assert.ok(
    Math.hypot(campTotem!.x - campBanner!.x, campTotem!.y - campBanner!.y) >= 85,
    'após hidratação, goblin_totem deve estar afastado do goblin_banner'
  );

  // 3. Estandarte de Clã (clan_banner) surge na fundação e é removido na extinção
  const village = world.villages[0];
  const founder = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  founder.mastery = 'Mestre';
  const clan = foundClan(founder, world, () => 0.3, { reason: 'renown' });
  assert.ok(clan, 'fundação de clã deve funcionar');
  const clanBanner = world.structures.find(
    (s) => s.kind === 'clan_banner' && (s.clanId ?? s.villageId) === clan!.id
  );
  assert.ok(clanBanner, 'fundar clã deve erguer clan_banner na praça da aldeia');
  assert.equal(clanBanner!.clanId, clan!.id, 'clan_banner deve gravar clanId = clan.id');
  assert.equal(clanBanner!.villageId, village.id, 'clan_banner deve preservar villageId da vila dona');
  assert.ok(
    getEquipmentSummary(founder, world.time.season, true).headgear.includes('Coroa de Líder de Clã'),
    'resumo do líder de clã deve mencionar Coroa de Líder de Clã'
  );
  founder.alive = false;
  for (const a of world.agents) {
    if (a.clanId === clan!.id && a.id !== founder.id) a.clanId = null;
  }
  handleClanSuccession(founder, world);
  assert.equal(clan!.extinct, true, 'clã sem sucessores deve se extinguir');
  assert.equal(
    world.structures.some((s) => s.kind === 'clan_banner' && (s.clanId ?? s.villageId) === clan!.id),
    false,
    'clan_banner deve ser removido quando o clã é extinto'
  );

  // 4. Demografia: bloqueio adult x elder e crescimento acelerado (x4.5) para crianças
  const wDemo = createWorldState(19511, 'winding_river');
  const adultMale = wDemo.agents.find((a) => a.species === 'human' && a.lifeStage === 'adult')!;
  const elderFemale = wDemo.agents.find((a) => a.species === 'human' && a.lifeStage === 'elder')!;
  adultMale.gender = 'male';
  elderFemale.gender = 'female';
  adultMale.partnerId = null;
  elderFemale.partnerId = null;
  adultMale.relationships[elderFemale.id] = { targetId: elderFemale.id, affinity: 95, relation: 'friend' };
  elderFemale.relationships[adultMale.id] = { targetId: adultMale.id, affinity: 95, relation: 'friend' };
  updateSocialLife(wDemo, 1.0, () => 0.99, () => {});
  assert.equal(adultMale.partnerId, null, 'adulto e idoso não devem formar casal estéril automaticamente');

  const demoChild = wDemo.agents.find((a) => a.species === 'human' && a.lifeStage === 'child')!;
  const childAgeStart = demoChild.age;
  const demoAdultStart = adultMale.age;
  setSimulationSpeed(wDemo, 5);
  for (let i = 0; i < 40; i++) {
    stepWorld(wDemo, 0.05);
  }
  const childGain = demoChild.age - childAgeStart;
  const adultGain = adultMale.age - demoAdultStart;
  assert.ok(childGain > adultGain * 4.0, 'crianças devem amadurecer ~4.5x mais rápido que adultos');

  // 5. Defesa civil com ferramentas (sem teto 4), apoio de Curandeiro, fuga de Pacífico e proteção noturna em raid ativo
  const wRaid = createWorldState(19512, 'winding_river');
  const rVillage = wRaid.villages[0];
  const rNames = new Set(wRaid.agents.map((a) => a.name));
  while (wRaid.agents.filter((a) => a.species === 'human' && a.alive).length < 8) {
    const ag = createNewbornAgent(
      `agt_civ_${wRaid.nextId++}`,
      rVillage.id,
      null,
      rVillage.centerX + 24,
      rVillage.centerY + 12,
      rNames,
      () => 0.4
    );
    ag.lifeStage = 'adult';
    ag.age = 22;
    rNames.add(ag.name);
    wRaid.agents.push(ag);
  }

  const humanAdults = wRaid.agents.filter(
    (a) => a.species === 'human' && a.alive && a.lifeStage !== 'child'
  );
  humanAdults[0].profession = 'Construtor';
  humanAdults[0].personality = 'Corajoso';
  humanAdults[0].equipment = { weaponKind: 'dagger', weaponTier: 'wood', armorTier: 'none', hasShield: false, specialItem: null };
  humanAdults[1].profession = 'Fazendeiro';
  humanAdults[1].personality = 'Cauteloso';
  humanAdults[2].profession = 'Curandeiro';
  humanAdults[2].personality = 'Sociável';
  humanAdults[3].profession = 'Pescador';
  humanAdults[3].personality = 'Pacífico';
  for (let idx = 4; idx < humanAdults.length; idx++) {
    humanAdults[idx].personality = 'Ambicioso';
    humanAdults[idx].profession = 'Fazendeiro';
  }
  for (const h of humanAdults) {
    h.x = rVillage.centerX + 12;
    h.y = rVillage.centerY + 10;
    h.isInsideHouse = false;
    h.needs.health = 100;
  }
  // Fere o Construtor para acionar cura do Curandeiro durante a defesa
  humanAdults[0].needs.health = 58;
  humanAdults[0].hp = Math.round(humanAdults[0].maxHp * 0.58);

  const rCamp = wRaid.goblinCamps![0];
  const raiderGoblin = wRaid.agents.find((a) => a.species === 'goblin' && a.goblinCampId === rCamp.id)!;
  raiderGoblin.maxHp = 300;
  raiderGoblin.hp = 300;
  raiderGoblin.needs.health = 100;
  raiderGoblin.goblinRaidState = 'raiding';
  raiderGoblin.x = rVillage.centerX + 20;
  raiderGoblin.y = rVillage.centerY + 10;
  wRaid.activeGoblinRaid = {
    id: 'raid_test_civ',
    campId: rCamp.id,
    targetVillageId: rVillage.id,
    raiderIds: [raiderGoblin.id],
    initialRaiderCount: 1,
    startedDay: wRaid.time.totalDays,
    phase: 'skirmishing',
    lootStolen: 0,
    alertedVillage: true,
  };

  updateHumanDefenseVsGoblins(wRaid, 0.2, () => 0.5);

  const defenders = humanAdults.filter((h) => h.action === 'defending');
  assert.ok(defenders.length >= 5, `defesa civil não deve ter teto de 4 defensores (obteve ${defenders.length})`);
  assert.equal(
    humanAdults[3].action,
    'fleeing',
    'aldeão Pacífico sem casa acessível exposto à raid deve fugir da ameaça (sem resting no campo)'
  );
  assert.equal(
    getDefaultProfessionTool('Construtor', humanAdults[0]),
    'hammer',
    'Construtor em defesa deve empunhar martelo'
  );
  assert.ok(
    humanAdults[0].needs.health > 58,
    'Curandeiro em defesa deve curar aliado ferido durante o combate'
  );

  // Proteção contra sono ao anoitecer enquanto defendendo em raid ativo
  wRaid.time.dayProgress = 0.85; // noite
  humanAdults[1].thoughtCooldown = 0;
  stepWorld(wRaid, 0.05);
  assert.equal(
    humanAdults[1].action,
    'defending',
    'defensor em combate ativo contra invasor não deve abandonar a defesa ao anoitecer'
  );

  // 6. Catador goblin prioriza comida quando o estoque do acampamento está abaixo da reserva
  const gCamp = wDemo.goblinCamps![0];
  gCamp.food = 4;
  gCamp.wood = 2;
  const gScav = wDemo.agents.find((a) => a.species === 'goblin' && a.goblinRole === 'scavenger')!;
  gScav.isInsideHouse = false;
  gScav.carryingFood = 0;
  gScav.carryingWood = 0;
  gScav.needs.energy = 90;
  wDemo.time.dayProgress = 0.4;
  wDemo.resources.push(
    {
      id: 'res_gob_tree_test',
      kind: 'tree',
      variant: 'oak',
      treeStage: 'adult',
      fallProgress: 0,
      fallDirection: 1,
      growthProgress: 1,
      regenTimer: 0,
      swayOffset: 0,
      hitFlash: 0,
      shakeTimer: 0,
      flipX: 1,
      x: gCamp.centerX + 55,
      y: gCamp.centerY,
      amount: 5,
      maxAmount: 5,
      scale: 1,
    },
    {
      id: 'res_gob_bush_test',
      kind: 'berry_bush',
      variant: 'berry',
      treeStage: 'adult',
      fallProgress: 0,
      fallDirection: 1,
      growthProgress: 1,
      regenTimer: 0,
      swayOffset: 0,
      hitFlash: 0,
      shakeTimer: 0,
      flipX: 1,
      x: gCamp.centerX - 55,
      y: gCamp.centerY,
      amount: 5,
      maxAmount: 5,
      scale: 1,
    }
  );
  stepGoblinWorld(wDemo, 0.2, () => 0.5);
  assert.equal(
    gScav.action,
    'hunting',
    'Catador goblin carnívoro com comida baixa no acampamento deve priorizar caça de presas antes de madeira'
  );

  // 7. Casa de Pedra (Nv. 3) eleva capacidade para 5 e conclui reforma limpa
  const wStone = createWorldState(19513, 'winding_river');
  const sVillage = wStone.villages[0];
  wStone.discoveries.fire = true;
  wStone.discoveries.tools = true;
  wStone.discoveries.shelter = true;
  sVillage.wood = HOUSE_STONE_UPGRADE_WOOD_COST + 10;
  wStone.structures.push(
    {
      id: 'str_w1',
      kind: 'house',
      name: 'Casa de Madeira 1',
      villageId: sVillage.id,
      x: sVillage.centerX - 130,
      y: sVillage.centerY + 40,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: 4,
      roofColor: '#B68845',
      woodTone: '#A5754B',
      variant: 0,
    },
    {
      id: 'str_w2',
      kind: 'house',
      name: 'Casa de Madeira 2',
      villageId: sVillage.id,
      x: sVillage.centerX + 130,
      y: sVillage.centerY + 40,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: 4,
      roofColor: '#B68845',
      woodTone: '#A5754B',
      variant: 1,
    },
    {
      id: 'str_well_stone',
      kind: 'water_well',
      name: 'Poço da Aldeia',
      villageId: sVillage.id,
      x: sVillage.centerX,
      y: sVillage.centerY + 95,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 0,
      roofColor: '#9C8A74',
      woodTone: '#8C623D',
      variant: 0,
    }
  );
  const builder = wStone.agents.find((a) => a.species === 'human' && a.lifeStage === 'adult')!;
  builder.profession = 'Construtor';
  builder.x = sVillage.centerX - 188;
  builder.y = sVillage.centerY + 72;
  builder.action = 'wandering';
  builder.actionTimer = 0;
  builder.thoughtCooldown = 0;
  builder.needs.hunger = 10;
  builder.needs.energy = 90;
  wStone.time.dayProgress = 0.4;
  stepWorld(wStone, 0.05);
  const stoneWork = wStone.structures.find((s) => s.id === 'str_w1')!;
  assert.equal(stoneWork.upgrading, true, 'Construtor deve iniciar reforma de Casa de Madeira para Nv.3');
  assert.equal(stoneWork.targetLevel, 3);
  stoneWork.buildProgress = 99;
  builder.x = stoneWork.x - 58;
  builder.y = stoneWork.y + 32;
  for (let i = 0; i < 12; i++) {
    stepWorld(wStone, 0.05);
    if (stoneWork.complete) break;
  }
  assert.equal(stoneWork.level, 3, 'ao concluir reforma, casa deve alcançar Nível 3');
  assert.equal(stoneWork.capacity, STONE_HOUSE_CAPACITY, 'Casa de Pedra Nv.3 deve comportar 5 moradores');
  assert.match(stoneWork.name, /Casa de Pedra/, 'casa reformada deve atualizar nome para Casa de Pedra');
});

test('v0.19.5 finalização visual: 10 texturas WebP dos 5 biomas, hat_shaman sem forro interno e paperDoll calibrado', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { TERRAIN_TEXTURE_PATHS, TERRAIN_BIOME_PAIRS, getTerrainGroupForBiome } = await import(
    '../render/drawTerrain'
  );
  const { INTERIOR_HOLE_SPRITES } = await import('../render/spriteAssets');
  const { PAPER_DOLL_ANCHORS } = await import('../render/paperDoll');

  const keys = Object.keys(TERRAIN_TEXTURE_PATHS) as Array<keyof typeof TERRAIN_TEXTURE_PATHS>;
  assert.equal(keys.length, 10, 'devem existir exatamente 10 texturas mapeadas (2 por bioma)');
  for (const key of keys) {
    const rel = TERRAIN_TEXTURE_PATHS[key].replace(/^\//, '');
    const fullPath = path.join(process.cwd(), 'public', rel);
    assert.equal(fs.existsSync(fullPath), true, `textura WebP deve existir no disco: ${rel}`);
    assert.ok(fs.statSync(fullPath).size > 2_000, `textura WebP válida e não vazia: ${rel}`);
  }

  assert.equal(getTerrainGroupForBiome('settled_valley'), 'meadow');
  assert.equal(getTerrainGroupForBiome('beast_plains'), 'meadow');
  assert.equal(getTerrainGroupForBiome('south_coast'), 'meadow');
  assert.equal(getTerrainGroupForBiome('sunken_marshes'), 'swamp');
  assert.equal(getTerrainGroupForBiome('northern_mountains'), 'highland');
  assert.equal(getTerrainGroupForBiome('pine_highlands'), 'highland');
  assert.equal(getTerrainGroupForBiome('rocky_ridges'), 'ruins');
  assert.equal(getTerrainGroupForBiome('whispering_woods'), 'autumn');

  for (const group of ['meadow', 'swamp', 'highland', 'ruins', 'autumn'] as const) {
    const pair = TERRAIN_BIOME_PAIRS[group];
    assert.ok(pair.a && pair.b && pair.a !== pair.b, `par distinto A/B no grupo ${group}`);
  }

  assert.ok(
    INTERIOR_HOLE_SPRITES.has('hat_shaman'),
    'hat_shaman deve estar listado em INTERIOR_HOLE_SPRITES'
  );
  const shamanHatPath = path.join(process.cwd(), 'public/sprites/agents/hat_shaman.webp');
  assert.equal(fs.existsSync(shamanHatPath), true);
  assert.equal(PAPER_DOLL_ANCHORS.hat_shaman.cy, -0.88);
});

test('v0.19.6 (Aba 1 Visual): 6 sprites lazy Lich/Zumbi no manifest, pose scales em drawMonsters e tiles 512x512 leves', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const sharp = (await import('sharp')).default;
  const { TERRAIN_TEXTURE_PATHS } = await import('../render/drawTerrain');
  const { LAZY_SPRITE_FALLBACK_PATHS, INTERIOR_HOLE_SPRITES } = await import(
    '../render/spriteAssets'
  );
  const { MONSTER_POSE_SCALE_BY_SPRITE } = await import('../render/drawMonsters');

  const manifestRaw = fs.readFileSync(
    path.join(process.cwd(), 'public/sprites/manifest.json'),
    'utf8'
  );
  const manifest = JSON.parse(manifestRaw) as { sprites: Record<string, string> };

  const newSprites = [
    'boss_lich',
    'boss_lich_attack',
    'boss_lich_hit',
    'monster_zombie',
    'monster_zombie_attack',
    'monster_zombie_hit',
  ] as const;

  for (const key of newSprites) {
    assert.equal(manifest.sprites[key], `/sprites/${key}.webp`, `manifest deve conter ${key}`);
    assert.equal(
      LAZY_SPRITE_FALLBACK_PATHS[key],
      `/sprites/${key}.webp`,
      `lazy fallback deve registrar ${key}`
    );
    const diskPath = path.join(process.cwd(), 'public/sprites', `${key}.webp`);
    assert.equal(fs.existsSync(diskPath), true, `WebP deve existir: ${key}.webp`);
  }

  for (const lichKey of ['boss_lich', 'boss_lich_attack', 'boss_lich_hit'] as const) {
    assert.ok(INTERIOR_HOLE_SPRITES.has(lichKey), `${lichKey} em INTERIOR_HOLE_SPRITES`);
  }
  for (const zombieKey of [
    'monster_zombie',
    'monster_zombie_attack',
    'monster_zombie_hit',
  ] as const) {
    assert.equal(
      INTERIOR_HOLE_SPRITES.has(zombieKey),
      false,
      `${zombieKey} fora de INTERIOR_HOLE_SPRITES para não furar olhos/dentes/faíscas`
    );
  }

  assert.ok(MONSTER_POSE_SCALE_BY_SPRITE.boss_lich);
  assert.ok(
    MONSTER_POSE_SCALE_BY_SPRITE.boss_lich.targetHeight >= 144 &&
      MONSTER_POSE_SCALE_BY_SPRITE.boss_lich.targetHeight <= 152,
    'boss_lich dobrado para 148px (majestoso e imponente)'
  );
  assert.ok(
    MONSTER_POSE_SCALE_BY_SPRITE.boss_lich.attackHeightScale > 1 &&
      MONSTER_POSE_SCALE_BY_SPRITE.boss_lich.attackHeightScale <= 1.35,
    'boss_lich_attack calibrado para cajado erguido sem encolher nem inflar o corpo'
  );
  assert.ok(MONSTER_POSE_SCALE_BY_SPRITE.monster_zombie);
  assert.ok(
    MONSTER_POSE_SCALE_BY_SPRITE.monster_zombie.targetHeight >= 54 &&
      MONSTER_POSE_SCALE_BY_SPRITE.monster_zombie.targetHeight <= 58,
    'monster_zombie calibrado na altura humanoide padrão (54-58px)'
  );

  let totalTerrainBytes = 0;
  for (const rel of Object.values(TERRAIN_TEXTURE_PATHS)) {
    const full = path.join(process.cwd(), 'public', rel.replace(/^\//, ''));
    const stat = fs.statSync(full);
    totalTerrainBytes += stat.size;
    const meta = await sharp(full).metadata();
    assert.equal(meta.width, 512, `${rel} deve ter largura 512px`);
    assert.equal(meta.height, 512, `${rel} deve ter altura 512px`);
  }
  assert.ok(totalTerrainBytes < 600_000, '10 tiles 512x512 WebP devem ser leves (< 600 KB)');
});

test('v0.19.6 (Blocos 2A, 2B e 2C): IA emergente, falas contextuais imediatas, clima extremo natural e Chefe Especial Lich', async () => {
  const { createWorldState } = await import('./engine');
  const {
    updateNaturalWeatherDaily,
    getNaturalWeatherSpeedMultiplier,
  } = await import('./weather');
  const {
    scoreProductiveActivities,
    pickUtilityIntent,
  } = await import('./utilityAI');
  const { triggerContextualSpeech, computeLiveThought } = await import('./dialogue');
  const {
    updateBossThreatDaily,
    shouldAgentFleeMonster,
    resolveAgentAttackMonster,
    MONSTER_CATALOG,
  } = await import('./monsters');
  const { createMacroDirective, applyMacroDirective } = await import('../services/macroDirector');

  const world = createWorldState(789123, 'winding_river');
  const village = world.villages[0];

  // 1. Bloco 2A: Proteção do Ano 1 contra Clima Extremo Natural
  world.time.totalDays = 4;
  updateNaturalWeatherDaily(world, () => 0.05);
  assert.equal(world.naturalWeather, null, 'Clima extremo natural não deve disparar antes do dia 8');

  // Com totalDays >= 8 mas população <= 6, continua bloqueado pela proteção de baixa população
  world.time.totalDays = 10;
  world.lastNaturalWeatherDay = -999;
  updateNaturalWeatherDaily(world, () => 0.05);
  assert.equal(world.naturalWeather, null, 'Clima extremo bloqueado com <= 6 humanos vivos');

  // Eleva população humana para 8 vivos -> clima dispara normalmente
  const names = new Set(world.agents.map((a) => a.name));
  const { createNewbornAgent } = await import('./villages');
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 8) {
    const extra = createNewbornAgent(
      `agt_t_${world.nextId++}`,
      village.id,
      'str_h1',
      village.centerX,
      village.centerY,
      names,
      () => 0.5
    );
    extra.lifeStage = 'adult';
    names.add(extra.name);
    world.agents.push(extra);
  }

  updateNaturalWeatherDaily(world, () => 0.05);
  assert.ok(world.naturalWeather, 'Clima extremo natural deve disparar com dia >= 8 e pop >= 7');
  const activeWeather = world.naturalWeather as unknown as { remainingSeconds: number };
  assert.ok(activeWeather && activeWeather.remainingSeconds > 0);

  const testHuman = world.agents.find((a) => a.alive && a.species === 'human')!;
  testHuman.isInsideHouse = false;
  const speedMultOutside = getNaturalWeatherSpeedMultiplier(testHuman, world.naturalWeather);
  assert.ok(speedMultOutside < 1.0, 'Habitante desabrigado sofre lentidão no clima extremo');
  testHuman.isInsideHouse = true;
  assert.equal(getNaturalWeatherSpeedMultiplier(testHuman, world.naturalWeather), 1.0, 'Habitante em casa não sofre lentidão climática');
  testHuman.isInsideHouse = false;

  // Interação emergente: Chuva Fértil extingue seca natural
  const { castMapFertileRain } = await import('./divinePowers');
  world.naturalWeather = {
    kind: 'heatwave_drought',
    remainingSeconds: 40,
    durationSeconds: 60,
    intensity: 1.0,
    startedDay: 10,
  };
  castMapFertileRain(world, village.centerX, village.centerY);
  assert.equal(world.naturalWeather, null, 'Chuva Fértil deve extinguir a onda de seca');

  // 2. Bloco 2B: IA Emergente, Histerese, Diretiva Macro e Falas Contextuais Imediatas
  world.discoveries.tools = true;
  village.food = 60;
  village.wood = 40;
  world.structures.push({
    id: 'str_h_cap_test',
    kind: 'house',
    name: 'Casa Grande',
    villageId: village.id,
    x: village.centerX + 50,
    y: village.centerY + 50,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 16,
    roofColor: '#8C4328',
    woodTone: '#7D5230',
    variant: 0,
  });
  world.dungeons = [
    {
      id: 'dung_front_test',
      name: 'Covil da Mata',
      chunkCol: 0,
      chunkRow: 0,
      kind: 'cave',
      biomeTheme: 'settled_valley',
      dangerTier: 1,
      guardianCount: 2,
      x: 600,
      y: 600,
      state: 'active',
      isBossLair: false,
      chest: { x: 600, y: 600, coins: 15, specialItem: null, opened: false },
      respawnAfterDays: 10,
      clearedDay: null,
      guardianSpecies: 'wolf',
    },
  ];

  const braveExplorer = {
    ...testHuman,
    personality: 'Corajoso' as const,
    lifeStage: 'adult' as const,
    profession: 'Caçador' as const,
    villageId: village.id,
  };
  braveExplorer.needs.health = 72;
  braveExplorer.needs.energy = 60;
  braveExplorer.needs.hunger = 48;
  braveExplorer.equipment = {
    weaponKind: 'sword',
    weaponTier: 'stone',
    armorTier: 'wood',
    hasShield: false,
    specialItem: null,
  };
  braveExplorer.bag = {
    hasCampTent: false,
    travelRations: 2,
    dungeonLoot: 0,
    spareRelic: null,
  };

  const scores = scoreProductiveActivities(braveExplorer, world);
  assert.ok(scores.exploring > 0, 'Corajoso com saúde >= 68 e ração deve poder explorar');

  // Histerese de intenção (bônus de continuidade)
  braveExplorer.action = 'chopping';
  const intent1 = pickUtilityIntent(braveExplorer, world, () => 0.5);
  assert.ok(intent1, 'pickUtilityIntent deve retornar intenção válida com histerese');

  // Diretiva Macro modula prioridades sem travar simulação
  const directive = createMacroDirective('expedition', { currentDay: world.time.totalDays, expiresInDays: 3 });
  applyMacroDirective(world, directive);
  const macroScores = scoreProductiveActivities(braveExplorer, world);
  assert.ok(macroScores.exploring > scores.exploring, 'Diretiva de expedição deve bonificar exploring');

  // Preempção imediata de falas contextuais em crise
  braveExplorer.speech = { text: 'O dia está rendendo bem.', timer: 3.0, priority: 3 };
  braveExplorer.speechCooldown = 8.0;
  triggerContextualSpeech(braveExplorer, { kind: 'defending' }, world, () => 0.5);
  assert.equal(braveExplorer.speech.priority, 10, 'Crise deve sobrepor fala de menor prioridade');
  assert.ok(braveExplorer.speech.text.length > 0);

  // Pensamento ao vivo reflete ação defensiva
  braveExplorer.action = 'defending';
  const thought = computeLiveThought(braveExplorer, world);
  assert.ok(thought.includes('defender'), 'Pensamento deve refletir postura defensiva');

  // 3. Bloco 2C: Chefe Especial Lich, Fenda Necromântica e Expedições Coletivas
  assert.ok(MONSTER_CATALOG.lich, 'MONSTER_CATALOG deve conter lich');
  assert.ok(MONSTER_CATALOG.zombie, 'MONSTER_CATALOG deve conter zombie');
  assert.equal(MONSTER_CATALOG.lich.isBoss, true);
  assert.equal(MONSTER_CATALOG.lich.dangerTier, 4);

  // Surgimento e Fenda do Lich
  world.time.totalDays = 18;
  world.discoveries.shelter = true;
  world.lastLichDay = -999;
  updateBossThreatDaily(world, () => 0.05);
  assert.ok(world.activeBossThreat, 'Lich deve despertar com dias >= 16 e abrigo/ferramentas');
  assert.equal(world.activeBossThreat.species, 'lich');
  assert.equal(world.activeBossThreat.state, 'rift');

  const lichMonster = (world.monsters ?? []).find((m) => m.id === world.activeBossThreat?.bossId);
  assert.ok(lichMonster, 'Lich deve existir em world.monsters');

  const summonedMinions = (world.monsters ?? []).filter((m) => m.summonedById === lichMonster.id);
  assert.ok(summonedMinions.length >= 2, 'Lich deve criar ao menos 2 lacaios com summonedById');

  // Fuga x Enfrentamento em Grupo: 1 explorador solo foge de Tier 4, mas grupo armado de 3 enfrenta
  assert.equal(shouldAgentFleeMonster(testHuman, lichMonster, 0), true, 'Explorador solitário deve recuar de chefe Tier 4');
  assert.equal(shouldAgentFleeMonster(braveExplorer, lichMonster, 3), false, 'Grupo com 3 aliados e Corajoso/Veterano deve enfrentar chefe Tier 4');

  // Morte do Lich desfaz automaticamente todos os lacaios invocados
  const armedHero = { ...braveExplorer, stats: { vig: 10, agi: 8, ast: 6, cor: 10 }, mastery: 'Mestre' as const };
  armedHero.equipment!.weaponTier = 'iron';
  lichMonster.hp = 1;
  resolveAgentAttackMonster(armedHero, lichMonster, 'sword', world, () => 0.5);
  assert.equal(lichMonster.state, 'dead');
  assert.equal(world.activeBossThreat.state, 'defeated');

  const remainingMinionsAlive = (world.monsters ?? []).filter(
    (m) => m.summonedById === lichMonster.id && m.state !== 'dead' && m.hp > 0
  );
  assert.equal(remainingMinionsAlive.length, 0, 'Todos os lacaios invocados devem ser desfeitos na morte do Lich');
});

test('50. v0.19.6b: Gaveta Divina de Invocação (Criaturas, Chefes, Clima Extremo, Economia de Fé e Modo Livre)', async () => {
  const { createWorldState, pushWorldEvent } = await import('./engine');
  const {
    CREATURE_SUMMON_COSTS,
    WEATHER_SUMMON_COSTS,
    summonDivineCreature,
    summonDivineWeather,
  } = await import('./divinePowers');

  const world = createWorldState(2026, 'winding_river');

  // 1. Estado inicial de Fé e Modo Livre
  assert.equal(world.divineFaith, 100, 'Mundo deve iniciar com 100 de Fé divina');
  assert.equal(world.freeFaithMode, false, 'Modo Livre deve iniciar desativado por padrão');

  // 2. Invocação de criatura comum (Lobo - 12 de Fé)
  const initialMonstersCount = (world.monsters ?? []).length;
  const wolfRes = summonDivineCreature(
    world,
    'wolf',
    500,
    500,
    false,
    undefined,
    (t, m, target) => pushWorldEvent(world, t, m, target)
  );
  assert.equal(wolfRes.ok, true, 'Invocação de lobo com fé suficiente deve ter sucesso');
  assert.equal(world.divineFaith, 100 - CREATURE_SUMMON_COSTS.wolf, 'Fé deve ser debitada corretamente');
  assert.equal((world.monsters ?? []).length, initialMonstersCount + 1, 'Lobo deve ser adicionado aos monstros');

  // 3. Invocação de animal pacífico/caçável (Javali - 10 de Fé)
  const initialAnimalsCount = (world.animals ?? []).length;
  const boarRes = summonDivineCreature(
    world,
    'boar',
    550,
    550,
    false,
    undefined,
    (t, m, target) => pushWorldEvent(world, t, m, target)
  );
  assert.equal(boarRes.ok, true, 'Invocação de javali deve ter sucesso');
  assert.equal(
    world.divineFaith,
    88 - CREATURE_SUMMON_COSTS.boar,
    'Fé deve ser debitada (88 - 10 = 78)'
  );
  assert.equal(world.animals.length, initialAnimalsCount + 1, 'Javali deve ser adicionado a world.animals');
  const summonedBoar = world.animals.find((a) => a.species === 'boar');
  assert.ok(summonedBoar, 'Javali recém-invocado deve existir');

  // 4. Invocação do Chefe Especial Lich (30 de Fé)
  const faithBeforeLich = world.divineFaith!;
  const lichRes = summonDivineCreature(
    world,
    'lich',
    600,
    600,
    false,
    undefined,
    (t, m, target) => pushWorldEvent(world, t, m, target)
  );
  assert.equal(lichRes.ok, true, 'Invocação do Lich deve ter sucesso');
  assert.equal(world.divineFaith, faithBeforeLich - CREATURE_SUMMON_COSTS.lich);
  assert.ok(world.activeBossThreat, 'Invocação do Lich deve ativar activeBossThreat');
  assert.equal(world.activeBossThreat.species, 'lich');
  assert.equal(world.activeBossThreat.state, 'rift');

  const lichBoss = (world.monsters ?? []).find((m) => m.id === world.activeBossThreat?.bossId);
  assert.ok(lichBoss, 'Entidade do Lich deve ser criada no mundo');
  assert.equal(lichBoss.isBoss, true);

  const lichMinions = (world.monsters ?? []).filter((m) => m.summonedById === lichBoss.id);
  assert.equal(lichMinions.length, 0, 'v0.40.8: Lich invocado manualmente nasce como unidade única (sem lacaios instantâneos)');

  // 5. Bloqueio por Fé insuficiente
  world.divineFaith = 5;
  const dragonBlockedRes = summonDivineCreature(world, 'dragon', 600, 600, false);
  assert.equal(dragonBlockedRes.ok, false, 'Deve bloquear dragão com apenas 5 de Fé');
  assert.equal(dragonBlockedRes.blockedReason, 'insufficient_faith');
  assert.equal(world.divineFaith, 5, 'Fé não deve ser alterada se invocação falhar');

  // 6. Modo Livre (0 Fé / Sandbox)
  world.freeFaithMode = true;
  const dragonFreeRes = summonDivineCreature(world, 'dragon', 600, 600, true);
  assert.equal(dragonFreeRes.ok, true, 'No Modo Livre deve permitir invocar dragão mesmo com 5 de Fé');
  assert.equal(world.divineFaith, 5, 'No Modo Livre a Fé não deve ser debitada');
  const summonedDragon = (world.monsters ?? []).find((m) => m.species === 'dragon');
  assert.ok(summonedDragon, 'Dragão invocado no modo livre deve existir');

  // 7. Invocação de Clima & Catástrofes Naturais
  world.freeFaithMode = false;
  world.divineFaith = 50;
  const weatherRes = summonDivineWeather(
    world,
    'severe_storm',
    false,
    (t, m, target) => pushWorldEvent(world, t, m, target)
  );
  assert.equal(weatherRes.ok, true, 'Invocação de tempestade severa deve ter sucesso');
  assert.equal(world.divineFaith, 50 - WEATHER_SUMMON_COSTS.severe_storm);
  assert.ok(world.naturalWeather, 'Clima natural deve ser ativado');
  assert.equal(world.naturalWeather.kind, 'severe_storm');
  assert.ok(world.naturalWeather.remainingSeconds > 0);

  // 8. Clima em Modo Livre
  world.divineFaith = 0;
  const hurricaneFreeRes = summonDivineWeather(world, 'passing_hurricane', true);
  assert.equal(hurricaneFreeRes.ok, true, 'Furacão em modo livre deve ser invocado sem Fé');
  assert.equal(world.naturalWeather.kind, 'passing_hurricane');
});

test('51. v0.19.7 Bloco 0: Trava estrita de lotação (4/4), spawnChildForCouple, rebalance no load e prioridade homeId no descanso', async () => {
  const { rebalanceVillageHousing, spawnChildForCouple } = await import('./social');
  const { parseWorldSaveJson } = await import('../storage/saveManager');
  const { createNewbornAgent, getHouseDoorPosition } = await import('./villages');

  const world = createWorldState(19701, 'winding_river');
  const village = world.villages[0];
  world.discoveries.fire = true;
  world.discoveries.shelter = true;
  village.food = 40;

  const h1: Structure = {
    id: 'str_h1_cap',
    kind: 'house',
    name: 'Casa de Madeira 1',
    villageId: village.id,
    x: village.centerX - 110,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: HOUSE_CAPACITY,
    roofColor: '#B68845',
    woodTone: '#A5754B',
    variant: 0,
  };
  const h2: Structure = {
    id: 'str_h2_cap',
    kind: 'house',
    name: 'Casa de Madeira 2',
    villageId: village.id,
    x: village.centerX - 220,
    y: village.centerY + 20,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: HOUSE_CAPACITY,
    roofColor: '#B68845',
    woodTone: '#A5754B',
    variant: 1,
  };
  world.structures.push(h1, h2);

  // Deixa exatamente 4 adultos em h1 (1 casal + 2 solteiros sem vínculo) e 0 em h2
  world.agents = world.agents.slice(0, 4);
  const [pA, pB, s1, s2] = world.agents;
  pA.gender = 'female';
  pB.gender = 'male';
  pA.lifeStage = 'adult';
  pB.lifeStage = 'adult';
  pA.partnerId = pB.id;
  pB.partnerId = pA.id;
  s1.partnerId = null;
  s2.partnerId = null;
  for (const a of [pA, pB, s1, s2]) {
    a.homeId = h1.id;
    a.childrenIds = [];
    a.parents = null;
  }

  // 1. Nascimento com Casa 1 em 4/4 não pode gerar 5/4
  const child = spawnChildForCouple(pA, pB, world, () => 0.4);
  assert.ok(child, 'Casal deve gerar filho havendo vaga na Casa 2');
  const h1CountAfterBirth = world.agents.filter((a) => a.alive && a.homeId === h1.id).length;
  const h2CountAfterBirth = world.agents.filter((a) => a.alive && a.homeId === h2.id).length;
  assert.ok(h1CountAfterBirth <= HOUSE_CAPACITY, `Casa 1 não pode estourar 4/4 (atual ${h1CountAfterBirth})`);
  assert.equal(h1CountAfterBirth + h2CountAfterBirth, 5, 'Todos os 5 moradores devem estar alocados');
  assert.ok(h2CountAfterBirth >= 1, 'Casa 2 deve receber o excedente/solteiro realocado');

  // 2. Save corrompido com 5/4 na Casa 1 deve ser saneado no load (parseWorldSaveJson)
  for (const a of world.agents) {
    a.homeId = h1.id;
  }
  const serialized = JSON.stringify({ version: 1, savedAt: Date.now(), world });
  const parsed = parseWorldSaveJson(serialized);
  assert.equal(parsed.ok, true, 'Save com 5/4 deve carregar e migrar sem erro');
  if (!parsed.ok) return;
  const loaded = parsed.envelope.world;
  const loadedH1 = loaded.agents.filter((a) => a.alive && a.homeId === h1.id).length;
  const loadedH2 = loaded.agents.filter((a) => a.alive && a.homeId === h2.id).length;
  assert.equal(loadedH1, 4, 'Casa 1 deve ser saneada de 5/4 para exatamente 4/4');
  assert.equal(loadedH2, 1, 'Morador excedente deve ser realocado para Casa 2');

  // Casa exatamente 4/4 não deve ser mexida por rebalanceVillageHousing
  const untouched = rebalanceVillageHousing(loaded);
  assert.equal(untouched, false, 'Casa exatamente em 4/4 não deve sofrer realocação');

  // 3. Trava física da porta durante o descanso: nunca entram 5 pessoas dentro da Casa 1
  world.time.dayProgress = 0.9; // Noite
  const doorH1 = getHouseDoorPosition(h1);
  const existingNames = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 5) {
    const extra = createNewbornAgent(
      `agt_hcap_${world.nextId++}`,
      village.id,
      h2.id,
      village.centerX,
      village.centerY,
      existingNames,
      () => 0.5
    );
    extra.lifeStage = 'adult';
    world.agents.push(extra);
  }
  const allHumans = world.agents.filter((a) => a.alive && a.species === 'human');
  for (let i = 0; i < 4; i++) {
    allHumans[i].homeId = h1.id;
    allHumans[i].isInsideHouse = true;
    allHumans[i].action = 'resting';
    allHumans[i].targetId = h1.id;
    allHumans[i].targetPos = null;
    allHumans[i].x = h1.x;
    allHumans[i].y = h1.y + 8;
  }
  const fifth = allHumans[4];
  fifth.homeId = h1.id;
  fifth.isInsideHouse = false;
  fifth.action = 'resting';
  fifth.targetId = h1.id;
  fifth.targetPos = { x: doorH1.x, y: doorH1.y };
  fifth.x = doorH1.x;
  fifth.y = doorH1.y;

  for (let step = 0; step < 6; step++) {
    stepWorld(world, 0.05);
  }

  const insideH1 = world.agents.filter(
    (a) =>
      a.alive &&
      a.isInsideHouse &&
      (a.targetId?.startsWith('str_') ? a.targetId : a.homeId) === h1.id
  ).length;
  assert.ok(insideH1 <= h1.capacity, `Nunca podem dormir mais que ${h1.capacity} dentro da Casa 1 (atual ${insideH1})`);
  assert.notEqual(
    fifth.targetId,
    h1.id,
    '5º aldeão barrado na porta lotada deve redirecionar para abrigo livre ou fogueira'
  );
});

test('52. v0.19.7 Bloco 0: Monstros invocados (Gaveta Divina), travessia de chunks, Lich em marcha e defesa da vila', async () => {
  const { summonDivineCreature } = await import('./divinePowers');
  const { canMonsterEnterCentralChunk, stepMonsters, updateBossThreatDaily } = await import('./monsters');
  const { isPointInCentralChunk } = await import('./mapGenerator');

  const world = createWorldState(20260, 'winding_river');
  const village = world.villages[0];
  world.monsters = [];

  // 1. Lobo invocado pela Gaveta Divina dentro do Chunk central (1,1)
  const spawnX = village.centerX + 180;
  const spawnY = village.centerY + 40;
  const wolfRes = summonDivineCreature(world, 'wolf', spawnX, spawnY, true);
  assert.equal(wolfRes.ok, true);
  const summonedWolf = (world.monsters ?? []).find((m) => m.species === 'wolf');
  assert.ok(summonedWolf, 'Lobo invocado deve existir');
  assert.equal(summonedWolf.isDivineSummon, true);
  assert.equal(summonedWolf.canEnterCentralChunk, true);
  assert.equal(summonedWolf.state, 'patrolling');
  assert.equal(summonedWolf.stateTimer, 0);
  assert.equal(canMonsterEnterCentralChunk(summonedWolf, world), true);

  // Avança simulação: lobo deve se mover ativamente e aldeões saudáveis devem defender a vila
  for (let i = 0; i < 16; i++) {
    stepWorld(world, 0.05);
  }
  const movedDist = Math.hypot(summonedWolf.x - spawnX, summonedWolf.y - spawnY);
  assert.ok(movedDist > 2, `Lobo invocado não pode ficar congelado no spawn (moveu ${movedDist.toFixed(1)}px)`);
  const defenders = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.action === 'defending' && a.targetId === summonedWolf.id
  );
  assert.ok(defenders.length >= 1, 'Aldeões devem reagir e defender a vila contra monstro invocado no perímetro');

  // 2. Lich invocado dentro do Chunk central também tem permissão e seus lacaios herdam a flag
  world.monsters = [];
  world.activeBossThreat = null;
  for (const h of world.agents) {
    h.action = 'wandering';
    h.targetId = null;
  }
  const lichRes = summonDivineCreature(
    world,
    'lich',
    village.centerX + 260,
    village.centerY,
    true,
    undefined,
    undefined,
    { withMinions: true }
  );
  assert.equal(lichRes.ok, true);
  const lich = (world.monsters ?? []).find((m) => m.species === 'lich');
  assert.ok(lich);
  assert.equal(lich.canEnterCentralChunk, true);
  const minions = (world.monsters ?? []).filter((m) => m.summonedById === lich.id);
  assert.ok(minions.length >= 2);
  assert.ok(
    minions.every((m) => m.canEnterCentralChunk === true && m.state === 'patrolling'),
    'Lacaios de Lich invocado devem patrulhar livremente no chunk central'
  );

  // Explorador com targetId de chefe (boss_lich_*) ou lacaio (min_*) não deve descartar alvo no case exploring
  lich.x = village.centerX + 900;
  lich.y = village.centerY;
  minions[0].x = village.centerX + 960;
  minions[0].y = village.centerY + 40;
  for (const m of minions.slice(1)) {
    m.x = village.centerX + 980;
    m.y = village.centerY + 80;
  }
  const explorer = world.agents.find((a) => a.alive && a.species === 'human')!;
  explorer.action = 'exploring';
  explorer.personality = 'Corajoso';
  explorer.acquiredTraits = ['Veterano'];
  explorer.equipment!.weaponTier = 'iron';
  explorer.targetId = lich.id;
  explorer.x = lich.x - 260;
  explorer.y = lich.y;
  explorer.actionTimer = 25;
  explorer.needs.hunger = 10;
  explorer.needs.energy = 90;
  explorer.needs.health = 95;
  stepWorld(world, 0.05);
  assert.equal(
    explorer.targetId,
    lich.id,
    'Explorador mirando boss_lich_* não deve perder o targetId no loop de exploring'
  );
  explorer.action = 'exploring';
  explorer.targetId = minions[0].id;
  explorer.x = minions[0].x - 260;
  explorer.y = minions[0].y;
  explorer.actionTimer = 25;
  stepWorld(world, 0.05);
  assert.equal(
    explorer.targetId,
    minions[0].id,
    'Explorador mirando min_* não deve perder o targetId no loop de exploring'
  );

  // 3. Coleira natural preservada vs Lich em marcha
  const naturalWolf = {
    ...summonedWolf,
    id: 'mon_natural_border_wolf',
    isDivineSummon: false,
    canEnterCentralChunk: false,
    homeX: 2520,
    homeY: 1450,
    x: 2520,
    y: 1580,
    leashRadius: 420,
  };
  world.monsters = [naturalWolf];
  assert.equal(canMonsterEnterCentralChunk(naturalWolf, world), false);
  const preX = naturalWolf.x;
  const preY = naturalWolf.y;
  stepMonsters(world, 0.5, () => 0.5, () => {});
  assert.equal(
    isPointInCentralChunk(naturalWolf.x, naturalWolf.y),
    false,
    `Monstro natural sem canEnterCentralChunk não deve invadir Chunk central (era ${preX},${preY})`
  );

  // Lich natural ao entrar em estado 'marching' libera canEnterCentralChunk para si e seus lacaios
  const { createNewbornAgent } = await import('./villages');
  const existingNames52 = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 7) {
    const extra = createNewbornAgent(
      `agt_lich_test_${world.nextId++}`,
      village.id,
      null,
      village.centerX,
      village.centerY,
      existingNames52,
      () => 0.5
    );
    extra.lifeStage = 'adult';
    existingNames52.add(extra.name);
    world.agents.push(extra);
  }
  world.time.totalDays = 20;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.lastLichDay = -999;
  world.monsters = [];
  world.activeBossThreat = null;
  updateBossThreatDaily(world, () => 0.05);
  const spawnedThreat = (world as typeof world).activeBossThreat;
  assert.ok(spawnedThreat, 'Lich natural deve surgir no dia 20');
  const spawnedLich = world.monsters.find((m) => m.id === spawnedThreat?.bossId);
  assert.ok(spawnedLich);
  const lichHomeX = spawnedLich.homeX;
  const lichHomeY = spawnedLich.homeY;
  spawnedLich.lichSpawnedDay = world.time.totalDays - 5;
  spawnedThreat.spawnedDay = world.time.totalDays - 5;
  updateBossThreatDaily(world, () => 0.5);
  const marchedThreat = (world as typeof world).activeBossThreat;
  assert.equal(marchedThreat?.state, 'marching');
  const anchoredLich = world.monsters.find((m) => m.id === marchedThreat?.bossId);
  assert.ok(anchoredLich);
  assert.equal(anchoredLich.homeX, lichHomeX, 'v0.40.9: Lich permanece ancorado no spawn');
  assert.equal(anchoredLich.homeY, lichHomeY, 'v0.40.9: Lich permanece ancorado no spawn');
  const lichMinions = world.monsters.filter((m) => m.summonedById === anchoredLich.id);
  assert.ok(lichMinions.length >= 2, 'Lich natural deve manter lacaios marchando');
  assert.ok(
    lichMinions.every((mn) => Boolean(mn.targetVillageId) && canMonsterEnterCentralChunk(mn, world)),
    'Lacaios de Lich em marcha devem possuir targetVillageId e atravessar o chunk central'
  );
});

test('53. v0.19.7 Bloco 0: Exploração relaxada (Curioso/Corajoso/Veterano), 6 acquiredTraits e tetos econômicos', async () => {
  const { scoreProductiveActivities } = await import('./utilityAI');
  const { ensureAgentBag } = await import('./inventory');

  const world = createWorldState(19703, 'winding_river');
  const village = world.villages[0];
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  village.food = 18; // Acima de villageFoodLow (>= 14.4 para 4 vivos), mas abaixo de foodAbundant/foodCap
  village.wood = 40;

  world.structures.push(
    {
      id: 'str_h1_u53',
      kind: 'house',
      name: 'Casa 1',
      villageId: village.id,
      x: village.centerX - 110,
      y: village.centerY,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: HOUSE_CAPACITY,
      roofColor: '#B68845',
      woodTone: '#A5754B',
      variant: 0,
    },
    {
      id: 'str_h2_u53',
      kind: 'house',
      name: 'Casa 2',
      villageId: village.id,
      x: village.centerX - 210,
      y: village.centerY,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: HOUSE_CAPACITY,
      roofColor: '#B68845',
      woodTone: '#A5754B',
      variant: 1,
    },
    {
      id: 'str_stall_u53',
      kind: 'market_stall',
      name: 'Barraquinha do Mercador',
      villageId: village.id,
      x: village.centerX + 86,
      y: village.centerY,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 0,
      roofColor: '#9C5C34',
      woodTone: '#8C623D',
      variant: 0,
    }
  );

  // Reduz população para 4 adultos (abaixo do gate antigo de 6)
  world.agents = world.agents.slice(0, 4);
  for (const a of world.agents) {
    a.lifeStage = 'adult';
    a.homeId = 'str_h1_u53';
    a.needs.health = 66;
    a.needs.energy = 56;
    a.needs.hunger = 44;
    a.action = 'wandering';
    ensureAgentBag(a).travelRations = 0;
  }

  const probe = world.agents[0];
  probe.profession = 'Sobrevivente';
  probe.personality = 'Cauteloso';
  probe.acquiredTraits = [];
  assert.equal(
    scoreProductiveActivities(probe, world).exploring,
    0,
    'Cauteloso sem Veterano com 4 vivos e saúde 66 não deve explorar'
  );

  probe.personality = 'Curioso';
  assert.ok(
    scoreProductiveActivities(probe, world).exploring > 0,
    'Curioso com 4 vivos, barraquinha, saúde 66 e energia 56 deve poder explorar sem foodAbundant'
  );

  probe.personality = 'Cauteloso';
  probe.acquiredTraits = ['Veterano'];
  assert.ok(
    scoreProductiveActivities(probe, world).exploring > 0,
    'Traço Veterano também deve liberar gates relaxados de exploração'
  );

  // Comparação direta dos 6 acquiredTraits
  probe.personality = 'Corajoso';
  probe.needs.health = 95;
  probe.needs.energy = 90;
  probe.needs.hunger = 15;
  probe.acquiredTraits = [];
  const baseScores = scoreProductiveActivities(probe, world);

  probe.acquiredTraits = ['Veterano'];
  const vetScores = scoreProductiveActivities(probe, world);
  assert.ok(vetScores.exploring > baseScores.exploring, 'Veterano deve bonificar exploring');
  assert.ok(vetScores.hunting > baseScores.hunting, 'Veterano deve bonificar hunting');

  probe.acquiredTraits = ['Cicatrizado'];
  const scarScores = scoreProductiveActivities(probe, world);
  assert.ok(scarScores.hunting > baseScores.hunting, 'Cicatrizado deve bonificar hunting');

  probe.acquiredTraits = ['Traumatizado'];
  const traumaScores = scoreProductiveActivities(probe, world);
  assert.ok(traumaScores.exploring < baseScores.exploring, 'Traumatizado deve reduzir exploring');

  probe.acquiredTraits = ['Luto'];
  const griefScores = scoreProductiveActivities(probe, world);
  assert.ok(griefScores.socializing < baseScores.socializing, 'Luto deve reduzir socializing');
  assert.ok(griefScores.chopping > baseScores.chopping, 'Luto deve bonificar chopping no trabalho');

  probe.acquiredTraits = ['Devoto'];
  const devoutScores = scoreProductiveActivities(probe, world);
  assert.ok(devoutScores.socializing > baseScores.socializing, 'Devoto deve bonificar socializing');

  probe.acquiredTraits = ['Cético'];
  const skepticScores = scoreProductiveActivities(probe, world);
  assert.ok(skepticScores.exploring > baseScores.exploring, 'Cético deve bonificar exploring');

  // Tetos econômicos continuam limitando coleta e corte no máximo esperado quando não há obra cívica pendente
  world.structures.push({
    id: 'str_well_u53',
    kind: 'water_well',
    name: 'Poço de Água',
    villageId: village.id,
    x: village.centerX + 35,
    y: village.centerY + 45,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#7B746A',
    woodTone: '#8C623D',
    variant: 0,
  });
  for (const h of world.structures) {
    if (h.kind === 'house') {
      h.level = 3;
      h.targetLevel = 3;
      h.capacity = HOUSE_CAPACITY + 2;
    }
  }
  village.food = 120;
  village.wood = 60;
  probe.acquiredTraits = [];
  const capScores = scoreProductiveActivities(probe, world);
  assert.ok(capScores.foraging <= 6, `Comida no teto deve limitar foraging <= 6 (atual ${capScores.foraging})`);
  assert.ok(capScores.chopping <= 10, `Madeira no teto deve limitar chopping <= 10 (atual ${capScores.chopping})`);
});

test('54. Passo 5A: economyTable (stage 5A, âncoras), stack 8 de materiais, depósito na vila e veios Exaurido/Recarregando', async () => {
  const {
    ACTIVE_ECONOMY_STAGES,
    FORGE_RECIPES,
    PRICE_ANCHORS,
    computeRepairCost,
    getActiveForgeRecipes,
  } = await import('./economyTable');
  const {
    MATERIAL_STACK_SIZE,
    RESOURCE_STACK_SIZE,
    addMaterialToBag,
    ensureAgentBag,
    ensureVillageMaterials,
    getAgentUsedBagSlots,
  } = await import('./inventory');
  const { settleAgentDelivery } = await import('./economy');
  const { regenerateOreVeinsDaily } = await import('./monsters');

  assert.equal(ACTIVE_ECONOMY_STAGES.has('5A'), true);
  assert.equal(ACTIVE_ECONOMY_STAGES.has('5B'), true);
  assert.equal(ACTIVE_ECONOMY_STAGES.has('6A'), true);
  assert.equal(ACTIVE_ECONOMY_STAGES.has('6C'), true);
  assert.equal(PRICE_ANCHORS.rationPack, 6);
  assert.equal(PRICE_ANCHORS.campTent, 16);
  assert.equal(computeRepairCost(20), 3);

  const lv1Recipes = getActiveForgeRecipes(1);
  const lv2Recipes = getActiveForgeRecipes(2);
  assert.ok(lv1Recipes.length >= 4, 'Forja Lv.1 deve expor receitas ativas da etapa 5A');
  assert.ok(lv2Recipes.length > lv1Recipes.length, 'Forja Lv.2 deve liberar receitas T3 arcanas das etapas 5A/5B/6A/6C');
  assert.ok(
    lv2Recipes.every((r) => ACTIVE_ECONOMY_STAGES.has(r.stage)),
    'getActiveForgeRecipes deve retornar apenas receitas com stage ativo'
  );
  assert.ok(
    FORGE_RECIPES.some((r) => r.stage === '6A') && FORGE_RECIPES.some((r) => r.stage === '6C'),
    'Catálogo deve manter receitas 6A e 6C catalogadas com stage flag'
  );

  // Preserva stack 4 para recursos base e usa stack 8 para materiais do bioma
  assert.equal(RESOURCE_STACK_SIZE, 4);
  assert.equal(MATERIAL_STACK_SIZE, 8);

  const world = createWorldState(540540);
  const village = world.villages[0];
  const agent = world.agents.find((a) => a.species === 'human' && a.alive)!;
  agent.stats.vig = 6; // 6 + 2 = 8 slots
  agent.carryingFood = 0;
  agent.carryingWood = 0;
  agent.carryingPelts = 0;
  ensureAgentBag(agent);

  const added8 = addMaterialToBag(agent, 'ironOre', 8);
  assert.equal(added8, 8, '8 unidades de ironOre devem caber em 1 único slot de material');
  assert.equal(getAgentUsedBagSlots(agent), 1, '8 materiais do mesmo tipo devem ocupar exatamente 1 slot');

  const added1More = addMaterialToBag(agent, 'ironOre', 1);
  assert.equal(added1More, 1);
  assert.equal(getAgentUsedBagSlots(agent), 2, '9ª unidade de ironOre deve abrir o 2º slot (stack 8)');

  // Entrega na fogueira deposita materiais automaticamente em village.materials
  const matsBefore = ensureVillageMaterials(village).ironOre;
  settleAgentDelivery(agent, village, undefined, world, () => 0.4);
  assert.equal(ensureVillageMaterials(village).ironOre, matsBefore + 9);
  assert.equal(ensureAgentBag(agent).materials?.ironOre ?? 0, 0);

  // Veios de minério periféricos: exaurem sem sumir e regeneram após 12–18 dias
  const ironVeins = world.resources.filter((r) => r.kind === 'ore_vein_iron');
  const arcaneVeins = world.resources.filter((r) => r.kind === 'ore_vein_arcane');
  assert.ok(ironVeins.length >= 2, `Esperava veios de ferro periféricos (atual ${ironVeins.length})`);
  assert.ok(arcaneVeins.length >= 1, `Esperava veios arcanos periféricos (atual ${arcaneVeins.length})`);

  const vein = ironVeins[0];
  vein.amount = 0;
  vein.depletedUntilDay = world.time.totalDays + 14;
  assert.equal(regenerateOreVeinsDaily(world), 0, 'Não deve regenerar antes do dia previsto');
  assert.equal(vein.amount, 0);

  world.time.totalDays += 14;
  const restored = regenerateOreVeinsDaily(world);
  assert.ok(restored >= 1, 'Veio exaurido deve recarregar ao atingir depletedUntilDay');
  assert.equal(vein.amount, vein.maxAmount);
  assert.equal(vein.depletedUntilDay, undefined);
});

test('55. Passo 5A: Forja em 2 níveis, profissão Ferreiro (+ sucessão), assinatura, reciclagem (> 4 Comuns) e conserto 15%', async () => {
  const {
    craftItemAtForge,
    recycleExcessMarketItems,
    tryRepairEquipmentAtForge,
  } = await import('./economy');
  const { getAvailableProfessions, updateVillageProfessions } = await import('./professions');
  const { addVillageMaterial, ensureVillageMaterials } = await import('./inventory');

  const world = createWorldState(550550);
  const village = world.villages[0];
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  village.wood = 40;
  village.food = 80;

  // População de 9 adultos para liberar Ferreiro (>= 8)
  const baseAgent = world.agents.find((a) => a.species === 'human' && a.alive)!;
  while (world.agents.filter((a) => a.species === 'human' && a.alive).length < 9) {
    const clone = structuredClone(baseAgent);
    clone.id = `ag_${world.nextId++}`;
    clone.name = `Aldeão ${world.nextId}`;
    clone.profession = 'Sobrevivente';
    clone.lifeStage = 'adult';
    clone.age = 16;
    clone.stats = { vig: 7, agi: 6, ast: 7, cor: 6 };
    world.agents.push(clone);
  }
  const humans = world.agents.filter((a) => a.species === 'human' && a.alive);
  for (const h of humans) {
    h.lifeStage = 'adult';
    h.age = 16;
    h.profession = 'Sobrevivente';
  }

  // Sem Forja pronta, Ferreiro não aparece disponível
  assert.equal(
    getAvailableProfessions(humans[0], world).includes('Ferreiro'),
    false,
    'Ferreiro não deve estar disponível sem Forja concluída'
  );

  // Adiciona Barraca e Forja Lv.1 prontas
  const stall: Structure = {
    id: 'str_stall_55',
    kind: 'market_stall',
    name: 'Barraquinha do Mercador',
    villageId: village.id,
    x: village.centerX + 90,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#9C5C34',
    woodTone: '#8C623D',
    variant: 0,
    stallCoins: 60,
    stallCraftedItems: [],
  };
  const forge: Structure = {
    id: 'str_forge_55',
    kind: 'blacksmith_forge',
    name: 'Forja da Aldeia',
    villageId: village.id,
    x: village.centerX - 95,
    y: village.centerY + 12,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#695C52',
    woodTone: '#7B5436',
    variant: 0,
  };
  world.structures.push(stall, forge);

  assert.equal(
    getAvailableProfessions(humans[0], world).includes('Ferreiro'),
    true,
    'Forja Lv.1 concluída + pop >= 8 deve destravar Ferreiro'
  );

  // Promoção automática do Ferreiro + sucessão automática ao falecer
  updateVillageProfessions(world, () => 0.35);
  const firstSmith = world.agents.find(
    (a) => a.species === 'human' && a.alive && a.profession === 'Ferreiro'
  );
  assert.ok(firstSmith, 'updateVillageProfessions deve promover exatamente 1 Ferreiro');
  assert.equal(
    world.agents.filter((a) => a.species === 'human' && a.alive && a.profession === 'Ferreiro').length,
    1
  );

  firstSmith.alive = false;
  updateVillageProfessions(world, () => 0.35);
  const successorSmith = world.agents.find(
    (a) => a.species === 'human' && a.alive && a.profession === 'Ferreiro'
  );
  assert.ok(successorSmith && successorSmith.id !== firstSmith.id, 'Outro adulto deve suceder automaticamente como Ferreiro');

  // Forja Lv.1 consome materiais, assina "Forjado por [Nome]" e deposita na vitrine da Barraca
  addVillageMaterial(village, 'ironOre', 16);
  addVillageMaterial(village, 'stone', 8);
  addVillageMaterial(village, 'hardwood', 6);
  addVillageMaterial(village, 'fiber', 6);

  const craftedLv1 = craftItemAtForge(successorSmith, forge, village, stall, world, () => 0.92);
  assert.ok(craftedLv1, 'Ferreiro deve forjar item na Forja Lv.1');
  assert.equal(craftedLv1.craftedByName, successorSmith.name);
  assert.equal(craftedLv1.rarity, 'Comum');
  assert.equal(stall.stallCraftedItems?.some((c) => c.id === craftedLv1.id), true);

  // Reciclagem de excedente (> 4 cópias Comuns) devolve materiais ao estoque da aldeia
  for (let i = 0; i < 5; i++) {
    stall.stallCraftedItems!.push({
      ...craftedLv1,
      id: `craft_copy_${i}`,
      rarity: 'Comum',
    });
  }
  const oreBeforeRecycle = ensureVillageMaterials(village).ironOre;
  const recycled = recycleExcessMarketItems(stall, village);
  assert.ok(recycled.recycledCount >= 2, 'Deve reciclar cópias Comuns além do limite de 4');
  assert.ok(recycled.returnedMaterials >= 2, 'Reciclagem deve devolver materiais');
  assert.ok(
    ensureVillageMaterials(village).ironOre > oreBeforeRecycle ||
      ensureVillageMaterials(village).stone > 0,
    'Materiais reciclados devem voltar para village.materials'
  );
  assert.equal(
    stall.stallCraftedItems!.filter((c) => c.rarity === 'Comum').length,
    4,
    'Devem restar no máximo 4 cópias Comuns na vitrine após reciclagem'
  );

  // Upgrade para Forja Lv.2 destrava receitas arcanas/lendárias
  forge.level = 2;
  forge.targetLevel = 2;
  forge.name = 'Forja Rúnica';
  addVillageMaterial(village, 'ironOre', 10);
  addVillageMaterial(village, 'granite', 6);
  addVillageMaterial(village, 'arcaneCrystal', 6);
  addVillageMaterial(village, 'monsterPart', 4);
  world.macroDirector = {
    enabled: true,
    lastEvaluatedDay: world.time.totalDays,
    activeDirective: {
      focusGoal: 'fortify',
      economyFocus: 'forge',
      craftPriority: 'legendary',
      riskAppetiteDelta: 0.1,
      expiresDay: world.time.totalDays + 5,
    },
  };
  const craftedLv2 = craftItemAtForge(successorSmith, forge, village, stall, world, () => 0.01);
  assert.ok(craftedLv2, 'Forja Lv.2 deve forjar receita T3 arcana/lendária');
  assert.equal(craftedLv2.rarity, 'Lendário');
  assert.equal(craftedLv2.craftedByName, successorSmith.name);

  // Conserto a 15% do valor base quando durabilidade < 50%
  const warrior = humans.find((h) => h.alive && h.id !== successorSmith.id)!;
  warrior.coins = 25;
  warrior.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    armorTier: 'iron',
    hasShield: false,
    specialItem: null,
    weaponDurability: 30,
    weaponMaxDurability: 100,
    armorDurability: 90,
    armorMaxDurability: 100,
  };
  const rep = tryRepairEquipmentAtForge(warrior, forge, stall, world);
  assert.equal(rep.repaired, true, 'Equipamento abaixo de 50% deve ser consertado na Forja');
  assert.equal(rep.cost, 3, 'Conserto de arma de ferro (base 22 * 15%) deve custar 3 moedas');
  assert.equal(warrior.equipment.weaponDurability, 100);
  assert.equal(warrior.coins, 22);
});

test('56. Passo 5A: trava canEquip (zero loop na barraca), assinatura ao equipar e teto saudável de CA (<= 16)', async () => {
  const {
    canEquip,
    computeAgentArmorClass,
    computeAgentMaxHp,
    formatEquipRequirements,
    getAgentColdResist,
    getAgentDamageReduction,
  } = await import('./combat');
  const { tryAutonomousGearUpgrade } = await import('./economy');
  const { PRICE_ANCHORS } = await import('./economyTable');

  const world = createWorldState(560560);
  const village = world.villages[0];
  const agent = world.agents.find((a) => a.species === 'human' && a.alive)!;
  agent.lifeStage = 'adult';
  agent.coins = 120;
  agent.stats = { vig: 4, agi: 4, ast: 4, cor: 4 };
  agent.equipment = {
    weaponKind: 'spear',
    weaponTier: 'wood',
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };

  const legendaryBlade = {
    id: 'craft_leg_56',
    recipeId: 'forge_sunblade',
    name: 'Lâmina Solar Magistral',
    slot: 'weapon' as const,
    weaponKind: 'sword' as const,
    tier: 'iron' as const,
    rarity: 'Lendário' as const,
    craftedByName: 'Breno',
    durability: 210,
    maxDurability: 210,
    baseValue: 44,
    price: 70,
    bonuses: { attackBonus: 4, damageBonus: 5 },
    requirements: { vig: 7, cor: 6 },
    specialEffect: 'fire_damage' as const,
  };

  const failCheck = canEquip(agent, legendaryBlade);
  assert.equal(failCheck.ok, false, 'Aldeão com VIG 4 / COR 4 não pode equipar Lâmina Solar (VIG 7 / COR 6)');
  assert.equal(formatEquipRequirements(legendaryBlade.requirements), 'Req: VIG 7 · COR 6');

  // Trava na Barraca: agente incompatível ignora item sem comprar nem entrar em loop
  const stall: Structure = {
    id: 'str_stall_56',
    kind: 'market_stall',
    name: 'Barraquinha do Mercador',
    villageId: village.id,
    x: village.centerX + 80,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#9C5C34',
    woodTone: '#8C623D',
    variant: 0,
    stallCoins: 30,
    stallGearStock: 0,
    stallGearInventory: { stoneWeapons: 0, ironWeapons: 0, woodArmor: 0, stoneArmor: 0, ironArmor: 0, shields: 0 },
    stallCraftedItems: [legendaryBlade],
  };

  const blockedBuy = tryAutonomousGearUpgrade(agent, stall, world, () => 0.4);
  assert.equal(blockedBuy.upgraded, false, 'Agente sem requisitos não deve comprar item incompatível');
  assert.equal(stall.stallCraftedItems!.length, 1, 'Item incompatível deve permanecer na vitrine');

  // Quando atinge VIG 7 e COR 6, compra e equipa normalmente preservando assinatura
  agent.stats.vig = 7;
  agent.stats.cor = 6;
  const okBuy = tryAutonomousGearUpgrade(agent, stall, world, () => 0.4);
  assert.equal(okBuy.upgraded, true, 'Agente qualificado deve comprar e equipar a Lâmina Solar');
  assert.equal(agent.equipment.weaponName, 'Lâmina Solar Magistral');
  assert.equal(agent.equipment.weaponCraftedBy, 'Breno');
  assert.equal(agent.equipment.weaponRarity, 'Lendário');
  assert.equal(stall.stallCraftedItems!.length, 0);

  // Teto saudável de CA (<= 16) preservando fórmula base Comum e valorizando HP/DR/Frio
  agent.stats = { vig: 10, agi: 10, ast: 6, cor: 6 };
  agent.equipment.armorTier = 'iron';
  agent.equipment.hasShield = true;
  agent.equipment.weaponKind = 'sword';
  agent.equipment.armorRarity = 'Comum';
  agent.equipment.armorBonuses = undefined;
  const commonAc = computeAgentArmorClass(agent);
  assert.equal(commonAc, 10 + 5 + 3 + 2, 'Fórmula base Comum (10 + AGI_mod + 3 + 2) deve permanecer preservada para compatibilidade');

  // Bônus extras de raridade em armadura/escudo respeitam teto <= 16 quando base < 16 e priorizam HP/DR/Frio
  agent.stats.agi = 4; // mod +2 -> base com ferro + escudo = 10 + 2 + 3 + 2 = 17, sem somar AC extra
  agent.equipment.armorRarity = 'Lendário';
  agent.equipment.armorBonuses = { armorClassBonus: 3, maxHpBonus: 16, damageReduction: 2, coldResist: 0.65 };
  const cappedAc = computeAgentArmorClass(agent);
  assert.equal(
    cappedAc,
    17,
    'Bônus extra de raridade nunca deve inflar a CA acima do base quando já >= 16'
  );
  agent.stats.agi = 2; // mod +1 -> base 10 + 1 + 3 + 0 (sem escudo) = 14
  agent.equipment.hasShield = false;
  const cappedWithBonus = computeAgentArmorClass(agent);
  assert.equal(
    cappedWithBonus,
    PRICE_ANCHORS.humanArmorClassSoftCap,
    'Bônus extra de CA de raridade deve respeitar o teto <= 16'
  );
  assert.ok(computeAgentMaxHp(agent) > 40, 'Armadura Lendária deve contribuir com +maxHp');
  assert.equal(getAgentDamageReduction(agent), 2);
  assert.equal(getAgentColdResist(agent), 0.65);
});

test('57. Passo 5A: LootPouch físico (drop ao abater monstro, coleta atômica, canEquip, teto <= 28 e expiração 2-3 dias)', async () => {
  const {
    MAX_GLOBAL_LOOT_POUCHES,
    claimLootPouch,
    cleanupExpiredLootPouchesDaily,
    createMonsterEntity,
    resolveAgentAttackMonster,
    spawnLootPouch,
  } = await import('./monsters');
  const { ensureAgentBag } = await import('./inventory');

  const world = createWorldState(570570);
  const hero = world.agents.find((a) => a.species === 'human' && a.alive)!;
  const ally = world.agents.find((a) => a.species === 'human' && a.alive && a.id !== hero.id)!;
  hero.stats = { vig: 4, agi: 4, ast: 4, cor: 4 };
  hero.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    armorTier: 'wood',
    hasShield: false,
    specialItem: null,
  };
  world.lootPouches = [];

  // Abater monstro dropa saquinho físico em world.lootPouches
  const skel = createMonsterEntity('mon_test_57', 'skeleton', hero.x + 18, hero.y, null, () => 0.5);
  skel.hp = 1;
  world.monsters = world.monsters ?? [];
  world.monsters.push(skel);
  resolveAgentAttackMonster(hero, skel, 'sword', world, () => 0.99);
  assert.ok(skel.hp <= 0, 'Golpe crítico/alto deve abater esqueleto com 1 HP');
  assert.ok(
    (world.lootPouches?.length ?? 0) >= 1,
    'Abater monstro deve gerar um LootPouch físico em world.lootPouches'
  );

  // Coleta atômica + respeito a canEquip (item incompatível vai para spareCraftedItem, nunca equipa ilegalmente)
  const heavyItem = {
    id: 'craft_heavy_57',
    recipeId: 'forge_arcane_plate',
    name: 'Armadura Rúnica Magistral',
    slot: 'armor' as const,
    tier: 'iron' as const,
    rarity: 'Lendário' as const,
    craftedByName: 'Forja Antiga',
    durability: 210,
    maxDurability: 210,
    baseValue: 42,
    price: 130,
    bonuses: { maxHpBonus: 16, damageReduction: 3 },
    requirements: { vig: 8, ast: 7 },
  };
  const bossPouch = spawnLootPouch(world, {
    x: hero.x + 10,
    y: hero.y + 6,
    coins: 15,
    materials: { arcaneCrystal: 2 },
    craftedItem: heavyItem,
    rarity: 'Lendário',
    isHighRarity: true,
    expireDays: 2,
  });
  const coinsBefore = hero.coins;
  assert.equal(claimLootPouch(world, hero, bossPouch), true, 'Primeira coleta deve ter sucesso');
  assert.equal(bossPouch.claimed, true);
  assert.equal(claimLootPouch(world, ally, bossPouch), false, 'Segunda coleta atômica deve retornar false');
  assert.equal(hero.coins, coinsBefore + 15);
  assert.equal(ensureAgentBag(hero).materials?.arcaneCrystal, 2);
  assert.equal(hero.equipment.armorTier, 'wood', 'Hero com VIG 4 não deve equipar Armadura Rúnica ilegalmente');
  assert.equal(ensureAgentBag(hero).spareCraftedItem?.id, heavyItem.id, 'Item incompatível deve ser guardado como spareCraftedItem');

  // Teto global (<= 28) e expiração diária (2–3 dias)
  world.lootPouches = [];
  for (let i = 0; i < MAX_GLOBAL_LOOT_POUCHES + 6; i++) {
    spawnLootPouch(world, {
      x: 3600 + i * 5,
      y: 2400,
      coins: 3,
      rarity: i === MAX_GLOBAL_LOOT_POUCHES + 5 ? 'Lendário' : 'Comum',
      isHighRarity: i === MAX_GLOBAL_LOOT_POUCHES + 5,
      expireDays: 2,
    });
  }
  assert.equal(
    world.lootPouches.length,
    MAX_GLOBAL_LOOT_POUCHES,
    'world.lootPouches deve respeitar teto global de 28 saquinhos'
  );
  assert.ok(
    world.lootPouches.some((p) => p.isHighRarity),
    'Teto global deve priorizar retenção de saquinhos de alta raridade'
  );

  world.time.totalDays += 3;
  const expired = cleanupExpiredLootPouchesDaily(world);
  assert.equal(expired, MAX_GLOBAL_LOOT_POUCHES, 'Saquinhos com TTL de 2 dias devem expirar após 3 dias');
  assert.equal(world.lootPouches.length, 0);
});

test('58. Passo 5A: D&D 5e Vantagem/Desvantagem (2d20), Descanso Curto (1 Ração -> ~30% HP), Sub-stepping e Migração de Save', async () => {
  const { resolveAttackRoll } = await import('./combat');
  const { ensureAgentBag } = await import('./inventory');
  const { MAX_SIM_SUBSTEP } = await import('./engine');
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');

  // 1. Vantagem/Desvantagem 2d20 determinístico (rng retorna 0.1 -> d20=3 e depois 0.85 -> d20=18)
  const makeSeqRng = (vals: number[]) => {
    let idx = 0;
    return () => vals[idx++ % vals.length];
  };
  const adv = resolveAttackRoll(
    { attackBonus: 2, damageDie: 6, damageBonus: 1, targetAc: 15, advantage: 'advantage' },
    makeSeqRng([0.1, 0.85, 0.5])
  );
  assert.equal(adv.d20, 18, 'Vantagem deve escolher o maior dos 2d20 (18 > 3)');
  assert.equal(adv.outcome, 'hit');
  assert.equal(adv.advantageUsed, 'advantage');

  const disadv = resolveAttackRoll(
    { attackBonus: 2, damageDie: 6, damageBonus: 1, targetAc: 15, advantage: 'disadvantage' },
    makeSeqRng([0.85, 0.1, 0.5])
  );
  assert.equal(disadv.d20, 3, 'Desvantagem deve escolher o menor dos 2d20 (3 < 18)');
  assert.equal(disadv.outcome, 'miss');
  assert.equal(disadv.advantageUsed, 'disadvantage');

  // 2. Descanso Curto (Short Rest) em expedição fora do chunk central: 1 ração -> ~30% HP
  const world = createWorldState(580580);
  world.monsters = [];
  const explorer = world.agents.find((a) => a.species === 'human' && a.alive)!;
  explorer.x = 600; // Chunk (0,0), fora do Chunk Central (1,1)
  explorer.y = 600;
  explorer.action = 'exploring';
  explorer.targetPos = { x: 800, y: 600 };
  explorer.maxHp = 40;
  explorer.hp = 20;
  explorer.needs.health = 50; // Entre HUNTER_RETREAT_HEALTH_PCT (38) e 60
  explorer.needs.hunger = 25;
  explorer.needs.energy = 60;
  explorer.shortRestTimer = 0;
  ensureAgentBag(explorer).travelRations = 2;

  setSimulationSpeed(world, 1);
  stepWorld(world, 0.05);
  assert.equal(ensureAgentBag(explorer).travelRations, 1, 'Descanso curto deve consumir 1 ração de viagem');
  assert.ok(explorer.hp >= 30, `Descanso curto deve curar ~30% do HP (hp atual ${explorer.hp}/40)`);
  assert.ok((explorer.shortRestTimer ?? 0) > 0, 'Descanso curto deve ativar breve pausa de recuperação');

  // 3. Sub-stepping seguro em 5x (MAX_SIM_SUBSTEP = 0.085)
  assert.equal(MAX_SIM_SUBSTEP, 0.085);
  setSimulationSpeed(world, 5);
  stepWorld(world, 0.05); // simDt = 0.25 -> 3 substeps de <= 0.085
  assert.ok(Number.isFinite(explorer.x) && Number.isFinite(explorer.y), 'Sub-stepping 5x deve manter coordenadas válidas');

  // 4. Migração defensiva de save legado sem materials/lootPouches/stallCraftedItems + round-trip com Forja
  const village = world.villages[0];
  world.structures.push({
    id: 'str_forge_58',
    kind: 'blacksmith_forge',
    name: 'Forja Rúnica',
    villageId: village.id,
    x: village.centerX - 80,
    y: village.centerY + 20,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 0,
    roofColor: '#695C52',
    woodTone: '#7B5436',
    variant: 0,
  });
  const serialized = serializeWorldSave(world);
  const parsedObj = JSON.parse(serialized.json) as { world: Record<string, unknown> };
  delete parsedObj.world.lootPouches;
  const rawVillages = parsedObj.world.villages as Array<Record<string, unknown>>;
  delete rawVillages[0].materials;
  const rawAgents = parsedObj.world.agents as Array<Record<string, unknown>>;
  if (rawAgents[0] && typeof rawAgents[0].bag === 'object' && rawAgents[0].bag !== null) {
    delete (rawAgents[0].bag as Record<string, unknown>).materials;
  }

  const migrated = parseWorldSaveJson(JSON.stringify(parsedObj));
  assert.equal(migrated.ok, true, 'Save legado sem campos 5A deve hidratar sem erros');
  if (migrated.ok) {
    const restoredWorld = migrated.envelope.world;
    assert.equal(migrated.migrated, true, 'Deve sinalizar migração ao preencher campos ausentes');
    assert.ok(Array.isArray(restoredWorld.lootPouches));
    assert.ok(restoredWorld.villages[0].materials !== undefined);
    assert.equal(restoredWorld.villages[0].materials?.ironOre ?? 0, 0);
    assert.ok(restoredWorld.agents[0].bag?.materials !== undefined);
    const restoredForge = restoredWorld.structures.find((s) => s.kind === 'blacksmith_forge');
    assert.ok(restoredForge && restoredForge.level === 2, 'Forja Lv.2 deve ser preservada no round-trip do save');
  }
});

test('59. Passo 5B: Guilda Lv.1 -> Salão Lv.2 in-place, Mural, Party (2-3) e Recuo Coletivo', async () => {
  const {
    GUILD_LV1_MIN_POPULATION,
    GUILD_LV1_WOOD_COST,
    GUILD_LV2_MIN_POPULATION,
    GUILD_LV2_WOOD_COST,
    formAdventurerParty,
    refreshGuildQuestBoard,
    shouldPartyRetreatCollectively,
    syncVillageGuildMembership,
  } = await import('./guild');
  const { ensureAgentBag } = await import('./inventory');
  const { createNewbornAgent } = await import('./villages');

  const world = createWorldState(590590);
  const village = world.villages[0];
  world.discoveries.shelter = true;
  world.discoveries.tools = true;
  village.wood = 200;

  // Popula até >= GUILD_LV2_MIN_POPULATION adultos saudáveis
  const names = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < GUILD_LV2_MIN_POPULATION) {
    const newcomer = createNewbornAgent(
      `ag_g_${world.nextId++}`,
      village.id,
      null,
      village.centerX,
      village.centerY,
      names,
      () => 0.5
    );
    newcomer.lifeStage = 'adult';
    newcomer.needs = { hunger: 15, energy: 90, health: 95 };
    names.add(newcomer.name);
    world.agents.push(newcomer);
  }

  assert.ok(GUILD_LV1_WOOD_COST > 0 && GUILD_LV2_WOOD_COST >= GUILD_LV1_WOOD_COST);
  assert.ok(GUILD_LV1_MIN_POPULATION >= 8 && GUILD_LV2_MIN_POPULATION >= GUILD_LV1_MIN_POPULATION);

  // Guilda Lv.1 pronta
  const guild: Structure = {
    id: 'str_guild_59',
    kind: 'adventurer_guild',
    name: 'Guilda dos Aventureiros',
    villageId: village.id,
    x: village.centerX + 120,
    y: village.centerY - 40,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#4A5F7F',
    woodTone: '#7B5436',
    variant: 0,
    guildVault: [],
    guildVaultRelics: [],
  };
  world.structures.push(guild);

  syncVillageGuildMembership(world);
  const members = world.agents.filter((a) => a.alive && a.species === 'human' && a.guildMember);
  assert.ok(members.length >= 1, 'Guilda deve registrar membros elegíveis com classe e rank');
  assert.ok(members[0].guildClass && members[0].guildRank);

  // Mural gera contratos e forma party de 2 membros no Lv.1
  const questsLv1 = refreshGuildQuestBoard(world, () => 0.25);
  assert.ok(questsLv1.length >= 1, 'Mural da Guilda Lv.1 deve gerar contratos');

  const party1 = formAdventurerParty(world, () => 0.25);
  assert.ok(party1, 'Guilda Lv.1 deve formar uma party ativa');
  assert.ok(
    party1!.memberIds.length >= 2 && party1!.memberIds.length <= 4,
    'Guilda Lv.1 deve formar esquadrão de 2 a 4 membros conforme missão e disponibilidade'
  );
  assert.ok(party1!.maxDays >= 2 && party1!.maxDays <= 3, 'Prazo máximo deve ficar entre 2 e 3 dias');

  // Recuo coletivo por baixa vitalidade (< 35%), sem rações e por prazo atingido
  const halfParty1 = Math.ceil(party1!.memberIds.length * 0.5);
  const party1Agents = party1!.memberIds.map((id) => world.agents.find((a) => a.id === id)!);
  for (let idx = 0; idx < halfParty1; idx++) {
    party1Agents[idx].needs.health = 30;
  }
  assert.equal(shouldPartyRetreatCollectively(party1!, world).retreat, true, 'HP < 35% dispara recuo coletivo');

  for (let idx = 0; idx < halfParty1; idx++) {
    party1Agents[idx].needs.health = 50;
    party1Agents[idx].x = village.centerX + 900;
    ensureAgentBag(party1Agents[idx]).travelRations = 0;
  }
  assert.equal(shouldPartyRetreatCollectively(party1!, world).retreat, true, 'Sem rações em expedição dispara recuo coletivo');

  for (const ag of party1Agents) {
    ag.x = village.centerX;
    ag.needs.health = 90;
  }
  world.time.totalDays = party1!.startedDay + party1!.maxDays;
  assert.equal(shouldPartyRetreatCollectively(party1!, world).retreat, true, 'Prazo máximo dispara recuo coletivo');

  // Upgrade in-place para Salão da Guilda (Lv.2) permite 2ª party simultânea (2 a 4 membros)
  guild.level = 2;
  guild.targetLevel = 2;
  guild.name = 'Salão da Guilda';
  world.time.totalDays += 1;
  const party2 = formAdventurerParty(world, () => 0.25);
  assert.ok(party2, 'Salão da Guilda Lv.2 deve permitir 2ª party simultânea');
  assert.ok(
    party2!.memberIds.length >= 2 && party2!.memberIds.length <= 4,
    'Salão da Guilda Lv.2 com elenco disponível deve formar esquadrão de 2 a 4 membros'
  );
  assert.equal(world.structures.filter((s) => s.kind === 'adventurer_guild').length, 1, 'Upgrade ocorre in-place no mesmo lote');
});

test('60. Passo 5B: Inconsciente (Kenshi), Death Saves D&D 5e, Golpe Letal de Chefe, Toughness e Resgate', async () => {
  const {
    applyHitToUnconsciousAgent,
    enterUnconsciousState,
    grantToughnessAndSurvivalTraits,
    isMassiveBossLethalHit,
    recoverFromUnconscious,
    stepUnconsciousAgent,
  } = await import('./combat');
  const { stepAdventurerParties } = await import('./guild');
  const { createNewbornAgent } = await import('./villages');

  const world = createWorldState(600600);
  const village = world.villages[0];
  const names = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 8) {
    const extra = createNewbornAgent(
      `ag_ds_${world.nextId++}`,
      village.id,
      null,
      village.centerX,
      village.centerY,
      names,
      () => 0.4
    );
    extra.lifeStage = 'adult';
    names.add(extra.name);
    world.agents.push(extra);
  }

  const hero = world.agents.find((a) => a.species === 'human' && a.alive)!;
  const medic = world.agents.find((a) => a.species === 'human' && a.alive && a.id !== hero.id)!;
  medic.guildClass = 'Clérigo';
  hero.stats = { vig: 4, agi: 4, ast: 4, cor: 4 };
  hero.maxHp = 24;
  hero.hp = 24;

  // 1. Dano massivo de Chefe mata direto; dano normal derruba em Inconsciente
  assert.equal(isMassiveBossLethalHit(hero, 22, true), true, 'Golpe massivo de Chefe deve ser letal');
  assert.equal(isMassiveBossLethalHit(hero, 22, false), false, 'Criatura comum não aplica morte instantânea por golpe massivo');

  enterUnconsciousState(hero, world, 'Lobo Alfa');
  assert.equal(hero.alive, true);
  assert.equal(hero.unconscious, true);
  assert.equal(hero.action, 'unconscious');
  assert.equal(hero.deathSaves?.successes, 0);
  assert.equal(hero.deathSaves?.failures, 0);

  // 2. 3 sucessos em Death Saves estabilizam
  hero.deathSaves!.rollTimer = 0.01;
  assert.equal(stepUnconsciousAgent(hero, 0.1, world, () => 0.6), 'none');
  hero.deathSaves!.rollTimer = 0.01;
  assert.equal(stepUnconsciousAgent(hero, 0.1, world, () => 0.6), 'none');
  hero.deathSaves!.rollTimer = 0.01;
  assert.equal(stepUnconsciousAgent(hero, 0.1, world, () => 0.6), 'stabilized');
  assert.equal(hero.deathSaves!.stable, true);

  // 3. Golpe em corpo inconsciente aplica 1 falha (2 se crítico) até 3 falhas fatais
  assert.equal(applyHitToUnconsciousAgent(hero, true, world), false); // 2 falhas
  assert.equal(hero.deathSaves!.failures, 2);
  assert.equal(applyHitToUnconsciousAgent(hero, false, world), true); // 3 falhas -> letal

  // 4. Recuperação concede XP de Toughness (+VIG/COR) e traços
  const vigBefore = hero.stats.vig;
  recoverFromUnconscious(hero, world, () => 0.1, medic.name);
  assert.equal(hero.unconscious, false);
  assert.ok(hero.hp > 0);
  grantToughnessAndSurvivalTraits(hero, world, () => 0.1, 40);
  assert.ok(hero.stats.vig > vigBefore, 'Superar queda deve elevar VIG/COR via Toughness');
  assert.ok(hero.acquiredTraits.includes('Cicatrizado'), 'Recuperação crítica pode despertar traço Cicatrizado');

  // 5. Companheiro de party estabiliza em campo e traz de volta à aldeia
  enterUnconsciousState(hero, world, 'Troll');
  hero.x = village.centerX + 5;
  hero.y = village.centerY + 5;
  medic.x = village.centerX + 18;
  medic.y = village.centerY + 5;
  world.adventurerParties = [
    {
      id: 'party_rescue_60',
      leaderId: medic.id,
      memberIds: [medic.id, hero.id],
      questId: null,
      state: 'executing',
      targetX: village.centerX + 500,
      targetY: village.centerY,
      startedDay: world.time.totalDays,
      maxDays: 2,
      carryingUnconsciousId: null,
    },
  ];
  stepAdventurerParties(world, 0.2, () => 0.5);
  assert.equal(hero.unconscious, false, 'Party perto da aldeia deve retornar e recuperar aliado inconsciente');
  assert.equal(world.adventurerParties.length, 0);
});

test('61. Passo 5B: Goblins Parte 1 (Jaula goblin_cage, Ritual Xamã, Saque de LootPouch, Captura, Resgate e Expiração 5d)', async () => {
  const {
    getAliveCampGoblins,
    resolveAgentVsAgentAttack,
    stepGoblinWorld,
    updateGoblinCampsDaily,
  } = await import('./goblins');
  const { refreshGuildQuestBoard, stepAdventurerParties } = await import('./guild');
  const { spawnLootPouch } = await import('./monsters');
  const { createNewbornAgent } = await import('./villages');

  const world = createWorldState(610610, 'winding_river');
  const village = world.villages[0];
  const camp = world.goblinCamps![0];

  // 1. Cada acampamento possui uma jaula goblin_cage vazia
  const cage = world.structures.find(
    (s) => s.kind === 'goblin_cage' && s.villageId === camp.id
  );
  assert.ok(cage, 'Acampamento Goblin deve inicializar com 1 goblin_cage');
  assert.equal(cage!.captiveAgentId ?? null, null);

  // 2. Xamã realiza ritual diante do totem aplicando goblinRitualBuffUntilDay
  const goblins = getAliveCampGoblins(world, camp.id);
  const shaman = goblins.find((g) => g.goblinRole === 'shaman')!;
  const warrior = goblins.find((g) => g.goblinRole === 'warrior')!;
  const scavenger = goblins.find((g) => g.goblinRole === 'scavenger')!;
  const totem = world.structures.find((s) => s.kind === 'goblin_totem' && s.villageId === camp.id)!;

  shaman.x = totem.x;
  shaman.y = totem.y + 18;
  shaman.actionTimer = 2.15;
  shaman.goblinRitualBuffUntilDay = -1;
  warrior.goblinRitualBuffUntilDay = -1;
  world.time.dayProgress = 0.45;
  stepGoblinWorld(world, 0.2, () => 0.5);
  assert.ok(
    (warrior.goblinRitualBuffUntilDay ?? -1) >= world.time.totalDays,
    'Ritual do Xamã deve conceder bênção temporária ao bando'
  );

  // 3. Catador saqueia LootPouch abandonado (sem tocar em neverExpires)
  const pouch = spawnLootPouch(world, {
    x: camp.centerX + 20,
    y: camp.centerY,
    coins: 18,
    dungeonLoot: 2,
    expireDays: 2,
  });
  scavenger.x = pouch.x + 8;
  scavenger.y = pouch.y;
  scavenger.carryingFood = 0;
  scavenger.carryingWood = 0;
  const plunderBefore = camp.plunder;
  stepGoblinWorld(world, 0.2, () => 0.5);
  assert.ok(camp.plunder > plunderBefore, 'Catador goblin deve saquear LootPouch abandonado para o acampamento');

  // 4. Captura de mulher adulta periférica na jaula e geração de contrato de resgate
  const names = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 8) {
    const extra = createNewbornAgent(
      `ag_cap_${world.nextId++}`,
      village.id,
      null,
      village.centerX,
      village.centerY,
      names,
      () => 0.5
    );
    extra.lifeStage = 'adult';
    names.add(extra.name);
    world.agents.push(extra);
  }
  const strayWoman = world.agents.find(
    (a) => a.alive && a.species === 'human' && a.gender === 'female' && a.lifeStage === 'adult'
  )!;
  strayWoman.x = camp.centerX + 180; // Chunk periférico
  strayWoman.y = camp.centerY;
  strayWoman.hp = 1;
  strayWoman.maxHp = 20;
  strayWoman.needs.health = 5;
  strayWoman.stats = { vig: 2, agi: 1, ast: 4, cor: 4 };
  warrior.stats = { vig: 9, agi: 6, ast: 4, cor: 6 };
  warrior.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    armorTier: 'wood',
    hasShield: false,
    specialItem: null,
  };

  resolveAgentVsAgentAttack(warrior, strayWoman, world, () => 0.99);
  assert.equal(strayWoman.action, 'captive');
  assert.equal(strayWoman.captiveInStructureId, cage!.id);
  assert.equal(cage!.captiveAgentId, strayWoman.id);

  // Guilda gera contrato 'rescue_captive' e party resgata ao alcançar a jaula
  world.structures.push({
    id: 'str_guild_61',
    kind: 'adventurer_guild',
    name: 'Guilda dos Aventureiros',
    villageId: village.id,
    x: village.centerX + 100,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#4A5F7F',
    woodTone: '#7B5436',
    variant: 0,
  });
  const quests = refreshGuildQuestBoard(world, () => 0.3);
  const rescueQuest = quests.find((q) => q.kind === 'rescue_captive' && q.targetId === cage!.id);
  assert.ok(rescueQuest, 'Mural da Guilda deve priorizar contrato de resgate para jaula ocupada');

  const rescuer = world.agents.find(
    (a) => a.alive && a.species === 'human' && a.id !== strayWoman.id
  )!;
  rescuer.x = cage!.x + 12;
  rescuer.y = cage!.y;
  rescueQuest!.status = 'active';
  world.adventurerParties = [
    {
      id: 'party_res_61',
      leaderId: rescuer.id,
      memberIds: [rescuer.id],
      questId: rescueQuest!.id,
      state: 'executing',
      targetX: cage!.x,
      targetY: cage!.y,
      targetId: cage!.id,
      startedDay: world.time.totalDays,
      maxDays: 2,
    },
  ];
  stepAdventurerParties(world, 0.2, () => 0.5);
  assert.equal(cage!.captiveAgentId ?? null, null, 'Party deve libertar a prisioneira da jaula');
  assert.equal(strayWoman.captiveInStructureId ?? null, null);
  assert.equal(rescueQuest!.status, 'completed');

  // 5. Expiração do cativeiro em 5 dias se ninguém resgatar
  cage!.captiveAgentId = strayWoman.id;
  cage!.captiveSinceDay = world.time.totalDays;
  strayWoman.captiveInStructureId = cage!.id;
  strayWoman.action = 'captive';
  world.time.totalDays += 5;
  updateGoblinCampsDaily(world, () => 0.5);
  assert.equal(strayWoman.alive, false, 'Cativeiro sem resgate após 5 dias deve encerrar tragicamente');
  assert.equal(cage!.captiveAgentId ?? null, null);
});

test('62. Passo 5B: Herança de Equipamentos (Herdeiro -> Cofre Guilda -> LootPouch Anti-Limbo) e Lâmina Solar Única', async () => {
  const {
    createUniqueSunbladeItem,
    getActiveForgeRecipes,
  } = await import('./economyTable');
  const { isAgentHoldingSunblade } = await import('./combat');
  const {
    resolveEquipmentInheritance,
    tryRollUniqueSunblade,
  } = await import('./guild');
  const { applyCraftedItemToAgent, resolveAgentAttackMonster, createMonsterEntity } = await import('./monsters');

  // 1. Forja Lv.2 usa Espada Rúnica (Lâmina Solar ficou estritamente Única Mundial)
  const lv2Recipes = getActiveForgeRecipes(2);
  assert.ok(lv2Recipes.some((r) => r.id === 'forge_runic_sword'), 'Forja Lv.2 deve usar forge_runic_sword');
  assert.equal(lv2Recipes.some((r) => r.id === 'forge_sunblade'), false, 'Lâmina Solar não é mais forjável em série');

  // 2. Drop único mundial (1 cópia por mundo via tryRollUniqueSunblade)
  const world = createWorldState(620620);
  const village = world.villages[0];
  assert.equal(tryRollUniqueSunblade(world, () => 0.5), null, 'Chance de 30% bloqueia roll >= 0.30');
  const sunblade = tryRollUniqueSunblade(world, () => 0.1);
  assert.ok(sunblade, 'Roll < 0.30 deve gerar a Lâmina Solar Única');
  assert.equal(sunblade!.rarity, 'Único');
  assert.equal(sunblade!.spriteKey, 'weapon_sunblade');
  assert.equal(tryRollUniqueSunblade(world, () => 0.05), null, 'Nunca deve existir uma 2ª Lâmina Solar no mesmo mundo');

  // 3. Bônus radiante extra contra Mortos-Vivos/Lich
  const paladin = world.agents.find((a) => a.species === 'human' && a.alive && a.lifeStage === 'adult')!;
  paladin.stats = { vig: 8, agi: 6, ast: 6, cor: 7 };
  assert.equal(applyCraftedItemToAgent(paladin, sunblade!), true);
  assert.equal(isAgentHoldingSunblade(paladin), true);

  const lich = createMonsterEntity('boss_lich_62', 'lich', paladin.x + 18, paladin.y, null, () => 0.5);
  lich.armorClass = 5;
  lich.hp = 200;
  const lichHpBefore = lich.hp;
  const atkRes = resolveAgentAttackMonster(paladin, lich, 'sword', world, () => 0.7);
  assert.ok(atkRes.outcome === 'hit' || atkRes.outcome === 'crit');
  assert.ok(lichHpBefore - lich.hp >= 6, 'Lâmina Solar deve causar dano alto + radiante contra Lich');

  // 4. Herança hierárquica:
  // 4a. Filho adulto compatível herda diretamente
  const heir = world.agents.find((a) => a.species === 'human' && a.alive && a.id !== paladin.id)!;
  heir.lifeStage = 'adult';
  heir.stats = { vig: 8, agi: 5, ast: 5, cor: 7 };
  paladin.childrenIds = [heir.id];
  paladin.alive = false;
  resolveEquipmentInheritance(paladin, world);
  assert.equal(heir.equipment?.weaponName, 'Lâmina Solar', 'Filho adulto compatível deve herdar Lâmina Solar');

  // 4b. Sem herdeiro compatível e com Guilda -> vai para guildVault
  const guild: Structure = {
    id: 'str_guild_62',
    kind: 'adventurer_guild',
    name: 'Salão da Guilda',
    villageId: village.id,
    x: village.centerX + 90,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 0,
    roofColor: '#4A5F7F',
    woodTone: '#7B5436',
    variant: 0,
    guildVault: [],
  };
  world.structures.push(guild);
  for (const a of world.agents) {
    if (a.id !== heir.id) a.stats = { vig: 2, agi: 2, ast: 2, cor: 2 };
  }
  heir.childrenIds = [];
  heir.partnerId = null;
  heir.alive = false;
  resolveEquipmentInheritance(heir, world);
  assert.equal(
    guild.guildVault!.some((i) => i.name === 'Lâmina Solar'),
    true,
    'Sem herdeiro compatível, Lâmina Solar vai para o Cofre da Guilda'
  );

  // 4c. Sem Guilda e sem herdeiro -> LootPouch anti-limbo com neverExpires: true
  world.structures = world.structures.filter((s) => s.kind !== 'adventurer_guild');
  world.lootPouches = [];
  const solo = world.agents.find((a) => a.alive && a.species === 'human')!;
  solo.lifeStage = 'adult';
  solo.stats = { vig: 8, agi: 5, ast: 5, cor: 7 };
  applyCraftedItemToAgent(solo, createUniqueSunbladeItem('uniq_solo_62'));
  solo.alive = false;
  resolveEquipmentInheritance(solo, world);
  const antiLimbo = world.lootPouches!.find((p) => p.craftedItem?.name === 'Lâmina Solar');
  assert.ok(antiLimbo, 'Sem Guilda nem herdeiro, item Único cai em LootPouch anti-limbo');
  assert.equal(antiLimbo!.neverExpires, true, 'LootPouch com item Único nunca deve expirar');
});

test('63. Passo 5B: Eventos Mundiais, Dungeons T2/T3 (18-25d vs T1 10-14d), MacroDirective e Save 5B', async () => {
  const {
    triggerLostTravelerEvent,
    triggerMeteorFallEvent,
    trySalvationImmigration,
    updateWorldEventsDaily,
  } = await import('./worldEvents');
  const { updateDungeonsDaily } = await import('./monsters');
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');

  const world = createWorldState(630630, 'winding_river');
  world.discoveries.shelter = true;

  // 1. Meteoro gera veio temporário ore_vein_arcane e expira após 6 dias
  const meteor = triggerMeteorFallEvent(world, () => 0.4);
  assert.ok(meteor, 'Meteoro deve criar veio temporário ore_vein_arcane');
  assert.equal(meteor!.kind, 'ore_vein_arcane');
  assert.equal(meteor!.isTemporaryMeteor, true);

  world.time.totalDays += 6;
  updateWorldEventsDaily(world, () => 0.9);
  assert.equal(
    world.resources.some((r) => r.id === meteor!.id),
    false,
    'Veio de meteoro deve expirar automaticamente após 6 dias'
  );

  // 2. Viajante Perdido & Imigração de Salvação
  const popBefore = world.agents.filter((a) => a.alive && a.species === 'human').length;
  const traveler = triggerLostTravelerEvent(world, () => 0.4);
  assert.ok(traveler, 'Viajante perdido deve surgir na periferia');
  assert.equal(
    world.agents.filter((a) => a.alive && a.species === 'human').length,
    popBefore + 1
  );

  // Reduz humanos para 4 e checa Salvação
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  for (let i = 4; i < humans.length; i++) {
    humans[i].alive = false;
  }
  world.time.totalDays = 20;
  world.lastSalvationImmigrationDay = 0;
  const savedArrivals = trySalvationImmigration(world, () => 0.4);
  assert.ok(savedArrivals.length >= 1, 'Imigração de Salvação deve reforçar vila com <= 6 vivos');

  // 3. Dungeons T1 preservam 10-14d; Dungeons T2/T3 reocupam ciclicamente em 18-25d
  const t1Dungeon = (world.dungeons ?? []).find((d) => !d.isBossLair && d.dangerTier === 1)!;
  const t2Dungeon = (world.dungeons ?? []).find((d) => !d.isBossLair && d.dangerTier >= 2)!;
  t1Dungeon.state = 'cleared';
  t1Dungeon.clearedDay = world.time.totalDays - t1Dungeon.respawnAfterDays;
  t2Dungeon.state = 'cleared';
  t2Dungeon.clearedDay = world.time.totalDays - t2Dungeon.respawnAfterDays;

  // Garante nenhum humano por perto para não bloquear respawn
  for (const h of world.agents) {
    h.x = world.villages[0].centerX;
    h.y = world.villages[0].centerY;
  }

  updateDungeonsDaily(world, () => 0.4);
  assert.equal(t1Dungeon.state, 'active', 'Dungeon T1 deve reocupar normalmente');
  assert.ok(
    t1Dungeon.respawnAfterDays >= 10 && t1Dungeon.respawnAfterDays <= 14,
    'Dungeon T1 deve preservar janela 10-14 dias (Teste 40)'
  );
  assert.equal(t2Dungeon.state, 'active', 'Dungeon T2/T3 deve reocupar ciclicamente');
  assert.ok(
    t2Dungeon.respawnAfterDays >= 18 && t2Dungeon.respawnAfterDays <= 25,
    'Dungeon T2/T3 deve usar janela cíclica 18-25 dias'
  );

  // 4. Round-trip & migração defensiva de save Passo 5B
  world.uniqueItemsSpawned = ['unique_sunblade'];
  world.guildQuests = [
    {
      id: 'q_save_63',
      kind: 'clear_dungeon',
      title: 'Purgar Ruína',
      dangerTier: 2,
      targetX: 1200,
      targetY: 900,
      rewardCoins: 24,
      rewardXp: 40,
      createdDay: 20,
      expiresDay: 25,
      status: 'open',
      source: 'board',
    },
  ];
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  hero.guildMember = true;
  hero.guildClass = 'Cavaleiro';
  hero.guildRank = 'Prata';
  hero.toughnessXp = 42;
  hero.deathSaves = { successes: 1, failures: 0, stable: false, rollTimer: 1.5 };

  const serialized = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(serialized.json);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.deepEqual(parsed.envelope.world.uniqueItemsSpawned, ['unique_sunblade']);
    assert.equal(parsed.envelope.world.guildQuests?.[0]?.title, 'Purgar Ruína');
    const restoredHero = parsed.envelope.world.agents.find((a) => a.id === hero.id)!;
    assert.equal(restoredHero.guildClass, 'Cavaleiro');
    assert.equal(restoredHero.guildRank, 'Prata');
    assert.equal(restoredHero.toughnessXp, 42);
  }
});

test('64. Passo 5C: Perfis de Narrador (Clássica/Sereno/Caos) & Coordenador Global de Crises', async () => {
  const {
    canStartMajorCrisis,
    getCrisisProbabilityMultiplier,
    getPositiveEventProbabilityMultiplier,
    markMajorCrisisTriggered,
  } = await import('./storytellers');
  const { updateNaturalWeatherDaily } = await import('./weather');
  const { createNewbornAgent } = await import('./villages');

  const world = createWorldState(640640, 'winding_river', 'classic');

  // 1. Proteção de início seguro (Dia < 8 ou <= 6 humanos) bloqueia crises até mesmo em Caos Selvagem
  world.storytellerId = 'chaos';
  world.time.totalDays = 5;
  assert.equal(canStartMajorCrisis(world), false, 'Dias 1-7 bloqueados mesmo no Caos Selvagem');

  // Eleva população para 8 humanos, ainda Dia 5 -> bloqueado; Dia 10 -> liberado
  const names = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 8) {
    const extra = createNewbornAgent(
      `ag_st_${world.nextId++}`,
      world.villages[0].id,
      null,
      world.villages[0].centerX,
      world.villages[0].centerY,
      names,
      () => 0.4,
      { gender: 'female', time: world.time }
    );
    extra.lifeStage = 'adult';
    names.add(extra.name);
    world.agents.push(extra);
  }
  assert.equal(canStartMajorCrisis(world), false);
  world.time.totalDays = 10;
  assert.equal(canStartMajorCrisis(world), true);

  // 2. Crônica Clássica (Cassandra): cooldown global 4-6d e bloqueio de crise sobreposta
  world.storytellerId = 'classic';
  world.globalCrisisCooldownUntilDay = -999;
  updateNaturalWeatherDaily(world, () => 0.05, undefined, { respectGlobalCrisisGate: true });
  assert.ok(world.naturalWeather, 'Clima deve iniciar quando permitido');
  assert.ok(
    (world.globalCrisisCooldownUntilDay ?? 0) >= 14 &&
      (world.globalCrisisCooldownUntilDay ?? 0) <= 16,
    'Cassandra deve aplicar respiro global de 4-6 dias'
  );
  assert.equal(
    canStartMajorCrisis(world),
    false,
    'Cassandra deve bloquear segunda crise enquanto há clima extremo ativo'
  );
  world.naturalWeather = null;
  world.time.totalDays = 12;
  assert.equal(canStartMajorCrisis(world), false, 'Ainda dentro do respiro global');
  world.time.totalDays = 17;
  assert.equal(canStartMajorCrisis(world), true, 'Liberado após respiro global');

  // 3. Vale Sereno (Phoebe): respiro 8-12d e maior peso em eventos positivos
  world.storytellerId = 'serene';
  world.globalCrisisCooldownUntilDay = -999;
  markMajorCrisisTriggered(world, () => 0.5);
  assert.ok(
    (world.globalCrisisCooldownUntilDay ?? 0) >= world.time.totalDays + 8 &&
      (world.globalCrisisCooldownUntilDay ?? 0) <= world.time.totalDays + 12,
    'Phoebe deve aplicar respiro global de 8-12 dias'
  );
  assert.ok(
    getCrisisProbabilityMultiplier(world) < 1 && getPositiveEventProbabilityMultiplier(world) > 1.4,
    'Phoebe deve reduzir crises e favorecer eventos benignos'
  );

  // 4. Caos Selvagem (Randy): ignora cooldown global e permite crises sobrepostas
  world.storytellerId = 'chaos';
  world.naturalWeather = {
    kind: 'severe_storm',
    remainingSeconds: 20,
    durationSeconds: 45,
    intensity: 1,
    startedDay: world.time.totalDays,
  };
  assert.equal(
    canStartMajorCrisis(world),
    true,
    'Randy ignora cooldown/bloqueio global após início seguro'
  );
});

test('65. Passo 5C: Guardrails Determinísticos do Diretor Macro & Fallback Offline', async () => {
  const {
    applyMacroDirective,
    buildDeterministicMacroDirective,
    clearExpiredMacroDirective,
    sanitizeAndEnforceDirectiveGuardrails,
  } = await import('../services/macroDirector');

  const world = createWorldState(650650, 'winding_river');
  const village = world.villages[0];

  // 1. Fome crítica veta expedição agressiva para prepare_winter / harvest
  village.food = 2;
  const hungerVeto = sanitizeAndEnforceDirectiveGuardrails(world, {
    focusGoal: 'expedition',
    economyFocus: 'forge',
    riskAppetiteDelta: 8,
    expiresInDays: 4,
  });
  assert.equal(hungerVeto.focusGoal, 'prepare_winter');
  assert.equal(hungerVeto.economyFocus, 'harvest');
  assert.ok(hungerVeto.riskAppetiteDelta <= -3);

  // 2. Déficit habitacional força expand quando comida está estável
  village.food = 45;
  world.structures = world.structures.filter((s) => s.kind !== 'house');
  const housingVeto = sanitizeAndEnforceDirectiveGuardrails(world, {
    focusGoal: 'trade',
    riskAppetiteDelta: 2,
    expiresInDays: 4,
  });
  assert.equal(housingVeto.focusGoal, 'expand');
  assert.equal(housingVeto.economyFocus, 'expansion');

  // 3. Sem força militar mínima (< 2 combatentes armados), veta expedition -> fortify/forge
  world.structures.push({
    id: 'h_guard_65',
    kind: 'house',
    name: 'Casa Teste',
    villageId: village.id,
    x: village.centerX + 90,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 8,
    roofColor: '#9A5B3E',
    woodTone: '#8C6239',
    variant: 0,
  });
  for (const a of world.agents) {
    a.guildMember = false;
    if (a.equipment) a.equipment.weaponTier = 'wood';
  }
  const militaryVeto = sanitizeAndEnforceDirectiveGuardrails(world, {
    focusGoal: 'expedition',
    riskAppetiteDelta: 6,
    expiresInDays: 4,
  });
  assert.equal(militaryVeto.focusGoal, 'fortify');
  assert.equal(militaryVeto.craftPriority, 'weapons');

  // 4. Fallback determinístico offline & expiração segura
  const offlineDir = buildDeterministicMacroDirective(world);
  applyMacroDirective(world, offlineDir, { provider: 'local-fallback', model: 'deterministic-v1' });
  assert.equal(world.macroDirector?.lastProvider, 'local-fallback');
  world.time.totalDays = offlineDir.expiresDay + 1;
  clearExpiredMacroDirective(world);
  assert.equal(world.macroDirector?.activeDirective, null);
});

test('66. Passo 5C: Filtro em 3 Camadas (isMilestone) & Consolidação Anual do Livro das Crônicas', async () => {
  const { pushWorldEvent } = await import('./engine');

  const world = createWorldState(660660, 'winding_river');
  world.events = [];

  // Rotina vs Marco Histórico
  pushWorldEvent(world, 'trade', 'Mercador vendeu 2 rações de viagem.');
  pushWorldEvent(world, 'discovery', 'A aldeia dominou a Metalurgia Inicial!');
  pushWorldEvent(world, 'construction', 'A Forja do Ferreiro Lv.1 foi concluída.');

  const tradeEvt = world.events.find((e) => e.type === 'trade')!;
  const discEvt = world.events.find((e) => e.type === 'discovery')!;
  const forgeEvt = world.events.find((e) => e.type === 'construction')!;
  assert.notEqual(tradeEvt.isMilestone, true, 'Comércio rotineiro não deve virar marco');
  assert.equal(discEvt.isMilestone, true, 'Descoberta deve virar marco histórico');
  assert.equal(forgeEvt.isMilestone, true, 'Conclusão da Forja deve virar marco histórico');

  // Avança para o último dia do Inverno do Ano 1 e cruza para a Primavera do Ano 2
  world.time.seasonIndex = 3;
  world.time.season = 'Inverno';
  world.time.dayOfSeason = 8;
  world.time.dayProgress = 0.998;
  world.villages[0].food = 80;
  for (const a of world.agents) {
    a.needs.hunger = 10;
    a.needs.health = 95;
  }

  setSimulationSpeed(world, 5);
  for (let i = 0; i < 4; i++) {
    stepWorld(world, 0.05);
  }

  assert.equal(world.time.year, 2, 'Deve ter virado para o Ano 2');
  assert.equal(world.chronicles?.length, 1, 'Virada de ano deve selar 1 capítulo no Livro das Crônicas');
  const chapter1 = world.chronicles![0];
  assert.equal(chapter1.year, 1);
  assert.ok(chapter1.summary.length > 20 && chapter1.summary.length <= 760);
  assert.ok(chapter1.highlights.some((h) => h.includes('Metalurgia') || h.includes('Forja')));
});

test('67. Passo 5C: Poda Silenciosa (Pruning) preserva família, fortes vínculos e memoriais de Protagonistas', async () => {
  const { pruneWorldHistoryDaily, pushWorldEvent } = await import('./engine');

  const world = createWorldState(670670, 'winding_river');
  world.time.year = 6;
  const humans = world.agents.filter((a) => a.species === 'human');
  const hero = humans[0];
  const spouse = humans[1];
  const weakDead = humans[2];
  const strongDead = humans[3];
  const protDead = humans[4];

  hero.partnerId = spouse.id;
  spouse.alive = false;
  spouse.deathYear = 1;

  weakDead.alive = false;
  weakDead.deathYear = 1; // > 3 anos atrás

  strongDead.alive = false;
  strongDead.deathYear = 1;

  protDead.alive = false;
  protDead.deathYear = 1;
  protDead.isProtagonist = true;
  world.protagonistIds.push(protDead.id);

  hero.relationships = {
    [spouse.id]: { targetId: spouse.id, affinity: 10, relation: 'partner' },
    [weakDead.id]: { targetId: weakDead.id, affinity: 6, relation: 'stranger' },
    [strongDead.id]: { targetId: strongDead.id, affinity: 65, relation: 'friend' },
    [protDead.id]: { targetId: protDead.id, affinity: 5, relation: 'stranger' },
  };

  // Enche diary (45 entradas) e events (120 entradas)
  for (let i = 0; i < 45; i++) {
    hero.diary.push({
      id: `d_${i}`,
      day: 1,
      year: 5,
      season: 'Primavera',
      category: i === 2 ? 'milestone' : 'social',
      text: i === 2 ? 'Marco preservado na memória' : `Rotina ${i}`,
    });
  }
  for (let i = 0; i < 120; i++) {
    pushWorldEvent(world, i === 10 ? 'discovery' : 'trade', i === 10 ? 'Marco preservado' : `Evento ${i}`);
  }

  const res = pruneWorldHistoryDaily(world);
  assert.ok(res.prunedDiaries > 0 && hero.diary.length <= 28, 'Diary deve ser podado até 28');
  assert.ok(
    hero.diary.some((d) => d.category === 'milestone'),
    'Marco do diary deve ser preservado na poda'
  );
  assert.ok(res.prunedEvents > 0 && world.events.length <= 85, 'world.events deve ser podado até 85');
  assert.equal(hero.relationships[weakDead.id], undefined, 'Relação fraca de morto > 3 anos deve ser podada');
  assert.ok(hero.relationships[spouse.id], 'Cônjuge nunca deve ser podado');
  assert.ok(hero.relationships[strongDead.id], 'Vínculo forte (> 25 afinidade / > 30 fam.) nunca deve ser podado');
  assert.ok(hero.relationships[protDead.id], 'Protagonista nunca deve ser podado');
  assert.ok(world.protagonistIds.includes(protDead.id), 'Memorial de Protagonista nunca deve ser apagado');
});

test('68. Passo 5C: Migração defensiva & Round-Trip de Save com Storyteller, Crônicas e deathYear', async () => {
  const { parseWorldSaveJson, serializeWorldSave, MAX_SAFE_SAVE_BYTES } = await import(
    '../storage/saveManager'
  );

  // 1. Save legado sem campos 5C -> migra com defaults seguros
  const legacyWorld = createWorldState(680680, 'winding_river');
  const legacyPayload = JSON.parse(serializeWorldSave(legacyWorld).json);
  delete legacyPayload.world.storytellerId;
  delete legacyPayload.world.globalCrisisCooldownUntilDay;
  delete legacyPayload.world.chronicles;

  const parsedLegacy = parseWorldSaveJson(JSON.stringify(legacyPayload));
  assert.equal(parsedLegacy.ok, true);
  if (parsedLegacy.ok) {
    assert.equal(parsedLegacy.envelope.world.storytellerId, 'classic');
    assert.deepEqual(parsedLegacy.envelope.world.chronicles, []);
    assert.equal(parsedLegacy.envelope.world.globalCrisisCooldownUntilDay, -999);
  }

  // 2. Round-trip 5C completo
  const modern = createWorldState(680681, 'green_island', 'chaos');
  modern.macroDirector = {
    enabled: true,
    lastEvaluatedDay: 14,
    aiChronicleEnabled: true,
    lastProvider: 'gemini',
    lastModel: 'gemini-4-hydrogen',
    activeDirective: null,
  };
  modern.agents[0].alive = false;
  modern.agents[0].deathYear = 2;
  modern.chronicles = [
    {
      id: 'chron_y1',
      year: 1,
      eraLabel: modern.eraLabel,
      title: 'Ano 1: Despertar do Vale',
      summary: 'Cinco fundadores ergueram as primeiras fogueiras.',
      highlights: ['Fundação da aldeia'],
      vignetteKind: 'settlement',
      aiRefined: true,
      statsSnapshot: {
        population: 6,
        birthsOrNewcomers: 1,
        deaths: 0,
        houses: 2,
        clans: 1,
      },
    },
  ];

  const saved = serializeWorldSave(modern);
  assert.ok(saved.bytes < MAX_SAFE_SAVE_BYTES);
  const restored = parseWorldSaveJson(saved.json);
  assert.equal(restored.ok, true);
  if (restored.ok) {
    assert.equal(restored.envelope.world.storytellerId, 'chaos');
    assert.equal(restored.envelope.world.macroDirector?.aiChronicleEnabled, true);
    assert.equal(restored.envelope.world.agents[0].deathYear, 2);
    assert.equal(restored.envelope.world.chronicles?.[0]?.aiRefined, true);
    assert.equal(restored.envelope.world.chronicles?.[0]?.title, 'Ano 1: Despertar do Vale');
  }
});

test('69. v0.19.6: Cabelos por gênero, paleta expandida (16 tons), tintagem de clã e poças/corpos temporários', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const {
    MALE_HAIR_STYLES,
    FEMALE_HAIR_STYLES,
    HAIR_COLORS,
    ELDER_HAIR_COLORS,
    getGenderAppropriateHairStyle,
  } = await import('./traits');
  const { createAppearance } = await import('./villages');
  const { createRng } = await import('./mapGenerator');
  const {
    getBloodColorForEntity,
    registerCorpse,
    removeCorpse,
    getCorpses,
    updateCorpses,
    clearCorpses,
  } = await import('../render/corpseManager');
  const { PAPER_DOLL_ANCHORS } = await import('../render/paperDoll');

  // 1. Validar os 7 sprites novos no manifest.json
  const manifestRaw = await fs.readFile(
    path.resolve(process.cwd(), 'public/sprites/manifest.json'),
    'utf-8'
  );
  const manifest = JSON.parse(manifestRaw);
  const newSprites = [
    'hair_male_spiky',
    'hair_male_undercut',
    'hair_male_swept',
    'hair_female_ponytail',
    'hair_female_bob',
    'hair_female_sidebraid',
    'blood_puddle',
  ];
  for (const s of newSprites) {
    assert.ok(manifest.sprites[s], `manifest deve conter ${s}`);
    const relPath = manifest.sprites[s].replace(/^\//, '');
    const stat = await fs.stat(path.resolve(process.cwd(), 'public', relPath));
    assert.ok(stat.size > 200, `arquivo ${relPath} deve existir e ser não-vazio`);
  }

  // 2. Estilos de cabelo estritos por gênero
  assert.equal(MALE_HAIR_STYLES.length, 5, 'deve haver 5 estilos masculinos');
  assert.equal(FEMALE_HAIR_STYLES.length, 6, 'deve haver 6 estilos femininos');
  assert.ok(MALE_HAIR_STYLES.includes('male_spiky'));
  assert.ok(FEMALE_HAIR_STYLES.includes('female_sidebraid'));

  // Sanitização getGenderAppropriateHairStyle
  assert.equal(getGenderAppropriateHairStyle('braids', 'male'), 'male_undercut');
  assert.equal(getGenderAppropriateHairStyle('short', 'female'), 'female_bob');
  assert.equal(getGenderAppropriateHairStyle('male_spiky', 'male'), 'male_spiky');
  assert.equal(getGenderAppropriateHairStyle('female_ponytail', 'female'), 'female_ponytail');

  // 3. Paleta natural expandida
  assert.equal(HAIR_COLORS.length, 16, 'deve haver 16 tons naturais de cabelo');
  assert.equal(ELDER_HAIR_COLORS.length, 5, 'deve haver 5 tons de idoso');

  // 4. Sorteio exclusivo por gênero em createAppearance
  const rng = createRng(424242);
  for (let i = 0; i < 60; i++) {
    const maleApp = createAppearance(rng, 'adult', 'male');
    assert.ok(
      MALE_HAIR_STYLES.includes(maleApp.hairStyle),
      `homem deve receber estilo masculino, recebeu ${maleApp.hairStyle}`
    );
    const femaleApp = createAppearance(rng, 'adult', 'female');
    assert.ok(
      FEMALE_HAIR_STYLES.includes(femaleApp.hairStyle),
      `mulher deve receber estilo feminino, recebeu ${femaleApp.hairStyle}`
    );
    assert.equal(femaleApp.beardStyle, 'none', 'mulheres nunca devem ter barba');
  }

  // 5. Âncoras calibradas em PAPER_DOLL_ANCHORS
  assert.ok((PAPER_DOLL_ANCHORS.hair_male_spiky.w ?? 0) > 0.28);
  assert.ok(PAPER_DOLL_ANCHORS.hair_female_sidebraid.cy < -0.75);

  // 6. Cores de sangue específicas por tipo de vítima
  const slimeBlood = getBloodColorForEntity('monster', 'slime');
  assert.equal(slimeBlood.bloodColor, '#4ADE80', 'slime deve ter sangue verde ácido');

  const skelBlood = getBloodColorForEntity('monster', 'skeleton');
  assert.equal(skelBlood.bloodColor, '#E4DAC6', 'esqueleto deve soltar pó de osso claro');

  const zombieBlood = getBloodColorForEntity('monster', 'zombie');
  assert.equal(zombieBlood.bloodColor, '#3D2E42', 'zumbi deve ter icor escuro');

  const humanBlood = getBloodColorForEntity('human');
  assert.equal(humanBlood.bloodColor, '#8F2424', 'humano deve ter sangue carmim terroso');

  // 7. Sistema de Corpos no chão e hook para predadores (removeCorpse)
  clearCorpses();
  const c1 = registerCorpse({
    entityId: 'victim_wolf_1',
    x: 100,
    y: 120,
    kind: 'monster',
    subKind: 'wolf',
    facing: 1,
    rotation: Math.PI * 0.48,
    scale: 1.0,
    bloodColor: '#8F2424',
    duration: 20,
  });
  assert.equal(getCorpses().length, 1);
  assert.equal(c1.alpha, 1.0);

  // Avança tempo: aos 17s (restam 3s de 20s), alpha deve começar fade
  updateCorpses(17);
  assert.ok(c1.alpha < 1.0 && c1.alpha > 0.5, `alpha deve estar em fade (${c1.alpha})`);

  // Hook removeCorpse do Passo 6A
  const removed = removeCorpse('victim_wolf_1');
  assert.equal(removed, true, 'removeCorpse deve remover o corpo solicitado');
  assert.equal(getCorpses().length, 0);

  // Teto de 16 corpos
  for (let i = 0; i < 20; i++) {
    registerCorpse({
      entityId: `agent_dead_${i}`,
      x: i * 10,
      y: i * 10,
      kind: 'human',
      facing: 1,
      rotation: 0,
      scale: 1,
      bloodColor: '#8F2424',
      duration: 20,
    });
  }
  assert.ok(getCorpses().length <= 16, 'teto de corpos deve limitar em <= 16');
  clearCorpses();
});

test('70. Hotfix Visual: Limpeza de vãos internos (gaiola goblin e árvore âmbar), desfranjamento de hortas e camada de pescoço no Paper Doll', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');

  // 1. Validar registro de tree_amber_grove, goblin_cage e goblin_cage_occupied em scripts/optimize-sprites.ts
  const optScriptPath = path.resolve(process.cwd(), 'scripts/optimize-sprites.ts');
  const optContent = await fs.readFile(optScriptPath, 'utf8');
  assert.ok(optContent.includes("'tree_amber_grove'"), 'tree_amber_grove deve estar em INTERIOR_HOLE_BASENAMES');
  assert.ok(optContent.includes("'goblin_cage'"), 'goblin_cage deve estar em INTERIOR_HOLE_BASENAMES');
  assert.ok(optContent.includes("'goblin_cage_occupied'"), 'goblin_cage_occupied deve estar em INTERIOR_HOLE_BASENAMES');

  // 2. Validar que os WebPs existem e estão com tamanho adequado
  const holeSprites = ['goblin_cage.webp', 'goblin_cage_occupied.webp', 'tree_amber_grove.webp'];
  for (const s of holeSprites) {
    const stat = await fs.stat(path.resolve(process.cwd(), 'public/sprites', s));
    assert.ok(stat.size > 20_000 && stat.size < 120_000, `${s} deve ser um WebP válido e otimizado (${stat.size} bytes)`);
  }

  // 3. Validar WebPs de hortas e culturas desfranjadas
  const farmSprites = [
    'farm_plot_seeded.webp',
    'farm_plot_sprouts.webp',
    'crop_greens.webp',
    'crop_roots.webp',
    'crop_wheat.webp',
  ];
  for (const f of farmSprites) {
    const stat = await fs.stat(path.resolve(process.cwd(), 'public/sprites', f));
    assert.ok(stat.size > 15_000 && stat.size < 120_000, `${f} deve existir e estar otimizado (${stat.size} bytes)`);
  }

  // 4. Validar implementação de camada 3B no Paper Doll
  const paperDollCode = await fs.readFile(path.resolve(process.cwd(), 'src/render/paperDoll.ts'), 'utf8');
  assert.ok(
    paperDollCode.includes('// 3B. REDESENHO DO RECORTE SUPERIOR DO BODY_BASE'),
    'paperDoll.ts deve conter o recorte superior da cabeça/pescoço na camada 3B'
  );
  assert.ok(
    paperDollCode.includes('headCutFrac'),
    'paperDoll.ts deve calibrar o corte vertical para cobrir a gola traseira'
  );
});

test('71. v0.22.1 (Bug 1): Ilha Verde sem recursos/decor/dungeons submersos (margem costeira >= 32px) e saneamento no saveManager', async () => {
  const {
    isPointInLake,
    isPointInRiver,
    isPointInWater,
    isPointOutsideIsland,
  } = await import('./mapGenerator');
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');

  for (const seed of [10101, 20202, 30303, 98765]) {
    const w = createWorldState(seed, 'green_island');
    for (const r of w.resources) {
      assert.equal(
        isPointInWater(r.x, r.y, w.map, 32),
        false,
        `[seed ${seed}] recurso ${r.id} (${r.kind}) não pode nascer na água/costa (<32px)`
      );
    }
    for (const d of w.dungeons ?? []) {
      assert.equal(
        isPointInWater(d.x, d.y, w.map, 36),
        false,
        `[seed ${seed}] dungeon ${d.id} não pode nascer na água/costa (<36px)`
      );
    }
    for (const s of w.structures) {
      assert.equal(
        isPointInWater(s.x, s.y, w.map, 28),
        false,
        `[seed ${seed}] estrutura ${s.id} (${s.kind}) não pode nascer na água`
      );
    }
    for (const dec of w.map.decor) {
      if (dec.kind === 'lily') {
        assert.equal(
          isPointOutsideIsland(dec.x, dec.y, w.map, 16),
          false,
          `[seed ${seed}] vitória-régia fora da ilha`
        );
      } else if (dec.kind === 'reed') {
        assert.equal(
          isPointOutsideIsland(dec.x, dec.y, w.map, 32) ||
            isPointInLake(dec.x, dec.y, w.map.lakes, 14) ||
            isPointInRiver(dec.x, dec.y, w.map.river, 0),
          false,
          `[seed ${seed}] junco ${dec.x},${dec.y} não pode ficar dentro do mar/lago/rio`
        );
      } else {
        assert.equal(
          isPointInWater(dec.x, dec.y, w.map, 32),
          false,
          `[seed ${seed}] adereço ${dec.kind} (${dec.x},${dec.y}) não pode nascer na água/costa (<32px)`
        );
      }
    }
  }

  // Save legado sujo com árvore, pedra costeira e pilar dentro do oceano é saneado no load
  const dirtyWorld = createWorldState(44556, 'green_island');
  dirtyWorld.resources.push({
    ...dirtyWorld.resources[0],
    id: 'res_submerged_ocean',
    x: 180,
    y: 180,
  });
  dirtyWorld.map.decor.push(
    { x: 210, y: 210, kind: 'coastal_rock', color: '#8D897E', scale: 1, flipX: 1 },
    { x: 240, y: 240, kind: 'ruins_pillar', color: '#8E8A7E', scale: 1, flipX: 1 }
  );
  const saveEnvelope = serializeWorldSave(dirtyWorld);
  const parsed = parseWorldSaveJson(saveEnvelope.json);
  assert.ok(parsed.ok, 'save sujo de Ilha Verde deve carregar normalmente');
  assert.equal(
    parsed.envelope.world.resources.some((r) => r.id === 'res_submerged_ocean'),
    false,
    'saveManager deve expurgar árvore submersa no oceano'
  );
  assert.equal(
    parsed.envelope.world.map.decor.some(
      (d: { x: number; y: number }) => (d.x === 210 && d.y === 210) || (d.x === 240 && d.y === 240)
    ),
    false,
    'saveManager deve expurgar adereços submersos no oceano'
  );
});

test('72. v0.22.1 (Bug 2A): Vítima interrompe trabalho/sono imediatamente ao sofrer ataque (defending se HP > 40%, fleeing se HP <= 40% ou Pacífico)', () => {
  // Caso A: Adulto não-Pacífico com HP > 40% colhendo interrompe imediatamente e entra em defending
  const wA = createWorldState(55667, 'winding_river');
  setSimulationSpeed(wA, 1);
  wA.time.dayProgress = 0.45;
  wA.monsters = [];

  const victimA = wA.agents[0];
  victimA.personality = 'Corajoso';
  victimA.profession = 'Fazendeiro';
  victimA.lifeStage = 'adult';
  victimA.age = 30;
  victimA.isInsideHouse = false;
  victimA.action = 'foraging';
  victimA.actionTimer = 18;
  victimA.needs.hunger = 10;
  victimA.needs.energy = 90;
  victimA.maxHp = 200;
  victimA.hp = 200;
  victimA.needs.health = 100;
  victimA.equipment = {
    weaponKind: 'spear',
    weaponTier: 'stone',
    armorTier: 'stone',
    hasShield: false,
    specialItem: null,
  };
  victimA.stats.agi = 6;

  // Afasta demais aldeões para isolar a reação da vítima
  for (let i = 1; i < wA.agents.length; i++) {
    wA.agents[i].x = wA.villages[0].centerX + 520;
    wA.agents[i].y = wA.villages[0].centerY + 420;
  }

  const boarA = wA.animals.find((a) => a.species === 'boar' && a.state !== 'dead')!;
  boarA.x = victimA.x + 14;
  boarA.y = victimA.y;
  boarA.aggroTargetId = victimA.id;
  boarA.state = 'fighting';
  boarA.combatCooldown = 0;

  let hitRegisteredA = false;
  for (let t = 0; t < 160; t++) {
    boarA.aggroTargetId = victimA.id;
    boarA.combatCooldown = Math.min(boarA.combatCooldown ?? 0, 0.05);
    stepWorld(wA, 0.05);
    if (victimA.hp < victimA.maxHp) {
      hitRegisteredA = true;
      break;
    }
  }
  assert.equal(hitRegisteredA, true, 'javali deve acertar o aldeão durante o teste');
  assert.equal(victimA.action, 'defending', 'aldeão saudável atacado deve interromper foraging e entrar em defending');
  assert.equal(victimA.targetId, boarA.id, 'alvo da autodefesa deve ser o javali agressor');
  assert.equal(victimA.actionTimer, 0, 'timer da tarefa anterior deve ser zerado');
  assert.notEqual(victimA.heldItem, 'none', 'defensor deve empunhar arma ou ferramenta de profissão');

  // Caso B: Aldeão dormindo com HP <= 40% acorda imediatamente e entra em fleeing afastando-se do agressor
  const wB = createWorldState(55668, 'winding_river');
  setSimulationSpeed(wB, 1);
  wB.time.dayProgress = 0.45;
  wB.monsters = [];

  const victimB = wB.agents[1];
  victimB.personality = 'Cauteloso';
  victimB.lifeStage = 'adult';
  victimB.isInsideHouse = false;
  victimB.action = 'resting';
  victimB.actionTimer = 20;
  victimB.needs.hunger = 10;
  victimB.needs.energy = 35;
  victimB.needs.health = 36;
  victimB.hp = Math.round(victimB.maxHp * 0.36);

  for (let i = 0; i < wB.agents.length; i++) {
    if (wB.agents[i].id !== victimB.id) {
      wB.agents[i].x = wB.villages[0].centerX + 520;
      wB.agents[i].y = wB.villages[0].centerY + 420;
    }
  }

  const boarB = wB.animals.find((a) => a.species === 'boar' && a.state !== 'dead')!;
  boarB.x = victimB.x + 14;
  boarB.y = victimB.y;
  boarB.aggroTargetId = victimB.id;
  boarB.state = 'fighting';
  boarB.combatCooldown = 0;

  const hpStartB = victimB.hp;
  let hitRegisteredB = false;
  for (let t = 0; t < 160; t++) {
    if (!hitRegisteredB) {
      boarB.aggroTargetId = victimB.id;
      boarB.combatCooldown = Math.min(boarB.combatCooldown ?? 0, 0.05);
    }
    stepWorld(wB, 0.05);
    if (victimB.hp < hpStartB - 0.9) {
      hitRegisteredB = true;
      break;
    }
  }
  assert.equal(hitRegisteredB, true, 'javali deve acertar o aldeão dormindo');
  assert.equal(victimB.action, 'fleeing', 'aldeão com HP <= 40% deve acordar imediatamente em fleeing');
  assert.equal(victimB.targetId, boarB.id);

  const distBeforeFlee = Math.hypot(victimB.x - boarB.x, victimB.y - boarB.y);
  for (let t = 0; t < 20; t++) {
    stepWorld(wB, 0.05);
  }
  const distAfterFlee = Math.hypot(victimB.x - boarB.x, victimB.y - boarB.y);
  assert.ok(distAfterFlee > distBeforeFlee + 10, `aldeão em fleeing deve se afastar do agressor (${distBeforeFlee.toFixed(1)} -> ${distAfterFlee.toFixed(1)})`);
});

test('73. v0.22.1 (Bug 2B): Ajuda coletiva — aldeões próximos (trabalhando ou dormindo ao relento) reagem ao ataque e abatem o javali', () => {
  const world = createWorldState(66778, 'winding_river');
  setSimulationSpeed(world, 1);
  world.time.dayProgress = 0.42;
  world.monsters = [];

  const cx = world.villages[0].centerX;
  const cy = world.villages[0].centerY;

  const victim = world.agents[0];
  victim.x = cx - 40;
  victim.y = cy;
  victim.isInsideHouse = false;
  victim.personality = 'Sociável';
  victim.profession = 'Fazendeiro';
  victim.action = 'foraging';
  victim.needs.health = 70;
  victim.hp = Math.round(victim.maxHp * 0.7);
  victim.needs.hunger = 10;
  victim.needs.energy = 90;

  const allyFighter = world.agents[1];
  allyFighter.x = victim.x - 135;
  allyFighter.y = victim.y + 15;
  allyFighter.isInsideHouse = false;
  allyFighter.personality = 'Corajoso';
  allyFighter.profession = 'Ferreiro';
  allyFighter.action = 'chopping';
  allyFighter.actionTimer = 15;
  allyFighter.needs.health = 100;
  allyFighter.hp = allyFighter.maxHp;
  allyFighter.needs.hunger = 10;
  allyFighter.needs.energy = 90;
  allyFighter.equipment = {
    weaponKind: 'dagger',
    weaponTier: 'wood',
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };

  const allySleeper = world.agents[2];
  allySleeper.x = victim.x + 150;
  allySleeper.y = victim.y - 25;
  allySleeper.isInsideHouse = false;
  allySleeper.personality = 'Corajoso';
  allySleeper.profession = 'Caçador';
  allySleeper.action = 'resting';
  allySleeper.actionTimer = 18;
  allySleeper.needs.health = 100;
  allySleeper.hp = allySleeper.maxHp;
  allySleeper.needs.hunger = 10;
  allySleeper.needs.energy = 30;

  const allyHealer = world.agents[3];
  allyHealer.x = victim.x - 10;
  allyHealer.y = victim.y + 130;
  allyHealer.isInsideHouse = false;
  allyHealer.personality = 'Cauteloso';
  allyHealer.profession = 'Curandeiro';
  allyHealer.action = 'wandering';
  allyHealer.healCooldown = 0;
  allyHealer.needs.health = 100;
  allyHealer.hp = allyHealer.maxHp;
  allyHealer.needs.hunger = 10;
  allyHealer.needs.energy = 90;

  const allyPacifist = world.agents[4];
  allyPacifist.x = victim.x + 85;
  allyPacifist.y = victim.y + 20;
  allyPacifist.isInsideHouse = false;
  allyPacifist.personality = 'Pacífico';
  allyPacifist.profession = 'Sobrevivente';
  allyPacifist.action = 'foraging';
  allyPacifist.needs.health = 100;
  allyPacifist.hp = allyPacifist.maxHp;
  allyPacifist.needs.hunger = 10;
  allyPacifist.needs.energy = 90;

  const boar = world.animals.find((a) => a.species === 'boar' && a.state !== 'dead')!;
  boar.x = victim.x + 14;
  boar.y = victim.y;
  boar.health = 18;
  boar.maxHealth = 18;
  boar.aggroTargetId = victim.id;
  boar.state = 'fighting';
  boar.combatCooldown = 0;

  const victimInitialHp = victim.hp;
  let distressTriggered = false;
  for (let t = 0; t < 160; t++) {
    if (!distressTriggered) {
      boar.aggroTargetId = victim.id;
      boar.combatCooldown = Math.min(boar.combatCooldown ?? 0, 0.05);
    }
    stepWorld(world, 0.05);
    if (victim.hp < victimInitialHp) {
      distressTriggered = true;
      break;
    }
  }

  assert.equal(distressTriggered, true, 'vítima deve sofrer dano inicial do javali');
  assert.equal(allyFighter.action, 'defending', 'Ferreiro próximo trabalhando deve correr para defender o aliado');
  assert.equal(allyFighter.targetId, boar.id);
  assert.equal(allyFighter.heldItem, 'hammer', 'Ferreiro deve defender usando seu martelo de profissão');
  assert.equal(allySleeper.action, 'defending', 'Caçador dormindo ao relento deve acordar imediatamente e ajudar');
  assert.equal(allySleeper.targetId, boar.id);
  assert.equal(allyHealer.action, 'healing', 'Curandeiro próximo deve priorizar curar a vítima ferida (<75%)');
  assert.equal(allyHealer.targetId, victim.id);
  assert.equal(allyPacifist.action, 'fleeing', 'aldeão Pacífico próximo ao agressor deve fugir');

  // Avança combate coletivo até os defensores abaterem o javali e retornarem à rotina
  for (let t = 0; t < 240 && boar.health > 0; t++) {
    stepWorld(world, 0.05);
  }
  assert.ok(boar.health <= 0 || (boar.state as string) === 'dead', 'defensores coletivos devem abater o javali sem travar');
  stepWorld(world, 0.05);
  assert.notEqual(allyFighter.action, 'defending', 'após abater o javali, defensor volta à rotina normal');
});

test('74. v0.22.3: Travessia de rio pela ponte sem oscilar na margem para aldeão (desalinhado da ponte)', () => {
  const world = createWorldState(998877, 'winding_river');
  setSimulationSpeed(world, 1);
  world.monsters = [];
  world.animals = [];
  world.map.lakes = [];

  const bridge = world.map.bridge;
  const { ax, ay } = getBridgeCrossingAxis(bridge);
  const tangX = -ay;
  const tangY = ax;

  const agent = world.agents[0];
  let startX = bridge.x - ax * 180 + tangX * 350;
  let startY = bridge.y - ay * 180 + tangY * 350;
  if (isPointInWater(startX, startY, world.map, 8)) {
    startX = bridge.x - ax * 180 - tangX * 350;
    startY = bridge.y - ay * 180 - tangY * 350;
  }
  agent.x = startX;
  agent.y = startY;
  agent.isInsideHouse = false;
  agent.action = 'exploring';
  agent.actionTimer = 999;
  agent.needs.hunger = 0;
  agent.needs.energy = 80;
  agent.needs.health = 100;
  agent.hp = agent.maxHp;

  const targetX = bridge.x + ax * 220;
  const targetY = bridge.y + ay * 220;
  agent.targetPos = { x: targetX, y: targetY };
  assert.equal(
    arePointsSameSideOfRiver(agent.x, agent.y, targetX, targetY, world.map),
    false,
    'origem e destino devem estar em margens opostas do rio'
  );

  let crossedBridge = false;
  let reachedTarget = false;

  for (let t = 0; t < 360; t++) {
    stepWorld(world, 0.05);
    if (
      isPointOnBridge(agent.x, agent.y, bridge) ||
      Math.hypot(agent.x - bridge.x, agent.y - bridge.y) < bridge.width * 0.58
    ) {
      crossedBridge = true;
    }
    if (Math.hypot(agent.x - targetX, agent.y - targetY) <= 50) {
      reachedTarget = true;
      break;
    }
  }

  assert.equal(crossedBridge, true, 'aldeão deve passar pela ponte para cruzar o rio');
  assert.equal(reachedTarget, true, 'aldeão deve chegar ao destino no lado oposto sem ficar preso ou desistir');
});

test('75. v0.23.0 (Passo 6A.1): Distrito Agrícola Afastado escala 3 -> 6 -> 8-9 lotes fora d água', async () => {
  const { ensureVillageFarmPlots } = await import('./professions');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(61001, 'winding_river');
  world.discoveries.agriculture = true;
  world.villages[0].wood = 80;
  const rng = createRng(61001);

  // Com 5 fundadores: cria exatamente 3 lotes (preserva equilíbrio inicial)
  ensureVillageFarmPlots(world, rng);
  assert.equal(world.farmPlots.length, 3, 'com 5 habitantes deve criar exatamente 3 lotes');

  // Distância razoável da fogueira e todos em terra firme
  const village = world.villages[0];
  for (const plot of world.farmPlots) {
    assert.equal(isPointInWater(plot.x, plot.y, world.map, 14), false, 'lote agrícola não pode nascer na água');
  }
  const avgDist =
    world.farmPlots.reduce((acc, p) => acc + Math.hypot(p.x - village.centerX, p.y - village.centerY), 0) /
    world.farmPlots.length;
  assert.ok(avgDist >= 165 && avgDist <= 480, `distrito agrícola deve ficar afastado da fogueira (média ${avgDist.toFixed(0)}px)`);

  // Escala para 9 humanos -> 6 lotes
  const baseAgent = world.agents[0];
  for (let i = 0; i < 4; i++) {
    world.agents.push({
      ...baseAgent,
      id: `extra_farm_${i}`,
      name: `Aldeão ${i}`,
      alive: true,
      species: 'human',
    });
  }
  ensureVillageFarmPlots(world, rng);
  assert.equal(world.farmPlots.length, 6, 'com 9 habitantes deve expandir para 6 lotes');

  // Escala para 13 humanos -> 8-9 lotes
  for (let i = 4; i < 8; i++) {
    world.agents.push({
      ...baseAgent,
      id: `extra_farm_${i}`,
      name: `Aldeão ${i}`,
      alive: true,
      species: 'human',
    });
  }
  ensureVillageFarmPlots(world, rng);
  assert.ok(
    world.farmPlots.length >= 8 && world.farmPlots.length <= 9,
    `com 13 habitantes deve expandir para 8–9 lotes, obteve ${world.farmPlots.length}`
  );
});

test('76. v0.23.0 (Passo 6A.1): Humor RimWorld, Inspirações (Forja/XP) e Colapso Leve com proteção e cancelamento', async () => {
  const {
    addMoodMemory,
    cancelMentalBreakOnEmergency,
    computeMoodScore,
    grantInspiration,
    stepAgentMoodAndMentalBreak,
  } = await import('./mood');
  const { craftItemAtForge } = await import('./economy');
  const { grantCharacterXp } = await import('./combat');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(61002, 'winding_river');
  const rng = createRng(61002);
  const agent = world.agents.find((a) => a.species === 'human' && a.lifeStage === 'adult')!;

  // Proteção nos Dias 1–7 / população <= 6: mesmo com humor muito baixo não colapsa
  agent.needs.hunger = 80;
  agent.needs.energy = 10;
  agent.needs.health = 45;
  addMoodMemory(agent, 'lost_loved_one', world.time.totalDays);
  addMoodMemory(agent, 'slept_outdoors', world.time.totalDays);
  addMoodMemory(agent, 'injured', world.time.totalDays);
  const lowMood = computeMoodScore(agent, world.time.totalDays);
  assert.ok(lowMood < 22, `humor com várias penalidades deve ficar < 22, obteve ${lowMood}`);

  for (let i = 0; i < 40; i++) {
    stepAgentMoodAndMentalBreak(agent, world, 0.5, rng, 5);
  }
  assert.equal(agent.mentalBreak ?? null, null, 'Dias 1–7 e <= 6 humanos não podem sofrer colapso');

  // Após Dia 8 e população > 6, humor < 22 sustentado por >= 15s dispara colapso leve
  world.time.totalDays = 10;
  addMoodMemory(agent, 'lost_loved_one', world.time.totalDays);
  addMoodMemory(agent, 'slept_outdoors', world.time.totalDays);
  addMoodMemory(agent, 'injured', world.time.totalDays);
  for (let i = 0; i < 40; i++) {
    stepAgentMoodAndMentalBreak(agent, world, 0.5, rng, 8);
    if (agent.mentalBreak) break;
  }
  assert.ok(agent.mentalBreak, 'após Dia 8 e > 6 humanos com humor < 22 por 15s deve disparar colapso leve');
  assert.equal(agent.action, 'mental_break');

  // Emergência cancela imediatamente
  cancelMentalBreakOnEmergency(agent);
  assert.equal(agent.mentalBreak, null, 'cancelMentalBreakOnEmergency deve encerrar o colapso imediatamente');

  // Inspiração xp_surge dá 1.5x XP (normalizando AST e raça para isolar o multiplicador)
  const xpAgent = world.agents[1];
  xpAgent.level = 1;
  xpAgent.race = 'elf';
  xpAgent.stats.ast = 1;
  xpAgent.xp = 0;
  xpAgent.inspiration = null;
  grantCharacterXp(xpAgent, 20, world);
  assert.equal(xpAgent.xp, 20, 'ganho base de XP sem inspiração deve ser 20');
  xpAgent.xp = 0;
  grantInspiration(xpAgent, world, 'xp_surge');
  grantCharacterXp(xpAgent, 20, world);
  assert.equal(xpAgent.xp, 30, 'inspiração xp_surge deve multiplicar ganho de XP por 1.5x');

  // Inspiração forge_masterwork garante Raro ou Lendário na Forja
  const smith = world.agents[2];
  smith.profession = 'Ferreiro';
  smith.mastery = 'Aprendiz';
  grantInspiration(smith, world, 'forge_masterwork');
  const village = world.villages[0];
  village.materials = {
    ironOre: 10,
    arcaneCrystal: 0,
    hardwood: 6,
    stone: 6,
  };
  const forge: Structure = {
    id: 'str_forge_mood',
    kind: 'blacksmith_forge',
    name: 'Forja da Aldeia',
    villageId: village.id,
    x: village.centerX + 80,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#665041',
    woodTone: '#7B5436',
    variant: 0,
  };
  const stall: Structure = {
    id: 'str_stall_mood',
    kind: 'market_stall',
    name: 'Barraquinha',
    villageId: village.id,
    x: village.centerX + 40,
    y: village.centerY + 40,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#9C5C36',
    woodTone: '#7B5436',
    variant: 0,
    stallCraftedItems: [],
  };
  const crafted = craftItemAtForge(smith, forge, village, stall, world, () => 0.99);
  assert.ok(crafted, 'Ferreiro inspirado deve forjar peça com sucesso');
  assert.ok(
    crafted!.rarity === 'Raro' || crafted!.rarity === 'Lendário',
    `inspiração forge_masterwork deve garantir Raro+, obteve ${crafted!.rarity}`
  );
  assert.equal(smith.inspiration, null, 'inspiração forge_masterwork deve ser consumida ao forjar');
});

test('77. v0.23.0 (Passo 6A.1): Botica (herbalist_hut), ervas selvagens, Medicina Natural vs Cura Mágica (cooldown 6-8s)', async () => {
  const { brewMedicineAtHerbalistHut, canUseMagicHeal, shouldUseHerbalistMedicine } = await import('./medicine');

  const world = createWorldState(61003, 'winding_river');
  setSimulationSpeed(world, 1);
  world.monsters = [];
  world.animals = [];

  // Ervas selvagens devem existir em terra firme desde a criação do mundo
  const wildHerbs = world.resources.filter((r) => r.kind === 'herb_patch_wild' && r.amount > 0);
  assert.ok(wildHerbs.length >= 6, `mundo deve possuir moitas de ervas selvagens, obteve ${wildHerbs.length}`);
  for (const h of wildHerbs) {
    assert.equal(isPointInWater(h.x, h.y, world.map, 16), false, 'herb_patch_wild não pode nascer na água');
  }

  const village = world.villages[0];
  const hut: Structure = {
    id: `str_${world.nextId++}`,
    kind: 'herbalist_hut',
    name: 'Botica do Ervanário',
    villageId: village.id,
    x: village.centerX + 90,
    y: village.centerY + 20,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#4E7454',
    woodTone: '#6F5841',
    variant: 0,
    herbStock: 4,
    medicineStock: 0,
  };
  world.structures.push(hut);

  // Preparo na botica converte 2 ervas -> 1 remédio
  assert.equal(brewMedicineAtHerbalistHut(hut), 2);
  assert.equal(hut.herbStock, 0);
  assert.equal(hut.medicineStock, 2);
  hut.medicineStock = 1;

  const healer = world.agents[0];
  const patient = world.agents[1];
  healer.profession = 'Curandeiro';
  healer.x = village.centerX;
  healer.y = village.centerY;
  healer.action = 'healing';
  healer.targetId = patient.id;
  healer.actionTimer = 1.55;
  healer.magicHealCooldown = 0;

  patient.x = village.centerX + 18;
  patient.y = village.centerY;
  patient.needs.health = 50;
  patient.hp = Math.round(patient.maxHp * 0.5);
  patient.healCooldown = 0;
  patient.condition = {
    kind: 'winter_fever',
    severity: 50,
    daysLeft: 3,
  };

  assert.equal(shouldUseHerbalistMedicine(patient), true, 'paciente doente deve exigir medicina natural');

  // Passo de cura consome 1 remédio e remove a doença
  stepWorld(world, 0.12);
  assert.equal(hut.medicineStock, 0, 'curandeiro deve consumir 1 remédio da Botica');
  assert.equal(patient.condition, null, 'remédio natural deve curar a doença do paciente');

  // Sem remédio na Botica e HP < 65%, usa Cura Mágica e entra em cooldown de 6–8s
  patient.needs.health = 55;
  patient.hp = Math.round(patient.maxHp * 0.55);
  patient.healCooldown = 0;
  healer.action = 'healing';
  healer.targetId = patient.id;
  healer.actionTimer = 1.55;
  assert.equal(canUseMagicHeal(healer, patient), true);

  stepWorld(world, 0.12);
  assert.ok(
    (healer.magicHealCooldown ?? 0) >= 5.5 && (healer.magicHealCooldown ?? 0) <= 8.2,
    `cura mágica deve aplicar cooldown de 6–8s, obteve ${healer.magicHealCooldown}`
  );
  assert.equal(canUseMagicHeal(healer, patient), false, 'cura mágica deve ficar indisponível durante cooldown');
});

test('78. v0.23.0 (Passo 6A.1): Corpos transitórios, carnívoro em feeding (+HP & consumedCorpseIds) e migração de save', async () => {
  const { registerWorldCorpse, stepMonsters } = await import('./monsters');
  const { createRng } = await import('./mapGenerator');
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');

  const world = createWorldState(61004, 'winding_river');
  const rng = createRng(61004);
  world.agents = [];
  world.monsters = [];

  const wolfX = 6200;
  const wolfY = 2600;
  world.monsters.push({
    id: 'mon_wolf_feed',
    species: 'wolf',
    name: 'Lobo Cinzento',
    isBoss: false,
    dangerTier: 1,
    x: wolfX,
    y: wolfY,
    vx: 0,
    vy: 0,
    facing: 1,
    walkPhase: 0,
    state: 'idle',
    stateTimer: 2,
    homeX: wolfX,
    homeY: wolfY,
    leashRadius: 300,
    targetPos: null,
    aggroTargetId: null,
    hp: 10,
    maxHp: 20,
    armorClass: 12,
    stats: { vig: 5, agi: 6, ast: 3, cor: 5 },
    attackBonus: 3,
    damageDie: 6,
    damageBonus: 1,
    combatCooldown: 0,
    attackCooldownMax: 1.4,
    attackCount: 0,
    attackAnimTimer: 0,
    hitAnimTimer: 0,
    regenTimer: 0,
    fireSuppressedTimer: 0,
    dungeonId: null,
    fadeTimer: 0,
    canEnterCentralChunk: false,
  });

  registerWorldCorpse(world, {
    entityId: 'prey_corpse_1',
    kind: 'animal',
    subKind: 'deer',
    x: wolfX + 12,
    y: wolfY + 2,
    ttl: 22,
  });
  assert.equal((world.corpses ?? []).length, 1);

  let enteredFeeding = false;
  for (let i = 0; i < 90; i++) {
    stepMonsters(world, 0.1, rng, () => {});
    if (world.monsters[0].state === 'feeding') {
      enteredFeeding = true;
    }
    if ((world.corpses ?? []).length === 0) break;
  }

  assert.equal(enteredFeeding, true, 'lobo carnívoro deve entrar em estado feeding sobre o corpo próximo');
  assert.equal((world.corpses ?? []).length, 0, 'corpo deve ser removido após ser devorado');
  assert.ok(
    world.consumedCorpseIds?.includes('prey_corpse_1'),
    'consumedCorpseIds deve sinalizar remoção visual para corpseManager'
  );
  assert.ok(
    world.monsters[0].hp >= 12 && world.monsters[0].hp <= 13,
    `lobo deve recuperar +10-15% de maxHp (20 -> +2..3 HP), obteve ${world.monsters[0].hp}`
  );

  // Save/Load: corpos transitórios somem no save (0 bytes) e saves legados migram defensivamente
  registerWorldCorpse(world, {
    entityId: 'transient_drop',
    kind: 'animal',
    subKind: 'rabbit',
    x: wolfX,
    y: wolfY,
  });
  const saved = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.envelope.world.corpses?.length, 0, 'corpos transitórios não devem ser persistidos no save');
    assert.equal(parsed.envelope.world.consumedCorpseIds?.length, 0);
  }
});

test('79. v0.24.0 (Passo 6A.2): Torre de Vigia detecta raid goblin e monstro antecipadamente e rotaciona vigias', async () => {
  const {
    assignOrRotateWatchtowerGuards,
    checkWatchtowerEarlyDetection,
    getWatchtowerDetectionRadius,
    WATCHTOWER_DETECT_RADIUS,
    WATCHTOWER_MANNED_DETECT_RADIUS,
  } = await import('./settlement6A');
  const { createNewbornAgent } = await import('./villages');

  const world = createWorldState(62001, 'winding_river');
  const village = world.villages[0];
  world.monsters = [];

  // Garante 8 adultos saudáveis na aldeia
  const existingNames = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 8) {
    const extra = createNewbornAgent(
      `agt_wt_${world.nextId++}`,
      village.id,
      null,
      village.centerX + 40,
      village.centerY + 20,
      existingNames,
      () => 0.4
    );
    extra.lifeStage = 'adult';
    extra.age = 24;
    extra.personality = 'Corajoso';
    extra.needs.energy = 90;
    extra.needs.hunger = 15;
    extra.needs.health = 100;
    world.agents.push(extra);
  }
  for (const h of world.agents) {
    if (h.species === 'human') {
      h.lifeStage = 'adult';
      h.age = 25;
      h.personality = 'Corajoso';
      h.isInsideHouse = false;
      h.needs.energy = 90;
      h.needs.hunger = 15;
      h.needs.health = 100;
      h.action = 'wandering';
    }
  }

  const tower: Structure = {
    id: `str_${world.nextId++}`,
    kind: 'watchtower_wood',
    name: 'Torre de Vigia 1',
    villageId: village.id,
    x: village.centerX + 260,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#5B4330',
    woodTone: '#7C5838',
    variant: 0,
    assignedWatcherId: null,
  };
  world.structures.push(tower);

  // Sem vigia: alcance passivo 520px
  assert.equal(getWatchtowerDetectionRadius(tower, world), WATCHTOWER_DETECT_RADIUS);

  // Rotação escala 1 vigia elegível e amplia alcance para 640px quando no posto
  const assignedFirst = assignOrRotateWatchtowerGuards(world);
  assert.equal(assignedFirst, true, 'deve escalar um vigia para a Torre de Vigia');
  const firstWatcherId = tower.assignedWatcherId;
  assert.ok(firstWatcherId, 'tower.assignedWatcherId deve estar preenchido');
  const firstWatcher = world.agents.find((a) => a.id === firstWatcherId)!;
  assert.equal(firstWatcher.action, 'watching');
  firstWatcher.x = tower.x;
  firstWatcher.y = tower.y + 12;
  assert.equal(getWatchtowerDetectionRadius(tower, world), WATCHTOWER_MANNED_DETECT_RADIUS);

  // Rotação excluindo vigia anterior troca para outro habitante
  tower.assignedWatcherId = null;
  firstWatcher.action = 'wandering';
  const assignedSecond = assignOrRotateWatchtowerGuards(world, firstWatcherId);
  assert.equal(assignedSecond, true, 'deve rotacionar para outro vigia');
  const secondWatcherId = tower.assignedWatcherId;
  assert.ok(secondWatcherId && secondWatcherId !== firstWatcherId, 'deve rotacionar para outro vigia');
  const secondWatcher = world.agents.find((a) => a.id === secondWatcherId)!;
  secondWatcher.x = tower.x;
  secondWatcher.y = tower.y + 12;

  // Monstro a 580px da torre (> 520px passivo, <= 640px guarnecido) é detectado antecipadamente
  world.monsters.push({
    id: 'mon_wt_scout',
    species: 'wolf',
    name: 'Lobo Batedor',
    isBoss: false,
    dangerTier: 1,
    x: tower.x + 580,
    y: tower.y,
    vx: 0,
    vy: 0,
    facing: -1,
    walkPhase: 0,
    state: 'patrolling',
    stateTimer: 2,
    homeX: tower.x + 580,
    homeY: tower.y,
    leashRadius: 300,
    targetPos: null,
    aggroTargetId: null,
    hp: 20,
    maxHp: 20,
    armorClass: 12,
    stats: { vig: 5, agi: 6, ast: 3, cor: 5 },
    attackBonus: 3,
    damageDie: 6,
    damageBonus: 1,
    combatCooldown: 0,
    attackCooldownMax: 1.4,
    attackCount: 0,
    attackAnimTimer: 0,
    hitAnimTimer: 0,
    regenTimer: 0,
    fireSuppressedTimer: 0,
    dungeonId: null,
    fadeTimer: 0,
    canEnterCentralChunk: true,
  });

  // Raid goblin a 500px da torre dispara alerta antecipado
  const raider = createNewbornAgent(
    `gob_wt_${world.nextId++}`,
    'camp_wt_1',
    null,
    tower.x + 500,
    tower.y + 10,
    existingNames,
    () => 0.5
  );
  raider.species = 'goblin';
  raider.lifeStage = 'adult';
  raider.age = 18;
  world.agents.push(raider);
  world.activeGoblinRaid = {
    id: 'raid_wt_1',
    campId: 'camp_wt_1',
    targetVillageId: village.id,
    phase: 'marching',
    raiderIds: [raider.id],
    initialRaiderCount: 1,
    startedDay: 12,
    lootStolen: 0,
    alertedVillage: false,
  };

  const result = checkWatchtowerEarlyDetection(world, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  assert.equal(result.detectedRaid, true, 'torre deve detectar raid goblin antecipadamente');
  assert.equal(world.activeGoblinRaid?.alertedVillage, true, 'raid deve ser marcado como alertado pela torre');
  assert.ok(result.detectedMonsterIds.includes('mon_wt_scout'), 'torre guarnecida deve detectar monstro a 580px');
  assert.ok(result.ralliedDefenders >= 1, 'defensores devem ser mobilizados antecipadamente');
});

test('80. v0.24.0 (Passo 6A.2): Posto Avançado (1/chunk > 900px, imune a emboscada) e Memorial (teto rígido 5 lápides + memorial_comfort)', async () => {
  const {
    buildOutpostShelter,
    canPlaceOutpostShelter,
    completeMemorialVisit,
    MAX_MEMORIAL_GRAVESTONES,
    recordDeceasedInMemorial,
  } = await import('./settlement6A');
  const { tryTriggerNightAmbush } = await import('./monsters');
  const { createNewbornAgent } = await import('./villages');

  const world = createWorldState(62002, 'winding_river');
  const village = world.villages[0];
  world.time.totalDays = 14;

  // 1. Posto Avançado rejeitado no chunk central / <= 900px
  assert.equal(
    canPlaceOutpostShelter(world, village.centerX + 300, village.centerY),
    false,
    'posto avançado não pode ser construído perto da aldeia'
  );

  // Encontra um ponto seco no chunk periférico direito (> 900px do centro)
  let dryX = 5600;
  let dryY = 2400;
  for (let x = 5200; x <= 6800; x += 120) {
    for (let y = 1800; y <= 3000; y += 120) {
      if (canPlaceOutpostShelter(world, x, y)) {
        dryX = x;
        dryY = y;
        break;
      }
    }
  }
  const outpost1 = buildOutpostShelter(world, dryX, dryY);
  assert.ok(outpost1, 'deve construir Posto Avançado em chunk periférico seco > 900px');
  assert.equal(outpost1.kind, 'outpost_shelter');

  // Rejeita 2º posto no mesmo chunk periférico
  const outpostDup = buildOutpostShelter(world, dryX + 140, dryY + 120);
  assert.equal(outpostDup, null, 'limite máximo de 1 Posto Avançado por chunk periférico');

  // Descansar ao lado do Posto Avançado é imune a emboscada noturna (mesmo com > 6 vivos e rng=0)
  const existingNames = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 8) {
    const extra = createNewbornAgent(
      `agt_op_${world.nextId++}`,
      village.id,
      null,
      village.centerX,
      village.centerY,
      existingNames,
      () => 0.5
    );
    extra.lifeStage = 'adult';
    world.agents.push(extra);
  }
  const scout = world.agents[0];
  scout.x = outpost1.x + 24;
  scout.y = outpost1.y + 12;
  scout.isInsideHouse = false;
  scout.activeCamp = null;
  scout.lastAmbushDay = -999;
  const ambushResult = tryTriggerNightAmbush(scout, world, () => 0);
  assert.equal(ambushResult, null, 'habitante descansando junto ao Posto Avançado deve ser imune a emboscadas');

  // 2. Memorial: 7 mortes humanas sem clã compartilham 1 única Lápide Comum dos Viajantes (v0.25.4) e gravam todos os 7 nomes
  const fallenNames: string[] = [];
  for (let i = 0; i < 7; i++) {
    const fakeFallen = {
      ...scout,
      id: `agt_fallen_${i}`,
      name: `Ancestral ${i + 1}`,
      species: 'human' as const,
      clanId: null,
      alive: false,
    };
    fallenNames.push(fakeFallen.name);
    recordDeceasedInMemorial(world, fakeFallen);
  }
  const gravestones = world.structures.filter((s) => s.kind === 'memorial_gravestone');
  assert.equal(
    gravestones.length,
    1,
    `v0.25.4: aldeões sem clã devem compartilhar 1 Lápide Comum dos Viajantes (dentro do teto ${MAX_MEMORIAL_GRAVESTONES})`
  );
  const recordedNames = gravestones.flatMap((g) => g.memorialNames ?? []);
  for (const name of fallenNames) {
    assert.ok(recordedNames.includes(name), `nome ${name} deve estar inscrito em memorialNames`);
  }

  // Visita ao memorial concede memória memorial_comfort
  const mourner = world.agents[1];
  mourner.moodMemories = [];
  completeMemorialVisit(mourner, gravestones[0], world);
  assert.ok(
    mourner.moodMemories.some((m) => m.kind === 'memorial_comfort'),
    'visita ao memorial deve conceder memória memorial_comfort'
  );
});

test('81. v0.24.0 (Passo 6A.2): Trilhas Orgânicas (+15% velocidade, Base64 ~1.8KB, decaimento e fallback defensivo no save)', async () => {
  const { getAgentSpeed } = await import('./engine');
  const {
    decayOrganicTrailsDaily,
    getExpectedTrailsByteLength,
    getTrailLevelAt,
    recordTrailFootstep,
    TRAIL_SPEED_BONUS_MULTIPLIER,
    validateOrganicTrails,
  } = await import('./trails');
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');

  const world = createWorldState(62003, 'winding_river');
  const agent = world.agents[0];
  agent.x = world.villages[0].centerX + 120;
  agent.y = world.villages[0].centerY + 40;

  assert.ok(world.organicTrails, 'novo mundo deve inicializar organicTrails');
  const expectedBytes = getExpectedTrailsByteLength(world.organicTrails.cols, world.organicTrails.rows);
  assert.equal(expectedBytes, 1350, 'grade 90×60 de 2 bits deve ocupar 1350 bytes');
  assert.equal(world.organicTrails.data.length, 1800, 'Base64 deve ter exatos 1800 caracteres (~1.8 KB)');

  // Sem trilha: velocidade base
  const baseSpeed = getAgentSpeed(agent, world);
  assert.equal(getTrailLevelAt(world, agent.x, agent.y), 0);

  // Acumula passos até nível 2+ na célula
  recordTrailFootstep(world, agent.x, agent.y, 12);
  const levelAfterSteps = getTrailLevelAt(world, agent.x, agent.y);
  assert.ok(levelAfterSteps >= 1, `trilha deve subir de nível após passos (atual=${levelAfterSteps})`);

  // Com trilha: +15% de velocidade
  const trailSpeed = getAgentSpeed(agent, world);
  assert.ok(
    Math.abs(trailSpeed / baseSpeed - TRAIL_SPEED_BONUS_MULTIPLIER) < 0.001,
    `velocidade em trilha deve aplicar +15% (esperado ${TRAIL_SPEED_BONUS_MULTIPLIER}, obtido ${(trailSpeed / baseSpeed).toFixed(4)})`
  );

  // Decaimento diário suave reduz trilhas eventualmente até 0
  for (let d = 0; d < 12; d++) {
    decayOrganicTrailsDaily(world);
  }
  assert.equal(getTrailLevelAt(world, agent.x, agent.y), 0, 'trilha sem uso deve decair gradualmente até 0');

  // Validação defensiva contra Base64 corrompido no save
  assert.equal(validateOrganicTrails({ cols: 90, rows: 60, cellSize: 80, data: '!!!corrompido!!!' }), null);
  const serialized = serializeWorldSave(world);
  const corruptedObj = JSON.parse(serialized.json);
  corruptedObj.world.organicTrails = { cols: 90, rows: 60, cellSize: 80, data: 'INVALID_BASE64' };
  const parsed = parseWorldSaveJson(JSON.stringify(corruptedObj));
  assert.equal(parsed.ok, true, 'save com organicTrails corrompido deve carregar com fallback seguro');
  if (parsed.ok) {
    assert.equal(parsed.migrated, true);
    assert.equal(parsed.envelope.world.organicTrails?.data.length, 1800);
  }
});

test('82. v0.24.0 (Passo 6A.2): Festivais Sazonais (+12 Fé, humor coletivo, reunião na fogueira e trava anual)', async () => {
  const {
    canStartSeasonalFestival,
    FESTIVAL_FAITH_BONUS,
    startSeasonalFestival,
    stepSeasonalFestival,
  } = await import('./settlement6A');
  const { createNewbornAgent } = await import('./villages');

  const world = createWorldState(62004, 'winding_river');
  const village = world.villages[0];
  world.structures.push({
    id: `str_${world.nextId++}`,
    kind: 'campfire',
    name: 'Fogueira Central',
    villageId: village.id,
    x: village.centerX,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#7A5434',
    woodTone: '#7A5434',
    variant: 0,
  });

  // Bloqueado nos Dias 1–7 e <= 6 humanos
  assert.equal(canStartSeasonalFestival(world), false, 'festival bloqueado no Dia 1 com 5 humanos');

  world.time.totalDays = 10;
  world.time.year = 1;
  const existingNames = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 8) {
    const extra = createNewbornAgent(
      `agt_fest_${world.nextId++}`,
      village.id,
      null,
      village.centerX + 60,
      village.centerY + 20,
      existingNames,
      () => 0.5
    );
    extra.lifeStage = 'adult';
    world.agents.push(extra);
  }
  for (const h of world.agents) {
    if (h.species === 'human') {
      h.isInsideHouse = false;
      h.needs.hunger = 20;
      h.needs.health = 100;
      h.x = village.centerX + 80;
      h.y = village.centerY + 20;
    }
  }

  assert.equal(canStartSeasonalFestival(world), true, 'festival liberado após Dia 8 e > 6 humanos');

  world.divineFaith = 60;
  const started = startSeasonalFestival(world, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  assert.equal(started, true);
  assert.ok(world.activeFestival, 'activeFestival deve estar ativo');
  assert.equal(world.divineFaith, 60 + FESTIVAL_FAITH_BONUS, 'festival deve conceder +12 Fé');
  assert.equal(world.lastFestivalYear, 1);

  const celebratingCount = world.agents.filter((a) => a.alive && a.action === 'celebrating').length;
  assert.ok(celebratingCount >= 6, `habitantes devem se reunir celebrando (atual=${celebratingCount})`);
  assert.ok(
    world.agents
      .filter((a) => a.alive && a.species === 'human')
      .every((a) => a.moodMemories?.some((m) => m.kind === 'festival')),
    'todos os humanos vivos devem receber memória festival'
  );

  // Após término do festival, trava anual impede repetição no mesmo ano
  stepSeasonalFestival(world, 60);
  assert.equal(world.activeFestival, null, 'festival deve encerrar quando remainingSec zera');
  assert.equal(canStartSeasonalFestival(world), false, 'não deve repetir festival no mesmo ano');
  world.time.year = 2;
  assert.equal(canStartSeasonalFestival(world), true, 'festival volta a ficar disponível no Ano 2');
});

test('83. v0.24.0 (Passo 6A.2): Eventos Pt.2 (Estação Farta, Praga, Surto de Febre, Lua de Sangue) + Narradores e Proteção Inicial', async () => {
  const {
    maybeTriggerWorldEventPt2,
    triggerBloodMoonEvent,
    triggerBountifulSeasonEvent,
    triggerCropBlightEvent,
    triggerWinterFeverOutbreakEvent,
  } = await import('./worldEvents');
  const { updateFarmPlots } = await import('./professions');
  const { createNewbornAgent } = await import('./villages');

  const world = createWorldState(62005, 'winding_river', 'classic');
  const village = world.villages[0];

  // 1. Crises bloqueadas nos Dias 1–7 / <= 6 humanos
  world.time.totalDays = 3;
  assert.equal(triggerCropBlightEvent(world, () => 0.1), null, 'praga bloqueada na proteção inicial');
  assert.equal(triggerWinterFeverOutbreakEvent(world, () => 0.1), null, 'surto bloqueado na proteção inicial');
  assert.equal(triggerBloodMoonEvent(world, () => 0.1), null, 'lua de sangue bloqueada na proteção inicial');

  // Eleva população para 8 e Dia 15
  world.time.totalDays = 15;
  const existingNames = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 8) {
    const extra = createNewbornAgent(
      `agt_ev2_${world.nextId++}`,
      village.id,
      null,
      village.centerX + 40,
      village.centerY + 20,
      existingNames,
      () => 0.5
    );
    extra.lifeStage = 'adult';
    extra.age = 24;
    world.agents.push(extra);
  }
  for (const h of world.agents) {
    if (h.species === 'human') {
      h.lifeStage = 'adult';
      h.age = 24;
      h.condition = null;
    }
  }

  // 2. Estação Farta (+45% crescimento de horta) vs. Praga (-55% crescimento de horta)
  world.farmPlots = [
    {
      id: 'plot_ev_1',
      villageId: village.id,
      x: village.centerX + 280,
      y: village.centerY,
      width: 56,
      height: 34,
      stage: 'growing',
      growth: 10,
      tended: 80,
      cropKind: 'wheat',
    },
  ];
  const getActiveEventKind = () => world.activeWorldEvent?.kind ?? null;
  world.activeWorldEvent = null;
  updateFarmPlots(world, 10);
  const normalDelta = world.farmPlots[0].growth - 10;

  assert.ok(triggerBountifulSeasonEvent(world, () => 0.5), 'Estação Farta deve ativar');
  assert.equal(getActiveEventKind(), 'bountiful_season');
  world.farmPlots[0].growth = 10;
  updateFarmPlots(world, 10);
  const bountifulDelta = world.farmPlots[0].growth - 10;
  assert.ok(
    bountifulDelta > normalDelta * 1.35,
    `Estação Farta deve acelerar horta ~+45% (normal=${normalDelta.toFixed(2)}, farta=${bountifulDelta.toFixed(2)})`
  );

  // Crise Praga aplica cooldown global no narrador Classic
  world.activeWorldEvent = null;
  world.globalCrisisCooldownUntilDay = -999;
  assert.ok(triggerCropBlightEvent(world, () => 0.5), 'Praga na Lavoura deve ativar');
  assert.equal(getActiveEventKind(), 'crop_blight');
  assert.ok(
    (world.globalCrisisCooldownUntilDay ?? -999) > world.time.totalDays,
    'crise em Crônica Clássica deve registrar cooldown global'
  );
  world.farmPlots[0].growth = 10;
  updateFarmPlots(world, 10);
  const blightDelta = world.farmPlots[0].growth - 10;
  assert.ok(
    blightDelta < normalDelta * 0.55,
    `Praga nas Lavouras deve reduzir crescimento ~-55% (normal=${normalDelta.toFixed(2)}, praga=${blightDelta.toFixed(2)})`
  );

  // Cooldown global bloqueia nova crise em Classic, mas Chaos ignora cooldown global
  world.activeWorldEvent = null;
  assert.equal(triggerBloodMoonEvent(world, () => 0.5), null, 'Classic deve bloquear 2ª crise durante cooldown');
  world.storytellerId = 'chaos';
  assert.ok(triggerBloodMoonEvent(world, () => 0.5), 'Caos Selvagem deve ignorar cooldown global');
  assert.equal(getActiveEventKind(), 'blood_moon');

  // Surto de Febre no Inverno infecta adultos elegíveis (conectado à Botica)
  world.activeWorldEvent = null;
  world.time.season = 'Inverno';
  assert.ok(triggerWinterFeverOutbreakEvent(world, () => 0.2), 'Surto de Febre deve ativar');
  const infected = world.agents.filter((a) => a.alive && a.condition?.kind === 'winter_fever');
  assert.ok(infected.length >= 1, 'Surto de Febre deve infectar adultos com winter_fever');

  // Vale Sereno favorece Estação Farta via maybeTriggerWorldEventPt2
  world.storytellerId = 'serene';
  world.activeWorldEvent = null;
  world.globalCrisisCooldownUntilDay = 999;
  world.lastWorldEventDay = -999;
  world.time.season = 'Primavera';
  const serenePicked = maybeTriggerWorldEventPt2(world, () => 0.02);
  assert.ok(serenePicked, 'Vale Sereno deve disparar evento positivo');
  assert.equal(getActiveEventKind(), 'bountiful_season', 'Vale Sereno sob cooldown de crise deve favorecer Estação Farta');
});

test('84. v0.25.0 (Passo 6B.1): Visual do Mercador (3 sprites), Caravana Itinerante (compra 65%, ágio +20%, Mapa da Névoa, partida e Narradores)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { LAZY_SPRITE_FALLBACK_PATHS } = await import('../render/spriteAssets');
  const { PAPER_DOLL_ANCHORS } = await import('../render/paperDoll');
  const {
    CARAVAN_DEFAULT_MARKUP,
    CARAVAN_FOG_MAP_BASE_PRICE,
    CARAVAN_MIN_DAY,
    CARAVAN_SURPLUS_BUY_RATIO,
    buyCaravanFogMap,
    getCaravanArrivalChance,
    getCaravanCooldownDays,
    maybeSpawnMerchantCaravan,
    sellSurplusToCaravan,
    spawnMerchantCaravan,
    stepMerchantCaravan,
  } = await import('./caravan');
  const { base64ToUint8Array } = await import('./fogOfWar');

  // 1. Assets do Mercador e Carroça registrados no manifest.json, disco e PAPER_DOLL_ANCHORS
  const manifestRaw = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public/sprites/manifest.json'), 'utf-8')
  ) as { sprites: Record<string, string> };

  for (const key of ['hat_merchant', 'outfit_merchant', 'back_merchant_pack', 'merchant_wagon'] as const) {
    assert.ok(LAZY_SPRITE_FALLBACK_PATHS[key], `${key} deve constar em LAZY_SPRITE_FALLBACK_PATHS`);
    const url = manifestRaw.sprites[key];
    assert.ok(url && url.endsWith(`/${key}.webp`), `${key} deve constar no manifest.json`);
    const filePath = path.resolve(process.cwd(), 'public', url.replace(/^\//, ''));
    assert.equal(fs.existsSync(filePath), true, `arquivo ${url} deve existir em public/sprites`);
  }
  assert.ok(PAPER_DOLL_ANCHORS.hat_merchant, 'PAPER_DOLL_ANCHORS deve incluir hat_merchant');
  assert.ok(PAPER_DOLL_ANCHORS.outfit_merchant, 'PAPER_DOLL_ANCHORS deve incluir outfit_merchant');
  assert.ok(PAPER_DOLL_ANCHORS.back_merchant_pack, 'PAPER_DOLL_ANCHORS deve incluir back_merchant_pack');

  // 2. Caravana bloqueada antes do Dia 8
  const world = createWorldState(63101, 'winding_river', 'classic');
  world.time.totalDays = CARAVAN_MIN_DAY - 1;
  assert.equal(
    maybeSpawnMerchantCaravan(world, () => 0.01),
    null,
    'Caravana não deve spawnar antes do Dia 8'
  );

  // 3. Peso de Narradores: Vale Sereno tem cooldown menor e maior probabilidade
  const sereneWorld = createWorldState(63101, 'winding_river', 'serene');
  assert.ok(
    getCaravanCooldownDays(sereneWorld) < getCaravanCooldownDays(world),
    'Vale Sereno deve ter cooldown menor de Caravana que Crônica Clássica'
  );
  assert.ok(
    getCaravanArrivalChance(sereneWorld) > getCaravanArrivalChance(world),
    'Vale Sereno deve ter maior chance diária de Caravana'
  );

  // 4. Spawn seguro em terra seca após Dia 8 com ágio +20% e Mapa da Névoa
  world.time.totalDays = 10;
  const caravan = spawnMerchantCaravan(world, () => 0.35, undefined, true);
  assert.ok(caravan, 'Caravana deve spawnar no Dia 10');
  assert.equal(caravan!.markupMultiplier, CARAVAN_DEFAULT_MARKUP, 'Caravana inicia com ágio +20% (1.2)');
  assert.equal(caravan!.fogMapOffer, 1, 'Caravana deve oferecer 1 Mapa da Névoa');
  assert.equal(
    isPointInWater(caravan!.anchorX, caravan!.anchorY, world.map, 30),
    false,
    'Caravana deve estacionar em terra firme fora da água'
  );

  // 5. Compra de excedentes a 65% (incluindo peles + dungeonLoot / Coroa Amassada)
  const { createDefaultBag } = await import('./inventory');
  const village = world.villages[0];
  village.pelts = 6;
  const seller = world.agents.find((a) => a.alive && a.species === 'human')!;
  seller.coins = 50;
  seller.bag = seller.bag ?? createDefaultBag();
  seller.bag.dungeonLoot = 2;
  const sale = sellSurplusToCaravan(world);
  assert.ok(sale.coinsEarned > 0, 'venda de excedentes/tesouros deve gerar moedas');
  assert.equal(sale.peltsSold, 4, 'deve vender excedente de peles preservando reserva de 2');
  assert.equal(sale.treasuresSold, 2, 'deve liquidar os 2 tesouros (dungeonLoot)');
  assert.equal(seller.bag?.dungeonLoot, 0, 'tesouro dungeonLoot deve ser liquidado na Caravana');
  assert.ok(
    CARAVAN_SURPLUS_BUY_RATIO === 0.65 && seller.coins > 50,
    'pagamento de tesouros a 65% deve creditar moedas no aldeão'
  );

  // 6. Compra do Mapa da Névoa (25 moedas base × 1.2 = 30 moedas) revela setor inexplorado
  const countRevealedBits = (): number => {
    const bytes = base64ToUint8Array(world.fogOfWar!.exploredData);
    let total = 0;
    for (let i = 0; i < bytes.length; i++) {
      let b = bytes[i];
      while (b) {
        total += b & 1;
        b >>= 1;
      }
    }
    return total;
  };
  const exploredBefore = countRevealedBits();
  seller.coins = 60;
  const mapResult = buyCaravanFogMap(world, seller, () => 0.4);
  assert.equal(mapResult.ok, true, 'aldeão com moedas suficientes deve comprar Mapa da Névoa');
  assert.equal(mapResult.cost, Math.round(CARAVAN_FOG_MAP_BASE_PRICE * CARAVAN_DEFAULT_MARKUP));
  assert.equal(seller.coins, 60 - mapResult.cost);
  assert.equal(caravan!.fogMapOffer, 0);
  assert.ok(
    countRevealedBits() > exploredBefore,
    'Mapa da Névoa deve revelar células inexploradas na Névoa de Guerra'
  );

  // 7. Partida automática após departDay limpa world.merchantCaravan
  world.time.totalDays = caravan!.departDay;
  for (let i = 0; i < 60 && world.merchantCaravan; i++) {
    stepMerchantCaravan(world, 0.5);
  }
  assert.equal(world.merchantCaravan, null, 'Caravana deve partir e encerrar visita após departDay');
});

test('85. v0.25.0 (Passo 6B.1): 4 Elites (Rei Slime divide em 2, Lobo Alfa, Aranha Matriarca, Cavaleiro Esqueleto), Dungeons, Guilda e Gaveta Divina', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { LAZY_SPRITE_FALLBACK_PATHS } = await import('../render/spriteAssets');
  const { ACTIVE_ECONOMY_STAGES, MONSTER_DROP_TABLE } = await import('./economyTable');
  const {
    MONSTER_CATALOG,
    createMonsterEntity,
    getMaxGlobalMonsters,
    resolveAgentAttackMonster,
    updateDungeonsDaily,
  } = await import('./monsters');
  const { refreshGuildQuestBoard } = await import('./guild');
  const { createNewbornAgent } = await import('./villages');
  const { CREATURE_SUMMON_COSTS, summonDivineCreature } = await import('./divinePowers');

  // 1. Mantém ACTIVE_ECONOMY_STAGES (5A, 5B, 6A, 6C) e registra 4 Elites em MONSTER_DROP_TABLE, MONSTER_CATALOG e sprites
  assert.deepEqual([...ACTIVE_ECONOMY_STAGES].sort(), ['5A', '5B', '6A', '6C']);
  const manifestRaw = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public/sprites/manifest.json'), 'utf-8')
  ) as { sprites: Record<string, string> };

  const eliteList = ['king_slime', 'alpha_wolf', 'spider_matriarch', 'skeleton_knight'] as const;
  const eliteSpriteKeys = {
    king_slime: 'boss_king_slime',
    alpha_wolf: 'monster_alpha_wolf',
    spider_matriarch: 'monster_spider_matriarch',
    skeleton_knight: 'monster_skeleton_knight',
  } as const;

  for (const species of eliteList) {
    const spec = MONSTER_CATALOG[species];
    assert.ok(spec, `${species} deve estar em MONSTER_CATALOG`);
    assert.equal(spec.dangerTier, 3, `${species} deve ser dangerTier 3`);
    assert.equal(spec.isBoss, true, `${species} deve ter isBoss=true`);
    assert.ok(MONSTER_DROP_TABLE[species], `${species} deve constar em MONSTER_DROP_TABLE`);

    const spriteKey = eliteSpriteKeys[species];
    assert.ok(LAZY_SPRITE_FALLBACK_PATHS[spriteKey], `${spriteKey} deve estar em LAZY_SPRITE_FALLBACK_PATHS`);
    const url = manifestRaw.sprites[spriteKey];
    assert.equal(url, `/sprites/${spriteKey}.webp`);
    assert.equal(
      fs.existsSync(path.resolve(process.cwd(), 'public', url.replace(/^\//, ''))),
      true,
      `arquivo ${url} deve existir em public/sprites`
    );
  }

  // 2. Rei Slime divide-se em 2 Slimes comuns ao morrer em terra seca e respeita teto MAX_GLOBAL_MONSTERS
  const world = createWorldState(63102, 'winding_river', 'classic');
  const village = world.villages[0];
  world.monsters = [];
  const kingSlime = createMonsterEntity(
    'mon_king_slime_test',
    'king_slime',
    village.centerX + 80,
    village.centerY + 40,
    null,
    () => 0.4
  );
  kingSlime.hp = 1;
  kingSlime.armorClass = 1;
  world.monsters.push(kingSlime);
  const killer = world.agents.find((a) => a.alive && a.species === 'human')!;
  killer.x = kingSlime.x - 16;
  killer.y = kingSlime.y;
  killer.stats.vig = 10;
  killer.stats.cor = 10;
  resolveAgentAttackMonster(killer, kingSlime, 'sword', world, () => 0.99);

  assert.equal(kingSlime.state, 'dead', 'Rei Slime deve morrer ao receber golpe fatal');
  const spawnedSlimes = world.monsters.filter(
    (m) => m.species === 'slime' && m.state !== 'dead' && m.hp > 0
  );
  assert.equal(spawnedSlimes.length, 2, 'Rei Slime deve se dividir em exatamente 2 Slimes ao morrer');
  for (const s of spawnedSlimes) {
    assert.equal(isPointInWater(s.x, s.y, world.map, 10), false, 'Slimes divididos devem nascer em terra seca');
  }

  // Respeito rigoroso ao teto dinâmico getMaxGlobalMonsters(world) (padrão 36)
  const cap = getMaxGlobalMonsters(world);
  while (world.monsters.filter((m) => m.state !== 'dead' && m.hp > 0).length < cap) {
    world.monsters.push(
      createMonsterEntity(
        `mon_cap_${world.nextId++}`,
        'slime',
        village.centerX + 120,
        village.centerY + 50,
        null,
        () => 0.5
      )
    );
  }
  const kingSlimeAtCap = createMonsterEntity(
    'mon_king_slime_cap',
    'king_slime',
    village.centerX + 90,
    village.centerY + 40,
    null,
    () => 0.4
  );
  kingSlimeAtCap.hp = 1;
  kingSlimeAtCap.armorClass = 1;
  world.monsters.push(kingSlimeAtCap);
  killer.x = kingSlimeAtCap.x - 16;
  killer.y = kingSlimeAtCap.y;
  resolveAgentAttackMonster(killer, kingSlimeAtCap, 'sword', world, () => 0.99);
  const aliveAfterCap = world.monsters.filter((m) => m.state !== 'dead' && m.hp > 0).length;
  assert.ok(
    aliveAfterCap <= cap,
    `divisão do Rei Slime nunca pode exceder getMaxGlobalMonsters (${cap}), obteve ${aliveAfterCap}`
  );

  // 3. Reocupação progressiva de Dungeon por Elite após Dia 12 e >= 7 humanos + contrato da Guilda
  world.monsters = [];
  world.time.totalDays = 18;
  const existingNames = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 8) {
    const extra = createNewbornAgent(
      `agt_elite_${world.nextId++}`,
      village.id,
      null,
      village.centerX + 40,
      village.centerY + 20,
      existingNames,
      () => 0.5
    );
    extra.lifeStage = 'adult';
    extra.age = 24;
    world.agents.push(extra);
  }

  const dungeon = (world.dungeons ?? []).find((d) => !d.isBossLair && !d.isInfinitePortal)!;
  dungeon.state = 'cleared';
  dungeon.guardianSpecies = 'wolf';
  dungeon.clearedDay = 10;
  dungeon.respawnAfterDays = 5;
  updateDungeonsDaily(world, () => 0.1);
  const eliteSpawned = world.monsters.find(
    (m) => m.dungeonId === dungeon.id && m.species === 'alpha_wolf' && m.hp > 0
  );
  assert.ok(eliteSpawned, 'reocupação de covil de lobos após Dia 12 deve poder escalar para Lobo Alfa');

  // Contrato de caça na Guilda reconhece e mira o Elite vivo
  world.structures.push({
    id: 'str_guild_elite_test',
    kind: 'adventurer_guild',
    name: 'Guilda dos Aventureiros',
    villageId: village.id,
    x: village.centerX + 110,
    y: village.centerY + 30,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#526582',
    woodTone: '#8C623D',
    variant: 0,
    guildVault: [],
    guildVaultRelics: [],
    lastQuestRefreshDay: -10,
  });
  world.guildQuests = [];
  refreshGuildQuestBoard(world, () => 0.1);
  assert.ok(
    (world.guildQuests ?? []).some((q) => q.kind === 'hunt' && q.targetId === eliteSpawned!.id),
    'quadro da Guilda deve gerar contrato de caça apontando para o Elite ativo'
  );

  // 4. Gaveta Divina: invocação dos 4 elites respeitando Economia de Fé e Modo Livre
  world.divineFaith = 100;
  for (const species of eliteList) {
    const cost = CREATURE_SUMMON_COSTS[species];
    assert.ok(cost >= 20, `${species} deve ter custo de Fé compatível com Elite (>= 20)`);
  }
  const faithBefore = world.divineFaith;
  const paidRes = summonDivineCreature(
    world,
    'skeleton_knight',
    village.centerX + 100,
    village.centerY + 60,
    false,
    () => 0.5
  );
  assert.equal(paidRes.ok, true, 'invocação paga de Cavaleiro Esqueleto deve ter sucesso');
  assert.equal(
    world.divineFaith,
    faithBefore - CREATURE_SUMMON_COSTS.skeleton_knight,
    'invocação normal deve descontar Fé'
  );

  world.divineFaith = 5;
  const blockedRes = summonDivineCreature(
    world,
    'spider_matriarch',
    village.centerX + 100,
    village.centerY + 60,
    false,
    () => 0.5
  );
  assert.equal(blockedRes.ok, false, 'invocação sem Fé suficiente deve ser bloqueada');
  assert.equal(blockedRes.blockedReason, 'insufficient_faith');

  const freeRes = summonDivineCreature(
    world,
    'spider_matriarch',
    village.centerX + 100,
    village.centerY + 60,
    true,
    () => 0.5
  );
  assert.equal(freeRes.ok, true, 'invocação em Modo Livre deve ignorar Fé insuficiente');
  assert.equal(world.divineFaith, 5, 'Modo Livre não deve consumir Fé');
});

test('86. v0.25.0 (Passo 6B.1): SaveManager round-trip da Caravana e 4 Elites + migração defensiva de saves corrompidos/legados', async () => {
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');
  const { spawnMerchantCaravan } = await import('./caravan');
  const { ELITE_MINI_BOSS_SPECIES, createMonsterEntity } = await import('./monsters');
  const { isPointInCentralChunk } = await import('./mapGenerator');

  // 1. Round-trip limpo de merchantCaravan, lastCaravanDay e os 4 Elites
  const world = createWorldState(63103, 'winding_river', 'serene');
  world.time.totalDays = 14;
  const caravan = spawnMerchantCaravan(world, () => 0.3)!;
  caravan.phase = 'parked';
  caravan.x = caravan.anchorX;
  caravan.y = caravan.anchorY;
  world.monsters = ELITE_MINI_BOSS_SPECIES.map((sp, idx) =>
    createMonsterEntity(
      `mon_save_elite_${idx}`,
      sp,
      world.villages[0].centerX + 140 + idx * 25,
      world.villages[0].centerY + 40,
      null,
      () => 0.4
    )
  );

  const { json } = serializeWorldSave(world, { x: 3600, y: 2400, zoom: 1.5 });
  const parsed = parseWorldSaveJson(json);
  assert.equal(parsed.ok, true, 'save 6B.1 válido deve carregar sem erros');
  if (!parsed.ok) return;

  assert.ok(parsed.envelope.world.merchantCaravan, 'merchantCaravan deve sobreviver ao round-trip');
  assert.equal(parsed.envelope.world.merchantCaravan!.id, caravan.id);
  assert.equal(parsed.envelope.world.merchantCaravan!.phase, 'parked');
  assert.equal(parsed.envelope.world.merchantCaravan!.markupMultiplier, caravan.markupMultiplier);
  assert.equal(parsed.envelope.world.lastCaravanDay, 14);
  for (const sp of ELITE_MINI_BOSS_SPECIES) {
    assert.ok(
      parsed.envelope.world.monsters?.some((m) => m.species === sp),
      `elite ${sp} deve ser preservado no round-trip do save`
    );
  }

  // 2. Migração defensiva: merchantCaravan corrompida (NaN / fase inválida) e espécie desconhecida
  const corruptedObj = JSON.parse(json) as { world: Record<string, unknown> };
  corruptedObj.world.merchantCaravan = {
    id: 'caravan_bad',
    merchantName: 'Inválido',
    phase: 'flying',
    x: null,
    y: 1200,
    anchorX: 3600,
    anchorY: 2400,
    arrivedDay: 10,
    departDay: 12,
    coins: -5,
    markupMultiplier: 99,
  };
  (corruptedObj.world.monsters as Array<Record<string, unknown>>).push({
    id: 'mon_unknown_species',
    species: 'hydra_invalid',
    x: 3600,
    y: 2400,
  });

  const parsedCorrupted = parseWorldSaveJson(JSON.stringify(corruptedObj));
  assert.equal(parsedCorrupted.ok, true, 'save com caravana/monstro corrompidos deve recuperar com segurança');
  if (!parsedCorrupted.ok) return;
  assert.equal(parsedCorrupted.migrated, true);
  assert.equal(
    parsedCorrupted.envelope.world.merchantCaravan,
    null,
    'caravana corrompida deve cair com segurança para null'
  );
  assert.equal(
    parsedCorrupted.envelope.world.monsters?.some((m) => m.id === 'mon_unknown_species'),
    false,
    'espécie de monstro inválida deve ser descartada na migração defensiva'
  );

  // 3. Save legado sem campos 6B.1 carrega sem tocar o Chunk Central (1,1)
  const legacyWorld = createWorldState(63104, 'winding_river', 'classic');
  const centralCountBefore = legacyWorld.resources.filter((r) => isPointInCentralChunk(r.x, r.y)).length;
  const legacyJson = JSON.parse(serializeWorldSave(legacyWorld).json) as {
    world: Record<string, unknown>;
  };
  delete legacyJson.world.merchantCaravan;
  delete legacyJson.world.lastCaravanDay;
  const parsedLegacy = parseWorldSaveJson(JSON.stringify(legacyJson));
  assert.equal(parsedLegacy.ok, true, 'save legado sem campos 6B.1 deve carregar normalmente');
  if (!parsedLegacy.ok) return;
  assert.equal(parsedLegacy.envelope.world.merchantCaravan, null);
  assert.equal(parsedLegacy.envelope.world.lastCaravanDay, -999);
  const centralCountAfter = parsedLegacy.envelope.world.resources.filter((r) =>
    isPointInCentralChunk(r.x, r.y)
  ).length;
  assert.equal(
    centralCountAfter,
    centralCountBefore,
    'migração de save legado não deve alterar recursos do Chunk Central (1,1)'
  );
});

test('87. v0.25.1: Geração procedural real por Seed varia vila, rio, biomas periféricos e preserva invariantes de sobrevivência', () => {
  const villagePositions = new Set<string>();
  const riverOrientations = new Set<string>();
  const riverSides = new Set<string>();
  const biomePermutations = new Set<string>();
  const requiredThemes = [
    'northern_mountains',
    'pine_highlands',
    'rocky_ridges',
    'whispering_woods',
    'sunken_marshes',
    'south_coast',
    'beast_plains',
  ];

  for (let i = 0; i < 20; i++) {
    const seed = 710001 + i * 7919;
    const world = createWorldState(seed, 'winding_river');
    const village = world.villages[0];

    // Vila varia dentro da faixa segura do Chunk Central (1,1) com folga >= 360px das bordas
    assert.ok(
      village.centerX >= 2860 && village.centerX <= 4240,
      `seed ${seed}: village.centerX=${village.centerX} deve ficar em [2860, 4240]`
    );
    assert.ok(
      village.centerY >= 1980 && village.centerY <= 2820,
      `seed ${seed}: village.centerY=${village.centerY} deve ficar em [1980, 2820]`
    );
    assert.equal(
      isPointInWater(village.centerX, village.centerY, world.map, 20),
      false,
      `seed ${seed}: centro da vila não pode cair na água`
    );

    villagePositions.add(`${Math.round(village.centerX / 10)},${Math.round(village.centerY / 10)}`);
    riverOrientations.add(world.map.riverOrientation ?? 'missing');
    if (world.map.riverSide) riverSides.add(world.map.riverSide);

    const chunks = world.map.chunks ?? [];
    assert.equal(chunks.length, 9, `seed ${seed}: deve gerar 9 chunks`);
    const centerChunk = chunks.find((c) => c.col === 1 && c.row === 1);
    assert.equal(centerChunk?.theme, 'settled_valley', `seed ${seed}: chunk (1,1) deve permanecer settled_valley`);

    const peripheralThemes = chunks.filter((c) => !(c.col === 1 && c.row === 1)).map((c) => c.theme);
    biomePermutations.add(peripheralThemes.join('|'));
    for (const theme of requiredThemes) {
      assert.ok(
        peripheralThemes.includes(theme as (typeof peripheralThemes)[number]),
        `seed ${seed}: bioma obrigatório ${theme} deve estar presente nos 8 chunks periféricos`
      );
    }

    // Guardrail climático em row === 0 para winding_river: >= 1 frio/montanha e sem south_coast
    const northRow = chunks.filter((c) => c.row === 0);
    assert.ok(
      northRow.some((c) => c.theme === 'northern_mountains' || c.theme === 'pine_highlands'),
      `seed ${seed}: linha norte (row 0) deve manter >= 1 bioma frio/montanhoso`
    );
    assert.equal(
      northRow.some((c) => c.theme === 'south_coast'),
      false,
      `seed ${seed}: south_coast não deve aparecer na linha norte (row 0) em winding_river`
    );

    // Garantias de sobrevivência do Dia 1 e zero recursos na água
    const nearTrees = world.resources.filter(
      (r) => r.kind === 'tree' && Math.hypot(r.x - village.centerX, r.y - village.centerY) <= 480
    );
    const nearBushes = world.resources.filter(
      (r) => r.kind === 'berry_bush' && Math.hypot(r.x - village.centerX, r.y - village.centerY) <= 480
    );
    assert.ok(nearTrees.length >= 6, `seed ${seed}: >= 6 árvores perto da vila (teve ${nearTrees.length})`);
    assert.ok(nearBushes.length >= 5, `seed ${seed}: >= 5 arbustos perto da vila (teve ${nearBushes.length})`);
    assert.ok(world.animals.length >= 8, `seed ${seed}: >= 8 animais iniciais (teve ${world.animals.length})`);
    for (const r of world.resources) {
      assert.equal(
        isPointInWater(r.x, r.y, world.map, 0),
        false,
        `seed ${seed}: recurso ${r.kind} (${r.id}) não pode nascer na água`
      );
    }
  }

  assert.ok(
    villagePositions.size >= 10,
    `20 seeds devem gerar posições variadas de vila (>= 10, obteve ${villagePositions.size})`
  );
  assert.ok(
    riverOrientations.has('vertical') &&
      riverOrientations.has('horizontal') &&
      (riverOrientations.has('diagonal_nw_se') || riverOrientations.has('diagonal_ne_sw')),
    `20 seeds devem cobrir rios vertical, horizontal e diagonal (obteve: ${[...riverOrientations].join(', ')})`
  );
  assert.ok(
    riverSides.size >= 3,
    `20 seeds devem variar o lado do rio em relação à vila (>= 3 lados, obteve: ${[...riverSides].join(', ')})`
  );
  assert.ok(
    biomePermutations.size >= 8,
    `roleta de biomas deve produzir múltiplas permutações entre seeds (>= 8, obteve ${biomePermutations.size})`
  );

  // green_island permite embaralhamento livre (inclusive south_coast em row === 0 em alguma seed)
  let islandSouthCoastNorth = false;
  for (let i = 0; i < 30; i++) {
    const islandWorld = createWorldState(880001 + i * 3571, 'green_island');
    if (islandWorld.map.chunks?.some((c) => c.row === 0 && c.theme === 'south_coast')) {
      islandSouthCoastNorth = true;
      break;
    }
  }
  assert.equal(
    islandSouthCoastNorth,
    true,
    'green_island deve permitir roleta livre dos 8 biomas periféricos (incluindo costa ao norte)'
  );
});

test('88. v0.25.1: Travessia anti-oscilação em rios horizontal/diagonal e navegação/pesca em lake_basin sem rio', async () => {
  const { findNearestFishingSpot } = await import('./professions');

  // 1. Rio horizontal (ponte Norte-Sul) com aldeão desalinhado horizontalmente da ponte
  for (const cfg of [
    { orientation: 'horizontal' as const, side: 'south' as const, seed: 880101 },
    { orientation: 'diagonal_nw_se' as const, side: 'right' as const, seed: 880202 },
  ]) {
    const world = createWorldState(cfg.seed, 'winding_river', 'classic', {
      forcedRiverOrientation: cfg.orientation,
      forcedRiverSide: cfg.side,
    });
    setSimulationSpeed(world, 1);
    world.monsters = [];
    world.animals = [];
    world.map.lakes = [];

    assert.equal(world.map.riverOrientation, cfg.orientation);
    assert.equal(isBridgeActive(world.map.bridge), true);
    if (cfg.orientation === 'horizontal') {
      assert.ok(
        Math.abs(Math.sin(world.map.bridge.angle ?? 0)) > 0.72,
        'ponte sobre rio horizontal deve ter eixo de travessia Norte-Sul (|sin(angle)| > 0.72)'
      );
    }

    const bridge = world.map.bridge;
    const { ax, ay } = getBridgeCrossingAxis(bridge);
    const tangX = -ay;
    const tangY = ax;

    const agent = world.agents[0];
    let startX = bridge.x - ax * 175 + tangX * 340;
    let startY = bridge.y - ay * 175 + tangY * 340;
    if (isPointInWater(startX, startY, world.map, 8)) {
      startX = bridge.x - ax * 175 - tangX * 340;
      startY = bridge.y - ay * 175 - tangY * 340;
    }
    agent.x = startX;
    agent.y = startY;
    agent.isInsideHouse = false;
    agent.action = 'exploring';
    agent.actionTimer = 999;
    agent.needs.hunger = 0;
    agent.needs.energy = 90;
    agent.needs.health = 100;
    agent.hp = agent.maxHp;

    const targetX = bridge.x + ax * 210;
    const targetY = bridge.y + ay * 210;
    agent.targetPos = { x: targetX, y: targetY };

    assert.equal(
      arePointsSameSideOfRiver(agent.x, agent.y, targetX, targetY, world.map),
      false,
      `${cfg.orientation}: origem e destino devem estar em margens opostas`
    );

    let crossedBridge = false;
    let reachedTarget = false;
    for (let t = 0; t < 380; t++) {
      stepWorld(world, 0.05);
      if (
        isPointOnBridge(agent.x, agent.y, bridge) ||
        Math.hypot(agent.x - bridge.x, agent.y - bridge.y) < bridge.width * 0.58
      ) {
        crossedBridge = true;
      }
      if (Math.hypot(agent.x - targetX, agent.y - targetY) <= 52) {
        reachedTarget = true;
        break;
      }
    }

    assert.equal(crossedBridge, true, `${cfg.orientation}: aldeão deve cruzar pela ponte`);
    assert.equal(reachedTarget, true, `${cfg.orientation}: aldeão deve alcançar a margem oposta sem oscilar`);
  }

  // 2. Bacia de Lagos (lake_basin): sem rio central nem ponte, 6–8 lagos, pesca e contorno de lago
  const lakeWorld = createWorldState(880303, 'lake_basin');
  setSimulationSpeed(lakeWorld, 1);
  lakeWorld.monsters = [];
  lakeWorld.animals = [];

  assert.equal(lakeWorld.map.river.length, 0, 'lake_basin não deve possuir rio central');
  assert.equal(lakeWorld.map.riverOrientation, 'none');
  assert.equal(isBridgeActive(lakeWorld.map.bridge), false, 'lake_basin não deve ter ponte ativa');
  assert.ok(
    lakeWorld.map.lakes.length >= 6 && lakeWorld.map.lakes.length <= 8,
    `lake_basin deve gerar entre 6 e 8 lagos orgânicos (gerou ${lakeWorld.map.lakes.length})`
  );
  // Guardrail climático em row === 0 também vale para lake_basin
  const lakeNorth = (lakeWorld.map.chunks ?? []).filter((c) => c.row === 0);
  assert.ok(
    lakeNorth.some((c) => c.theme === 'northern_mountains' || c.theme === 'pine_highlands'),
    'lake_basin deve manter >= 1 bioma frio/montanhoso em row === 0'
  );
  assert.equal(
    lakeNorth.some((c) => c.theme === 'south_coast'),
    false,
    'lake_basin não deve colocar south_coast em row === 0'
  );

  // Pesca em margem de lago funciona sem rio
  const village = lakeWorld.villages[0];
  const fishingSpot = findNearestFishingSpot(village.centerX, village.centerY, lakeWorld.map);
  assert.ok(fishingSpot, 'findNearestFishingSpot deve encontrar margem seca de lago em lake_basin');
  assert.equal(
    isPointInWater(fishingSpot.standPos.x, fishingSpot.standPos.y, lakeWorld.map, 0),
    false,
    'ponto de pesca em lago deve ficar em terra firme na margem'
  );

  // Contorno suave de lago (sem travar no centro do lago)
  const testLake = lakeWorld.map.lakes[0];
  const agent = lakeWorld.agents[0];
  const lakeReach = Math.max(testLake.rx, testLake.ry) + 56;
  agent.x = testLake.x - lakeReach;
  agent.y = testLake.y;
  agent.isInsideHouse = false;
  agent.action = 'exploring';
  agent.actionTimer = 999;
  agent.needs.hunger = 0;
  agent.needs.energy = 90;
  agent.needs.health = 100;
  agent.hp = agent.maxHp;

  const oppX = testLake.x + lakeReach;
  const oppY = testLake.y;
  agent.targetPos = { x: oppX, y: oppY };

  let arrivedOppositeShore = false;
  for (let t = 0; t < 480; t++) {
    stepWorld(lakeWorld, 0.05);
    assert.equal(
      isPointInLake(agent.x, agent.y, [testLake], -4),
      false,
      'aldeão não pode atravessar o interior profundo do lago'
    );
    if (Math.hypot(agent.x - oppX, agent.y - oppY) <= 58) {
      arrivedOppositeShore = true;
      break;
    }
  }
  assert.equal(
    arrivedOppositeShore,
    true,
    'aldeão deve contornar o lago suavemente e alcançar a margem oposta sem travar'
  );
});

test('89. v0.25.1: Save/load preserva orientação do rio, ângulo/estado da ponte, biomas permutados e migra saves legados', async () => {
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');

  // 1. Round-trip para rio horizontal, rio diagonal e bacia de lagos sem rio
  const scenarios = [
    createWorldState(890101, 'winding_river', 'classic', {
      forcedRiverOrientation: 'horizontal',
      forcedRiverSide: 'north',
    }),
    createWorldState(890202, 'winding_river', 'classic', {
      forcedRiverOrientation: 'diagonal_ne_sw',
      forcedRiverSide: 'left',
    }),
    createWorldState(890303, 'lake_basin', 'classic'),
  ];

  for (const world of scenarios) {
    const saved = serializeWorldSave(world);
    const parsed = parseWorldSaveJson(saved.json);
    assert.equal(parsed.ok, true, `round-trip de ${world.map.archetype}/${world.map.riverOrientation} deve passar`);
    if (!parsed.ok) continue;
    assert.equal(parsed.envelope.world.map.riverOrientation, world.map.riverOrientation);
    assert.equal(parsed.envelope.world.map.riverSide, world.map.riverSide);
    assert.equal(parsed.envelope.world.map.bridge.enabled, world.map.bridge.enabled);
    assert.equal(parsed.envelope.world.map.bridge.angle, world.map.bridge.angle);
    assert.deepEqual(parsed.envelope.world.map.chunks, world.map.chunks);

    // Segundo round-trip após hidratação inicial deve ser 100% estável (migrated === false)
    const secondPass = parseWorldSaveJson(serializeWorldSave(parsed.envelope.world).json);
    assert.equal(secondPass.ok, true);
    if (secondPass.ok) {
      assert.equal(secondPass.migrated, false, 'round-trip estável de mapa procedural não deve disparar migrated');
    }
  }

  // 2. Migração defensiva de save legado sem riverOrientation / bridge.angle / bridge.enabled
  const verticalWorld = createWorldState(890404, 'winding_river', 'classic', {
    forcedRiverOrientation: 'vertical',
    forcedRiverSide: 'right',
  });
  const legacyObj = JSON.parse(serializeWorldSave(verticalWorld).json) as {
    world: { map: Record<string, unknown> & { bridge: Record<string, unknown> } };
  };
  delete legacyObj.world.map.riverOrientation;
  delete legacyObj.world.map.riverSide;
  delete legacyObj.world.map.bridge.angle;
  delete legacyObj.world.map.bridge.enabled;

  const parsedLegacy = parseWorldSaveJson(JSON.stringify(legacyObj));
  assert.equal(parsedLegacy.ok, true, 'save legado sem campos v0.25.1 deve migrar com sucesso');
  if (!parsedLegacy.ok) return;
  assert.equal(parsedLegacy.migrated, true);
  assert.equal(parsedLegacy.envelope.world.map.riverOrientation, 'vertical');
  assert.equal(parsedLegacy.envelope.world.map.bridge.angle, 0);
  assert.equal(parsedLegacy.envelope.world.map.bridge.enabled, true);
});

test('90. v0.25.2a: Botica opera sem nenhum habitante com Afinidade Mágica, colhe ervas selvagens e produz remédio durante stepWorld', () => {
  const world = createWorldState(902521, 'winding_river');
  const village = world.villages[0];
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.discoveries.agriculture = true;
  world.time.dayProgress = 0.34;
  world.time.totalDays = 8;
  village.food = 60;
  village.wood = 40;

  // Remove 100% de Afinidade Mágica de toda a população humana
  for (const a of world.agents) {
    if (a.species !== 'human') continue;
    a.innateTraits = a.innateTraits.filter((t) => t !== 'Afinidade Mágica');
    a.traits = a.traits.filter((t) => t !== 'Afinidade Mágica');
    a.needs.hunger = 10;
    a.needs.energy = 95;
    a.needs.health = 100;
    a.isInsideHouse = false;
  }
  assert.equal(
    world.agents.some((a) => a.species === 'human' && a.innateTraits.includes('Afinidade Mágica')),
    false,
    'nenhum humano deve ter Afinidade Mágica neste cenário'
  );

  // Casa concluída para eliminar déficit habitacional + Botica pronta sem estoque
  world.structures.push(
    {
      id: 'str_90_h1',
      kind: 'house',
      name: 'Casa 1',
      villageId: village.id,
      x: village.centerX - 110,
      y: village.centerY - 40,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: 6,
      roofColor: '#B68845',
      woodTone: '#A5754B',
      variant: 0,
    },
    {
      id: 'str_90_hut',
      kind: 'herbalist_hut',
      name: 'Botica',
      villageId: village.id,
      x: village.centerX + 95,
      y: village.centerY + 25,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 0,
      herbStock: 0,
      medicineStock: 0,
      roofColor: '#5B7C54',
      woodTone: '#8B6240',
      variant: 0,
    }
  );

  const herbPatch = {
    id: 'herb_wild_test90',
    kind: 'herb_patch_wild' as const,
    variant: 'herb' as const,
    treeStage: 'adult' as const,
    fallProgress: 0,
    fallDirection: 1 as const,
    growthProgress: 1,
    hitFlash: 0,
    shakeTimer: 0,
    flipX: 1 as const,
    x: village.centerX + 145,
    y: village.centerY + 35,
    amount: 6,
    maxAmount: 6,
    regenTimer: 0,
    scale: 1,
    swayOffset: 0,
  };
  world.resources.push(herbPatch);

  const adults = world.agents.filter((a) => a.species === 'human' && a.lifeStage === 'adult');
  for (const ad of adults) {
    ad.x = village.centerX + 100;
    ad.y = village.centerY + 30;
    ad.action = 'wandering';
    ad.actionTimer = 0;
  }

  setSimulationSpeed(world, 2);
  for (let i = 0; i < 320; i++) {
    stepWorld(world, 0.08);
    const hutNow = world.structures.find((s) => s.id === 'str_90_hut');
    if ((hutNow?.medicineStock ?? 0) >= 1) break;
  }

  const hut = world.structures.find((s) => s.id === 'str_90_hut')!;
  assert.ok(herbPatch.amount < 6, `ervas selvagens devem ser colhidas sem magia (amount=${herbPatch.amount})`);
  assert.ok(
    (hut.medicineStock ?? 0) >= 1,
    `Botica deve produzir medicineStock >= 1 sem Afinidade Mágica (herbStock=${hut.herbStock}, medicineStock=${hut.medicineStock})`
  );
});

test('91. v0.25.2a: Demografia (youth), Imigração de Salvação por adultos, freio habitacional e 2ª casa sob déficit durante stepWorld', async () => {
  const { trySalvationImmigration } = await import('./worldEvents');
  const { updateSocialLife } = await import('./social');
  const { createNewbornAgent } = await import('./villages');

  const world = createWorldState(912521, 'winding_river');
  const village = world.villages[0];
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.time.totalDays = 9;
  world.lastSalvationImmigrationDay = -99;
  world.time.dayProgress = 0.34;
  village.food = 60;
  village.wood = 37;

  // 1. Vila com 2 adultos + 7 crianças (9 humanos vivos, mas apenas 2 adultos <= 3) -> dispara Imigração de Salvação
  const humans = world.agents.filter((a) => a.species === 'human' && a.alive);
  const keepAdults = humans.filter((a) => a.lifeStage === 'adult' || a.lifeStage === 'elder').slice(0, 2);
  for (const h of humans) {
    if (!keepAdults.includes(h) && h.lifeStage !== 'child') {
      h.alive = false;
    }
  }
  const usedNames = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human' && a.lifeStage === 'child').length < 7) {
    const ch = createNewbornAgent(
      `agt_91_ch_${world.nextId++}`,
      village.id,
      null,
      village.centerX + 20,
      village.centerY + 15,
      usedNames,
      () => 0.45
    );
    ch.age = 5;
    ch.lifeStage = 'child';
    usedNames.add(ch.name);
    world.agents.push(ch);
  }
  const adultsBefore = world.agents.filter(
    (a) => a.alive && a.species === 'human' && (a.lifeStage === 'adult' || a.lifeStage === 'elder')
  ).length;
  assert.equal(adultsBefore, 2);

  const immigrated = trySalvationImmigration(world, () => 0.3);
  assert.equal(immigrated.length, 2, 'Imigração de Salvação deve disparar com 2 adultos + 7 crianças (aliveAdults <= 3)');
  const adultsAfter = world.agents.filter(
    (a) => a.alive && a.species === 'human' && (a.lifeStage === 'adult' || a.lifeStage === 'elder')
  ).length;
  assert.equal(adultsAfter, 4, 'devem chegar 2 adultos imigrantes');

  // 2. Evolução child -> youth durante stepWorld + construção espontânea da 2ª casa sob déficit com 37 madeiras
  world.structures.push({
    id: 'str_91_h1',
    kind: 'house',
    name: 'Casa 1',
    villageId: village.id,
    x: village.centerX - 115,
    y: village.centerY - 20,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 3,
    roofColor: '#B68845',
    woodTone: '#A5754B',
    variant: 0,
  });

  const growingChild = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'child')!;
  growingChild.age = 7.98;
  for (const a of world.agents) {
    if (a.alive && a.species === 'human') {
      a.needs.hunger = 12;
      a.needs.energy = 92;
      a.needs.health = 100;
      a.isInsideHouse = false;
      a.x = village.centerX + 10;
      a.y = village.centerY + 10;
      a.action = 'wandering';
      a.actionTimer = 0;
    }
  }

  setSimulationSpeed(world, 2);
  for (let i = 0; i < 360; i++) {
    stepWorld(world, 0.08);
    if (
      growingChild.lifeStage === 'youth' &&
      world.structures.filter((s) => s.kind === 'house').length >= 2
    ) {
      break;
    }
  }

  assert.equal(growingChild.lifeStage, 'youth', 'criança deve evoluir para fase youth ao atingir 8 anos');
  assert.ok(
    world.structures.filter((s) => s.kind === 'house').length >= 2,
    'com déficit habitacional >= 2 e 37 madeiras, a 2ª casa deve iniciar espontaneamente durante stepWorld'
  );

  // 3. Freio habitacional rígido: com aliveHumans >= totalCapacity + 2, nascimentos zeram (0%)
  const aliveAdults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult'
  );
  const pA = aliveAdults[0];
  const pB = aliveAdults[1];
  pA.gender = 'male';
  pB.gender = 'female';
  pA.partnerId = pB.id;
  pB.partnerId = pA.id;
  pA.homeId = 'str_91_h1';
  pB.homeId = 'str_91_h1';
  pA.fertilityCooldown = 0;
  pB.fertilityCooldown = 0;
  pA.x = village.centerX;
  pA.y = village.centerY;
  pB.x = village.centerX + 12;
  pB.y = village.centerY;
  pA.relationships[pB.id] = { targetId: pB.id, affinity: 95, relation: 'partner' };
  pB.relationships[pA.id] = { targetId: pA.id, affinity: 95, relation: 'partner' };
  // Mantém apenas 1 casa concluída (cap 3) enquanto há 11 vivos -> >= cap + 2
  world.structures = world.structures.filter((s) => s.kind !== 'house' || s.id === 'str_91_h1');
  const popBeforeBirthAttempt = world.agents.filter((a) => a.alive && a.species === 'human').length;
  updateSocialLife(world, 2.0, () => 0.001, () => {});
  const popAfterBirthAttempt = world.agents.filter((a) => a.alive && a.species === 'human').length;
  assert.equal(
    popAfterBirthAttempt,
    popBeforeBirthAttempt,
    'freio habitacional deve impedir nascimentos quando aliveHumans >= totalHousingCapacity + 2'
  );
});

test('92. v0.25.2a: Goblins carnívoros, filhotes, ponte vertical, actionLabel, rapto real + contrato urgente e Torre de Vigia', async () => {
  const { createGoblinAgent, startGoblinRaid, resolveAgentVsAgentAttack } = await import('./goblins');
  const { checkWatchtowerEarlyDetection } = await import('./settlement6A');
  const { getRiverSignedDistance } = await import('./mapGenerator');
  const { createNewbornAgent } = await import('./villages');

  const world = createWorldState(922521, 'winding_river', 'classic', {
    forcedRiverOrientation: 'horizontal',
    forcedRiverSide: 'north',
  });
  const village = world.villages[0];
  const camp = world.goblinCamps![0];
  world.time.totalDays = 14;
  world.time.dayProgress = 0.4;
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;

  // 1. Goblin criança (50-60% HP) e ecologia estritamente carnívora (ignora frutas/ervas/minérios, caça fauna/carcaças)
  const adultGoblin = world.agents.find((a) => a.alive && a.species === 'goblin' && a.goblinCampId === camp.id)!;
  const childGoblin = createGoblinAgent(
    world,
    camp,
    'scavenger',
    camp.centerX + 20,
    camp.centerY + 12,
    null,
    () => 0.5,
    'child'
  );
  world.agents.push(childGoblin);
  assert.equal(childGoblin.lifeStage, 'child');
  assert.ok(
    childGoblin.maxHp <= Math.round(adultGoblin.maxHp * 0.7) && childGoblin.maxHp >= 8,
    `filhote goblin deve ter ~50-60% do HP adulto (child=${childGoblin.maxHp}, adult=${adultGoblin.maxHp})`
  );

  // Coloca frutas, ervas e ferro colados ao acampamento, zera comida e coloca 1 coelho + 1 carcaça próxima
  const baseNodeFields = {
    treeStage: 'adult' as const,
    fallProgress: 0,
    fallDirection: 1 as const,
    growthProgress: 1,
    hitFlash: 0,
    shakeTimer: 0,
    flipX: 1 as const,
  };
  const forbiddenResources = [
    { ...baseNodeFields, id: 'res_92_berry', kind: 'berry_bush' as const, variant: 'berry' as const, x: camp.centerX + 35, y: camp.centerY, amount: 5, maxAmount: 5, regenTimer: 0, scale: 1, swayOffset: 0 },
    { ...baseNodeFields, id: 'res_92_fruit', kind: 'fruit_tree' as const, variant: 'fruit' as const, x: camp.centerX - 35, y: camp.centerY, amount: 5, maxAmount: 5, regenTimer: 0, scale: 1, swayOffset: 0 },
    { ...baseNodeFields, id: 'res_92_herb', kind: 'herb_patch_wild' as const, variant: 'herb' as const, x: camp.centerX, y: camp.centerY + 35, amount: 5, maxAmount: 5, regenTimer: 0, scale: 1, swayOffset: 0 },
    { ...baseNodeFields, id: 'res_92_iron', kind: 'ore_vein_iron' as const, variant: 'iron' as const, x: camp.centerX, y: camp.centerY - 35, amount: 5, maxAmount: 5, regenTimer: 0, scale: 1, swayOffset: 0 },
  ];
  world.resources.push(...forbiddenResources);
  camp.food = 0;
  camp.wood = 20;

  const preyRabbit: (typeof world.animals)[number] = {
    id: 'ani_92_rabbit',
    species: 'rabbit',
    x: camp.centerX + 52,
    y: camp.centerY + 10,
    vx: 0,
    vy: 0,
    facing: 1,
    walkPhase: 0,
    state: 'grazing',
    stateTimer: 8,
    targetPos: null,
    health: 10,
    maxHealth: 10,
    armorClass: 10,
    combatCooldown: 0,
    aggroTargetId: null,
    chargeTimer: 0,
    hitAnimTimer: 0,
    hasAntlers: false,
    scale: 1,
    coatColor: '#BFA98B',
    fadeTimer: 0,
  };
  world.animals.push(preyRabbit);
  world.corpses = world.corpses ?? [];
  world.corpses.push({
    id: 'corp_92_deer',
    entityId: 'ani_dead_92',
    kind: 'animal',
    subKind: 'deer',
    x: camp.centerX - 48,
    y: camp.centerY + 18,
    ttl: 25,
  });

  setSimulationSpeed(world, 2);
  for (let i = 0; i < 95; i++) {
    stepWorld(world, 0.08);
  }

  for (const forb of forbiddenResources) {
    assert.equal(forb.amount, 5, `goblins carnívoros jamais devem coletar ${forb.kind}`);
  }
  assert.ok(
    preyRabbit.state === 'dead' || (world.consumedCorpseIds ?? []).includes('corp_92_deer') || camp.food > 0,
    'goblins famintos devem caçar fauna ou devorar carcaças frescas'
  );

  // 2. Travessia de ponte vertical (rio horizontal) sem travar + actionLabel atualizado durante raid
  const usedNames = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 8) {
    const ad = createNewbornAgent(
      `agt_92_ad_${world.nextId++}`,
      village.id,
      null,
      village.centerX + 20,
      village.centerY + 20,
      usedNames,
      () => 0.4
    );
    ad.lifeStage = 'adult';
    ad.age = 24;
    usedNames.add(ad.name);
    world.agents.push(ad);
  }
  const bridge = world.map.bridge;
  const villageSide = Math.sign(
    getRiverSignedDistance(village.centerX, village.centerY, world.map.river, world.map.riverOrientation)
  );
  const raid = startGoblinRaid(world, camp, () => 0.5, undefined, { force: true });
  assert.ok(raid, 'startGoblinRaid deve iniciar invasão');
  const raiders = raid!.raiderIds
    .map((id) => world.agents.find((a) => a.id === id)!)
    .filter(Boolean);
  for (const r of raiders) {
    // Posiciona na margem oposta da ponte vertical (norte/sul), desalinhados lateralmente
    r.x = bridge.x + 95;
    r.y = bridge.y - villageSide * 150;
    assert.notEqual(
      r.actionLabel,
      'Patrulhando o acampamento',
      'raider deve atualizar actionLabel imediatamente ao iniciar invasão'
    );
  }
  for (let i = 0; i < 180; i++) {
    stepWorld(world, 0.08);
    if (
      raiders.some(
        (r) =>
          r.alive &&
          Math.sign(getRiverSignedDistance(r.x, r.y, world.map.river, world.map.riverOrientation)) ===
            villageSide
      )
    ) {
      break;
    }
  }
  const crossedCount = raiders.filter(
    (r) =>
      r.alive &&
      Math.sign(getRiverSignedDistance(r.x, r.y, world.map.river, world.map.riverOrientation)) ===
        villageSide
  ).length;
  assert.ok(crossedCount >= 1, 'bando goblin deve atravessar ponte vertical (rio horizontal) sem travar');
  for (const r of raiders) {
    if (r.alive && (r.action === 'raiding' || r.action === 'retreating')) {
      assert.notEqual(r.actionLabel, 'Patrulhando o acampamento');
    }
  }

  // 3. Torre de Vigia "Recolher Crianças" sob detecção antecipada de raid
  const houseForShelter = {
    id: 'str_92_shelter',
    kind: 'house' as const,
    name: 'Casa Abrigo',
    villageId: village.id,
    x: village.centerX - 80,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 2 as const,
    targetLevel: 2 as const,
    upgrading: false,
    capacity: 4,
    roofColor: '#B68845',
    woodTone: '#A5754B',
    variant: 0,
  };
  const tower = {
    id: 'str_92_tower',
    kind: 'watchtower_wood' as const,
    name: 'Torre de Vigia',
    villageId: village.id,
    x: village.centerX + 120,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1 as const,
    targetLevel: 1 as const,
    upgrading: false,
    capacity: 0,
    roofColor: '#7A5434',
    woodTone: '#6B472B',
    variant: 0,
  };
  world.structures.push(houseForShelter, tower);
  const exposedChild = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'child')!;
  exposedChild.isInsideHouse = false;
  exposedChild.action = 'wandering';
  exposedChild.x = village.centerX;
  exposedChild.y = village.centerY;
  raiders[0].x = tower.x + 280;
  raiders[0].y = tower.y;
  const detect = checkWatchtowerEarlyDetection(world);
  assert.equal(detect.detectedRaid, true, 'Torre de Vigia deve detectar o bando invasor');
  assert.ok(detect.shelteredYouthCount >= 1, 'Torre de Vigia deve acionar ordem de recolher crianças');
  assert.equal(exposedChild.action, 'resting');
  assert.equal(exposedChild.actionLabel, 'Recolhendo-se para abrigo');

  // 4. Rapto real durante raid (alvo exposto fora de casa <= 15% HP) + contrato urgente na Guilda
  const cage = world.structures.find((s) => s.kind === 'goblin_cage' && s.villageId === camp.id)!;
  cage.captiveAgentId = null;
  exposedChild.isInsideHouse = false;
  exposedChild.hp = 2;
  exposedChild.needs.health = 10;
  exposedChild.x = village.centerX + 30;
  exposedChild.y = village.centerY + 10;
  raiders[0].action = 'raiding';
  raiders[0].goblinRaidState = 'raiding';
  raiders[0].x = exposedChild.x + 12;
  raiders[0].y = exposedChild.y;
  resolveAgentVsAgentAttack(raiders[0], exposedChild, world, () => 0.99);
  assert.equal(exposedChild.action, 'captive', 'alvo exposto derrotado em raid pós-Dia 7 deve ser capturado na jaula');
  assert.equal(cage.captiveAgentId, exposedChild.id);
  assert.ok(
    (world.guildQuests ?? []).some((q) => q.kind === 'rescue_captive' && q.targetId === cage.id),
    'captura na jaula deve disparar imediatamente contrato urgente rescue_captive na Guilda'
  );
});

test('93. v0.25.2a: Biomas procedurais em dungeons/veios/errantes e lake_basin sem zona morta invisível na ponte', async () => {
  const { hydratePeripheralWorld, findDryPeripheralSpotInChunk } = await import('./monsters');
  const { findNextHouseSite } = await import('./villages');
  const { createRng } = await import('./mapGenerator');

  // 1. Permuta biomas periféricos e valida que dungeons, veios e patrulhas acompanham map.chunks
  const world = createWorldState(932521, 'winding_river');
  const swapMap = new Map<string, NonNullable<typeof world.map.chunks>[number]['theme']>([
    ['0,0', 'whispering_woods'],
    ['1,0', 'sunken_marshes'],
    ['2,0', 'rocky_ridges'],
    ['0,1', 'northern_mountains'],
    ['2,1', 'beast_plains'],
    ['0,2', 'pine_highlands'],
    ['1,2', 'south_coast'],
    ['2,2', 'northern_mountains'],
  ]);
  for (const chunk of world.map.chunks ?? []) {
    const nextTheme = swapMap.get(`${chunk.col},${chunk.row}`);
    if (nextTheme) chunk.theme = nextTheme;
  }
  world.dungeons = [];
  world.monsters = [];
  world.resources = world.resources.filter(
    (r) => r.kind !== 'ore_vein_iron' && r.kind !== 'ore_vein_arcane'
  );

  hydratePeripheralWorld(world, createRng(932521));

  const toxicPit = world.dungeons.find((d) => d.name === 'Fosso Tóxico');
  const spiderDen = world.dungeons.find((d) => d.name === 'Toca das Aranhas');
  const volcanicCavern = world.dungeons.find((d) => d.name === 'Caverna Vulcânica');
  const cursedCrypt = world.dungeons.find((d) => d.name === 'Cripta Amaldiçoada');
  assert.ok(
    toxicPit && spiderDen && volcanicCavern && cursedCrypt,
    'os 4 portais temáticos principais devem ser criados após permutação'
  );
  assert.equal(toxicPit!.biomeTheme, 'sunken_marshes', 'Fosso Tóxico deve acompanhar chunk sunken_marshes permutado');
  assert.equal(spiderDen!.biomeTheme, 'whispering_woods', 'Toca das Aranhas deve acompanhar chunk whispering_woods permutado');
  assert.equal(volcanicCavern!.biomeTheme, 'northern_mountains', 'Caverna Vulcânica deve acompanhar chunk northern_mountains permutado');
  assert.equal(cursedCrypt!.biomeTheme, 'rocky_ridges', 'Cripta Amaldiçoada deve acompanhar chunk rocky_ridges permutado');

  const arcaneVeins = world.resources.filter((r) => r.kind === 'ore_vein_arcane');
  assert.ok(arcaneVeins.length >= 2, 'veios arcanos devem existir nos chunks permutados');
  assert.ok(
    arcaneVeins.some((v) => {
      const col = Math.floor(v.x / 2400);
      const row = Math.floor(v.y / 1600);
      const theme = (world.map.chunks ?? []).find((c) => c.col === col && c.row === row)?.theme;
      return theme === 'northern_mountains' || theme === 'sunken_marshes' || theme === 'rocky_ridges';
    }),
    'veios arcanos devem seguir os biomas permutados em map.chunks'
  );

  // 2. lake_basin com bridge.enabled === false não gera zona morta invisível ao redor de (bridge.x, bridge.y)
  const lakeWorld = createWorldState(932522, 'lake_basin');
  assert.equal(lakeWorld.map.bridge.enabled, false);
  // Posiciona bridge desativada bem em cima do centro da vila para provar ausência de zona morta
  lakeWorld.map.bridge.x = lakeWorld.villages[0].centerX + 120;
  lakeWorld.map.bridge.y = lakeWorld.villages[0].centerY;
  const houseSite = findNextHouseSite(
    lakeWorld.villages[0],
    lakeWorld.structures,
    lakeWorld.resources,
    lakeWorld.map,
    createRng(932524),
    lakeWorld.farmPlots
  );
  assert.ok(houseSite, 'findNextHouseSite deve encontrar lote normalmente em lake_basin mesmo com bridge desativada próxima');

  // Coloca bridge desativada no meio de um chunk periférico seco e valida findDryPeripheralSpotInChunk
  lakeWorld.map.bridge.x = 600;
  lakeWorld.map.bridge.y = 600;
  const drySpot = findDryPeripheralSpotInChunk(
    lakeWorld,
    0,
    0,
    0.25,
    0.375,
    800,
    [],
    createRng(932523)
  );
  assert.ok(drySpot, 'findDryPeripheralSpotInChunk não deve sofrer zona morta em lake_basin com ponte desativada');
});

test('94. v0.25.2a: Poda de agentes mortos, saveManager (youth + teto events <= 85) e clearCorpses entre mundos', async () => {
  const { pruneWorldHistoryDaily } = await import('./engine');
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');
  const { registerCorpse, getCorpses, clearCorpses } = await import('../render/corpseManager');
  const { createNewbornAgent } = await import('./villages');

  const world = createWorldState(942521, 'winding_river');
  const village = world.villages[0];
  world.time.year = 6;
  world.time.totalDays = 160;

  // 1. Poda de agentes mortos: remove goblin morto sem corpo e humano comum morto há > 2 anos; preserva Protagonista e pai de vivo
  const deadGoblin = world.agents.find((a) => a.species === 'goblin')!;
  deadGoblin.alive = false;
  deadGoblin.hp = 0;

  const livingHuman = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  const usedNames = new Set(world.agents.map((a) => a.name));

  const deadCommon = createNewbornAgent('agt_dead_common', village.id, null, village.centerX, village.centerY, usedNames, () => 0.3);
  deadCommon.alive = false;
  deadCommon.deathYear = 2;
  deadCommon.isProtagonist = false;
  world.agents.push(deadCommon);

  const deadProtagonist = createNewbornAgent('agt_dead_prot', village.id, null, village.centerX, village.centerY, usedNames, () => 0.5);
  deadProtagonist.alive = false;
  deadProtagonist.deathYear = 2;
  deadProtagonist.isProtagonist = true;
  world.agents.push(deadProtagonist);

  const deadParent = createNewbornAgent('agt_dead_parent', village.id, null, village.centerX, village.centerY, usedNames, () => 0.7);
  deadParent.alive = false;
  deadParent.deathYear = 2;
  deadParent.childrenIds = [livingHuman.id];
  livingHuman.parents = [deadParent.id, deadParent.id];
  world.agents.push(deadParent);

  const pruneResult = pruneWorldHistoryDaily(world);
  assert.ok(pruneResult.prunedAgents >= 2, 'poda diária deve remover goblins mortos expirados e humanos comuns antigos');
  assert.equal(world.agents.some((a) => a.id === deadGoblin.id), false, 'goblin morto sem corpo deve ser podado');
  assert.equal(world.agents.some((a) => a.id === deadCommon.id), false, 'humano comum morto há > 2 anos deve ser podado');
  assert.equal(world.agents.some((a) => a.id === deadProtagonist.id), true, 'Protagonista falecido deve ser preservado');
  assert.equal(world.agents.some((a) => a.id === deadParent.id), true, 'pai/mãe de humano vivo deve ser preservado');

  // 2. saveManager preserva youth, migra child legado >= 8 anos e corta world.events <= 85
  const youthAgent = createNewbornAgent('agt_youth_94', village.id, null, village.centerX, village.centerY, usedNames, () => 0.4);
  youthAgent.age = 11;
  youthAgent.lifeStage = 'youth';
  world.agents.push(youthAgent);

  const legacyTeen = createNewbornAgent('agt_legacy_teen_94', village.id, null, village.centerX, village.centerY, usedNames, () => 0.6);
  legacyTeen.age = 10;
  legacyTeen.lifeStage = 'child'; // legado pré-v0.25.2a
  world.agents.push(legacyTeen);

  for (let i = 0; i < 120; i++) {
    pushWorldEvent(world, 'settlement', `Evento de teste #${i}`);
  }
  const saved = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.ok(parsed.envelope.world.events.length <= 85, `world.events deve respeitar teto <= 85 (obtido ${parsed.envelope.world.events.length})`);
  assert.equal(
    parsed.envelope.world.agents.find((a) => a.id === 'agt_youth_94')?.lifeStage,
    'youth',
    'fase youth deve ser preservada no save/load'
  );
  assert.equal(
    parsed.envelope.world.agents.find((a) => a.id === 'agt_legacy_teen_94')?.lifeStage,
    'youth',
    'criança legada com idade 8..13 deve migrar defensivamente para youth'
  );

  // 3. Limpeza de corpos transitórios ao trocar de mundo (clearCorpses)
  clearCorpses();
  registerCorpse({
    entityId: 'ent_94',
    x: 1000,
    y: 1000,
    kind: 'goblin',
    facing: 1,
    rotation: 1.5,
    scale: 1,
    bloodColor: '#6B3329',
    duration: 20,
  });
  assert.equal(getCorpses().length, 1);
  clearCorpses();
  assert.equal(getCorpses().length, 0, 'clearCorpses deve esvaziar corpos residuais entre mundos');
});

test('95. v0.25.2b: Memória de perigo (dangerZones O(1)), filtro civil de recursos, contrato automático da Guilda, teto 12 e poda diária', async () => {
  const {
    findNearestResource,
    MAX_DANGER_ZONES,
    recordDangerZone,
  } = await import('./engine');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(952520, 'winding_river');
  const village = world.villages[0];
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;

  // Adiciona Guilda completa para testar contrato automático "Limpar área de extração"
  world.structures.push({
    id: `str_${world.nextId++}`,
    kind: 'adventurer_guild',
    name: 'Guilda dos Aventureiros',
    villageId: village.id,
    x: village.centerX + 120,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#9C5C3D',
    woodTone: '#8B5A3C',
    variant: 0,
  });

  // Garante 2 árvores adultas fora do centro: uma em zona de ataque recorrente, outra segura
  const riskyX = village.centerX + 680;
  const riskyY = village.centerY + 80;
  const safeX = village.centerX - 420;
  const safeY = village.centerY + 60;
  world.resources = world.resources.filter((r) => r.kind !== 'tree');
  world.resources.push(
    {
      id: 'res_tree_risky_95',
      kind: 'tree',
      variant: 'oak',
      treeStage: 'adult',
      fallProgress: 0,
      fallDirection: 1,
      growthProgress: 1,
      regenTimer: 0,
      swayOffset: 0,
      hitFlash: 0,
      shakeTimer: 0,
      flipX: 1,
      x: riskyX,
      y: riskyY,
      amount: 10,
      maxAmount: 10,
      scale: 1,
    },
    {
      id: 'res_tree_safe_95',
      kind: 'tree',
      variant: 'oak',
      treeStage: 'adult',
      fallProgress: 0,
      fallDirection: 1,
      growthProgress: 1,
      regenTimer: 0,
      swayOffset: 0,
      hitFlash: 0,
      shakeTimer: 0,
      flipX: 1,
      x: safeX,
      y: safeY,
      amount: 10,
      maxAmount: 10,
      scale: 1,
    }
  );

  // 1º incidente fora do centro registra dangerZone e bloqueia extração civil na árvore arriscada
  const z1 = recordDangerZone(world, riskyX, riskyY, 2);
  assert.ok(z1, 'incidente fora do centro deve criar dangerZone');
  assert.equal(z1!.hits, 1);
  assert.equal(z1!.radius, 260);
  assert.ok(z1!.expiresDay >= world.time.totalDays + 2);

  // Lenhador próximo da árvore arriscada, porém sem perfil combativo, deve ignorá-la e escolher a segura
  const pickedForCivil = findNearestResource(world.resources, 'tree', riskyX - 40, riskyY, world);
  assert.equal(
    pickedForCivil?.id,
    'res_tree_safe_95',
    'civil não-combativo deve ignorar recurso dentro de dangerZone ativa'
  );
  // Sem dangerFilterWorld (perfil combativo), o recurso próximo é retornado normalmente
  const pickedForCombatant = findNearestResource(world.resources, 'tree', riskyX - 40, riskyY, null);
  assert.equal(pickedForCombatant?.id, 'res_tree_risky_95');

  // StepWorld com Construtor/Coletor perto da árvore arriscada confirma que targetId não aponta para res_tree_risky_95
  const woodcutter = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  woodcutter.profession = 'Construtor';
  woodcutter.guildMember = false;
  woodcutter.personality = 'Cauteloso';
  woodcutter.equipment = { weaponKind: 'dagger', weaponTier: 'wood', armorTier: 'none', hasShield: false, specialItem: null };
  woodcutter.x = riskyX - 30;
  woodcutter.y = riskyY;
  woodcutter.action = 'wandering';
  woodcutter.actionTimer = 0;
  woodcutter.needs.hunger = 10;
  woodcutter.needs.energy = 90;
  village.wood = 4;
  setSimulationSpeed(world, 2);
  for (let i = 0; i < 8; i++) {
    stepWorld(world, 0.05);
  }
  assert.notEqual(
    woodcutter.targetId,
    'res_tree_risky_95',
    'durante stepWorld, lenhador civil não deve voltar à árvore marcada em dangerZone'
  );

  // 2º e 3º hits na mesma zona disparam contrato único na Guilda ("Limpar área de extração")
  recordDangerZone(world, riskyX + 30, riskyY - 20, 2);
  assert.equal(z1!.hits, 2);
  const cleanupQuestsAfter2 = (world.guildQuests ?? []).filter((q) =>
    q.title.includes('Limpar área de extração')
  );
  assert.equal(
    cleanupQuestsAfter2.length,
    1,
    'hits >= 2 com Guilda completa deve gerar contrato automático "Limpar área de extração"'
  );
  recordDangerZone(world, riskyX + 10, riskyY, 2);
  const cleanupQuestsAfter3 = (world.guildQuests ?? []).filter((q) =>
    q.title.includes('Limpar área de extração')
  );
  assert.equal(cleanupQuestsAfter3.length, 1, 'não deve duplicar contrato de limpeza para a mesma dangerZone');

  // Teto rígido de 12 dangerZones
  for (let i = 0; i < 18; i++) {
    recordDangerZone(world, 500 + i * 320, 500 + (i % 3) * 400, 1);
  }
  assert.equal(
    world.dangerZones!.length,
    MAX_DANGER_ZONES,
    'dangerZones deve respeitar teto rígido de 12 entradas'
  );

  // Poda automática na virada do dia via stepWorld quando expiresDay < totalDays
  for (const dz of world.dangerZones!) {
    dz.expiresDay = world.time.totalDays;
  }
  world.time.dayProgress = 0.9998;
  setSimulationSpeed(world, 5);
  stepWorld(world, 0.05);
  assert.equal(
    world.dangerZones!.length,
    0,
    'dangerZones expiradas devem ser removidas automaticamente na virada do dia em stepWorld'
  );
  assert.ok(createRng(1)());
});

test('96. v0.25.2b: evaluateCombatDecision e fuga imediata de civil desarmado vs defesa coordenada de grupo armado em stepWorld', async () => {
  const { evaluateCombatDecision } = await import('./engine');
  const { createMonsterEntity } = await import('./monsters');
  const { isPointInCentralChunk, isPointInWater } = await import('./mapGenerator');

  const findPeripheralSameSideSpot = (w: ReturnType<typeof createWorldState>): { x: number; y: number } => {
    const v = w.villages[0];
    const candidates = [
      { x: 1400, y: 2400 },
      { x: 5800, y: 2400 },
      { x: 3600, y: 900 },
      { x: 3600, y: 3900 },
      { x: 1400, y: 1100 },
      { x: 5800, y: 3700 },
    ];
    for (const c of candidates) {
      if (
        !isPointInCentralChunk(c.x, c.y, 120) &&
        !isPointInWater(c.x, c.y, w.map, 45) &&
        arePointsSameSideOfRiver(c.x, c.y, v.centerX, v.centerY, w.map)
      ) {
        return c;
      }
    }
    return { x: 1400, y: 2400 };
  };

  // 1. Civil desarmado e isolado na periferia foge imediatamente ao ser atacado durante stepWorld
  const worldFlee = createWorldState(962521, 'winding_river');
  const village = worldFlee.villages[0];
  worldFlee.time.totalDays = 9;
  worldFlee.time.dayProgress = 0.45;
  // Afasta outros humanos para não interferir na avaliação local de 220px
  for (const a of worldFlee.agents) {
    if (a.species === 'human') {
      a.x = village.centerX;
      a.y = village.centerY;
      a.isInsideHouse = true;
    }
  }
  const fleeSpot = findPeripheralSameSideSpot(worldFlee);
  const victim = worldFlee.agents.find((a) => a.species === 'human' && a.lifeStage === 'adult')!;
  victim.isInsideHouse = false;
  victim.profession = 'Construtor';
  victim.personality = 'Cauteloso';
  victim.guildMember = false;
  victim.acquiredTraits = [];
  victim.equipment = { weaponKind: 'dagger', weaponTier: 'wood', armorTier: 'none', hasShield: false, specialItem: null };
  victim.x = fleeSpot.x;
  victim.y = fleeSpot.y;
  victim.hp = victim.maxHp;
  victim.needs.health = 100;
  victim.action = 'chopping';

  const wolf = createMonsterEntity(`mon_${worldFlee.nextId++}`, 'wolf', victim.x + 18, victim.y, null, () => 0.5);
  wolf.aggroTargetId = victim.id;
  wolf.state = 'chasing';
  wolf.attackBonus = 20;
  wolf.combatCooldown = 0;
  worldFlee.monsters = [wolf];

  const fleeEval = evaluateCombatDecision(worldFlee, victim, {
    id: wolf.id,
    name: wolf.name,
    kind: 'monster',
    x: wolf.x,
    y: wolf.y,
    dangerTier: wolf.dangerTier,
  });
  assert.equal(fleeEval.decision, 'flee', 'civil desarmado isolado contra lobo deve decidir fugir');

  const startDistToVillage = Math.hypot(victim.x - village.centerX, victim.y - village.centerY);
  setSimulationSpeed(worldFlee, 2);
  for (let i = 0; i < 40 && String(victim.action) !== 'fleeing'; i++) {
    stepWorld(worldFlee, 0.05);
  }
  assert.equal(
    String(victim.action),
    'fleeing',
    'civil desarmado atacado em stepWorld deve entrar imediatamente em fleeing antes de cair para <= 40% HP'
  );
  for (let i = 0; i < 25; i++) {
    stepWorld(worldFlee, 0.05);
  }
  const endDistToVillage = Math.hypot(victim.x - village.centerX, victim.y - village.centerY);
  assert.ok(
    endDistToVillage < startDistToVillage,
    'em fleeing na periferia, civil deve correr em direção à aldeia/Torre de Vigia e não mais fundo na selva'
  );

  // 2. Grupo armado e combativo próximo decide lutar e entra em defending
  const worldFight = createWorldState(962522, 'winding_river');
  worldFight.time.totalDays = 9;
  worldFight.time.dayProgress = 0.45;
  const fightSpot = findPeripheralSameSideSpot(worldFight);
  const fighters = worldFight.agents.filter((a) => a.species === 'human' && a.lifeStage === 'adult').slice(0, 2);
  for (const f of fighters) {
    f.isInsideHouse = false;
    f.profession = 'Caçador';
    f.personality = 'Corajoso';
    f.guildMember = true;
    f.equipment = { weaponKind: 'spear', weaponTier: 'iron', armorTier: 'stone', hasShield: true, specialItem: null };
    f.hp = f.maxHp;
    f.needs.health = 100;
    f.x = fightSpot.x;
    f.y = fightSpot.y;
  }
  const weakWolf = createMonsterEntity(`mon_${worldFight.nextId++}`, 'wolf', fighters[0].x + 16, fighters[0].y, null, () => 0.5);
  weakWolf.aggroTargetId = fighters[0].id;
  weakWolf.state = 'chasing';
  weakWolf.attackBonus = 20;
  weakWolf.combatCooldown = 0;
  worldFight.monsters = [weakWolf];

  const fightEval = evaluateCombatDecision(worldFight, fighters[0], {
    id: weakWolf.id,
    name: weakWolf.name,
    kind: 'monster',
    x: weakWolf.x,
    y: weakWolf.y,
    dangerTier: weakWolf.dangerTier,
  });
  assert.equal(fightEval.decision, 'fight', 'grupo armado em vantagem numérica deve decidir enfrentar');

  setSimulationSpeed(worldFight, 2);
  for (let i = 0; i < 40 && fighters[0].action !== 'defending' && String(weakWolf.state) !== 'dead'; i++) {
    stepWorld(worldFight, 0.05);
  }
  assert.ok(
    fighters[0].action === 'defending' || String(weakWolf.state) === 'dead',
    'combatente armado em vantagem deve defender/abater ameaça em vez de fugir'
  );
});

test('97. v0.25.2b: Cadeia alimentar de monstros, trava de loot_pouch, travessia de ponte e spawn seco do Lich em green_island', async () => {
  const { createMonsterEntity, PREDATOR_HUNGER_SPECIES, updateBossThreatDaily } = await import('./monsters');
  const { isPointInWater, createRng } = await import('./mapGenerator');

  // 1. Predadores têm hunger, mortos-vivos/golem não; abate monstro-vs-monstro NUNCA gera loot_pouch
  const world = createWorldState(972521, 'winding_river');
  world.time.totalDays = 10;
  world.time.dayProgress = 0.45;
  world.animals = [];
  world.corpses = [];
  world.lootPouches = [];
  for (const a of world.agents) {
    if (a.species === 'human') a.isInsideHouse = true;
  }

  const predator = createMonsterEntity(`mon_${world.nextId++}`, 'troll', 1100, 1100, null, () => 0.5);
  const preyMonster = createMonsterEntity(`mon_${world.nextId++}`, 'slime', 1126, 1100, null, () => 0.5);
  const undead = createMonsterEntity(`mon_${world.nextId++}`, 'skeleton', 1600, 1600, null, () => 0.5);
  const golem = createMonsterEntity(`mon_${world.nextId++}`, 'golem', 1800, 1800, null, () => 0.5);

  assert.equal(PREDATOR_HUNGER_SPECIES.has('troll'), true);
  assert.equal(typeof predator.hunger, 'number', 'predador deve possuir hunger numérico');
  assert.equal(undead.hunger, undefined, 'morto-vivo não deve possuir hunger');
  assert.equal(golem.hunger, undefined, 'construto golem não deve possuir hunger');

  predator.hunger = 82;
  predator.combatCooldown = 0;
  preyMonster.hp = 2;
  world.monsters = [predator, preyMonster, undead, golem];

  setSimulationSpeed(world, 2);
  let sawFeedingOrSated = false;
  for (let i = 0; i < 60; i++) {
    stepWorld(world, 0.05);
    if (predator.state === 'feeding' || (predator.hunger ?? 100) < 55) {
      sawFeedingOrSated = true;
    }
    if (preyMonster.state === 'dead' && sawFeedingOrSated) break;
  }

  assert.equal(preyMonster.state, 'dead', 'predador faminto deve abater monstro de tier inferior dentro do leash');
  assert.equal(
    (world.lootPouches ?? []).length,
    0,
    'TRAVA ECONÔMICA: abate monstro-vs-monstro NUNCA pode gerar loot_pouch'
  );
  assert.ok(
    sawFeedingOrSated,
    'predador deve entrar em feeding na carcaça e reduzir sua fome'
  );
  assert.equal(undead.hunger, undefined, 'morto-vivo continua sem hunger após ticks de simulação');

  // 2. Monstro em perseguição cruza ponte ativa sem zerar aggroTargetId ao tocar o rio
  const bridgeWorld = createWorldState(972522, 'winding_river');
  bridgeWorld.time.totalDays = 10;
  bridgeWorld.time.dayProgress = 0.45;
  const bridge = bridgeWorld.map.bridge;
  const { ax, ay } = getBridgeCrossingAxis(bridge);
  const targetHuman = bridgeWorld.agents.find((a) => a.species === 'human' && a.lifeStage === 'adult')!;
  targetHuman.isInsideHouse = false;
  targetHuman.x = bridge.x + ax * 150;
  targetHuman.y = bridge.y + ay * 150;
  targetHuman.action = 'resting';
  targetHuman.targetPos = null;
  const chaser = createMonsterEntity(
    `mon_${bridgeWorld.nextId++}`,
    'wolf',
    bridge.x - ax * 120 - ay * 70,
    bridge.y - ay * 120 + ax * 70,
    null,
    () => 0.5
  );
  chaser.homeX = bridge.x;
  chaser.homeY = bridge.y;
  chaser.leashRadius = 900;
  chaser.canEnterCentralChunk = true;
  chaser.aggroTargetId = targetHuman.id;
  chaser.state = 'chasing';
  bridgeWorld.monsters = [chaser];

  setSimulationSpeed(bridgeWorld, 2);
  let crossedRiver = false;
  for (let i = 0; i < 160; i++) {
    stepWorld(bridgeWorld, 0.05);
    targetHuman.x = bridge.x + ax * 150;
    targetHuman.y = bridge.y + ay * 150;
    const along = (chaser.x - bridge.x) * ax + (chaser.y - bridge.y) * ay;
    if (along > 25 && arePointsSameSideOfRiver(chaser.x, chaser.y, targetHuman.x, targetHuman.y, bridgeWorld.map)) {
      crossedRiver = true;
      break;
    }
  }
  assert.ok(crossedRiver, 'monstro em perseguição deve atravessar o rio usando a ponte ativa sem travar na margem');
  assert.equal(chaser.aggroTargetId, targetHuman.id, 'monstro não deve perder aggro ao alinhar com a ponte');

  // 3. Lich e Fenda em green_island nunca nascem na água (!isPointInWater(..., 24))
  const { LICH_SPAWN_MIN_DAY, LICH_SPAWN_MIN_HUMANS } = await import('./monsters');
  for (const seed of [9701, 9702, 9703, 9704]) {
    const island = createWorldState(seed, 'green_island');
    island.time.totalDays = LICH_SPAWN_MIN_DAY + 2;
    island.time.season = 'Verão';
    island.discoveries.fire = true;
    island.discoveries.tools = true;
    island.discoveries.shelter = true;
    island.activeBossThreat = null;
    island.monsters = [];
    const baseHuman = island.agents.find((a) => a.species === 'human' && a.alive)!;
    while (island.agents.filter((a) => a.species === 'human' && a.alive).length < LICH_SPAWN_MIN_HUMANS) {
      island.agents.push({
        ...baseHuman,
        id: `agt_isl_${island.nextId++}`,
        name: `Guarda ${island.nextId}`,
      });
    }
    for (let h = 0; h < 3; h++) {
      island.structures.push({
        id: `str_hi_${seed}_${h}`,
        kind: 'house',
        name: `Casa ${h + 1}`,
        villageId: island.villages[0].id,
        x: island.villages[0].centerX + 80 + h * 65,
        y: island.villages[0].centerY,
        buildProgress: 100,
        complete: true,
        level: 1,
        targetLevel: 1,
        upgrading: false,
        capacity: 3,
        roofColor: '#C69750',
        woodTone: '#B28256',
        variant: 0,
      });
    }
    const rng = createRng(seed);
    updateBossThreatDaily(island, () => 0.01);
    const boss = island.monsters.find((m) => m.species === 'lich');
    assert.ok(boss, `[seed ${seed}] Lich deve ter nascido em green_island`);
    assert.equal(
      isPointInWater(boss!.x, boss!.y, island.map, 24),
      false,
      `[seed ${seed}] Lich nunca deve nascer na água em green_island`
    );
    const bossThreat = (island.activeBossThreat as unknown) as ActiveBossThreat | null;
    if (bossThreat) {
      assert.equal(
        isPointInWater(bossThreat.riftX, bossThreat.riftY, island.map, 24),
        false,
        `[seed ${seed}] Fenda Sombria nunca deve nascer na água em green_island`
      );
    }
    assert.ok(rng() >= 0);
  }
});

test('98. v0.25.2b: Tática Tribal Goblin (2x chance Entardecer/Noite, kiting arqueiro, recuo Xamã, saque Catador e rout na queda do Xamã)', async () => {
  const {
    createGoblinAgent,
    startGoblinRaid,
    stepGoblinWorld,
    updateGoblinCampsDaily,
    GOBLIN_RAID_MIN_COOLDOWN_DAYS,
    GOBLIN_RAID_MIN_DAY,
  } = await import('./goblins');

  // 1. Multiplicador 2x no Entardecer/Noite em updateGoblinCampsDaily
  const buildRaidReadyWorld = (phase: 'Manhã' | 'Noite') => {
    const w = createWorldState(982521, 'winding_river');
    const v = w.villages[0];
    w.time.totalDays = GOBLIN_RAID_MIN_DAY + 2;
    w.time.dayPhase = phase;
    w.discoveries.fire = true;
    w.discoveries.tools = true;
    w.discoveries.shelter = true;
    w.activeGoblinRaid = null;
    w.lastGoblinRaidDay = w.time.totalDays - GOBLIN_RAID_MIN_COOLDOWN_DAYS;
    for (let i = 0; i < 2; i++) {
      w.structures.push({
        id: `str_h98_${i}`,
        kind: 'house',
        name: `Casa ${i + 1}`,
        villageId: v.id,
        x: v.centerX + 90 + i * 70,
        y: v.centerY,
        buildProgress: 100,
        complete: true,
        level: 1,
        targetLevel: 1,
        upgrading: false,
        capacity: 3,
        roofColor: '#C69750',
        woodTone: '#B28256',
        variant: 0,
      });
    }
    const existingHumans = w.agents.filter((a) => a.species === 'human' && a.alive);
    while (existingHumans.length < 7) {
      const clone = { ...existingHumans[0], id: `agt_ext_${w.nextId++}`, name: `Guarda ${w.nextId}` };
      existingHumans.push(clone);
      w.agents.push(clone);
    }
    const camp = w.goblinCamps![0];
    camp.lastRaidDay = w.time.totalDays - GOBLIN_RAID_MIN_COOLDOWN_DAYS;
    for (const g of w.agents) {
      if (g.species === 'goblin' && g.goblinCampId === camp.id) {
        g.lifeStage = 'adult';
        g.needs.health = 100;
        g.hp = g.maxHp;
      }
    }
    return { w, camp };
  };

  const { w: dayWorld } = buildRaidReadyWorld('Manhã');
  updateGoblinCampsDaily(dayWorld, () => 0.49);
  assert.equal(dayWorld.activeGoblinRaid ?? null, null, 'na Manhã com roll 0.49 não deve iniciar raid');

  const { w: nightWorld } = buildRaidReadyWorld('Noite');
  updateGoblinCampsDaily(nightWorld, () => 0.49);
  assert.ok(nightWorld.activeGoblinRaid, 'na Noite (multiplicador 2x) com o mesmo roll 0.49 deve iniciar raid');

  // 2. Papéis táticos em combate (Arqueiro kites, Xamã recua e cura, Catador pega loot_pouch, queda do Xamã gera rout)
  const tactWorld = createWorldState(982522, 'winding_river');
  const tv = tactWorld.villages[0];
  const camp = tactWorld.goblinCamps![0];
  tactWorld.time.totalDays = GOBLIN_RAID_MIN_DAY + 2;
  tactWorld.activeGoblinRaid = null;
  for (const h of tactWorld.agents) {
    if (h.species === 'human') {
      h.isInsideHouse = true;
    }
  }
  const targetHuman = tactWorld.agents.find((a) => a.species === 'human' && a.lifeStage === 'adult')!;
  targetHuman.isInsideHouse = false;
  targetHuman.x = tv.centerX;
  targetHuman.y = tv.centerY;
  targetHuman.hp = 200;
  targetHuman.maxHp = 200;
  targetHuman.needs.health = 100;

  // Garante >= 8 adultos humanos vivos para startGoblinRaid escalar targetSize = 4 (incluindo warrior, archer, shaman e scavenger)
  let adultCount = tactWorld.agents.filter((a) => a.species === 'human' && a.alive && a.lifeStage === 'adult').length;
  while (adultCount < 8) {
    const clone = {
      ...targetHuman,
      id: `agt_t98_${tactWorld.nextId++}`,
      name: `Aldeão ${tactWorld.nextId}`,
      isInsideHouse: true,
    };
    tactWorld.agents.push(clone);
    adultCount++;
  }

  // Garante 4 papéis distintos vivos no acampamento
  tactWorld.agents = tactWorld.agents.filter((a) => a.species !== 'goblin');
  const warrior = createGoblinAgent(tactWorld, camp, 'warrior', tv.centerX + 55, tv.centerY, null, () => 0.5, 'adult');
  const archer = createGoblinAgent(tactWorld, camp, 'archer', targetHuman.x + 40, targetHuman.y, null, () => 0.5, 'adult');
  const shaman = createGoblinAgent(tactWorld, camp, 'shaman', targetHuman.x + 45, targetHuman.y + 10, null, () => 0.5, 'adult');
  const scavenger = createGoblinAgent(tactWorld, camp, 'scavenger', tv.centerX - 120, tv.centerY, null, () => 0.5, 'adult');
  tactWorld.agents.push(warrior, archer, shaman, scavenger);

  tactWorld.lootPouches = [
    {
      id: 'pouch_98',
      x: scavenger.x - 15,
      y: scavenger.y,
      coins: 6,
      dungeonLoot: 1,
      rarity: 'Comum',
      isHighRarity: false,
      createdDay: tactWorld.time.totalDays,
      expiresDay: 30,
      claimed: false,
    },
  ];

  const raid = startGoblinRaid(tactWorld, camp, () => 0.5, undefined, { force: true })!;
  assert.ok(raid);
  assert.equal(raid.raiderIds.length, 4, 'raid com >= 8 adultos humanos deve recrutar os 4 papéis tribais');
  // Reposiciona para teste tático após startGoblinRaid
  warrior.x = targetHuman.x + 24;
  warrior.y = targetHuman.y;
  archer.x = targetHuman.x + 40;
  archer.y = targetHuman.y;
  shaman.x = targetHuman.x + 45;
  shaman.y = targetHuman.y + 10;
  scavenger.x = tv.centerX - 120;
  scavenger.y = tv.centerY;

  const archerDistBefore = Math.hypot(archer.x - targetHuman.x, archer.y - targetHuman.y);
  const shamanDistBefore = Math.hypot(shaman.x - targetHuman.x, shaman.y - targetHuman.y);

  for (let i = 0; i < 6; i++) {
    stepGoblinWorld(tactWorld, 0.25, () => 0.5);
  }

  const archerDistAfter = Math.hypot(archer.x - targetHuman.x, archer.y - targetHuman.y);
  const shamanDistAfter = Math.hypot(shaman.x - targetHuman.x, shaman.y - targetHuman.y);
  assert.ok(
    archerDistAfter > archerDistBefore + 20,
    `arqueiro goblin deve fazer kiting afastando-se de curta distância (${archerDistBefore.toFixed(1)} -> ${archerDistAfter.toFixed(1)})`
  );
  assert.ok(
    shamanDistAfter > shamanDistBefore + 10,
    `xamã goblin deve recuar atrás da linha quando ameaçado de perto (${shamanDistBefore.toFixed(1)} -> ${shamanDistAfter.toFixed(1)})`
  );
  assert.equal((tactWorld.lootPouches ?? []).length, 0, 'catador goblin deve agarrar loot_pouch durante raid');
  assert.equal(scavenger.action, 'retreating', 'catador após agarrar espólio deve fugir de volta ao acampamento');

  // Abate apenas o Xamã (1 de 4 raiders = 25% < 50%): bando restante deve recuar coordenadamente
  shaman.alive = false;
  shaman.hp = 0;
  stepGoblinWorld(tactWorld, 0.2, () => 0.5);
  const updatedRaid = (tactWorld.activeGoblinRaid as unknown) as GoblinRaidState | null;
  assert.equal(
    updatedRaid?.phase,
    'retreating',
    'morte do Xamã deve forçar retirada tática coordenada do bando goblin'
  );
});

test('99. v0.25.2b: Cérebro de IA Transparente (status/motivo/cooldown + retry crônicas) e SaveManager (0 bytes dangerZones + Monster.hunger)', async () => {
  const {
    applyMacroDirective,
    buildDeterministicChronicleChapter,
    requestChronicleRefinementAsync,
    requestMacroDirectiveAsync,
    resetMacroDirectorBackoffForTests,
    wasLastChronicleFailureTransient,
  } = await import('../services/macroDirector');
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');
  const { createMonsterEntity } = await import('./monsters');
  const { recordDangerZone } = await import('./engine');

  const world = createWorldState(992521, 'winding_river');
  world.macroDirector = {
    enabled: true,
    lastEvaluatedDay: 0,
    activeDirective: null,
    aiChronicleEnabled: true,
  };

  // 1. Mock fetch para simular 503 transparente (rate_limit) -> fallback -> volta online
  const origFetch = globalThis.fetch;
  try {
    resetMacroDirectorBackoffForTests();
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: false, fallback: true, reason: 'rate_limit', retryAfterSec: 30 }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const failRes = await requestMacroDirectiveAsync(world);
    assert.equal(failRes.status, 'cooldown');
    assert.equal(failRes.reason, 'rate_limit');
    assert.ok((failRes.cooldownUntilMs ?? 0) > Date.now());
    applyMacroDirective(world, failRes.directive, failRes);
    assert.equal(world.macroDirector.lastStatus, 'cooldown');
    assert.equal(world.macroDirector.lastErrorReason, 'rate_limit');

    const ch = buildDeterministicChronicleChapter(world, 1);
    resetMacroDirectorBackoffForTests();
    const chFail = await requestChronicleRefinementAsync(world, ch);
    assert.equal(chFail, null);
    assert.equal(
      wasLastChronicleFailureTransient(),
      true,
      'falha 503 transitória (rate_limit) deve sinalizar retentativa futura em vez de bloqueio permanente'
    );

    // Sem API key configurada -> missing_key não é erro transitório de rede/timeout
    resetMacroDirectorBackoffForTests();
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: false, fallback: true, reason: 'missing_key', retryAfterSec: 120 }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    const chMissing = await requestChronicleRefinementAsync(world, ch);
    assert.equal(chMissing, null);
    assert.equal(wasLastChronicleFailureTransient(), false);

    // Retorno online limpa lastErrorReason e cooldownUntilMs
    resetMacroDirectorBackoffForTests();
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          ok: true,
          provider: 'gemini',
          model: 'gemini-4-hydrogen',
          directive: {
            focusGoal: 'fortify',
            economyFocus: 'forge',
            craftPriority: 'weapons',
            questFocus: 'clear_camp',
            missionTitle: 'Reforçar Muralha Norte',
            riskAppetiteDelta: 0.1,
            narrativeHook: 'As vigias reforçam o perímetro.',
            expiresInDays: 4,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;
    const okRes = await requestMacroDirectiveAsync(world);
    assert.equal(okRes.status, 'online');
    applyMacroDirective(world, okRes.directive, okRes);
    assert.equal(world.macroDirector.lastStatus, 'online');
    assert.equal(world.macroDirector.lastErrorReason, undefined);
    assert.equal(world.macroDirector.cooldownUntilMs, undefined);
  } finally {
    globalThis.fetch = origFetch;
    resetMacroDirectorBackoffForTests();
  }

  // 2. SaveManager: dangerZones = 0 bytes no JSON, Monster.hunger migrado apenas para predadores, MacroDirector preservado
  recordDangerZone(world, world.villages[0].centerX + 700, world.villages[0].centerY, 2);
  assert.ok((world.dangerZones?.length ?? 0) >= 1);

  const wolf = createMonsterEntity(`mon_${world.nextId++}`, 'wolf', 800, 800, null, () => 0.5);
  wolf.hunger = 64;
  const legacyWolfNoHunger = createMonsterEntity(`mon_${world.nextId++}`, 'wolf', 850, 800, null, () => 0.5);
  delete legacyWolfNoHunger.hunger;
  const corruptSkeleton = createMonsterEntity(`mon_${world.nextId++}`, 'skeleton', 900, 800, null, () => 0.5);
  (corruptSkeleton as { hunger?: number }).hunger = 99;
  world.monsters = [wolf, legacyWolfNoHunger, corruptSkeleton];

  const saved = serializeWorldSave(world);
  assert.equal(
    saved.json.includes('"dangerZones"'),
    false,
    'dangerZones deve ocupar 0 bytes no JSON serializado'
  );

  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const loaded = parsed.envelope.world;
  assert.deepEqual(loaded.dangerZones, [], 'dangerZones deve inicializar vazio ao carregar');
  const loadedMonsters = loaded.monsters ?? [];
  assert.equal(
    loadedMonsters.find((m) => m.id === wolf.id)?.hunger,
    64,
    'hunger de predador deve ser preservado no round-trip'
  );
  assert.equal(
    loadedMonsters.find((m) => m.id === legacyWolfNoHunger.id)?.hunger,
    25,
    'predador legado sem hunger deve migrar para valor inicial defensivo (25)'
  );
  assert.equal(
    loadedMonsters.find((m) => m.id === corruptSkeleton.id)?.hunger,
    undefined,
    'morto-vivo não deve carregar hunger após normalização'
  );
  assert.equal(loaded.macroDirector?.lastStatus, 'online');
  assert.equal(loaded.macroDirector?.lastProvider, 'gemini');
});

test('100. v0.25.3: Guilda Viva — blindagem partyId no stepWorld, ponte, despacho diurno, Grupos Híbridos, sucessão, trava civil >=2 e Ranks Bronze->Prata->Ouro', async () => {
  const {
    computeGuildRankForAgent,
    formAdventurerParty,
    handleGuildPartyMemberLoss,
    syncVillageGuildMembership,
  } = await import('./guild');
  const { createNewbornAgent } = await import('./villages');
  const { isPointInWater } = await import('./mapGenerator');

  const world = createWorldState(70101, 'winding_river', 'classic');
  world.time.dayProgress = 0.25; // Manhã
  world.time.dayPhase = 'Manhã';
  world.speed = 5;
  const village = world.villages[0];
  village.food = 120;
  village.wood = 120;

  // Garante 9 adultos para testar trava civil >= 2 e grupos persistentes
  const usedNames = new Set(world.agents.map((a) => a.name));
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 9) {
    const extra = createNewbornAgent(
      `ag_g100_${world.nextId++}`,
      village.id,
      null,
      village.centerX + 20,
      village.centerY + 20,
      usedNames,
      () => 0.45
    );
    extra.lifeStage = 'adult';
    extra.age = 22;
    extra.needs = { hunger: 12, energy: 92, health: 100 };
    usedNames.add(extra.name);
    world.agents.push(extra);
  }

  // Guilda completa + contrato aberto na margem oposta do rio
  world.structures.push({
    id: `guild_${world.nextId++}`,
    kind: 'adventurer_guild',
    name: 'Guilda dos Aventureiros',
    villageId: village.id,
    x: village.centerX + 95,
    y: village.centerY - 40,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 0,
    roofColor: '#6C3C2A',
    woodTone: '#8C6239',
    variant: 0,
  });
  syncVillageGuildMembership(world);

  const oppTargetX =
    village.centerX < world.map.bridge.x
      ? world.map.bridge.x + 260
      : world.map.bridge.x - 260;
  const oppTargetY = world.map.bridge.y;
  world.guildQuests = [
    {
      id: `q_day_${world.nextId++}`,
      kind: 'hunt',
      title: 'Patrulhar Margem Oposta',
      dangerTier: 1,
      targetX: oppTargetX,
      targetY: oppTargetY,
      rewardCoins: 18,
      rewardXp: 30,
      createdDay: 1,
      expiresDay: 5,
      status: 'open',
      source: 'board',
    },
  ];

  // 1. Despacho diurno automático rodando stepWorld (Manhã, ~30s simulados) sem esperar meia-noite
  assert.equal((world.adventurerParties ?? []).length, 0);
  for (let i = 0; i < 140; i++) {
    stepWorld(world, 0.05); // 0.05 * 5 = 0.25s simDt -> 140 ticks = 35s sim
  }
  assert.ok(
    (world.adventurerParties ?? []).length >= 1,
    'stepWorld durante Manhã/Meio-Dia deve despachar grupo automaticamente sem esperar meia-noite'
  );
  assert.ok(
    (world.guildParties ?? []).length >= 1,
    'Despacho deve criar grupo híbrido persistente em world.guildParties'
  );

  // 2. Trava civil: sempre preserva >= 2 adultos civis fora de parties
  const activeParty = world.adventurerParties![0];
  const aliveCiviliansOutsideParty = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.lifeStage !== 'child' && a.lifeStage !== 'youth' && !a.partyId
  ).length;
  assert.ok(
    aliveCiviliansOutsideParty >= 2,
    `Deve preservar >= 2 adultos civis na vila (encontrado: ${aliveCiviliansOutsideParty})`
  );

  // 3. Blindagem de partyId: updateAgent não sobrescreve ação do grupo nem à noite
  world.time.dayProgress = 0.88; // Noite
  world.time.dayPhase = 'Noite';
  const partyLeader = world.agents.find((a) => a.id === activeParty.leaderId)!;
  const actionBefore = partyLeader.action;
  for (let i = 0; i < 20; i++) {
    stepWorld(world, 0.05);
  }
  assert.equal(partyLeader.partyId, activeParty.id, 'Membro em missão deve manter partyId');
  assert.notEqual(
    partyLeader.action,
    'resting',
    `Blindagem de partyId impede updateAgent noturno de sobrescrever ${actionBefore} para resting`
  );
  // Nenhum membro do grupo entra em água fora da ponte
  for (const mId of activeParty.memberIds) {
    const m = world.agents.find((a) => a.id === mId)!;
    const onWater = isPointInWater(m.x, m.y, world.map, 4);
    if (onWater) {
      assert.ok(
        Math.hypot(m.x - world.map.bridge.x, m.y - world.map.bridge.y) <= world.map.bridge.width + 60,
        'Membro de party em movimento só pode cruzar água pela região da ponte'
      );
    }
  }

  // 4. Sucessão automática: líder morre -> viceLeaderId assume liderança e promove novo vice
  const persistentGroup = world.guildParties![0];
  assert.ok(persistentGroup.leaderId, 'Grupo persistente deve ter leaderId');
  assert.ok(persistentGroup.viceLeaderId, 'Grupo persistente deve ter viceLeaderId');
  const oldLeaderId = persistentGroup.leaderId;
  const oldViceId = persistentGroup.viceLeaderId!;
  const oldLeader = world.agents.find((a) => a.id === oldLeaderId)!;
  oldLeader.alive = false;
  handleGuildPartyMemberLoss(world, oldLeaderId, 'baixa em teste');
  assert.equal(
    persistentGroup.leaderId,
    oldViceId,
    'viceLeaderId deve assumir liderança imediatamente quando leaderId morre'
  );
  assert.ok(
    persistentGroup.viceLeaderId && persistentGroup.viceLeaderId !== oldViceId,
    'Novo viceLeaderId deve ser promovido automaticamente'
  );
  assert.ok(
    persistentGroup.history.length >= 1 && persistentGroup.history.length <= 6,
    'Histórico do grupo persistente deve registrar sucessão (máx. 6 entradas)'
  );

  // 5. Ranks Bronze -> Prata -> Ouro via guildQuestsCompleted
  const rankTester = world.agents.find((a) => a.alive && a.species === 'human')!;
  rankTester.level = 1;
  rankTester.guildQuestsCompleted = 0;
  assert.equal(computeGuildRankForAgent(rankTester), 'Bronze');
  rankTester.guildQuestsCompleted = 2;
  assert.equal(computeGuildRankForAgent(rankTester), 'Prata');
  rankTester.guildQuestsCompleted = 5;
  assert.equal(computeGuildRankForAgent(rankTester), 'Ouro');

  // 6. Trava civil bloqueia novo despacho se restarem <= 3 adultos civis livres
  const freeAdults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.lifeStage !== 'child' && a.lifeStage !== 'youth' && !a.partyId
  );
  for (const extra of freeAdults.slice(2)) {
    extra.alive = false;
  }
  world.guildQuests = world.guildQuests ?? [];
  world.guildQuests.push({
    id: `q_blocked_${world.nextId++}`,
    kind: 'hunt',
    title: 'Contrato bloqueado pela trava civil',
    dangerTier: 1,
    targetX: village.centerX + 200,
    targetY: village.centerY,
    rewardCoins: 15,
    rewardXp: 20,
    createdDay: 1,
    expiresDay: 5,
    status: 'open',
    source: 'board',
  });
  const blockedParty = formAdventurerParty(world, () => 0.5);
  assert.equal(blockedParty, null, 'Não deve despachar grupo se violaria o piso de >= 2 civis livres');
});

test('101. v0.25.3: 6 Classes Reais sem dead-branches, habilidades ativas com cooldown (8-12s), cauterização de Troll, pedra de Golem, bônus de Ladrão e CA <= 16', async () => {
  const { determineGuildClass } = await import('./guild');
  const {
    computeAgentArmorClass,
    prepareGuildClassSkillOnAttack,
    tryCastClericHealingPrayer,
  } = await import('./combat');
  const { createMonsterEntity, resolveAgentAttackMonster } = await import('./monsters');
  const { ensureAgentEquipment } = await import('./economy');
  const { createNewbornAgent } = await import('./villages');

  const world = createWorldState(70102, 'lake_basin', 'classic');
  const village = world.villages[0];
  const names = new Set(world.agents.map((a) => a.name));
  const makeHero = (label: string) => {
    const a = createNewbornAgent(
      `hero_${label}_${world.nextId++}`,
      village.id,
      null,
      village.centerX,
      village.centerY,
      names,
      () => 0.4
    );
    a.lifeStage = 'adult';
    a.age = 24;
    a.guildMember = true;
    a.innateTraits = [];
    a.acquiredTraits = [];
    a.needs = { hunger: 10, energy: 95, health: 100 };
    a.hp = a.maxHp;
    ensureAgentEquipment(a);
    world.agents.push(a);
    return a;
  };

  // 1. Todas as 6 classes são alcançáveis via determineGuildClass (zero dead branches)
  const clericCandidate = makeHero('cleric');
  clericCandidate.profession = 'Curandeiro';
  clericCandidate.innateTraits = ['Afinidade Mágica'];
  assert.equal(determineGuildClass(clericCandidate), 'Clérigo');

  const mageCandidate = makeHero('mage');
  mageCandidate.profession = 'Sobrevivente';
  mageCandidate.innateTraits = ['Afinidade Mágica'];
  mageCandidate.stats = { vig: 4, agi: 5, ast: 9, cor: 5 };
  assert.equal(determineGuildClass(mageCandidate), 'Mago');

  const paladinCandidate = makeHero('paladin');
  paladinCandidate.profession = 'Ferreiro';
  paladinCandidate.personality = 'Corajoso';
  paladinCandidate.acquiredTraits = ['Devoto'];
  paladinCandidate.stats = { vig: 8, agi: 4, ast: 4, cor: 8 };
  assert.equal(determineGuildClass(paladinCandidate), 'Paladino');

  const archerCandidate = makeHero('archer');
  archerCandidate.profession = 'Caçador';
  archerCandidate.equipment!.weaponKind = 'bow';
  archerCandidate.stats = { vig: 5, agi: 8, ast: 6, cor: 5 };
  assert.equal(determineGuildClass(archerCandidate), 'Arqueiro');

  const rogueCandidate = makeHero('rogue');
  rogueCandidate.profession = 'Mercador';
  rogueCandidate.equipment!.weaponKind = 'dagger';
  rogueCandidate.stats = { vig: 4, agi: 9, ast: 8, cor: 4 };
  assert.equal(determineGuildClass(rogueCandidate), 'Ladrão');

  const knightCandidate = makeHero('knight');
  knightCandidate.profession = 'Construtor';
  knightCandidate.equipment!.weaponKind = 'sword';
  knightCandidate.stats = { vig: 9, agi: 4, ast: 4, cor: 7 };
  assert.equal(determineGuildClass(knightCandidate), 'Cavaleiro');

  // 2. Habilidades ativas (Cavaleiro, Arqueiro, Mago, Clérigo, Paladino, Ladrão) + cooldowns 8-12s
  const rngMid = () => 0.72;
  const golem = createMonsterEntity(`mon_golem_${world.nextId++}`, 'golem', village.centerX + 50, village.centerY, null, rngMid);
  const troll = createMonsterEntity(`mon_troll_${world.nextId++}`, 'troll', village.centerX + 60, village.centerY, null, rngMid);
  const skeleton = createMonsterEntity(`mon_skel_${world.nextId++}`, 'skeleton', village.centerX + 70, village.centerY, null, rngMid);

  // Cavaleiro: aplica desvantagem 3s + CD 10s
  knightCandidate.guildClass = 'Cavaleiro';
  knightCandidate.classSkillCooldown = 0;
  const knightSkill = prepareGuildClassSkillOnAttack({
    attacker: knightCandidate,
    hasFlankingAlly: false,
    isTargetUndead: true,
    baseAdvantage: 'normal',
    rng: rngMid,
  });
  assert.equal(knightSkill.skillUsed, 'Cavaleiro');
  assert.equal(knightSkill.applyTargetDisadvantageSec, 3);
  assert.equal(knightCandidate.classSkillCooldown, 10);

  // Arqueiro: vantagem +2 dano + arrow_shot + CD 9s
  archerCandidate.guildClass = 'Arqueiro';
  archerCandidate.classSkillCooldown = 0;
  const archerSkill = prepareGuildClassSkillOnAttack({
    attacker: archerCandidate,
    hasFlankingAlly: false,
    isTargetUndead: true,
    baseAdvantage: 'normal',
    rng: rngMid,
  });
  assert.equal(archerSkill.skillUsed, 'Arqueiro');
  assert.equal(archerSkill.effectiveAdvantage, 'advantage');
  assert.equal(archerSkill.physicalBonusDamage, 2);
  assert.equal(archerSkill.emitArrowShot, true);
  assert.equal(archerCandidate.classSkillCooldown, 9);

  // Mago: ignora pele de pedra do Golem, cauteriza regeneração do Troll, CD 8s
  mageCandidate.guildClass = 'Mago';
  mageCandidate.classSkillCooldown = 0;
  const golemHpBefore = golem.hp;
  const mageVsGolem = resolveAgentAttackMonster(mageCandidate, golem, 'spear', world, () => 0.92);
  assert.ok(mageVsGolem.damage > 0 && golem.hp < golemHpBefore, 'Mago deve causar dano arcano ignorando DR de pedra do Golem');
  assert.equal(mageCandidate.classSkillCooldown, 8);

  mageCandidate.classSkillCooldown = 0;
  resolveAgentAttackMonster(mageCandidate, troll, 'spear', world, () => 0.92);
  assert.ok((troll.fireSuppressedTimer ?? 0) > 0, 'Mago deve cauterizar regeneração do Troll');

  // Clérigo: ora e cura aliado ferido <= 180px + CD 10s
  clericCandidate.guildClass = 'Clérigo';
  clericCandidate.classSkillCooldown = 0;
  knightCandidate.hp = Math.max(4, Math.floor(knightCandidate.maxHp * 0.45));
  knightCandidate.needs.health = 45;
  const hpBeforeHeal = knightCandidate.hp;
  const healed = tryCastClericHealingPrayer(clericCandidate, world, rngMid);
  assert.ok(healed, 'Clérigo deve curar aliado ferido <= 180px');
  assert.ok(knightCandidate.hp > hpBeforeHeal);
  assert.equal(clericCandidate.classSkillCooldown, 10);

  // Paladino: +1d6 radiante (+2 contra morto-vivo) + autocura 1d4 + CD 12s
  paladinCandidate.guildClass = 'Paladino';
  paladinCandidate.classSkillCooldown = 0;
  const palSkill = prepareGuildClassSkillOnAttack({
    attacker: paladinCandidate,
    hasFlankingAlly: false,
    isTargetUndead: true,
    baseAdvantage: 'normal',
    rng: rngMid,
  });
  assert.equal(palSkill.skillUsed, 'Paladino');
  assert.ok(palSkill.physicalBonusDamage >= 3, 'Paladino deve somar radiante +2 contra morto-vivo');
  assert.ok(palSkill.paladinSelfHeal >= 1, 'Paladino deve gerar autocura (1d4)');
  assert.equal(paladinCandidate.classSkillCooldown, 12);

  // Ladrão: ataque furtivo +1d6 (CD 8s) + passiva +15% moedas em saque
  rogueCandidate.guildClass = 'Ladrão';
  rogueCandidate.classSkillCooldown = 0;
  const rogueSkill = prepareGuildClassSkillOnAttack({
    attacker: rogueCandidate,
    hasFlankingAlly: true,
    isTargetUndead: false,
    baseAdvantage: 'normal',
    rng: rngMid,
  });
  assert.equal(rogueSkill.skillUsed, 'Ladrão');
  assert.ok(rogueSkill.physicalBonusDamage >= 1);
  assert.equal(rogueCandidate.classSkillCooldown, 8);

  const wolfForKnight = createMonsterEntity(`mon_wk_${world.nextId++}`, 'wolf', village.centerX + 80, village.centerY, null, () => 0.5);
  const wolfForRogue = createMonsterEntity(`mon_wr_${world.nextId++}`, 'wolf', village.centerX + 85, village.centerY, null, () => 0.5);
  wolfForKnight.hp = 1;
  wolfForRogue.hp = 1;
  world.lootPouches = [];
  resolveAgentAttackMonster(knightCandidate, wolfForKnight, 'spear', world, () => 0.92);
  resolveAgentAttackMonster(rogueCandidate, wolfForRogue, 'spear', world, () => 0.92);
  assert.equal(world.lootPouches.length, 2);
  assert.ok(
    world.lootPouches[1].coins >= world.lootPouches[0].coins,
    'Ladrão deve receber bônus de +15% nas moedas geradas no saque'
  );

  // 3. Teto suave CA <= 16 preservado: nenhuma das 6 classes infla CA acima do teto
  knightCandidate.stats = { vig: 9, agi: 2, ast: 4, cor: 8 };
  knightCandidate.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    armorTier: 'iron',
    armorRarity: 'Lendário',
    armorBonuses: { armorClassBonus: 3, maxHpBonus: 12, damageReduction: 1 },
    hasShield: false,
    specialItem: null,
  };
  assert.equal(
    computeAgentArmorClass(knightCandidate),
    16,
    'Cavaleiro com armadura Lendária deve respeitar o teto suave CA <= 16 sem inflação de classe'
  );
  knightCandidate.guildClass = 'Paladino';
  assert.equal(computeAgentArmorClass(knightCandidate), 16);
});

test('102. v0.25.3: Contratos do Jogador (teto 3, moedas/fé/livre), gancho 6C (inDungeonId) e gancho Fase 5 (getAgentVillage)', async () => {
  const { postPlayerGuildContract } = await import('./guild');
  const { getAgentVillage } = await import('./villages');
  const { createMonsterEntity } = await import('./monsters');

  const world = createWorldState(70103, 'winding_river', 'classic');
  const village = world.villages[0];
  world.structures.push({
    id: `guild_102_${world.nextId++}`,
    kind: 'adventurer_guild',
    name: 'Guilda dos Aventureiros',
    villageId: village.id,
    x: village.centerX + 90,
    y: village.centerY - 30,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 0,
    roofColor: '#6C3C2A',
    woodTone: '#8C6239',
    variant: 0,
  });
  const stall = {
    id: `stall_102_${world.nextId++}`,
    kind: 'market_stall' as const,
    name: 'Barraquinha do Mercado',
    villageId: village.id,
    x: village.centerX + 45,
    y: village.centerY + 45,
    buildProgress: 100,
    complete: true,
    level: 1 as const,
    targetLevel: 1 as const,
    upgrading: false,
    capacity: 0,
    roofColor: '#9C4234',
    woodTone: '#8C6239',
    variant: 0,
    stallCoins: 100,
  };
  world.structures.push(stall);
  world.divineFaith = 60;

  // 1. Contrato pago com moedas (Tier 1 = 25)
  const c1 = postPlayerGuildContract(
    world,
    {
      kind: 'hunt',
      title: 'Limpar Estrada Norte',
      dangerTier: 1,
      targetX: village.centerX + 320,
      targetY: village.centerY - 120,
      fundedBy: 'coins',
    },
    () => 0.5
  );
  assert.equal(c1.ok, true);
  assert.equal(stall.stallCoins, 75);
  if (c1.ok) assert.equal(c1.quest.source, 'player');

  // 2. Contrato pago com Fé Divina (Tier 2 = 25)
  const c2 = postPlayerGuildContract(
    world,
    {
      kind: 'clear_camp',
      title: 'Conter Acampamento T2',
      dangerTier: 2,
      targetX: village.centerX + 480,
      targetY: village.centerY + 80,
      fundedBy: 'faith',
    },
    () => 0.5
  );
  assert.equal(c2.ok, true);
  assert.equal(world.divineFaith, 35);

  // 3. Modo Livre cobra 0 e teto rígido de 3 contratos do jogador simultâneos
  world.freeFaithMode = true;
  const c3 = postPlayerGuildContract(
    world,
    {
      kind: 'clear_dungeon',
      title: 'Explorar Cripta',
      dangerTier: 3,
      targetX: village.centerX + 600,
      targetY: village.centerY + 120,
      fundedBy: 'free',
    },
    () => 0.5
  );
  assert.equal(c3.ok, true);
  assert.equal(world.divineFaith, 35);

  const c4 = postPlayerGuildContract(
    world,
    {
      kind: 'escort',
      title: 'Quarto contrato excedente',
      dangerTier: 1,
      targetX: village.centerX + 200,
      targetY: village.centerY,
      fundedBy: 'free',
    },
    () => 0.5
  );
  assert.equal(c4.ok, false, 'Não pode aceitar mais de 3 contratos ativos do jogador');

  // 4. Gancho Passo 6C: agente com inDungeonId não é atualizado nem atacado na superfície
  const delver = world.agents.find((a) => a.alive && a.species === 'human')!;
  delver.inDungeonId = 'dungeon_crypt_1';
  delver.dungeonFloor = 2;
  const startX = delver.x;
  const startY = delver.y;
  const startHp = delver.hp;
  const wolfRightOnTop = createMonsterEntity(
    `mon_top_${world.nextId++}`,
    'wolf',
    delver.x + 8,
    delver.y + 8,
    null,
    () => 0.5
  );
  wolfRightOnTop.canEnterCentralChunk = true;
  world.monsters = [wolfRightOnTop];
  for (let i = 0; i < 40; i++) {
    stepWorld(world, 0.05);
  }
  assert.equal(delver.x, startX, 'Agente em masmorra não deve se mover no loop de superfície');
  assert.equal(delver.y, startY);
  assert.equal(delver.hp, startHp, 'Monstro de superfície não deve atingir agente com inDungeonId');

  // 5. Gancho Fase 5: getAgentVillage resolve corretamente múltiplas vilas e fallback
  const secondVillage = {
    ...village,
    id: 'village_2',
    name: 'Aldeia do Leste',
    centerX: village.centerX + 1200,
    centerY: village.centerY,
  };
  world.villages.push(secondVillage);
  delver.villageId = 'village_2';
  assert.equal(getAgentVillage(world, delver)?.id, 'village_2');
  delver.villageId = 'village_inexistente';
  assert.equal(getAgentVillage(world, delver)?.id, village.id);
});

test('103. v0.25.3: Estrada Comercial (3 arquétipos, <400B, faixa 200px livre de T3/Boss), Caravana Física (para se viajante morrer), comércio presencial e emboscada com escolta', async () => {
  const { isPointInWater, isPointNearTradeRoad } = await import('./mapGenerator');
  const { spawnMerchantCaravan, tryTriggerCaravanAmbush } = await import('./caravan');
  const { ensureAgentBag } = await import('./inventory');

  // 1. tradeRoad nos 3 arquétipos: 10–14 waypoints secos, < 400 bytes, T3/Boss fora de 200px
  const archetypes = ['winding_river', 'lake_basin', 'green_island'] as const;
  for (let idx = 0; idx < archetypes.length; idx++) {
    const w = createWorldState(70110 + idx, archetypes[idx], 'classic');
    const road = w.map.tradeRoad;
    assert.ok(road && road.length >= 10 && road.length <= 14, `${archetypes[idx]} deve ter 10–14 waypoints na tradeRoad (recebeu ${road?.length})`);
    const serializedBytes = Buffer.byteLength(JSON.stringify(road), 'utf8');
    assert.ok(serializedBytes < 400, `tradeRoad deve ocupar < 400B no JSON (ocupou ${serializedBytes}B)`);
    for (const pt of road!) {
      assert.equal(isPointInWater(pt.x, pt.y, w.map, 4), false, `Waypoint (${pt.x},${pt.y}) da tradeRoad em ${archetypes[idx]} deve estar em terra seca`);
    }
    for (const m of w.monsters ?? []) {
      if (m.dangerTier >= 3) {
        assert.equal(
          isPointNearTradeRoad(m.x, m.y, road, 180),
          false,
          `Monstro T3+ ${m.species} em ${archetypes[idx]} não deve spawnar sobre o corredor da Estrada Comercial`
        );
      }
    }
  }

  // 2. Caravana segue tradeRoad no stepWorld e PARA permanentemente se travelerAlive === false
  const world = createWorldState(70120, 'winding_river', 'classic');
  world.time.totalDays = 14;
  world.time.dayProgress = 0.3;
  world.time.dayPhase = 'Manhã';
  const caravan = spawnMerchantCaravan(world, () => 0.4, undefined, false)!;
  assert.ok(caravan);
  assert.equal(caravan.phase, 'arriving');
  assert.equal(caravan.travelerAlive, true);
  const startPos = { x: caravan.x, y: caravan.y };
  for (let i = 0; i < 40; i++) {
    stepWorld(world, 0.05);
  }
  assert.ok(
    Math.hypot(caravan.x - startPos.x, caravan.y - startPos.y) > 25,
    'Caravana com viajante vivo deve avançar pela Estrada Comercial durante stepWorld'
  );

  // Emboscada calibrada: gera 2-3 ameaças T1-T2 (nunca T3/Boss) + contrato 'escort' na Guilda
  const village = world.villages[0];
  world.structures.push({
    id: `guild_103_${world.nextId++}`,
    kind: 'adventurer_guild',
    name: 'Guilda dos Aventureiros',
    villageId: village.id,
    x: village.centerX + 85,
    y: village.centerY - 35,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#6C3C2A',
    woodTone: '#8C6239',
    variant: 0,
  });
  const ambush = tryTriggerCaravanAmbush(world, () => 0.6, undefined, true);
  assert.equal(ambush.triggered, true);
  assert.ok(ambush.ambusherCount >= 2 && ambush.ambusherCount <= 3);
  assert.ok(
    (world.guildQuests ?? []).some((q) => q.kind === 'escort'),
    'Emboscada na estrada deve criar contrato de escolta na Guilda'
  );
  const ambushMonsters = (world.monsters ?? []).filter((m) => m.id.startsWith('mon_ambush_'));
  assert.ok(
    ambushMonsters.every((m) => m.dangerTier <= 2),
    'Emboscada na estrada nunca pode gerar monstros T3 ou Chefes'
  );

  // Se viajante morrer, carroça congela na estrada e não anda nem parte sozinha
  caravan.ambushActive = false;
  caravan.travelerAlive = false;
  caravan.travelerHp = 0;
  const frozenX = caravan.x;
  const frozenY = caravan.y;
  for (let i = 0; i < 30; i++) {
    stepWorld(world, 0.05);
  }
  assert.equal(caravan.x, frozenX, 'Carroça sem viajante vivo não deve se mover');
  assert.equal(caravan.y, frozenY);

  // 3. Comércio físico presencial: aldeão com tesouro caminha até a caravana estacionada e negocia via stepWorld
  world.monsters = (world.monsters ?? []).filter((m) => !m.id.startsWith('mon_ambush_'));
  caravan.travelerAlive = true;
  caravan.travelerHp = 36;
  caravan.phase = 'parked';
  caravan.x = caravan.anchorX;
  caravan.y = caravan.anchorY;
  const shopper = world.agents.find((a) => a.alive && a.species === 'human')!;
  shopper.x = caravan.x + 80;
  shopper.y = caravan.y + 18;
  shopper.needs = { hunger: 10, energy: 95, health: 100 };
  const bag = ensureAgentBag(shopper);
  bag.dungeonLoot = 2;
  const coinsBefore = shopper.coins ?? 0;
  shopper.action = 'trading';
  shopper.targetId = 'caravan';
  shopper.targetPos = { x: caravan.x + 38, y: caravan.y + 18 };
  shopper.actionTimer = 1.2;

  for (let i = 0; i < 120; i++) {
    stepWorld(world, 0.05);
    if ((shopper.bag?.dungeonLoot ?? 0) === 0) break;
  }
  assert.equal(shopper.bag?.dungeonLoot ?? 0, 0, 'Aldeão deve vender tesouro fisicamente ao chegar na Caravana');
  assert.ok((shopper.coins ?? 0) > coinsBefore, 'Aldeão deve receber moedas pela venda presencial na Caravana');
});

test('104. v0.25.3: SaveManager — migração defensiva das 6 Classes/Rank Bronze, 0 bytes em timers transitórios, guildParties, tradeRoad e travelerAlive', async () => {
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');
  const { spawnMerchantCaravan } = await import('./caravan');
  const { createMonsterEntity } = await import('./monsters');

  const world = createWorldState(70130, 'winding_river', 'classic');
  world.time.totalDays = 15;
  const caravan = spawnMerchantCaravan(world, () => 0.4, undefined, true)!;
  caravan.travelerAlive = false;
  caravan.travelerHp = 0;

  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  humans[0].guildMember = true;
  humans[0].guildClass = 'Paladino';
  humans[0].guildRank = 'Ouro';
  humans[0].classSkillCooldown = 7.5;
  humans[0].disadvantageTimer = 2.4;
  const portalForRun = world.dungeons!.find((d) => d.isInfinitePortal) ?? world.dungeons![0];
  humans[0].inDungeonId = portalForRun.id;
  humans[0].dungeonFloor = 3;
  portalForRun.activeRunId = 'drun_test_104';
  world.dungeonRuns = [
    {
      id: 'drun_test_104',
      dungeonId: portalForRun.id,
      theme: portalForRun.theme ?? 'cursed_crypt',
      villageId: world.villages[0].id,
      guildPartyId: 'gparty_104',
      memberIds: [humans[0].id],
      floor: 3,
      startFloor: 1,
      roomIndex: 1,
      totalRooms: 4,
      seed: 10401,
      phase: 'combat',
      phaseTimerSec: 0,
      startedDay: 15,
      blockLoot: { coins: 12, materials: {}, rarityBoost: 0 },
      securedLoot: { coins: 0, materials: {}, items: [] },
      roomMonsters: [],
    },
  ];

  const mon = createMonsterEntity(`mon_s104_${world.nextId++}`, 'wolf', 1100, 1100, null, () => 0.5);
  mon.disadvantageTimer = 2.9;
  world.monsters = [mon];

  world.guildParties = [
    {
      id: 'gparty_104',
      name: 'Companhia do Sol',
      villageId: world.villages[0].id,
      fame: 42,
      history: ['Dia 12: Limpou a ruína norte'],
      leaderId: humans[0].id,
      viceLeaderId: humans[1].id,
      contractorIds: [humans[2].id],
      activeQuestId: null,
      status: 'in_dungeon',
      inDungeonId: portalForRun.id,
      activeDungeonRunId: 'drun_test_104',
      deepestFloorByTheme: { crypt: 2 },
      defeatMarks: 1,
      lastDefeatReason: 'recuo estratégico',
    },
  ];

  // 1. Round-trip limpo + 0 bytes para timers transitórios
  const saved = serializeWorldSave(world);
  assert.equal(saved.json.includes('"classSkillCooldown"'), false, 'classSkillCooldown deve ocupar 0 bytes no save');
  assert.equal(saved.json.includes('"disadvantageTimer"'), false, 'disadvantageTimer deve ocupar 0 bytes no save');

  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const loaded = parsed.envelope.world;
  assert.equal(loaded.guildParties?.length, 1);
  assert.equal(loaded.guildParties?.[0].name, 'Companhia do Sol');
  assert.equal(loaded.guildParties?.[0].fame, 42);
  assert.equal(loaded.merchantCaravan?.travelerAlive, false);
  assert.ok((loaded.map.tradeRoad?.length ?? 0) >= 10);
  const loadedHero = loaded.agents.find((a) => a.id === humans[0].id)!;
  assert.equal(loadedHero.guildClass, 'Paladino');
  assert.equal(loadedHero.inDungeonId, portalForRun.id);
  assert.equal(loadedHero.dungeonFloor, 3);
  assert.equal(loadedHero.classSkillCooldown, undefined);

  // 2. Migração defensiva de save legado (Vanguarda/Patrulheiro/Arcanista/Curandeiro + Novato + sem tradeRoad)
  const legacyRaw = JSON.parse(saved.json);
  legacyRaw.world.agents[0].guildClass = 'Vanguarda';
  legacyRaw.world.agents[0].guildRank = 'Novato';
  legacyRaw.world.agents[1].guildClass = 'Patrulheiro';
  legacyRaw.world.agents[2].guildClass = 'Arcanista';
  legacyRaw.world.agents[3].guildClass = 'Curandeiro';
  delete legacyRaw.world.map.tradeRoad;
  delete legacyRaw.world.guildParties;

  const migratedRes = parseWorldSaveJson(JSON.stringify(legacyRaw));
  assert.equal(migratedRes.ok, true);
  if (!migratedRes.ok) return;
  assert.equal(migratedRes.migrated, true);
  assert.equal(migratedRes.envelope.world.agents[0].guildClass, 'Cavaleiro');
  assert.equal(migratedRes.envelope.world.agents[0].guildRank, 'Bronze');
  assert.equal(migratedRes.envelope.world.agents[1].guildClass, 'Arqueiro');
  assert.equal(migratedRes.envelope.world.agents[2].guildClass, 'Mago');
  assert.equal(migratedRes.envelope.world.agents[3].guildClass, 'Clérigo');
  assert.ok(
    (migratedRes.envelope.world.map.tradeRoad?.length ?? 0) >= 10,
    'Save legado sem tradeRoad deve regenerar Estrada Comercial automaticamente'
  );
  assert.deepEqual(migratedRes.envelope.world.guildParties, []);
});

test('105. v0.25.4: Cemitério por Família — jazigo por clã, lápide comum, teto de 18 registros preservando líderes/protagonistas e migração de memorialNames', async () => {
  const { recordDeceasedInMemorial, findMemorialToVisit, MAX_MEMORIAL_ENTRIES } = await import(
    './settlement6A'
  );
  const { foundClan } = await import('./clans');
  const { isPointInWater } = await import('./mapGenerator');
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');

  const world = createWorldState(70140, 'winding_river', 'classic');
  const village = world.villages[0];
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const leader = humans[0];
  const protag = humans[1];
  const clanless = humans[2];

  const clan = foundClan(leader, world, () => 0.35, {
    reason: 'family',
    initialMembers: [leader, protag],
  })!;
  assert.ok(clan);
  world.protagonistIds = [protag.id];

  // 1. Morte de membro com clã cria 1 memorial_family_tomb em terreno seco, longe da tradeRoad
  leader.alive = false;
  leader.age = 54;
  leader.deathYear = 3;
  const tomb1 = recordDeceasedInMemorial(world, leader, 'Combate (Goblin)');
  assert.ok(tomb1, 'Deve criar Jazigo da Família');
  assert.equal(tomb1!.kind, 'memorial_family_tomb');
  assert.equal(tomb1!.memorialClanId, clan.id);
  assert.equal(isPointInWater(tomb1!.x, tomb1!.y, world.map, 20), false, 'Jazigo não deve ficar na água');
  assert.equal(tomb1!.memorialEntries?.length, 1);
  assert.equal(tomb1!.memorialEntries?.[0].name, leader.name);
  assert.equal(tomb1!.memorialEntries?.[0].age, 54);
  assert.equal(tomb1!.memorialEntries?.[0].deathYear, 3);
  assert.equal(tomb1!.memorialEntries?.[0].cause, 'Combate (Goblin)');

  // 2. Segundo membro do mesmo clã reutiliza o mesmo jazigo
  protag.alive = false;
  protag.age = 41;
  protag.deathYear = 4;
  const tomb2 = recordDeceasedInMemorial(world, protag, 'Emboscada na estrada');
  assert.equal(tomb2?.id, tomb1?.id, 'Segundo membro do clã deve entrar no mesmo Jazigo da Família');
  assert.equal(tomb1!.memorialEntries?.length, 2);

  // 3. Aldeão sem clã vai para a Lápide Comum dos Viajantes
  clanless.clanId = null;
  clanless.alive = false;
  clanless.age = 29;
  clanless.deathYear = 4;
  const common = recordDeceasedInMemorial(world, clanless, 'Inanição');
  assert.ok(common);
  assert.equal(common!.kind, 'memorial_gravestone');
  assert.equal(common!.memorialClanId, null);
  assert.equal(common!.memorialEntries?.[0].cause, 'Inanição');

  // 4. Parente vivo em luto prefere visitar o jazigo da própria família
  const relative = humans[3];
  relative.clanId = clan.id;
  const visitTarget = findMemorialToVisit(world, village.id, relative);
  assert.equal(visitTarget?.id, tomb1?.id, 'Parente do clã deve visitar o próprio jazigo');

  // 5. Teto MAX_MEMORIAL_ENTRIES (18) preserva líder e protagonista
  for (let i = 0; i < MAX_MEMORIAL_ENTRIES + 4; i++) {
    const extra = {
      ...clanless,
      id: `dead_extra_${i}`,
      name: `Viajante_${i}`,
      clanId: clan.id,
      age: 35 + (i % 10),
      deathYear: 5 + i,
    };
    recordDeceasedInMemorial(world, extra, 'Velhice');
  }
  assert.equal(tomb1!.memorialEntries?.length, MAX_MEMORIAL_ENTRIES);
  assert.ok(
    tomb1!.memorialEntries!.some((e) => e.name === leader.name),
    'Líder do clã deve ser preservado no teto de registros do jazigo'
  );
  assert.ok(
    tomb1!.memorialEntries!.some((e) => e.name === protag.name),
    'Protagonista deve ser preservado no teto de registros do jazigo'
  );

  // 6. Save/Load round-trip + migração legada sintetizando memorialEntries de memorialNames
  const saved = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const loadedTomb = parsed.envelope.world.structures.find((s) => s.id === tomb1!.id)!;
  assert.equal(loadedTomb.kind, 'memorial_family_tomb');
  assert.equal(loadedTomb.memorialClanId, clan.id);
  assert.equal(loadedTomb.memorialEntries?.length, MAX_MEMORIAL_ENTRIES);

  const legacyRaw = JSON.parse(saved.json);
  const rawCommon = legacyRaw.world.structures.find((s: { id: string }) => s.id === common!.id);
  delete rawCommon.memorialEntries;
  rawCommon.memorialNames = ['Ana Antiga', 'Beto Antigo'];
  const legacyParsed = parseWorldSaveJson(JSON.stringify(legacyRaw));
  assert.equal(legacyParsed.ok, true);
  if (!legacyParsed.ok) return;
  const migratedCommon = legacyParsed.envelope.world.structures.find((s) => s.id === common!.id)!;
  assert.equal(migratedCommon.memorialEntries?.length, 2);
  assert.equal(migratedCommon.memorialEntries?.[0].name, 'Ana Antiga');
  assert.equal(migratedCommon.memorialEntries?.[0].cause, 'Causas naturais');
});

test('106. v0.25.4 / v0.36.11: Clan.history — marcos de fundação, estandarte, sucessão, extinção, teto de 12 preservando fundação e persistência no save', async () => {
  const { foundClan, handleClanSuccession, addClanHistoryMilestone } = await import('./clans');
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');

  const world = createWorldState(70141, 'winding_river', 'classic');
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const founder = humans[0];
  const heir = humans[1];

  const clan = foundClan(founder, world, () => 0.4, {
    reason: 'family',
    initialMembers: [founder, heir],
  })!;
  assert.ok(clan.history && clan.history.length >= 1, 'Clã deve nascer com histórico de fundação');
  const foundingEntry = clan.history![0];

  // Sucessão de líder
  founder.alive = false;
  handleClanSuccession(founder, world);
  assert.ok(
    clan.history!.some((h) => h.includes(heir.name) && h.toLowerCase().includes('liderança')),
    'Sucessão deve registrar novo líder no histórico do clã'
  );

  // Teto de 12 marcos preserva o primeiro marco de fundação
  for (let i = 1; i <= 14; i++) {
    addClanHistoryMilestone(clan, `Marco Extra ${i} no Ano ${i}`);
  }
  assert.equal(clan.history!.length, 12);
  assert.equal(clan.history![0], foundingEntry, 'Primeiro marco de fundação deve ser preservado');
  assert.equal(clan.history![11], 'Marco Extra 14 no Ano 14');

  // Extinção do clã
  heir.alive = false;
  handleClanSuccession(heir, world);
  assert.equal(clan.extinct, true);
  assert.ok(
    clan.history!.some((h) => h.toLowerCase().includes('extinta')),
    'Extinção deve ser registrada no histórico do clã'
  );

  // Save/Load round-trip e fallback legado
  const saved = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const loadedClan = parsed.envelope.world.clans.find((c) => c.id === clan.id)!;
  assert.equal(loadedClan.history?.length, 12);
  assert.equal(loadedClan.history?.[0], foundingEntry);

  const legacyRaw = JSON.parse(saved.json);
  delete legacyRaw.world.clans[0].history;
  const legacyParsed = parseWorldSaveJson(JSON.stringify(legacyRaw));
  assert.equal(legacyParsed.ok, true);
  if (!legacyParsed.ok) return;
  assert.ok(
    (legacyParsed.envelope.world.clans[0].history?.length ?? 0) >= 1,
    'Save legado sem history deve sintetizar marco inicial de fundação'
  );
});

test('107. v0.25.4: Eventos críticos — morte em cativeiro emite target com agentId, structureId e coordenadas reais da jaula', async () => {
  const { foundGoblinCamp, updateGoblinCampsDaily } = await import('./goblins');

  const world = createWorldState(70142, 'winding_river', 'classic');
  world.time.totalDays = 20;
  const camp = foundGoblinCamp(world, () => 0.5)!;
  assert.ok(camp);

  const cage = world.structures.find(
    (s) => s.kind === 'goblin_cage' && s.villageId === camp.id
  )!;
  assert.ok(cage, 'Acampamento deve possuir jaula goblin_cage');

  const captive = world.agents.find((a) => a.alive && a.species === 'human')!;
  captive.captiveInStructureId = cage.id;
  cage.captiveAgentId = captive.id;
  cage.captiveSinceDay = world.time.totalDays - 5;

  const events: Array<{ type: string; message: string; target?: { agentId?: string; structureId?: string; x: number; y: number } }> = [];
  updateGoblinCampsDaily(world, () => 0.5, (type, message, target) => {
    events.push({ type, message, target });
  });

  const deathEvent = events.find((e) => e.type === 'death' && e.message.includes(captive.name));
  assert.ok(deathEvent, 'Deve emitir evento de morte após 5 dias sem resgate');
  assert.equal(deathEvent!.target?.agentId, captive.id);
  assert.equal(deathEvent!.target?.structureId, cage.id);
  assert.equal(deathEvent!.target?.x, cage.x);
  assert.equal(deathEvent!.target?.y, cage.y);
});

test('108. v0.25.4: Configurações visuais — showActionBubbles e showOrganicTrails persistem no save e migram para true em saves legados', async () => {
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');

  const world = createWorldState(70143, 'winding_river', 'classic');
  // Padrão implícito é ligado (undefined ou true)
  assert.notEqual(world.showActionBubbles, false);
  assert.notEqual(world.showOrganicTrails, false);

  world.showActionBubbles = false;
  world.showOrganicTrails = false;

  const saved = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.envelope.world.showActionBubbles, false);
  assert.equal(parsed.envelope.world.showOrganicTrails, false);

  // Save legado sem os dois campos deve migrar com ambos ativos (true)
  const legacyRaw = JSON.parse(saved.json);
  delete legacyRaw.world.showActionBubbles;
  delete legacyRaw.world.showOrganicTrails;
  const legacyParsed = parseWorldSaveJson(JSON.stringify(legacyRaw));
  assert.equal(legacyParsed.ok, true);
  if (!legacyParsed.ok) return;
  assert.equal(legacyParsed.envelope.world.showActionBubbles, true);
  assert.equal(legacyParsed.envelope.world.showOrganicTrails, true);
});

test('109. v0.26.0: Bandidos — spawn tardio seco, teto de 2 acampamentos, isolamento demográfico, recuo na metade e poda de mortos', async () => {
  const { updateBanditCampsDaily, foundBanditCamp, shouldBanditRetreat } = await import('./bandits');
  const { isPointInWater, isPointNearTradeRoad, isPointInCentralChunk } = await import('./mapGenerator');
  const world = createWorldState(80260, 'winding_river', 'classic');
  const rng = () => 0.42;

  // Antes do Dia 14: não surge
  world.time.totalDays = 10;
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 10) {
    const base = world.agents.find((a) => a.species === 'human')!;
    world.agents.push({
      ...base,
      id: `hum_extra_${world.nextId++}`,
      name: `Aldeão ${world.nextId}`,
      alive: true,
      homeId: null,
    });
  }
  updateBanditCampsDaily(world, rng);
  assert.equal((world.banditCamps ?? []).length, 0, 'Bandidos não devem surgir antes do Dia 14');

  // Dia >= 14 e >= 8 humanos: surge em terreno seco periférico fora do corredor anti-T3
  world.time.totalDays = 16;
  const humansBefore = world.agents.filter((a) => a.alive && a.species === 'human').length;
  updateBanditCampsDaily(world, rng);
  assert.equal((world.banditCamps ?? []).filter((c) => c.state === 'active').length, 1);
  const camp = world.banditCamps![0];
  assert.equal(isPointInCentralChunk(camp.centerX, camp.centerY, 0), false);
  assert.equal(isPointInWater(camp.centerX, camp.centerY, world.map, 30), false);
  assert.equal(isPointNearTradeRoad(camp.centerX, camp.centerY, world.map.tradeRoad, 150), false);

  // Teto rígido de 2 acampamentos mesmo forçando várias rodadas
  world.time.totalDays = 30;
  updateBanditCampsDaily(world, rng);
  foundBanditCamp(world, rng);
  foundBanditCamp(world, rng);
  assert.ok(
    (world.banditCamps ?? []).filter((c) => c.state === 'active').length <= 2,
    'Nunca pode exceder 2 acampamentos ativos'
  );

  // Isolamento da demografia humana
  const humansAfter = world.agents.filter((a) => a.alive && a.species === 'human').length;
  assert.equal(humansAfter, humansBefore, 'Bandidos não podem entrar na contagem humana');
  const bandits = world.agents.filter((a) => a.alive && a.species === 'bandit' && a.banditCampId === camp.id);
  assert.ok(bandits.length >= 3);
  for (const b of bandits) {
    assert.equal(b.clanId, null);
  }

  // Recuo tático quando perde metade do bando
  const half = Math.ceil(bandits.length / 2);
  for (let i = 0; i < half; i++) {
    bandits[i].alive = false;
    bandits[i].hp = 0;
  }
  const survivor = bandits.find((b) => b.alive)!;
  assert.equal(shouldBanditRetreat(world, survivor), true, 'Sobrevivente deve recuar após perder metade do bando');

  // Roda stepWorld para confirmar movimento de recuo integrado e poda de mortos
  stepWorld(world, 0.25);
  assert.equal(survivor.banditState, 'retreating');
  const deadId = bandits[0].id;
  const { pruneWorldHistoryDaily } = await import('./engine');
  pruneWorldHistoryDaily(world);
  assert.equal(
    world.agents.some((a) => a.id === deadId),
    false,
    'Bandidos mortos devem ser podados em pruneWorldHistoryDaily'
  );
});

test('110. v0.26.0: Bandidos — extorsão de pedágio, emboscada na tradeRoad e drop de Mapa Rasgado revelando névoa', async () => {
  const { foundBanditCamp, attemptBanditExtortion, handleBanditDefeatedByHuman } = await import('./bandits');
  const { tryTriggerCaravanAmbush } = await import('./caravan');
  const { claimLootPouch } = await import('./monsters');
  const world = createWorldState(80261, 'winding_river', 'classic');
  world.time.totalDays = 20;

  const camp = foundBanditCamp(world, () => 0.3)!;
  assert.ok(camp);
  const bandit = world.agents.find((a) => a.alive && a.species === 'bandit' && a.banditCampId === camp.id)!;
  const victim = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  victim.x = camp.centerX + 40;
  victim.y = camp.centerY;
  victim.coins = 20;
  victim.partyId = null;

  // Afasta outros humanos para simular alvo isolado
  for (const h of world.agents) {
    if (h.species === 'human' && h.id !== victim.id) {
      h.x = 1200;
      h.y = 1200;
    }
  }

  // Extorsão cobra pedágio sem matar o humano
  const outcome = attemptBanditExtortion(world, bandit, victim, camp);
  assert.equal(outcome, 'paid');
  assert.ok(victim.coins < 20, 'Humano deve pagar pedágio');
  assert.equal(victim.alive, true, 'Extorsão evita morte imediata');
  assert.ok(camp.plunder > 10, 'Saque vai para o acampamento bandido');

  // Integração com emboscada da Caravana na tradeRoad
  const roadPt = world.map.tradeRoad?.[Math.floor((world.map.tradeRoad.length - 1) * 0.5)] ?? {
    x: world.villages[0].centerX + 420,
    y: world.villages[0].centerY,
  };
  world.merchantCaravan = {
    id: 'caravan_test_110',
    merchantName: 'Gareth, o Masca',
    x: roadPt.x,
    y: roadPt.y,
    anchorX: world.villages[0].centerX + 120,
    anchorY: world.villages[0].centerY,
    facing: 1,
    phase: 'arriving',
    arrivedDay: 19,
    departDay: 22,
    coins: 120,
    markupMultiplier: 1.2,
    craftedStock: [],
    materialsOffer: {},
    medicineOffer: 2,
    fogMapOffer: 1,
    travelerAlive: true,
    travelerHp: 36,
    travelerMaxHp: 36,
  };
  const ambush = tryTriggerCaravanAmbush(world, () => 0.2, undefined, true);
  assert.equal(ambush.triggered, false, 'Caravana sem escolta com moedas conclui pedágio sem escalar combate');
  assert.equal(world.merchantCaravan.coins, 108, 'Pedágio da estrada (12 moedas) deve ser debitado da caravana');
  const retreatingBandits = world.agents.filter((a) => a.alive && a.species === 'bandit' && a.banditState === 'retreating');
  assert.ok(retreatingBandits.length >= 1, 'Patrulha real de bandidos deve recuar após receber o pedágio da caravana');

  // Drop de Mapa Rasgado em loot_pouch ao ser derrotado por humano e revelação da névoa
  const fogBefore = world.fogOfWar?.exploredData ?? '';
  handleBanditDefeatedByHuman(world, bandit, () => 0.05, true);
  const tornPouch = (world.lootPouches ?? []).find((p) => p.tornMap === true);
  assert.ok(tornPouch, 'Deve gerar loot_pouch com tornMap: true');
  tornPouch!.x = world.map.width - 520;
  tornPouch!.y = world.map.height - 460;
  claimLootPouch(world, victim, tornPouch!);
  assert.notEqual(world.fogOfWar?.exploredData, fogBefore, 'Coletar Mapa Rasgado deve revelar área da névoa');
});

test('111. v0.26.0: Hobgoblin Chefe de Guerra — promoção tardia, aura, desordem na morte, 2 jaulas e escaramuça sem loot_pouch', async () => {
  const { foundGoblinCamp, updateGoblinCampsDaily, resolveAgentVsAgentAttack, getGoblinRoleLabel } = await import('./goblins');
  const { foundBanditCamp } = await import('./bandits');
  const world = createWorldState(80262, 'winding_river', 'classic');

  const gCamp = foundGoblinCamp(world, () => 0.4)!;
  assert.ok(gCamp);
  world.time.totalDays = 5;
  updateGoblinCampsDaily(world, () => 0.4);
  assert.equal(
    world.agents.some((a) => a.species === 'goblin' && a.goblinCampId === gCamp.id && a.goblinRole === 'hobgoblin'),
    false,
    'Não promove Hobgoblin antes do Dia 14'
  );

  // Avança para Dia 15 e garante >= 5 goblins vivos no acampamento
  world.time.totalDays = 15;
  const goblins = world.agents.filter((a) => a.alive && a.species === 'goblin' && a.goblinCampId === gCamp.id);
  while (goblins.length < 5) {
    const clone = { ...goblins[0], id: `gob_clone_${world.nextId++}`, goblinRole: 'warrior' as const, lifeStage: 'adult' as const };
    world.agents.push(clone);
    goblins.push(clone);
  }
  updateGoblinCampsDaily(world, () => 0.4);
  const hobs = world.agents.filter((a) => a.alive && a.species === 'goblin' && a.goblinCampId === gCamp.id && a.goblinRole === 'hobgoblin');
  assert.equal(hobs.length, 1, 'Deve promover exatamente 1 Hobgoblin Chefe de Guerra por acampamento maduro');
  assert.equal(getGoblinRoleLabel('hobgoblin'), 'Hobgoblin Chefe de Guerra');

  // Acampamento maduro com Hobgoblin permite até 2 jaulas tribais
  updateGoblinCampsDaily(world, () => 0.4);
  const cages = world.structures.filter((s) => s.kind === 'goblin_cage' && s.villageId === gCamp.id);
  assert.ok(cages.length >= 1 && cages.length <= 2, 'Acampamento maduro com Hobgoblin comporta até 2 jaulas');

  // Escaramuça NPC-vs-NPC (Goblin x Bandido): ZERO loot_pouch
  const bCamp = foundBanditCamp(world, () => 0.7)!;
  const bandit = world.agents.find((a) => a.alive && a.species === 'bandit' && a.banditCampId === bCamp.id)!;
  const hob = hobs[0];
  bandit.x = hob.x + 12;
  bandit.y = hob.y;
  bandit.hp = 1;
  bandit.needs.health = 1;
  const pouchesBefore = (world.lootPouches ?? []).length;
  resolveAgentVsAgentAttack(hob, bandit, world, () => 0.99);
  assert.equal((world.lootPouches ?? []).length, pouchesBefore, 'Combate NPC-vs-NPC não deve dropar loot_pouch');

  // Morte do Hobgoblin causa desordem/recuo nos subordinados do mesmo acampamento
  const killer = world.agents.find((a) => a.alive && a.species === 'human')!;
  killer.x = hob.x + 10;
  killer.y = hob.y;
  killer.stats = { vig: 16, agi: 12, ast: 10, cor: 12 };
  killer.equipment = { weaponKind: 'sword', weaponTier: 'iron', armorTier: 'iron', hasShield: true, specialItem: null };
  hob.hp = 1;
  hob.needs.health = 1;
  resolveAgentVsAgentAttack(killer, hob, world, () => 0.99);
  assert.equal(hob.alive, false);
  const ally = world.agents.find((a) => a.alive && a.species === 'goblin' && a.goblinCampId === gCamp.id && a.id !== hob.id)!;
  assert.ok((ally.goblinDisorderTimer ?? 0) > 0, 'Subordinados devem sofrer desordem temporária');
  assert.equal(ally.goblinRaidState, 'retreating', 'Subordinados devem recuar após queda do Hobgoblin');
});

test('112. v0.26.0: Caravana (Passo 7A) — escolta zera ágio (1.2 -> 1.0) e evento Caravana Emboscada nunca usa T3/Chefe', async () => {
  const { syncCaravanEscortMarkup, postCaravanEscortContract } = await import('./caravan');
  const { triggerCaravanAmbushEvent } = await import('./worldEvents');
  const world = createWorldState(80263, 'winding_river', 'classic');
  world.time.totalDays = 16;

  // Garante Guilda construída
  world.structures.push({
    id: 'guild_test_112',
    kind: 'adventurer_guild',
    name: 'Guilda dos Aventureiros',
    villageId: world.villages[0].id,
    x: world.villages[0].centerX + 120,
    y: world.villages[0].centerY - 90,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 4,
    roofColor: '#4A5B6B',
    woodTone: '#7B5B3E',
    variant: 0,
  });

  world.merchantCaravan = {
    id: 'caravan_test_112',
    merchantName: 'Aldric, o Mercador',
    x: world.villages[0].centerX + 380,
    y: world.villages[0].centerY,
    anchorX: world.villages[0].centerX + 120,
    anchorY: world.villages[0].centerY,
    facing: 1,
    phase: 'arriving',
    arrivedDay: 15,
    departDay: 19,
    coins: 120,
    markupMultiplier: 1.2,
    craftedStock: [],
    materialsOffer: {},
    medicineOffer: 2,
    fogMapOffer: 1,
    travelerAlive: true,
    travelerHp: 36,
    travelerMaxHp: 36,
  };

  // Sem escolta: ágio padrão 1.2
  assert.equal(syncCaravanEscortMarkup(world), false);
  assert.equal(world.merchantCaravan.markupMultiplier, 1.2);

  // Publica contrato de escolta e ativa grupo
  const qId = postCaravanEscortContract(world);
  assert.ok(qId);
  const quest = world.guildQuests!.find((q) => q.id === qId)!;
  quest.status = 'active';
  const escortLeaderId = world.agents.find((a) => a.species === 'human')!.id;
  world.adventurerParties = [
    {
      id: 'party_escort_112',
      leaderId: escortLeaderId,
      questId: qId!,
      memberIds: [escortLeaderId],
      targetX: world.merchantCaravan.x,
      targetY: world.merchantCaravan.y,
      state: 'executing',
      startedDay: 16,
      maxDays: 4,
    },
  ];
  assert.equal(syncCaravanEscortMarkup(world), true);
  assert.equal(world.merchantCaravan.markupMultiplier, 1.0, 'Escolta ativa deve zerar ágio da Caravana');

  // Encerra escolta: volta a 1.2
  quest.status = 'completed';
  assert.equal(syncCaravanEscortMarkup(world), false);
  assert.equal(world.merchantCaravan.markupMultiplier, 1.2);

  // Evento Caravana Emboscada sem bandidos/goblins ativos usa fallback T1–T2 (nunca T3/Chefe)
  world.goblinCamps = [];
  world.banditCamps = [];
  const ambushRes = triggerCaravanAmbushEvent(world, () => 0.5, undefined, true);
  assert.equal(ambushRes.triggered, true);
  assert.equal(world.merchantCaravan.ambushActive, true);
  const spawnedMonsters = (world.monsters ?? []).filter((m) => m.id.startsWith('mon_ambush_'));
  assert.ok(spawnedMonsters.length >= 1);
  for (const m of spawnedMonsters) {
    assert.ok(m.species === 'wolf' || m.species === 'slime', `Fallback deve ser T1-T2, não ${m.species}`);
  }
});

test('113. v0.26.0: Jazigo — líderes históricos de clã mantêm protected: true mesmo após sucessão e sobrevivem ao teto de 18 lápides', async () => {
  const { handleAgentLoss } = await import('./social');
  const { recordDeceasedInMemorial } = await import('./settlement6A');
  const { serializeWorldSave, parseWorldSaveJson } = await import('../storage/saveManager');
  const world = createWorldState(80264, 'winding_river', 'classic');

  const clanId = 'clan_test_113';
  const founder = world.agents.find((a) => a.alive && a.species === 'human')!;
  const heir = world.agents.find((a) => a.alive && a.species === 'human' && a.id !== founder.id)!;
  founder.clanId = clanId;
  heir.clanId = clanId;
  world.clans.push({
    id: clanId,
    name: 'Casa da Pedra',
    surname: 'da Pedra',
    founderId: founder.id,
    leaderId: founder.id,
    originClanId: null,
    foundedDay: 1,
    foundedYear: 1,
    extinct: false,
    crest: {
      primaryColor: '#5B6B7A',
      secondaryColor: '#D6C6A5',
      shield: 'heater',
      pattern: 'solid',
      symbol: 'oak',
    },
    history: [],
  });

  // Morte do fundador dispara sucessão IMEDIATA (clan.leaderId passa para heir) antes do registro no jazigo
  founder.alive = false;
  founder.hp = 0;
  handleAgentLoss(founder, world);
  assert.equal(world.clans.find((c) => c.id === clanId)?.leaderId, heir.id, 'Sucessão deve ter trocado leaderId');

  const tomb = world.structures.find((s) => s.kind === 'memorial_family_tomb' && s.memorialClanId === clanId)!;
  assert.ok(tomb, 'Jazigo da família deve ter sido erguido');
  const founderEntry = tomb.memorialEntries?.find((e) => e.name === founder.name);
  assert.ok(founderEntry, 'Fundador deve constar no jazigo');
  assert.equal(founderEntry!.protected, true, 'Líder histórico deve ser marcado protected: true antes da sucessão');

  // Adiciona mais 22 falecimentos comuns do mesmo clã para ultrapassar o teto de 18
  for (let i = 0; i < 22; i++) {
    const commoner = {
      ...heir,
      id: `comm_dead_${i}`,
      name: `Parente Comum ${i}`,
      isProtagonist: false,
      alive: false,
      deathYear: 2 + i,
    };
    recordDeceasedInMemorial(world, commoner, 'Velhice');
  }
  assert.ok((tomb.memorialEntries?.length ?? 0) <= 18, 'Jazigo respeita teto de 18 registros');
  assert.equal(
    tomb.memorialEntries?.some((e) => e.name === founder.name && e.protected === true),
    true,
    'Líder histórico protegido nunca pode ser expulso do jazigo'
  );

  // Persistência do campo protected no saveManager
  const saved = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const loadedTomb = parsed.envelope.world.structures.find(
    (s) => s.kind === 'memorial_family_tomb' && s.memorialClanId === clanId
  );
  assert.equal(
    loadedTomb?.memorialEntries?.some((e) => e.name === founder.name && e.protected === true),
    true,
    'Flag protected deve persistir após salvar/carregar'
  );
});

test('114. v0.27.0a: Micro-fix Bandidos em updateHumanDefenseVsGoblins (ameaça à vila, ignora retreating no campo, drop de tornMap e limpeza do acampamento)', async () => {
  const { updateHumanDefenseVsGoblins } = await import('./goblins');
  const { foundBanditCamp } = await import('./bandits');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(80270, 'winding_river', 'classic');
  world.time.totalDays = 20;
  const village = world.villages[0];

  const camp = foundBanditCamp(world, createRng(80270));
  assert.ok(camp, 'acampamento de bandidos deve nascer para o teste');

  const campBandits = world.agents.filter((a) => a.species === 'bandit' && a.banditCampId === camp!.id);
  assert.ok(campBandits.length >= 1, 'acampamento deve ter ao menos 1 bandido');
  // Deixa apenas 1 bandido vivo nesse acampamento para validar o desmonte imediato ao morrer
  for (let i = 1; i < campBandits.length; i++) {
    campBandits[i].alive = false;
    campBandits[i].hp = 0;
  }
  const bandit = campBandits[0];

  const defender = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  defender.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    armorTier: 'iron',
    hasShield: true,
    specialItem: null,
  };
  defender.stats = { vig: 9, agi: 7, ast: 6, cor: 8 };
  defender.combatCooldown = 0;

  // 1. Bandido em retirada (`retreating`) dentro de <= 145px no campo NÃO deve ser atacado/perseguido
  defender.x = village.centerX + 520;
  defender.y = village.centerY + 420;
  bandit.x = defender.x + 80;
  bandit.y = defender.y;
  bandit.banditState = 'retreating';
  const retreatingHpBefore = bandit.hp;
  updateHumanDefenseVsGoblins(world, 0.25, () => 0.9);
  assert.equal(
    bandit.hp,
    retreatingHpBefore,
    'bandido em retirada não pode ser atacado no encontro de campo'
  );
  assert.notEqual(defender.targetId, bandit.id, 'defensor não deve travar alvo em bandido retreating');

  // 2. Bandido não-retreating próximo à vila aciona defesa e, ao ser abatido, dropa tornMap (sem duplicar) e desmonta acampamento vazio
  defender.x = village.centerX + 90;
  defender.y = village.centerY + 40;
  bandit.x = defender.x + 18;
  bandit.y = defender.y;
  bandit.banditState = 'fighting'; // v0.29.0c: 'extorting' aguarda janela de negociação antes do ataque
  bandit.hp = 1;
  bandit.maxHp = 20;
  defender.combatCooldown = 0;
  world.lootPouches = [];

  // Usa rng determinístico que garante acerto no d20 (0.95 -> d20=20) e drop de tornMap (handleBanditDefeatedByHuman testa rng() < 0.35 -> usa sequência!)
  let callIdx = 0;
  const seqRng = () => {
    const vals = [0.95, 0.95, 0.95, 0.95, 0.1, 0.1, 0.1, 0.1];
    return vals[callIdx++ % vals.length];
  };
  // Força drop de tornMap mantendo a rng com chance < 0.35 no roll pós-abate
  updateHumanDefenseVsGoblins(world, 0.25, seqRng);

  assert.equal(bandit.alive, false, 'defesa humana deve abater o bandido ameaçando a vila');
  const pouches = world.lootPouches ?? [];
  assert.equal(
    pouches.length,
    1,
    'abate de bandido via updateHumanDefenseVsGoblins deve dropar exatamente 1 bolsa (sem duplicar)'
  );
  assert.equal(
    camp!.state,
    'destroyed',
    'acampamento de bandidos vazio deve ser marcado como destroyed imediatamente após último bandido cair'
  );
  assert.equal(
    world.structures.some((s) => s.kind === 'bandit_tent' && s.villageId === camp!.id),
    false,
    'tendas do acampamento destruído devem ser removidas do mapa'
  );
});

test('115. v0.27.0a: ActiveDungeonRun — integração Guilda (in_dungeon), isolamento de roomMonsters, guardas inDungeonId e Clérigo allowSameDungeonRoom', async () => {
  const { startDungeonRun, stepDungeonRuns } = await import('./dungeons');
  const { stepAdventurerParties } = await import('./guild');
  const { startSeasonalFestival } = await import('./settlement6A');
  const { isWorldPointExplored, uint8ArrayToBase64, updateFogOfWarAgents } = await import('./fogOfWar');
  const { foundBanditCamp, stepBanditWorld } = await import('./bandits');
  const { tryCastClericHealingPrayer } = await import('./combat');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(80271, 'winding_river', 'classic');
  const village = world.villages[0];
  const portal = world.dungeons!.find((d) => d.isInfinitePortal)!;
  assert.ok(portal, 'mundo deve conter portais de Dungeon Infinita');

  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const partyMembers = humans.slice(0, 4);
  for (const m of partyMembers) {
    m.lifeStage = 'adult';
    m.age = 24;
  }
  partyMembers[0].guildMember = true;
  partyMembers[0].guildClass = 'Cavaleiro';
  partyMembers[1].guildMember = true;
  partyMembers[1].guildClass = 'Clérigo';
  partyMembers[1].stats.cor = 8;
  partyMembers[2].guildMember = true;
  partyMembers[2].guildClass = 'Arqueiro';
  partyMembers[3].guildMember = true;
  partyMembers[3].guildClass = 'Mago';

  const guildParty = {
    id: 'gparty_115',
    name: 'Lâminas do Abismo',
    villageId: village.id,
    fame: 10,
    history: [],
    leaderId: partyMembers[0].id,
    viceLeaderId: partyMembers[1].id,
    contractorIds: [partyMembers[2].id, partyMembers[3].id],
    activeQuestId: null,
    status: 'marching' as const,
    inDungeonId: null,
    activeDungeonRunId: null,
    deepestFloorByTheme: {},
    defeatMarks: 0,
  };
  world.guildParties = [guildParty];

  const surfaceMonstersBefore = (world.monsters ?? []).length;
  const run = startDungeonRun(world, portal, partyMembers, createRng(80271), {
    guildParty,
  });
  assert.ok(run, 'startDungeonRun deve iniciar expedição no portal infinito');
  assert.equal(guildParty.status, 'in_dungeon');
  assert.equal(guildParty.activeDungeonRunId, run!.id);
  assert.equal(portal.activeRunId, run!.id);
  for (const m of partyMembers) {
    assert.equal(m.inDungeonId, portal.id);
  }
  assert.equal(
    (world.monsters ?? []).length,
    surfaceMonstersBefore,
    'monstros de sala (roomMonsters) nunca podem vazar para world.monsters'
  );

  // stepAdventurerParties não pode destruir nem resetar guildParty em in_dungeon
  stepAdventurerParties(world, 1.0, createRng(80272));
  assert.equal(guildParty.status, 'in_dungeon', 'stepAdventurerParties deve preservar guildParty em in_dungeon');
  assert.equal(guildParty.activeDungeonRunId, run!.id);

  // Guardas inDungeonId na superfície:
  // (a) Festival sazonal ignora agentes no subsolo
  const prevAction = partyMembers[0].action;
  startSeasonalFestival(world);
  assert.equal(
    partyMembers[0].action,
    prevAction,
    'festival na superfície não pode puxar agente com inDungeonId'
  );

  // (b) Fog of War ignora agentes no subsolo
  if (world.fogOfWar) {
    const totalBytes = Math.ceil((world.fogOfWar.cols * world.fogOfWar.rows) / 8);
    world.fogOfWar.exploredData = uint8ArrayToBase64(new Uint8Array(totalBytes));
    partyMembers[0].x = 400;
    partyMembers[0].y = 400;
    const savedSurfaceAgents = world.agents.filter((a) => !a.inDungeonId);
    for (const s of savedSurfaceAgents) {
      s.x = village.centerX;
      s.y = village.centerY;
    }
    updateFogOfWarAgents(world);
    assert.equal(
      isWorldPointExplored(world.fogOfWar, 400, 400),
      false,
      'agente em inDungeonId não pode revelar névoa da superfície'
    );
  }

  // (c) Bandidos na superfície ignoram agentes em inDungeonId
  world.time.totalDays = 25;
  const camp = foundBanditCamp(world, createRng(80274));
  const bandit = world.agents.find((a) => a.species === 'bandit' && a.alive);
  if (camp && bandit) {
    bandit.x = partyMembers[0].x + 12;
    bandit.y = partyMembers[0].y;
    const hpBefore = partyMembers[0].hp;
    stepBanditWorld(world, 0.5, createRng(80275));
    assert.equal(partyMembers[0].hp, hpBefore, 'bandido na superfície não deve atacar agente em inDungeonId');
  }

  // (d) Clérigo: bloqueado sem allowSameDungeonRoom, liberado com allowSameDungeonRoom: true
  const tank = partyMembers[0];
  const cleric = partyMembers[1];
  tank.hp = Math.max(1, Math.floor(tank.maxHp * 0.4));
  tank.needs.health = 40;
  cleric.classSkillCooldown = 0;
  assert.equal(
    tryCastClericHealingPrayer(cleric, world, () => 0.7),
    null,
    'cura de superfície não deve alcançar alvo em inDungeonId sem allowSameDungeonRoom'
  );
  const tankHpBeforeHeal = tank.hp;
  const healedTarget = tryCastClericHealingPrayer(cleric, world, () => 0.7, {
    allowSameDungeonRoom: true,
    roomMemberIds: run!.memberIds,
  });
  assert.equal(
    healedTarget?.id,
    tank.id,
    'Clérigo deve curar aliado ferido na mesma sala de dungeon com allowSameDungeonRoom'
  );
  assert.ok(tank.hp > tankHpBeforeHeal, 'HP do aliado deve aumentar após Prece de Cura na dungeon');

  // Dreno explícito de cooldowns no subsolo via stepDungeonRuns
  cleric.classSkillCooldown = 5;
  stepDungeonRuns(world, 1.5, createRng(80276));
  assert.ok(
    (cleric.classSkillCooldown ?? 0) <= 3.6,
    'stepDungeonRuns deve drenar classSkillCooldown explicitamente no subsolo'
  );
});

test('116. v0.27.0a: Regra 5/10/15 (Sala de Descanso, consolidação, extrair vs. descer, recuo precoce, atalho e Jazigo da Família)', async () => {
  const {
    startDungeonRun,
    consolidateBlockLootAtMilestone,
    decideRestRoomAction,
    extractDungeonRunSafely,
    retreatDungeonRunEarly,
    getDungeonShortcutStartFloor,
    recordDungeonMemberDeath,
  } = await import('./dungeons');
  const { foundClan } = await import('./clans');
  const { ensureAgentBag } = await import('./inventory');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(80277, 'winding_river', 'classic');
  world.time.totalDays = 30;
  const village = world.villages[0];
  const portal = world.dungeons!.find((d) => d.theme === 'spider_den')!;
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const members = humans.slice(0, 3);
  for (const m of members) {
    m.lifeStage = 'adult';
    m.age = 24;
  }

  const clan = foundClan(members[0], world, () => 0.3, {
    reason: 'family',
    initialMembers: members,
  })!;
  assert.ok(clan);

  const guildParty = {
    id: 'gparty_116',
    name: 'Guarda das Teias',
    villageId: village.id,
    fame: 5,
    history: [],
    leaderId: members[0].id,
    viceLeaderId: members[1].id,
    contractorIds: [members[2].id],
    activeQuestId: null,
    status: 'marching' as const,
    inDungeonId: null,
    activeDungeonRunId: null,
    deepestFloorByTheme: {},
    defeatMarks: 0,
  };
  world.guildParties = [guildParty];

  // 1. Consolidação no Marco 5 + decisão da IA na Sala de Descanso + Extração Segura
  const run1 = startDungeonRun(world, portal, members, createRng(11601), { guildParty })!;
  run1.floor = 5;
  run1.blockLoot = { coins: 45, materials: { monsterPart: 3 }, rarityBoost: 1 };
  consolidateBlockLootAtMilestone(world, run1, createRng(11602), true);
  assert.equal(run1.blockLoot.coins, 0, 'blockLoot deve zerar após consolidação no marco');
  assert.equal(run1.securedLoot.coins, 45, 'securedLoot deve receber moedas consolidadas');
  assert.equal(run1.securedLoot.materials.monsterPart, 3, 'securedLoot deve receber materiais consolidados');
  assert.ok(run1.securedLoot.items.length >= 1, 'marco 5 deve gerar ao menos 1 relíquia garantida');
  assert.equal(world.deepestFloorByTheme?.spider_den, 5, 'deepestFloorByTheme deve gravar marco 5');

  // Saudável com rações -> desce; ferido -> extrai
  for (const m of members) {
    m.hp = m.maxHp;
    m.needs.health = 100;
    m.needs.hunger = 10;
    m.needs.energy = 90;
    ensureAgentBag(m).travelRations = 2;
  }
  assert.equal(decideRestRoomAction(run1, members), 'descend', 'grupo saudável com rações deve decidir descer');
  members[0].hp = Math.max(1, Math.floor(members[0].maxHp * 0.25));
  members[1].hp = Math.max(1, Math.floor(members[1].maxHp * 0.35));
  assert.equal(decideRestRoomAction(run1, members), 'extract', 'grupo severamente ferido deve decidir extrair');

  const coinsBeforeExtract = members.reduce((acc, m) => acc + (m.coins ?? 0), 0);
  const partsBeforeExtract = village.materials?.monsterPart ?? 0;
  extractDungeonRunSafely(world, run1, createRng(11603));
  assert.equal((world.dungeonRuns ?? []).length, 0, 'run deve encerrar após extração');
  assert.equal(guildParty.status, 'idle');
  assert.ok(guildParty.fame > 5, 'extração segura deve conceder Fama ao grupo');
  assert.ok(
    members.reduce((acc, m) => acc + (m.coins ?? 0), 0) >= coinsBeforeExtract + 45,
    'moedas consolidadas devem ser entregues aos membros'
  );
  assert.equal(
    (village.materials?.monsterPart ?? 0),
    partsBeforeExtract + 3,
    'materiais consolidados devem ser depositados na vila'
  );

  // 2. Atalho via deepestFloorByTheme
  world.deepestFloorByTheme!.spider_den = 12;
  assert.equal(
    getDungeonShortcutStartFloor(world, 'spider_den'),
    10,
    'atalho deve iniciar no último marco múltiplo de 5 alcançado (10)'
  );

  // 3. Recuo precoce antes do marco: perde blockLoot + debuff de 2 dias + defeatMarks
  // v0.28.2: party Rank Prata destrava atalho do Andar 10 sob shortcutRankLockEnabled
  members[0].guildQuestsCompleted = Math.max(members[0].guildQuestsCompleted ?? 0, 1);
  const run2 = startDungeonRun(world, portal, members, createRng(11604), { guildParty })!;
  assert.equal(run2.startFloor, 10, 'nova expedição deve usar o atalho para o Andar 10');
  run2.floor = 12;
  run2.blockLoot = { coins: 90, materials: { monsterPart: 5 }, rarityBoost: 0 };
  const coinsBeforeRetreat = members.reduce((acc, m) => acc + (m.coins ?? 0), 0);
  retreatDungeonRunEarly(world, run2, 'vitalidade crítica', createRng(11605));
  assert.equal((world.dungeonRuns ?? []).length, 0);
  assert.equal(
    members.reduce((acc, m) => acc + (m.coins ?? 0), 0),
    coinsBeforeRetreat,
    'recuo antes do marco deve descartar todo o blockLoot'
  );
  assert.equal(guildParty.defeatMarks, 1, 'recuo precoce deve incrementar defeatMarks do grupo');
  for (const m of members) {
    assert.equal(m.defeatMarks, 1, 'recuo precoce deve incrementar defeatMarks no agente');
    assert.ok(
      (m.dungeonRetreatDebuffUntilDay ?? 0) >= world.time.totalDays + 2,
      'recuo precoce deve aplicar debuff de 2 dias'
    );
  }

  // 4. Morte em Dungeon registrada no Jazigo da Família com assassino, andar e tema
  const run3 = startDungeonRun(world, portal, members, createRng(11606), { guildParty })!;
  run3.floor = 13;
  const victim = members[2];
  recordDungeonMemberDeath(world, run3, victim, 'Aranha Matriarca', createRng(11607));
  assert.equal(victim.alive, false);
  const tomb = world.structures.find((s) => s.kind === 'memorial_family_tomb' && s.memorialClanId === clan.id);
  assert.ok(tomb, 'Jazigo do clã deve existir após morte na dungeon');
  const entry = tomb!.memorialEntries?.find((e) => e.name === victim.name);
  assert.ok(entry, 'vítima da dungeon deve constar no Jazigo da Família');
  assert.ok(
    entry!.cause.includes('Aranha Matriarca') && entry!.cause.includes('Andar 13') && entry!.cause.includes('Toca das Aranhas'),
    `causa no jazigo deve citar assassino, andar e dungeon (obteve: ${entry!.cause})`
  );
});

test('117. v0.27.0a: Bestiário Final (5 novas espécies), escalada infinita com CA <= 18 (humanArmorClassSoftCap = 16) e receitas 6A/6C ativas', async () => {
  const {
    ACTIVE_ECONOMY_STAGES,
    MAX_DUNGEON_MONSTER_AC,
    MONSTER_DROP_TABLE,
    PRICE_ANCHORS,
    getActiveForgeRecipes,
  } = await import('./economyTable');
  const { MONSTER_CATALOG } = await import('./monsters');
  const { scaleDungeonMonsterStats } = await import('./dungeons');

  const newSpecies = ['slime_fire', 'slime_ice', 'slime_toxic', 'ghoul', 'ancient_troll'] as const;
  for (const sp of newSpecies) {
    assert.ok(MONSTER_CATALOG[sp], `${sp} deve constar em MONSTER_CATALOG`);
    assert.ok(MONSTER_DROP_TABLE[sp], `${sp} deve constar em MONSTER_DROP_TABLE`);
  }

  assert.equal(MAX_DUNGEON_MONSTER_AC, 18, 'teto de CA em dungeons infinitas deve ser 18');
  assert.equal(PRICE_ANCHORS.humanArmorClassSoftCap, 16, 'teto de CA humano deve permanecer intacto em 16');

  // Escalada infinita: HP e ataque crescem indefinidamente, mas CA nunca passa de 18
  const floor1 = scaleDungeonMonsterStats('ancient_troll', 1, { isBoss: true });
  const floor15 = scaleDungeonMonsterStats('ancient_troll', 15, { isBoss: true });
  const floor100 = scaleDungeonMonsterStats('dragon', 100, { isBoss: true, enraged: true });
  assert.ok(floor15.maxHp > floor1.maxHp && floor100.maxHp > floor15.maxHp, 'HP deve escalar com a profundidade');
  assert.ok(floor100.attackBonus! > floor1.attackBonus!, 'attackBonus deve escalar com a profundidade');
  assert.ok(floor1.ac <= 18 && floor15.ac <= 18 && floor100.ac === 18, `CA de monstro nunca pode exceder 18 (floor100=${floor100.ac})`);

  // Receitas 6A e 6C desbloqueadas
  assert.deepEqual([...ACTIVE_ECONOMY_STAGES].sort(), ['5A', '5B', '6A', '6C']);
  const activeLv2 = getActiveForgeRecipes(2);
  const ids = new Set(activeLv2.map((r) => r.id));
  assert.equal(ids.has('forge_elemental_blade'), true, 'receita 6C Lâmina Elemental deve estar ativa');
  assert.equal(ids.has('forge_chitin_shield'), true, 'receita 6C Escudo de Quitina deve estar ativa');
  assert.equal(ids.has('forge_ancient_troll_tonic'), true, 'receita 6C Tônico de Troll Ancião deve estar ativa');
  assert.ok(activeLv2.some((r) => r.stage === '6A'), 'receitas 6A devem estar destravadas na Forja Lv.2');
});

test('118. v0.27.0a: SaveManager — persistência enxuta de dungeonRuns (0 bytes de roomPositions), 5 novas espécies, migração pré-v0.27.0 e limpeza de órfãos', async () => {
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');
  const { startDungeonRun } = await import('./dungeons');
  const { createMonsterEntity } = await import('./monsters');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(80278, 'winding_river', 'classic');
  const portal = world.dungeons!.find((d) => d.theme === 'volcanic_cavern')!;
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const members = humans.slice(0, 2);
  for (const m of members) {
    m.lifeStage = 'adult';
    m.age = 24;
  }

  world.deepestFloorByTheme = {
    spider_den: 5,
    cursed_crypt: 10,
    volcanic_cavern: 15,
    toxic_pit: 0,
  };

  const run = startDungeonRun(world, portal, members, createRng(80278))!;
  assert.ok(run.roomPositions && Object.keys(run.roomPositions).length > 0, 'em memória, roomPositions deve existir');

  // Adiciona as 5 novas espécies para testar validação em VALID_MONSTER_SPECIES
  const newSpecies = ['slime_fire', 'slime_ice', 'slime_toxic', 'ghoul', 'ancient_troll'] as const;
  world.monsters = newSpecies.map((sp, i) =>
    createMonsterEntity(`mon_118_${i}`, sp, 800 + i * 40, 800, null, () => 0.5)
  );

  // 1. Round-trip enxuto: 0 bytes de roomPositions no JSON + reconstrução determinística no load
  const saved = serializeWorldSave(world);
  assert.equal(
    saved.json.includes('"roomPositions"'),
    false,
    'roomPositions nunca pode ser serializado no localStorage'
  );
  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const loaded = parsed.envelope.world;
  assert.equal(loaded.dungeonRuns?.length, 1, 'expedição ativa deve persistir no round-trip');
  assert.ok(
    loaded.dungeonRuns![0].roomPositions && Object.keys(loaded.dungeonRuns![0].roomPositions).length > 0,
    'roomPositions deve ser reconstruído deterministicamente ao carregar'
  );
  assert.equal(loaded.deepestFloorByTheme?.volcanic_cavern, 15);
  for (const sp of newSpecies) {
    assert.equal(
      (loaded.monsters ?? []).some((m) => m.species === sp),
      true,
      `nova espécie ${sp} deve sobreviver à validação do saveManager`
    );
  }

  // 2. Migração defensiva pré-v0.27.0 + limpeza de inDungeonId / guildParty órfãos
  const legacyRaw = JSON.parse(saved.json);
  delete legacyRaw.world.deepestFloorByTheme;
  delete legacyRaw.world.dungeonRuns;
  // Simula dungeons legadas sem theme/isInfinitePortal, preservando x/y exatos
  const legacyX = legacyRaw.world.dungeons[0].x;
  const legacyY = legacyRaw.world.dungeons[0].y;
  legacyRaw.world.dungeons[0].name = 'Gruta das Aranhas';
  delete legacyRaw.world.dungeons[0].theme;
  delete legacyRaw.world.dungeons[0].isInfinitePortal;
  legacyRaw.world.dungeons[0].activeRunId = 'drun_fantasma';

  // Agente órfão com inDungeonId sem run ativa + guildParty presa em in_dungeon
  legacyRaw.world.agents[0].inDungeonId = 'dungeon_inexistente';
  legacyRaw.world.agents[0].dungeonFloor = 4;
  legacyRaw.world.guildParties = [
    {
      id: 'gparty_stuck_118',
      name: 'Presos no Subsolo',
      villageId: world.villages[0].id,
      fame: 8,
      history: [],
      leaderId: legacyRaw.world.agents[0].id,
      viceLeaderId: legacyRaw.world.agents[1].id,
      contractorIds: [],
      activeQuestId: null,
      status: 'in_dungeon',
      inDungeonId: 'dungeon_inexistente',
      activeDungeonRunId: 'drun_fantasma',
      deepestFloorByTheme: {},
      defeatMarks: 0,
    },
  ];

  const migRes = parseWorldSaveJson(JSON.stringify(legacyRaw));
  assert.equal(migRes.ok, true);
  if (!migRes.ok) return;
  assert.equal(migRes.migrated, true, 'save pré-v0.27.0 deve sinalizar migrated: true');
  const migWorld = migRes.envelope.world;
  assert.equal(migWorld.dungeons![0].x, legacyX, 'migração não pode mover x da dungeon legada');
  assert.equal(migWorld.dungeons![0].y, legacyY, 'migração não pode mover y da dungeon legada');
  assert.equal(migWorld.dungeons![0].theme, 'spider_den', 'migração deve inferir theme spider_den');
  assert.equal(migWorld.dungeons![0].isInfinitePortal, true, 'migração deve marcar portal infinito');
  assert.equal(migWorld.dungeons![0].activeRunId, null, 'activeRunId órfão deve ser limpo');
  assert.ok(migWorld.deepestFloorByTheme && migWorld.deepestFloorByTheme.spider_den === 0);
  assert.equal(migWorld.agents[0].inDungeonId, null, 'inDungeonId órfão deve ser limpo no saveManager');
  assert.equal(migWorld.agents[0].dungeonFloor, undefined, 'dungeonFloor órfão deve ser limpo');
  assert.equal(migWorld.guildParties![0].status, 'idle', 'guildParty presa em in_dungeon sem run deve voltar para idle');
  assert.equal(migWorld.guildParties![0].activeDungeonRunId, null);
});

test('119. v0.27.0b: Poderes Divinos de Dungeon (Ajudar) — Luz Curativa, Bênção de Bravura, Chama do Refúgio, Fé/freeFaithMode e cooldown', async () => {
  const {
    castDungeonDivinePower,
    DUNGEON_DIVINE_POWER_CATALOG,
    getDungeonPowerCooldownRemainingMs,
    retreatDungeonRunEarly,
    startDungeonRun,
  } = await import('./dungeons');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(80279, 'winding_river', 'classic');
  const portal = world.dungeons!.find((d) => d.theme === 'spider_den')!;
  const members = world.agents.filter((a) => a.alive && a.species === 'human').slice(0, 2);
  for (const m of members) {
    m.lifeStage = 'adult';
    m.age = 24;
    m.maxHp = 28;
    m.hp = 28;
  }

  const run = startDungeonRun(world, portal, members, createRng(80279))!;
  assert.ok(run, 'expedição deve iniciar');
  run.floor = 3; // Antes do marco 5 para validar proteção da Chama do Refúgio

  // Prepara membros feridos / inconsciente / amaldiçoados
  members[0].hp = 9;
  members[0].disadvantageTimer = 10;
  members[1].hp = 0;
  members[1].unconscious = true;
  members[1].deathSaves = { successes: 1, failures: 2, stable: false, rollTimer: 0 };
  run.divineModifiers = { ...(run.divineModifiers ?? {}), curseUntilSec: 15 };

  world.freeFaithMode = false;
  world.divineFaith = 60;

  // 1. Luz Curativa: cura HP, ergue inconsciente, remove debuffs e cobra Fé
  const t0 = 10_000;
  const healRes = castDungeonDivinePower(world, run.id, 'healing_light', { nowMs: t0 });
  assert.equal(healRes.ok, true);
  assert.equal(healRes.faithSpent, DUNGEON_DIVINE_POWER_CATALOG.healing_light.faithCost);
  assert.equal(world.divineFaith, 60 - DUNGEON_DIVINE_POWER_CATALOG.healing_light.faithCost);
  assert.ok(members[0].hp > 9, 'Luz Curativa deve restaurar HP de membro ferido');
  assert.equal(members[0].disadvantageTimer, 0, 'Luz Curativa deve remover desvantagem');
  assert.equal(members[1].unconscious, false, 'Luz Curativa deve erguer membro inconsciente');
  assert.ok(members[1].hp >= 1, 'membro erguido deve ter HP >= 1');
  assert.equal(run.divineModifiers?.curseUntilSec ?? 0, 0, 'Luz Curativa deve dissipar maldição');

  // 2. Cooldown por poder bloqueia disparo imediato sem consumir Fé
  const faithBeforeCd = world.divineFaith;
  assert.ok(getDungeonPowerCooldownRemainingMs(run, 'healing_light', t0 + 1000) > 0);
  const healCdRes = castDungeonDivinePower(world, run.id, 'healing_light', { nowMs: t0 + 1000 });
  assert.equal(healCdRes.ok, false);
  assert.equal(healCdRes.blockedReason, 'cooldown');
  assert.equal(world.divineFaith, faithBeforeCd);

  // 3. Bênção de Bravura aplica valorUntilSec e cobra Fé
  const valorRes = castDungeonDivinePower(world, run.id, 'valor_blessing', { nowMs: t0 });
  assert.equal(valorRes.ok, true);
  assert.equal(valorRes.faithSpent, DUNGEON_DIVINE_POWER_CATALOG.valor_blessing.faithCost);
  assert.ok(
    (run.divineModifiers?.valorUntilSec ?? 0) > 0,
    'Bênção de Bravura deve ativar valorUntilSec'
  );

  // 4. Fé insuficiente bloqueia Chama do Refúgio
  world.divineFaith = 5;
  const lowFaithRes = castDungeonDivinePower(world, run.id, 'refuge_flame', { nowMs: t0 });
  assert.equal(lowFaithRes.ok, false);
  assert.equal(lowFaithRes.blockedReason, 'insufficient_faith');

  // 5. Modo Fé Livre (freeFaithMode = true) cobra 0 Fé e ativa safeRefuge
  world.freeFaithMode = true;
  const refugeRes = castDungeonDivinePower(world, run.id, 'refuge_flame', { nowMs: t0 });
  assert.equal(refugeRes.ok, true);
  assert.equal(refugeRes.faithSpent, 0, 'freeFaithMode deve custar 0 Fé');
  assert.equal(world.divineFaith, 5, 'Fé não deve diminuir em freeFaithMode');
  assert.equal(run.divineModifiers?.safeRefuge, true);

  // 6. Chama do Refúgio permite recuo antes do marco 5 sem perder blockLoot nem marcar derrota
  run.blockLoot.coins = 80;
  const totalCoinsBefore = members.reduce((sum, m) => sum + (m.coins ?? 0), 0);
  const defeatMarksBefore = members.reduce((sum, m) => sum + (m.defeatMarks ?? 0), 0);

  retreatDungeonRunEarly(world, run, 'teste de recuo com refúgio', createRng(80280));

  const totalCoinsAfter = members.reduce((sum, m) => sum + (m.coins ?? 0), 0);
  const defeatMarksAfter = members.reduce((sum, m) => sum + (m.defeatMarks ?? 0), 0);
  assert.ok(
    totalCoinsAfter >= totalCoinsBefore + 80,
    'Chama do Refúgio deve preservar blockLoot mesmo em recuo antes do marco 5'
  );
  assert.equal(defeatMarksAfter, defeatMarksBefore, 'Chama do Refúgio não deve somar defeatMarks');
  assert.equal(members[0].dungeonRetreatDebuffUntilDay, undefined, 'sem debuff de recuo sob Chama do Refúgio');
});

test('120. v0.27.0b: Poderes Divinos de Dungeon (Modo Caos) — Emboscada isolada, Armadilha/Maldição e Fúria do Guardião (+rarityBoost, CA <= 18)', async () => {
  const { castDungeonDivinePower, startDungeonRun } = await import('./dungeons');
  const { MAX_DUNGEON_MONSTER_AC } = await import('./economyTable');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(80281, 'winding_river', 'classic');
  const portal = world.dungeons!.find((d) => d.theme === 'cursed_crypt')!;
  const members = world.agents.filter((a) => a.alive && a.species === 'human').slice(0, 2);
  for (const m of members) {
    m.lifeStage = 'adult';
    m.age = 25;
    m.maxHp = 30;
    m.hp = 30;
  }

  const run = startDungeonRun(world, portal, members, createRng(80281))!;
  world.freeFaithMode = true;

  // 1. Emboscada Sombria adiciona 1–2 reforços apenas em run.roomMonsters, sem tocar world.monsters
  const surfaceMonstersBefore = (world.monsters ?? []).length;
  const roomMonstersBefore = (run.roomMonsters ?? []).length;
  const ambushRes = castDungeonDivinePower(world, run.id, 'shadow_ambush', {
    rng: createRng(80282),
    nowMs: 20_000,
  });
  assert.equal(ambushRes.ok, true);
  const addedCount = (run.roomMonsters ?? []).length - roomMonstersBefore;
  assert.ok(addedCount >= 1 && addedCount <= 2, `Emboscada deve adicionar 1–2 reforços (adicionou ${addedCount})`);
  assert.equal(
    (world.monsters ?? []).length,
    surfaceMonstersBefore,
    'Emboscada Sombria nunca deve contaminar world.monsters da superfície'
  );

  // 2. Armadilha / Maldição ativa curseUntilSec, aplica dano leve não-letal e Desvantagem
  const hpBeforeCurse = members.map((m) => m.hp);
  const curseRes = castDungeonDivinePower(world, run.id, 'trap_curse', {
    rng: createRng(80283),
    nowMs: 20_000,
  });
  assert.equal(curseRes.ok, true);
  assert.ok(
    (run.divineModifiers?.curseUntilSec ?? 0) > 0,
    'Armadilha/Maldição deve ativar curseUntilSec'
  );
  for (let i = 0; i < members.length; i++) {
    assert.ok(members[i].hp < hpBeforeCurse[i] && members[i].hp >= 1, 'dano da armadilha deve ser leve e não-letal');
    assert.ok((members[i].disadvantageTimer ?? 0) > 0, 'Armadilha/Maldição deve aplicar Desvantagem');
  }

  // 3. Fúria do Guardião enfurece monstros da sala (respeitando CA <= 18) e aumenta blockLoot.rarityBoost
  const rarityBoostBefore = run.blockLoot.rarityBoost;
  const furyRes = castDungeonDivinePower(world, run.id, 'guardian_fury', {
    rng: createRng(80284),
    nowMs: 20_000,
  });
  assert.equal(furyRes.ok, true);
  assert.equal(run.divineModifiers?.guardianFury, true);
  assert.equal(run.blockLoot.rarityBoost, rarityBoostBefore + 1, 'Fúria do Guardião deve elevar rarityBoost em +1');
  const livingRoomMonsters = (run.roomMonsters ?? []).filter((m) => m.hp > 0);
  assert.ok(livingRoomMonsters.length > 0);
  for (const m of livingRoomMonsters) {
    assert.equal(m.enraged, true, `monstro ${m.id} deve ficar enfurecido`);
    assert.ok(m.ac <= MAX_DUNGEON_MONSTER_AC, `CA do monstro enfurecido (${m.ac}) nunca pode exceder ${MAX_DUNGEON_MONSTER_AC}`);
  }
});

test('121. v0.27.0b: Fallback seguro ao encerrar expedição assistida + persistência round-trip de divineModifiers no saveManager', async () => {
  const {
    castDungeonDivinePower,
    extractDungeonRunSafely,
    resolveWatchedDungeonRun,
    startDungeonRun,
  } = await import('./dungeons');
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(80285, 'winding_river', 'classic');
  const portal = world.dungeons!.find((d) => d.theme === 'toxic_pit')!;
  const members = world.agents.filter((a) => a.alive && a.species === 'human').slice(0, 2);
  for (const m of members) {
    m.lifeStage = 'adult';
    m.age = 26;
  }

  const run = startDungeonRun(world, portal, members, createRng(80285))!;
  world.freeFaithMode = true;

  // Popula todos os 4 campos de divineModifiers
  assert.equal(castDungeonDivinePower(world, run.id, 'valor_blessing', { nowMs: 30_000 }).ok, true);
  assert.equal(castDungeonDivinePower(world, run.id, 'trap_curse', { nowMs: 30_000 }).ok, true);
  assert.equal(castDungeonDivinePower(world, run.id, 'guardian_fury', { nowMs: 30_000 }).ok, true);
  assert.equal(castDungeonDivinePower(world, run.id, 'refuge_flame', { nowMs: 30_000 }).ok, true);

  // 1. Round-trip de divineModifiers no saveManager
  const saved = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const loadedRun = parsed.envelope.world.dungeonRuns?.find((r) => r.id === run.id);
  assert.ok(loadedRun, 'run ativa deve existir após round-trip');
  assert.equal(loadedRun!.divineModifiers?.valorUntilSec, run.divineModifiers?.valorUntilSec);
  assert.equal(loadedRun!.divineModifiers?.curseUntilSec, run.divineModifiers?.curseUntilSec);
  assert.equal(loadedRun!.divineModifiers?.guardianFury, true);
  assert.equal(loadedRun!.divineModifiers?.safeRefuge, true);

  // 2. Enquanto ativa, resolveWatchedDungeonRun retorna a expedição
  assert.equal(resolveWatchedDungeonRun(world, run.id)?.id, run.id);

  // 3. Ao encerrar a expedição com o modal aberto, fallback seguro sem crash ou ID órfão
  extractDungeonRunSafely(world, run, createRng(80286));
  assert.equal(resolveWatchedDungeonRun(world, run.id), null, 'após extração, resolveWatchedDungeonRun deve retornar null');
  assert.equal(portal.activeRunId, null, 'portal.activeRunId deve ser limpo ao encerrar');
  const postEndCast = castDungeonDivinePower(world, run.id, 'healing_light', { nowMs: 35_000 });
  assert.equal(postEndCast.ok, false);
  assert.equal(postEndCast.blockedReason, 'run_not_found');
});

test('122. v0.28.0a: Multi-Vila & isolamento de clan_banner, profissões, farmPlots, natalidade, defesa e spawn seguro', async () => {
  const { foundClan, syncClanBanners } = await import('./clans');
  const { ensureVillageFarmPlots, updateVillageProfessions } = await import('./professions');
  const { updateSocialLife } = await import('./social');
  const { createMonsterEntity, findDryPeripheralSpotInChunk } = await import('./monsters');
  const { createRng, isPointInWater } = await import('./mapGenerator');

  const world = createWorldState(80301, 'winding_river', 'classic');
  const rng = createRng(80301);
  const v1 = world.villages[0];
  assert.equal(v1.race, 'human');
  assert.deepEqual(v1.claimedChunks, ['1,1']);

  // Encontra ponto seco no chunk (2,1) para fundar uma 2ª vila artificialmente no teste
  let v2x = 5800;
  let v2y = 2400;
  for (let gx = 5200; gx <= 6600; gx += 120) {
    let foundDry = false;
    for (let gy = 1800; gy <= 2800; gy += 120) {
      if (!isPointInWater(gx, gy, world.map, 90)) {
        v2x = gx;
        v2y = gy;
        foundDry = true;
        break;
      }
    }
    if (foundDry) break;
  }

  const v2 = {
    ...v1,
    id: 'vil_2',
    name: 'Vila do Leste',
    race: 'human' as const,
    parentVillageId: v1.id,
    foundedYear: 1,
    influence: 10,
    claimedChunks: ['2,1'],
    centerX: v2x,
    centerY: v2y,
    food: 60,
    wood: 80,
    pelts: 0,
    materials: {},
  };
  world.villages.push(v2);

  // Estrutura base (fogueira + 2 casas) na Vila 2
  world.structures.push(
    {
      id: `str_${world.nextId++}`,
      kind: 'campfire',
      name: 'Fogueira do Leste',
      villageId: v2.id,
      x: v2x,
      y: v2y,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 0,
      roofColor: '#C69750',
      woodTone: '#B28256',
      variant: 0,
    },
    {
      id: `str_${world.nextId++}`,
      kind: 'house',
      name: 'Casa do Leste 1',
      villageId: v2.id,
      x: v2x - 90,
      y: v2y - 40,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: 4,
      roofColor: '#C69750',
      woodTone: '#B28256',
      variant: 1,
      backyardKind: 'coop',
    },
    {
      id: `str_${world.nextId++}`,
      kind: 'house',
      name: 'Casa do Leste 2',
      villageId: v2.id,
      x: v2x + 90,
      y: v2y - 40,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: 4,
      roofColor: '#C69750',
      woodTone: '#B28256',
      variant: 2,
      backyardKind: 'garden',
    }
  );

  // Clona 4 adultos para a Vila 2 (incluindo 1 casal pronto para ter filho)
  const template = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  const v2Adults: (typeof template)[] = Array.from({ length: 4 }, (_, idx) => {
    const id = `ag_v2_${idx + 1}`;
    return {
      ...structuredClone(template),
      id,
      name: `Colono ${idx + 1}`,
      villageId: v2.id,
      race: 'human' as const,
      x: v2x + (idx - 1.5) * 28,
      y: v2y + 30,
      homeId: world.structures[world.structures.length - 1].id,
      profession: 'Sobrevivente',
      personality: (idx === 0 ? 'Corajoso' : 'Ambicioso') as typeof template.personality,
      gender: (idx % 2 === 0 ? 'male' : 'female') as 'male' | 'female',
      age: 24,
      lifeStage: 'adult' as const,
      clanId: null,
      partnerId: null,
      childrenIds: [],
      fertilityCooldown: 0,
      needs: { hunger: 15, energy: 92, health: 100, social: 70 },
      action: 'wandering',
      targetId: null,
      targetPos: null,
      isInsideHouse: false,
      partyId: null,
      inDungeonId: null,
    };
  });
  v2Adults[0].partnerId = v2Adults[1].id;
  v2Adults[1].partnerId = v2Adults[0].id;
  world.agents.push(...v2Adults);

  // 1. Clã da Vila 2 ergue clan_banner na Vila 2 com villageId = v2.id e clanId = clan.id separados
  v2Adults[0].mastery = 'Mestre';
  const clanV2 = foundClan(v2Adults[0], world, rng, {
    reason: 'renown',
    initialMembers: [v2Adults[1]],
  });
  assert.ok(clanV2, 'Vila 2 deve conseguir fundar clã próprio');
  assert.equal(clanV2!.villageId, v2.id, 'clã fundado na Vila 2 deve registrar villageId = v2.id');
  syncClanBanners(world, rng);
  const bannerV2 = world.structures.find(
    (s) => s.kind === 'clan_banner' && s.clanId === clanV2!.id
  );
  assert.ok(bannerV2, 'Vila 2 deve possuir clan_banner próprio');
  assert.equal(bannerV2!.villageId, v2.id, 'clan_banner da Vila 2 deve ter villageId = v2.id');
  assert.equal(bannerV2!.clanId, clanV2!.id, 'clan_banner da Vila 2 deve ter clanId = clanV2.id');
  assert.ok(
    Math.hypot(bannerV2!.x - v2.centerX, bannerV2!.y - v2.centerY) < 400,
    'clan_banner da Vila 2 deve ser posicionado na própria Vila 2, não na Vila 1'
  );

  // 2. Profissões e farmPlots independentes por vila
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.discoveries.agriculture = true;
  v1.wood = 80;
  v2.wood = 80;
  updateVillageProfessions(world);
  assert.ok(
    v2Adults.some((a) => a.profession === 'Construtor'),
    'updateVillageProfessions deve garantir Construtor próprio na Vila 2'
  );
  assert.ok(
    v2Adults.some((a) => a.profession === 'Fazendeiro'),
    'updateVillageProfessions deve garantir Fazendeiro próprio na Vila 2'
  );
  ensureVillageFarmPlots(world, rng);
  const v1Plots = world.farmPlots.filter((p) => p.villageId === v1.id);
  const v2Plots = world.farmPlots.filter((p) => p.villageId === v2.id);
  assert.ok(v1Plots.length >= 1, 'Vila 1 deve ter canteiros agrícolas');
  assert.ok(v2Plots.length >= 1, 'Vila 2 deve ter canteiros agrícolas próprios mesmo quando Vila 1 já possui canteiros');

  // 3. Natalidade independente na Vila 2 mesmo com Vila 1 sem comida (0 comida na Vila 1 não bloqueia Vila 2)
  v1.food = 0;
  v2.food = 60;
  const v2PopBefore = world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === v2.id).length;
  updateSocialLife(world, 25, () => 0.0001, () => {});
  const v2PopAfter = world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === v2.id).length;
  assert.ok(v2PopAfter > v2PopBefore, 'natalidade na Vila 2 deve funcionar mesmo quando Vila 1 está sem comida');

  // 4. Proteção de spawn seguro de monstros considera TODAS as vilas (Vila 2 incluída)
  const nearV2Spot = findDryPeripheralSpotInChunk(world, 2, 1, 0.5, 0.5, 1100, [], rng);
  if (nearV2Spot) {
    assert.ok(
      Math.hypot(nearV2Spot.x - v2.centerX, nearV2Spot.y - v2.centerY) >= 520,
      'spawn de dungeon/monstro no chunk da Vila 2 deve respeitar distância segura da Vila 2'
    );
  }

  // 5. Defesa contra monstros opera na Vila 2 (convoca defensores da Vila 2 para ameaça <= 540px da Vila 2)
  const wolfV2 = createMonsterEntity('mon_v2_test', 'wolf', v2x + 280, v2y + 40, null, rng);
  wolfV2.canEnterCentralChunk = true;
  world.monsters = [wolfV2];
  stepWorld(world, 0.05);
  const v2Defenders = world.agents.filter(
    (a) => a.alive && a.villageId === v2.id && a.action === 'defending' && a.targetId === wolfV2.id
  );
  assert.ok(v2Defenders.length >= 1, 'defensores da Vila 2 devem ser acionados contra ameaça no perímetro da Vila 2');
});

test('123. v0.28.0a: Quintais Produtivos (house Lv.2/Lv.3) produzem excedente diário sem criar farmPlots extras e respeitam teto', async () => {
  const { assignHouseBackyardKind, runDailyBackyardProduction } = await import('./manorLords');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(80302, 'winding_river', 'classic');
  const rng = createRng(80302);
  const village = world.villages[0];
  village.food = 20;
  world.time.season = 'Verão';

  // Cria 3 casas Lv.2/Lv.3 com os 3 tipos de quintal (coop, garden, apiary) + 1 cabana Lv.1 (não deve ganhar quintal)
  const hutLv1: (typeof world.structures)[number] = {
    id: `str_${world.nextId++}`,
    kind: 'house',
    name: 'Abrigo 1',
    villageId: village.id,
    x: village.centerX - 180,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 3,
    roofColor: '#C69750',
    woodTone: '#B28256',
    variant: 0,
  };
  const houseCoop: (typeof world.structures)[number] = {
    ...hutLv1,
    id: `str_${world.nextId++}`,
    name: 'Casa 2',
    x: village.centerX + 120,
    y: village.centerY - 40,
    level: 2,
    targetLevel: 2,
    capacity: 4,
    backyardKind: 'coop',
  };
  const houseGarden: (typeof world.structures)[number] = {
    ...hutLv1,
    id: `str_${world.nextId++}`,
    name: 'Casa 3',
    x: village.centerX + 160,
    y: village.centerY + 40,
    level: 3,
    targetLevel: 3,
    capacity: 5,
    backyardKind: 'garden',
  };
  const houseApiary: (typeof world.structures)[number] = {
    ...hutLv1,
    id: `str_${world.nextId++}`,
    name: 'Casa 4',
    x: village.centerX - 120,
    y: village.centerY + 60,
    level: 2,
    targetLevel: 2,
    capacity: 4,
    backyardKind: undefined,
  };
  world.structures.push(hutLv1, houseCoop, houseGarden, houseApiary);

  assert.equal(assignHouseBackyardKind(hutLv1, rng), undefined, 'cabana Lv.1 não deve receber backyardKind');
  const assigned = assignHouseBackyardKind(houseApiary, () => 0.9);
  assert.equal(assigned, 'apiary', 'casa Lv.2 sem quintal deve receber backyardKind válido');

  const resident = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage !== 'child')!;
  resident.homeId = houseApiary.id;
  resident.x = houseApiary.x + 20;
  resident.y = houseApiary.y + 10;
  resident.action = 'resting';
  const coinsBefore = resident.coins ?? 0;
  const farmPlotsBefore = world.farmPlots.length;

  const res = runDailyBackyardProduction(world, rng);
  assert.equal(res.activeHouses, 3, 'apenas as 3 casas Lv.2/Lv.3 devem produzir quintal');
  assert.ok(res.totalFood >= 4, `quintais devem gerar comida diária (gerado=${res.totalFood})`);
  assert.ok(res.totalCoins >= 2, `apiário deve gerar moedas diárias (gerado=${res.totalCoins})`);
  assert.ok(village.food > 20, 'comida produzida nos quintais deve ser creditada na vila dona');
  assert.ok((resident.coins ?? 0) > coinsBefore, 'moedas do apiário devem ser creditadas ao morador da casa');
  assert.equal(world.farmPlots.length, farmPlotsBefore, 'quintais produtivos jamais devem criar farmPlots físicos extras');

  // Respeito ao teto de estoque de comida
  village.food = 999;
  const capped = runDailyBackyardProduction(world, rng);
  assert.equal(capped.totalFood, 0, 'produção de comida dos quintais deve respeitar teto de estoque da vila');
});

test('124. v0.28.0a: Reunião de Milícia usa clan_banner da própria vila (nunca da Vila 1), respeita <= 3.5s e cancela se inimigo < 220px', async () => {
  const { foundClan, syncClanBanners } = await import('./clans');
  const {
    MILITIA_RALLY_MAX_SEC,
    stepAgentMilitiaRally,
    triggerClanMilitiaRally,
  } = await import('./manorLords');
  const { createRng, isPointInWater } = await import('./mapGenerator');

  const world = createWorldState(80303, 'winding_river', 'classic');
  const rng = createRng(80303);
  const v1 = world.villages[0];

  // Cria Vila 1 com clã próprio + Vila 2 com clã próprio
  const v1Founder = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  v1Founder.mastery = 'Mestre';
  const clan1 = foundClan(v1Founder, world, rng, { reason: 'renown' })!;
  assert.ok(clan1);

  let v2x = 5900;
  let v2y = 2400;
  for (let gx = 5300; gx <= 6600; gx += 120) {
    if (!isPointInWater(gx, 2400, world.map, 90)) {
      v2x = gx;
      break;
    }
  }
  const v2 = {
    ...v1,
    id: 'vil_2',
    name: 'Vila Nova',
    centerX: v2x,
    centerY: v2y,
    claimedChunks: ['2,1'],
  };
  world.villages.push(v2);

  const v2Defender = {
    ...structuredClone(v1Founder),
    id: 'ag_v2_def',
    name: 'Guardião Leste',
    villageId: v2.id,
    clanId: null as string | null,
    x: v2x + 30,
    y: v2y + 20,
    action: 'defending' as const,
    partyId: null,
    inDungeonId: null,
  };
  world.agents.push(v2Defender);
  const clan2 = foundClan(v2Defender, world, rng, { reason: 'renown' })!;
  syncClanBanners(world, rng);

  const bannerV1 = world.structures.find((s) => s.kind === 'clan_banner' && s.villageId === v1.id);
  const bannerV2 = world.structures.find((s) => s.kind === 'clan_banner' && s.villageId === v2.id);
  assert.ok(bannerV1 && bannerV2, 'ambas as vilas devem possuir clan_banner próprio');

  // 1. Ameaça a 420px da Vila 2 aciona reunião no clan_banner da Vila 2 (jamais no da Vila 1)
  world.elapsedRealSeconds = 10;
  const started = triggerClanMilitiaRally(world, v2Defender, v2x + 420, v2y);
  assert.equal(started, true, 'defensor de clã com ameaça a 420px deve iniciar reunião breve de milícia');
  assert.equal(v2Defender.militiaRallyBannerId, bannerV2!.id, 'defensor da Vila 2 deve reunir no clan_banner da Vila 2');
  assert.notEqual(v2Defender.militiaRallyBannerId, bannerV1!.id, 'jamais deve usar o clan_banner da Vila 1');
  assert.ok(
    (v2Defender.militiaRallyUntilSec ?? 0) <= 10 + MILITIA_RALLY_MAX_SEC + 0.001,
    'reunião de milícia deve respeitar teto máximo de 3.5s'
  );

  // 2. Enquanto <= 3.5s e inimigo longe (>= 220px), permanece em modo rallying
  world.elapsedRealSeconds = 11.5;
  const midStep = stepAgentMilitiaRally(world, v2Defender, v2x + 420, v2y);
  assert.equal(midStep.mode, 'rallying');
  assert.equal(midStep.banner?.id, bannerV2!.id);

  // 3. Ao atingir 3.5s, encerra reunião e avança com bônus de coesão
  world.elapsedRealSeconds = 13.6;
  const endStep = stepAgentMilitiaRally(world, v2Defender, v2x + 420, v2y);
  assert.equal(endStep.mode, 'engage');
  assert.equal(endStep.cohesionBonus, true, 'término da reunião deve conceder bônus leve de coesão');
  assert.equal(v2Defender.militiaRallyBannerId, undefined, 'campos transitórios devem ser limpos após reunião');

  // 4. Cancelamento imediato quando inimigo está < 220px
  world.elapsedRealSeconds = 20;
  assert.equal(triggerClanMilitiaRally(world, v2Defender, v2x + 420, v2y), true);
  const closeStep = stepAgentMilitiaRally(world, v2Defender, v2Defender.x + 120, v2Defender.y);
  assert.equal(closeStep.mode, 'engage', 'inimigo < 220px deve cancelar reunião imediatamente para combate direto');
  assert.equal(v2Defender.militiaRallyBannerId, undefined);
  assert.equal(
    triggerClanMilitiaRally(world, v2Defender, v2Defender.x + 150, v2Defender.y),
    false,
    'não deve iniciar reunião se ameaça já estiver < 220px'
  );
});

test('125. v0.28.0a: Influência Territorial 3×3 sem conflito entre vilas + migração defensiva de clan_banner e limpeza transitória no saveManager', async () => {
  const { updateTerritorialInfluenceDaily } = await import('./manorLords');
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');

  const world = createWorldState(80304, 'winding_river', 'classic');
  const v1 = world.villages[0];

  // Cria 2ª vila no chunk (2,1) adjacente ao chunk (1,1) da Vila 1
  const v2 = {
    ...v1,
    id: 'vil_2',
    name: 'Vila das Colinas',
    race: 'elf' as const,
    centerX: 5900,
    centerY: 2400,
    claimedChunks: ['2,1'],
    influence: 0,
  };
  world.villages.push(v2);

  // Eleva influência da Vila 1 com casas Lv.3 e Guilda para expandir chunks adjacentes livres
  world.structures.push(
    {
      id: `str_${world.nextId++}`,
      kind: 'house',
      name: 'Casa Pedra A',
      villageId: v1.id,
      x: v1.centerX + 100,
      y: v1.centerY,
      buildProgress: 100,
      complete: true,
      level: 3,
      targetLevel: 3,
      upgrading: false,
      capacity: 5,
      roofColor: '#C69750',
      woodTone: '#B28256',
      variant: 0,
      backyardKind: 'apiary',
    },
    {
      id: `str_${world.nextId++}`,
      kind: 'house',
      name: 'Casa Madeira B',
      villageId: v1.id,
      x: v1.centerX + 160,
      y: v1.centerY + 60,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: 4,
      roofColor: '#C69750',
      woodTone: '#B28256',
      variant: 1,
      backyardKind: 'garden',
    },
    {
      id: `str_${world.nextId++}`,
      kind: 'adventurer_guild',
      name: 'Guilda Central',
      villageId: v1.id,
      x: v1.centerX - 120,
      y: v1.centerY,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: 0,
      roofColor: '#C69750',
      woodTone: '#B28256',
      variant: 0,
    }
  );

  // Executa 3 ciclos diários de influência
  for (let d = 0; d < 3; d++) {
    updateTerritorialInfluenceDaily(world);
  }
  assert.ok((v1.influence ?? 0) >= 56, `Vila 1 deve acumular influência >= 56 (atual=${v1.influence})`);
  assert.ok((v1.claimedChunks?.length ?? 0) >= 3, 'Vila 1 deve expandir para chunks adjacentes livres');
  assert.equal(
    v1.claimedChunks!.includes('2,1'),
    false,
    'Vila 1 jamais pode invadir ou sobrescrever chunk (2,1) já reivindicado pela Vila 2'
  );
  assert.equal(v2.claimedChunks!.includes('2,1'), true, 'Vila 2 deve manter posse do chunk (2,1)');

  // Simula save legado com clan_banner usando villageId = clan.id (sem clanId) + campos transitórios de milícia no agente
  const legacyClanId = 'cln_legacy_99';
  world.clans.push({
    id: legacyClanId,
    name: 'Casa Antiga',
    surname: 'Antiga',
    founderId: world.agents[0].id,
    leaderId: world.agents[0].id,
    originClanId: null,
    foundedDay: 2,
    foundedYear: 1,
    crest: {
      shield: 'heater',
      pattern: 'solid',
      symbol: 'oak',
      primaryColor: '#BA5A3D',
      secondaryColor: '#E8C58E',
    },
    extinct: false,
    history: ['Fundado no Ano 1'],
  });
  world.structures.push({
    id: 'str_legacy_banner',
    kind: 'clan_banner',
    name: 'Estandarte — Casa Antiga',
    villageId: legacyClanId, // formato legado!
    x: v1.centerX + 80,
    y: v1.centerY + 40,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#BA5A3D',
    woodTone: '#E8C58E',
    variant: 0,
  });

  const agent = world.agents[0];
  agent.militiaRallyBannerId = 'str_legacy_banner';
  agent.militiaRallyUntilSec = 999;

  const saved = serializeWorldSave(world);
  assert.equal(saved.json.includes('militiaRallyBannerId'), false, 'save nunca deve serializar militiaRallyBannerId');
  assert.equal(saved.json.includes('militiaRallyUntilSec'), false, 'save nunca deve serializar militiaRallyUntilSec');

  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const loaded = parsed.envelope.world;
  const migratedBanner = loaded.structures.find((s) => s.id === 'str_legacy_banner');
  assert.ok(migratedBanner, 'clan_banner legado deve existir após carregamento');
  assert.equal(migratedBanner!.clanId, legacyClanId, 'saveManager deve migrar clanId do clan_banner legado');
  assert.equal(migratedBanner!.villageId, v1.id, 'saveManager deve corrigir villageId real do clan_banner legado');

  const loadedV1 = loaded.villages.find((v) => v.id === v1.id)!;
  const loadedV2 = loaded.villages.find((v) => v.id === v2.id)!;
  assert.deepEqual(loadedV1.claimedChunks, v1.claimedChunks, 'claimedChunks deve persistir no save');
  assert.equal(loadedV2.race, 'elf', 'race da vila deve persistir no save');

  const loadedHouse = loaded.structures.find((s) => s.name === 'Casa Pedra A');
  assert.equal(loadedHouse?.backyardKind, 'apiary', 'backyardKind da casa Lv.3 deve persistir no save');

  const loadedAgent = loaded.agents.find((a) => a.id === agent.id)!;
  assert.equal(loadedAgent.militiaRallyBannerId, undefined, 'militiaRallyBannerId deve vir limpo ao carregar');
  assert.equal(loadedAgent.militiaRallyUntilSec, undefined, 'militiaRallyUntilSec deve vir limpo ao carregar');
  assert.equal(loadedAgent.race, 'human', 'race do agente deve ter default human ao carregar');
});

test('126. v0.28.0b: Conselho da Vila — eleição autônoma, MacroDirector, efeitos reais de Marechal/Tesoureiro e sucessão por morte', async () => {
  const {
    getMarshalMilitiaBonus,
    getTreasurerCaravanModifiers,
    handleCouncilMemberDeath,
    runVillageCouncilElection,
  } = await import('./council');
  const { buildDeterministicMacroDirective } = await import('../services/macroDirector');
  const { stepAgentMilitiaRally, triggerClanMilitiaRally } = await import('./manorLords');
  const { getCaravanBuybackPrice, getCaravanEffectivePrice } = await import('./caravan');
  const { scoreProductiveActivities } = await import('./utilityAI');
  const { foundClan, syncClanBanners } = await import('./clans');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(80401, 'winding_river', 'classic');
  const village = world.villages[0];
  const rng = createRng(80401);
  world.time.year = 2;
  world.time.totalDays = 25;
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;

  // Garante 8 adultos vivos com atributos distintos para Chefe, Marechal e Tesoureiro
  const base = world.agents.find((a) => a.species === 'human' && a.alive)!;
  while (world.agents.filter((a) => a.species === 'human' && a.alive).length < 8) {
    const clone = structuredClone(base);
    clone.id = `ag_${world.nextId++}`;
    clone.name = `Cidadão ${world.nextId}`;
    clone.age = 22;
    clone.lifeStage = 'adult';
    clone.villageId = village.id;
    clone.clanId = null;
    world.agents.push(clone);
  }
  const humans = world.agents.filter((a) => a.species === 'human' && a.alive);
  humans.forEach((h, idx) => {
    h.age = 20 + idx;
    h.lifeStage = 'adult';
    h.villageId = village.id;
    h.clanId = null;
    h.x = village.centerX + (idx - 3) * 18;
    h.y = village.centerY + 12;
  });

  // Destaca candidatos fortes: Chefe (clã com fama), Marechal (Corajoso/COR alto), Tesoureiro (Mercador/AST alta)
  humans[0].personality = 'Corajoso';
  humans[0].stats = { vig: 7, agi: 6, ast: 7, cor: 9 };
  humans[0].coins = 120;
  humans[1].personality = 'Corajoso';
  humans[1].profession = 'Caçador';
  humans[1].stats = { vig: 9, agi: 8, ast: 5, cor: 10 };
  humans[2].personality = 'Ambicioso';
  humans[2].profession = 'Mercador';
  humans[2].stats = { vig: 5, agi: 6, ast: 10, cor: 6 };
  humans[2].coins = 95;

  const clanA = foundClan(humans[0], world, rng, {
    reason: 'family',
    initialMembers: [humans[1], humans[3], humans[4]],
  })!;
  assert.ok(clanA, 'clanA deve ser criado');
  clanA.villageId = village.id;
  const clanB = foundClan(humans[2], world, rng, {
    reason: 'renown',
    initialMembers: [humans[5], humans[6]],
  })!;
  assert.ok(clanB, 'clanB deve ser criado');
  clanB.villageId = village.id;
  syncClanBanners(world, rng);

  // Garante casas suficientes e comida farta para o MacroDirector refletir o foco do Conselho sem guardrail
  village.food = 90;
  village.wood = 60;
  world.time.season = 'Verão';
  world.structures.push(
    {
      id: `str_${world.nextId++}`,
      kind: 'house',
      name: 'Casa 126A',
      villageId: village.id,
      x: village.centerX - 110,
      y: village.centerY,
      buildProgress: 100,
      complete: true,
      level: 3,
      targetLevel: 3,
      upgrading: false,
      capacity: 6,
      roofColor: '#C69750',
      woodTone: '#B28256',
      variant: 0,
    },
    {
      id: `str_${world.nextId++}`,
      kind: 'house',
      name: 'Casa 126B',
      villageId: village.id,
      x: village.centerX - 170,
      y: village.centerY + 40,
      buildProgress: 100,
      complete: true,
      level: 3,
      targetLevel: 3,
      upgrading: false,
      capacity: 6,
      roofColor: '#C69750',
      woodTone: '#B28256',
      variant: 1,
    }
  );

  // 1. Eleição autônoma do Conselho
  const events: string[] = [];
  const elected = runVillageCouncilElection(world, village, (_t, msg) => events.push(msg));
  assert.ok(elected, 'eleição autônoma do Conselho deve ocorrer com adultos e clãs ativos');
  assert.ok(village.council, 'village.council deve ser preenchido');
  assert.ok(village.council!.chiefAgentId, 'Chefe deve ser eleito');
  assert.ok(village.council!.marshalAgentId, 'Marechal deve ser eleito');
  assert.ok(village.council!.treasurerAgentId, 'Tesoureiro deve ser eleito');
  assert.equal(
    new Set([
      village.council!.chiefAgentId,
      village.council!.marshalAgentId,
      village.council!.treasurerAgentId,
    ]).size,
    3,
    'Chefe, Marechal e Tesoureiro devem ser 3 agentes distintos quando há adultos suficientes'
  );
  assert.ok(
    village.council!.nextElectionYear >= 4 && village.council!.nextElectionYear <= 5,
    `mandato do Conselho deve ser de 2 a 3 anos (nextElectionYear=${village.council!.nextElectionYear})`
  );
  assert.ok(events.some((m) => m.includes('Conselho de')), 'eleição deve emitir evento na Crônica');

  // 2. MacroDirector reflete o rulingFocus do Conselho (sem atropelar emergências)
  village.council!.rulingFocus = 'defense';
  const defDir = buildDeterministicMacroDirective(world);
  assert.equal(defDir.focusGoal, 'fortify', 'MacroDirector deve refletir foco defense do Conselho');

  village.council!.rulingFocus = 'trade';
  const tradeDir = buildDeterministicMacroDirective(world);
  assert.equal(tradeDir.focusGoal, 'trade', 'MacroDirector deve refletir foco trade do Conselho');

  village.council!.rulingFocus = 'expansion';
  const expDir = buildDeterministicMacroDirective(world);
  assert.equal(expDir.focusGoal, 'expand', 'MacroDirector deve refletir foco expansion do Conselho');

  // 3. Efeito real do Marechal na milícia (rally radius/defenders + energia/saúde extra no engajamento)
  const marshalBonusActive = getMarshalMilitiaBonus(world, village.id);
  assert.equal(marshalBonusActive.active, true);
  assert.ok(marshalBonusActive.rallyRadiusBonus > 0);
  assert.ok(marshalBonusActive.energyBonus > 0);
  assert.ok(marshalBonusActive.extraDefenders >= 1);

  const defender = humans[3];
  defender.clanId = clanA.id;
  defender.needs.energy = 50;
  defender.needs.health = 70;
  world.elapsedRealSeconds = 100;
  assert.equal(triggerClanMilitiaRally(world, defender, village.centerX + 420, village.centerY), true);
  world.elapsedRealSeconds = 104;
  stepAgentMilitiaRally(world, defender, village.centerX + 420, village.centerY);
  const energyWithMarshal = defender.needs.energy;
  const healthWithMarshal = defender.needs.health;

  // Compara sem Marechal
  const savedMarshalId = village.council!.marshalAgentId;
  village.council!.marshalAgentId = null;
  defender.needs.energy = 50;
  defender.needs.health = 70;
  world.elapsedRealSeconds = 200;
  assert.equal(triggerClanMilitiaRally(world, defender, village.centerX + 420, village.centerY), true);
  world.elapsedRealSeconds = 204;
  stepAgentMilitiaRally(world, defender, village.centerX + 420, village.centerY);
  assert.ok(
    energyWithMarshal > defender.needs.energy,
    `Marechal deve dar mais energia de coesão na milícia (${energyWithMarshal} > ${defender.needs.energy})`
  );
  assert.ok(
    healthWithMarshal > defender.needs.health,
    `Marechal deve dar vigor/saúde extra na milícia (${healthWithMarshal} > ${defender.needs.health})`
  );
  village.council!.marshalAgentId = savedMarshalId;

  // 4. Efeito real do Tesoureiro na Caravana (preço de compra/venda) e na Forja (utility + velocidade)
  const treasMods = getTreasurerCaravanModifiers(world, village.id);
  assert.equal(treasMods.active, true);
  assert.ok(treasMods.buybackBonusRatio > 0);
  assert.ok(treasMods.purchaseDiscountMultiplier < 1);
  assert.ok(treasMods.forgeSpeedMultiplier > 1);

  const buyWithTreas = getCaravanEffectivePrice(40, 1.3, treasMods.purchaseDiscountMultiplier);
  const sellWithTreas = getCaravanBuybackPrice(40, treasMods.buybackBonusRatio);
  const savedTreasurerId = village.council!.treasurerAgentId;
  village.council!.treasurerAgentId = null;
  const noTreasMods = getTreasurerCaravanModifiers(world, village.id);
  const buyWithoutTreas = getCaravanEffectivePrice(40, 1.3, noTreasMods.purchaseDiscountMultiplier);
  const sellWithoutTreas = getCaravanBuybackPrice(40, noTreasMods.buybackBonusRatio);
  assert.ok(buyWithTreas < buyWithoutTreas, `Tesoureiro deve dar desconto na Caravana (${buyWithTreas} < ${buyWithoutTreas})`);
  assert.ok(sellWithTreas > sellWithoutTreas, `Tesoureiro deve melhorar revenda na Caravana (${sellWithTreas} > ${sellWithoutTreas})`);

  // Utility da Forja com e sem Tesoureiro
  world.structures.push({
    id: `str_${world.nextId++}`,
    kind: 'blacksmith_forge',
    name: 'Forja Teste',
    villageId: village.id,
    x: village.centerX + 90,
    y: village.centerY + 20,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#6E665E',
    woodTone: '#8C623D',
    variant: 0,
  });
  village.materials = { ...(village.materials ?? {}), ironOre: 8 };
  const smith = humans[4];
  smith.profession = 'Ferreiro';
  smith.needs.energy = 85;
  smith.needs.hunger = 15;
  const forgeScoreWithout = scoreProductiveActivities(smith, world).forging;
  village.council!.treasurerAgentId = savedTreasurerId;
  const forgeScoreWith = scoreProductiveActivities(smith, world).forging;
  assert.ok(
    forgeScoreWith > forgeScoreWithout,
    `Tesoureiro ativo deve incentivar trabalho na Forja (${forgeScoreWith} > ${forgeScoreWithout})`
  );

  // 5. Sucessão automática quando um conselheiro morre
  const deadChiefId = village.council!.chiefAgentId!;
  const deadChief = world.agents.find((a) => a.id === deadChiefId)!;
  deadChief.alive = false;
  const succEvents: string[] = [];
  handleCouncilMemberDeath(deadChief, world, (_t, msg) => succEvents.push(msg));
  assert.notEqual(
    village.council!.chiefAgentId,
    deadChiefId,
    'morte do Chefe deve disparar sucessão automática no Conselho'
  );
  assert.ok(village.council!.chiefAgentId, 'novo Chefe vivo deve assumir imediatamente');
  const newChief = world.agents.find((a) => a.id === village.council!.chiefAgentId)!;
  assert.equal(newChief.alive, true);
  assert.equal(newChief.councilRole, 'chief', 'councilRole do novo Chefe deve ser sincronizado');
  assert.equal(deadChief.councilRole, null, 'councilRole do falecido deve ser limpo');
  assert.ok(
    succEvents.some((m) => m.includes('Sucessão no Conselho') && m.includes('Chefe')),
    'sucessão deve ser registrada na Crônica'
  );
});

test('127. v0.28.0b: Cisão Orgânica — travas (<18 hab., teto 5 vilas), fundação segura periférica, clã/estandarte próprio e proteção de vila jovem', async () => {
  const {
    canVillageTriggerOrganicSplit,
    MAX_WORLD_VILLAGES,
    tryTriggerOrganicVillageSplit,
  } = await import('./council');
  const { selectEligibleGoblinRaidVillage } = await import('./goblins');
  const { foundClan, syncClanBanners } = await import('./clans');
  const { createRng } = await import('./mapGenerator');
  const { getChunkKeyFromPosition } = await import('./villages');

  const world = createWorldState(80402, 'winding_river', 'classic');
  const mother = world.villages[0];
  const rng = createRng(80402);
  world.time.year = 3;
  world.time.totalDays = 36;
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.eraLabel = 'Era dos Clãs';

  // Cria 2 clãs com rivalidade alta na vila-mãe
  const base = world.agents.find((a) => a.species === 'human' && a.alive)!;
  const spawnHuman = (idx: number) => {
    const clone = structuredClone(base);
    clone.id = `ag_${world.nextId++}`;
    clone.name = `Colono ${idx}`;
    clone.age = 21 + (idx % 9);
    clone.lifeStage = 'adult';
    clone.villageId = mother.id;
    clone.clanId = null;
    clone.partyId = null;
    clone.inDungeonId = undefined;
    clone.x = mother.centerX + (idx % 5) * 14;
    clone.y = mother.centerY + Math.floor(idx / 5) * 14;
    world.agents.push(clone);
    return clone;
  };

  // Popula apenas 14 habitantes (< 18) inicialmente
  while (world.agents.filter((a) => a.species === 'human' && a.alive && a.villageId === mother.id).length < 14) {
    spawnHuman(world.agents.length);
  }
  const initialHumans = world.agents.filter((a) => a.species === 'human' && a.alive && a.villageId === mother.id);
  const clanGov = foundClan(initialHumans[0], world, rng, {
    reason: 'family',
    initialMembers: initialHumans.slice(1, 5),
  })!;
  assert.ok(clanGov, 'clanGov deve ser criado');
  clanGov.villageId = mother.id;
  const clanRival = foundClan(initialHumans[5], world, rng, {
    reason: 'rebellion',
    initialMembers: initialHumans.slice(6, 11),
  })!;
  assert.ok(clanRival, 'clanRival deve ser criado');
  clanRival.villageId = mother.id;
  clanRival.rivalClanId = clanGov.id;
  clanRival.rivalryScore = 82;
  clanGov.rivalClanId = clanRival.id;
  clanGov.rivalryScore = 76;
  mother.council = {
    chiefAgentId: initialHumans[0].id,
    marshalAgentId: initialHumans[1].id,
    treasurerAgentId: initialHumans[2].id,
    chiefClanId: clanGov.id,
    nextElectionYear: 5,
    rulingFocus: 'balanced',
  };
  syncClanBanners(world, rng);

  // 1. Trava < 18 habitantes bloqueia cisão mesmo com rivalidade 82%
  const blockedPop = canVillageTriggerOrganicSplit(world, mother);
  assert.equal(blockedPop.eligible, false);
  assert.equal(blockedPop.blocker, 'population_below_18');
  assert.equal(tryTriggerOrganicVillageSplit(world, mother), null);

  // 2. Sobe para 19 habitantes -> Cisão Orgânica dispara com sucesso!
  while (world.agents.filter((a) => a.species === 'human' && a.alive && a.villageId === mother.id).length < 19) {
    spawnHuman(world.agents.length);
  }
  const splitCheck = canVillageTriggerOrganicSplit(world, mother);
  assert.equal(splitCheck.eligible, true);
  assert.equal(splitCheck.reason, 'rivalry');

  const splitEvents: Array<{ msg: string; target?: { structureId?: string; x?: number; y?: number } }> = [];
  const childVillage = tryTriggerOrganicVillageSplit(world, mother, (_t, msg, target) => {
    splitEvents.push({ msg, target });
  });
  assert.ok(childVillage, 'Cisão Orgânica deve fundar nova vila quando >= 18 hab. e rivalidade alta');
  assert.equal(world.villages.length, 2);
  assert.equal(childVillage!.parentVillageId, mother.id);
  assert.equal(childVillage!.foundedYear, world.time.year);
  assert.equal(childVillage!.foundedDay, world.time.totalDays);

  // Ponto seco e fora do chunk central (1,1)
  assert.equal(isPointInWater(childVillage!.centerX, childVillage!.centerY, world.map, 20), false);
  assert.notEqual(
    getChunkKeyFromPosition(childVillage!.centerX, childVillage!.centerY),
    '1,1',
    'nova vila deve surgir em chunk periférico fora de (1,1)'
  );

  // 5–6 dissidentes transferidos, fogueira acesa e clã + clan_banner próprio na nova vila
  const childPop = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === childVillage!.id
  );
  assert.ok(
    childPop.length >= 5 && childPop.length <= 6,
    `nova vila deve receber 5–6 dissidentes (recebeu ${childPop.length})`
  );
  const childCampfire = world.structures.find(
    (s) => s.kind === 'campfire' && s.villageId === childVillage!.id && s.complete
  );
  assert.ok(childCampfire, 'nova vila deve nascer com fogueira acesa');

  const childBanner = world.structures.find(
    (s) => s.kind === 'clan_banner' && s.villageId === childVillage!.id && Boolean(s.clanId)
  );
  assert.ok(childBanner, 'nova vila deve erguer clan_banner com villageId e clanId corretos');
  assert.equal(world.discoveries.tools, true, 'nível tecnológico global deve ser preservado após cisão');
  assert.ok(
    splitEvents.some((e) => e.msg.includes('Cisão Orgânica') && e.target?.structureId === childCampfire!.id),
    'cisão deve emitir marco clicável na Crônica apontando para a nova fogueira'
  );

  // 3. Proteção de 10 dias contra raids goblins na vila-filha recém-fundada
  // Equipa a vila-filha com >= 8 hab. e 2 casas para isolar estritamente a trava de 10 dias
  mother.foundedDay = 1;
  for (let i = 0; i < 3; i++) {
    const extra = spawnHuman(900 + i);
    extra.villageId = childVillage!.id;
    extra.x = childVillage!.centerX + 24 + i * 10;
    extra.y = childVillage!.centerY + 18;
  }
  for (let i = 0; i < 2; i++) {
    world.structures.push({
      id: `str_${world.nextId++}`,
      kind: 'house',
      name: `Casa Filha ${i + 1}`,
      villageId: childVillage!.id,
      x: childVillage!.centerX + 70 + i * 50,
      y: childVillage!.centerY + 40,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 4,
      roofColor: '#C69750',
      woodTone: '#B28256',
      variant: i,
    });
  }
  const mockCamp = {
    ...(world.goblinCamps?.[0] ?? ({} as NonNullable<typeof world.goblinCamps>[number])),
    id: 'gcamp_test_127',
    name: 'Acampamento Teste',
    centerX: childVillage!.centerX + 300,
    centerY: childVillage!.centerY,
    state: 'active' as const,
  };
  assert.equal(
    selectEligibleGoblinRaidVillage(world, mockCamp),
    null,
    'vila recém-fundada (< 10 dias) deve estar protegida contra raid goblin (mãe sem casas elegíveis)'
  );
  world.time.totalDays += 11;
  assert.equal(
    selectEligibleGoblinRaidVillage(world, mockCamp)?.id,
    childVillage!.id,
    'após 10 dias de fundação, a vila-filha passa a ser elegível normalmente'
  );

  // 4. Teto global de 5 vilas bloqueia novas cisões
  while (world.villages.length < MAX_WORLD_VILLAGES) {
    world.villages.push({
      ...childVillage!,
      id: `vil_cap_${world.villages.length + 1}`,
      name: `Vila Extra ${world.villages.length + 1}`,
      claimedChunks: [],
    });
  }
  const blockedCap = canVillageTriggerOrganicSplit(world, mother);
  assert.equal(blockedCap.eligible, false);
  assert.equal(blockedCap.blocker, 'max_villages_reached');
});

test('128. v0.28.0b: Persistência saveManager — round-trip de council/rivalidade/parentVillageId, limpeza de órfãos e migração legada', async () => {
  const { parseWorldSaveJson, serializeWorldSave } = await import('../storage/saveManager');
  const { foundClan } = await import('./clans');
  const { createRng } = await import('./mapGenerator');

  const world = createWorldState(80403, 'winding_river', 'classic');
  const v1 = world.villages[0];
  const rng = createRng(80403);
  const humans = world.agents.filter((a) => a.species === 'human' && a.alive);

  const clan1 = foundClan(humans[0], world, rng, { reason: 'family', initialMembers: [humans[1]] })!;
  assert.ok(clan1);
  clan1.villageId = v1.id;
  const clan2 = foundClan(humans[2], world, rng, { reason: 'renown', initialMembers: [humans[3]] })!;
  assert.ok(clan2);
  clan2.villageId = v1.id;
  clan1.rivalryScore = 74;
  clan1.rivalClanId = clan2.id;
  clan2.rivalryScore = 58;
  clan2.rivalClanId = clan1.id;

  // Define Conselho na Vila 1 com 1 vivo válido (Chefe), 1 morto (Marechal) e 1 ID inexistente (Tesoureiro)
  humans[1].alive = false;
  v1.foundedDay = 1;
  v1.council = {
    chiefAgentId: humans[0].id,
    marshalAgentId: humans[1].id, // morto -> deve virar null!
    treasurerAgentId: 'ag_inexistente_999', // órfão -> deve virar null!
    chiefClanId: clan1.id,
    nextElectionYear: 4,
    rulingFocus: 'trade',
  };

  // Adiciona Vila 2 filha com parentVillageId e SEM council (simulando save legado)
  world.villages.push({
    ...v1,
    id: 'vil_child_128',
    name: 'Clareira Filha',
    centerX: 5600,
    centerY: 2200,
    parentVillageId: v1.id,
    foundedYear: 2,
    foundedDay: 26,
    claimedChunks: ['2,1'],
    council: undefined,
  });

  const saved = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const loaded = parsed.envelope.world;
  const loadedV1 = loaded.villages.find((v) => v.id === v1.id)!;
  const loadedV2 = loaded.villages.find((v) => v.id === 'vil_child_128')!;

  // 1. Limpeza defensiva de IDs mortos/órfãos no Conselho e preservação de membros válidos
  assert.ok(loadedV1.council, 'council da Vila 1 deve persistir');
  assert.equal(loadedV1.council!.chiefAgentId, humans[0].id, 'Chefe vivo deve ser preservado');
  assert.equal(loadedV1.council!.marshalAgentId, null, 'Marechal morto deve ser limpo defensivamente');
  assert.equal(loadedV1.council!.treasurerAgentId, null, 'Tesoureiro órfão deve ser limpo defensivamente');
  assert.equal(loadedV1.council!.chiefClanId, clan1.id, 'chiefClanId válido deve persistir');
  assert.equal(loadedV1.council!.nextElectionYear, 4);
  assert.equal(loadedV1.council!.rulingFocus, 'trade');

  // Sincronização de agent.councilRole após hidratação
  const loadedChief = loaded.agents.find((a) => a.id === humans[0].id)!;
  const loadedDeadMarshal = loaded.agents.find((a) => a.id === humans[1].id)!;
  assert.equal(loadedChief.councilRole, 'chief');
  assert.equal(loadedDeadMarshal.councilRole, null);

  // 2. Vila 2 sem council no save legado é hidratada defensivamente e mantém parentVillageId + foundedDay
  assert.equal(loadedV2.parentVillageId, v1.id);
  assert.equal(loadedV2.foundedYear, 2);
  assert.equal(loadedV2.foundedDay, 26);
  assert.ok(loadedV2.council, 'save legado sem council deve hidratar council seguro');
  assert.equal(loadedV2.council!.chiefAgentId, null);
  assert.equal(loadedV2.council!.rulingFocus, 'balanced');

  // 3. Rivalidade de clãs preservada
  const loadedClan1 = loaded.clans.find((c) => c.id === clan1.id)!;
  const loadedClan2 = loaded.clans.find((c) => c.id === clan2.id)!;
  assert.equal(loadedClan1.rivalryScore, 74);
  assert.equal(loadedClan1.rivalClanId, clan2.id);
  assert.equal(loadedClan2.rivalryScore, 58);
  assert.equal(loadedClan2.rivalClanId, clan1.id);
});

test('129. v0.28.0c: Matriz diplomática em 4 estados, confiança, exaustão de guerra e armistício com trégua', async () => {
  const {
    getOrCreateDiplomaticRelation,
    updateDiplomacyDaily,
    areVillagesAtWar,
    areVillagesAllied,
  } = await import('./diplomacy');

  const world = createWorldState(129280, 'winding_river');
  const v1 = world.villages[0];
  const v2: Village = {
    id: 'vil_2_test',
    name: 'Vila Norte',
    centerX: 1200,
    centerY: 800,
    food: 40,
    wood: 40,
    nextHouseNumber: 1,
    race: 'elf',
    settlementOrigin: 'racial',
    claimedChunks: ['0,0'],
    council: {
      chiefAgentId: null,
      marshalAgentId: null,
      treasurerAgentId: null,
      chiefClanId: null,
      nextElectionYear: 3,
      rulingFocus: 'trade',
    },
  };
  world.villages.push(v2);

  // 1. Inicialização de relação canônica
  const rel = getOrCreateDiplomaticRelation(world, v1.id, v2.id);
  assert.equal(rel.state, 'neutral');
  assert.equal(rel.trust, 0);

  // 2. Evolução diária com foco em comércio eleva a confiança e atinge pacto comercial
  rel.trust = 24;
  updateDiplomacyDaily(world);
  assert.ok(rel.trust >= 25, 'foco em comércio deve aumentar confiança');
  assert.equal(rel.state, 'trade_pact', 'confiança >= 25 deve firmar trade_pact');
  assert.equal(areVillagesAllied(world, v1.id, v2.id), true);

  // 3. Elevação até aliança defensiva
  rel.trust = 62;
  updateDiplomacyDaily(world);
  assert.equal(rel.state, 'defensive_alliance', 'confiança >= 60 deve selar defensive_alliance');

  // 4. Conflito: transição para guerra e armistício automático após exaustão
  rel.state = 'neutral';
  rel.trust = -50;
  v1.council = {
    chiefAgentId: null,
    marshalAgentId: null,
    treasurerAgentId: null,
    chiefClanId: null,
    nextElectionYear: 3,
    rulingFocus: 'expansion',
  };
  updateDiplomacyDaily(world);
  assert.equal(rel.state, 'war', 'tensão extrema com conselho expansionista deve declarar guerra');
  assert.equal(areVillagesAtWar(world, v1.id, v2.id), true);

  // 5. Exaustão mútua atinge 100 -> armistício forçado e trégua
  rel.warExhaustion = 100;
  updateDiplomacyDaily(world);
  assert.equal(rel.state, 'neutral', 'exaustão 100 deve forçar paz imediata');
  assert.ok(rel.truceUntilDay > world.time.totalDays, 'deve estabelecer trégua obrigatória');
  assert.equal(areVillagesAtWar(world, v1.id, v2.id), false);
});

test('130. v0.28.0c: Assentamento racial periférico tardio, biomas temáticos e herança de raça no nascimento', async () => {
  const { maybeSpawnRacialSettlementDaily } = await import('./diplomacy');
  const { createNewbornAgent } = await import('./villages');

  const world = createWorldState(130280, 'winding_river');

  // 1. Portão inicial: bloqueado antes do Dia 10 ou com < 7 humanos vivos na vila principal
  world.time.year = 1;
  world.time.totalDays = 5;
  const earlyAttempt = maybeSpawnRacialSettlementDaily(world);
  assert.equal(earlyAttempt, null, 'spawn racial deve respeitar portão mínimo de Dia >= 10');

  // Com apenas 5 fundadores iniciais no Dia 10 ainda bloqueia (< 7)
  world.time.totalDays = 10;
  assert.equal(
    maybeSpawnRacialSettlementDaily(world),
    null,
    'spawn racial deve exigir >= 7 humanos vivos na aldeia principal'
  );

  // Completa 7 habitantes vivos na vila principal -> libera spawn racial no Dia 10+
  const sampleHuman = world.agents.find((a) => a.alive && a.species === 'human')!;
  for (let i = 0; i < 2; i++) {
    world.agents.push({
      ...sampleHuman,
      id: `agt_extra_pop_${world.nextId++}`,
      name: `Colono Extra ${i + 1}`,
      villageId: world.villages[0].id,
    });
  }

  // 2. A partir do Dia 10 com >= 7 vivos na vila principal, gera assentamento racial periférico
  world.time.year = 1;
  world.time.totalDays = 10;
  const spawned = maybeSpawnRacialSettlementDaily(world);
  assert.ok(spawned, 'deve fundar assentamento racial periférico no Dia 10+');
  assert.ok(spawned.race === 'elf' || spawned.race === 'dwarf' || spawned.race === 'orc');
  assert.equal(spawned.settlementOrigin, 'racial');
  assert.ok(world.villages.length >= 2);

  // 3. Fundadores civilizados da raça compartilham species: 'human' e race definida
  const founders = world.agents.filter((a) => a.villageId === spawned.id);
  assert.equal(founders.length, 4, 'deve criar 4 fundadores da raça');
  for (const f of founders) {
    assert.equal(f.species, 'human');
    assert.equal(f.race, spawned.race);
  }

  // 4. Herança de raça no nascimento
  const father = founders[0];
  const mother = founders[1];
  const child = createNewbornAgent(
    'agt_child_race_test',
    spawned.id,
    null,
    spawned.centerX,
    spawned.centerY,
    new Set(),
    () => 0.4,
    { father, mother, race: spawned.race }
  );
  assert.equal(child.race, spawned.race, 'filho deve herdar a raça dos pais/vila');
});

test('131. v0.28.0c: Comboios comerciais inter-vilas, entrega de especialidades e avanço de progresso', async () => {
  const {
    getOrCreateDiplomaticRelation,
    stepInterVillageCaravans,
  } = await import('./diplomacy');

  const world = createWorldState(131280, 'winding_river');
  const v1 = world.villages[0];
  v1.race = 'human';
  const v2: Village = {
    id: 'vil_dwarf_trade',
    name: 'Fortaleza Anã',
    centerX: 1200,
    centerY: 800,
    food: 40,
    wood: 40,
    nextHouseNumber: 1,
    race: 'dwarf',
    materials: { ironOre: 20 },
    settlementOrigin: 'racial',
  };
  world.villages.push(v2);

  // Estabelece pacto comercial
  const rel = getOrCreateDiplomaticRelation(world, v1.id, v2.id);
  rel.state = 'trade_pact';
  rel.trust = 40;

  // 1. Despacho de comboio
  stepInterVillageCaravans(world, 0.1);
  assert.ok(world.interVillageCaravans && world.interVillageCaravans.length > 0);
  const caravan = world.interVillageCaravans[0];
  assert.equal(caravan.cargoKind, 'wood');

  // 2. Avanço de progresso e chegada ao destino
  caravan.progress = 1.0;
  stepInterVillageCaravans(world, 0.1);
  assert.equal(caravan.returning, true, 'ao atingir o destino, comboio deve iniciar retorno');
  assert.ok(rel.trust > 40, 'entrega de mercadoria deve elevar a confiança diplomática');
});

test('132. v0.28.0c: Persistência defensiva, limpeza de órfãos e sanitização de diplomaticMission transitório', async () => {
  const { sanitizeWorldForSave, serializeWorldSave, parseWorldSaveJson } = await import(
    '../storage/saveManager'
  );
  const { getOrCreateDiplomaticRelation } = await import('./diplomacy');

  const world = createWorldState(132280, 'winding_river');
  const v1 = world.villages[0];
  v1.race = 'human';
  v1.settlementOrigin = 'founding';

  // 1. Campo transitório diplomaticMission em agente nunca é persistido
  const warrior = world.agents.find((a) => a.alive && a.species === 'human')!;
  warrior.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: 'vil_deleted',
    expiresSec: 25,
  };

  const sanitized = sanitizeWorldForSave(world);
  const sanitizedWarrior = sanitized.agents.find((a) => a.id === warrior.id)!;
  assert.equal(sanitizedWarrior.diplomaticMission, undefined, 'diplomaticMission deve ser podado no save');

  // 2. Relação diplomática com vila órfã inexistente é limpa
  getOrCreateDiplomaticRelation(world, v1.id, 'vil_deleted_99');
  const { json } = serializeWorldSave(world);
  const parsedResult = parseWorldSaveJson(json);
  assert.ok(parsedResult.ok);
  const loadedWorld = parsedResult.envelope.world;

  assert.equal(
    loadedWorld.diplomacy?.[`${v1.id}::vil_deleted_99`],
    undefined,
    'relação diplomática órfã deve ser removida'
  );
  assert.equal(loadedWorld.villages[0].settlementOrigin, 'founding');
});

test('133. v0.28.0c Adendo: Convivência racial não-hostil, preconceito cultural leve e casais permitidos fora de guerra', async () => {
  const { getOrCreateDiplomaticRelation } = await import('./diplomacy');
  const { getInitialCulturalTrust } = await import('./races');
  const { formCouple, adjustAffinity } = await import('./social');

  const world = createWorldState(133280, 'winding_river');
  const vHuman = world.villages[0];
  vHuman.race = 'human';

  const vElf: Village = {
    id: 'vil_elf_coex',
    name: 'Clareira Prateada',
    centerX: 1100,
    centerY: 900,
    food: 40,
    wood: 40,
    nextHouseNumber: 1,
    race: 'elf',
    settlementOrigin: 'racial',
  };
  world.villages.push(vElf);

  // 1. Preconceito cultural leve inicial sem hostilidade fixa
  assert.equal(getInitialCulturalTrust('human', 'elf'), -10);
  assert.equal(getInitialCulturalTrust('human', 'dwarf'), -10);
  assert.equal(getInitialCulturalTrust('human', 'orc'), -15);
  assert.equal(getInitialCulturalTrust('human', 'human'), 10);

  const rel = getOrCreateDiplomaticRelation(world, vHuman.id, vElf.id);
  rel.state = 'neutral';
  rel.trust = getInitialCulturalTrust('human', 'elf');
  assert.equal(rel.state, 'neutral');
  assert.equal(rel.trust, -10);

  // 2. Casal inter-racial bloqueado apenas em guerra ou missão diplomática, permitido em Pacto Comercial
  const humanM = world.agents.find((a) => a.alive && a.species === 'human' && a.gender === 'male')!;
  const elfF = {
    ...humanM,
    id: 'agt_elf_bride',
    name: 'Aerin',
    gender: 'female' as const,
    race: 'elf' as const,
    villageId: vElf.id,
    partnerId: null,
    homeId: null,
    relationships: {},
    fatherId: null,
    motherId: null,
    childrenIds: [],
  };
  humanM.partnerId = null;
  humanM.age = 24;
  humanM.lifeStage = 'adult';
  elfF.age = 24;
  elfF.lifeStage = 'adult';
  world.agents.push(elfF);

  rel.state = 'war';
  assert.equal(formCouple(humanM, elfF, world, () => 0.5), false, 'casal deve ser bloqueado durante guerra');

  rel.state = 'trade_pact';
  humanM.diplomaticMission = { kind: 'ally_reinforce', targetVillageId: vElf.id, expiresSec: 20 };
  assert.equal(formCouple(humanM, elfF, world, () => 0.5), false, 'casal deve ser bloqueado durante missão diplomática');

  humanM.diplomaticMission = undefined;
  adjustAffinity(humanM, elfF, 50, world);
  assert.ok((humanM.relationships[elfF.id]?.affinity ?? 0) > 0, 'amizade inter-racial deve evoluir normalmente');
  assert.equal(
    formCouple(humanM, elfF, world, () => 0.5),
    true,
    'casal inter-racial deve ser permitido em pacto comercial'
  );
});

test('134. v0.28.0c Adendo: Grupos de Aventureiros Mistos recrutam aliados mantendo trava civil >= 2', async () => {
  const { getOrCreateDiplomaticRelation } = await import('./diplomacy');
  const { formAdventurerParty } = await import('./guild');

  const world = createWorldState(134280, 'winding_river');
  const vHuman = world.villages[0];
  vHuman.race = 'human';

  const vElf: Village = {
    id: 'vil_elf_guild',
    name: 'Bosque Aliado',
    centerX: 1600,
    centerY: 900,
    food: 40,
    wood: 40,
    nextHouseNumber: 1,
    race: 'elf',
    settlementOrigin: 'racial',
  };
  world.villages.push(vElf);

  const rel = getOrCreateDiplomaticRelation(world, vHuman.id, vElf.id);
  rel.state = 'trade_pact';
  rel.trust = 50;

  world.structures.push({
    id: 'str_guild_mixed',
    kind: 'adventurer_guild',
    name: 'Guilda do Vale',
    villageId: vHuman.id,
    x: vHuman.centerX + 90,
    y: vHuman.centerY + 40,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#4A5F7F',
    woodTone: '#7B5436',
    variant: 0,
    guildVault: [],
    complete: true,
    buildProgress: 100,
  });

  world.guildQuests = [
    {
      id: 'quest_mixed_hunt',
      villageId: vHuman.id,
      kind: 'hunt',
      title: 'Patrulha Conjunta',
      dangerTier: 2,
      targetX: vHuman.centerX + 800,
      targetY: vHuman.centerY + 500,
      rewardCoins: 20,
      rewardXp: 35,
      createdDay: world.time.totalDays,
      expiresDay: world.time.totalDays + 4,
      status: 'open',
      source: 'board',
    },
  ];

  // Garante 4 adultos na vila humana e 4 elfos adultos na vila élfica
  const baseHuman = world.agents.find((a) => a.alive && a.species === 'human')!;
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  for (const h of humans) {
    h.age = 24;
    h.lifeStage = 'adult';
    h.villageId = vHuman.id;
    h.profession = 'Caçador';
    h.guildMember = false;
  }
  humans[0].guildMember = true;
  humans[0].guildClass = 'Cavaleiro';
  humans[0].guildRank = 'Prata';

  for (let i = 0; i < 4; i++) {
    world.agents.push({
      ...baseHuman,
      id: `agt_elf_ally_${i}`,
      name: `Eldrin${i}`,
      race: 'elf',
      villageId: vElf.id,
      age: 25,
      lifeStage: 'adult',
      profession: 'Caçador',
      guildMember: i === 0,
      guildClass: i === 0 ? 'Arqueiro' : undefined,
      guildRank: 'Bronze',
      partyId: null,
      homeId: null,
      clanId: null,
      parents: null,
      childrenIds: [],
      relationships: {},
      acquiredTraits: [],
    });
  }

  formAdventurerParty(world, () => 0.4);
  assert.ok((world.guildParties?.length ?? 0) >= 1, 'deve formar grupo de aventureiros');
  const party = world.guildParties![0];
  const memberIds = [party.leaderId, ...(party.viceLeaderId ? [party.viceLeaderId] : []), ...party.contractorIds];
  const racesInParty = new Set(
    memberIds.map((id) => world.agents.find((a) => a.id === id)?.race ?? 'human')
  );
  assert.ok(racesInParty.has('human') && racesInParty.has('elf'), 'grupo deve recrutar membro élfico aliado formando party mista');

  const freeHumanAdults = world.agents.filter(
    (a) => a.alive && a.villageId === vHuman.id && (a.lifeStage === 'adult' || a.lifeStage === 'elder') && !a.partyId
  ).length;
  const freeElfAdults = world.agents.filter(
    (a) => a.alive && a.villageId === vElf.id && (a.lifeStage === 'adult' || a.lifeStage === 'elder') && !a.partyId
  ).length;
  assert.ok(freeHumanAdults >= 2, 'trava civil >= 2 deve ser preservada na vila humana');
  assert.ok(freeElfAdults >= 2, 'trava civil >= 2 deve ser preservada na vila élfica aliada');
});

test('135. v0.28.0c Adendo: Traços Raciais estilo D&D (Humano, Elfo, Anão e Orc) em atributos, combate, coleta e sobrevivência', async () => {
  const {
    RACE_PROFILES,
    applyPoisonOrToxicResistance,
    applyRacialStatBonuses,
    getDarknessCombatAttackDelta,
    getDiseaseSusceptibilityMultiplier,
    getRaceBorderTensionCost,
    getRaceBowAttackBonus,
    getRaceBowDamageBonus,
    getRaceForgeRarityBonus,
    getRaceForgeSpeedMultiplier,
    getRaceGatherBonus,
    getRaceMeleeDamageBonus,
    resetRelentlessEndurance,
    tryTriggerRelentlessEndurance,
  } = await import('./races');
  const { computeGuildRankForAgent } = await import('./guild');
  const { grantCharacterXp } = await import('./combat');
  const { getAgentBagCapacity } = await import('./inventory');

  const world = createWorldState(135280, 'winding_river');
  const base = world.agents.find((a) => a.alive && a.species === 'human')!;

  // Humano: +1 geral, +15% XP, rank mais rápido, zero tensão racial de fronteira
  assert.deepEqual(RACE_PROFILES.human.statBonuses, { vig: 1, agi: 1, ast: 1, cor: 1 });
  const boostedHumanStats = applyRacialStatBonuses({ vig: 5, agi: 5, ast: 5, cor: 5 }, 'human');
  assert.deepEqual(boostedHumanStats, { vig: 6, agi: 6, ast: 6, cor: 6 });
  assert.equal(getRaceBorderTensionCost('human', 'elf'), 0);
  assert.equal(getRaceBorderTensionCost('dwarf', 'orc'), 1);

  const humanRecruit = { ...base, race: 'human' as const, level: 1, xp: 0, guildQuestsCompleted: 1 };
  const elfRecruit = { ...base, race: 'elf' as const, level: 1, xp: 0, guildQuestsCompleted: 1 };
  assert.equal(computeGuildRankForAgent(humanRecruit), 'Prata');
  assert.equal(computeGuildRankForAgent(elfRecruit), 'Bronze');

  grantCharacterXp(humanRecruit, 20, world);
  grantCharacterXp(elfRecruit, 20, world);
  assert.ok(humanRecruit.xp > elfRecruit.xp, 'Humano deve ganhar +15% XP comparado a outras raças');

  // Elfo: +2 AGI, Visão no Escuro, bônus com arco e coleta de ervas/madeira
  assert.deepEqual(applyRacialStatBonuses({ vig: 4, agi: 5, ast: 4, cor: 4 }, 'elf'), {
    vig: 4,
    agi: 7,
    ast: 4,
    cor: 4,
  });
  assert.equal(getDarknessCombatAttackDelta({ ...base, race: 'elf' }, true), 1);
  assert.equal(getDarknessCombatAttackDelta({ ...base, race: 'human' }, true), -1);
  assert.equal(getRaceBowAttackBonus({ ...base, race: 'elf' }), 1);
  assert.equal(getRaceBowDamageBonus({ ...base, race: 'elf' }), 1);
  assert.equal(getRaceGatherBonus({ ...base, race: 'elf' }, 'herbs'), 1);
  assert.equal(getRaceGatherBonus({ ...base, race: 'elf' }, 'wood'), 1);

  // Anão: +2 VIG, +2 HP, Resiliência Anã (veneno/tóxico metade e doença 0.5x), mineração e forja
  const dwarfStats = { vig: 6, agi: 4, ast: 4, cor: 4 };
  const dwarfMaxHp = computeAgentMaxHp({ stats: dwarfStats, level: 1, innateTraits: [], lifeStage: 'adult', race: 'dwarf' });
  const humanSameVigMaxHp = computeAgentMaxHp({ stats: dwarfStats, level: 1, innateTraits: [], lifeStage: 'adult', race: 'human' });
  assert.equal(dwarfMaxHp, humanSameVigMaxHp + 2, 'Anão deve receber +2 HP base pela Resiliência');
  assert.equal(applyPoisonOrToxicResistance({ ...base, race: 'dwarf' }, 8), 4);
  assert.equal(getDiseaseSusceptibilityMultiplier({ ...base, race: 'dwarf' }, 'winter_fever'), 0.5);
  assert.equal(getRaceGatherBonus({ ...base, race: 'dwarf' }, 'mining'), 1);
  assert.equal(getRaceForgeSpeedMultiplier({ ...base, race: 'dwarf' }), 1.25);
  assert.equal(getRaceForgeRarityBonus({ ...base, race: 'dwarf' }), 0.1);

  // Orc: +2 VIG, +2 dano corpo a corpo, Vigor Implacável (1 HP 1x/descanso), +2 bolsa e +1 caça
  const orcAgent = {
    ...base,
    id: 'agt_orc_trait',
    race: 'orc' as const,
    stats: { vig: 6, agi: 4, ast: 4, cor: 4 },
    hp: 0,
    maxHp: 20,
    unconscious: false,
    relentlessEnduranceUsed: false,
  };
  assert.equal(getRaceMeleeDamageBonus(orcAgent, true), 2);
  assert.equal(getRaceGatherBonus(orcAgent, 'hunting'), 1);
  assert.equal(
    getAgentBagCapacity(orcAgent),
    getAgentBagCapacity({ ...orcAgent, race: 'human' }) + 2,
    'Orc deve ter +2 espaços na bolsa'
  );
  assert.equal(tryTriggerRelentlessEndurance(orcAgent, world, false), true, 'Orc deve ativar Vigor Implacável na 1ª queda');
  assert.equal(orcAgent.hp, 1);
  assert.equal(orcAgent.relentlessEnduranceUsed, true);
  orcAgent.hp = 0;
  assert.equal(tryTriggerRelentlessEndurance(orcAgent, world, false), false, 'não deve reativar antes de descansar');
  resetRelentlessEndurance(orcAgent);
  assert.equal(tryTriggerRelentlessEndurance(orcAgent, world, false), true, 'deve reativar após descanso');
});

test('136. v0.28.0c Adendo: Persistência defensiva de Vigor Implacável Orc e bônus de HP Anão no saveManager', async () => {
  const { serializeWorldSave, parseWorldSaveJson } = await import('../storage/saveManager');

  const world = createWorldState(136280, 'winding_river');
  const orc = world.agents.find((a) => a.alive && a.species === 'human')!;
  orc.race = 'orc';
  orc.relentlessEnduranceUsed = true;

  const dwarf = world.agents.find((a) => a.alive && a.species === 'human' && a.id !== orc.id)!;
  dwarf.race = 'dwarf';
  dwarf.relentlessEnduranceUsed = true; // campo inválido para não-orc deve ser limpo na migração
  dwarf.maxHp = computeAgentMaxHp(dwarf);

  const { json } = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(json);
  assert.ok(parsed.ok);

  const loadedOrc = parsed.envelope.world.agents.find((a) => a.id === orc.id)!;
  const loadedDwarf = parsed.envelope.world.agents.find((a) => a.id === dwarf.id)!;
  assert.equal(loadedOrc.relentlessEnduranceUsed, true, 'cooldown de Vigor Implacável do Orc deve persistir');
  assert.equal(loadedDwarf.relentlessEnduranceUsed, undefined, 'não-Orc não deve carregar flag de Vigor Implacável');
  assert.equal(loadedDwarf.maxHp, computeAgentMaxHp(loadedDwarf), 'HP máximo do Anão deve permanecer consistente após carga');
});

test('137. v0.28.1: Proficiência D&D bloqueia Armadura de Placas e Escudo para Ladrão/Arqueiro/Mago e valida Clérigo/Cavaleiro/Paladino', async () => {
  const { FORGE_RECIPES } = await import('./economyTable');
  const { canEquip } = await import('./combat');

  const world = createWorldState(137281, 'winding_river');
  const baseAgent = world.agents.find((a) => a.alive && a.species === 'human')!;
  baseAgent.lifeStage = 'adult';
  baseAgent.stats = { vig: 9, agi: 9, ast: 9, cor: 9 };
  baseAgent.guildRank = 'Ouro';
  baseAgent.equipment = {
    weaponTier: 'iron',
    weaponKind: 'dagger',
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };

  const toItem = (id: string) => {
    const r = FORGE_RECIPES.find((rec) => rec.id === id)!;
    return { ...r, requirements: r.baseRequirements };
  };
  const plateItem = toItem('forge_iron_armor');
  const chainmailItem = toItem('forge_chainmail');
  const elvenCloakItem = toItem('forge_elven_cloak');
  const bucklerItem = toItem('forge_round_buckler');
  const towerShieldItem = {
    slot: 'shield' as const,
    tier: 'iron' as const,
    requiresShieldProficiency: true,
    shieldKind: 'shield' as const,
    spriteKey: 'offhand_shield',
    name: 'Escudo de Ferro',
  };

  // Ladrão, Arqueiro e Mago: bloqueados de Armadura de Placas (Pesada) e de ambos os escudos
  for (const guildClass of ['Ladrão', 'Arqueiro', 'Mago'] as const) {
    baseAgent.guildClass = guildClass;
    baseAgent.equipment!.weaponKind = guildClass === 'Mago' ? 'staff' : 'dagger';
    assert.equal(
      canEquip(baseAgent, plateItem).ok,
      false,
      `${guildClass} não deve equipar Armadura de Placas mesmo com VIG 9`
    );
    assert.equal(
      canEquip(baseAgent, towerShieldItem).ok,
      false,
      `${guildClass} não deve equipar Escudo`
    );
    assert.equal(
      canEquip(baseAgent, bucklerItem).ok,
      false,
      `${guildClass} não deve equipar Broquel`
    );
  }

  // Ladrão e Arqueiro podem equipar armadura leve (Gibão Élfico); Mago não pode equipar armaduras
  baseAgent.guildClass = 'Ladrão';
  assert.equal(canEquip(baseAgent, elvenCloakItem).ok, true, 'Ladrão deve equipar Gibão Élfico (Leve)');
  assert.equal(canEquip(baseAgent, chainmailItem).ok, false, 'Ladrão não deve equipar Cota de Malha (Média)');

  baseAgent.guildClass = 'Mago';
  assert.equal(canEquip(baseAgent, elvenCloakItem).ok, false, 'Mago não deve equipar armadura leve');

  // Clérigo: pode armadura média + Broquel, bloqueado de Pesada e Escudo completo
  baseAgent.guildClass = 'Clérigo';
  baseAgent.equipment!.weaponKind = 'mace';
  assert.equal(canEquip(baseAgent, chainmailItem).ok, true, 'Clérigo deve equipar Cota de Malha (Média)');
  assert.equal(canEquip(baseAgent, bucklerItem).ok, true, 'Clérigo deve equipar Broquel');
  assert.equal(canEquip(baseAgent, plateItem).ok, false, 'Clérigo não deve equipar Armadura de Placas (Pesada)');
  assert.equal(canEquip(baseAgent, towerShieldItem).ok, false, 'Clérigo não deve equipar Escudo completo');

  // Cavaleiro e Paladino: podem Pesada e Escudo completo
  for (const guildClass of ['Cavaleiro', 'Paladino'] as const) {
    baseAgent.guildClass = guildClass;
    baseAgent.equipment!.weaponKind = 'sword';
    assert.equal(canEquip(baseAgent, plateItem).ok, true, `${guildClass} deve equipar Armadura de Placas`);
    assert.equal(canEquip(baseAgent, towerShieldItem).ok, true, `${guildClass} deve equipar Escudo completo`);
  }
});

test('138. v0.28.1: Arma de 2 mãos (Machado de Batalha) bloqueia escudo simultâneo e desarma escudo equipado', async () => {
  const { FORGE_RECIPES } = await import('./economyTable');
  const { applyCraftedItemToAgent } = await import('./monsters');
  const { canEquip, getAgentEquipmentDefense } = await import('./combat');

  const world = createWorldState(138281, 'winding_river');
  const knight = world.agents.find((a) => a.alive && a.species === 'human')!;
  knight.lifeStage = 'adult';
  knight.guildClass = 'Cavaleiro';
  knight.guildRank = 'Prata';
  knight.stats = { vig: 8, agi: 6, ast: 5, cor: 6 };
  knight.equipment = {
    weaponTier: 'iron',
    weaponKind: 'sword',
    armorTier: 'iron',
    armorCategory: 'heavy',
    hasShield: true,
    shieldKind: 'shield',
    shieldSpriteKey: 'offhand_shield',
    specialItem: null,
  };

  const greataxeRecipe = FORGE_RECIPES.find((r) => r.id === 'forge_battle_greataxe')!;
  const bucklerRecipe = FORGE_RECIPES.find((r) => r.id === 'forge_round_buckler')!;
  assert.equal(greataxeRecipe.twoHanded, true, 'Machado de Batalha deve ser 2 mãos');

  // Equipar Machado de Batalha via applyCraftedItemToAgent deve remover escudo simultâneo
  applyCraftedItemToAgent(knight, {
    id: 'itm_test_greataxe',
    recipeId: greataxeRecipe.id,
    name: greataxeRecipe.name,
    slot: 'weapon',
    weaponKind: 'greataxe',
    tier: 'iron',
    rarity: 'Comum',
    twoHanded: true,
    damageDie: 10,
    requirements: greataxeRecipe.baseRequirements,
    bonuses: { ...greataxeRecipe.baseBonuses },
    baseValue: greataxeRecipe.baseValue,
    price: greataxeRecipe.baseValue,
    craftedByName: 'Ferreiro',
    durability: 100,
    maxDurability: 100,
    spriteKey: 'weapon_greataxe',
  });

  assert.equal(knight.equipment?.weaponKind, 'greataxe');
  assert.equal(knight.equipment?.weaponTwoHanded, true);
  assert.equal(knight.equipment?.hasShield, false, 'equipar arma de 2 mãos deve remover escudo imediatamente');

  // Com arma de 2 mãos equipada, canEquip bloqueia Broquel e Escudo
  assert.equal(
    canEquip(knight, { ...bucklerRecipe, requirements: bucklerRecipe.baseRequirements }).ok,
    false,
    'não deve equipar broquel com arma de 2 mãos'
  );
  assert.equal(
    canEquip(knight, {
      slot: 'shield',
      tier: 'iron',
      requiresShieldProficiency: true,
      shieldKind: 'shield',
      spriteKey: 'offhand_shield',
    }).ok,
    false,
    'não deve equipar escudo com arma de 2 mãos'
  );

  // Mesmo se flag corrompida reativasse hasShield, defesa ignora escudo em arma 2 mãos
  knight.equipment!.hasShield = true;
  assert.equal(getAgentEquipmentDefense(knight).shieldBonus, 0, 'arma de 2 mãos não deve somar bônus de escudo');
});

test('139. v0.28.1: 8 novos itens no FORGE_RECIPES, requisitos especiais (orStats/Anão) e progressão gradual no Ano 1', async () => {
  const { FORGE_RECIPES } = await import('./economyTable');
  const { buildCaravanCraftedOffer } = await import('./caravan');
  const { canEquip } = await import('./combat');

  const expectedSprites = [
    'weapon_spear',
    'weapon_staff',
    'weapon_crossbow',
    'weapon_greataxe',
    'armor_elven_cloak',
    'armor_chainmail',
    'armor_orc_hide',
    'offhand_buckler',
  ];
  for (const spriteKey of expectedSprites) {
    const recipe = FORGE_RECIPES.find((r) => r.spriteKey === spriteKey);
    assert.ok(recipe, `FORGE_RECIPES deve conter receita para ${spriteKey}`);
  }

  // Checa divisão Forja Lv.1 vs Lv.2
  const plate = FORGE_RECIPES.find((r) => r.id === 'forge_iron_armor')!;
  const chainmail = FORGE_RECIPES.find((r) => r.id === 'forge_chainmail')!;
  const spear = FORGE_RECIPES.find((r) => r.id === 'forge_iron_spear')!;
  const crossbow = FORGE_RECIPES.find((r) => r.id === 'forge_light_crossbow')!;
  const buckler = FORGE_RECIPES.find((r) => r.id === 'forge_round_buckler')!;
  assert.equal(plate.forgeLevelRequired, 2, 'Armadura de Placas deve exigir Forja Lv.2');
  assert.equal(chainmail.forgeLevelRequired, 2, 'Cota de Malha deve exigir Forja Lv.2');
  assert.equal(spear.forgeLevelRequired, 1, 'Lança de Infantaria deve estar disponível na Forja Lv.1');
  assert.equal(buckler.forgeLevelRequired, 1, 'Broquel Redondo deve estar disponível na Forja Lv.1');

  // Requisito orStats (Lança: VIG 4 ou AGI 4) e Anão com VIG 6 na Besta Leve
  const world = createWorldState(139281, 'winding_river');
  const dwarfArcher = world.agents.find((a) => a.alive && a.species === 'human')!;
  dwarfArcher.lifeStage = 'adult';
  dwarfArcher.race = 'dwarf';
  dwarfArcher.guildClass = 'Arqueiro';
  dwarfArcher.stats = { vig: 6, agi: 4, ast: 4, cor: 4 };
  assert.equal(
    canEquip(dwarfArcher, { ...crossbow, requirements: crossbow.baseRequirements }).ok,
    true,
    'Anão com VIG >= 6 deve poder equipar Besta Leve mesmo com AGI 4'
  );
  dwarfArcher.race = 'human';
  assert.equal(
    canEquip(dwarfArcher, { ...crossbow, requirements: crossbow.baseRequirements }).ok,
    false,
    'Humano com AGI 4 não deve equipar Besta Leve (exige AGI 5)'
  );
  dwarfArcher.guildClass = 'Cavaleiro';
  dwarfArcher.stats = { vig: 3, agi: 4, ast: 3, cor: 3 };
  assert.equal(
    canEquip(dwarfArcher, { ...spear, requirements: spear.baseRequirements }).ok,
    true,
    'Lança deve aceitar orStats (AGI 4 mesmo com VIG 3)'
  );

  // Caravana no início do Ano 1 (< Dia 24) não oferece Armadura de Placas (pesada) nem itens de Forja Lv.2
  world.time.year = 1;
  world.time.totalDays = 10;
  for (let i = 0; i < 40; i++) {
    let step = i * 7;
    const offers = buildCaravanCraftedOffer(world, () => {
      step = (step + 37) % 100;
      return step / 100;
    });
    assert.ok(offers.length >= 1, 'caravana deve conseguir gerar ofertas no Ano 1');
    for (const offer of offers) {
      assert.notEqual(
        offer.armorCategory,
        'heavy',
        'caravana no início do Ano 1 não deve vender armadura pesada'
      );
      const recipe = FORGE_RECIPES.find((r) => r.id === offer.recipeId);
      assert.ok(
        (recipe?.forgeLevelRequired ?? 1) <= 1,
        'caravana no início do Ano 1 deve limitar-se a itens T1 (Forja Lv.1)'
      );
    }
  }
});

test('140. v0.28.1: Migração defensiva corrige equipamento proibido no saveManager e cadência racial ágil respeita 6 dias + slot 5', async () => {
  const { serializeWorldSave, parseWorldSaveJson } = await import('../storage/saveManager');
  const { maybeSpawnRacialSettlementDaily } = await import('./diplomacy');

  const world = createWorldState(140281, 'winding_river');
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const rogue = humans[0];
  const warrior = humans[1];

  // Simula save antigo com Ladrão usando Armadura de Placas + Escudo e Cavaleiro com Machado 2M + Escudo
  rogue.lifeStage = 'adult';
  rogue.guildClass = 'Ladrão';
  rogue.stats = { vig: 8, agi: 8, ast: 6, cor: 6 };
  rogue.equipment = {
    weaponTier: 'iron',
    weaponKind: 'dagger',
    armorTier: 'iron',
    armorCategory: 'heavy',
    armorName: 'Armadura de Placas',
    hasShield: true,
    shieldKind: 'shield',
    shieldSpriteKey: 'offhand_shield',
    specialItem: null,
  };

  warrior.lifeStage = 'adult';
  warrior.guildClass = 'Cavaleiro';
  warrior.stats = { vig: 8, agi: 6, ast: 5, cor: 6 };
  warrior.equipment = {
    weaponTier: 'iron',
    weaponKind: 'greataxe',
    weaponTwoHanded: true,
    armorTier: 'iron',
    armorCategory: 'heavy',
    hasShield: true,
    shieldKind: 'shield',
    shieldSpriteKey: 'offhand_shield',
    specialItem: null,
  };

  const { json } = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(json);
  assert.ok(parsed.ok, 'save deve carregar com migração defensiva limpa');

  const loadedRogue = parsed.envelope.world.agents.find((a) => a.id === rogue.id)!;
  const loadedWarrior = parsed.envelope.world.agents.find((a) => a.id === warrior.id)!;
  assert.notEqual(
    loadedRogue.equipment?.armorCategory,
    'heavy',
    'migração deve rebaixar armadura pesada proibida de Ladrão'
  );
  assert.equal(loadedRogue.equipment?.armorTier, 'wood', 'Ladrão deve ser rebaixado para armadura leve (couro)');
  assert.equal(loadedRogue.equipment?.armorCategory, 'light', 'categoria de armadura do Ladrão deve ser light');
  assert.equal(loadedRogue.equipment?.hasShield, false, 'migração deve remover escudo proibido de Ladrão');
  assert.equal(
    loadedWarrior.equipment?.hasShield,
    false,
    'migração deve remover escudo simultâneo de arma de 2 mãos'
  );

  // Cadência ágil das vilas raciais: Dia 10 gera 1ª, Dia 13 bloqueia (cooldown 6d), Dia 16 gera 2ª, Dia 22 gera 3ª, e reserva 5º slot
  const raceWorld = createWorldState(140282, 'winding_river');
  const mainSample = raceWorld.agents.find((a) => a.alive && a.species === 'human')!;
  for (let i = 0; i < 2; i++) {
    raceWorld.agents.push({
      ...mainSample,
      id: `agt_extra_race_${raceWorld.nextId++}`,
      name: `Aldeão Extra ${i + 1}`,
      villageId: raceWorld.villages[0].id,
    });
  }

  raceWorld.time.year = 1;
  raceWorld.time.totalDays = 10;
  const r1 = maybeSpawnRacialSettlementDaily(raceWorld);
  assert.ok(r1, '1ª vila racial deve surgir no Dia 10');

  raceWorld.time.totalDays = 13;
  assert.equal(
    maybeSpawnRacialSettlementDaily(raceWorld),
    null,
    'cooldown de 6 dias deve bloquear novo assentamento racial no Dia 13'
  );

  raceWorld.time.totalDays = 16;
  const r2 = maybeSpawnRacialSettlementDaily(raceWorld);
  assert.ok(r2, '2ª vila racial deve surgir no Dia 16 (após 6 dias)');
  assert.notEqual(r2.race, r1.race, 'não deve repetir raça já assentada');

  raceWorld.time.totalDays = 22;
  const r3 = maybeSpawnRacialSettlementDaily(raceWorld);
  assert.ok(r3, '3ª vila racial deve surgir no Dia 22');

  raceWorld.time.totalDays = 30;
  assert.equal(
    maybeSpawnRacialSettlementDaily(raceWorld),
    null,
    'máximo de 3 vilas raciais (1 por raça) mantém o 5º slot livre para cisão humana'
  );
  assert.equal(raceWorld.villages.length, 4, '1 fundadora + 3 raciais = 4 vilas (slot 5 reservado)');
});



