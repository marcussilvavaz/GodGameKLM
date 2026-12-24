import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldState, stepWorld } from './engine';
import { CHUNK_HEIGHT, CHUNK_WIDTH, isPointInAnyVillageChunk, isPointInWater } from './mapGenerator';
import { MONSTER_CATALOG, stepMonsters } from './monsters';
import { stepAdventurerParties } from './guild';
import { stepRangedKiting, updateHumanDefenseVsGoblins } from './goblins';
import { stepDiplomaticMissions } from './diplomacy';
import { enterUnconsciousState } from './combat';
import { triggerContextualSpeech, updateAgentDialogue } from './dialogue';
import { formCouple, updateSocialLife } from './social';
import type { Agent, Monster, Structure, WorldState } from '../types/world';

function makeRng(seed = 1337): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function makeFourKingdomsWorld(seed = 1337): WorldState {
  return createWorldState(seed, undefined, 'classic', {
    mapSize: '7x7',
    startingMode: 'four_kingdoms',
  });
}

function makeSlime(id: string, x: number, y: number, overrides: Partial<Monster> = {}): Monster {
  const spec = MONSTER_CATALOG.slime;
  return {
    id,
    species: 'slime',
    name: 'Slime',
    isBoss: false,
    dangerTier: spec.dangerTier,
    dungeonId: null,
    homeX: x,
    homeY: y,
    leashRadius: spec.leashRadius,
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
    ...overrides,
  };
}

