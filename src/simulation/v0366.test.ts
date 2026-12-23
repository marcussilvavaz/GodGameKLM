import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHUNK_HEIGHT,
  CHUNK_WIDTH,
  type Agent,
  type GuildParty,
  type Structure,
  type Village,
  type WorldState,
} from '../types/world';
import { createWorldState, stepWorld } from './engine';
import {
  getOrCreateDiplomaticRelation,
  INTER_VILLAGE_CARAVAN_COOLDOWN_DAYS,
  spawnRacialSettlement,
  stepDiplomaticMissions,
  stepInterVillageCaravans,
} from './diplomacy';
import { clearSquadRuntime, evaluateSquadRuntime } from './squads';
import {
  assignOrRotateWatchtowerGuards,
  buildOutpostShelter,
  canPlaceOutpostShelter,
  checkWatchtowerEarlyDetection,
  findNearestOutpostShelter,
  isNearCompletedOutpost,
  OUTPOST_MIN_DIST_BETWEEN_OUTPOSTS,
} from './settlement6A';
import { evaluateConflictEscalation } from './social';
import {
  findDryPeripheralSpotInChunk,
  tryTriggerNightAmbush,
} from './monsters';
import { findDryBanditCampSite } from './bandits';
import { selectEligibleGoblinRaidVillage } from './goblins';
import { triggerBountifulSeasonEvent } from './worldEvents';
import { foundClan, MAX_ACTIVE_CLANS, tryTriggerClanCoupOrExpulsion } from './clans';
import { createRng } from './mapGenerator';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';
import { createDefaultBag } from './inventory';

function makeHumanAdult(
  world: WorldState,
  id: string,
  villageId: string,
  x: number,
  y: number,
  overrides: Partial<Agent> = {}
): Agent {
  const base = world.agents.find((a) => a.alive && a.species === 'human')!;
  return {
    ...base,
    id,
    name: id,
    species: 'human',
    villageId,
    x,
    y,
    vx: 0,
    vy: 0,
    age: 26,
    lifeStage: 'adult',
    hp: 40,
    maxHp: 40,
    unconscious: false,
    isInsideHouse: false,
    inDungeonId: null,
    captiveInStructureId: null,
    partyId: null,
    clanId: null,
    partnerId: null,
    childrenIds: [],
    isProtagonist: false,
    personality: 'Corajoso',
    needs: { hunger: 20, energy: 85, health: 100 },
    relationships: {},
    diary: [],
    bag: createDefaultBag(),
    action: 'wandering',
    actionTimer: 2,
    targetId: null,
    targetPos: null,
    diplomaticMission: undefined,
    ...overrides,
  };
}

function makeHouse(id: string, villageId: string, x: number, y: number): Structure {
  return {
    id,
    kind: 'house',
    name: `Casa ${id}`,
    villageId,
    x,
    y,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 4,
    roofColor: '#8B5A2B',
    woodTone: '#6B4423',
    variant: 0,
  };
}

function makeTower(id: string, villageId: string, x: number, y: number): Structure {
  return {
    id,
    kind: 'watchtower_wood',
    name: `Torre ${id}`,
    villageId,
    x,
    y,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 1,
    roofColor: '#765638',
    woodTone: '#8C623E',
    variant: 0,
    assignedWatcherId: null,
  };
}

function makeVillage(id: string, name: string, race: Village['race'], x: number, y: number): Village {
  return {
    id,
    name,
    race,
    centerX: x,
    centerY: y,
    food: 50,
    wood: 50,
    pelts: 5,
    materials: {},
    nextHouseNumber: 1,
    foundedYear: 1,
    foundedDay: 1,
    influence: 10,
    claimedChunks: [`${Math.floor(x / CHUNK_WIDTH)},${Math.floor(y / CHUNK_HEIGHT)}`],
  };
}

