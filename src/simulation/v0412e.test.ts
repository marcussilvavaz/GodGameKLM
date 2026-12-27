import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import {
  CHUNK_HEIGHT,
  CHUNK_WIDTH,
  MOUNTAIN_BAND_Y,
  createRng,
  isPointInCentralChunk,
  makeBerryBushNode,
  makeTreeNode,
} from './mapGenerator';
import {
  createMonsterEntity,
  getMaxGlobalMonsters,
  hydratePeripheralWorld,
} from './monsters';
import { hydrateGoblinCamps } from './goblins';
import {
  ensureLostGodStatuesInWorld,
  syncVillageDiscoveredStatues,
} from './lostGod';
import { rebalanceVillageHousing } from './social';
import { syncClanBanners } from './clans';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';
import type { WorldState } from '../types/world';

function stripSavedAt(json: string): unknown {
  const parsed = JSON.parse(json) as Record<string, unknown>;
  delete parsed.savedAt;
  return parsed;
}

function clearMapWater(world: WorldState): void {
  world.map.river = [];
  world.map.lakes = [];
  if (world.map.archetype === 'green_island') {
    world.map.archetype = 'winding_river';
    world.map.islandCenter = undefined;
    world.map.islandRadii = undefined;
    world.map.coastHarmonics = undefined;
  }
}

test('v0.41.2e-1: chunk pobre (2,0) e (1,6) em 10 roundtrips hidrata 1x sem arbusto sobreposto nem y fora do chunk e estabiliza com 0 diffs', () => {
  const world = createWorldState(412501, 'winding_river', 'classic', { mapSize: '7x7' });
  clearMapWater(world);

  // Simula chunks periféricos pobres (2,0) com 2 recursos e (1,6) com 1 recurso em um save legado sem peripheralHydrated
  const inChunk = (x: number, y: number, col: number, row: number) =>
    x >= col * CHUNK_WIDTH &&
    x < (col + 1) * CHUNK_WIDTH &&
    y >= row * CHUNK_HEIGHT &&
    y < (row + 1) * CHUNK_HEIGHT;

  world.resources = world.resources.filter(
    (r) => !inChunk(r.x, r.y, 2, 0) && !inChunk(r.x, r.y, 1, 6)
  );
  const seedRng = createRng(412502);
  world.resources.push(
    makeTreeNode(`res_${world.nextId++}`, 'oak', 2 * CHUNK_WIDTH + 600, 620, 1, seedRng),
    makeBerryBushNode(`res_${world.nextId++}`, 2 * CHUNK_WIDTH + 900, 740, 1, 4, seedRng),
    makeTreeNode(`res_${world.nextId++}`, 'ash', 1 * CHUNK_WIDTH + 800, 6 * CHUNK_HEIGHT + 700, 1, seedRng)
  );

  // Simula save pré-v0.41.2e sem o marcador peripheralHydrated
  const rawSave = JSON.parse(serializeWorldSave(world, { x: 2400, y: 2400, zoom: 1 }).json) as {
    world: Record<string, unknown>;
  };
  delete rawSave.world.peripheralHydrated;
  let currentJson = JSON.stringify(rawSave);

  // Load #1: migração única
  const load1 = parseWorldSaveJson(currentJson);
  assert.equal(load1.ok, true);
  if (!load1.ok) return;
  assert.equal(load1.migrated, true, 'save legado sem peripheralHydrated deve sinalizar migrated=true na 1ª carga');
  assert.equal(load1.envelope.world.peripheralHydrated, true);

  // Valida que em (2,0) e (1,6) nenhum par de berry_bush está a < 52px e nenhum novo arbusto vazou fora do chunk
  for (const [col, row] of [
    [2, 0],
    [1, 6],
  ] as const) {
    const bushes = load1.envelope.world.resources.filter(
      (r) => r.kind === 'berry_bush' && inChunk(r.x, r.y, col, row)
    );
    assert.ok(bushes.length >= 4, `chunk (${col},${row}) deve receber arbustos na hidratação única (obteve ${bushes.length})`);
    const minExpectedY = Math.max(row === 0 ? MOUNTAIN_BAND_Y + 80 : row * CHUNK_HEIGHT + 130, row * CHUNK_HEIGHT + 130);
    const maxExpectedY = (row + 1) * CHUNK_HEIGHT - 130;
    for (const b of bushes) {
      assert.ok(
        b.y >= minExpectedY && b.y <= maxExpectedY,
        `berry_bush em (${col},${row}) fora da faixa Y permitida: ${b.y} vs [${minExpectedY}, ${maxExpectedY}]`
      );
    }
    for (let i = 0; i < bushes.length; i++) {
      for (let j = i + 1; j < bushes.length; j++) {
        const dist = Math.hypot(bushes[i].x - bushes[j].x, bushes[i].y - bushes[j].y);
        assert.ok(dist >= 52, `arbustos sobrepostos em (${col},${row}): distância ${dist.toFixed(2)}px < 52px`);
      }
    }
  }

  // Loads #2 a #10: 0 diferenças semânticas (exceto savedAt), nextId estável, migrated === false
  const baselineJson = serializeWorldSave(load1.envelope.world, { x: 2400, y: 2400, zoom: 1 }).json;
  const baselineCanonical = stripSavedAt(baselineJson);
  const baselineNextId = load1.envelope.world.nextId;
  const baselineResCount = load1.envelope.world.resources.length;
  const baselineDecorCount = load1.envelope.world.map.decor.length;

  currentJson = baselineJson;
  for (let round = 2; round <= 10; round++) {
    const parsed = parseWorldSaveJson(currentJson);
    assert.equal(parsed.ok, true, `roundtrip #${round} deve ser válido`);
    if (!parsed.ok) return;
    assert.equal(parsed.migrated, false, `roundtrip #${round} deve ter migrated=false`);
    assert.equal(parsed.envelope.world.peripheralHydrated, true);
    assert.equal(parsed.envelope.world.nextId, baselineNextId, `nextId mudou no roundtrip #${round}`);
    assert.equal(parsed.envelope.world.resources.length, baselineResCount, `resources.length mudou no roundtrip #${round}`);
    assert.equal(parsed.envelope.world.map.decor.length, baselineDecorCount, `decor.length mudou no roundtrip #${round}`);

    const nextJson = serializeWorldSave(parsed.envelope.world, { x: 2400, y: 2400, zoom: 1 }).json;
    assert.deepEqual(
      stripSavedAt(nextJson),
      baselineCanonical,
      `roundtrip #${round} apresentou diff semântico após hidratação única`
    );
    currentJson = nextJson;
  }
});

