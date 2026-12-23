import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldState } from './engine';
import { CHUNK_HEIGHT, CHUNK_WIDTH, isPointInAnyVillageChunk } from './mapGenerator';
import {
  findDryGoblinCampSite,
  findGoblinTentSite,
  resolveAgentVsAgentAttack,
} from './goblins';
import { MONSTER_CATALOG, stepMonsters } from './monsters';
import { evaluateConflictEscalation } from './social';
import { getClanRelationEntry } from './clans';
import { stepAdventurerParties } from './guild';
import {
  parseWorldSaveJson,
  saveWorldToLocalStorage,
  type StorageLike,
} from '../storage/saveManager';
import {
  createSaveEpochGuard,
  writeAutoSaveToIndexedDB,
} from '../storage/indexedDbSave';
import type {
  Agent,
  Animal,
  Clan,
  DungeonSite,
  GoblinCamp,
  Monster,
  Structure,
} from '../types/world';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function makeRng(seed = 42): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function makeFourKingdomsWorld(seed = 1337) {
  return createWorldState(seed, undefined, 'classic', {
    mapSize: '7x7',
    startingMode: 'four_kingdoms',
  });
}

function makeStructure(overrides: Partial<Structure> & Pick<Structure, 'id' | 'kind' | 'x' | 'y' | 'villageId'>): Structure {
  return {
    name: overrides.kind,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#8B5A2B',
    woodTone: '#A67C52',
    variant: 0,
    ...overrides,
  };
}

function makeTestWolf(id: string, x: number, y: number, overrides: Partial<Monster> = {}): Monster {
  const spec = MONSTER_CATALOG.wolf;
  return {
    id,
    species: 'wolf',
    name: 'Lobo Teste',
    isBoss: false,
    dangerTier: 1,
    dungeonId: null,
    homeX: x,
    homeY: y,
    leashRadius: 400,
    x,
    y,
    vx: 0,
    vy: 0,
    facing: 1,
    walkPhase: 0,
    state: 'idle',
    stateTimer: 1,
    targetPos: null,
    aggroTargetId: null,
    stats: { ...spec.stats },
    hp: 20,
    maxHp: 20,
    armorClass: spec.armorClass,
    attackBonus: spec.attackBonus,
    damageDie: spec.damageDie,
    damageBonus: spec.damageBonus,
    attackCooldownMax: spec.attackCooldown,
    combatCooldown: 0,
    attackAnimTimer: 0,
    hitAnimTimer: 0,
    attackCount: 0,
    regenTimer: 0,
    fireSuppressedTimer: 0,
    fadeTimer: 0,
    hunger: 80,
    ...overrides,
  };
}

test('v0.36.5: findDryGoblinCampSite e findGoblinTentSite respeitam todas as capitais em four_kingdoms 7x7', () => {
  const world = makeFourKingdomsWorld(2026);
  assert.ok(world.villages.length >= 4, 'Esperava 4 capitais iniciais');
  const rng = makeRng(77);

  for (let i = 0; i < 6; i++) {
    const site = findDryGoblinCampSite(world, rng);
    assert.ok(site, 'Deve encontrar sítio seco fora das capitais');
    assert.equal(
      isPointInAnyVillageChunk(world, site.x, site.y, 120),
      false,
      'Acampamento goblin não pode nascer dentro/colado a nenhuma capital'
    );
  }

  const elfVillage = world.villages[1];
  const elfChunkCol = Math.floor(elfVillage.centerX / CHUNK_WIDTH);
  const elfChunkRow = Math.floor(elfVillage.centerY / CHUNK_HEIGHT);
  const fakeCamp: GoblinCamp = {
    id: 'gc_test_elf',
    name: 'Acampamento Teste',
    chunkCol: elfChunkCol,
    chunkRow: elfChunkRow,
    biomeTheme: 'whispering_woods',
    centerX: (elfChunkCol + 0.5) * CHUNK_WIDTH,
    centerY: (elfChunkRow + 0.5) * CHUNK_HEIGHT,
    bannerId: 'st_fake_banner',
    food: 0,
    wood: 0,
    plunder: 0,
    foundedDay: 1,
    nextTentNumber: 1,
    state: 'active',
    destroyedDay: null,
    respawnAfterDays: 10,
    lastRaidDay: 0,
    lastSpawnDay: 1,
  };
  const tent = findGoblinTentSite(fakeCamp, world, rng);
  if (tent) {
    assert.equal(
      isPointInAnyVillageChunk(world, tent.x, tent.y, 70),
      false,
      'Tenda goblin não pode invadir chunk de nenhuma capital'
    );
  }
});