test('v0.36.6: bidirectional caravans deliver racial goods to Humans (vil_1) and persist direction + UTF-16 bytes', () => {
  const world = createWorldState(36601, undefined, undefined, { mapSize: '3x3' });
  const humanV = world.villages[0];
  humanV.race = 'human';
  humanV.materials = {};
  const elfV = makeVillage('vil_elf_366', 'Bosque de Prata', 'elf', humanV.centerX + 800, humanV.centerY);
  world.villages.push(elfV);

  const rel = getOrCreateDiplomaticRelation(world, humanV.id, elfV.id);
  rel.state = 'trade_pact';
  rel.trust = 40;
  rel.lastCaravanDay = -999;
  world.time.totalDays = 20;

  // 1st dispatch: vil_1 -> vil_elf_366
  stepInterVillageCaravans(world, 0.1);
  assert.equal(world.interVillageCaravans?.length, 1);
  assert.equal(world.interVillageCaravans![0].fromVillageId, humanV.id);
  assert.equal(world.interVillageCaravans![0].toVillageId, elfV.id);
  assert.equal(rel.lastCaravanFromVillageId, humanV.id);

  // Round-trip save checks UTF-16 bytes and lastCaravanFromVillageId
  const saved = serializeWorldSave(world);
  assert.equal(saved.bytes, saved.json.length * 2);
  const parsed = parseWorldSaveJson(saved.json);
  assert.ok(parsed.ok);
  const loadedRel = parsed.envelope.world.diplomacy![`${humanV.id}::${elfV.id}`];
  assert.equal(loadedRel.lastCaravanFromVillageId, humanV.id);

  // Complete first caravan, advance cooldown, 2nd dispatch must reverse: elf -> human!
  world.interVillageCaravans = [];
  world.time.totalDays = 20 + INTER_VILLAGE_CARAVAN_COOLDOWN_DAYS;
  stepInterVillageCaravans(world, 0.1);
  assert.equal(world.interVillageCaravans?.length, 1);
  assert.equal(world.interVillageCaravans![0].fromVillageId, elfV.id);
  assert.equal(world.interVillageCaravans![0].toVillageId, humanV.id);

  // Deliver caravan to Humans and verify elf racial bonus hardwood is credited!
  stepInterVillageCaravans(world, 25);
  assert.ok((humanV.materials?.hardwood ?? 0) >= 2, 'Human capital must receive elf racial hardwood');
});

test('v0.36.6: critical eating suspends lethal drain, ignores war villages, and consumes food from target village', () => {
  const world = createWorldState(36602, undefined, undefined, { mapSize: '3x3' });
  const home = world.villages[0];
  home.food = 0;

  const warV = makeVillage('vil_war_366', 'Hostil', 'orc', home.centerX + 900, home.centerY);
  warV.food = 80;
  const peaceV = makeVillage('vil_peace_366', 'Amiga', 'elf', home.centerX + 950, home.centerY + 80);
  peaceV.food = 50;
  world.villages.push(warV, peaceV);

  const warRel = getOrCreateDiplomaticRelation(world, home.id, warV.id);
  warRel.state = 'war';

  const peaceFire: Structure = {
    id: 'str_peace_fire',
    kind: 'campfire',
    name: 'Fogueira Amiga',
    villageId: peaceV.id,
    x: peaceV.centerX,
    y: peaceV.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#C4603C',
    woodTone: '#8B5A3C',
    variant: 0,
  };
  world.structures.push(peaceFire);

  // Hungry agent standing right between warV and peaceV with 8% health (would die in <2.3s under old -3.6%/s drain)
  const survivor = makeHumanAdult(world, 'ag_starve', home.id, peaceV.centerX + 8, peaceV.centerY, {
    needs: { hunger: 98, energy: 70, health: 8 },
    action: 'eating',
    targetId: peaceFire.id,
    targetPos: { x: peaceV.centerX, y: peaceV.centerY },
  });
  world.agents = [survivor];

  stepWorld(world, 0.2);
  assert.equal(survivor.alive, true, 'Agent eating toward stocked peaceful campfire must not die from starvation drain');
  assert.equal(peaceV.food, 49, 'Food must be deducted from target peaceful village, not empty home village');
  assert.equal(warV.food, 80, 'War village food must never be used');
});