test('v0.41.2e-2: mundo novo (3x3 e 7x7) tem 0 diffs semânticos na 2ª carga e covis T2 de 7x7 não viram Portal Infinito', () => {
  for (const mapSize of ['3x3', '7x7'] as const) {
    const world = createWorldState(mapSize === '7x7' ? 412517 : 412513, 'winding_river', 'classic', {
      mapSize,
    });
    assert.equal(world.peripheralHydrated, true, `mundo novo ${mapSize} deve sair com peripheralHydrated=true`);

    if (mapSize === '7x7') {
      // Simula progresso de andar 5 nos portais reais para provar que covis T2 explícitos não herdam deepestReachedFloor
      world.deepestFloorByTheme = {
        spider_den: 5,
        cursed_crypt: 5,
        volcanic_cavern: 0,
        toxic_pit: 0,
      };
      world.highestVisitedFloorByTheme = { ...world.deepestFloorByTheme };
      const t2Names = [
        'Bastilha da Fronteira Norte',
        'Gruta da Orla Distante',
        'Bastião do Poente',
        'Toca da Fronteira Leste',
      ];
      for (const name of t2Names) {
        const lair = (world.dungeons ?? []).find((d) => d.name === name);
        if (lair) {
          assert.equal(lair.isInfinitePortal, false, `${name} deve nascer com isInfinitePortal=false`);
          assert.equal(lair.deepestReachedFloor, undefined, `${name} não deve receber deepestReachedFloor`);
        }
      }
    }

    const s1 = serializeWorldSave(world, { x: 2400, y: 2400, zoom: 1 }).json;
    const p1 = parseWorldSaveJson(s1);
    assert.equal(p1.ok, true);
    if (!p1.ok) return;
    assert.equal(p1.envelope.world.peripheralHydrated, true);

    const s2 = serializeWorldSave(p1.envelope.world, { x: 2400, y: 2400, zoom: 1 }).json;
    const p2 = parseWorldSaveJson(s2);
    assert.equal(p2.ok, true);
    if (!p2.ok) return;
    assert.equal(p2.migrated, false, `2ª carga de mundo novo ${mapSize} deve ter migrated=false`);
    assert.equal(p2.envelope.world.peripheralHydrated, true);

    const s3 = serializeWorldSave(p2.envelope.world, { x: 2400, y: 2400, zoom: 1 }).json;
    assert.deepEqual(
      stripSavedAt(s3),
      stripSavedAt(s2),
      `mundo novo ${mapSize} deve ter 0 diffs semânticos entre serialize #2 e #3`
    );

    if (mapSize === '7x7') {
      const t2Names = [
        'Bastilha da Fronteira Norte',
        'Gruta da Orla Distante',
        'Bastião do Poente',
        'Toca da Fronteira Leste',
      ];
      for (const name of t2Names) {
        const dungeons: NonNullable<WorldState['dungeons']> = p2.envelope.world.dungeons ?? [];
        const lair = dungeons.find((d) => d.name === name);
        if (lair) {
          assert.equal(lair.isInfinitePortal, false, `${name} não pode ser promovido a Portal Infinito no load`);
          assert.equal(lair.deepestReachedFloor, undefined, `${name} não pode herdar deepestReachedFloor=5 no load`);
        }
      }
    }
  }
});

