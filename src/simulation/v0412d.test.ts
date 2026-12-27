import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import {
  createGoblinAgent,
  ensureFoundingTentBuilder,
  stepGoblinWorld,
} from './goblins';
import {
  ensureSlimeFields,
  repopulateSlimeFieldsDaily,
  SLIME_FIELD_TARGET_MAX,
  SLIME_FIELD_TARGET_MIN,
} from './monsters';
import {
  getResourceSpatialIndex,
  getSolidCollisionRadiusForDecor,
  getSolidCollisionRadiusForResource,
  getSolidCollisionRadiusForStructure,
  hasBlockingSolidResourceAt,
  markResourceSpatialIndexDirty,
  RESOURCE_SPATIAL_CELL_SIZE,
  resolveSolidObstacleSlide,
} from './placement';
import { castMapEarthBounty, summonDivineCreature } from './divinePowers';
import { createRng, isPointInWater } from './mapGenerator';
import { parseWorldSaveJson, SAVE_VERSION, serializeWorldSave } from '../storage/saveManager';
import type { GoblinCamp, ResourceNode, WorldState } from '../types/world';

function clearMapWater(world: WorldState): void {
  world.map.river = [];
  world.map.lakes = [];
  world.map.coastHarmonics = undefined;
  world.map.islandCenter = undefined;
  world.map.islandRadii = undefined;
}

function makeCamp(world: WorldState, overrides?: Partial<GoblinCamp>): GoblinCamp {
  const camp: GoblinCamp = {
    id: `gcamp_d_${world.nextId++}`,
    name: 'Toca Sucessão',
    chunkCol: 1,
    chunkRow: 1,
    biomeTheme: 'whispering_woods',
    centerX: 1400,
    centerY: 1400,
    bannerId: null,
    state: 'active',
    foundedDay: world.time.totalDays,
    food: 20,
    wood: 20,
    plunder: 0,
    nextTentNumber: 2,
    lastSpawnDay: world.time.totalDays,
    lastRaidDay: world.time.totalDays,
    destroyedDay: null,
    respawnAfterDays: 25,
    isDivineAnchor: true,
    ...overrides,
  };
  world.goblinCamps = world.goblinCamps ?? [];
  world.goblinCamps.push(camp);
  return camp;
}

function makeTree(
  world: WorldState,
  x: number,
  y: number,
  treeStage: ResourceNode['treeStage'] = 'adult',
  scale = 1
): ResourceNode {
  return {
    id: `res_d_${world.nextId++}`,
    kind: 'tree',
    variant: 'oak',
    x,
    y,
    scale,
    flipX: 1,
    amount: treeStage === 'adult' ? 5 : 0,
    maxAmount: 5,
    regenTimer: 0,
    swayOffset: 0,
    hitFlash: 0,
    treeStage,
    fallProgress: 0,
    fallDirection: 1,
    growthProgress: treeStage === 'adult' ? 1 : treeStage === 'sapling' ? 0.85 : 0,
    shakeTimer: 0,
  };
}