test('v0.36.6: 7x7 war_raid mission scales beyond 110s, renews on arrival, and persists initialCount for morale rout', () => {
  const world = createWorldState(36603, undefined, undefined, {
    mapSize: '7x7',
    startingMode: 'four_kingdoms',
  });
  assert.equal(world.villages.length, 4);
  const elfV = world.villages.find((v) => v.race === 'elf');
  assert.ok(elfV);
  assert.equal(elfV.council?.rulingFocus, 'balanced', 'Elves start balanced to preserve natural cultural friction');

  const vA = world.villages[0];
  const vB = world.villages[world.villages.length - 1];
  // Force huge distance across 7x7 map (~9000px)
  vA.centerX = 1200;
  vA.centerY = 1200;
  vB.centerX = 10200;
  vB.centerY = 1200;
  const rel = getOrCreateDiplomaticRelation(world, vA.id, vB.id);
  rel.state = 'war';
  rel.lastSkirmishDay = -999;
  world.time.totalDays = 20;

  const warriors = Array.from({ length: 6 }, (_, i) =>
    makeHumanAdult(world, `w_${i}`, vA.id, vA.centerX + i * 10, vA.centerY)
  );
  world.agents = warriors;

  stepDiplomaticMissions(world, 0.1, () => 0.5);
  const dispatched = warriors.filter((w) => w.diplomaticMission?.kind === 'war_raid');
  assert.equal(dispatched.length, 4);
  assert.ok(
    dispatched[0].diplomaticMission!.expiresSec > 110 &&
      dispatched[0].diplomaticMission!.expiresSec <= 420,
    `Expected scaled missionSec in (110, 420], got ${dispatched[0].diplomaticMission!.expiresSec}`
  );
  assert.equal(dispatched[0].diplomaticMission!.initialCount, 4);

  // Move survivors near target with almost expired timer -> arrival renewal grants >= 25s
  const squadId = `dip_war_raid::${vA.id}::${vB.id}`;
  clearSquadRuntime(world, squadId);
  for (const w of dispatched) {
    w.x = vB.centerX - 240;
    w.y = vB.centerY;
    w.diplomaticMission!.expiresSec = 5;
  }
  stepDiplomaticMissions(world, 0.1, () => 0.5);
  assert.equal(dispatched[0].diplomaticMission!.arrived, true);
  assert.ok(dispatched[0].diplomaticMission!.expiresSec >= 24);

  // Kill 2 of 4 members -> even though remaining.length === 2, persisted initialCount=4 triggers morale rout!
  dispatched[2].alive = false;
  dispatched[3].alive = false;
  world.elapsedRealSeconds = (world.elapsedRealSeconds ?? 0) + 1.5;
  const remaining = [dispatched[0], dispatched[1]];
  const view = evaluateSquadRuntime({
    world,
    squadId,
    doctrineId: 'human',
    members: remaining,
    initialCount: 2, // intentionally pass shrinking length to verify SquadEntry remembers initialCount=4
    targetX: vB.centerX,
    targetY: vB.centerY,
    minSize: 2,
  });
  assert.ok(view);
  assert.equal(view.routing, true, '2 casualties out of persisted initialCount=4 (50%) must trigger human rout');
});