test('v0.41.2e-3: save já hidratado empobrecido preserva exatamente recursos/waystones/rochas/fauna/nextId e ainda valida campos essenciais ausentes', () => {
  const world = createWorldState(412521, 'winding_river', 'classic', { mapSize: '7x7' });
  // Estabiliza 1ª carga primeiro
  const baseLoad = parseWorldSaveJson(serializeWorldSave(world, { x: 2400, y: 2400, zoom: 1 }).json);
  assert.equal(baseLoad.ok, true);
  if (!baseLoad.ok) return;
  const w = baseLoad.envelope.world;
  assert.equal(w.peripheralHydrated, true);

  // Empobrece intencionalmente (simulando corte/extração/caça real)
  const inChunk = (x: number, y: number, col: number, row: number) =>
    x >= col * CHUNK_WIDTH &&
    x < (col + 1) * CHUNK_WIDTH &&
    y >= row * CHUNK_HEIGHT &&
    y < (row + 1) * CHUNK_HEIGHT;

  let kept20 = 0;
  let kept16 = 0;
  w.resources = w.resources.filter((r) => {
    if (inChunk(r.x, r.y, 2, 0)) {
      if (kept20 < 2) {
        kept20++;
        return true;
      }
      return false;
    }
    if (inChunk(r.x, r.y, 1, 6)) {
      if (kept16 < 1) {
        kept16++;
        return true;
      }
      return false;
    }
    return true;
  });

  // Remove todas as ancient_waystone, mantendo rocks intactas para provar distinção
  const rocksBefore = w.map.decor.filter((d) => d.kind === 'rock').length;
  w.map.decor = w.map.decor.filter((d) => d.kind !== 'ancient_waystone');
  assert.ok(rocksBefore > 0, 'mundo deve possuir rochas para validar distinção vs ancient_waystone');

  // Reduz fauna periférica para < 4 e patrulhas errantes para < 6
  let keptPeriphAnimals = 0;
  w.animals = w.animals.filter((a) => {
    if (isPointInCentralChunk(a.x, a.y, 0, w.map)) return true;
    if (keptPeriphAnimals < 2) {
      keptPeriphAnimals++;
      return true;
    }
    return false;
  });
  let keptRoamers = 0;
  w.monsters = (w.monsters ?? []).filter((m) => {
    if (m.dungeonId || m.slimeFieldVillageId) return true;
    if (keptRoamers < 2) {
      keptRoamers++;
      return true;
    }
    return false;
  });

  const savedJson = serializeWorldSave(w, { x: 2400, y: 2400, zoom: 1 }).json;
  const expectedResIds = w.resources.map((r) => r.id).sort();
  const expectedAnimals = w.animals.length;
  const expectedMonsters = (w.monsters ?? []).length;
  const expectedNextId = w.nextId;

  // Parte A: save hidratado e estruturalmente íntegro NÃO repovoa
  const reloaded = parseWorldSaveJson(savedJson);
  assert.equal(reloaded.ok, true);
  if (!reloaded.ok) return;
  assert.equal(reloaded.migrated, false, 'save já hidratado e íntegro não deve marcar migrated=true');
  assert.deepEqual(reloaded.envelope.world.resources.map((r) => r.id).sort(), expectedResIds);
  assert.equal(
    reloaded.envelope.world.map.decor.filter((d) => d.kind === 'ancient_waystone').length,
    0,
    'ancient_waystone removida não pode reaparecer no reload'
  );
  assert.equal(
    reloaded.envelope.world.map.decor.filter((d) => d.kind === 'rock').length,
    rocksBefore,
    'rochas existentes devem ser preservadas intactas'
  );
  assert.equal(reloaded.envelope.world.animals.length, expectedAnimals);
  assert.equal((reloaded.envelope.world.monsters ?? []).length, expectedMonsters);
  assert.equal(reloaded.envelope.world.nextId, expectedNextId);

  // Parte B: mesmo com peripheralHydrated: true, campos essenciais ausentes/inválidos NÃO são ignorados
  const corruptRaw = JSON.parse(savedJson) as { world: Record<string, unknown> };
  corruptRaw.world.peripheralHydrated = true;
  delete corruptRaw.world.monsters;
  delete corruptRaw.world.dungeons;
  corruptRaw.world.goblinCamps = 'invalid';
  const recovered = parseWorldSaveJson(JSON.stringify(corruptRaw));
  assert.equal(recovered.ok, true);
  if (!recovered.ok) return;
  assert.equal(recovered.migrated, true, 'ausência/corrupção estrutural deve forçar validação/migração mesmo com peripheralHydrated=true');
  assert.ok(Array.isArray(recovered.envelope.world.monsters) && recovered.envelope.world.monsters.length > 0);
  assert.ok(Array.isArray(recovered.envelope.world.dungeons) && recovered.envelope.world.dungeons.length > 0);
  assert.ok(Array.isArray(recovered.envelope.world.goblinCamps) && recovered.envelope.world.goblinCamps.length > 0);
});