test('v0.36.5: captura goblin fora de raid respeita simetricamente chunk de capital não-central', () => {
  const world = makeFourKingdomsWorld(3030);
  world.time.totalDays = 20;
  world.rules = {
    ...world.rules,
    captivityEnabled: true,
    goblinsEnabled: true,
    earlyDeathProtection: true,
  };

  const nonCentral = world.villages[1];
  assert.ok(nonCentral, 'Precisa de vila não-central');

  const sampleHuman = world.agents.find(
    (a) => a.species === 'human' && a.villageId === nonCentral.id
  )!;
  assert.ok(sampleHuman);
  for (let i = 0; i < 6; i++) {
    world.agents.push({
      ...sampleHuman,
      id: `extra_elf_${i}`,
      name: `Aldeão${i}`,
      alive: true,
      relationships: {},
      diary: [],
      equipmentSlots: {},
    });
  }

  world.structures.push(
    makeStructure({
      id: 'cage_test_1',
      kind: 'goblin_cage',
      x: nonCentral.centerX + 2400,
      y: nonCentral.centerY,
      villageId: 'gc_test_cap',
      captiveAgentId: null,
    })
  );

  const defender: Agent = {
    ...sampleHuman,
    id: 'def_elf_woman',
    name: 'Lyra',
    gender: 'female',
    lifeStage: 'adult',
    alive: true,
    x: nonCentral.centerX,
    y: nonCentral.centerY,
    hp: 2,
    maxHp: 20,
    isInsideHouse: false,
    captiveInStructureId: null,
    relationships: {},
    diary: [],
    equipmentSlots: {},
  };
  const attacker: Agent = {
    ...sampleHuman,
    id: 'atk_goblin_scout',
    name: 'Grim',
    species: 'goblin',
    goblinCampId: 'gc_test_cap',
    goblinRole: 'warrior',
    goblinRaidState: 'idle',
    action: 'wandering',
    alive: true,
    x: nonCentral.centerX + 18,
    y: nonCentral.centerY,
    hp: 30,
    maxHp: 30,
    stats: { vig: 10, agi: 10, ast: 6, cor: 8 },
    relationships: {},
    diary: [],
    equipmentSlots: {},
  };
  world.agents.push(defender, attacker);

  resolveAgentVsAgentAttack(attacker, defender, world, () => 0.99);
  assert.equal(
    defender.captiveInStructureId,
    null,
    'Fora de raid, goblin não deve sequestrar adulta dentro de capital élfica/anã/orc'
  );
});

test('v0.36.5: stepMonsters libera aggro de alvo em dungeon e respeita clamp fisico <= 0.25s ao sair da hibernação', () => {
  const world = makeFourKingdomsWorld(4040);
  world.time.totalDays = 20;
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  assert.ok(hero);
  hero.inDungeonId = 'dg_test_subsolo';

  const monsterInDungeonAggro = makeTestWolf('m_aggro_dg', hero.x + 120, hero.y, {
    state: 'chasing',
    aggroTargetId: hero.id,
  });
  world.monsters = [monsterInDungeonAggro];

  stepMonsters(world, 0.1, makeRng(1), () => {});
  assert.equal(
    monsterInDungeonAggro.aggroTargetId,
    null,
    'Monstro deve soltar aggro quando o alvo entrar em uma dungeon'
  );

  // Teste de clamp físico <= 0.25s no modo hibernação (onlyDistantPassive) com dt acumulado ~6.25s
  const farX = Math.max(400, world.map.width - 500);
  const farY = Math.max(600, world.map.height - 500);
  const preyX = farX + 300;
  const preyY = farY;
  const prey: Animal = {
    id: 'prey_far',
    species: 'deer',
    x: preyX,
    y: preyY,
    vx: 0,
    vy: 0,
    facing: 1,
    walkPhase: 0,
    state: 'grazing',
    stateTimer: 5,
    targetPos: null,
    health: 10,
    maxHealth: 10,
    armorClass: 10,
    hasAntlers: false,
    scale: 1,
    coatColor: '#8B6544',
    fadeTimer: 0,
  };
  world.animals = [prey];

  const distantWolf = makeTestWolf('m_distant_clamp', farX, farY, {
    leashRadius: 600,
    state: 'patrolling',
    hunger: 95,
    stateTimer: 10,
    targetPos: { x: farX + 500, y: farY },
  });
  world.monsters = [distantWolf];

  for (const ag of world.agents) {
    if (Math.hypot(ag.x - farX, ag.y - farY) < 1200) {
      ag.x = world.villages[0].centerX;
      ag.y = world.villages[0].centerY;
    }
  }
  if (world.merchantCaravan) {
    world.merchantCaravan.x = world.villages[0].centerX;
    world.merchantCaravan.y = world.villages[0].centerY;
  }

  stepMonsters(world, 6.25, makeRng(2), () => {}, undefined, {
    onlyDistantPassive: true,
  });
  const moved = Math.hypot(distantWolf.x - farX, distantWolf.y - farY);
  // Velocidade do lobo ~70-100 px/s × 0.25s max = <= ~25-32px
  assert.ok(
    moved <= 36,
    `Deslocamento em hibernação deveria respeitar clamp 0.25s, foi ${moved.toFixed(2)}px`
  );
});

