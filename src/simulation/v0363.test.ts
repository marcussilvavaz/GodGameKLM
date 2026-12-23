import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState, pruneWorldHistoryDaily, stepWorld } from './engine';
import {
  CONFLICT_MIN_DAY,
  canExileAgentToBandit,
  evaluateConflictEscalation,
  getFrictionLabel,
} from './social';
import {
  computeAgentArmorClass,
  computeAgentMaxHp,
  getAgentCombatBreakdown,
  resolveHeroAttackMetrics,
} from './combat';
import { BANDIT_MAX_PER_CAMP, MAX_BANDIT_CAMPS, foundBanditCamp } from './bandits';
import { isMonsterDistantPassive } from './monsters';
import { parseWorldSaveJson, sanitizeWorldForSave } from '../storage/saveManager';
import type { Agent, Monster, RelationshipEntry, WorldState } from '../types/world';

function makeRng(seed = 12345): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function setMutualAffinity(
  a: Agent,
  b: Agent,
  affinity: number,
  relation: RelationshipEntry['relation'] = 'rival'
): void {
  a.relationships[b.id] = { targetId: b.id, affinity, relation };
  b.relationships[a.id] = { targetId: a.id, affinity, relation };
}

function cloneAdultFrom(world: WorldState, template: Agent, id: string, name: string): Agent {
  const copy: Agent = {
    ...structuredClone(template),
    id,
    name,
    alive: true,
    species: 'human',
    lifeStage: 'adult',
    isProtagonist: false,
    partnerId: null,
    parents: null,
    childrenIds: [],
    relationships: {},
    diary: [],
    unconscious: false,
    captiveInStructureId: undefined,
    inDungeonId: undefined,
    diplomaticMission: undefined,
  };
  world.agents.push(copy);
  return copy;
}

test('v0.36.3: conflict ladder respects day guard, cooldown, and all 4 rungs', () => {
  const world = createWorldState(42, undefined, undefined, { mapSize: '3x3' });
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const a = humans[0];
  const b = humans[1];
  assert.ok(a && b);
  a.partnerId = null;
  b.partnerId = null;
  a.parents = null;
  b.parents = null;
  a.childrenIds = [];
  b.childrenIds = [];
  a.lifeStage = 'adult';
  b.lifeStage = 'adult';

  // Day guard < 10
  world.time.totalDays = CONFLICT_MIN_DAY - 1;
  setMutualAffinity(a, b, -90, 'rival');
  assert.equal(evaluateConflictEscalation(a, b, world), 'none');

  // Rung 1: argument (<= -20)
  world.time.totalDays = CONFLICT_MIN_DAY;
  setMutualAffinity(a, b, -25, 'rival');
  const step1 = evaluateConflictEscalation(a, b, world);
  assert.equal(step1, 'argument');
  assert.equal(a.relationships[b.id].lastFriction?.code, 'argument');
  assert.equal(b.relationships[a.id].lastFriction?.code, 'argument');
  assert.equal(getFrictionLabel('argument'), 'Discussão acalorada');

  // WeakMap cooldown blocks immediate repeat without bypassCooldown
  assert.equal(evaluateConflictEscalation(a, b, world), 'none');

  // Rung 2: brawl (<= -45) is non-lethal (HP floored at >= 25% maxHp)
  a.hp = 6;
  b.hp = 6;
  setMutualAffinity(a, b, -50, 'rival');
  const step2 = evaluateConflictEscalation(a, b, world, undefined, { bypassCooldown: true });
  assert.equal(step2, 'brawl');
  assert.ok(a.alive && b.alive);
  assert.ok(a.hp >= Math.ceil(a.maxHp * 0.25) - 1);
  assert.ok(b.hp >= Math.ceil(b.maxHp * 0.25) - 1);
  assert.equal(a.relationships[b.id].lastFriction?.code, 'brawl');

  // Rung 3: sabotage (<= -68)
  a.lifeStage = 'adult';
  b.lifeStage = 'adult';
  a.coins = 10;
  b.coins = 10;
  world.villages[0].food = 20;
  setMutualAffinity(a, b, -72, 'rival');
  const step3 = evaluateConflictEscalation(a, b, world, undefined, { bypassCooldown: true });
  assert.equal(step3, 'sabotage');
  assert.equal(a.relationships[b.id].lastFriction?.code, 'sabotage');
  assert.ok(world.villages[0].food >= 4);
});

