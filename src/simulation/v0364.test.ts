import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState, isPointInAnyVillageChunk, isPointInWilderness } from './engine';
import {
  MAX_ACTIVE_CLANS,
  adjustClanRelation,
  foundClan,
  getClanCohesion,
  getClanRelationEntry,
  getClanRelationKey,
  getClanRelationLabel,
  pruneClanRelations,
  resolveCoupleClanMerge,
  tryTriggerClanCoupOrExpulsion,
} from './clans';
import { updateClanRivalriesDaily } from './council';
import { evaluateConflictEscalation, handleAgentLoss } from './social';
import { parseWorldSaveJson, sanitizeWorldForSave } from '../storage/saveManager';
import {
  AUTOSAVE_IDB_PTR_KEY,
  clearAutoSaveFromIndexedDB,
  clearIdbPointer,
  hasIdbPointer,
  hasIndexedDb,
  readAutoSaveFromIndexedDB,
  setIdbPointer,
  writeAutoSaveToIndexedDB,
} from '../storage/indexedDbSave';
import type { Agent, Clan, WorldState } from '../types/world';

function makeRng(seed = 2026): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function makeMockStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

function cloneAdult(world: WorldState, template: Agent, id: string, name: string, villageId: string): Agent {
  const copy: Agent = {
    ...structuredClone(template),
    id,
    name,
    villageId,
    alive: true,
    species: 'human',
    lifeStage: 'adult',
    isProtagonist: false,
    partnerId: null,
    parents: null,
    childrenIds: [],
    relationships: {},
    diary: [],
    clanId: null,
    unconscious: false,
    captiveInStructureId: undefined,
    inDungeonId: undefined,
    diplomaticMission: undefined,
  };
  world.agents.push(copy);
  return copy;
}

test('v0.36.4: four_kingdoms decentralization treats all 4 capitals as non-wilderness', () => {
  const world = createWorldState(101, undefined, undefined, {
    mapSize: '7x7',
    startingMode: 'four_kingdoms',
  });
  assert.equal(world.villages.length, 4);
  for (const v of world.villages) {
    assert.equal(
      isPointInWilderness(world, v.centerX, v.centerY),
      false,
      `Capital ${v.name} (${v.race}) should not be wilderness`
    );
    assert.equal(
      isPointInWilderness(world, v.centerX, v.centerY, 480),
      false,
      `Capital ${v.name} (${v.race}) should allow ally stabilization inside 480px`
    );
    assert.equal(
      isPointInAnyVillageChunk(world, v.centerX, v.centerY),
      true,
      `Capital ${v.name} (${v.race}) should count as a village chunk`
    );
  }
  assert.equal(isPointInWilderness(world, 60, 60), true);
  assert.equal(isPointInAnyVillageChunk(world, 60, 60), false);
});