test('v0.36.5: exílio aplica -24 em clanRelations e remove exilado de parties e torre', () => {
  const world = createWorldState(5050, undefined, 'classic', {
    mapSize: '5x5',
    startingMode: 'single_village',
  });
  world.time.totalDays = 25;
  const v = world.villages[0];
  const baseHuman = world.agents.find((a) => a.alive && a.species === 'human')!;
  assert.ok(baseHuman);

  for (let i = 0; i < 8; i++) {
    world.agents.push({
      ...baseHuman,
      id: `adult_ex_${i}`,
      name: `Adulto${i}`,
      lifeStage: 'adult',
      alive: true,
      villageId: v.id,
      isProtagonist: false,
      relationships: {},
      diary: [],
      equipmentSlots: {},
    });
  }

  const clanA: Clan = {
    id: 'clan_alpha',
    name: 'Casa Alfa',
    surname: 'Alfa',
    villageId: v.id,
    leaderId: 'duel_winner',
    founderId: 'duel_winner',
    originClanId: null,
    extinct: false,
    crest: { shield: 'heater', symbol: 'flame', primaryColor: '#B84A39', secondaryColor: '#E8D6B3', pattern: 'solid' },
    foundedYear: 1,
    foundedDay: 1,
  };
  const clanB: Clan = {
    id: 'clan_beta',
    name: 'Casa Beta',
    surname: 'Beta',
    villageId: v.id,
    leaderId: 'duel_loser',
    founderId: 'duel_loser',
    originClanId: null,
    extinct: false,
    crest: { shield: 'round', symbol: 'oak', primaryColor: '#3B6E8C', secondaryColor: '#E8D6B3', pattern: 'solid' },
    foundedYear: 1,
    foundedDay: 1,
  };
  world.clans = [clanA, clanB];

  const winner: Agent = {
    ...baseHuman,
    id: 'duel_winner',
    name: 'Vitor',
    lifeStage: 'adult',
    alive: true,
    isProtagonist: false,
    villageId: v.id,
    clanId: clanA.id,
    hp: 90,
    maxHp: 90,
    stats: { vig: 10, agi: 8, ast: 6, cor: 8 },
    relationships: {},
    diary: [],
    equipmentSlots: {},
    personality: 'Ambicioso',
  };
  const loser: Agent = {
    ...baseHuman,
    id: 'duel_loser',
    name: 'Caio',
    lifeStage: 'adult',
    alive: true,
    isProtagonist: false,
    villageId: v.id,
    clanId: clanB.id,
    hp: 10,
    maxHp: 40,
    stats: { vig: 2, agi: 4, ast: 4, cor: 3 },
    relationships: {},
    diary: [],
    equipmentSlots: {},
    personality: 'Ambicioso',
  };
  winner.relationships[loser.id] = {
    targetId: loser.id,
    affinity: -90,
    relation: 'rival',
    lastFriction: { code: 'sabotage', day: 20 },
  };
  loser.relationships[winner.id] = {
    targetId: winner.id,
    affinity: -90,
    relation: 'rival',
    lastFriction: { code: 'sabotage', day: 20 },
  };
  // Mantém um membro sobrevivente na Casa Beta para validar a relação ativa após exílio do líder
  const betaMember = world.agents.find((a) => a.id === 'adult_ex_0');
  if (betaMember) betaMember.clanId = clanB.id;
  world.agents.push(winner, loser);

  world.adventurerParties = [
    {
      id: 'adv_party_1',
      leaderId: winner.id,
      villageId: v.id,
      memberIds: [winner.id, loser.id],
      questId: null,
      state: 'departing',
      targetX: v.centerX,
      targetY: v.centerY,
      startedDay: 25,
      maxDays: 5,
    },
  ];
  world.guildParties = [
    {
      id: 'gp_1',
      name: 'Lâminas do Vale',
      villageId: v.id,
      fame: 0,
      leaderId: loser.id,
      viceLeaderId: winner.id,
      contractorIds: [loser.id],
      activeQuestId: null,
      status: 'idle',
      history: [],
    },
  ];
  world.structures.push(
    makeStructure({
      id: 'wt_test_1',
      kind: 'watchtower_wood',
      x: v.centerX + 300,
      y: v.centerY,
      villageId: v.id,
      assignedWatcherId: loser.id,
    })
  );

  let step = 'none';
  for (let attempt = 0; attempt < 25 && loser.species !== 'bandit'; attempt++) {
    world.time.totalDays = 25 + attempt;
    winner.hp = 90;
    loser.hp = 10;
    winner.relationships[loser.id].affinity = -90;
    loser.relationships[winner.id].affinity = -90;
    step = evaluateConflictEscalation(winner, loser, world, undefined, {
      bypassCooldown: true,
    });
  }

  assert.equal(step, 'exile', 'Deveria ter ocorrido o exílio do perdedor');
  assert.equal(loser.species, 'bandit');
  assert.equal(loser.clanId, null);

  const rel = getClanRelationEntry(world, clanA.id, clanB.id);
  assert.ok(rel, 'Matriz clanRelations deve registrar a relação entre os clãs');
  assert.equal(rel.lastReason, 'exile');
  assert.ok(rel.score <= -24, `Score esperado <= -24 após exílio, obtido ${rel.score}`);

  assert.equal(world.adventurerParties![0].memberIds.includes(loser.id), false);
  assert.equal(world.guildParties![0].contractorIds.includes(loser.id), false);
  assert.equal(world.guildParties![0].leaderId, winner.id);
  assert.equal(world.guildParties![0].viceLeaderId, null);
  const tower = world.structures.find((s) => s.id === 'wt_test_1')!;
  assert.equal(tower.assignedWatcherId, null);
});

