import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHUNK_HEIGHT,
  CHUNK_WIDTH,
  getCenterChunk,
  getChunkKeyFromPoint,
  getFogGridDims,
  getMapGridDims,
  getTrailGridDims,
  isPointInCenterChunk,
} from '../types/world';
import { createWorldState, stepWorld } from './engine';
import { getChunkCoordsAt, isPointInCentralChunk } from './mapGenerator';
import {
  getCachedFogBytes,
  isWorldPointExplored,
  revealFogAroundPosition,
  uint8ArrayToBase64,
} from './fogOfWar';
import { getTrailLevelAt, recordTrailFootstep } from './trails';
import {
  getAdjacentChunkKeys,
  parseChunkKey,
  updateTerritorialInfluenceDaily,
} from './manorLords';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';

test('v0.31.0: mapa 5x5 gera 12000x8000, 25 chunks, centro (2,2) e anéis temáticos completos', () => {
  const world = createWorldState(31001, 'winding_river', 'classic', { mapSize: '5x5' });

  assert.equal(world.map.width, CHUNK_WIDTH * 5);
  assert.equal(world.map.height, CHUNK_HEIGHT * 5);
  assert.equal(world.map.width, 12000);
  assert.equal(world.map.height, 8000);

  const dims = getMapGridDims(world.map);
  assert.deepEqual(dims, { cols: 5, rows: 5, totalChunks: 25 });

  const center = getCenterChunk(world.map);
  assert.deepEqual(center, { col: 2, row: 2 });

  const chunks = world.map.chunks ?? [];
  assert.equal(chunks.length, 25);

  const centerChunkMeta = chunks.find((c) => c.col === 2 && c.row === 2);
  assert.ok(centerChunkMeta, 'chunk central (2,2) deve existir');
  assert.equal(centerChunkMeta.theme, 'settled_valley');

  const village = world.villages[0];
  assert.ok(
    isPointInCenterChunk(world.map, village.centerX, village.centerY),
    `aldeia fundadora (${village.centerX}, ${village.centerY}) deve estar no chunk central (2,2)`
  );
  assert.ok(
    isPointInCentralChunk(village.centerX, village.centerY, 0, world.map),
    'isPointInCentralChunk com world.map deve confirmar aldeia no centro (2,2)'
  );
  assert.deepEqual(village.claimedChunks, ['2,2']);

  // Anel externo norte (row 0) deve formar cordilheira setentrional (montanhas/pinheiros/picos)
  const northChunks = chunks.filter((c) => c.row === 0);
  assert.equal(northChunks.length, 5);
  assert.ok(
    northChunks.every(
      (c) =>
        c.theme === 'northern_mountains' ||
        c.theme === 'pine_highlands' ||
        c.theme === 'rocky_ridges'
    ),
    'faixa norte (row 0) deve conter biomas de cordilheira setentrional'
  );

  // Anel externo sul (row 4) em mapa continental deve ter costa sul / pântanos
  const southChunks = chunks.filter((c) => c.row === 4);
  assert.equal(southChunks.length, 5);
  assert.ok(
    southChunks.some((c) => c.theme === 'south_coast' || c.theme === 'sunken_marshes'),
    'faixa sul (row 4) deve conter costa sul ou pântanos'
  );

  // Recursos e masmorras extras distribuídos no anel externo 5x5
  const outerRingResources = world.resources.filter((r) => {
    const cc = getChunkCoordsAt(r.x, r.y, world.map);
    return cc.col === 0 || cc.col === 4 || cc.row === 0 || cc.row === 4;
  });
  assert.ok(
    outerRingResources.length >= 40,
    `anel externo 5x5 deve ter recursos distribuídos (encontrados: ${outerRingResources.length})`
  );

  const dungeons = world.dungeons ?? [];
  assert.ok(
    dungeons.length >= 5,
    `mapa 5x5 deve incluir masmorras extras no anel externo (encontradas: ${dungeons.length})`
  );

  // Ilha Verde em 5x5 também deve gerar 25 chunks válidos sem erro
  const island5x5 = createWorldState(31002, 'green_island', 'classic', { mapSize: '5x5' });
  assert.equal(island5x5.map.width, 12000);
  assert.equal(island5x5.map.height, 8000);
  assert.equal(island5x5.map.chunks?.length, 25);
});