test('v0.36.4: sparse symmetric clanRelations matrix reacts to marriage, conflict, and blood_feud', () => {
  const world = createWorldState(202, undefined, undefined, { mapSize: '3x3' });
  world.time.totalDays = 20;
  const rng = makeRng(202);
  const village = world.villages[0];
  const base = world.agents.find((a) => a.alive && a.species === 'human')!;

  const a1 = cloneAdult(world, base, 'c1_a', 'Aldo', village.id);
  const a2 = cloneAdult(world, base, 'c1_b', 'Berta', village.id);
  const b1 = cloneAdult(world, base, 'c2_a', 'Caio', village.id);
  const b2 = cloneAdult(world, base, 'c2_b', 'Dora', village.id);

  const clanA = foundClan(a1, world, rng, { reason: 'family', initialMembers: [a2] })!;
  const clanB = foundClan(b1, world, rng, { reason: 'family', initialMembers: [b2] })!;
  assert.ok(clanA && clanB);

  // Neutral starts absent (sparse)
  assert.equal(world.clanRelations, undefined);
  assert.equal(getClanRelationLabel(55), 'Aliado');
  assert.equal(getClanRelationLabel(20), 'Cordial');
  assert.equal(getClanRelationLabel(-20), 'Tenso');
  assert.equal(getClanRelationLabel(-50), 'Rival');
  assert.equal(getClanRelationLabel(-80), 'Rixa de Sangue');

  // Marriage strengthens clan relation
  resolveCoupleClanMerge(a2, b2, world);
  const afterMarriage = getClanRelationEntry(world, clanA.id, clanB.id);
  assert.ok(afterMarriage && afterMarriage.score === 18);
  assert.equal(afterMarriage.lastReason, 'marriage');

  // Move b2 back to clanB to test conflict escalation
  b2.clanId = clanB.id;
  a2.partnerId = null;
  b2.partnerId = null;
  a2.relationships[b2.id] = { targetId: b2.id, affinity: -50, relation: 'rival' };
  b2.relationships[a2.id] = { targetId: a2.id, affinity: -50, relation: 'rival' };
  const step = evaluateConflictEscalation(a2, b2, world, undefined, { bypassCooldown: true });
  assert.equal(step, 'brawl');
  assert.equal(getClanRelationEntry(world, clanA.id, clanB.id)?.score, 12);

  // Direct adjustment & syncing to legacy rivalryScore/rivalClanId
  adjustClanRelation(world, clanA.id, clanB.id, -60, 'sabotage');
  assert.equal(getClanRelationEntry(world, clanA.id, clanB.id)?.score, -48);
  updateClanRivalriesDaily(world);
  assert.equal(clanA.rivalClanId, clanB.id);
  assert.ok((clanA.rivalryScore ?? 0) >= 48);

  // Blood feud on death after recent friction
  a2.alive = false;
  a2.relationships[b2.id] = {
    targetId: b2.id,
    affinity: -60,
    relation: 'rival',
    lastFriction: { code: 'brawl', day: world.time.totalDays - 1 },
  };
  handleAgentLoss(a2, world);
  assert.equal(getClanRelationEntry(world, clanA.id, clanB.id)?.score, -58);
  assert.equal(getClanRelationEntry(world, clanA.id, clanB.id)?.lastReason, 'blood_feud');

  // Prune removes neutral & extinct entries cleanly
  adjustClanRelation(world, clanA.id, clanB.id, 58, 'peace');
  assert.equal(world.clanRelations, undefined);

  // Save sanitization clamps and drops invalid/extinct keys
  adjustClanRelation(world, clanA.id, clanB.id, -150, 'duel');
  const extinctClan: Clan = {
    ...structuredClone(clanB),
    id: 'clan_extinct_test',
    extinct: true,
  };
  world.clans.push(extinctClan);
  world.clanRelations![getClanRelationKey(clanA.id, extinctClan.id)] = {
    score: -40,
    lastReason: 'rivalry',
  };
  const sanitized = sanitizeWorldForSave(world);
  assert.equal(sanitized.clanRelations?.[getClanRelationKey(clanA.id, clanB.id)]?.score, -100);
  assert.equal(sanitized.clanRelations?.[getClanRelationKey(clanA.id, extinctClan.id)], undefined);

  const parsed = parseWorldSaveJson(JSON.stringify(sanitized));
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(
      parsed.envelope.world.clanRelations?.[getClanRelationKey(clanA.id, clanB.id)]?.score,
      -100
    );
  }
  clanB.extinct = true;
  pruneClanRelations(world);
  assert.equal(world.clanRelations, undefined);
});