test('v0.41.2e-4: slimes em save hidratado preservam baixas quando campo existe, e criam metadado com migrated=true mesmo no teto global', () => {
  const world = createWorldState(412531, 'winding_river', 'classic', { mapSize: '3x3' });
  const baseLoad = parseWorldSaveJson(serializeWorldSave(world, { x: 1200, y: 1200, zoom: 1 }).json);
  assert.equal(baseLoad.ok, true);
  if (!baseLoad.ok) return;
  const w = baseLoad.envelope.world;
  const villageId = w.villages[0].id;
  assert.ok(w.slimeFields?.[villageId]);

  // (a) Campo já registrado com slimes abatidos -> NÃO repovoa no reload
  const aliveFieldSlimes = (w.monsters ?? []).filter(
    (m) => m.state !== 'dead' && m.species === 'slime' && m.slimeFieldVillageId === villageId
  );
  assert.ok(aliveFieldSlimes.length >= 2);
  const survivorId = aliveFieldSlimes[0].id;
  w.monsters = (w.monsters ?? []).filter(
    (m) => !(m.species === 'slime' && m.slimeFieldVillageId === villageId) || m.id === survivorId
  );
  const reloadA = parseWorldSaveJson(serializeWorldSave(w, { x: 1200, y: 1200, zoom: 1 }).json);
  assert.equal(reloadA.ok, true);
  if (!reloadA.ok) return;
  assert.equal(reloadA.migrated, false);
  assert.deepEqual(
    (reloadA.envelope.world.monsters ?? [])
      .filter((m) => m.state !== 'dead' && m.species === 'slime' && m.slimeFieldVillageId === villageId)
      .map((m) => m.id),
    [survivorId]
  );

  // (b1) Registro de campo ausente (abaixo do teto global) -> cria campo e popula 1x, depois estabiliza
  const wMissing = reloadA.envelope.world;
  wMissing.slimeFields = {};
  wMissing.monsters = (wMissing.monsters ?? []).filter((m) => !m.slimeFieldVillageId);
  const loadB1 = parseWorldSaveJson(serializeWorldSave(wMissing, { x: 1200, y: 1200, zoom: 1 }).json);
  assert.equal(loadB1.ok, true);
  if (!loadB1.ok) return;
  assert.equal(loadB1.migrated, true, 'criação de campo/slimes ausentes deve marcar migrated=true');
  assert.ok(loadB1.envelope.world.slimeFields?.[villageId]);
  const spawnedIdsB1 = (loadB1.envelope.world.monsters ?? [])
    .filter((m) => m.state !== 'dead' && m.species === 'slime' && m.slimeFieldVillageId === villageId)
    .map((m) => m.id)
    .sort();
  assert.ok(spawnedIdsB1.length >= 5);

  const loadB1Second = parseWorldSaveJson(serializeWorldSave(loadB1.envelope.world, { x: 1200, y: 1200, zoom: 1 }).json);
  assert.equal(loadB1Second.ok, true);
  if (!loadB1Second.ok) return;
  assert.equal(loadB1Second.migrated, false);
  assert.deepEqual(
    (loadB1Second.envelope.world.monsters ?? [])
      .filter((m) => m.state !== 'dead' && m.species === 'slime' && m.slimeFieldVillageId === villageId)
      .map((m) => m.id)
      .sort(),
    spawnedIdsB1
  );

  // (b2) Registro de campo ausente já no teto global (0 slimes nascem, mas metadado slimeFields[villageId] é criado)
  const wCap = loadB1Second.envelope.world;
  wCap.slimeFields = {};
  wCap.monsters = (wCap.monsters ?? []).filter((m) => !m.slimeFieldVillageId);
  const maxGlobal = getMaxGlobalMonsters(wCap);
  const rngFill = createRng(412539);
  while ((wCap.monsters ?? []).filter((m) => m.state !== 'dead').length < maxGlobal) {
    const dummy = createMonsterEntity(`mon_cap_${wCap.nextId++}`, 'wolf', 900, 900, null, rngFill, 1);
    dummy.homeX = 900;
    dummy.homeY = 900;
    wCap.monsters.push(dummy);
  }
  const loadB2 = parseWorldSaveJson(serializeWorldSave(wCap, { x: 1200, y: 1200, zoom: 1 }).json);
  assert.equal(loadB2.ok, true);
  if (!loadB2.ok) return;
  assert.equal(loadB2.migrated, true, 'criação apenas de metadado slimeFields no teto global deve marcar migrated=true');
  assert.ok(loadB2.envelope.world.slimeFields?.[villageId]);
  assert.equal(
    (loadB2.envelope.world.monsters ?? []).filter((m) => m.slimeFieldVillageId === villageId).length,
    0
  );

  const loadB2Second = parseWorldSaveJson(serializeWorldSave(loadB2.envelope.world, { x: 1200, y: 1200, zoom: 1 }).json);
  assert.equal(loadB2Second.ok, true);
  if (!loadB2Second.ok) return;
  assert.equal(loadB2Second.migrated, false, '2ª carga após criação de metadado slimeFields deve ter migrated=false');
});