test('v0.36.5: clear_dungeon reatribui ou expira contrato quando portal infinito esta ocupado por outro grupo', () => {
  const world = createWorldState(6060, undefined, 'classic', {
    mapSize: '5x5',
    startingMode: 'single_village',
  });
  const v = world.villages[0];
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  assert.ok(hero);
  hero.hp = hero.maxHp;
  hero.unconscious = false;
  hero.x = v.centerX + 500;
  hero.y = v.centerY;

  const occupiedPortal: DungeonSite = {
    id: 'dg_occ_1',
    kind: 'ruins',
    name: 'Fenda Ocupada',
    biomeTheme: 'whispering_woods',
    chunkCol: 1,
    chunkRow: 1,
    dangerTier: 1,
    isBossLair: false,
    guardianSpecies: 'spider',
    guardianCount: 0,
    x: hero.x,
    y: hero.y,
    state: 'active',
    clearedDay: null,
    respawnAfterDays: 10,
    chest: { x: hero.x, y: hero.y, coins: 0, specialItem: null, opened: false },
    theme: 'spider_den',
    isInfinitePortal: true,
    activeRunId: 'run_other_group',
  };
  const freePortal: DungeonSite = {
    ...occupiedPortal,
    id: 'dg_free_2',
    name: 'Cripta Livre',
    theme: 'cursed_crypt',
    x: hero.x + 800,
    y: hero.y,
    activeRunId: null,
  };
  world.dungeons = [occupiedPortal, freePortal];
  world.monsters = [];
  world.dungeonRuns = [
    {
      id: 'run_other_group',
      dungeonId: occupiedPortal.id,
      theme: 'spider_den',
      villageId: v.id,
      guildPartyId: 'gp_other',
      memberIds: ['other_agent'],
      floor: 1,
      startFloor: 1,
      roomIndex: 0,
      totalRooms: 4,
      seed: 1,
      phase: 'combat',
      phaseTimerSec: 0,
      startedDay: 1,
      blockLoot: { coins: 0, materials: {}, rarityBoost: 0 },
      securedLoot: { coins: 0, materials: {}, items: [] },
    },
  ];
  world.guildQuests = [
    {
      id: 'q_clear_1',
      kind: 'clear_dungeon',
      title: 'Purgar Fenda Ocupada',
      dangerTier: 1,
      targetId: occupiedPortal.id,
      targetX: occupiedPortal.x,
      targetY: occupiedPortal.y,
      rewardCoins: 40,
      rewardXp: 30,
      status: 'active',
      assignedPartyId: 'p_second',
      createdDay: 1,
      expiresDay: 20,
      villageId: v.id,
    },
  ];
  world.adventurerParties = [
    {
      id: 'p_second',
      leaderId: hero.id,
      villageId: v.id,
      memberIds: [hero.id],
      questId: 'q_clear_1',
      state: 'executing',
      targetX: occupiedPortal.x,
      targetY: occupiedPortal.y,
      startedDay: 1,
      maxDays: 10,
    },
  ];

  // Caso 1: há portal alternativo livre -> reatribui
  stepAdventurerParties(world, 0.1, makeRng(11));
  assert.equal(world.guildQuests![0].targetId, freePortal.id);
  assert.equal(world.guildQuests![0].status, 'active');

  // Caso 2: não há portal livre -> expira contrato e manda grupo retornar
  world.dungeons = [occupiedPortal];
  world.guildQuests![0].targetId = occupiedPortal.id;
  world.guildQuests![0].targetX = occupiedPortal.x;
  world.guildQuests![0].targetY = occupiedPortal.y;
  stepAdventurerParties(world, 0.1, makeRng(12));
  assert.equal(world.guildQuests![0].status, 'expired');
  assert.equal(world.adventurerParties![0].state, 'returning');
});