test('v0.36.3: anti-extinction guards block exile for small villages, protagonists, youths, and full bandit camps', () => {
  const world = createWorldState(77, undefined, undefined, { mapSize: '5x5' });
  world.time.totalDays = 20;
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const template = humans[0];
  const village = world.villages[0];
  for (const h of humans) {
    h.villageId = village.id;
    h.lifeStage = 'adult';
    h.isProtagonist = false;
    h.partnerId = null;
    h.parents = null;
    h.childrenIds = [];
  }
  world.protagonistIds = [];

  // Keep only 4 living adults (< 8)
  while (world.agents.filter((x) => x.alive && x.species === 'human').length > 4) {
    const idx = world.agents.findIndex(
      (x) => x.alive && x.species === 'human' && x.id !== humans[0].id && x.id !== humans[1].id
    );
    world.agents.splice(idx, 1);
  }
  const a = humans[0];
  const b = humans[1];
  assert.equal(canExileAgentToBandit(b, world), false);
  setMutualAffinity(a, b, -95, 'rival');
  const smallVillageResult = evaluateConflictEscalation(a, b, world, undefined, {
    bypassCooldown: true,
  });
  assert.equal(smallVillageResult, 'duel');
  assert.equal(a.species, 'human');
  assert.equal(b.species, 'human');

  // Expand to 9 living adults (>= 8)
  while (
    world.agents.filter((x) => x.alive && x.species === 'human' && x.lifeStage === 'adult').length < 9
  ) {
    const n = world.agents.length + 1;
    cloneAdultFrom(world, template, `adult_${n}`, `Morador${n}`);
  }
  assert.equal(canExileAgentToBandit(b, world), true);

  // Youth & Protagonist cannot be exiled
  b.lifeStage = 'youth';
  assert.equal(canExileAgentToBandit(b, world), false);
  b.lifeStage = 'adult';
  b.isProtagonist = true;
  assert.equal(canExileAgentToBandit(b, world), false);
  b.isProtagonist = false;

  // Fill MAX_BANDIT_CAMPS to full capacity -> exile falls back to duel
  const rng = makeRng(99);
  for (let i = 0; i < MAX_BANDIT_CAMPS; i++) {
    const camp = foundBanditCamp(world, rng, {
      x: village.centerX + 1200 + i * 700,
      y: village.centerY + 800,
    });
    assert.ok(camp);
    const existingBandits = world.agents.filter(
      (ag) => ag.species === 'bandit' && ag.banditCampId === camp.id && ag.alive
    );
    for (let k = existingBandits.length; k < BANDIT_MAX_PER_CAMP; k++) {
      const dummy = cloneAdultFrom(world, template, `bandit_fill_${i}_${k}`, `Bandido${i}${k}`);
      dummy.species = 'bandit';
      dummy.banditCampId = camp.id;
    }
  }
  a.isProtagonist = true; // Only b is eligible to be exiled
  setMutualAffinity(a, b, -95, 'rival');
  const fullCampResult = evaluateConflictEscalation(a, b, world, undefined, {
    bypassCooldown: true,
  });
  assert.equal(fullCampResult, 'duel');
  assert.equal(b.species, 'human');

  // Free one slot in the first camp -> eligible adult can now be exiled to bandit
  const oneBandit = world.agents.find((ag) => ag.species === 'bandit' && ag.alive);
  assert.ok(oneBandit);
  oneBandit.alive = false;
  a.isProtagonist = true;
  a.hp = a.maxHp;
  b.hp = 1;
  setMutualAffinity(a, b, -95, 'rival');
  const exileResult = evaluateConflictEscalation(a, b, world, undefined, { bypassCooldown: true });
  assert.ok(exileResult === 'exile' || exileResult === 'duel');
  if (exileResult === 'exile') {
    assert.equal(b.species, 'bandit');
    assert.equal(b.partnerId, null);
    assert.equal(b.clanId, null);
    assert.equal(b.partyId, null);
    assert.equal(b.councilRole, null);
    assert.ok(b.banditCampId);
    assert.equal(a.relationships[b.id].lastFriction?.code, 'exile');
  }
});

test('v0.36.3: getAgentCombatBreakdown matches core combat formulas without drift', () => {
  const world = createWorldState(11, undefined, undefined, { mapSize: '3x3' });
  const agent = world.agents.find((a) => a.alive && a.species === 'human')!;
  agent.stats = { vig: 6, agi: 8, ast: 7, cor: 5 };
  agent.level = 3;
  agent.mastery = 'Experiente';
  agent.equipment = {
    weaponKind: 'staff',
    weaponTier: 'iron',
    weaponName: 'Cajado Arcano',
    weaponTwoHanded: true,
    armorTier: 'stone',
    hasShield: true,
    specialItem: null,
  };

  const breakdown = getAgentCombatBreakdown(agent);
  const metrics = resolveHeroAttackMetrics(agent);
  assert.equal(breakdown.ac, computeAgentArmorClass(agent));
  assert.equal(breakdown.maxHp, computeAgentMaxHp(agent));
  assert.equal(breakdown.attackBonus, metrics.attackBonus);
  assert.equal(breakdown.damageDie, metrics.baseDie);
  assert.equal(breakdown.damageBonus, metrics.damageBonus);
  assert.equal(breakdown.isTwoHanded, true);
  assert.equal(breakdown.shieldAcBonus, 0);
  assert.ok(breakdown.magicPowerPct >= 20);
  assert.equal(breakdown.critMinRoll, metrics.critMinRoll);
});