function makeTestStructure(
  overrides: Partial<Structure> & Pick<Structure, 'id' | 'kind' | 'x' | 'y' | 'villageId'>
): Structure {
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

function findVillageChunkBorder(world: WorldState): {
  insideX: number;
  insideY: number;
  outsideX: number;
  outsideY: number;
  deepInsideX: number;
  deepInsideY: number;
  farOutsideX: number;
  farOutsideY: number;
  villageId: string;
} {
  for (const village of world.villages) {
    const chunkCol = Math.floor(village.centerX / CHUNK_WIDTH);
    const chunkRow = Math.floor(village.centerY / CHUNK_HEIGHT);
    const candidates = [
      {
        ix: (chunkCol + 1) * CHUNK_WIDTH - 10,
        iy: village.centerY,
        dx: 1,
        dy: 0,
      },
      {
        ix: chunkCol * CHUNK_WIDTH + 10,
        iy: village.centerY,
        dx: -1,
        dy: 0,
      },
      {
        ix: village.centerX,
        iy: (chunkRow + 1) * CHUNK_HEIGHT - 10,
        dx: 0,
        dy: 1,
      },
      {
        ix: village.centerX,
        iy: chunkRow * CHUNK_HEIGHT + 10,
        dx: 0,
        dy: -1,
      },
    ];
    for (const c of candidates) {
      const ox = c.ix + c.dx * 150;
      const oy = c.iy + c.dy * 150;
      const fx = c.ix + c.dx * 520;
      const fy = c.iy + c.dy * 520;
      const rx = c.ix - c.dx * 45;
      const ry = c.iy - c.dy * 45;
      if (
        fx > 120 &&
        fx < world.map.width - 120 &&
        fy > 420 &&
        fy < world.map.height - 120 &&
        isPointInAnyVillageChunk(world, c.ix, c.iy, 20) &&
        !isPointInAnyVillageChunk(world, ox, oy, 28) &&
        !isPointInAnyVillageChunk(world, fx, fy, 28) &&
        !isPointInWater(c.ix, c.iy, world.map, 28) &&
        !isPointInWater(ox, oy, world.map, 28) &&
        !isPointInWater(fx, fy, world.map, 28)
      ) {
        return {
          insideX: c.ix,
          insideY: c.iy,
          outsideX: ox,
          outsideY: oy,
          deepInsideX: rx,
          deepInsideY: ry,
          farOutsideX: fx,
          farOutsideY: fy,
          villageId: village.id,
        };
      }
    }
  }
  assert.fail('Nenhuma borda seca de chunk de vila adjacente a chunk livre foi encontrada');
}

test('v0.36.8-fix [1a]: monstro barrado na fronteira de chunk de vila solta aggro, recua para casa e não re-engaja imediatamente', () => {
  const world = makeFourKingdomsWorld(2026);
  const rng = makeRng(11);
  const border = findVillageChunkBorder(world);

  const defender = world.agents.find((a) => a.alive && a.villageId === border.villageId && a.species === 'human');
  assert.ok(defender);
  defender.x = border.deepInsideX;
  defender.y = border.deepInsideY;
  defender.isInsideHouse = false;

  const slime = makeSlime('slime_border_test', border.insideX, border.insideY, {
    homeX: border.outsideX,
    homeY: border.outsideY,
    leashRadius: 480,
    state: 'chasing',
    aggroTargetId: defender.id,
    hp: 10,
    maxHp: 20,
  });
  world.monsters = [slime];

  stepMonsters(world, 0.25, rng, () => {});
  assert.equal(slime.aggroTargetId, null, 'slime deve soltar aggroTargetId ao bater na fronteira da vila');
  assert.equal(slime.state, 'patrolling', 'slime deve recuar em patrolling em vez de congelar em chasing');
  assert.ok(slime.targetPos, 'slime deve definir targetPos de retorno para casa');
  assert.equal(slime.targetPos?.x, slime.homeX);
  assert.equal(slime.targetPos?.y, slime.homeY);

  stepMonsters(world, 0.25, rng, () => {});
  assert.equal(slime.aggroTargetId, null, 'cooldown de recuo deve impedir re-aggro imediato');
  assert.equal(slime.state, 'patrolling');
});

test('v0.36.8-fix [1a]: monstro além do leashRadius solta aggro e recua em vez de travar em chasing', () => {
  const world = makeFourKingdomsWorld(2027);
  const rng = makeRng(22);
  const border = findVillageChunkBorder(world);

  const target = world.agents.find((a) => a.alive && a.villageId === border.villageId && a.species === 'human');
  assert.ok(target);
  target.x = border.outsideX;
  target.y = border.outsideY;
  target.isInsideHouse = false;

  const slime = makeSlime('slime_leash_test', border.outsideX, border.outsideY, {
    homeX: border.farOutsideX,
    homeY: border.farOutsideY,
    leashRadius: 200,
    state: 'chasing',
    aggroTargetId: target.id,
  });
  world.monsters = [slime];

  stepMonsters(world, 0.25, rng, () => {});
  assert.equal(slime.aggroTargetId, null);
  assert.equal(slime.state, 'patrolling');
  assert.equal(slime.targetPos?.x, slime.homeX);
});

test('v0.36.8-fix [1b]: membros de AdventurerParty decrementam combatCooldown em stepAdventurerParties e voltam a atacar o Slime', () => {
  const world = makeFourKingdomsWorld(2028);
  const rng = () => 0.95;
  const orcVillage = world.villages.find((v) => v.race === 'orc') ?? world.villages[0];
  const orcMembers = world.agents
    .filter((a) => a.alive && a.villageId === orcVillage.id && a.species === 'human')
    .slice(0, 3);
  assert.ok(orcMembers.length >= 2);

  world.structures.push(
    makeTestStructure({
      id: 'test_orc_guild',
      kind: 'adventurer_guild',
      x: orcVillage.centerX - 40,
      y: orcVillage.centerY,
      villageId: orcVillage.id,
    })
  );

  const sx = orcVillage.centerX + 260;
  const sy = orcVillage.centerY;
  const slime = makeSlime('slime_party_deadlock', sx, sy, { hp: 20, maxHp: 20 });
  world.monsters = [slime];

  const partyId = 'party_orc_test';
  orcMembers.forEach((m, idx) => {
    m.partyId = partyId;
    m.isInsideHouse = false;
    m.unconscious = false;
    m.x = sx - 32 - idx * 14;
    m.y = sy;
    m.combatCooldown = 1.4;
    m.guildClass = idx === 0 ? 'Cavaleiro' : idx === 1 ? 'Mago' : 'Arqueiro';
    m.needs.energy = idx === 1 ? 0 : 80;
    m.action = 'defending';
    m.actionLabel = 'Enfrentando Slime';
  });

  world.guildQuests = [
    {
      id: 'quest_slime_test',
      kind: 'hunt',
      title: 'Caçar Slime',
      dangerTier: 1,
      villageId: orcVillage.id,
      targetId: slime.id,
      targetX: slime.x,
      targetY: slime.y,
      rewardCoins: 10,
      rewardXp: 15,
      status: 'active',
      createdDay: 1,
      expiresDay: 10,
      assignedPartyId: partyId,
    },
  ];
  world.adventurerParties = [
    {
      id: partyId,
      leaderId: orcMembers[0].id,
      villageId: orcVillage.id,
      questId: 'quest_slime_test',
      memberIds: orcMembers.map((m) => m.id),
      state: 'executing',
      targetX: slime.x,
      targetY: slime.y,
      targetId: slime.id,
      startedDay: 1,
      maxDays: 5,
    },
  ];

  for (let t = 0; t < 11; t++) {
    stepAdventurerParties(world, 0.2, rng);
  }

  assert.ok(
    slime.hp < 20 || slime.state === 'dead',
    `esperava Slime ferido ou morto após cooldown zerar, obtive hp=${slime.hp} state=${slime.state}`
  );
  assert.ok(
    orcMembers.some((m) => (m.combatCooldown ?? 0) < 1.4),
    'combatCooldown dos membros da party precisa decrementar'
  );
});

test('v0.36.8-fix [1b]: defensor comum exausto (energia <= 5) e seguro sai do impasse para descansar e Mago engaja à distância', () => {
  const world = makeFourKingdomsWorld(2029);
  const village = world.villages[0];
  const humans = world.agents.filter((a) => a.alive && a.villageId === village.id && a.species === 'human');
  assert.ok(humans.length >= 2);

  for (const h of humans) {
    h.partyId = null;
    h.diplomaticMission = undefined;
    h.isInsideHouse = true;
  }

  const exhausted = humans[0];
  exhausted.isInsideHouse = false;
  exhausted.x = village.centerX + 80;
  exhausted.y = village.centerY;
  exhausted.needs.energy = 0;
  exhausted.needs.health = 90;
  exhausted.action = 'defending';
  exhausted.guildClass = 'Cavaleiro';

  const mage = humans[1];
  mage.isInsideHouse = false;
  mage.x = village.centerX + 180;
  mage.y = village.centerY;
  mage.needs.energy = 80;
  mage.needs.health = 90;
  mage.guildClass = 'Mago';
  mage.combatCooldown = 0;

  const slime = makeSlime('slime_safe_exhaust', village.centerX + 310, village.centerY, {
    homeX: village.centerX + 420,
    homeY: village.centerY,
    state: 'patrolling',
    aggroTargetId: null,
    hp: 20,
    maxHp: 20,
  });
  exhausted.targetId = slime.id;
  mage.targetId = slime.id;
  world.monsters = [slime];

  world.speed = 1;
  world.elapsedRealSeconds = 10;

  for (let i = 0; i < 6; i++) {
    stepWorld(world, 0.15);
  }

  const exhaustedAction: string = exhausted.action;
  assert.equal(
    exhaustedAction === 'resting' || exhausted.targetId !== slime.id,
    true,
    `defensor com energia 0% em segurança deveria liberar alvo/descansar (action=${exhaustedAction}, targetId=${exhausted.targetId})`
  );
  assert.ok(
    mage.targetId === slime.id || slime.hp < 20 || mage.action === 'defending',
    'mago deve conseguir engajar/atacar à distância sem travar fora de range'
  );
});

test('v0.36.8-fix [1b/diplomacy/goblins]: stepRangedKiting limita kiteDist, updateHumanDefenseVsGoblins e stepDiplomaticMissions decrementam combatCooldown', () => {
  const world = makeFourKingdomsWorld(2030);
  const rng = makeRng(33);
  const v0 = world.villages[0];
  const v1 = world.villages[1];
  assert.ok(v0 && v1);

  const rangedActor = { x: v0.centerX, y: v0.centerY, vx: 0, vy: 0, facing: 1 as const, walkPhase: 0 };
  const attackRange = 80;
  const state = stepRangedKiting(rangedActor, v0.centerX + 65, v0.centerY, attackRange, 0.1, world, {
    kiteDist: 100,
  });
  assert.equal(state, 'hold', 'kiteDist deve ser clampado a attackRange * 0.72');

  const defender = world.agents.find(
    (a) => a.alive && a.villageId === v0.id && a.species === 'human' && a.lifeStage === 'adult'
  ) as Agent;
  assert.ok(defender);
  defender.isInsideHouse = false;
  defender.personality = 'Corajoso';
  defender.guildClass = 'Cavaleiro';
  defender.profession = 'Caçador';
  defender.partyId = null;
  defender.diplomaticMission = undefined;
  defender.x = v0.centerX + 20;
  defender.y = v0.centerY;
  defender.combatCooldown = 1.5;
  defender.action = 'defending';
  const goblin: Agent = {
    ...defender,
    id: 'test_goblin_cd',
    name: 'Goblin Teste',
    species: 'goblin',
    goblinRaidState: 'raiding',
    villageId: '',
    partyId: null,
    diplomaticMission: undefined,
    x: v0.centerX + 55,
    y: v0.centerY,
    hp: 15,
    maxHp: 15,
    combatCooldown: 10,
  };
  defender.targetId = goblin.id;
  world.agents.push(goblin);
  updateHumanDefenseVsGoblins(world, 0.5, rng);
  assert.ok(
    (defender.combatCooldown ?? 0) <= 1.05,
    `expected defender combatCooldown decremented from 1.5 by 0.5, got ${defender.combatCooldown}`
  );

  const envoy = world.agents.find((a) => a.alive && a.villageId === v1.id && a.species === 'human') as Agent;
  assert.ok(envoy);
  envoy.isInsideHouse = false;
  envoy.combatCooldown = 1.6;
  envoy.x = v0.centerX + 200;
  envoy.y = v0.centerY;
  world.diplomacy = {
    ...(world.diplomacy ?? {}),
    [v0.id < v1.id ? `${v0.id}::${v1.id}` : `${v1.id}::${v0.id}`]: {
      villageAId: v0.id < v1.id ? v0.id : v1.id,
      villageBId: v0.id < v1.id ? v1.id : v0.id,
      state: 'war',
      trust: -60,
      warExhaustion: 0,
      truceUntilDay: 0,
      lastStateChangeDay: world.time.totalDays,
      lastSkirmishDay: world.time.totalDays,
    },
  };
  envoy.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: v0.id,
    expiresSec: 120,
    resolved: false,
    arrived: false,
  };
  stepDiplomaticMissions(world, 0.6, rng);
  assert.ok(
    (envoy.combatCooldown ?? 0) <= 1.05,
    `expected envoy combatCooldown decremented from 1.6 by 0.6, got ${envoy.combatCooldown}`
  );
});

