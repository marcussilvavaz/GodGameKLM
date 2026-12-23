import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldState, pruneWorldHistoryDaily } from './engine';
import {
  compactChroniclesHistory,
  MAX_DETAILED_CHRONICLES,
  MAX_ERA_SUMMARIES,
} from './storytellers';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';
import { createWorldRenderer, getCachedFogBytes } from '../render/canvasRenderer';
import {
  base64ToUint8Array,
  revealFogAroundPosition,
  uint8ArrayToBase64,
} from './fogOfWar';
import type { ChronicleChapter, Clan } from '../types/world';

test('v0.30.3: compactação de save reduz significativamente o JSON do Dia 1 e omite transitórios zerados', () => {
  const world = createWorldState(42, 'winding_river');
  const rawChars = JSON.stringify(world).length;
  const { json, bytes } = serializeWorldSave(world);

  assert.equal(bytes, json.length * 2, 'bytes deve medir UTF-16 (json.length * 2)');
  assert.ok(
    json.length < rawChars * 0.65,
    `Save compactado (${json.length} chars) deve ser < 65% do JSON cru (${rawChars} chars)`
  );

  const parsedEnvelope = JSON.parse(json);
  assert.ok(parsedEnvelope.world.map.decorC, 'map.decorC compacto deve existir no save');
  assert.equal(parsedEnvelope.world.map.decor, undefined, 'map.decor verboso não deve ser gravado');
  assert.ok(parsedEnvelope.world.map.meadowC, 'map.meadowC compacto deve existir no save');
  assert.equal(
    parsedEnvelope.world.map.meadowPatches,
    undefined,
    'map.meadowPatches verboso não deve ser gravado'
  );

  const firstRes = parsedEnvelope.world.resources[0];
  assert.equal(firstRes.x, Math.round(firstRes.x), 'x de resource deve ser inteiro');
  assert.equal(firstRes.y, Math.round(firstRes.y), 'y de resource deve ser inteiro');
  assert.equal(firstRes.swayOffset, undefined, 'swayOffset deve ser omitido no save');
  assert.equal(firstRes.hitFlash, undefined, 'hitFlash zerado deve ser omitido');
  assert.equal(firstRes.shakeTimer, undefined, 'shakeTimer zerado deve ser omitido');
  assert.equal(firstRes.fallProgress, undefined, 'fallProgress zerado deve ser omitido');
  assert.equal(firstRes.fallDirection, undefined, 'fallDirection default (1) deve ser omitido');
  assert.equal(firstRes.growthProgress, undefined, 'growthProgress default (1) deve ser omitido');
  assert.equal(firstRes.regenTimer, undefined, 'regenTimer zerado deve ser omitido');
  assert.equal(firstRes.treeStage, undefined, 'treeStage default (adult) deve ser omitido');
});

test('v0.30.3: round-trip de resources, decor e meadowPatches preserva estados não-default e reidrata defaults', () => {
  const world = createWorldState(303303, 'winding_river');
  const tree = world.resources.find((r) => r.kind === 'tree')!;
  tree.treeStage = 'stump';
  tree.hitFlash = 0.25;
  tree.shakeTimer = 0.18;
  tree.fallProgress = 0.52;
  tree.fallDirection = -1;
  tree.growthProgress = 0.4;
  tree.regenTimer = 12.5;
  const origTreeX = Math.round(tree.x);
  const origTreeY = Math.round(tree.y);
  const origDecorCount = world.map.decor.length;
  const origMeadowCount = world.map.meadowPatches.length;
  const origFlipNeg = world.map.decor.filter((d) => d.flipX === -1).length;

  const { json } = serializeWorldSave(world);
  const loaded = parseWorldSaveJson(json);
  assert.ok(loaded.ok, 'Save compactado deve carregar sem erro');

  const w2 = loaded.envelope.world;
  assert.equal(w2.map.decor.length, origDecorCount, 'Quantidade de decor deve bater após load');
  assert.equal(
    w2.map.meadowPatches.length,
    origMeadowCount,
    'Quantidade de meadowPatches deve bater após load'
  );
  assert.equal(
    w2.map.decor.filter((d) => d.flipX === -1).length,
    origFlipNeg,
    'flipX=-1 deve ser preservado em decorC'
  );

  const loadedTree = w2.resources.find((r) => r.id === tree.id)!;
  assert.equal(loadedTree.x, origTreeX);
  assert.equal(loadedTree.y, origTreeY);
  assert.equal(loadedTree.treeStage, 'stump');
  assert.equal(loadedTree.hitFlash, 0.25);
  assert.equal(loadedTree.shakeTimer, 0.18);
  assert.equal(loadedTree.fallProgress, 0.52);
  assert.equal(loadedTree.fallDirection, -1);
  assert.equal(loadedTree.growthProgress, 0.4);
  assert.equal(loadedTree.regenTimer, 12.5);
  assert.ok(
    Number.isFinite(loadedTree.swayOffset) && loadedTree.swayOffset >= 0 && loadedTree.swayOffset < 6.3,
    'swayOffset deve ser reidratado deterministicamente'
  );

  const untouched = w2.resources.find((r) => r.id !== tree.id && r.kind === 'tree')!;
  assert.equal(untouched.hitFlash, 0);
  assert.equal(untouched.shakeTimer, 0);
  assert.equal(untouched.fallProgress, 0);
  assert.equal(untouched.fallDirection, 1);
  assert.equal(untouched.growthProgress, 1);
  assert.equal(untouched.regenTimer, 0);
  assert.equal(untouched.treeStage, 'adult');
});