test('v0.36.6: watchtowers are manned per village and raid alert only shelters local youth', () => {
  const world = createWorldState(36604, undefined, undefined, { mapSize: '5x5' });
  const v1 = world.villages[0];
  const v2 = makeVillage('vil_elf_tower', 'Bosque Vigilante', 'elf', v1.centerX + 3500, v1.centerY);
  world.villages.push(v2);

  const t1a = makeTower('t1a', v1.id, v1.centerX + 180, v1.centerY);
  const t1b = makeTower('t1b', v1.id, v1.centerX - 180, v1.centerY);
  const t2a = makeTower('t2a', v2.id, v2.centerX + 180, v2.centerY);
  world.structures.push(
    t1a,
    t1b,
    t2a,
    makeHouse('h1', v1.id, v1.centerX, v1.centerY + 140),
    makeHouse('h2', v2.id, v2.centerX, v2.centerY + 140)
  );

  const v1Adults = Array.from({ length: 8 }, (_, i) =>
    makeHumanAdult(world, `v1a_${i}`, v1.id, v1.centerX + i * 8, v1.centerY)
  );
  const v2Adults = Array.from({ length: 4 }, (_, i) =>
    makeHumanAdult(world, `v2a_${i}`, v2.id, v2.centerX + i * 8, v2.centerY)
  );
  const v1Child = makeHumanAdult(world, 'c1', v1.id, v1.centerX + 20, v1.centerY + 20, {
    lifeStage: 'child',
    age: 6,
  });
  const v2Child = makeHumanAdult(world, 'c2', v2.id, v2.centerX + 20, v2.centerY + 20, {
    lifeStage: 'child',
    age: 6,
  });
  const raider = makeHumanAdult(world, 'g_raider', 'camp_1', t1a.x + 40, t1a.y, {
    species: 'goblin',
    goblinRaidState: 'raiding',
  });
  world.agents = [...v1Adults, ...v2Adults, v1Child, v2Child, raider];

  assignOrRotateWatchtowerGuards(world);
  assert.ok(t1a.assignedWatcherId, 'v1 tower 1 should be manned');
  assert.ok(t1b.assignedWatcherId, 'v1 tower 2 should be manned');
  assert.ok(t2a.assignedWatcherId, 'v2 tower should ALSO be manned independently of v1 cap');

  world.activeGoblinRaid = {
    id: 'raid_test_366',
    campId: 'camp_1',
    targetVillageId: v1.id,
    raiderIds: [raider.id],
    initialRaiderCount: 1,
    phase: 'marching',
    startedDay: world.time.totalDays,
    alertedVillage: false,
    lootStolen: 0,
  };
  checkWatchtowerEarlyDetection(world);
  assert.equal(v1Child.action, 'resting', 'Child in alerted village must seek shelter');
  assert.equal(v2Child.action, 'wandering', 'Child 3500px away in another kingdom must NOT be interrupted');
});

test('v0.36.6: outposts enforce >=450px spacing, reject any village chunk, and block resting at war-enemy outposts', () => {
  const world = createWorldState(36605, undefined, undefined, { mapSize: '5x5' });
  const v1 = world.villages[0];
  // Place a second capital at chunk (3, 2)
  const v2 = makeVillage('vil_dwarf_366', 'Pico Anão', 'dwarf', 3 * CHUNK_WIDTH + 1200, 2 * CHUNK_HEIGHT + 800);
  world.villages.push(v2);

  // Inside v2's capital chunk (beyond 900px from center) must be rejected
  assert.equal(canPlaceOutpostShelter(world, 3 * CHUNK_WIDTH + 180, 2 * CHUNK_HEIGHT + 180), false);

  // Place outpost at far right edge of chunk (1, 1) — outside village chunk
  const spotA = { x: 1 * CHUNK_WIDTH - 120, y: 3 * CHUNK_HEIGHT + 800 };
  world.map.river = [];
  world.map.lakes = [];
  world.map.decor = [];
  world.map.islandRadii = undefined;
  const oA = buildOutpostShelter(world, spotA.x, spotA.y, v1.id, { complete: true });
  assert.ok(oA, 'First valid outpost should build');

  // Adjacent chunk (1, 3) only ~240px away (< 450px) must be rejected
  assert.ok(OUTPOST_MIN_DIST_BETWEEN_OUTPOSTS >= 450);
  assert.equal(canPlaceOutpostShelter(world, spotA.x + 260, spotA.y), false);

  // Resting at war-enemy outpost must be blocked
  const rel = getOrCreateDiplomaticRelation(world, v1.id, v2.id);
  rel.state = 'war';
  assert.equal(findNearestOutpostShelter(world, oA.x + 20, oA.y, 200, v2.id), null);
  assert.equal(isNearCompletedOutpost(world, oA.x + 20, oA.y, 120, v2.id), false);
  assert.ok(findNearestOutpostShelter(world, oA.x + 20, oA.y, 200, v1.id));
});