test('v0.36.5: saveManager valida VALID_FRICTION_CODES e retorna json sem dupla serialização', () => {
  const world = createWorldState(7070, undefined, 'classic', {
    mapSize: '3x3',
    startingMode: 'single_village',
  });
  const a = world.agents[0];
  const b = world.agents[1];
  a.relationships[b.id] = {
    targetId: b.id,
    affinity: -25,
    relation: 'rival',
    lastFriction: { code: 'sabotage', day: 5 },
  };
  b.relationships[a.id] = {
    targetId: a.id,
    affinity: -25,
    relation: 'rival',
    lastFriction: { code: 'codigo_invalido' as unknown as 'sabotage', day: 5 },
  };

  const storage = createMemoryStorage();
  const saved = saveWorldToLocalStorage(world, null, storage);
  assert.equal(saved.ok, true);
  assert.equal(typeof saved.json, 'string');
  assert.ok((saved.json?.length ?? 0) > 50);

  const parsed = parseWorldSaveJson(saved.json!);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    const pa = parsed.envelope.world.agents.find((x) => x.id === a.id)!;
    const pb = parsed.envelope.world.agents.find((x) => x.id === b.id)!;
    assert.deepEqual(pa.relationships[b.id].lastFriction, { code: 'sabotage', day: 5 });
    assert.equal(
      pb.relationships[a.id].lastFriction,
      undefined,
      'lastFriction.code inválido deve ser descartado na sanitização'
    );
  }
});

test('v0.36.5: createSaveEpochGuard invalida escritas assíncronas obsoletas no IndexedDB', async () => {
  const guard = createSaveEpochGuard();
  const epoch1 = guard.current();
  assert.equal(guard.isCurrent(epoch1), true);

  const epoch2 = guard.invalidate();
  assert.notEqual(epoch1, epoch2);
  assert.equal(guard.isCurrent(epoch1), false);
  assert.equal(guard.isCurrent(epoch2), true);

  const wroteStale = await writeAutoSaveToIndexedDB('{}', new Date().toISOString(), () =>
    guard.isCurrent(epoch1)
  );
  assert.equal(wroteStale, false, 'Escrita com época obsoleta deve abortar imediatamente');
});
