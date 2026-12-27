import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import { createRng, isPointInWater } from './mapGenerator';
import { spawnChildForCouple } from './social';
import {
  createSummonedCivilizedAgent,
} from './villages';
import { spawnRacialSettlement } from './diplomacy';
import {
  triggerLostTravelerEvent,
  trySalvationImmigration,
} from './worldEvents';
import {
  createGoblinAgent,
  foundGoblinCamp,
  summonSingleDivineGoblin,
  trySplitGoblinCamp,
} from './goblins';
import { createBanditAgent, foundBanditCamp } from './bandits';
import { createMonsterEntity } from './monsters';
import {
  createDefaultAgentPersistenceFields,
  ensureVillageMaterials,
} from './inventory';
import { executeWordOfGodPlan } from './wordOfGod';
import { stepAgentMoodAndMentalBreak } from './mood';
import { startDungeonRun } from './dungeons';
import {
  SAVE_VERSION,
  parseWorldSaveJson,
  serializeWorldSave,
} from '../storage/saveManager';
import type { Animal, DungeonSite, Structure, WorldState } from '../types/world';

function stripSavedAt(json: string): unknown {
  const parsed = JSON.parse(json) as Record<string, unknown>;
  delete parsed.savedAt;
  return parsed;
}

function collectJsonDiffs(
  a: unknown,
  b: unknown,
  path = '',
  out: string[] = [],
  maxDiffs = 30
): string[] {
  if (out.length >= maxDiffs) return out;
  if (Object.is(a, b)) return out;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') {
    out.push(`${path}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
    return out;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      out.push(
        `${path}: length ${Array.isArray(a) ? a.length : 'non-array'} -> ${Array.isArray(b) ? b.length : 'non-array'}`
      );
      return out;
    }
    for (let i = 0; i < a.length; i++) {
      collectJsonDiffs(a[i], b[i], `${path}[${i}]`, out, maxDiffs);
      if (out.length >= maxDiffs) break;
    }
    return out;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(objA), ...Object.keys(objB)]);
  for (const k of keys) {
    if (k === 'savedAt') continue;
    collectJsonDiffs(objA[k], objB[k], path ? `${path}.${k}` : k, out, maxDiffs);
    if (out.length >= maxDiffs) break;
  }
  return out;
}

function stabilizeBaseWorld(world: WorldState): WorldState {
  clearWater(world);
  const s = serializeWorldSave(world, { x: 2400, y: 2400, zoom: 1 });
  const p = parseWorldSaveJson(s.json);
  assert.equal(p.ok, true, 'stabilizeBaseWorld: parse falhou');
  if (!p.ok) throw new Error('unreachable');
  return p.envelope.world;
}

function assertZeroGlobalDiff(world: WorldState, label: string): {
  parsedWorld: WorldState;
  json1: string;
  json2: string;
} {
  const cam = { x: 2400, y: 2400, zoom: 1 };
  const s1 = serializeWorldSave(world, cam);
  const p1 = parseWorldSaveJson(s1.json);
  assert.equal(p1.ok, true, `${label}: parse #1 falhou`);
  if (!p1.ok) throw new Error('unreachable');

  const s2 = serializeWorldSave(p1.envelope.world, cam);
  const p2 = parseWorldSaveJson(s2.json);
  assert.equal(p2.ok, true, `${label}: parse #2 falhou`);
  if (!p2.ok) throw new Error('unreachable');

  const s3 = serializeWorldSave(p2.envelope.world, cam);

  const diffs12 = collectJsonDiffs(stripSavedAt(s1.json), stripSavedAt(s2.json));
  assert.equal(
    diffs12.length,
    0,
    `${label}: serialize #1 -> parse #1 -> serialize #2 teve ${diffs12.length} diff(s):\n${diffs12.join('\n')}`
  );
  const diffs23 = collectJsonDiffs(stripSavedAt(s2.json), stripSavedAt(s3.json));
  assert.equal(
    diffs23.length,
    0,
    `${label}: serialize #2 -> parse #2 -> serialize #3 teve ${diffs23.length} diff(s):\n${diffs23.join('\n')}`
  );

  // Invariantes obrigatórios em todo save
  assert.equal(p1.envelope.saveVersion, SAVE_VERSION);
  assert.equal(SAVE_VERSION, 1);
  const rawSaveObj = JSON.parse(s1.json) as { world: Record<string, unknown> };
  assert.equal(
    Object.prototype.hasOwnProperty.call(rawSaveObj.world, 'dangerZones'),
    false,
    `${label}: world.dangerZones deve ocupar 0 bytes no JSON`
  );

  return { parsedWorld: p1.envelope.world, json1: s1.json, json2: s2.json };
}

function clearWater(world: WorldState): void {
  world.map.river = [];
  world.map.lakes = [];
  if (world.map.archetype === 'green_island') {
    world.map.archetype = 'winding_river';
    world.map.islandCenter = undefined;
    world.map.islandRadii = undefined;
    world.map.coastHarmonics = undefined;
  }
}

test('v0.41.2f-1: simetria global (0 diffs) em criação real de criança, fundadores, invocado, viajante, sobrevivente e raças', () => {
  const world = stabilizeBaseWorld(createWorldState(412601, 'winding_river', 'classic', { mapSize: '5x5' }));
  const rng = createRng(412602);
  world.time.totalDays = 12;

  const village = world.villages[0];
  // Garante casa pronta com vaga para nascimento
  const house: Structure = {
    id: `str_${world.nextId++}`,
    kind: 'house',
    name: 'Casa Teste',
    villageId: village.id,
    x: village.centerX + 80,
    y: village.centerY + 40,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 4,
    roofColor: '#9E4B3B',
    woodTone: '#7B5436',
    variant: 0,
  };
  world.structures.push(house);

  const adults = world.agents.filter((a) => a.species === 'human' && a.alive && a.lifeStage === 'adult');
  const male = adults.find((a) => a.gender === 'male')!;
  const female = adults.find((a) => a.gender === 'female')!;
  male.homeId = house.id;
  female.homeId = house.id;
  male.partnerId = female.id;
  female.partnerId = male.id;

  const child = spawnChildForCouple(male, female, world, rng);
  assert.ok(child, 'criança deve nascer');
  assert.equal(child!.lastMentalBreakDay, -999);
  assert.ok(child!.bag, 'criança deve nascer com bag padrão');

  const summoned = createSummonedCivilizedAgent(
    world,
    'elf',
    village.centerX + 120,
    village.centerY,
    'female',
    village.id,
    false,
    rng
  );
  world.agents.push(summoned);

  const traveler = triggerLostTravelerEvent(world, rng);
  assert.ok(traveler, 'viajante perdido deve ser criado');
  assert.equal(traveler!.lastMentalBreakDay, -999);

  // Força cenário de imigração de salvação em vila racial
  const racialVillage = spawnRacialSettlement(world, 'dwarf', { rng });
  assert.ok(racialVillage, 'vila racial anã deve ser fundada');
  const racialBowFounder = world.agents.find(
    (a) => a.villageId === racialVillage!.id && a.equipment?.weaponKind === 'bow'
  );
  assert.ok(racialBowFounder, 'deve existir fundador racial com arco');
  assert.equal(racialBowFounder!.equipment?.weaponTwoHanded, true);
  assert.ok(racialBowFounder!.bag, 'fundador racial deve nascer com bag padrão');

  // Reduz temporariamente adultos da vila principal para testar imigração de salvação
  const mainAdults = world.agents.filter(
    (a) => a.villageId === village.id && a.lifeStage === 'adult' && a.id !== male.id
  );
  for (const a of mainAdults.slice(0, Math.max(0, mainAdults.length - 1))) {
    a.alive = false;
  }
  const survivors = trySalvationImmigration(world, rng);
  assert.ok(survivors.length > 0, 'imigração de salvação deve gerar sobreviventes');

  // Garante arrays de moodMemories independentes (zero referência compartilhada)
  const f1 = createDefaultAgentPersistenceFields();
  const f2 = createDefaultAgentPersistenceFields();
  assert.notEqual(f1.moodMemories, f2.moodMemories);

  // Nota diagnóstica: spawnRacialSettlement não chama ensureSlimeFields em runtime (lacuna ecológica
  // pré-existente fora do escopo da v0.41.2f). Validamos 0 diffs nos agentes/vilas/estruturas criados agora
  // e 0 diffs globais após o load #1 criar o campo de slimes.
  const s1 = serializeWorldSave(world, { x: 2400, y: 2400, zoom: 1 });
  const p1 = parseWorldSaveJson(s1.json);
  assert.equal(p1.ok, true);
  if (!p1.ok) return;
  const s2 = serializeWorldSave(p1.envelope.world, { x: 2400, y: 2400, zoom: 1 });
  const j1 = JSON.parse(s1.json) as { world: Record<string, unknown> };
  const j2 = JSON.parse(s2.json) as { world: Record<string, unknown> };
  for (const key of ['agents', 'villages', 'structures', 'dungeons', 'clans', 'diplomacy']) {
    const d = collectJsonDiffs(j1.world[key], j2.world[key], `world.${key}`);
    assert.equal(d.length, 0, `diff inesperado em world.${key}:\n${d.join('\n')}`);
  }
  assertZeroGlobalDiff(p1.envelope.world, 'humanos/raças/viajante/sobrevivente-pos-slimefield');
});

test('v0.41.2f-2: simetria global (0 diffs) em goblins, acampamentos (fundação/divisão/âncora/Palavra de Deus), bandidos, monstros e fauna', () => {
  const world = stabilizeBaseWorld(createWorldState(412611, 'winding_river', 'classic', { mapSize: '5x5' }));
  const rng = createRng(412612);
  world.time.totalDays = 10;

  // 1) Âncora divina de 1 goblin (sem acampamento prévio)
  world.goblinCamps = [];
  const anchorRes = summonSingleDivineGoblin(world, 900, 900, rng);
  assert.equal(anchorRes.createdAnchorCamp, true);
  assert.equal(anchorRes.camp.lastHobgoblinDeathDay, null);
  assert.equal(anchorRes.camp.lastHobgoblinDeathTime, null);
  assert.equal(anchorRes.goblin.lastAmbushDay, 0);
  assert.equal(anchorRes.goblin.lastMentalBreakDay, -999);

  // 2) Fundação natural de acampamento goblin + arqueiro explícito + divisão (10 -> 5 + 5)
  const gCamp = foundGoblinCamp(world, rng);
  assert.ok(gCamp, 'acampamento goblin deve ser fundado');
  assert.equal(gCamp!.lastHobgoblinDeathDay, null);
  assert.equal(gCamp!.lastHobgoblinDeathTime, null);

  const gArcher = createGoblinAgent(world, gCamp!, 'archer', gCamp!.centerX + 30, gCamp!.centerY + 20, null, rng);
  assert.equal(gArcher.equipment?.weaponKind, 'bow');
  assert.equal(gArcher.equipment?.weaponTwoHanded, true);
  world.agents.push(gArcher);

  while (world.agents.filter((a) => a.alive && a.species === 'goblin' && a.goblinCampId === gCamp!.id).length < 10) {
    world.agents.push(
      createGoblinAgent(world, gCamp!, 'warrior', gCamp!.centerX + 18, gCamp!.centerY + 18, null, rng)
    );
  }
  const splitCamp = trySplitGoblinCamp(world, gCamp!, rng);
  assert.ok(splitCamp, 'divisão do acampamento goblin deve ocorrer');
  assert.equal(splitCamp!.lastHobgoblinDeathDay, null);
  assert.equal(splitCamp!.lastHobgoblinDeathTime, null);

  // 3) Palavra de Deus (trigger_goblin_raid criando guerreiros faltantes)
  const wogWorld = stabilizeBaseWorld(createWorldState(412613, 'winding_river', 'classic', { mapSize: '5x5' }));
  const wogRes = executeWordOfGodPlan(
    wogWorld,
    {
      actions: [{ type: 'trigger_goblin_raid' }],
    },
    { requestId: 'req_v0412f_wog_1', freeFaithMode: true }
  );
  assert.equal(wogRes.ok, true, 'Palavra de Deus deve executar trigger_goblin_raid');
  assertZeroGlobalDiff(wogWorld, 'palavra-de-deus-goblin-raid');

  // 4) Bandidos (acampamento + arqueiro)
  const bCamp = foundBanditCamp(world, rng);
  assert.ok(bCamp, 'acampamento bandido deve ser fundado');
  const bArcher = createBanditAgent(world, bCamp!, 'archer', bCamp!.centerX + 20, bCamp!.centerY + 20, null, rng);
  assert.equal(bArcher.equipment?.weaponKind, 'bow');
  assert.equal(bArcher.equipment?.weaponTwoHanded, true);
  assert.equal(bArcher.lastAmbushDay, 0);
  world.agents.push(bArcher);

  // 5) Monstros (errante, slime, predador)
  const roaming = createMonsterEntity(`mon_${world.nextId++}`, 'skeleton', 1200, 1200, null, rng);
  const slime = createMonsterEntity(`mon_${world.nextId++}`, 'slime', 1260, 1200, null, rng);
  const wolf = createMonsterEntity(`mon_${world.nextId++}`, 'wolf', 1320, 1200, null, rng);
  for (const m of [roaming, slime, wolf]) {
    assert.equal(m.feedingCorpseId, null);
    assert.equal(m.feedingTimer, 0);
    assert.equal(m.summonedById, null);
    world.monsters = world.monsters ?? [];
    world.monsters.push(m);
  }

  // 6) Fauna (coelho, cervo, javali)
  const faunaSpecs: Array<{ species: Animal['species']; hp: number; ac: number }> = [
    { species: 'rabbit', hp: 7, ac: 10 },
    { species: 'deer', hp: 20, ac: 11 },
    { species: 'boar', hp: 30, ac: 11 },
  ];
  for (const f of faunaSpecs) {
    world.animals.push({
      id: `ani_${world.nextId++}`,
      species: f.species,
      x: 1100,
      y: 1100,
      vx: 0,
      vy: 0,
      facing: 1,
      walkPhase: 0,
      state: 'grazing',
      stateTimer: 2,
      targetPos: null,
      health: f.hp,
      maxHealth: f.hp,
      armorClass: f.ac,
      combatCooldown: 0,
      aggroTargetId: null,
      chargeTimer: 0,
      hasAntlers: f.species === 'deer',
      scale: 1,
      coatColor: '#9C724A',
      fadeTimer: 0,
    });
  }

  // Confirma ponto seco só para manter coerência
  assert.equal(isPointInWater(1100, 1100, world.map, 0), false);
  assertZeroGlobalDiff(world, 'goblins/bandidos/monstros/fauna');
});

test('v0.41.2f-3: materiais positivos, zerados (0) e fracionados (0.5 / 2.9) em vila e bolsa estabilizam na 1ª passagem sem mutar memória', () => {
  const world = stabilizeBaseWorld(createWorldState(412621, 'winding_river', 'classic', { mapSize: '3x3' }));
  const village = world.villages[0];
  ensureVillageMaterials(village);
  village.materials = {
    stone: 5,
    fiber: 0,
    hardwood: 0.5,
    ironOre: 2.9,
    granite: 0,
    arcaneCrystal: 0.5,
    monsterPart: 1,
  };

  const agent = world.agents[0];
  agent.bag = {
    hasCampTent: true,
    travelRations: 2,
    dungeonLoot: 1,
    spareRelic: null,
    spareCraftedItem: null,
    potions: 1,
    materials: {
      stone: 3,
      fiber: 0,
      hardwood: 0.5,
      ironOre: 1.7,
    },
  };

  const { parsedWorld, json1 } = assertZeroGlobalDiff(world, 'materiais-zero-fracionados');

  // Memória em runtime NÃO foi mutada pelo serializeWorldSave
  assert.equal(village.materials.fiber, 0);
  assert.equal(village.materials.hardwood, 0.5);
  assert.equal(village.materials.ironOre, 2.9);
  assert.equal(agent.bag.materials?.fiber, 0);
  assert.equal(agent.bag.materials?.hardwood, 0.5);
  assert.equal(agent.bag.materials?.ironOre, 1.7);

  // JSON da 1ª passagem já omitiu zeros e fracionados < 1 e truncou > 1
  const raw1 = JSON.parse(json1) as {
    world: {
      villages: Array<{ materials: Record<string, number> }>;
      agents: Array<{ bag: { materials: Record<string, number> } }>;
    };
  };
  assert.deepEqual(raw1.world.villages[0].materials, {
    stone: 5,
    ironOre: 2,
    monsterPart: 1,
  });
  assert.deepEqual(raw1.world.agents[0].bag.materials, {
    stone: 3,
    ironOre: 1,
  });

  // Load #1 coincide exatamente com o que foi gravado
  assert.deepEqual(parsedWorld.villages[0].materials, {
    stone: 5,
    ironOre: 2,
    monsterPart: 1,
  });
  assert.deepEqual(parsedWorld.agents[0].bag?.materials, {
    stone: 3,
    ironOre: 1,
  });
});

test('v0.41.2f-4: limites de lastMentalBreakDay (Dia 0, Dia 7, Dia 8) e regressão de save legado sem os 20/3/2 campos', () => {
  const world = createWorldState(412631, 'winding_river', 'classic', { mapSize: '3x3' });
  const rng = createRng(412632);

  // Garante > 6 humanos adultos vivos
  const village = world.villages[0];
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 8) {
    world.agents.push(
      createSummonedCivilizedAgent(
        world,
        'human',
        village.centerX + 40,
        village.centerY + 40,
        'male',
        village.id,
        false,
        rng
      )
    );
  }

  const subject = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  subject.moodMemories = [{ kind: 'lost_loved_one', label: 'Perda', delta: -55, expiresDay: 99 }];
  subject.lowMoodSustainedSec = 20;
  delete subject.lastMentalBreakDay;

  // Dia 0 e Dia 7: trava de proteção inicial impede colapso e zera sustained
  world.time.totalDays = 0;
  stepAgentMoodAndMentalBreak(subject, world, 1, rng, 8);
  assert.equal(subject.mentalBreak, null);

  world.time.totalDays = 7;
  subject.lowMoodSustainedSec = 20;
  stepAgentMoodAndMentalBreak(subject, world, 1, rng, 8);
  assert.equal(subject.mentalBreak, null);

  // Dia 8: sem lastMentalBreakDay (fallback -999), colapso dispara normalmente
  world.time.totalDays = 8;
  subject.lowMoodSustainedSec = 20;
  stepAgentMoodAndMentalBreak(subject, world, 1, rng, 8);
  assert.ok(subject.mentalBreak, 'no Dia 8 com humor crítico sustentado, colapso deve disparar');
  assert.equal(subject.lastMentalBreakDay, 8);

  // Regressão de save legado removendo os 20 campos de agente, 3 de monstro e 2 de GoblinCamp
  const gCamp = foundGoblinCamp(world, rng);
  assert.ok(gCamp);
  const mon = createMonsterEntity(`mon_${world.nextId++}`, 'skeleton', 1200, 1200, null, rng);
  world.monsters = world.monsters ?? [];
  world.monsters.push(mon);

  const rawSave = JSON.parse(serializeWorldSave(world, { x: 2400, y: 2400, zoom: 1 }).json) as {
    world: {
      agents: Array<Record<string, unknown>>;
      monsters: Array<Record<string, unknown>>;
      goblinCamps: Array<Record<string, unknown>>;
    };
  };
  const legacyKeys = [
    'activeCamp',
    'captiveInStructureId',
    'carryingHerbs',
    'condition',
    'guildMember',
    'guildQuestsCompleted',
    'inDungeonId',
    'inspiration',
    'lastAmbushDay',
    'lastDangerAlertDay',
    'lastMentalBreakDay',
    'lowMoodSustainedSec',
    'magicHealCooldown',
    'mentalBreak',
    'moodMemories',
    'moodScore',
    'partyId',
    'toughnessXp',
    'unconscious',
    'unconsciousTimer',
    'bag',
  ];
  const targetRaw = rawSave.world.agents[0];
  for (const k of legacyKeys) delete targetRaw[k];
  const rawMon = rawSave.world.monsters.find((m) => m.id === mon.id)!;
  delete rawMon.feedingCorpseId;
  delete rawMon.feedingTimer;
  delete rawMon.summonedById;
  const rawCamp = rawSave.world.goblinCamps.find((c) => c.id === gCamp!.id)!;
  delete rawCamp.lastHobgoblinDeathDay;
  delete rawCamp.lastHobgoblinDeathTime;

  const load1 = parseWorldSaveJson(JSON.stringify(rawSave));
  assert.equal(load1.ok, true);
  if (!load1.ok) return;
  assert.equal(load1.migrated, true, 'save legado sem bag deve sinalizar migrated=true');

  const restoredAg = load1.envelope.world.agents.find((a) => a.id === targetRaw.id)!;
  assert.equal(restoredAg.lastMentalBreakDay, -999);
  assert.equal(restoredAg.lastAmbushDay, -99);
  assert.equal(restoredAg.lastDangerAlertDay, -999);
  assert.ok(restoredAg.bag);

  const restoredMon = (load1.envelope.world.monsters ?? []).find((m) => m.id === mon.id)!;
  assert.equal(restoredMon.feedingCorpseId, null);
  assert.equal(restoredMon.feedingTimer, 0);
  assert.equal(restoredMon.summonedById, null);

  const restoredCamp = (load1.envelope.world.goblinCamps ?? []).find((c) => c.id === gCamp!.id)!;
  assert.equal(restoredCamp.lastHobgoblinDeathDay, null);
  assert.equal(restoredCamp.lastHobgoblinDeathTime, null);

  // A partir do load #1, ciclos subsequentes têm 0 diffs globais
  assertZeroGlobalDiff(load1.envelope.world, 'save-legado-apos-migracao');
});