/** Referência linear idêntica ao algoritmo pré-v0.41.2d de resolveSolidObstacleSlide */
function resolveSolidObstacleSlideLinear(
  curX: number,
  curY: number,
  nextX: number,
  nextY: number,
  targetX: number,
  targetY: number,
  step: number,
  entityRadius: number,
  world: Pick<WorldState, 'structures' | 'resources' | 'map'> & {
    lostGodStatues?: WorldState['lostGodStatues'];
  },
  exemptStructureId?: string | null
): { x: number; y: number; slid: boolean } {
  let outX = nextX;
  let outY = nextY;
  let slid = false;

  const moveDx = nextX - curX;
  const moveDy = nextY - curY;
  const moveLen = Math.hypot(moveDx, moveDy) || 1;
  const dirX = moveDx / moveLen;
  const dirY = moveDy / moveLen;

  const testObstacle = (ox: number, oy: number, solidR: number, exemptR: number) => {
    if (solidR <= 0) return;
    if (Math.hypot(targetX - ox, targetY - oy) <= exemptR) return;

    const minDist = solidR + entityRadius;
    const dx = outX - ox;
    const dy = outY - oy;
    const dist = Math.hypot(dx, dy);
    if (dist >= minDist) return;

    slid = true;
    const curDx = curX - ox;
    const curDy = curY - oy;
    const curDist = Math.hypot(curDx, curDy);
    const nx = dist > 0.001 ? dx / dist : curDist > 0.001 ? curDx / curDist : -dirX;
    const ny = dist > 0.001 ? dy / dist : curDist > 0.001 ? curDy / curDist : -dirY;

    const t1x = -ny;
    const t1y = nx;
    const t2x = ny;
    const t2y = -nx;
    const useT1 = t1x * dirX + t1y * dirY >= t2x * dirX + t2y * dirY;
    const tx = useT1 ? t1x : t2x;
    const ty = useT1 ? t1y : t2y;

    const candX = curX + tx * Math.max(step, minDist - curDist + 1);
    const candY = curY + ty * Math.max(step, minDist - curDist + 1);
    const candDx = candX - ox;
    const candDy = candY - oy;
    const candDist = Math.hypot(candDx, candDy);

    if (candDist >= minDist) {
      outX = candX;
      outY = candY;
    } else if (candDist > 0.001) {
      outX = ox + (candDx / candDist) * (minDist + 0.5);
      outY = oy + (candDy / candDist) * (minDist + 0.5);
    } else {
      outX = ox + nx * (minDist + 0.5);
      outY = oy + ny * (minDist + 0.5);
    }
  };

  for (let i = 0; i < world.structures.length; i++) {
    const s = world.structures[i];
    if (exemptStructureId && s.id === exemptStructureId) continue;
    const solidR = getSolidCollisionRadiusForStructure(s);
    if (solidR <= 0) continue;
    const coreY = s.y - 4;
    if (
      Math.abs(outX - s.x) > solidR + entityRadius + 48 ||
      Math.abs(outY - coreY) > solidR + entityRadius + 48
    ) {
      continue;
    }
    testObstacle(s.x, coreY, solidR, solidR + 42);
  }
  for (let i = 0; i < world.resources.length; i++) {
    const r = world.resources[i];
    const solidR = getSolidCollisionRadiusForResource(r);
    if (solidR <= 0) continue;
    if (
      Math.abs(outX - r.x) > solidR + entityRadius + 32 ||
      Math.abs(outY - r.y) > solidR + entityRadius + 32
    ) {
      continue;
    }
    testObstacle(r.x, r.y, solidR, solidR + 28);
  }
  for (let i = 0; i < world.map.decor.length; i++) {
    const d = world.map.decor[i];
    const solidR = getSolidCollisionRadiusForDecor(d);
    if (solidR <= 0) continue;
    if (
      Math.abs(outX - d.x) > solidR + entityRadius + 32 ||
      Math.abs(outY - d.y) > solidR + entityRadius + 32
    ) {
      continue;
    }
    testObstacle(d.x, d.y, solidR, solidR + 22);
  }
  const statues = world.lostGodStatues ?? [];
  for (let i = 0; i < statues.length; i++) {
    const st = statues[i];
    const solidR = 20;
    if (
      Math.abs(outX - st.x) > solidR + entityRadius + 44 ||
      Math.abs(outY - st.y) > solidR + entityRadius + 44
    ) {
      continue;
    }
    testObstacle(st.x, st.y, solidR, 44);
  }

  return { x: outX, y: outY, slid };
}