test('v0.36.8-fix [2]: agente inconsciente limpa fala, bloqueia falas de fome/saúde e não morre de fome extrema fora de Death Saves', () => {
  const world = makeFourKingdomsWorld(2031);
  const rng = makeRng(44);
  const agent = world.agents.find((a) => a.alive && a.species === 'human');
  assert.ok(agent);

  agent.speech = { text: 'Socorro!', timer: 5, priority: 9 };
  agent.pendingReply = { fromId: 'other', text: 'Aguenta!', triggerAtSec: 20, priority: 7 };

  enterUnconsciousState(agent, world, 'um Slime', 40);
  assert.equal(agent.unconscious, true);
  assert.equal(agent.speech, null, 'enterUnconsciousState deve limpar speech');
  assert.equal(agent.pendingReply, null, 'enterUnconsciousState deve limpar pendingReply');

  triggerContextualSpeech(agent, { kind: 'severe_hunger' }, world, rng);
  assert.equal(agent.speech, null, 'não deve falar de fome enquanto inconsciente');
  triggerContextualSpeech(agent, { kind: 'critical_health' }, world, rng);
  assert.equal(agent.speech, null, 'não deve falar de saúde crítica enquanto inconsciente');
  triggerContextualSpeech(agent, { kind: 'defending' }, world, rng);
  assert.equal(agent.speech, null, 'não deve falar de combate enquanto inconsciente');

  agent.needs.hunger = 100;
  agent.needs.health = 0;
  agent.hp = 0;
  agent.speech = { text: 'A fome está insuportável...', timer: 4, priority: 8 };
  updateAgentDialogue(agent, world, 0.5, rng);
  assert.equal(agent.speech, null, 'updateAgentDialogue deve limpar fala enquanto inconsciente');

  agent.deathSaves = { successes: 3, failures: 0, stable: true, rollTimer: 99 };
  agent.unconsciousTimer = 30;
  world.time.totalDays = 20;
  world.speed = 1;

  for (let i = 0; i < 10; i++) {
    stepWorld(world, 0.25);
  }

  assert.equal(agent.alive, true, 'agente inconsciente e estabilizado NÃO deve morrer de fome extrema');
  const hasStarvationEvent = world.events.some(
    (ev) => ev.type === 'death' && ev.message.includes(agent.name) && ev.message.toLowerCase().includes('fome')
  );
  assert.equal(hasStarvationEvent, false, 'não deve registrar morte por fome extrema enquanto inconsciente');
});