test('v0.30.3: load permanece 100% retrocompatível com saves legados (decor/meadowPatches verbosos)', () => {
  const world = createWorldState(404404, 'winding_river');
  const legacyPayload = {
    saveVersion: 1,
    savedAt: new Date().toISOString(),
    world: JSON.parse(JSON.stringify(world)),
  };
  // Simula recurso antigo sem campos visuais novos
  delete legacyPayload.world.resources[0].swayOffset;
  delete legacyPayload.world.resources[0].hitFlash;
  delete legacyPayload.world.resources[0].shakeTimer;

  const parsed = parseWorldSaveJson(JSON.stringify(legacyPayload));
  assert.ok(parsed.ok, 'Save legado com decor/meadowPatches verbosos deve continuar carregando');
  assert.equal(parsed.envelope.world.map.decor.length, world.map.decor.length);
  assert.equal(parsed.envelope.world.map.meadowPatches.length, world.map.meadowPatches.length);
  assert.equal(parsed.envelope.world.resources[0].hitFlash, 0);
  assert.equal(parsed.envelope.world.resources[0].shakeTimer, 0);
  assert.ok(Number.isFinite(parsed.envelope.world.resources[0].swayOffset));
});

test('v0.30.3: pruneWorldHistoryDaily poda clãs extintos sem vínculo, limpa relações de mortos e expira não-familiares antigos', () => {
  const world = createWorldState(505505, 'winding_river');
  world.time.year = 30;
  const humans = world.agents.filter((a) => a.species === 'human');
  const living = humans[0];
  const oldFriendDead = humans[1];
  const recentFriendDead = humans[2];
  const spouseDead = humans[3];
  const deadWithRels = humans[4];

  oldFriendDead.alive = false;
  oldFriendDead.deathYear = 10; // 20 anos mortos (> 15)
  recentFriendDead.alive = false;
  recentFriendDead.deathYear = 22; // 8 anos mortos (<= 15)
  spouseDead.alive = false;
  spouseDead.deathYear = 2; // 28 anos mortos, mas é cônjuge!
  living.partnerId = spouseDead.id;

  living.relationships = {
    [oldFriendDead.id]: { targetId: oldFriendDead.id, affinity: 55, relation: 'friend' },
    [recentFriendDead.id]: { targetId: recentFriendDead.id, affinity: 55, relation: 'friend' },
    [spouseDead.id]: { targetId: spouseDead.id, affinity: 80, relation: 'partner' },
  };

  deadWithRels.alive = false;
  deadWithRels.deathYear = 29;
  deadWithRels.relationships = {
    [living.id]: { targetId: living.id, affinity: 40, relation: 'friend' },
  };

  const makeClan = (id: string, extinct: boolean): Clan => ({
    id,
    name: id,
    surname: id,
    founderId: living.id,
    leaderId: living.id,
    originClanId: null,
    foundedDay: 1,
    foundedYear: 1,
    crest: {
      shield: 'heater',
      pattern: 'solid',
      symbol: 'oak',
      primaryColor: '#445566',
      secondaryColor: '#e0d0b0',
    },
    extinct,
  });

  world.clans = [
    makeClan('clan_active', false),
    makeClan('clan_extinct_orphan', true),
    makeClan('clan_extinct_memorial', true),
    makeClan('clan_extinct_prot', true),
  ];
  world.structures.push({
    ...world.structures[0],
    id: 'str_tomb_mem',
    kind: 'memorial_family_tomb',
    memorialClanId: 'clan_extinct_memorial',
  });
  const protDead = {
    ...humans[0],
    id: 'hum_prot_dead_v0303',
    alive: false,
    deathYear: 10,
    isProtagonist: true,
    clanId: 'clan_extinct_prot',
    relationships: {},
  };
  world.agents.push(protDead);
  world.protagonistIds.push(protDead.id);

  const res = pruneWorldHistoryDaily(world);
  assert.ok(res.prunedClans >= 1, 'Deve podar clã extinto órfão');
  assert.ok(!world.clans.some((c) => c.id === 'clan_extinct_orphan'));
  assert.ok(world.clans.some((c) => c.id === 'clan_active'));
  assert.ok(world.clans.some((c) => c.id === 'clan_extinct_memorial'));
  assert.ok(world.clans.some((c) => c.id === 'clan_extinct_prot'));

  assert.equal(Object.keys(deadWithRels.relationships).length, 0, 'Mortos têm relationships zerados');
  assert.equal(
    living.relationships[oldFriendDead.id],
    undefined,
    'Não-familiar morto há > 15 anos deve expirar'
  );
  assert.ok(
    living.relationships[recentFriendDead.id],
    'Amigo morto há <= 15 anos deve ser preservado'
  );
  assert.ok(living.relationships[spouseDead.id], 'Cônjuge nunca deve ser podado');
});

