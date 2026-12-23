import test from 'node:test';
import assert from 'node:assert/strict';
import type { DungeonSite } from '../types/world';
import { createWorldState } from './engine';
import {
  castDungeonDivinePower,
  extractDungeonRunSafely,
  getDungeonHighestVisitedFloor,
  getDungeonShortcutStartFloor,
  retreatDungeonRunEarly,
  startDungeonRun,
  stepDungeonRuns,
} from './dungeons';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';

function makeInfinitePortal(x: number, y: number, id = 'dng_portal_3613'): DungeonSite {
  return {
    id,
    kind: 'ruins',
    name: 'Cripta dos Antigos',
    biomeTheme: 'whispering_woods',
    chunkCol: 1,
    chunkRow: 1,
    dangerTier: 2,
    isBossLair: false,
    guardianSpecies: 'skeleton',
    guardianCount: 1,
    x,
    y,
    state: 'active',
    clearedDay: null,
    respawnAfterDays: 10,
    chest: {
      x: x + 16,
      y,
      opened: false,
      coins: 20,
      specialItem: null,
    },
    theme: 'cursed_crypt',
    isInfinitePortal: true,
    activeRunId: null,
  };
}

test('v0.36.13 (1): maior andar visitado atualiza ao entrar, subir (1–4 e 5 antes da sala rest) e recuar, sem marcar Inexplorada', () => {
  const world = createWorldState(361301, 'winding_river', 'classic', { startingMode: 'four_kingdoms' });
  const village = world.villages[0];
  const heroes = world.agents.filter((a) => a.alive && a.species === 'human').slice(0, 2);
  for (const h of heroes) {
    h.lifeStage = 'adult';
    h.age = 24;
    h.hp = 100;
    h.maxHp = 100;
    h.unconscious = false;
  }
  const portal = makeInfinitePortal(village.centerX + 320, village.centerY + 110);
  world.dungeons = [portal];

  assert.equal(getDungeonHighestVisitedFloor(world, 'cursed_crypt', portal), 0);

  const run = startDungeonRun(world, portal, heroes, () => 0.5, { startFloor: 1 })!;
  assert.ok(run);
  assert.equal(world.highestVisitedFloorByTheme?.cursed_crypt, 1);
  assert.equal(portal.deepestReachedFloor, 1);
  assert.equal(getDungeonHighestVisitedFloor(world, 'cursed_crypt', portal), 1);

  // Avança pelos andares 2, 3, 4 e entra no andar 5 (sala inicial, antes da sala rest)
  for (let targetFloor = 2; targetFloor <= 5; targetFloor++) {
    run.roomIndex = run.totalRooms - 1;
    run.roomMonsters = [];
    run.roomEventResolved = true;
    run.phase = 'combat';
    run.phaseTimerSec = 0;
    stepDungeonRuns(world, 0.5, () => 0.5);
    assert.equal(run.floor, targetFloor);
    assert.equal(world.highestVisitedFloorByTheme?.cursed_crypt, targetFloor);
    assert.equal(portal.deepestReachedFloor, targetFloor);
  }

  // Recua no andar 5 antes de alcançar a sala de descanso (rest)
  retreatDungeonRunEarly(world, run, 'exaustão', () => 0.5);
  assert.equal(world.highestVisitedFloorByTheme?.cursed_crypt, 5);
  assert.equal(portal.deepestReachedFloor, 5);
  assert.equal(getDungeonHighestVisitedFloor(world, 'cursed_crypt', portal), 5);
});

test('v0.36.13 (2): recuo, wipe ou extração via Chama de Refúgio não gravam deepestFloorByTheme nem liberam atalho grátis', () => {
  const world = createWorldState(361302, 'winding_river', 'classic', { startingMode: 'four_kingdoms' });
  world.freeFaithMode = true;
  const village = world.villages[0];
  const heroes = world.agents.filter((a) => a.alive && a.species === 'human').slice(0, 3);
  for (const h of heroes) {
    h.lifeStage = 'adult';
    h.age = 25;
    h.hp = 100;
    h.maxHp = 100;
    h.unconscious = false;
  }
  const portal = makeInfinitePortal(village.centerX + 300, village.centerY + 90);
  world.dungeons = [portal];

  // A) Recuo no andar 4 não libera atalho
  const runA = startDungeonRun(world, portal, [heroes[0]], () => 0.5, { startFloor: 4 })!;
  retreatDungeonRunEarly(world, runA, 'ferimentos graves', () => 0.5);
  assert.equal(world.deepestFloorByTheme?.cursed_crypt ?? 0, 0);
  assert.equal(getDungeonShortcutStartFloor(world, 'cursed_crypt'), 1);
  assert.equal(getDungeonHighestVisitedFloor(world, 'cursed_crypt', portal), 4);

  // B) Extração via Chama de Refúgio no andar 5 (antes da sala rest) não grava marco nem libera atalho
  const runB = startDungeonRun(world, portal, [heroes[1]], () => 0.5, { startFloor: 5 })!;
  const castRes = castDungeonDivinePower(world, runB.id, 'refuge_flame');
  assert.equal(castRes.ok, true);
  assert.equal(runB.divineModifiers?.safeRefuge, true);
  extractDungeonRunSafely(world, runB, () => 0.5);
  assert.equal(world.deepestFloorByTheme?.cursed_crypt ?? 0, 0);
  assert.equal(getDungeonShortcutStartFloor(world, 'cursed_crypt'), 1);
  assert.equal(getDungeonHighestVisitedFloor(world, 'cursed_crypt', portal), 5);

  // C) Wipe total no andar 6 também não grava marco nem libera atalho
  const runC = startDungeonRun(world, portal, [heroes[2]], () => 0.5, { startFloor: 6 })!;
  heroes[2].alive = false;
  stepDungeonRuns(world, 0.5, () => 0.5);
  assert.equal(world.deepestFloorByTheme?.cursed_crypt ?? 0, 0);
  assert.equal(getDungeonShortcutStartFloor(world, 'cursed_crypt'), 1);
  assert.equal(getDungeonHighestVisitedFloor(world, 'cursed_crypt', portal), 6);
});