test('v0.36.8-fix [3]: formCouple e updateSocialLife bloqueiam romance em combate ou com inimigo hostil próximo', () => {
  const world = makeFourKingdomsWorld(2032);
  const rng = makeRng(55);
  const village = world.villages.find((v) => v.race === 'orc') ?? world.villages[0];
  const adults = world.agents.filter(
    (a) =>
      a.alive &&
      a.villageId === village.id &&
      a.species === 'human' &&
      a.lifeStage !== 'child' &&
      a.lifeStage !== 'youth'
  );
  const male = adults.find((a) => a.gender === 'male');
  const female = adults.find((a) => a.gender === 'female');
  assert.ok(male && female, 'precisa de um par adulto M/F');

  male.partnerId = null;
  female.partnerId = null;
  male.parents = null;
  female.parents = null;
  male.isInsideHouse = false;
  female.isInsideHouse = false;
  male.unconscious = false;
  female.unconscious = false;
  male.x = village.centerX + 30;
  male.y = village.centerY;
  female.x = village.centerX + 40;
  female.y = village.centerY;
  male.relationships[female.id] = { targetId: female.id, affinity: 80, relation: 'friend' };
  female.relationships[male.id] = { targetId: male.id, affinity: 80, relation: 'friend' };

  for (const act of ['defending', 'fleeing', 'raiding', 'retreating', 'unconscious'] as const) {
    male.action = act;
    female.action = 'wandering';
    world.monsters = [];
    assert.equal(formCouple(male, female, world), false, `formCouple deve bloquear com action=${act}`);
  }

  (male as unknown as { action: string }).action = 'fighting';
  assert.equal(formCouple(male, female, world), false, 'formCouple deve bloquear com action=fighting');

  male.action = 'wandering';
  female.action = 'wandering';
  const nearbySlime = makeSlime('slime_romance_block', male.x + 120, male.y);
  world.monsters = [nearbySlime];
  assert.equal(formCouple(male, female, world), false, 'formCouple deve bloquear com Slime próximo');

  const affinityBefore = male.relationships[female.id].affinity;
  male.action = 'defending';
  female.action = 'defending';
  updateSocialLife(world, 2.0, rng, () => {});
  assert.equal(male.partnerId, null, 'updateSocialLife não deve formar casal durante combate');
  assert.equal(female.partnerId, null, 'updateSocialLife não deve formar casal durante combate');
  assert.equal(
    male.relationships[female.id].affinity,
    affinityBefore,
    'afinidade romântica não deve progredir durante combate com Slime próximo'
  );

  world.monsters = [];
  male.action = 'wandering';
  female.action = 'wandering';
  assert.equal(formCouple(male, female, world), true, 'formCouple deve voltar a permitir união fora de perigo');
});