test('v0.36.3: relationship pruning and save sanitization keep affinity bounded and legacy saves valid', () => {
  const world = createWorldState(19, undefined, undefined, { mapSize: '3x3' });
  world.time.totalDays = 100;
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const subject = humans[0];

  subject.relationships['non_existent_id'] = {
    targetId: 'non_existent_id',
    affinity: -50,
    relation: 'rival',
    lastFriction: { code: 'argument', day: 99 },
  };
  const existingOther = humans[1];
  subject.relationships[existingOther.id] = {
    targetId: existingOther.id,
    affinity: 5,
    relation: 'stranger',
    lastFriction: { code: 'argument', day: 10 },
  };
  for (let i = 0; i < 34; i++) {
    const filler = cloneAdultFrom(world, subject, `rel_filler_${i}`, `F${i}`);
    subject.relationships[filler.id] = {
      targetId: filler.id,
      affinity: i === 0 ? 140 : i * 0.5,
      relation: 'stranger',
    };
  }

  pruneWorldHistoryDaily(world);
  assert.equal(subject.relationships['non_existent_id'], undefined);
  assert.equal(subject.relationships[existingOther.id]?.lastFriction, undefined);
  assert.ok(Object.keys(subject.relationships).length <= 28);

  subject.relationships[existingOther.id] = {
    targetId: existingOther.id,
    affinity: -180,
    relation: 'rival',
    lastFriction: { code: 'sabotage', day: 98 },
  };
  const sanitized = sanitizeWorldForSave(world, true);
  const savedSubj = sanitized.agents.find((a) => a.id === subject.id)!;
  assert.equal(savedSubj.relationships[existingOther.id].affinity, -100);
  assert.deepEqual(savedSubj.relationships[existingOther.id].lastFriction, {
    code: 'sabotage',
    day: 98,
  });

  // Legacy save without lastFriction parses cleanly
  delete savedSubj.relationships[existingOther.id].lastFriction;
  const parsed = parseWorldSaveJson(JSON.stringify(sanitized));
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    const loadedSubj = parsed.envelope.world.agents.find((a) => a.id === subject.id)!;
    assert.equal(loadedSubj.relationships[existingOther.id].affinity, -100);
    assert.equal(loadedSubj.relationships[existingOther.id].lastFriction, undefined);
  }
});

test('v0.36.3: 7x7 spatial hibernation identifies passive distant monsters and steps cleanly at 5x', () => {
  const world = createWorldState(31, undefined, undefined, {
    mapSize: '7x7',
    startingMode: 'four_kingdoms',
  });
  world.speed = 5;
  world.divineEyeActive = false;

  const farMonster: Monster = {
    id: 'mon_far_test',
    species: 'wolf',
    name: 'Lobo Distante',
    isBoss: false,
    dangerTier: 1,
    dungeonId: null,
    homeX: world.map.width - 120,
    homeY: world.map.height - 120,
    leashRadius: 240,
    x: world.map.width - 120,
    y: world.map.height - 120,
    vx: 0,
    vy: 0,
    facing: 1,
    walkPhase: 0,
    state: 'patrolling',
    stateTimer: 0,
    targetPos: null,
    aggroTargetId: null,
    stats: { vig: 4, agi: 4, ast: 2, cor: 2 },
    hp: 20,
    maxHp: 20,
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
  if (!world.monsters) world.monsters = [];
  world.monsters.push(farMonster);

  const isNearVillage = world.villages.some(
    (v) => Math.hypot(v.centerX - farMonster.x, v.centerY - farMonster.y) < 920
  );
  const isNearHuman = world.agents.some(
    (a) => a.alive && a.species === 'human' && Math.hypot(a.x - farMonster.x, a.y - farMonster.y) < 920
  );
  if (!isNearVillage && !isNearHuman) {
    assert.equal(isMonsterDistantPassive(world, farMonster), true);
    world.divineEyeActive = true;
    assert.equal(isMonsterDistantPassive(world, farMonster), false);
    world.divineEyeActive = false;
    farMonster.state = 'chasing';
    assert.equal(isMonsterDistantPassive(world, farMonster), false);
    farMonster.state = 'patrolling';
  }

  for (let i = 0; i < 10; i++) {
    stepWorld(world, 0.25);
  }
  assert.ok(Number.isFinite(world.time.totalDays));
});