test('v0.36.13 (3): round-trip de save e migração determinística sem consumir RNG', () => {
  const world = createWorldState(361303, 'winding_river', 'classic', { startingMode: 'four_kingdoms' });
  const village = world.villages[0];
  const heroes = world.agents.filter((a) => a.alive && a.species === 'human').slice(0, 2);
  for (const h of heroes) {
    h.lifeStage = 'adult';
    h.age = 26;
    h.hp = 100;
    h.maxHp = 100;
    h.unconscious = false;
  }
  const portal = makeInfinitePortal(village.centerX + 280, village.centerY + 120);
  world.dungeons = [portal];
  world.deepestFloorByTheme = {
    spider_den: 5,
    cursed_crypt: 0,
    volcanic_cavern: 0,
    toxic_pit: 0,
  };
  world.highestVisitedFloorByTheme = {
    spider_den: 7,
    cursed_crypt: 4,
    volcanic_cavern: 0,
    toxic_pit: 0,
  };
  portal.deepestReachedFloor = 4;

  const run = startDungeonRun(world, portal, heroes, () => 0.5, { startFloor: 3 })!;
  assert.ok(run);

  // Round-trip preserva ambos os campos
  const saved = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.envelope.world.highestVisitedFloorByTheme?.spider_den, 7);
  assert.equal(parsed.envelope.world.highestVisitedFloorByTheme?.cursed_crypt, 4);
  assert.equal(parsed.envelope.world.dungeons?.[0].deepestReachedFloor, 4);

  // Migração de save antigo sem highestVisitedFloorByTheme nem deepestReachedFloor (zero RNG)
  const legacyRaw = JSON.parse(saved.json);
  delete legacyRaw.world.highestVisitedFloorByTheme;
  delete legacyRaw.world.dungeons[0].deepestReachedFloor;
  legacyRaw.world.guildParties = [
    {
      id: 'gp_legacy_3613',
      villageId: village.id,
      name: 'Bando Antigo',
      memberIds: [heroes[0].id],
      leaderId: heroes[0].id,
      state: 'idle',
      targetDungeonId: null,
      deepestFloorByTheme: {
        spider_den: 0,
        cursed_crypt: 0,
        volcanic_cavern: 9,
        toxic_pit: 0,
      },
    },
  ];
  const originalMathRandom = Math.random;
  let randomCalls = 0;
  Math.random = () => {
    randomCalls++;
    return 0.5;
  };
  try {
    const legacyParsed = parseWorldSaveJson(JSON.stringify(legacyRaw));
    assert.equal(legacyParsed.ok, true);
    if (!legacyParsed.ok) return;
    const migrated = legacyParsed.envelope.world;
    assert.equal(randomCalls, 0, 'migração de save não pode consumir Math.random');
    assert.equal(migrated.highestVisitedFloorByTheme?.spider_den, 5, 'herda de deepestFloorByTheme');
    assert.equal(migrated.highestVisitedFloorByTheme?.cursed_crypt, 3, 'herda de dungeonRuns ativa');
    assert.equal(
      migrated.highestVisitedFloorByTheme?.volcanic_cavern,
      9,
      'herda de guildParties.deepestFloorByTheme'
    );
    assert.equal(migrated.dungeons?.[0].deepestReachedFloor, 3, 'atualiza portal infinito pela run ativa');
    assert.equal(migrated.deepestFloorByTheme?.cursed_crypt ?? 0, 0, 'não promove atalho na migração');
    assert.equal(getDungeonShortcutStartFloor(migrated, 'cursed_crypt'), 1);
  } finally {
    Math.random = originalMathRandom;
  }
});