test('v0.36.6: exiling a GuildParty leader with no vice dissolves the party without leaving a ghost slot', () => {
  const world = createWorldState(36606, undefined, undefined, { mapSize: '3x3' });
  world.time.totalDays = 25;
  const v = world.villages[0];
  const adults = Array.from({ length: 9 }, (_, i) =>
    makeHumanAdult(world, `ex_${i}`, v.id, v.centerX + i * 6, v.centerY, {
      hp: 60,
      maxHp: 60,
    })
  );
  const winner = adults[0];
  const loser = adults[1];
  winner.stats = { ...winner.stats, vig: 10 };
  loser.stats = { ...loser.stats, vig: 2 };
  loser.guildMember = true;
  winner.relationships[loser.id] = { targetId: loser.id, affinity: -95, relation: 'rival' };
  loser.relationships[winner.id] = { targetId: winner.id, affinity: -95, relation: 'rival' };

  const ghostParty: GuildParty = {
    id: 'gp_exile_test',
    name: 'Companhia do Exílio',
    villageId: v.id,
    fame: 5,
    history: [],
    leaderId: loser.id,
    viceLeaderId: null,
    contractorIds: [],
    activeQuestId: null,
    status: 'idle',
    inDungeonId: null,
    activeDungeonRunId: null,
  };
  world.guildParties = [ghostParty];
  world.agents = adults;

  const step = evaluateConflictEscalation(winner, loser, world, undefined, { bypassCooldown: true });
  assert.equal(step, 'exile');
  assert.equal(loser.species, 'bandit');
  assert.equal(
    (world.guildParties ?? []).some((gp) => gp.leaderId === '' || gp.id === 'gp_exile_test'),
    false,
    'Exiled leader with no vice must dissolve party cleanly instead of leaving leaderId=""'
  );
});