test('v0.41.2d-1: sucessão de tent_builder em tenda incompleta (25%), sem duplicar em raid, save/load e conclusão sem 2ª tenda paralela', () => {
  const world = createWorldState(412401, undefined, undefined, { startingMode: 'genesis' });
  clearMapWater(world);
  const rng = createRng(412401);
  world.time.dayProgress = 0.45;
  const camp = makeCamp(world, { food: 25, wood: 25 });

  const deadBuilder = createGoblinAgent(world, camp, 'tent_builder', camp.centerX, camp.centerY, null, rng);
  deadBuilder.alive = false;
  const raidingScavenger = createGoblinAgent(world, camp, 'scavenger', camp.centerX + 12, camp.centerY, null, rng);
  raidingScavenger.goblinRaidState = 'raiding';
  const idleWarrior = createGoblinAgent(world, camp, 'warrior', camp.centerX + 20, camp.centerY + 10, null, rng);
  const shaman = createGoblinAgent(world, camp, 'shaman', camp.centerX - 18, camp.centerY, null, rng);

  const tent = {
    id: `str_orphan_${world.nextId++}`,
    kind: 'goblin_tent' as const,
    name: 'Tenda Goblin #1',
    villageId: camp.id,
    x: camp.centerX + 44,
    y: camp.centerY,
    buildProgress: 25,
    complete: false,
    level: 1 as const,
    targetLevel: 1 as const,
    upgrading: false,
    capacity: 3,
    roofColor: '#7B603F',
    woodTone: '#5A3E29',
    variant: 0,
  };
  world.structures.push(tent);
  world.agents.push(deadBuilder, raidingScavenger, idleWarrior, shaman);

  // Save/load no meio da obra (25%) antes da sucessão
  const saved = serializeWorldSave(world, { x: camp.centerX, y: camp.centerY, zoom: 1 });
  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(SAVE_VERSION, 1);
  const loaded = parsed.envelope.world;
  const loadedCamp = loaded.goblinCamps!.find((c) => c.id === camp.id)!;
  const loadedTent = loaded.structures.find((s) => s.id === tent.id)!;
  const loadedRaidingScav = loaded.agents.find((a) => a.id === raidingScavenger.id)!;
  const loadedIdleWarrior = loaded.agents.find((a) => a.id === idleWarrior.id)!;
  const loadedShaman = loaded.agents.find((a) => a.id === shaman.id)!;
  assert.equal(loadedTent.buildProgress, 25);
  assert.equal(loadedTent.complete, false);

  // Construtor em raid/retirada ainda ocupa o papel → NÃO duplica
  loadedRaidingScav.goblinRole = 'tent_builder';
  assert.equal(
    ensureFoundingTentBuilder(loaded, loadedCamp, [loadedRaidingScav, loadedIdleWarrior, loadedShaman]),
    null
  );
  assert.equal(loadedIdleWarrior.goblinRole, 'warrior');

  // Sem tent_builder vivo: prioriza candidato livre no acampamento (idleWarrior) em vez do scavenger em raid ou shaman
  loadedRaidingScav.goblinRole = 'scavenger';
  const picked = ensureFoundingTentBuilder(loaded, loadedCamp, [loadedRaidingScav, loadedIdleWarrior, loadedShaman]);
  assert.equal(picked?.id, loadedIdleWarrior.id);
  assert.equal(loadedIdleWarrior.goblinRole, 'tent_builder');
  assert.equal(loadedRaidingScav.goblinRole, 'scavenger');
  assert.equal(loadedShaman.goblinRole, 'shaman');

  // Avança ticks até concluir a 1ª tenda — nunca cria 2ª tenda paralela
  for (let i = 0; i < 40 && !loadedTent.complete; i++) {
    stepGoblinWorld(loaded, 0.25, rng);
  }
  assert.equal(loadedTent.complete, true);
  assert.equal(
    loaded.structures.filter((s) => s.kind === 'goblin_tent' && s.villageId === loadedCamp.id).length,
    1,
    'não deve iniciar 2ª tenda em paralelo enquanto conclui a tenda órfã'
  );

  // Todas as tendas prontas e sem tent_builder → retorna null
  loadedIdleWarrior.goblinRole = 'warrior';
  assert.equal(
    ensureFoundingTentBuilder(loaded, loadedCamp, [loadedRaidingScav, loadedIdleWarrior, loadedShaman]),
    null
  );
});

