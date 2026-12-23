import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canPlaceOutpostShelter,
  buildOutpostShelter,
  tryEstablishOutpostOnExpedition,
  isRuinOrMonumentDecor,
  OUTPOST_MIN_CLEARANCE_FROM_POIS,
  OUTPOST_MIN_DIST_BETWEEN_OUTPOSTS,
} from './settlement6A';
import { createWorldState } from './engine';
import { CHUNK_WIDTH, CHUNK_HEIGHT, type Agent, type DungeonSite, type LostGodStatue } from '../types/world';

test('v0.36.10c: isRuinOrMonumentDecor correctly identifies ruins and monuments', () => {
  assert.equal(isRuinOrMonumentDecor('ruins_pillar'), true);
  assert.equal(isRuinOrMonumentDecor('ruins_flagstone'), true);
  assert.equal(isRuinOrMonumentDecor('ancient_waystone'), true);
  assert.equal(isRuinOrMonumentDecor('broken_statue'), true);
  assert.equal(isRuinOrMonumentDecor('bone_pile_camp'), true);
  assert.equal(isRuinOrMonumentDecor('flower'), false);
  assert.equal(isRuinOrMonumentDecor('tuft'), false);
  assert.equal(isRuinOrMonumentDecor('mushroom'), false);
  assert.equal(isRuinOrMonumentDecor('rock'), false);
});

test('v0.36.10c: outpost shelter enforces >= 140px clearance from ruins/monuments, dungeons and statues while maintaining >= 450px spacing', () => {
  const world = createWorldState(36605, undefined, undefined, { mapSize: '5x5' });
  const village = world.villages[0];

  // Reset obstacles for isolated geometric tests
  world.map.river = [];
  world.map.lakes = [];
  world.map.decor = [];
  world.dungeons = [];
  world.lostGodStatues = [];
  world.structures = [];

  // Constants verification
  assert.equal(OUTPOST_MIN_CLEARANCE_FROM_POIS, 140);
  assert.equal(OUTPOST_MIN_DIST_BETWEEN_OUTPOSTS, 450);

  // Spot far from village center in a valid peripheral chunk
  const baseTestX = 1 * CHUNK_WIDTH - 200;
  const baseTestY = 3 * CHUNK_HEIGHT + 800;

  // Base point is initially valid
  assert.equal(canPlaceOutpostShelter(world, baseTestX, baseTestY), true);

  // 1. Clearance from Dungeon entrance
  const mockDungeon: DungeonSite = {
    id: 'dung_test_1',
    kind: 'ruins',
    name: 'Ruínas Antigas de Teste',
    biomeTheme: 'whispering_woods',
    chunkCol: 0,
    chunkRow: 3,
    dangerTier: 1,
    isBossLair: false,
    guardianSpecies: 'skeleton',
    guardianCount: 2,
    x: baseTestX + 100,
    y: baseTestY,
    state: 'active',
    clearedDay: null,
    respawnAfterDays: 5,
    chest: { x: baseTestX + 400, y: baseTestY + 400, coins: 50, specialItem: null, opened: false },
  };
  world.dungeons.push(mockDungeon);

  // Within 100px of entrance (< 140px) => must be rejected
  assert.equal(canPlaceOutpostShelter(world, baseTestX, baseTestY), false);

  // Move dungeon away
  mockDungeon.x = baseTestX + 300;
  assert.equal(canPlaceOutpostShelter(world, baseTestX, baseTestY), true);

  // 2. Clearance from Dungeon fixed chest
  mockDungeon.chest.x = baseTestX + 80;
  mockDungeon.chest.y = baseTestY;
  // Within 80px of chest (< 140px) => must be rejected
  assert.equal(canPlaceOutpostShelter(world, baseTestX, baseTestY), false);

  // Move chest far away
  mockDungeon.chest.x = baseTestX + 600;
  mockDungeon.chest.y = baseTestY + 600;
  assert.equal(canPlaceOutpostShelter(world, baseTestX, baseTestY), true);

  // 3. Clearance from Lost God Statue
  const mockStatue: LostGodStatue = {
    id: 'statue_test_flame',
    aspect: 'flame',
    name: 'Estátua da Chama',
    x: baseTestX + 110,
    y: baseTestY,
    discoveredByVillageIds: [],
  };
  world.lostGodStatues.push(mockStatue);

  // Within 110px of statue (< 140px) => must be rejected
  assert.equal(canPlaceOutpostShelter(world, baseTestX, baseTestY), false);

  // Move statue to >= 140px (145px) => valid
  mockStatue.x = baseTestX + 145;
  assert.equal(canPlaceOutpostShelter(world, baseTestX, baseTestY), true);

  // 4. Clearance from Terrain Ruins / Monuments (decor)
  world.map.decor.push({
    x: baseTestX + 90,
    y: baseTestY,
    kind: 'ruins_pillar',
    color: '#8E8A7E',
    scale: 1,
  });
  // Within 90px of ruins_pillar (< 140px) => rejected
  assert.equal(canPlaceOutpostShelter(world, baseTestX, baseTestY), false);

  // Replace with ruins_flagstone
  world.map.decor[0].kind = 'ruins_flagstone';
  assert.equal(canPlaceOutpostShelter(world, baseTestX, baseTestY), false);

  // Replace with ancient_waystone
  world.map.decor[0].kind = 'ancient_waystone';
  assert.equal(canPlaceOutpostShelter(world, baseTestX, baseTestY), false);

  // Replace with broken_statue
  world.map.decor[0].kind = 'broken_statue';
  assert.equal(canPlaceOutpostShelter(world, baseTestX, baseTestY), false);

  // Non-ruin decor (e.g. flower) does NOT trigger the 140px POI clearance rule
  world.map.decor[0].kind = 'flower';
  assert.equal(canPlaceOutpostShelter(world, baseTestX, baseTestY), true);

  // 5. Build first outpost and verify existing >= 450px spacing between outposts
  const oA = buildOutpostShelter(world, baseTestX, baseTestY, village.id, { complete: true });
  assert.ok(oA, 'First outpost should build successfully');

  // Second outpost at distance 260px (< 450px) must be rejected
  assert.equal(canPlaceOutpostShelter(world, baseTestX + 260, baseTestY), false);
  assert.equal(canPlaceOutpostShelter(world, baseTestX, baseTestY + 300), false);
});