test('v0.41.2e-5: rigor da flag migrated (fauna, goblins, chunk submerso) e idempotência de lostGod/housing/clanBanners', () => {
  // 1. ensureLostGodStatuesInWorld + syncVillageDiscoveredStatues
  const w1 = createWorldState(412541, 'winding_river', 'classic', { mapSize: '3x3' });
  const statue = w1.lostGodStatues![0];
  const vil = w1.villages[0];
  statue.discoveredByVillageIds = [vil.id];
  vil.discoveredStatues = undefined;
  vil.primaryFaith = undefined;
  assert.equal(ensureLostGodStatuesInWorld(w1), true, 'sincronização real de discoveredStatues/primaryFaith deve retornar true');
  assert.equal(syncVillageDiscoveredStatues(w1), false, '2ª chamada deve retornar false');
  assert.equal(ensureLostGodStatuesInWorld(w1), false, '2ª chamada de ensureLostGodStatuesInWorld deve retornar false');

  // 2. rebalanceVillageHousing e syncClanBanners idempotentes
  assert.equal(rebalanceVillageHousing(w1), false);
  assert.equal(syncClanBanners(w1, createRng(1)), false);

  // 3. hydrateGoblinCamps marca mutated ao inicializar campos ausentes
  delete w1.activeGoblinRaid;
  delete w1.lastGoblinRaidDay;
  assert.equal(hydrateGoblinCamps(w1, createRng(2)), true);
  assert.equal(hydrateGoblinCamps(w1, createRng(2)), false);

  // 4. hydratePeripheralWorld retorna true quando apenas peripheralAnimals.length < 4 muda
  w1.animals = w1.animals.filter((a) => isPointInCentralChunk(a.x, a.y, 0, w1.map));
  assert.equal(w1.peripheralHydrated, true);
  assert.equal(hydratePeripheralWorld(w1, createRng(412542)), true, 'fauna periférica adicionada deve retornar true');
  assert.equal(hydratePeripheralWorld(w1, createRng(412542)), false, '2ª chamada deve retornar false');

  // 5. Chunk < 8 totalmente submerso não gera falso positivo mutated=true
  const wWater = createWorldState(412543, 'winding_river', 'classic', { mapSize: '3x3' });
  const baseWaterLoad = parseWorldSaveJson(serializeWorldSave(wWater, { x: 1200, y: 1200, zoom: 1 }).json);
  assert.equal(baseWaterLoad.ok, true);
  if (!baseWaterLoad.ok) return;
  const ww = baseWaterLoad.envelope.world;
  // Transforma o chunk (2,0) inteiro em um lago gigante sem recursos
  ww.resources = ww.resources.filter(
    (r) => !(r.x >= 2 * CHUNK_WIDTH && r.x < 3 * CHUNK_WIDTH && r.y >= 0 && r.y < CHUNK_HEIGHT)
  );
  ww.animals = ww.animals.filter(
    (a) => !(a.x >= 2 * CHUNK_WIDTH && a.x < 3 * CHUNK_WIDTH && a.y >= 0 && a.y < CHUNK_HEIGHT)
  );
  ww.map.lakes.push({
    x: 2 * CHUNK_WIDTH + CHUNK_WIDTH * 0.5,
    y: CHUNK_HEIGHT * 0.5,
    rx: CHUNK_WIDTH,
    ry: CHUNK_HEIGHT,
    rotation: 0,
  });
  ww.peripheralHydrated = true;
  // 1ª chamada sanitiza eventuais entidades que caíram no lago novo
  hydratePeripheralWorld(ww, createRng(412544));
  const resIn20Before = ww.resources.filter(
    (r) => r.x >= 2 * CHUNK_WIDTH && r.x < 3 * CHUNK_WIDTH && r.y >= 0 && r.y < CHUNK_HEIGHT
  ).length;
  assert.equal(resIn20Before, 0, 'chunk (2,0) submerso deve ter 0 recursos');
  assert.equal(
    hydratePeripheralWorld(ww, createRng(412545)),
    false,
    'chunk < 8 totalmente submerso não deve retornar falso positivo mutated=true'
  );
});