test('v0.41.2d-2: slimes no save/load preservam exatamente 2 IDs após 2 reloads, campo novo/legado popula, diário repõe 1-2/dia até 6 e Gênesis preserva após fundar vila', () => {
  // Parte A: campo salvo com 2 slimes mantém exatamente os mesmos 2 IDs após 2 reloads consecutivos
  const world = createWorldState(412402, 'winding_river');
  const villageId = world.villages[0].id;
  assert.ok(world.slimeFields?.[villageId]);
  const fieldSlimes = (world.monsters ?? []).filter(
    (m) => m.state !== 'dead' && m.species === 'slime' && m.slimeFieldVillageId === villageId
  );
  assert.ok(fieldSlimes.length >= 2);
  const keepIds = fieldSlimes.slice(0, 2).map((m) => m.id).sort();
  world.monsters = (world.monsters ?? []).filter(
    (m) => !(m.species === 'slime' && m.slimeFieldVillageId === villageId) || keepIds.includes(m.id)
  );

  const saved1 = serializeWorldSave(world, { x: 1200, y: 1200, zoom: 1 });
  const load1 = parseWorldSaveJson(saved1.json);
  assert.equal(load1.ok, true);
  if (!load1.ok) return;
  const idsAfterLoad1 = (load1.envelope.world.monsters ?? [])
    .filter((m) => m.state !== 'dead' && m.species === 'slime' && m.slimeFieldVillageId === villageId)
    .map((m) => m.id)
    .sort();
  assert.deepEqual(idsAfterLoad1, keepIds);

  const saved2 = serializeWorldSave(load1.envelope.world, { x: 1200, y: 1200, zoom: 1 });
  const load2 = parseWorldSaveJson(saved2.json);
  assert.equal(load2.ok, true);
  if (!load2.ok) return;
  const idsAfterLoad2 = (load2.envelope.world.monsters ?? [])
    .filter((m) => m.state !== 'dead' && m.species === 'slime' && m.slimeFieldVillageId === villageId)
    .map((m) => m.id)
    .sort();
  assert.deepEqual(idsAfterLoad2, keepIds);

  // Reposição diária gradual (1-2/dia até 6)
  const rngDaily = createRng(412403);
  const addedDay1 = repopulateSlimeFieldsDaily(load2.envelope.world, rngDaily);
  assert.ok(addedDay1 >= 1 && addedDay1 <= 2, `reposição diária deve adicionar 1–2 slimes (obteve ${addedDay1})`);
  let countNow = (load2.envelope.world.monsters ?? []).filter(
    (m) => m.state !== 'dead' && m.species === 'slime' && m.slimeFieldVillageId === villageId
  ).length;
  assert.equal(countNow, 2 + addedDay1);
  for (let d = 0; d < 8; d++) {
    repopulateSlimeFieldsDaily(load2.envelope.world, rngDaily);
  }
  countNow = (load2.envelope.world.monsters ?? []).filter(
    (m) => m.state !== 'dead' && m.species === 'slime' && m.slimeFieldVillageId === villageId
  ).length;
  assert.equal(countNow, SLIME_FIELD_TARGET_MAX);

  // Parte B: save legado / parcial sem registro de campo popula normalmente (5-6)
  const legacyWorld = createWorldState(412404, 'winding_river');
  legacyWorld.slimeFields = {};
  legacyWorld.monsters = [];
  const legacySaved = serializeWorldSave(legacyWorld, { x: 1200, y: 1200, zoom: 1 });
  const legacyLoaded = parseWorldSaveJson(legacySaved.json);
  assert.equal(legacyLoaded.ok, true);
  if (!legacyLoaded.ok) return;
  const legacySlimes = (legacyLoaded.envelope.world.monsters ?? []).filter(
    (m) => m.state !== 'dead' && m.species === 'slime' && m.slimeFieldVillageId === legacyLoaded.envelope.world.villages[0].id
  );
  assert.ok(
    legacySlimes.length >= SLIME_FIELD_TARGET_MIN && legacySlimes.length <= SLIME_FIELD_TARGET_MAX,
    `save legado sem campo deve popular 5-6 slimes (obteve ${legacySlimes.length})`
  );

  // Parte C: Gênesis após fundar vila cria campo e preserva exatamente após reload
  const genesis = createWorldState(412405, undefined, undefined, { startingMode: 'genesis' });
  clearMapWater(genesis);
  const rngG = createRng(412405);
  assert.equal(genesis.villages.length, 0);
  const spot = { x: 1600, y: 1600 };
  assert.equal(isPointInWater(spot.x, spot.y, genesis.map, 20), false);
  assert.equal(summonDivineCreature(genesis, 'human', spot.x, spot.y, true, rngG).ok, true);
  assert.equal(summonDivineCreature(genesis, 'human', spot.x + 20, spot.y, true, rngG).ok, true);
  assert.equal(genesis.villages.length, 1);
  const gVilId = genesis.villages[0].id;
  ensureSlimeFields(genesis, rngG);
  const gSlimes = (genesis.monsters ?? []).filter(
    (m) => m.state !== 'dead' && m.species === 'slime' && m.slimeFieldVillageId === gVilId
  );
  assert.ok(gSlimes.length >= SLIME_FIELD_TARGET_MIN);
  const gKeepIds = gSlimes.slice(0, 2).map((m) => m.id).sort();
  genesis.monsters = (genesis.monsters ?? []).filter(
    (m) => !(m.species === 'slime' && m.slimeFieldVillageId === gVilId) || gKeepIds.includes(m.id)
  );
  const gReload = parseWorldSaveJson(
    serializeWorldSave(genesis, { x: spot.x, y: spot.y, zoom: 1 }).json
  );
  assert.equal(gReload.ok, true);
  if (!gReload.ok) return;
  assert.deepEqual(
    (gReload.envelope.world.monsters ?? [])
      .filter((m) => m.state !== 'dead' && m.species === 'slime' && m.slimeFieldVillageId === gVilId)
      .map((m) => m.id)
      .sort(),
    gKeepIds
  );
});