test('v0.36.10c: tryEstablishOutpostOnExpedition finds valid spot when explorer is near a ruin', () => {
  const world = createWorldState(36605, undefined, undefined, { mapSize: '5x5' });
  const village = world.villages[0];
  world.time.totalDays = 15;
  village.wood = 50;

  world.map.river = [];
  world.map.lakes = [];
  world.map.decor = [];
  world.dungeons = [];
  world.lostGodStatues = [];
  world.structures = [];

  const explorerX = 1 * CHUNK_WIDTH - 200;
  const explorerY = 3 * CHUNK_HEIGHT + 800;

  // Ruin pillar right next to the explorer (60px away)
  world.map.decor.push({
    x: explorerX + 60,
    y: explorerY,
    kind: 'ruins_pillar',
    color: '#8E8A7E',
    scale: 1,
  });

  const explorerAgent: Agent = {
    id: 'exp_agt_1',
    name: 'Bardo Explorador',
    species: 'human',
    gender: 'male',
    race: 'human',
    villageId: village.id,
    x: explorerX,
    y: explorerY,
    alive: true,
    action: 'scouting',
    actionLabel: 'Explorando periferia',
    profession: 'Sobrevivente',
    health: 100,
    maxHp: 100,
    energy: 100,
    hunger: 0,
    coins: 10,
    age: 25,
    equipment: 'none',
    facing: 1,
    bag: { food: 0, wood: 0, stone: 0, travelRations: 2 },
  } as unknown as Agent;

  // Explorer at (explorerX, explorerY) cannot place directly on top of the 60px ruin
  assert.equal(canPlaceOutpostShelter(world, explorerX, explorerY), false);

  // tryEstablishOutpostOnExpedition should probe candidate offsets and successfully place outpost >= 140px away
  const outpost = tryEstablishOutpostOnExpedition(world, explorerAgent);
  assert.ok(outpost, 'Expedition should successfully establish outpost on valid nearby clearance');

  // Verify distance from the ruin pillar is >= 140px
  const distToRuin = Math.hypot(outpost.x - (explorerX + 60), outpost.y - explorerY);
  assert.ok(
    distToRuin >= OUTPOST_MIN_CLEARANCE_FROM_POIS,
    `Outpost distance to ruin pillar (${distToRuin.toFixed(1)}px) must be >= ${OUTPOST_MIN_CLEARANCE_FROM_POIS}px`
  );
});
