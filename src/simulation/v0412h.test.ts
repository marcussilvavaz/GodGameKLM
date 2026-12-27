import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import { createRng } from './mapGenerator';
import {
  MAX_STALL_TENTS,
  initializeMarketStallInventory,
} from './economy';
import {
  generateCurrentDungeonRoom,
  retreatDungeonRunEarly,
} from './dungeons';
import { foundGoblinCamp } from './goblins';
import {
  SAVE_VERSION,
  parseWorldSaveJson,
  serializeWorldSave,
} from '../storage/saveManager';
import type {
  ActiveDungeonRun,
  CraftedItem,
  DungeonSite,
  GuildParty,
  LootPouch,
  MerchantCaravanState,
  SpecialItem,
  Structure,
  WorldState,
} from '../types/world';

const CAM = { x: 2400, y: 2400, zoom: 1 };

function stripSavedAt(json: string): unknown {
  const parsed = JSON.parse(json) as Record<string, unknown>;
  delete parsed.savedAt;
  return parsed;
}

function collectJsonDiffs(
  a: unknown,
  b: unknown,
  path = '',
  out: string[] = [],
  maxDiffs = 30
): string[] {
  if (out.length >= maxDiffs) return out;
  if (Object.is(a, b)) return out;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') {
    out.push(`${path}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
    return out;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      out.push(
        `${path}: length ${Array.isArray(a) ? a.length : 'non-array'} -> ${Array.isArray(b) ? b.length : 'non-array'}`
      );
      return out;
    }
    for (let i = 0; i < a.length; i++) {
      collectJsonDiffs(a[i], b[i], `${path}[${i}]`, out, maxDiffs);
      if (out.length >= maxDiffs) break;
    }
    return out;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(objA), ...Object.keys(objB)]);
  for (const k of keys) {
    if (k === 'savedAt') continue;
    const hasA = Object.prototype.hasOwnProperty.call(objA, k);
    const hasB = Object.prototype.hasOwnProperty.call(objB, k);
    if (hasA !== hasB) {
      out.push(
        `${path ? `${path}.${k}` : k}: ${hasA ? JSON.stringify(objA[k]) : 'ausente'} -> ${hasB ? JSON.stringify(objB[k]) : 'ausente'}`
      );
      if (out.length >= maxDiffs) break;
      continue;
    }
    collectJsonDiffs(objA[k], objB[k], path ? `${path}.${k}` : k, out, maxDiffs);
    if (out.length >= maxDiffs) break;
  }
  return out;
}

function clearWater(world: WorldState): void {
  world.map.river = [];
  world.map.lakes = [];
  if (world.map.archetype === 'green_island') {
    world.map.archetype = 'winding_river';
    world.map.islandCenter = undefined;
    world.map.islandRadii = undefined;
    world.map.coastHarmonics = undefined;
  }
}

function stabilizeBaseWorld(world: WorldState): WorldState {
  clearWater(world);
  const s = serializeWorldSave(world, CAM);
  const p = parseWorldSaveJson(s.json);
  assert.equal(p.ok, true, 'stabilizeBaseWorld: parse falhou');
  if (!p.ok) throw new Error('unreachable');
  return p.envelope.world;
}

/**
 * Compara o snapshot global completo (ignorando apenas `savedAt`) em duas gravações seguidas:
 * serialize #1 -> parse #1 -> serialize #2 -> parse #2 -> serialize #3.
 */
function assertZeroGlobalDiffTwoPasses(
  world: WorldState,
  label: string
): {
  parsedWorld1: WorldState;
  parsedWorld2: WorldState;
  migrated1: boolean;
  migrated2: boolean;
  json1: string;
  json2: string;
  json3: string;
} {
  const s1 = serializeWorldSave(world, CAM);
  const p1 = parseWorldSaveJson(s1.json);
  assert.equal(p1.ok, true, `${label}: parse #1 falhou`);
  if (!p1.ok) throw new Error('unreachable');

  const s2 = serializeWorldSave(p1.envelope.world, CAM);
  const diffs12 = collectJsonDiffs(stripSavedAt(s1.json), stripSavedAt(s2.json));
  assert.equal(
    diffs12.length,
    0,
    `${label}: passada #1 (s1 -> p1 -> s2) teve ${diffs12.length} diff(s):\n${diffs12.join('\n')}`
  );

  const p2 = parseWorldSaveJson(s2.json);
  assert.equal(p2.ok, true, `${label}: parse #2 falhou`);
  if (!p2.ok) throw new Error('unreachable');

  const s3 = serializeWorldSave(p2.envelope.world, CAM);
  const diffs23 = collectJsonDiffs(stripSavedAt(s2.json), stripSavedAt(s3.json));
  assert.equal(
    diffs23.length,
    0,
    `${label}: passada #2 (s2 -> p2 -> s3) teve ${diffs23.length} diff(s):\n${diffs23.join('\n')}`
  );

  assert.equal(p1.envelope.saveVersion, SAVE_VERSION);
  assert.equal(SAVE_VERSION, 1);
  const rawSaveObj = JSON.parse(s1.json) as { world: Record<string, unknown> };
  assert.equal(
    Object.prototype.hasOwnProperty.call(rawSaveObj.world, 'dangerZones'),
    false,
    `${label}: world.dangerZones deve ocupar 0 bytes no JSON`
  );

  return {
    parsedWorld1: p1.envelope.world,
    parsedWorld2: p2.envelope.world,
    migrated1: p1.migrated,
    migrated2: p2.migrated,
    json1: s1.json,
    json2: s2.json,
    json3: s3.json,
  };
}

function createBaseCaravan(
  villageId: string,
  overrides?: Partial<MerchantCaravanState>
): MerchantCaravanState {
  return {
    id: 'caravan_v0412h_1',
    merchantName: 'Toren Mercador',
    x: 2450,
    y: 2380,
    anchorX: 2400,
    anchorY: 2400,
    facing: 1,
    phase: 'parked',
    arrivedDay: 12,
    departDay: 15,
    coins: 261,
    markupMultiplier: 1.2,
    craftedStock: [],
    materialsOffer: {},
    medicineOffer: 0,
    potionOffer: 0,
    fogMapOffer: 1,
    specialItem: null,
    lastTradeDay: 12,
    targetVillageId: villageId,
    travelerAlive: true,
    travelerHp: 36,
    travelerMaxHp: 36,
    travelerFacing: 1,
    travelerCombatCooldown: 0,
    travelerWalkPhase: 0,
    ambushActive: false,
    ...overrides,
  };
}

test('v0.41.2h-1: merchantCaravan (materialsOffer passo 15.000, markupMultiplier seguro, não-mutação e regressões v0.41.2g)', () => {
  const world = stabilizeBaseWorld(createWorldState(412801, 'winding_river', 'classic', { mapSize: '5x5' }));
  const village = world.villages[0];

  // 1) Caso exato do passo 15.000: os 4 materiais zerados em runtime
  const step15kOffer = {
    arcaneCrystal: 0,
    granite: 0,
    hardwood: 0,
    ironOre: 0,
  };
  world.merchantCaravan = createBaseCaravan(village.id, {
    materialsOffer: step15kOffer,
    escortPartyId: null,
    travelerWalkPhase: 381.1390000000034,
  });

  const resStep15k = assertZeroGlobalDiffTwoPasses(world, 'v0412h-1-step15k');
  assert.equal(resStep15k.migrated1, false);
  assert.deepEqual(resStep15k.parsedWorld1.merchantCaravan?.materialsOffer, {});
  // Não-mutação em memória: objeto original segue com os 4 zeros
  assert.deepEqual(world.merchantCaravan.materialsOffer, {
    arcaneCrystal: 0,
    granite: 0,
    hardwood: 0,
    ironOre: 0,
  });
  // Regressões v0.41.2g preservadas
  assert.equal(
    Object.prototype.hasOwnProperty.call(resStep15k.parsedWorld1.merchantCaravan ?? {}, 'escortPartyId'),
    true
  );
  assert.equal(resStep15k.parsedWorld1.merchantCaravan?.escortPartyId, null);
  assert.equal(resStep15k.parsedWorld1.merchantCaravan?.travelerWalkPhase, 381.1390000000034);

  // 2) Cenário misto (positivo, zero, fracionário, negativo, NaN/Infinity em memória, chave inválida)
  const mixedOffer = {
    ironOre: 3,
    hardwood: 0,
    granite: 2.9,
    arcaneCrystal: 0.5,
    stone: -2,
    fiber: Number.NaN,
    monsterPart: Number.POSITIVE_INFINITY,
    pedraFalsa: 7,
  } as unknown as MerchantCaravanState['materialsOffer'];

  world.merchantCaravan = createBaseCaravan(village.id, {
    materialsOffer: mixedOffer,
    markupMultiplier: 1.0,
    travelerWalkPhase: -0,
  });
  // escortPartyId ausente (não deve ser injetado)
  delete world.merchantCaravan.escortPartyId;

  const resMixed = assertZeroGlobalDiffTwoPasses(world, 'v0412h-1-mixed');
  assert.deepEqual(resMixed.parsedWorld1.merchantCaravan?.materialsOffer, {
    ironOre: 3,
    granite: 2,
  });
  assert.equal(resMixed.parsedWorld1.merchantCaravan?.markupMultiplier, 1);
  assert.equal(
    Object.prototype.hasOwnProperty.call(resMixed.parsedWorld1.merchantCaravan ?? {}, 'escortPartyId'),
    false,
    'escortPartyId ausente não deve ser injetado'
  );
  assert.equal(
    Object.is(resMixed.parsedWorld1.merchantCaravan?.travelerWalkPhase, 0),
    true,
    '-0 deve normalizar para +0'
  );
  // Não-mutação em memória
  assert.equal(world.merchantCaravan.materialsOffer.hardwood, 0);
  assert.equal(world.merchantCaravan.materialsOffer.granite, 2.9);
  assert.equal(world.merchantCaravan.materialsOffer.arcaneCrystal, 0.5);
  assert.equal(Number.isNaN(world.merchantCaravan.materialsOffer.fiber), true);
  assert.equal(world.merchantCaravan.materialsOffer.monsterPart, Number.POSITIVE_INFINITY);
  assert.equal((world.merchantCaravan.materialsOffer as Record<string, unknown>).pedraFalsa, 7);

  // 3) markupMultiplier positivo pequeno (0.004) nunca vira 0 e permanece idempotente
  world.merchantCaravan = createBaseCaravan(village.id, {
    markupMultiplier: 0.004,
    materialsOffer: { ironOre: 2 },
  });
  const resTinyMarkup = assertZeroGlobalDiffTwoPasses(world, 'v0412h-1-tiny-markup');
  assert.ok(resTinyMarkup.parsedWorld1.merchantCaravan, 'caravana com markup 0.004 não pode ser descartada');
  assert.equal(
    resTinyMarkup.parsedWorld1.merchantCaravan?.markupMultiplier,
    0.01,
    'markupMultiplier 0.004 deve ser piso 0.01 (nunca 0)'
  );
  assert.equal(
    resTinyMarkup.parsedWorld2.merchantCaravan?.markupMultiplier,
    0.01,
    'markupMultiplier 0.01 deve sobreviver à 2ª carga'
  );
  assert.equal(world.merchantCaravan.markupMultiplier, 0.004, 'não-mutação de markupMultiplier em memória');

  // 4) markupMultiplier ausente/inválido (em memória antes de JSON.stringify e via JSON cru)
  for (const badMarkup of [undefined, 0, -0.5, 9, Number.NaN, Number.POSITIVE_INFINITY]) {
    const badCaravan = createBaseCaravan(village.id, {
      markupMultiplier: badMarkup as unknown as number,
    });
    world.merchantCaravan = badCaravan;
    const resBadMem = assertZeroGlobalDiffTwoPasses(world, `v0412h-1-bad-markup-mem-${String(badMarkup)}`);
    assert.equal(
      resBadMem.parsedWorld1.merchantCaravan,
      null,
      `markup inválido em memória (${String(badMarkup)}) deve cair para null de forma idempotente`
    );
  }
  // Via JSON cru diretamente no parser (contrato defensivo migrated: true)
  world.merchantCaravan = createBaseCaravan(village.id, { markupMultiplier: 1.2 });
  const rawBaseJson = serializeWorldSave(world, CAM).json;
  for (const badRawMarkup of [undefined, 0, -1, 6, '1.2']) {
    const mutatedRaw = JSON.parse(rawBaseJson) as { world: { merchantCaravan: Record<string, unknown> } };
    if (badRawMarkup === undefined) {
      delete mutatedRaw.world.merchantCaravan.markupMultiplier;
    } else {
      mutatedRaw.world.merchantCaravan.markupMultiplier = badRawMarkup;
    }
    const parsedBad = parseWorldSaveJson(JSON.stringify(mutatedRaw));
    assert.equal(parsedBad.ok, true);
    if (!parsedBad.ok) return;
    assert.equal(parsedBad.migrated, true);
    assert.equal(parsedBad.envelope.world.merchantCaravan, null);
  }

  // 5) travelerCombatCooldown intacto no serializer e zerado no load (contrato existente)
  world.merchantCaravan = createBaseCaravan(village.id, {
    travelerCombatCooldown: 2.5,
    materialsOffer: { ironOre: 1, hardwood: 0 },
  });
  const sCooldown = serializeWorldSave(world, CAM);
  const rawCooldownObj = JSON.parse(sCooldown.json) as {
    world: { merchantCaravan: { travelerCombatCooldown: number; materialsOffer: Record<string, number> } };
  };
  assert.equal(
    rawCooldownObj.world.merchantCaravan.travelerCombatCooldown,
    2.5,
    'travelerCombatCooldown deve permanecer intacto no serializer'
  );
  assert.deepEqual(rawCooldownObj.world.merchantCaravan.materialsOffer, { ironOre: 1 });
  const pCooldown = parseWorldSaveJson(sCooldown.json);
  assert.equal(pCooldown.ok, true);
  if (!pCooldown.ok) return;
  assert.equal(
    pCooldown.envelope.world.merchantCaravan?.travelerCombatCooldown,
    2.5,
    'v0.41.2i: travelerCombatCooldown finito preservado simetricamente no load'
  );
  assertZeroGlobalDiffTwoPasses(pCooldown.envelope.world, 'v0412h-1-post-cooldown-preserve');
});

test('v0.41.2h-2: lootPouches, dungeonRuns ativos (blockLoot/securedLoot/divineModifiers) e diagnóstico de recuo só com materiais', () => {
  const world = stabilizeBaseWorld(createWorldState(412802, 'winding_river', 'classic', { mapSize: '5x5' }));
  const village = world.villages[0];
  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human');
  const heroA = aliveHumans[0];
  const heroB = aliveHumans[1];

  // 1) lootPouches: claimed: true, sem materials (undefined), e misto com 0/0.5/NaN/Infinity/inválido + flags
  const pouchClaimed: LootPouch = {
    id: 'pouch_claimed',
    x: village.centerX + 40,
    y: village.centerY + 40,
    coins: 12,
    dungeonLoot: 0,
    rarity: 'Comum',
    isHighRarity: false,
    createdDay: 3,
    expiresDay: 10,
    claimed: true,
  };
  const pouchNoMaterials: LootPouch = {
    id: 'pouch_no_mats',
    x: village.centerX + 80,
    y: village.centerY + 40,
    coins: 25,
    dungeonLoot: 0,
    rarity: 'Comum',
    isHighRarity: false,
    createdDay: 4,
    expiresDay: 11,
    claimed: false,
  };
  const pouchMixedMaterials: LootPouch = {
    id: 'pouch_mixed',
    x: village.centerX + 120,
    y: village.centerY + 40,
    coins: 18,
    dungeonLoot: 0,
    rarity: 'Raro',
    isHighRarity: true,
    createdDay: 4,
    expiresDay: 11,
    claimed: false,
    neverExpires: true,
    tornMap: false,
    materials: {
      ironOre: 2,
      hardwood: 0,
      granite: 0.5,
      stone: -1,
      fiber: Number.NaN,
      monsterPart: Number.POSITIVE_INFINITY,
      chaveInvalida: 9,
    } as unknown as LootPouch['materials'],
  };
  world.lootPouches = [pouchClaimed, pouchNoMaterials, pouchMixedMaterials];

  // 2) ActiveDungeonRun com blockLoot/securedLoot mistos e divineModifiers (ambos false)
  const dungeon = (world.dungeons ?? []).find((d) => d.theme === 'spider_den');
  assert.ok(dungeon, 'mundo base deve conter portal spider_den');
  dungeon.deepestReachedFloor = 5;
  dungeon.activeRunId = 'run_v0412h_false';
  if (world.highestVisitedFloorByTheme) {
    world.highestVisitedFloorByTheme.spider_den = 5;
  }

  const validRelic: SpecialItem = {
    id: 'relic_v0412h_1',
    name: 'Lâmina da Vigília',
    effect: 'swift',
    weaponKind: 'sword',
  };
  const invalidRelic = { id: 123, name: null } as unknown as SpecialItem;

  const runFalseMods: ActiveDungeonRun = {
    id: 'run_v0412h_false',
    dungeonId: dungeon.id,
    theme: 'spider_den',
    villageId: village.id,
    guildPartyId: null,
    memberIds: [heroA.id, heroB.id],
    floor: 5,
    startFloor: 1,
    roomIndex: 1,
    totalRooms: 4,
    seed: 91234,
    phase: 'combat',
    phaseTimerSec: 2.345,
    startedDay: 4,
    blockLoot: {
      coins: 15.8,
      materials: {
        ironOre: 3.7,
        hardwood: 0,
        granite: 0.5,
        stone: -4,
        fiber: Number.NaN,
        monsterPart: Number.POSITIVE_INFINITY,
        invalido: 5,
      } as unknown as ActiveDungeonRun['blockLoot']['materials'],
      rarityBoost: 1.9,
    },
    securedLoot: {
      coins: 40.4,
      materials: {
        monsterPart: 2.6,
        hardwood: 0,
        arcaneCrystal: 0.4,
        volcanic: 3,
      } as unknown as ActiveDungeonRun['securedLoot']['materials'],
      items: [validRelic, invalidRelic],
    },
    divineModifiers: {
      valorUntilSec: 12,
      guardianFury: false,
      safeRefuge: false,
    },
    roomMonsters: [],
  };
  generateCurrentDungeonRoom(runFalseMods, false, 1);
  world.dungeonRuns = [runFalseMods];

  const resFalseMods = assertZeroGlobalDiffTwoPasses(world, 'v0412h-2-pouches-and-run-false-mods');
  // Pouches: claimed descartado só na cópia; sem materials virou {}; misto sanitizado
  assert.equal(world.lootPouches.length, 3, 'world.lootPouches em memória não pode ser mutado');
  assert.equal(pouchNoMaterials.materials, undefined, 'pouch sem materials em memória não pode ser mutado');
  assert.equal(pouchMixedMaterials.materials?.hardwood, 0, 'pouch misto em memória não pode ser mutado');
  assert.equal(resFalseMods.parsedWorld1.lootPouches?.length, 2);
  const loadedNoMats = resFalseMods.parsedWorld1.lootPouches?.find((p) => p.id === 'pouch_no_mats');
  const loadedMixed = resFalseMods.parsedWorld1.lootPouches?.find((p) => p.id === 'pouch_mixed');
  assert.deepEqual(loadedNoMats?.materials, {});
  assert.deepEqual(loadedMixed?.materials, { ironOre: 2 });
  assert.equal(loadedMixed?.neverExpires, true);
  assert.equal(loadedMixed?.tornMap, false);

  // DungeonRun (false mods): materiais e escalares higienizados; false omitidos; sem mutação
  const loadedRunFalse = resFalseMods.parsedWorld1.dungeonRuns?.[0];
  assert.ok(loadedRunFalse);
  assert.equal(loadedRunFalse.blockLoot.coins, 15);
  assert.equal(loadedRunFalse.blockLoot.rarityBoost, 1);
  assert.deepEqual(loadedRunFalse.blockLoot.materials, { ironOre: 3 });
  assert.equal(loadedRunFalse.securedLoot.coins, 40);
  assert.deepEqual(loadedRunFalse.securedLoot.materials, { monsterPart: 2 });
  assert.equal(loadedRunFalse.securedLoot.items.length, 1);
  assert.equal(loadedRunFalse.securedLoot.items[0].id, validRelic.id);
  assert.deepEqual(loadedRunFalse.divineModifiers, { valorUntilSec: 12 });
  // Não-mutação em memória
  assert.equal(runFalseMods.blockLoot.materials.hardwood, 0);
  assert.equal(runFalseMods.divineModifiers?.guardianFury, false);
  assert.equal(runFalseMods.divineModifiers?.safeRefuge, false);

  // 3) Caso separado: divineModifiers com ambos true durante expedição em andamento
  dungeon.activeRunId = 'run_v0412h_true';
  const runTrueMods: ActiveDungeonRun = {
    ...runFalseMods,
    id: 'run_v0412h_true',
    blockLoot: { coins: 10, materials: { granite: 2 }, rarityBoost: 0 },
    securedLoot: { coins: 0, materials: { ironOre: 4 }, items: [] },
    divineModifiers: {
      valorUntilSec: 18,
      curseUntilSec: 6,
      guardianFury: true,
      safeRefuge: true,
    },
    roomMonsters: [],
  };
  generateCurrentDungeonRoom(runTrueMods, false, 1);
  world.dungeonRuns = [runTrueMods];

  const resTrueMods = assertZeroGlobalDiffTwoPasses(world, 'v0412h-2-run-true-mods');
  assert.deepEqual(resTrueMods.parsedWorld1.dungeonRuns?.[0]?.divineModifiers, {
    valorUntilSec: 18,
    curseUntilSec: 6,
    guardianFury: true,
    safeRefuge: true,
  });

  // 4) Teste diagnóstico (sem alterar regra de gameplay): recuo antecipado com securedLoot só de materiais
  const diagWorld = stabilizeBaseWorld(createWorldState(412803, 'winding_river', 'classic', { mapSize: '5x5' }));
  const diagVillage = diagWorld.villages[0];
  const diagHeroes = diagWorld.agents.filter((a) => a.alive && a.species === 'human').slice(0, 2);
  const diagDungeon = (diagWorld.dungeons ?? []).find((d) => d.theme === 'spider_den');
  assert.ok(diagDungeon, 'mundo diagnóstico deve conter portal spider_den');
  const ironBefore = diagVillage.materials?.ironOre ?? 0;
  const partBefore = diagVillage.materials?.monsterPart ?? 0;
  const diagRun: ActiveDungeonRun = {
    id: 'run_diag_materials_only',
    dungeonId: diagDungeon.id,
    theme: 'spider_den',
    villageId: diagVillage.id,
    guildPartyId: null,
    memberIds: diagHeroes.map((h) => h.id),
    floor: 6,
    startFloor: 1,
    roomIndex: 1,
    totalRooms: 4,
    seed: 5511,
    phase: 'combat',
    phaseTimerSec: 1,
    startedDay: 2,
    blockLoot: { coins: 10, materials: { stone: 2 }, rarityBoost: 0 },
    securedLoot: {
      coins: 0,
      materials: { ironOre: 4, monsterPart: 2 },
      items: [],
    },
    roomMonsters: [],
  };
  for (const h of diagHeroes) {
    h.inDungeonId = diagDungeon.id;
  }
  diagWorld.dungeonRuns = [diagRun];

  retreatDungeonRunEarly(diagWorld, diagRun, 'teste diagnóstico', createRng(4128));

  // Diagnóstico confirmado (dungeons.ts:1078): deliverSecuredLoot verifica apenas coins > 0 || items.length > 0,
  // portanto materiais isolados em securedLoot NÃO são entregues à aldeia no recuo antecipado.
  assert.equal(diagVillage.materials?.ironOre ?? 0, ironBefore);
  assert.equal(diagVillage.materials?.monsterPart ?? 0, partBefore);
});

test('v0.41.2h-3: barracas (legada, em obra vazia/parcial e transição false->true), cofre, bag, acampamentos e guildParties', () => {
  assert.equal(MAX_STALL_TENTS, 2, 'limite real de tendas da barraquinha deve ser MAX_STALL_TENTS = 2');

  const world = stabilizeBaseWorld(createWorldState(412804, 'winding_river', 'classic', { mapSize: '5x5' }));
  const village = world.villages[0];
  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human');
  const heroA = aliveHumans[0];
  const heroB = aliveHumans[1];

  const craftedSword: CraftedItem = {
    id: 'crafted_v0412h_1',
    recipeId: 'iron_sword',
    name: 'Espada de Ferro Polido',
    slot: 'weapon',
    weaponKind: 'sword',
    tier: 'iron',
    rarity: 'Raro',
    durability: 100,
    maxDurability: 100,
    baseValue: 30,
    price: 36,
    bonuses: { attackBonus: 2 },
    requirements: {},
  };
  const vaultRelic: SpecialItem = {
    id: 'vault_relic_v0412h_1',
    name: 'Adaga Brasa',
    effect: 'fire_damage',
    weaponKind: 'dagger',
  };

  // A) Barraca em obra vazia (padrão engine.ts:1720-1740)
  const stallEmptyWip: Structure = {
    id: 'stall_wip_empty',
    kind: 'market_stall',
    name: 'Barraquinha em Obra',
    villageId: village.id,
    x: village.centerX + 90,
    y: village.centerY + 40,
    buildProgress: 0.4,
    complete: false,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#B85D3B',
    woodTone: '#8E623C',
    variant: 0,
    stallCoins: 0,
    stallFood: 0,
    stallPelts: 0,
    stallGearStock: 0,
    stallSpecialItem: null,
    stallCraftedItems: [craftedSword],
  };

  // B) Barraca em obra parcial 1: somente stallTents: 0 (sem stallGearInventory)
  const stallPartialTentsOnly: Structure = {
    id: 'stall_wip_tents_only',
    kind: 'market_stall',
    name: 'Barraquinha Tendas Zero',
    villageId: village.id,
    x: village.centerX + 140,
    y: village.centerY + 40,
    buildProgress: 0.5,
    complete: false,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#B85D3B',
    woodTone: '#8E623C',
    variant: 0,
    stallCoins: 0,
    stallFood: 0,
    stallPelts: 0,
    stallGearStock: 0,
    stallTents: 0,
    stallSpecialItem: null,
    stallCraftedItems: [],
  };

  // C) Barraca em obra parcial 2: somente stallGearInventory parcial (sem stallTents, stallGearStock: 0)
  const partialGearObj = {
    stoneWeapons: 1,
    shields: 0,
    ironWeapons: -1,
    woodArmor: Number.NaN,
    fakeSlot: 4,
  } as unknown as Structure['stallGearInventory'];
  const stallPartialGearOnly: Structure = {
    id: 'stall_wip_gear_only',
    kind: 'market_stall',
    name: 'Barraquinha Gear Parcial',
    villageId: village.id,
    x: village.centerX + 190,
    y: village.centerY + 40,
    buildProgress: 0.6,
    complete: false,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#B85D3B',
    woodTone: '#8E623C',
    variant: 0,
    stallCoins: 0,
    stallFood: 0,
    stallPelts: 0,
    stallGearStock: 0,
    stallGearInventory: partialGearObj,
    stallSpecialItem: null,
    stallCraftedItems: [],
  };

  // D) Guilda com cofre e relíquias
  const guildHall: Structure = {
    id: 'guild_v0412h_1',
    kind: 'adventurer_guild',
    name: 'Guilda dos Aventureiros',
    villageId: village.id,
    x: village.centerX - 110,
    y: village.centerY + 40,
    buildProgress: 1,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#4E6B8A',
    woodTone: '#7C5438',
    variant: 0,
    guildVault: [craftedSword],
    guildVaultRelics: [vaultRelic],
    lastQuestRefreshDay: 2,
  };

  world.structures.push(stallEmptyWip, stallPartialTentsOnly, stallPartialGearOnly, guildHall);

  // E) agent.bag + professionMastery
  heroA.bag = {
    hasCampTent: false,
    travelRations: 0,
    dungeonLoot: 0,
    potions: 1,
    spareRelic: null,
    spareCraftedItem: null,
    materials: {
      ironOre: 4,
      hardwood: 0,
      granite: 0.5,
      fiber: Number.NaN,
      monsterPart: Number.POSITIVE_INFINITY,
    },
  };
  heroA.professionMastery = {
    Sobrevivente: 5,
    Caçador: 0,
    Ferreiro: 2.8,
    Construtor: Number.NaN,
  } as unknown as typeof heroA.professionMastery;

  // F) goblinCamps + banditCamps
  foundGoblinCamp(world, createRng(412804));
  world.banditCamps = [
    {
      id: 'bc_v0412h_1',
      name: 'Covil da Estrada',
      chunkCol: 1,
      chunkRow: 1,
      biomeTheme: 'whispering_woods',
      centerX: village.centerX - 520,
      centerY: village.centerY - 320,
      tentIds: [],
      plunder: 15,
      foundedDay: 2,
      state: 'active',
      destroyedDay: null,
      respawnAfterDays: 20,
      lastPatrolDay: 2,
      lastExtortDay: 1,
      initialBandSize: 4,
      food: 10,
      defeatedBanditIds: ['bandit_1'],
      lastLeaderDeathDay: null,
    },
  ];

  // G) guildParties: recém-criada ({} + null), expedição válida (com ActiveDungeonRun real), e malformada (com NaN/Infinity em memória)
  const spiderDungeon = (world.dungeons ?? []).find((d) => d.theme === 'spider_den');
  const cryptDungeon = (world.dungeons ?? []).find((d) => d.theme === 'cursed_crypt');
  assert.ok(spiderDungeon && cryptDungeon, 'mundo base deve conter portais spider_den e cursed_crypt');
  spiderDungeon.deepestReachedFloor = 3;
  cryptDungeon.deepestReachedFloor = 5;
  cryptDungeon.activeRunId = 'run_valid_1';
  if (world.highestVisitedFloorByTheme) {
    world.highestVisitedFloorByTheme.spider_den = 3;
    world.highestVisitedFloorByTheme.cursed_crypt = 5;
  }

  const validRun: ActiveDungeonRun = {
    id: 'run_valid_1',
    dungeonId: cryptDungeon.id,
    theme: 'cursed_crypt',
    villageId: village.id,
    guildPartyId: 'gp_v0412h_run',
    memberIds: [heroB.id],
    floor: 5,
    startFloor: 1,
    roomIndex: 0,
    totalRooms: 4,
    seed: 77412,
    phase: 'combat',
    phaseTimerSec: 1.5,
    startedDay: 3,
    blockLoot: { coins: 10, materials: {}, rarityBoost: 0 },
    securedLoot: { coins: 20, materials: { ironOre: 1 }, items: [] },
    roomMonsters: [],
  };
  generateCurrentDungeonRoom(validRun, false, 1);
  heroB.inDungeonId = cryptDungeon.id;
  world.dungeonRuns = [validRun];

  const gpNew: GuildParty = {
    id: 'gp_v0412h_new',
    name: 'Ordem Nova',
    villageId: village.id,
    fame: 0,
    history: ['Dia 1: Fundada.'],
    leaderId: heroA.id,
    viceLeaderId: heroB.id,
    contractorIds: [],
    activeQuestId: null,
    status: 'idle',
    inDungeonId: null,
    activeDungeonRunId: null,
    deepestFloorByTheme: {},
    questsCompleted: 0,
    questsFailed: 0,
    defeatMarks: 0,
  };
  const gpActiveRun: GuildParty = {
    id: 'gp_v0412h_run',
    name: 'Batedores da Cripta',
    villageId: village.id,
    fame: 20,
    history: ['Dia 3: Em incursão.'],
    leaderId: heroB.id,
    viceLeaderId: null,
    contractorIds: [],
    activeQuestId: null,
    status: 'in_dungeon',
    inDungeonId: cryptDungeon.id,
    activeDungeonRunId: validRun.id,
    deepestFloorByTheme: { cursed_crypt: 5, spider_den: 0 },
    questsCompleted: 2,
    questsFailed: 0,
    defeatMarks: 0,
  };
  const malformedDeepest = {
    spider_den: 3.9,
    cursed_crypt: -2,
    volcanic_cavern: Number.NaN,
    toxic_pit: Number.POSITIVE_INFINITY,
    fake_theme: 99,
    goblin_cave: 'abc',
  } as unknown as GuildParty['deepestFloorByTheme'];
  const gpMalformed: GuildParty = {
    id: 'gp_v0412h_malformed',
    name: 'Guarda Antiga',
    villageId: village.id,
    fame: 10,
    history: [],
    leaderId: heroA.id,
    viceLeaderId: null,
    contractorIds: [],
    activeQuestId: null,
    status: 'idle',
    inDungeonId: null,
    deepestFloorByTheme: malformedDeepest,
  };
  world.guildParties = [gpNew, gpActiveRun, gpMalformed];

  const res = assertZeroGlobalDiffTwoPasses(world, 'v0412h-3-all-structures-bags-guild');
  assert.equal(res.migrated1, false, 'barracas em obra e estruturas válidas não podem disparar migrated=true');

  // Conferir barraca em obra vazia
  const loadedEmptyWip = res.parsedWorld1.structures.find((s) => s.id === 'stall_wip_empty');
  assert.ok(loadedEmptyWip);
  assert.equal(Object.prototype.hasOwnProperty.call(loadedEmptyWip, 'stallTents'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(loadedEmptyWip, 'stallGearInventory'), false);
  assert.equal(loadedEmptyWip.stallCraftedItems?.length, 1);

  // Conferir barraca parcial 1 (só stallTents: 0)
  const loadedTentsOnly = res.parsedWorld1.structures.find((s) => s.id === 'stall_wip_tents_only');
  assert.ok(loadedTentsOnly);
  assert.equal(loadedTentsOnly.stallTents, 0);
  assert.equal(Object.prototype.hasOwnProperty.call(loadedTentsOnly, 'stallGearInventory'), false);

  // Conferir barraca parcial 2 (só stallGearInventory parcial, sem inventar chaves/parceiro e sem zerar stoneWeapons)
  const loadedGearOnly = res.parsedWorld1.structures.find((s) => s.id === 'stall_wip_gear_only');
  assert.ok(loadedGearOnly);
  assert.equal(Object.prototype.hasOwnProperty.call(loadedGearOnly, 'stallTents'), false);
  assert.deepEqual(loadedGearOnly.stallGearInventory, { stoneWeapons: 1, shields: 0 });
  assert.equal(
    (stallPartialGearOnly.stallGearInventory as unknown as Record<string, unknown>).fakeSlot,
    4,
    'stallGearInventory parcial em memória não pode ser mutado'
  );

  // Conferir transição complete: false -> true (initializeMarketStallInventory) sem duplicar/perder itens
  loadedEmptyWip.complete = true;
  loadedEmptyWip.buildProgress = 1;
  initializeMarketStallInventory(loadedEmptyWip, res.parsedWorld1, createRng(412804));
  assert.equal(loadedEmptyWip.stallTents, MAX_STALL_TENTS);
  assert.equal(loadedEmptyWip.stallGearStock, 4);
  assert.deepEqual(loadedEmptyWip.stallGearInventory, {
    stoneWeapons: 1,
    ironWeapons: 0,
    woodArmor: 1,
    stoneArmor: 1,
    ironArmor: 0,
    shields: 1,
  });
  assert.equal(
    loadedEmptyWip.stallCraftedItems?.length,
    1,
    'conclusão da barraca deve preservar stallCraftedItems existentes sem duplicar nem perder'
  );
  assert.equal(loadedEmptyWip.stallCraftedItems?.[0].id, craftedSword.id);
  const resAfterComplete = assertZeroGlobalDiffTwoPasses(res.parsedWorld1, 'v0412h-3-post-stall-complete');
  assert.equal(resAfterComplete.migrated1, false);

  // Conferir barraca concluída legada (sem stallTents/stallGearInventory) via JSON cru -> migra com MAX_STALL_TENTS=2
  const legacyWorldObj = JSON.parse(res.json1) as { world: { structures: Array<Record<string, unknown>> } };
  legacyWorldObj.world.structures.push({
    id: 'stall_legacy_completed',
    kind: 'market_stall',
    name: 'Barraquinha Legada',
    villageId: village.id,
    x: village.centerX + 240,
    y: village.centerY + 40,
    buildProgress: 1,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#B85D3B',
    woodTone: '#8E623C',
    variant: 0,
    stallCoins: 20,
    stallFood: 3,
    stallPelts: 1,
    stallGearStock: 2,
    stallSpecialItem: null,
    stallCraftedItems: [],
  });
  const parsedLegacy = parseWorldSaveJson(JSON.stringify(legacyWorldObj));
  assert.equal(parsedLegacy.ok, true);
  if (!parsedLegacy.ok) return;
  assert.equal(parsedLegacy.migrated, true, 'barraca concluída legada sem stallGearInventory deve marcar migrated=true');
  const loadedLegacyStall = parsedLegacy.envelope.world.structures.find((s) => s.id === 'stall_legacy_completed');
  assert.ok(loadedLegacyStall);
  assert.equal(loadedLegacyStall.stallTents, MAX_STALL_TENTS);
  assert.ok(loadedLegacyStall.stallGearInventory);
  assert.equal(loadedLegacyStall.stallGearStock, 2);

  // Conferir agent.bag, professionMastery e guildVault
  const loadedHeroA = res.parsedWorld1.agents.find((a) => a.id === heroA.id);
  assert.ok(loadedHeroA);
  assert.deepEqual(loadedHeroA.bag?.materials, { ironOre: 4 });
  assert.equal(loadedHeroA.bag?.hasCampTent, false);
  assert.equal(loadedHeroA.bag?.spareRelic, null);
  assert.deepEqual(loadedHeroA.professionMastery, { Ferreiro: 2 });
  const loadedGuild = res.parsedWorld1.structures.find((s) => s.id === 'guild_v0412h_1');
  assert.equal(loadedGuild?.guildVault?.length, 1);
  assert.equal(loadedGuild?.guildVaultRelics?.length, 1);

  // Conferir acampamentos goblin e bandido
  assert.ok((res.parsedWorld1.goblinCamps?.length ?? 0) >= 1, 'goblinCamps deve sobreviver ao round-trip');
  assert.equal(res.parsedWorld1.banditCamps?.length, 1, 'banditCamps deve sobreviver ao round-trip');

  // Conferir guildParties: nova, expedição ativa e malformada (sem mutação em memória)
  const loadedGpNew = res.parsedWorld1.guildParties?.find((gp) => gp.id === 'gp_v0412h_new');
  const loadedGpRun = res.parsedWorld1.guildParties?.find((gp) => gp.id === 'gp_v0412h_run');
  const loadedGpBad = res.parsedWorld1.guildParties?.find((gp) => gp.id === 'gp_v0412h_malformed');
  assert.equal(loadedGpNew?.activeDungeonRunId, null);
  assert.deepEqual(loadedGpNew?.deepestFloorByTheme, {});
  assert.equal(loadedGpRun?.activeDungeonRunId, 'run_valid_1');
  assert.deepEqual(loadedGpRun?.deepestFloorByTheme, { cursed_crypt: 5, spider_den: 0 });
  assert.equal(loadedGpBad?.activeDungeonRunId, null);
  assert.deepEqual(loadedGpBad?.deepestFloorByTheme, { spider_den: 3 });
  // Não-mutação em memória
  assert.equal((malformedDeepest as Record<string, unknown>).fake_theme, 99);
  assert.equal(Number.isNaN((malformedDeepest as Record<string, unknown>).volcanic_cavern), true);
  assert.equal((malformedDeepest as Record<string, unknown>).toxic_pit, Number.POSITIVE_INFINITY);

  // Conferir hardening direto no load (JSON cru malformado sem passar por sanitizeWorldForSave)
  const rawMalformedGpObj = JSON.parse(res.json1) as {
    world: { guildParties: Array<Record<string, unknown>> };
  };
  const targetBadGp = rawMalformedGpObj.world.guildParties.find((gp) => gp.id === 'gp_v0412h_malformed');
  assert.ok(targetBadGp);
  targetBadGp.deepestFloorByTheme = {
    spider_den: 4.7,
    cursed_crypt: -5,
    volcanic_cavern: null,
    toxic_pit: 'abc',
    fake_theme: 88,
  };
  const parsedRawBadGp = parseWorldSaveJson(JSON.stringify(rawMalformedGpObj));
  assert.equal(parsedRawBadGp.ok, true);
  if (!parsedRawBadGp.ok) return;
  const loadedRawBadGp = parsedRawBadGp.envelope.world.guildParties?.find(
    (gp) => gp.id === 'gp_v0412h_malformed'
  );
  assert.deepEqual(loadedRawBadGp?.deepestFloorByTheme, { spider_den: 4 });
});

test('v0.41.2h-4: sanidade do comparador estrito detecta divergência real injetada após load', () => {
  const world = stabilizeBaseWorld(createWorldState(412805, 'winding_river', 'classic', { mapSize: '5x5' }));
  const village = world.villages[0];
  world.merchantCaravan = createBaseCaravan(village.id, {
    coins: 261,
    materialsOffer: { ironOre: 3, hardwood: 0 },
  });

  const s1 = serializeWorldSave(world, CAM);
  const p1 = parseWorldSaveJson(s1.json);
  assert.equal(p1.ok, true);
  if (!p1.ok) return;

  // Divergência 1: alterar coins após load
  p1.envelope.world.merchantCaravan!.coins += 1;
  const s2CoinsDiff = serializeWorldSave(p1.envelope.world, CAM);
  const coinDiffs = collectJsonDiffs(stripSavedAt(s1.json), stripSavedAt(s2CoinsDiff.json));
  assert.ok(
    coinDiffs.some((d) => d.includes('merchantCaravan.coins: 261 -> 262')),
    `comparador deve detectar alteração de coins; diffs=${coinDiffs.join('; ')}`
  );

  // Divergência 2: remover material positivo após load
  p1.envelope.world.merchantCaravan!.coins = 261;
  delete p1.envelope.world.merchantCaravan!.materialsOffer.ironOre;
  const s2MatDiff = serializeWorldSave(p1.envelope.world, CAM);
  const matDiffs = collectJsonDiffs(stripSavedAt(s1.json), stripSavedAt(s2MatDiff.json));
  assert.ok(
    matDiffs.some((d) => d.includes('merchantCaravan.materialsOffer.ironOre: 3 -> ausente')),
    `comparador deve detectar remoção de material positivo; diffs=${matDiffs.join('; ')}`
  );
});