test('v0.41.2f-5 (diagnóstico): documenta comportamento atual de combatCooldown, timers de combate e roomMonsters de masmorra', () => {
  const world = createWorldState(412641, 'winding_river', 'classic', { mapSize: '3x3' });
  const rng = createRng(412642);

  // 1) combatCooldown (intacto por decisão do Conselho) + timers transitórios de combate
  const ag = world.agents[0];
  ag.combatCooldown = 2.25;

  const mon = createMonsterEntity(`mon_${world.nextId++}`, 'skeleton', 1100, 1100, null, rng);
  mon.combatCooldown = 1.8;
  mon.attackAnimTimer = 0.4;
  mon.hitAnimTimer = 0.3;
  world.monsters = world.monsters ?? [];
  world.monsters.push(mon);

  const animal = world.animals[0];
  animal.combatCooldown = 1.5;
  animal.chargeTimer = 2.1;

  const s1 = serializeWorldSave(world, { x: 2400, y: 2400, zoom: 1 });
  const raw1 = JSON.parse(s1.json) as {
    world: {
      agents: Array<{ combatCooldown: number }>;
      monsters: Array<{ id: string; combatCooldown: number; attackAnimTimer: number; hitAnimTimer: number }>;
      animals: Array<{ id: string; combatCooldown: number; chargeTimer: number }>;
    };
  };
  // Serializer preserva os valores brutos (contrato atual — não mascarado)
  assert.equal(raw1.world.agents[0].combatCooldown, 2.25);
  assert.equal(raw1.world.monsters.find((m) => m.id === mon.id)?.combatCooldown, 1.8);
  assert.equal(raw1.world.monsters.find((m) => m.id === mon.id)?.attackAnimTimer, 0.4);
  assert.equal(raw1.world.monsters.find((m) => m.id === mon.id)?.hitAnimTimer, 0.3);
  assert.equal(raw1.world.animals.find((a) => a.id === animal.id)?.combatCooldown, 1.5);
  assert.equal(raw1.world.animals.find((a) => a.id === animal.id)?.chargeTimer, 2.1);

  const p1 = parseWorldSaveJson(s1.json);
  assert.equal(p1.ok, true);
  if (!p1.ok) return;
  // v0.41.2i: temporizadores finitos de combate/animação são preservados simetricamente no load
  assert.equal(p1.envelope.world.agents[0].combatCooldown, 2.25);
  const loadedMon = (p1.envelope.world.monsters ?? []).find((m) => m.id === mon.id)!;
  assert.equal(loadedMon.combatCooldown, 1.8);
  assert.equal(loadedMon.attackAnimTimer, 0.4);
  assert.equal(loadedMon.hitAnimTimer, 0.3);
  const loadedAnimal = p1.envelope.world.animals.find((a) => a.id === animal.id)!;
  assert.equal(loadedAnimal.combatCooldown, 1.5);
  assert.equal(loadedAnimal.chargeTimer, 2.1);

  // 2) Masmorra ativa: roomMonsters preservam id/hp/maxHp/ac enquanto attackCooldown e roomPositions são reconstruídos no load
  const portal: DungeonSite = {
    id: `dng_${world.nextId++}`,
    name: 'Cripta Teste',
    kind: 'ruins',
    biomeTheme: 'whispering_woods',
    chunkCol: 0,
    chunkRow: 0,
    x: 1000,
    y: 1000,
    guardianSpecies: 'skeleton',
    guardianCount: 2,
    isBossLair: false,
    state: 'active',
    clearedDay: null,
    respawnAfterDays: 5,
    chest: { x: 1020, y: 1010, opened: false, coins: 10, specialItem: null },
    theme: 'cursed_crypt',
    isInfinitePortal: true,
    activeRunId: null,
    dangerTier: 2,
  };
  world.dungeons = world.dungeons ?? [];
  world.dungeons.push(portal);

  const members = world.agents.filter((a) => a.alive && a.species === 'human').slice(0, 2);
  const run = startDungeonRun(world, portal, members, rng, { startFloor: 1 });
  assert.ok(run, 'run de masmorra deve iniciar');
  const roomMons = run!.roomMonsters ?? [];
  if (roomMons.length > 0) {
    const m0 = roomMons[0];
    const originalId = m0.id;
    const originalMaxHp = m0.maxHp;
    m0.hp = Math.max(1, m0.maxHp - 3);
    const savedHp = m0.hp;
    m0.attackCooldown = 4.25;

    const ds1 = serializeWorldSave(world, { x: 2400, y: 2400, zoom: 1 });
    const dp1 = parseWorldSaveJson(ds1.json);
    assert.equal(dp1.ok, true);
    if (!dp1.ok) return;
    const loadedRun = (dp1.envelope.world.dungeonRuns ?? []).find((r) => r.id === run!.id)!;
    assert.ok(loadedRun);
    const loadedRoomMon = (loadedRun.roomMonsters ?? []).find((m) => m.id === originalId)!;
    assert.ok(loadedRoomMon, 'roomMonster deve manter o mesmo id');
    assert.equal(loadedRoomMon.hp, savedHp);
    assert.equal(loadedRoomMon.maxHp, originalMaxHp);
    // Contrato diagnóstico: attackCooldown não é serializado em saveManager.ts:697-715
    assert.notEqual(loadedRoomMon.attackCooldown, 4.25);
  }
});