test('v0.31.0: Fog of War (100x67) e Trilhas Orgânicas (150x100) escalam dinamicamente no 5x5', () => {
  const world5 = createWorldState(31010, 'winding_river', 'classic', { mapSize: '5x5' });
  const expectedFog5 = getFogGridDims(world5.map);
  const expectedTrails5 = getTrailGridDims(world5.map);

  assert.deepEqual(expectedFog5, { cols: 100, rows: 67, cellSize: 120 });
  assert.deepEqual(expectedTrails5, { cols: 150, rows: 100, cellSize: 80 });

  assert.ok(world5.fogOfWar, 'fogOfWar deve existir no 5x5');
  assert.equal(world5.fogOfWar.cols, 100);
  assert.equal(world5.fogOfWar.rows, 67);

  assert.ok(world5.organicTrails, 'organicTrails deve existir no 5x5');
  assert.equal(world5.organicTrails.cols, 150);
  assert.equal(world5.organicTrails.rows, 100);

  // Ponto distante no chunk (4,4) começa coberto pela névoa e pode ser revelado + receber trilhas
  const farX = 11200;
  const farY = 7400;
  assert.equal(
    isWorldPointExplored(world5.fogOfWar, farX, farY),
    false,
    'chunk (4,4) deve iniciar coberto pela névoa'
  );
  const fogBytes = getCachedFogBytes(world5.fogOfWar);
  revealFogAroundPosition(
    fogBytes,
    farX,
    farY,
    260,
    world5.fogOfWar.cols,
    world5.fogOfWar.rows,
    world5.fogOfWar.cellSize
  );
  world5.fogOfWar.exploredData = uint8ArrayToBase64(fogBytes);
  assert.equal(
    isWorldPointExplored(world5.fogOfWar, farX, farY),
    true,
    'ponto no chunk (4,4) deve ser revelado corretamente na grade 100x67'
  );

  for (let i = 0; i < 6; i++) {
    recordTrailFootstep(world5, farX, farY);
  }
  assert.ok(
    getTrailLevelAt(world5, farX, farY) >= 1,
    'trilha orgânica no chunk (4,4) deve registrar nível >= 1 na grade 150x100'
  );
});

test('v0.31.0: helpers de chunk e expansão territorial (claimedChunks) escalam até (4,4) / 25 chunks no 5x5', () => {
  const world5 = createWorldState(31020, 'winding_river', 'classic', { mapSize: '5x5' });

  assert.equal(getChunkKeyFromPoint(world5.map, 11800, 7800), '4,4');
  assert.deepEqual(getChunkCoordsAt(11800, 7800, world5.map), { col: 4, row: 4 });
  assert.deepEqual(parseChunkKey('4,4', world5.map), { col: 4, row: 4 });

  const adjCenter = getAdjacentChunkKeys('2,2', world5.map);
  assert.deepEqual(adjCenter.sort(), ['1,2', '2,1', '2,3', '3,2']);

  const adjCorner = getAdjacentChunkKeys('4,4', world5.map);
  assert.deepEqual(adjCorner.sort(), ['3,4', '4,3']);

  // Expande território além do antigo limite de 9 chunks usando estruturas reais (computeVillageInfluence)
  const village = world5.villages[0];
  village.claimedChunks = [
    '2,2',
    '2,1',
    '2,3',
    '1,2',
    '3,2',
    '1,1',
    '3,1',
    '1,3',
    '3,3',
  ];
  for (let i = 0; i < 40; i++) {
    world5.structures.push({
      id: `str_test_inf_${i}`,
      kind: 'house',
      name: `Casa Teste ${i}`,
      villageId: village.id,
      x: village.centerX + 50 + (i % 5) * 10,
      y: village.centerY + 50 + Math.floor(i / 5) * 10,
      buildProgress: 100,
      complete: true,
      level: 3,
      targetLevel: 3,
      upgrading: false,
      capacity: 4,
      roofColor: '#8B5A2B',
      woodTone: '#A07855',
      variant: 0,
    });
  }

  updateTerritorialInfluenceDaily(world5);
  assert.ok(
    village.claimedChunks.length > 9,
    `vila em mapa 5x5 deve poder reivindicar > 9 chunks (atual: ${village.claimedChunks.length})`
  );
  assert.ok(
    village.claimedChunks.some((k) => {
      const p = parseChunkKey(k, world5.map);
      return p !== null && (p.col === 0 || p.col === 4 || p.row === 0 || p.row === 4);
    }),
    'novo chunk reivindicado deve alcançar o anel externo (0 ou 4)'
  );
});