test('v0.36.6: symmetry in monsters, bandits, goblins, worldEvents and calibrated clan coups', () => {
  const world = createWorldState(36607, undefined, undefined, { mapSize: '5x5' });
  world.map.river = [];
  world.map.lakes = [];
  world.map.islandRadii = undefined;
  world.map.tradeRoad = [];
  world.dungeons = [];
  world.goblinCamps = [];
  world.banditCamps = [];

  // Add second kingdom in chunk (3, 1)
  const v2 = makeVillage('vil_orc_366', 'Presa Negra', 'orc', 3 * CHUNK_WIDTH + 1200, 1 * CHUNK_HEIGHT + 800);
  v2.foundedDay = 1;
  const v3 = makeVillage('vil_elf_366', 'Bosque Verde', 'elf', 1 * CHUNK_WIDTH + 1200, 3 * CHUNK_HEIGHT + 800);
  v3.foundedDay = 1;
  const v4 = makeVillage('vil_dw_366', 'Forja Alta', 'dwarf', 3 * CHUNK_WIDTH + 1200, 3 * CHUNK_HEIGHT + 800);
  v4.foundedDay = 1;
  world.villages.push(v2, v3, v4);

  // Monsters must NOT pick dry spots inside secondary capital chunk (3, 1)
  assert.equal(
    findDryPeripheralSpotInChunk(world, 3, 1, 0.5, 0.5, 400, [], createRng(1)),
    null
  );

  // Night ambush must NOT trigger inside secondary capital chunk (3, 1)
  const sleepyOrc = makeHumanAdult(world, 'orc_sleep', v2.id, 3 * CHUNK_WIDTH + 200, 1 * CHUNK_HEIGHT + 200, {
    needs: { hunger: 10, energy: 20, health: 100 },
  });
  world.agents.push(sleepyOrc);
  world.time.totalDays = 20;
  assert.equal(tryTriggerNightAmbush(sleepyOrc, world, () => 0), null);

  // Bandit camp site must never land in any village chunk
  const banditSite = findDryBanditCampSite(world, createRng(77));
  if (banditSite) {
    for (const v of world.villages) {
      const vc = Math.floor(v.centerX / CHUNK_WIDTH);
      const vr = Math.floor(v.centerY / CHUNK_HEIGHT);
      assert.ok(!(banditSite.col === vc && banditSite.row === vr), 'Bandit camp must not spawn inside a capital chunk');
    }
  }

  // Goblin raid treats Day-1 racial capital symmetrically (eligible at Day 10 with 7 pop if closer)
  world.discoveries.shelter = true;
  world.discoveries.tools = true;
  world.time.totalDays = 10;
  const orcPop = Array.from({ length: 7 }, (_, i) =>
    makeHumanAdult(world, `op_${i}`, v2.id, v2.centerX + i * 8, v2.centerY)
  );
  world.agents = orcPop;
  world.structures.push(
    makeHouse('oh1', v2.id, v2.centerX + 90, v2.centerY),
    makeHouse('oh2', v2.id, v2.centerX - 90, v2.centerY)
  );
  const eligible = selectEligibleGoblinRaidVillage(world, {
    id: 'camp_sym',
    name: 'Acampamento Teste',
    chunkCol: 3,
    chunkRow: 1,
    biomeTheme: 'rocky_ridges',
    centerX: v2.centerX + 500,
    centerY: v2.centerY,
    bannerId: null,
    food: 10,
    wood: 10,
    plunder: 0,
    foundedDay: 2,
    nextTentNumber: 1,
    state: 'active',
    destroyedDay: null,
    respawnAfterDays: 20,
    lastRaidDay: -999,
    lastSpawnDay: 2,
  });
  assert.equal(eligible?.id, v2.id, 'Day-1 racial capital with 7 pop and 2 houses must be raid-eligible like humans');

  // Bountiful season must spawn wildlife for ALL 4 kingdoms (no slice(0,3))
  world.animals = [];
  triggerBountifulSeasonEvent(world, () => 0.1);
  assert.equal(world.animals.length, 8, '4 kingdoms should receive 2 migrating animals each (8 total)');
  const nearOrc = world.animals.some((an) => Math.hypot(an.x - v4.centerX, an.y - v4.centerY) < 700);
  assert.ok(nearOrc, '4th kingdom must also receive migrating wildlife');

  // Calibrated clan coup succeeds at affinity -30 & cohesion < 45
  world.time.totalDays = 30;
  const rng = createRng(99);
  const base = makeHumanAdult(world, 'c_lead', v2.id, v2.centerX, v2.centerY);
  const clan = foundClan(base, world, rng, { reason: 'family' })!;
  clan.foundedDay = 5;
  const ch = makeHumanAdult(world, 'c_ch', v2.id, v2.centerX, v2.centerY, { clanId: clan.id });
  const s1 = makeHumanAdult(world, 'c_s1', v2.id, v2.centerX, v2.centerY, { clanId: clan.id });
  const s2 = makeHumanAdult(world, 'c_s2', v2.id, v2.centerX, v2.centerY, { clanId: clan.id });
  ch.relationships[base.id] = { targetId: base.id, affinity: -30, relation: 'rival' };
  s1.relationships[base.id] = { targetId: base.id, affinity: -20, relation: 'stranger' };
  s1.relationships[ch.id] = { targetId: ch.id, affinity: 20, relation: 'stranger' };
  s2.relationships[base.id] = { targetId: base.id, affinity: -20, relation: 'stranger' };
  s2.relationships[ch.id] = { targetId: ch.id, affinity: 20, relation: 'stranger' };
  world.agents = [base, ch, s1, s2];
  assert.ok(MAX_ACTIVE_CLANS >= 4);
  assert.equal(tryTriggerClanCoupOrExpulsion(world, undefined, true), 'coup');
  assert.equal(clan.leaderId, ch.id);

  // Confirm spawnRacialSettlement defaults Elf focus to 'balanced'
  const elfSpawned = spawnRacialSettlement(world, 'elf', { rng: createRng(55) });
  if (elfSpawned) {
    assert.equal(elfSpawned.council?.rulingFocus, 'balanced');
  }
});