test('v0.30.3: compactChroniclesHistory impõe teto estável <= 45 e é idempotente', () => {
  const chapters: ChronicleChapter[] = [];
  for (let y = 1; y <= 115; y++) {
    chapters.push({
      id: `chr_${y}`,
      year: y,
      eraLabel: 'Era do Vale',
      title: `Capítulo ${y}`,
      summary: `Resumo do ano ${y}.`,
      highlights: [`Marco ${y}`],
      vignetteKind: 'season',
      statsSnapshot: {
        population: 10 + (y % 20),
        birthsOrNewcomers: 2,
        deaths: 1,
        houses: 3 + Math.floor(y / 10),
        clans: 2,
      },
    });
  }

  const first = compactChroniclesHistory(chapters);
  assert.ok(first.compactedCount > 0);
  assert.ok(
    first.chronicles.length <= MAX_DETAILED_CHRONICLES + MAX_ERA_SUMMARIES,
    `Crônicas devem ficar <= 45 (atual: ${first.chronicles.length})`
  );
  assert.ok(
    first.chronicles.some((c) => c.id.startsWith('era_archive_')),
    'Anos antigos devem virar resumos de era'
  );
  assert.ok(
    first.chronicles.some((c) => c.year === 115 && c.id === 'chr_115'),
    'Últimos capítulos detalhados devem ser preservados intactos'
  );

  const second = compactChroniclesHistory(first.chronicles);
  assert.equal(second.compactedCount, 0, 'Compactação deve ser idempotente');
  assert.equal(second.chronicles.length, first.chronicles.length);
});

test('v0.30.3: getCachedFogBytes reutiliza Uint8Array por referência e invalida ao revelar névoa ou ativar Olho Divino', () => {
  const world = createWorldState(606606, 'winding_river');
  const renderer = createWorldRenderer();

  world.divineEyeActive = false;
  const bytes1 = getCachedFogBytes(renderer, world);
  const bytes2 = getCachedFogBytes(renderer, world);
  assert.ok(bytes1 instanceof Uint8Array);
  assert.equal(bytes1, bytes2, 'Mesma referência de exploredData deve retornar o mesmo Uint8Array');

  const mutableBytes = base64ToUint8Array(world.fogOfWar!.exploredData);
  const changed = revealFogAroundPosition(mutableBytes, 500, 500, 600);
  assert.ok(changed, 'Células em (500, 500) devem ser reveladas');
  world.fogOfWar!.exploredData = uint8ArrayToBase64(mutableBytes);
  const bytes3 = getCachedFogBytes(renderer, world);
  assert.ok(bytes3 instanceof Uint8Array);
  assert.notEqual(bytes3, bytes1, 'Alteração em exploredData deve invalidar e recriar o cache');

  world.divineEyeActive = true;
  assert.equal(
    getCachedFogBytes(renderer, world),
    undefined,
    'Olho Divino ativo deve retornar undefined sem decodificar base64'
  );
});