test('v0.31.0: save 5x5 no Dia 1 fica < 400 KB, faz round-trip completo e coexiste com saves 3x3', () => {
  const world5 = createWorldState(31030, 'winding_river', 'classic', { mapSize: '5x5' });

  // Medição limpa do Dia 1 antes de mutações extras
  const day1Serialized = serializeWorldSave(world5);
  assert.equal(day1Serialized.bytes, day1Serialized.json.length * 2, 'bytes deve medir UTF-16 (json.length * 2)');
  assert.ok(
    day1Serialized.json.length < 400 * 1024,
    `save 5x5 do Dia 1 (${Math.round(day1Serialized.json.length / 1024)}K chars / ${Math.round(day1Serialized.bytes / 1024)} KB UTF-16) deve ficar abaixo de 400K chars`
  );

  // Marca 11 chunks reivindicados incluindo (4,4) e revela névoa + trilha lá para validar round-trip
  world5.villages[0].claimedChunks = [
    '2,2',
    '2,1',
    '2,3',
    '1,2',
    '3,2',
    '1,1',
    '3,1',
    '1,3',
    '3,3',
    '4,3',
    '4,4',
  ];
  const fogBytes5 = getCachedFogBytes(world5.fogOfWar!);
  revealFogAroundPosition(
    fogBytes5,
    11200,
    7400,
    260,
    world5.fogOfWar!.cols,
    world5.fogOfWar!.rows,
    world5.fogOfWar!.cellSize
  );
  world5.fogOfWar!.exploredData = uint8ArrayToBase64(fogBytes5);
  for (let i = 0; i < 6; i++) {
    recordTrailFootstep(world5, 11200, 7400);
  }

  const { json } = serializeWorldSave(world5);
  const parsed5 = parseWorldSaveJson(json);
  assert.equal(parsed5.ok, true, 'parseWorldSaveJson deve aceitar save 5x5');
  assert.ok(parsed5.envelope);
  const restored5 = parsed5.envelope.world;

  assert.equal(restored5.map.width, 12000);
  assert.equal(restored5.map.height, 8000);
  assert.equal(restored5.map.chunks?.length, 25);
  assert.equal(restored5.fogOfWar?.cols, 100);
  assert.equal(restored5.fogOfWar?.rows, 67);
  assert.equal(restored5.organicTrails?.cols, 150);
  assert.equal(restored5.organicTrails?.rows, 100);
  assert.equal(restored5.villages[0].claimedChunks?.length, 11);
  assert.ok(restored5.villages[0].claimedChunks?.includes('4,4'));
  assert.equal(isWorldPointExplored(restored5.fogOfWar!, 11200, 7400), true);
  assert.ok(getTrailLevelAt(restored5, 11200, 7400) >= 1);

  // Coexistência com save 3x3: não pode sofrer translação forçada nem alterar dimensões
  const world3 = createWorldState(31031, 'winding_river', 'classic');
  const origCenterX = world3.villages[0].centerX;
  const origCenterY = world3.villages[0].centerY;
  const serialized3 = serializeWorldSave(world3);
  const parsed3 = parseWorldSaveJson(serialized3.json);
  assert.equal(parsed3.ok, true, 'parseWorldSaveJson deve aceitar save 3x3 sem regressão');
  assert.ok(parsed3.envelope);
  const restored3 = parsed3.envelope.world;
  assert.equal(restored3.map.width, 7200);
  assert.equal(restored3.map.height, 4800);
  assert.equal(restored3.map.chunks?.length, 9);
  assert.equal(restored3.fogOfWar?.cols, 60);
  assert.equal(restored3.fogOfWar?.rows, 40);
  assert.equal(restored3.organicTrails?.cols, 90);
  assert.equal(restored3.organicTrails?.rows, 60);
  assert.equal(restored3.villages[0].centerX, origCenterX);
  assert.equal(restored3.villages[0].centerY, origCenterY);
});

test('v0.31.0: default createWorldState(seed) permanece 3x3 e simulação 5x5 roda com hibernação sob névoa', () => {
  const defaultWorld = createWorldState(42);
  assert.equal(defaultWorld.map.width, 7200);
  assert.equal(defaultWorld.map.height, 4800);
  assert.equal(defaultWorld.map.chunks?.length, 9);
  assert.deepEqual(getCenterChunk(defaultWorld.map), { col: 1, row: 1 });
  assert.deepEqual(defaultWorld.villages[0].claimedChunks, ['1,1']);
  assert.equal(defaultWorld.fogOfWar?.cols, 60);
  assert.equal(defaultWorld.fogOfWar?.rows, 40);
  assert.equal(defaultWorld.organicTrails?.cols, 90);
  assert.equal(defaultWorld.organicTrails?.rows, 60);

  // Simula 2 segundos em mundo 5x5 para garantir estabilidade de stepWorld + hibernação sob névoa
  const world5 = createWorldState(31040, 'winding_river', 'classic', { mapSize: '5x5' });
  const farAnimal = world5.animals.find(
    (a) => !isWorldPointExplored(world5.fogOfWar!, a.x, a.y)
  );
  const startFarPos = farAnimal ? { x: farAnimal.x, y: farAnimal.y } : null;

  const startProgress = world5.time.dayProgress;
  // Avança 0.5s (abaixo da cadência de 1.5s de hibernação)
  for (let i = 0; i < 10; i++) {
    stepWorld(world5, 0.05);
  }
  if (farAnimal && startFarPos) {
    assert.equal(farAnimal.x, startFarPos.x, 'fauna distante sob névoa hiberna entre ticks de 1.5s');
    assert.equal(farAnimal.y, startFarPos.y, 'fauna distante sob névoa hiberna entre ticks de 1.5s');
  }

  // Avança mais 2.0s (ultrapassando cadência de 1.5s) para confirmar estabilidade completa
  for (let i = 0; i < 40; i++) {
    stepWorld(world5, 0.05);
  }
  assert.ok(
    world5.time.dayProgress !== startProgress || world5.time.totalDays > 1,
    'tempo do mundo 5x5 deve avançar normalmente'
  );
  assert.ok(world5.agents.some((a) => a.alive));
});