test('v0.41.2d-3: índice espacial de recursos mantém equivalência bit-a-bit em deslizamento em cadeia, bordas 128, treeStage (inclusive poder divino), push/splice e load', () => {
  const world = createWorldState(412406, 'winding_river');
  clearMapWater(world);
  world.structures = [];
  world.map.decor = [];
  world.lostGodStatues = [];
  world.farmPlots = [];
  world.resources = [];

  // Cluster denso cruzando bordas exatas de célula (128px) para forçar deslizamento em cadeia
  const cs = RESOURCE_SPATIAL_CELL_SIZE;
  const cluster: ResourceNode[] = [
    makeTree(world, cs * 4 - 1, cs * 4 - 1, 'adult', 1.25),
    makeTree(world, cs * 4 + 14, cs * 4 + 1, 'adult', 1.2),
    makeTree(world, cs * 4 + 29, cs * 4 + 3, 'adult', 1.15),
    makeTree(world, cs * 4 + 44, cs * 4 + 5, 'adult', 1.1),
    makeTree(world, cs * 4 + 60, cs * 4 + 6, 'adult', 1.2),
    makeTree(world, cs * 4 + 78, cs * 4 + 7, 'adult', 1.2),
    makeTree(world, cs * 4 + 98, cs * 4 + 8, 'adult', 1.2),
    makeTree(world, cs * 4 + 118, cs * 4 + 9, 'adult', 1.2),
    makeTree(world, cs * 4 + 138, cs * 4 + 10, 'adult', 1.2),
    makeTree(world, cs * 4 + 10, cs * 4 + 140, 'sapling', 1),
    makeTree(world, cs * 4 + 30, cs * 4 + 140, 'stump', 1),
  ];
  // Adiciona cameos distantes
  const rng = createRng(412407);
  for (let i = 0; i < 60; i++) {
    cluster.push(makeTree(world, 900 + rng() * 1400, 900 + rng() * 1400, i % 5 === 0 ? 'stump' : 'adult', 0.9 + rng() * 0.35));
  }
  world.resources = cluster;

  // Força construção do índice e compara 100% bit-a-bit com referência linear
  const assertAllMatch = (label: string) => {
    for (let dy = -30; dy <= 30; dy += 6) {
      for (let dx = -20; dx <= 160; dx += 8) {
        const curX = cs * 4 + dx;
        const curY = cs * 4 + dy;
        const nextX = curX + 24;
        const nextY = curY + 8;
        const got = resolveSolidObstacleSlide(curX, curY, nextX, nextY, nextX + 200, nextY + 200, 24, 10, world);
        const exp = resolveSolidObstacleSlideLinear(curX, curY, nextX, nextY, nextX + 200, nextY + 200, 24, 10, world);
        assert.deepEqual(got, exp, `${label} divergiu em (${curX}, ${curY})`);
        const bGot = hasBlockingSolidResourceAt(world.resources, curX, curY, 10);
        const bExp = world.resources.some((r) => {
          const sr = getSolidCollisionRadiusForResource(r);
          if (sr <= 0) return false;
          const md = sr + 10;
          return (curX - r.x) * (curX - r.x) + (curY - r.y) * (curY - r.y) < md * md;
        });
        assert.equal(bGot, bExp, `${label} hasBlocking divergiu em (${curX}, ${curY})`);
      }
    }
  };

  assertAllMatch('cluster inicial');

  // adult -> stump (com markResourceSpatialIndexDirty) remove colisão (entityRadius=4 evita vizinho a 15.1px)
  const firstTree = world.resources[0];
  assert.equal(hasBlockingSolidResourceAt(world.resources, firstTree.x, firstTree.y, 4), true);
  firstTree.treeStage = 'stump';
  markResourceSpatialIndexDirty(world.resources);
  assert.equal(hasBlockingSolidResourceAt(world.resources, firstTree.x, firstTree.y, 4), false);
  assertAllMatch('após adult -> stump');

  // sapling -> adult via poder divino (castMapEarthBounty) volta a colidir
  const sapling = world.resources.find((r) => r.treeStage === 'sapling')!;
  assert.equal(hasBlockingSolidResourceAt(world.resources, sapling.x, sapling.y, 4), false);
  const bounty = castMapEarthBounty(world, sapling.x, sapling.y);
  assert.equal(bounty.ok, true);
  assert.equal(sapling.treeStage, 'adult');
  assert.equal(hasBlockingSolidResourceAt(world.resources, sapling.x, sapling.y, 4), true);
  assertAllMatch('após poder divino sapling -> adult');

  // push e splice atualizam o índice
  const extra = makeTree(world, cs * 4 + 200, cs * 4 + 200, 'adult', 1.3);
  world.resources.push(extra);
  markResourceSpatialIndexDirty(world.resources);
  assert.equal(hasBlockingSolidResourceAt(world.resources, extra.x, extra.y, 10), true);
  const idxBeforeSplice = world.resources.indexOf(extra);
  world.resources.splice(idxBeforeSplice, 1);
  markResourceSpatialIndexDirty(world.resources);
  assert.equal(hasBlockingSolidResourceAt(world.resources, extra.x, extra.y, 10), false);
  assertAllMatch('após push/splice');

  // Substituição do array inteiro (simula sanitizeSubmergedWorldEntities / load)
  const replaced = [makeTree(world, 600, 600, 'adult', 1.0)];
  world.resources = replaced;
  const idxNew = getResourceSpatialIndex(world.resources);
  assert.equal(idxNew.length, 1);
  assert.equal(hasBlockingSolidResourceAt(world.resources, 600, 600, 10), true);
  assert.equal(hasBlockingSolidResourceAt(world.resources, sapling.x, sapling.y, 10), false);

  // Save/load reconstrói índice limpo
  const parsed = parseWorldSaveJson(serializeWorldSave(world, { x: 600, y: 600, zoom: 1 }).json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(hasBlockingSolidResourceAt(parsed.envelope.world.resources, 600, 600, 10), true);
});