test('v0.36.4: clan coup succeeds even at MAX_ACTIVE_CLANS and isolated dissident is expelled cleanly', () => {
  const world = createWorldState(303, undefined, undefined, { mapSize: '3x3' });
  world.time.totalDays = 25;
  const rng = makeRng(303);
  const village = world.villages[0];
  const base = world.agents.find((a) => a.alive && a.species === 'human')!;

  // Create MAX_ACTIVE_CLANS active clans in the same village
  const created: Clan[] = [];
  for (let i = 0; i < MAX_ACTIVE_CLANS; i++) {
    const leader = cloneAdult(world, base, `lead_${i}`, `Lider${i}`, village.id);
    const clan = foundClan(leader, world, rng, { reason: 'family' })!;
    assert.ok(clan);
    clan.foundedDay = 5;
    created.push(clan);
  }
  const targetClan = created[0];
  const oldLeader = world.agents.find((a) => a.id === targetClan.leaderId)!;
  const challenger = cloneAdult(world, base, 'coup_ch', 'Vitor', village.id);
  const sup1 = cloneAdult(world, base, 'coup_s1', 'Nora', village.id);
  const sup2 = cloneAdult(world, base, 'coup_s2', 'Téo', village.id);
  challenger.clanId = targetClan.id;
  sup1.clanId = targetClan.id;
  sup2.clanId = targetClan.id;

  // Low cohesion + 2 supporters -> coup replaces leader without exceeding MAX_ACTIVE_CLANS
  challenger.relationships[oldLeader.id] = { targetId: oldLeader.id, affinity: -50, relation: 'rival' };
  sup1.relationships[oldLeader.id] = { targetId: oldLeader.id, affinity: -40, relation: 'rival' };
  sup1.relationships[challenger.id] = { targetId: challenger.id, affinity: 35, relation: 'friend' };
  sup2.relationships[oldLeader.id] = { targetId: oldLeader.id, affinity: -35, relation: 'rival' };
  sup2.relationships[challenger.id] = { targetId: challenger.id, affinity: 30, relation: 'friend' };
  assert.ok(getClanCohesion(world, targetClan) < 35);

  const coupOutcome = tryTriggerClanCoupOrExpulsion(world, undefined, true);
  assert.equal(coupOutcome, 'coup');
  assert.equal(targetClan.leaderId, challenger.id);
  assert.equal(world.clans.filter((c) => !c.extinct).length, MAX_ACTIVE_CLANS);

  // Isolated challenger with zero supporters at MAX_ACTIVE_CLANS -> expelled to clanId = null
  const outcast = cloneAdult(world, base, 'outcast_1', 'Rui', village.id);
  outcast.clanId = targetClan.id;
  outcast.relationships[challenger.id] = { targetId: challenger.id, affinity: -75, relation: 'rival' };
  sup1.relationships[challenger.id] = { targetId: challenger.id, affinity: 50, relation: 'friend' };
  sup2.relationships[challenger.id] = { targetId: challenger.id, affinity: 50, relation: 'friend' };
  oldLeader.relationships[challenger.id] = { targetId: challenger.id, affinity: 40, relation: 'friend' };
  sup1.relationships[outcast.id] = { targetId: outcast.id, affinity: 0, relation: 'stranger' };
  sup2.relationships[outcast.id] = { targetId: outcast.id, affinity: 0, relation: 'stranger' };
  oldLeader.relationships[outcast.id] = { targetId: outcast.id, affinity: 0, relation: 'stranger' };

  const expelOutcome = tryTriggerClanCoupOrExpulsion(world, undefined, true);
  assert.equal(expelOutcome, 'expulsion');
  assert.equal(outcast.clanId, null);
});

test('v0.36.4: indexedDbSave helpers fall back silently without indexedDB and manage ptr lifecycle', async () => {
  assert.equal(hasIndexedDb(), false);
  assert.equal(await writeAutoSaveToIndexedDB('{}', '2026-12-22T00:00:00Z'), false);
  assert.equal(await readAutoSaveFromIndexedDB(), null);
  assert.equal(await clearAutoSaveFromIndexedDB(), false);

  const mock = makeMockStorage();
  assert.equal(hasIdbPointer(mock), false);
  setIdbPointer(mock);
  assert.equal(mock.getItem(AUTOSAVE_IDB_PTR_KEY), 'idb');
  assert.equal(hasIdbPointer(mock), true);
  clearIdbPointer(mock);
  assert.equal(hasIdbPointer(mock), false);
});
