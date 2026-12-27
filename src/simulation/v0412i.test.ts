import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState, stepWorld } from './engine';
import { createRng } from './mapGenerator';
import { createMonsterEntity } from './monsters';
import { foundGoblinCamp } from './goblins';
import { NEMESIS_STRENGTH_IDS, NEMESIS_WEAKNESS_IDS } from './nemesis';
import {
  SAVE_VERSION,
  parseWorldSaveJson,
  sanitizeWorldForSave,
  serializeWorldSave,
} from '../storage/saveManager';
import type {
  ChronicleChapter,
  MerchantCaravanState,
  NemesisProfile,
  ResourceNode,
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
  overrides: Partial<MerchantCaravanState> = {}
): MerchantCaravanState {
  return {
    id: 'caravan_v0412i',
    targetVillageId: villageId,
    merchantName: 'Bram Mercador',
    x: 2420,
    y: 2420,
    anchorX: 2420,
    anchorY: 2420,
    facing: 1,
    phase: 'parked',
    arrivedDay: 8,
    departDay: 11,
    coins: 90,
    markupMultiplier: 1.25,
    materialsOffer: { ironOre: 2 },
    craftedStock: [],
    medicineOffer: 1,
    fogMapOffer: 0,
    specialItem: null,
    lastTradeDay: -999,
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

function ensureAliveHumans(world: WorldState, minCount: number) {
  let humans = world.agents.filter((a) => a.alive && a.species === 'human');
  while (humans.length < minCount) {
    const template = humans[0];
    const clone = structuredClone(template);
    clone.id = `agt_v0412i_${world.nextId++}`;
    clone.name = `Colono ${humans.length + 1}`;
    clone.councilRole = null;
    clone.isProtagonist = false;
    clone.relationships = {};
    clone.partnerId = null;
    clone.childrenIds = [];
    clone.parents = null;
    world.agents.push(clone);
    humans = world.agents.filter((a) => a.alive && a.species === 'human');
  }
  return humans;
}

test('v0.41.2i-1: cooldowns, animals e goblinDisorderTimer (passo 20.000, limites, nao-mutacao e recuperacao de debandada)', () => {
  const world = stabilizeBaseWorld(createWorldState(412901, 'winding_river', 'classic', { mapSize: '5x5' }));
  const rng = createRng(412902);
  const v0 = world.villages[0];
  const aliveHumans = ensureAliveHumans(world, 6);
  assert.ok(aliveHumans.length >= 6);

  // 1) Valores reais do passo 20.000 + agentes vivo/morto + limites
  const agDagna = aliveHumans[0];
  const agDraka = aliveHumans[1];
  const agCap = aliveHumans[2];
  const agOver = aliveHumans[3];
  const agDead = aliveHumans[4];
  const agHumanWithDisorder = aliveHumans[5];

  agDagna.combatCooldown = 0.49999999999999917;
  agDraka.combatCooldown = 0.2999999999999992;
  agCap.combatCooldown = 120;
  agOver.combatCooldown = 999;
  agDead.alive = false;
  agDead.hp = 0;
  agDead.combatCooldown = 4.75;
  agHumanWithDisorder.goblinDisorderTimer = 4.2;

  // Monstro com valores positivos
  const monValid = createMonsterEntity(
    `mon_v412i_valid_${world.nextId++}`,
    'skeleton',
    v0.centerX + 360,
    v0.centerY + 120,
    null,
    rng
  );
  monValid.combatCooldown = 1.85;
  monValid.attackAnimTimer = 0.36;
  monValid.hitAnimTimer = 0.22;

  const monEdge = createMonsterEntity(
    `mon_v412i_edge_${world.nextId++}`,
    'wolf',
    v0.centerX + 420,
    v0.centerY + 160,
    null,
    rng
  );
  monEdge.combatCooldown = 60;
  monEdge.attackAnimTimer = 10;
  monEdge.hitAnimTimer = 10;
  world.monsters = [monValid, monEdge];

  // Animais: combatCooldown, chargeTimer, hitAnimTimer intacto e pass-through de attackAnimTimer externo
  assert.ok(world.animals.length >= 2);
  const aniA = world.animals[0];
  const aniB = world.animals[1];
  aniA.combatCooldown = 2.4;
  aniA.chargeTimer = 1.75;
  aniA.hitAnimTimer = 0.31;
  (aniA as unknown as Record<string, unknown>).attackAnimTimer = 0.19;
  aniB.combatCooldown = 60;
  aniB.chargeTimer = 30;

  // Caravana com travelerCombatCooldown positivo
  world.merchantCaravan = createBaseCaravan(v0.id, {
    travelerCombatCooldown: 3.125,
  });

  // Goblins: cria acampamento real para testar goblinDisorderTimer (vivo em retirada, morto, 0 explícito, ausente)
  const camp = foundGoblinCamp(world, rng);
  assert.ok(camp, 'acampamento goblin deve ser criado');
  const goblins = world.agents.filter((a) => a.species === 'goblin' && a.goblinCampId === camp!.id);
  assert.ok(goblins.length >= 4, 'acampamento deve ter ao menos 4 goblins');

  const gobRetreat = goblins[0];
  const gobZero = goblins[1];
  const gobOmit = goblins[2];
  const gobDead = goblins[3];

  gobRetreat.goblinRaidState = 'retreating';
  gobRetreat.goblinDisorderTimer = 1.25;
  gobRetreat.action = 'retreating';
  gobRetreat.actionLabel = 'Em debandada';

  gobZero.goblinDisorderTimer = 0;
  delete gobOmit.goblinDisorderTimer;

  gobDead.alive = false;
  gobDead.hp = 0;
  gobDead.goblinDisorderTimer = 12.5;

  // Roundtrip estrito s1 -> p1 -> s2 -> p2 -> s3 (0 diffs, ignorando apenas savedAt)
  const rt = assertZeroGlobalDiffTwoPasses(world, 'v0412i-1-main-roundtrip');
  assert.equal(rt.migrated1, false, 'campos válidos não devem marcar migrated');
  assert.equal(rt.migrated2, false);

  // Não-mutação em memória para agOver (999) e agHumanWithDisorder (4.2)
  assert.equal(agOver.combatCooldown, 999, 'sanitizeWorldForSave não deve mutar agOver.combatCooldown');
  assert.equal(
    agHumanWithDisorder.goblinDisorderTimer,
    4.2,
    'sanitizeWorldForSave não deve mutar agHumanWithDisorder.goblinDisorderTimer'
  );

  // Valores restaurados no load
  const loadedDagna = rt.parsedWorld1.agents.find((a) => a.id === agDagna.id)!;
  const loadedDraka = rt.parsedWorld1.agents.find((a) => a.id === agDraka.id)!;
  const loadedCap = rt.parsedWorld1.agents.find((a) => a.id === agCap.id)!;
  const loadedOver = rt.parsedWorld1.agents.find((a) => a.id === agOver.id)!;
  const loadedDead = rt.parsedWorld1.agents.find((a) => a.id === agDead.id)!;
  const loadedHumanNoDisorder = rt.parsedWorld1.agents.find((a) => a.id === agHumanWithDisorder.id)!;

  assert.equal(loadedDagna.combatCooldown, 0.49999999999999917);
  assert.equal(loadedDraka.combatCooldown, 0.2999999999999992);
  assert.equal(loadedCap.combatCooldown, 120);
  assert.equal(loadedOver.combatCooldown, 120);
  assert.equal(loadedDead.combatCooldown, 4.75);
  assert.equal('goblinDisorderTimer' in loadedHumanNoDisorder, false);
  assert.equal(loadedHumanNoDisorder.goblinDisorderTimer, undefined);

  const loadedMonValid = (rt.parsedWorld1.monsters ?? []).find((m) => m.id === monValid.id)!;
  assert.equal(loadedMonValid.combatCooldown, 1.85);
  assert.equal(loadedMonValid.attackAnimTimer, 0.36);
  assert.equal(loadedMonValid.hitAnimTimer, 0.22);

  const loadedMonEdge = (rt.parsedWorld1.monsters ?? []).find((m) => m.id === monEdge.id)!;
  assert.equal(loadedMonEdge.combatCooldown, 60);
  assert.equal(loadedMonEdge.attackAnimTimer, 10);
  assert.equal(loadedMonEdge.hitAnimTimer, 10);

  const loadedAniA = rt.parsedWorld1.animals.find((a) => a.id === aniA.id)!;
  assert.equal(loadedAniA.combatCooldown, 2.4);
  assert.equal(loadedAniA.chargeTimer, 1.75);
  assert.equal(loadedAniA.hitAnimTimer, 0.31);
  assert.equal((loadedAniA as unknown as Record<string, unknown>).attackAnimTimer, 0.19);

  const loadedAniB = rt.parsedWorld1.animals.find((a) => a.id === aniB.id)!;
  assert.equal(loadedAniB.combatCooldown, 60);
  assert.equal(loadedAniB.chargeTimer, 30);

  assert.equal(rt.parsedWorld1.merchantCaravan?.travelerCombatCooldown, 3.125);

  const loadedGobRetreat = rt.parsedWorld1.agents.find((a) => a.id === gobRetreat.id)!;
  const loadedGobZero = rt.parsedWorld1.agents.find((a) => a.id === gobZero.id)!;
  const loadedGobOmit = rt.parsedWorld1.agents.find((a) => a.id === gobOmit.id)!;
  const loadedGobDead = rt.parsedWorld1.agents.find((a) => a.id === gobDead.id)!;
  assert.equal(loadedGobRetreat.goblinDisorderTimer, 1.25);
  assert.equal(loadedGobRetreat.goblinRaidState, 'retreating');
  assert.equal(loadedGobZero.goblinDisorderTimer, 0);
  assert.equal('goblinDisorderTimer' in loadedGobOmit, false);
  assert.equal(loadedGobDead.goblinDisorderTimer, 12.5);

  // 2) Regressão de soft-lock: sem activeGoblinRaid, avançar passos no mundo carregado recupera goblin para 'idle'
  rt.parsedWorld1.activeGoblinRaid = null;
  rt.parsedWorld1.speed = 1;
  for (let i = 0; i < 40; i++) {
    stepWorld(rt.parsedWorld1, 0.1);
  }
  const recoveredGob = rt.parsedWorld1.agents.find((a) => a.id === gobRetreat.id)!;
  assert.equal(recoveredGob.goblinDisorderTimer, 0);
  assert.equal(
    recoveredGob.goblinRaidState,
    'idle',
    'goblin em debandada sem incursão ativa deve voltar para idle após timer zerar no pós-load'
  );

  // 3) Com activeGoblinRaid ativo: preservação simétrica de goblinDisorderTimer sem diffs
  world.activeGoblinRaid = {
    id: 'raid_v0412i_active',
    campId: camp!.id,
    targetVillageId: v0.id,
    phase: 'retreating',
    raiderIds: [gobRetreat.id],
    initialRaiderCount: 1,
    startedDay: world.time.totalDays,
    lootStolen: 0,
    alertedVillage: true,
  };
  gobRetreat.goblinDisorderTimer = 18;
  gobRetreat.goblinRaidState = 'retreating';
  const rtRaid = assertZeroGlobalDiffTwoPasses(world, 'v0412i-1-with-active-raid');
  const loadedGobWithRaid = rtRaid.parsedWorld1.agents.find((a) => a.id === gobRetreat.id)!;
  assert.equal(loadedGobWithRaid.goblinDisorderTimer, 18);
  assert.equal(loadedGobWithRaid.goblinRaidState, 'retreating');

  // 4) Edge cases em memória (antes do JSON): -0, negativo, NaN, Infinity, excesso + não-mutação
  world.activeGoblinRaid = null;
  agDagna.combatCooldown = -0;
  agDraka.combatCooldown = -5.5;
  agCap.combatCooldown = Number.NaN;
  agOver.combatCooldown = Number.POSITIVE_INFINITY;

  monValid.combatCooldown = -0;
  monValid.attackAnimTimer = Number.NaN;
  monValid.hitAnimTimer = 99;

  aniA.combatCooldown = Number.NEGATIVE_INFINITY;
  aniA.chargeTimer = -2.5;
  aniB.combatCooldown = 150;
  aniB.chargeTimer = 80;

  world.merchantCaravan = createBaseCaravan(v0.id, {
    travelerCombatCooldown: 120,
  });

  gobRetreat.goblinDisorderTimer = -0;
  gobZero.goblinDisorderTimer = -4;
  gobOmit.goblinDisorderTimer = Number.NaN;
  gobDead.goblinDisorderTimer = 77;
  goblins[4] && (goblins[4].goblinDisorderTimer = Number.POSITIVE_INFINITY);

  const sanitized = sanitizeWorldForSave(world);
  const sDagna = sanitized.agents.find((a) => a.id === agDagna.id)!;
  const sDraka = sanitized.agents.find((a) => a.id === agDraka.id)!;
  const sCap = sanitized.agents.find((a) => a.id === agCap.id)!;
  const sOver = sanitized.agents.find((a) => a.id === agOver.id)!;
  assert.equal(Object.is(sDagna.combatCooldown, 0), true, '-0 deve virar +0 no save');
  assert.equal(sDraka.combatCooldown, 0);
  assert.equal(sCap.combatCooldown, 0);
  assert.equal(sOver.combatCooldown, 0);
  // Não-mutação em memória
  assert.equal(Object.is(agDagna.combatCooldown, -0), true);
  assert.equal(Number.isNaN(agCap.combatCooldown), true);
  assert.equal(agOver.combatCooldown, Number.POSITIVE_INFINITY);

  const sMonValid = (sanitized.monsters ?? []).find((m) => m.id === monValid.id)!;
  assert.equal(Object.is(sMonValid.combatCooldown, 0), true);
  assert.equal(sMonValid.attackAnimTimer, 0);
  assert.equal(sMonValid.hitAnimTimer, 10);
  assert.equal(monValid.hitAnimTimer, 99, 'não mutar monster.hitAnimTimer em memória');

  const sAniA = sanitized.animals.find((a) => a.id === aniA.id)!;
  const sAniB = sanitized.animals.find((a) => a.id === aniB.id)!;
  assert.equal(sAniA.combatCooldown, 0);
  assert.equal(sAniA.chargeTimer, 0);
  assert.equal(sAniB.combatCooldown, 60);
  assert.equal(sAniB.chargeTimer, 30);
  assert.equal(aniB.combatCooldown, 150, 'não mutar animal.combatCooldown em memória');
  assert.equal(aniB.chargeTimer, 80, 'não mutar animal.chargeTimer em memória');

  assert.equal(sanitized.merchantCaravan?.travelerCombatCooldown, 60);
  assert.equal(world.merchantCaravan.travelerCombatCooldown, 120, 'não mutar caravan em memória');

  const sGobRetreat = sanitized.agents.find((a) => a.id === gobRetreat.id)!;
  const sGobZero = sanitized.agents.find((a) => a.id === gobZero.id)!;
  const sGobOmit = sanitized.agents.find((a) => a.id === gobOmit.id)!;
  const sGobDead = sanitized.agents.find((a) => a.id === gobDead.id)!;
  assert.equal(Object.is(sGobRetreat.goblinDisorderTimer, 0), true);
  assert.equal(sGobZero.goblinDisorderTimer, 0);
  assert.equal('goblinDisorderTimer' in sGobOmit, false, 'NaN em goblinDisorderTimer não deve criar chave');
  assert.equal(sGobDead.goblinDisorderTimer, 30);
  if (goblins[4]) {
    const sGobInf = sanitized.agents.find((a) => a.id === goblins[4].id)!;
    assert.equal('goblinDisorderTimer' in sGobInf, false, 'Infinity em goblinDisorderTimer não deve criar chave');
  }

  // 5) Ausência de cooldowns/timers em JSON legado NÃO marca migrated = true
  const cleanWorld = stabilizeBaseWorld(createWorldState(412903, 'winding_river', 'classic', { mapSize: '3x3' }));
  cleanWorld.merchantCaravan = createBaseCaravan(cleanWorld.villages[0].id);
  const monLeg = createMonsterEntity(
    `mon_leg_${cleanWorld.nextId++}`,
    'skeleton',
    cleanWorld.villages[0].centerX + 300,
    cleanWorld.villages[0].centerY + 100,
    null,
    createRng(412904)
  );
  cleanWorld.monsters = [monLeg];
  const baseSave = serializeWorldSave(cleanWorld, CAM);
  const rawLegacy = JSON.parse(baseSave.json) as {
    world: {
      agents: Array<Record<string, unknown>>;
      monsters: Array<Record<string, unknown>>;
      animals: Array<Record<string, unknown>>;
      merchantCaravan: Record<string, unknown>;
    };
  };
  delete rawLegacy.world.agents[0].combatCooldown;
  delete rawLegacy.world.monsters[0].combatCooldown;
  delete rawLegacy.world.monsters[0].attackAnimTimer;
  delete rawLegacy.world.monsters[0].hitAnimTimer;
  delete rawLegacy.world.animals[0].combatCooldown;
  delete rawLegacy.world.animals[0].chargeTimer;
  delete rawLegacy.world.merchantCaravan.travelerCombatCooldown;

  const pLegacy = parseWorldSaveJson(JSON.stringify(rawLegacy));
  assert.equal(pLegacy.ok, true);
  if (!pLegacy.ok) return;
  assert.equal(pLegacy.migrated, false, 'ausência legada de cooldowns/timers não deve disparar migrated=true');
  assert.equal(pLegacy.envelope.world.agents[0].combatCooldown, 0);
  assert.equal(pLegacy.envelope.world.monsters?.[0].combatCooldown, 0);
  assert.equal(pLegacy.envelope.world.monsters?.[0].attackAnimTimer, 0);
  assert.equal(pLegacy.envelope.world.monsters?.[0].hitAnimTimer, 0);
  assert.equal(pLegacy.envelope.world.animals[0].combatCooldown, 0);
  assert.equal(pLegacy.envelope.world.animals[0].chargeTimer, 0);
  assert.equal(pLegacy.envelope.world.merchantCaravan?.travelerCombatCooldown, 0);

  // Raw JSON load com valores negativos, excesso e inválidos (string/null)
  rawLegacy.world.agents[0].combatCooldown = -9;
  rawLegacy.world.monsters[0].combatCooldown = 999;
  rawLegacy.world.monsters[0].attackAnimTimer = 'bad';
  rawLegacy.world.monsters[0].hitAnimTimer = 50;
  rawLegacy.world.animals[0].combatCooldown = -1;
  rawLegacy.world.animals[0].chargeTimer = 100;
  rawLegacy.world.merchantCaravan.travelerCombatCooldown = 200;
  const pBadTimers = parseWorldSaveJson(JSON.stringify(rawLegacy));
  assert.equal(pBadTimers.ok, true);
  if (!pBadTimers.ok) return;
  assert.equal(pBadTimers.envelope.world.agents[0].combatCooldown, 0);
  assert.equal(pBadTimers.envelope.world.monsters?.[0].combatCooldown, 60);
  assert.equal(pBadTimers.envelope.world.monsters?.[0].attackAnimTimer, 0);
  assert.equal(pBadTimers.envelope.world.monsters?.[0].hitAnimTimer, 10);
  assert.equal(pBadTimers.envelope.world.animals[0].combatCooldown, 0);
  assert.equal(pBadTimers.envelope.world.animals[0].chargeTimer, 30);
  assert.equal(pBadTimers.envelope.world.merchantCaravan?.travelerCombatCooldown, 60);
});

test('v0.41.2i-2: remocao de piso 1s em diplomaticMission/vendettaMission e compactResourceNodeForSave', () => {
  const world = stabilizeBaseWorld(
    createWorldState(412910, 'winding_river', 'classic', {
      mapSize: '5x5',
      startingMode: 'four_kingdoms',
    })
  );
  assert.ok(world.villages.length >= 2, 'four_kingdoms deve criar ao menos 2 vilas');
  const v0 = world.villages[0];
  const v1 = world.villages[1];
  const v0Humans = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === v0.id
  );
  const v1Humans = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === v1.id
  );
  assert.ok(v0Humans.length >= 4 && v1Humans.length >= 1);

  const agDis = v0Humans[0];
  const agVend = v0Humans[1];
  const agTarget = v1Humans[0];
  const agOverDip = v0Humans[2];
  const agOverVend = v0Humans[3];
  const agInvalid = ensureAliveHumans(world, world.agents.length + 1).find(
    (a) =>
      a.villageId === v0.id &&
      a.id !== agDis.id &&
      a.id !== agVend.id &&
      a.id !== agOverDip.id &&
      a.id !== agOverVend.id
  )!;
  assert.ok(agInvalid);

  // 1) Valores fracionários < 1s (caso real da Dis no passo 20.000)
  agDis.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: v1.id,
    expiresSec: 0.5499999999999639,
    resolved: true,
    arrived: true,
  };
  agVend.vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: agTarget.id,
    targetVillageId: v1.id,
    expiresSec: 0.25,
    phase: 'dueling',
    prophetInterceded: false,
  };

  // Acima do teto (900) — deve clamar sem mutar memória
  const overDipObj = {
    kind: 'ally_reinforce' as const,
    targetVillageId: v1.id,
    expiresSec: 1500,
  };
  const overVendObj = {
    kind: 'duel_challenge' as const,
    targetAgentId: agTarget.id,
    targetVillageId: v1.id,
    expiresSec: 1200,
    phase: 'traveling' as const,
  };
  agOverDip.diplomaticMission = overDipObj;
  agOverVend.vendettaMission = overVendObj;

  // Inválidos em memória (0, negativo, NaN, Infinity) devem ser descartados
  agInvalid.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: v1.id,
    expiresSec: 0,
  };
  agInvalid.vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: agTarget.id,
    targetVillageId: v1.id,
    expiresSec: -2,
    phase: 'traveling',
  };

  const rt = assertZeroGlobalDiffTwoPasses(world, 'v0412i-2-missions-fractional');
  assert.equal(overDipObj.expiresSec, 1500, 'sanitizeWorldForSave não pode mutar diplomaticMission em memória');
  assert.equal(overVendObj.expiresSec, 1200, 'sanitizeWorldForSave não pode mutar vendettaMission em memória');

  const loadedDis = rt.parsedWorld1.agents.find((a) => a.id === agDis.id)!;
  const loadedVend = rt.parsedWorld1.agents.find((a) => a.id === agVend.id)!;
  const loadedOverDip = rt.parsedWorld1.agents.find((a) => a.id === agOverDip.id)!;
  const loadedOverVend = rt.parsedWorld1.agents.find((a) => a.id === agOverVend.id)!;
  const loadedInvalid = rt.parsedWorld1.agents.find((a) => a.id === agInvalid.id)!;

  assert.equal(loadedDis.diplomaticMission?.expiresSec, 0.5499999999999639);
  assert.equal(loadedVend.vendettaMission?.expiresSec, 0.25);
  assert.equal(loadedVend.vendettaMission?.prophetInterceded, false);
  assert.equal(loadedOverDip.diplomaticMission?.expiresSec, 900);
  assert.equal(loadedOverVend.vendettaMission?.expiresSec, 900);
  assert.equal(loadedInvalid.diplomaticMission, undefined);
  assert.equal(loadedInvalid.vendettaMission, undefined);

  // Testa NaN / Infinity em memória antes do JSON e <= 0 / NaN / > 900 direto no load de JSON cru
  agInvalid.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: v1.id,
    expiresSec: Number.NaN,
  };
  agInvalid.vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: agTarget.id,
    targetVillageId: v1.id,
    expiresSec: Number.POSITIVE_INFINITY,
    phase: 'traveling',
  };
  const sanInvalid = sanitizeWorldForSave(world);
  const sanAgInv = sanInvalid.agents.find((a) => a.id === agInvalid.id)!;
  assert.equal(sanAgInv.diplomaticMission, undefined);
  assert.equal(sanAgInv.vendettaMission, undefined);

  const rawJson = JSON.parse(rt.json1) as { world: { agents: Array<Record<string, unknown>> } };
  const rawDis = rawJson.world.agents.find((a) => a.id === agDis.id)!;
  const rawVend = rawJson.world.agents.find((a) => a.id === agVend.id)!;
  rawDis.diplomaticMission = { kind: 'war_raid', targetVillageId: v1.id, expiresSec: 0 };
  rawVend.vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: agTarget.id,
    targetVillageId: v1.id,
    expiresSec: -0.5,
    phase: 'traveling',
  };
  const pZero = parseWorldSaveJson(JSON.stringify(rawJson));
  assert.equal(pZero.ok, true);
  if (!pZero.ok) return;
  assert.equal(pZero.envelope.world.agents.find((a) => a.id === agDis.id)?.diplomaticMission, undefined);
  assert.equal(pZero.envelope.world.agents.find((a) => a.id === agVend.id)?.vendettaMission, undefined);

  rawDis.diplomaticMission = { kind: 'war_raid', targetVillageId: v1.id, expiresSec: 1200 };
  rawVend.vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: agTarget.id,
    targetVillageId: v1.id,
    expiresSec: 'bad',
    phase: 'traveling',
  };
  const pCapAndBad = parseWorldSaveJson(JSON.stringify(rawJson));
  assert.equal(pCapAndBad.ok, true);
  if (!pCapAndBad.ok) return;
  assert.equal(
    pCapAndBad.envelope.world.agents.find((a) => a.id === agDis.id)?.diplomaticMission?.expiresSec,
    900
  );
  assert.equal(pCapAndBad.envelope.world.agents.find((a) => a.id === agVend.id)?.vendettaMission, undefined);

  // 2) compactResourceNodeForSave: os 5 campos (arredondar antes de omitir, -0, inválidos e limites)
  const baseNode: ResourceNode = {
    id: 'res_v0412i_omit',
    kind: 'tree',
    variant: 'oak',
    x: v0.centerX + 120,
    y: v0.centerY + 120,
    scale: 1,
    flipX: 1,
    swayOffset: 0,
    amount: 5,
    maxAmount: 5,
    regenTimer: 0.004,
    hitFlash: 0.004,
    shakeTimer: 0.004,
    fallProgress: 0.0004,
    fallDirection: 1,
    growthProgress: 0.9996,
    treeStage: 'adult',
  };
  const keepNode: ResourceNode = {
    ...baseNode,
    id: 'res_v0412i_keep',
    x: v0.centerX + 150,
    regenTimer: 0.006,
    hitFlash: 0.006,
    shakeTimer: 0.006,
    fallProgress: 0.0006,
    growthProgress: 0.9994,
  };
  const edgeNode: ResourceNode = {
    ...baseNode,
    id: 'res_v0412i_edge',
    x: v0.centerX + 180,
    regenTimer: -0,
    hitFlash: -0.001,
    shakeTimer: Number.NaN,
    fallProgress: Number.POSITIVE_INFINITY,
    growthProgress: -0.0001,
  };
  const invalidGrowthNode: ResourceNode = {
    ...baseNode,
    id: 'res_v0412i_nan_growth',
    x: v0.centerX + 210,
    regenTimer: Number.NEGATIVE_INFINITY,
    hitFlash: 0,
    shakeTimer: 0,
    fallProgress: -0,
    growthProgress: Number.NaN,
  };

  const resWorld = stabilizeBaseWorld(createWorldState(412911, 'winding_river', 'classic', { mapSize: '3x3' }));
  resWorld.resources = [baseNode, keepNode, edgeNode, invalidGrowthNode];
  const sanRes = sanitizeWorldForSave(resWorld);
  const rawResList = sanRes.resources as unknown as Array<Record<string, unknown>>;

  const outOmit = rawResList.find((r) => r.id === 'res_v0412i_omit')!;
  assert.equal('regenTimer' in outOmit, false, '0.004 -> 0 deve omitir regenTimer');
  assert.equal('hitFlash' in outOmit, false, '0.004 -> 0 deve omitir hitFlash');
  assert.equal('shakeTimer' in outOmit, false, '0.004 -> 0 deve omitir shakeTimer');
  assert.equal('fallProgress' in outOmit, false, '0.0004 -> 0 deve omitir fallProgress');
  assert.equal('growthProgress' in outOmit, false, '0.9996 -> 1 deve omitir growthProgress');

  const outKeep = rawResList.find((r) => r.id === 'res_v0412i_keep')!;
  assert.equal(outKeep.regenTimer, 0.01);
  assert.equal(outKeep.hitFlash, 0.01);
  assert.equal(outKeep.shakeTimer, 0.01);
  assert.equal(outKeep.fallProgress, 0.001);
  assert.equal(outKeep.growthProgress, 0.999);

  const outEdge = rawResList.find((r) => r.id === 'res_v0412i_edge')!;
  assert.equal('regenTimer' in outEdge, false);
  assert.equal('hitFlash' in outEdge, false);
  assert.equal('shakeTimer' in outEdge, false);
  assert.equal('fallProgress' in outEdge, false);
  assert.equal(Object.is(outEdge.growthProgress, 0), true, '-0.0001 em growthProgress deve virar +0 (nunca -0)');

  const outNanGrowth = rawResList.find((r) => r.id === 'res_v0412i_nan_growth')!;
  assert.equal('regenTimer' in outNanGrowth, false);
  assert.equal('fallProgress' in outNanGrowth, false);
  assert.equal('growthProgress' in outNanGrowth, false);

  // Roundtrip pós-compactação estabiliza em 0 diffs
  assertZeroGlobalDiffTwoPasses(resWorld, 'v0412i-2-compact-resources-roundtrip');
});

test('v0.41.2i-3: relentlessEnduranceUsed, chronicles.aiRefined, mortos e vazamento de nemesis/councilRole', () => {
  const world = stabilizeBaseWorld(createWorldState(412920, 'winding_river', 'classic', { mapSize: '5x5' }));
  const rng = createRng(412921);
  const v0 = world.villages[0];
  const aliveHumans = ensureAliveHumans(world, 6);
  assert.ok(aliveHumans.length >= 6);

  // 1) relentlessEnduranceUsed: orc vivo/morto (false, true, ausente) e não-orc/não-humano descartados
  const orcFalse = aliveHumans[0];
  const orcTrue = aliveHumans[1];
  const orcLegacy = aliveHumans[2];
  const orcDeadFalse = aliveHumans[3];
  const nonOrcInvalid = aliveHumans[4];
  const deadClean = aliveHumans[5];

  orcFalse.race = 'orc';
  orcFalse.relentlessEnduranceUsed = false;

  orcTrue.race = 'orc';
  orcTrue.relentlessEnduranceUsed = true;

  orcLegacy.race = 'orc';
  delete orcLegacy.relentlessEnduranceUsed;

  orcDeadFalse.race = 'orc';
  orcDeadFalse.alive = false;
  orcDeadFalse.hp = 0;
  orcDeadFalse.relentlessEnduranceUsed = false;
  orcDeadFalse.activeCamp = {
    x: v0.centerX + 50,
    y: v0.centerY + 50,
    pitchedDay: 1,
    cookedMeal: true,
  };
  orcDeadFalse.condition = {
    kind: 'wound_severe',
    severity: 40,
    daysLeft: 3,
  };
  orcDeadFalse.councilRole = 'chief';

  nonOrcInvalid.race = 'human';
  nonOrcInvalid.relentlessEnduranceUsed = true;

  // Humano vivo com nemesis inválido não deve passar no save nem vazar no load
  (nonOrcInvalid as unknown as Record<string, unknown>).nemesis = {
    epithet: 'Fantasma Humano',
    rank: 2,
    strength: NEMESIS_STRENGTH_IDS[0],
    weakness: NEMESIS_WEAKNESS_IDS[0],
    promotedDay: 2,
    notoriety: 3,
    killsCount: 1,
    deeds: [{ day: 2, text: 'não deveria existir' }],
    guildEncountersSurvived: 0,
    cheatedDeathUsed: false,
  };

  deadClean.alive = false;
  deadClean.hp = 0;
  deadClean.councilRole = null;

  // Goblin Nêmesis morto válido (preserva deathDay, deeds e diary) + goblin com perfil inválido
  const camp = foundGoblinCamp(world, rng);
  assert.ok(camp);
  const goblins = world.agents.filter((a) => a.species === 'goblin' && a.goblinCampId === camp!.id);
  const deadNemesisGob = goblins[0];
  const badNemesisGob = goblins[1];

  const validNemesis: NemesisProfile = {
    epithet: 'o Carniceiro',
    rank: 3,
    strength: NEMESIS_STRENGTH_IDS[0],
    weakness: NEMESIS_WEAKNESS_IDS[0],
    promotedDay: 4,
    notoriety: 9,
    killsCount: 3,
    deeds: [
      { day: 4, text: 'Derrubou um guarda' },
      { day: 8, text: 'Sobreviveu à emboscada' },
    ],
    guildEncountersSurvived: 2,
    cheatedDeathUsed: true,
    scarred: true,
    deathDay: 12,
  };
  deadNemesisGob.alive = false;
  deadNemesisGob.hp = 0;
  deadNemesisGob.nemesis = validNemesis;
  deadNemesisGob.diary = [
    {
      id: 'd_nem_1',
      day: 4,
      year: 1,
      season: 'Primavera',
      category: 'clan',
      text: 'Ascendeu como chefe de guerra.',
    },
  ];
  (deadNemesisGob as unknown as Record<string, unknown>).relentlessEnduranceUsed = false;

  // Perfil inválido em goblin
  (badNemesisGob as unknown as Record<string, unknown>).nemesis = {
    epithet: '',
    rank: 'invalido',
    strength: 'invalida',
    weakness: 'invalida',
  };

  // 2) chronicles[].aiRefined (false, true, ausente) sem tocar em diary
  const chFalse: ChronicleChapter = {
    id: 'ch_v0412i_false',
    year: 1,
    eraLabel: 'Era do Fogo',
    title: 'Ano Um',
    summary: 'Crônica sem refino.',
    highlights: ['Fundação'],
    vignetteKind: 'settlement',
    aiRefined: false,
    statsSnapshot: { population: 10, birthsOrNewcomers: 2, deaths: 0, houses: 2, clans: 2 },
  };
  const chTrue: ChronicleChapter = {
    ...chFalse,
    id: 'ch_v0412i_true',
    year: 2,
    title: 'Ano Dois',
    aiRefined: true,
  };
  const chLegacy: ChronicleChapter = {
    ...chFalse,
    id: 'ch_v0412i_legacy',
    year: 3,
    title: 'Ano Três',
  };
  delete chLegacy.aiRefined;
  world.chronicles = [chFalse, chTrue, chLegacy];

  // diary mantém comportamento original (aiRefined: false omitido)
  orcFalse.diary = [
    {
      id: 'd_diary_untouched',
      day: 1,
      year: 1,
      season: 'Primavera',
      category: 'social',
      text: 'Registro comum.',
      aiRefined: false,
    },
  ];

  const rt = assertZeroGlobalDiffTwoPasses(world, 'v0412i-3-booleans-dead-nemesis');
  const loadedOrcFalse = rt.parsedWorld1.agents.find((a) => a.id === orcFalse.id)!;
  const loadedOrcTrue = rt.parsedWorld1.agents.find((a) => a.id === orcTrue.id)!;
  const loadedOrcLegacy = rt.parsedWorld1.agents.find((a) => a.id === orcLegacy.id)!;
  const loadedOrcDead = rt.parsedWorld1.agents.find((a) => a.id === orcDeadFalse.id)!;
  const loadedNonOrc = rt.parsedWorld1.agents.find((a) => a.id === nonOrcInvalid.id)!;
  const loadedDeadNem = rt.parsedWorld1.agents.find((a) => a.id === deadNemesisGob.id)!;
  const loadedBadNem = rt.parsedWorld1.agents.find((a) => a.id === badNemesisGob.id)!;

  assert.equal(loadedOrcFalse.relentlessEnduranceUsed, false);
  assert.equal(loadedOrcTrue.relentlessEnduranceUsed, true);
  assert.equal('relentlessEnduranceUsed' in loadedOrcLegacy, false);
  assert.equal(loadedOrcDead.relentlessEnduranceUsed, false);
  assert.equal(loadedOrcDead.activeCamp, null);
  assert.equal(loadedOrcDead.condition, null);
  assert.equal(loadedOrcDead.councilRole, null);
  assert.equal('relentlessEnduranceUsed' in loadedNonOrc, false);
  assert.equal('nemesis' in loadedNonOrc, false);
  assert.equal('relentlessEnduranceUsed' in loadedDeadNem, false);

  assert.equal(loadedDeadNem.nemesis?.epithet, 'o Carniceiro');
  assert.equal(loadedDeadNem.nemesis?.rank, 3);
  assert.equal(loadedDeadNem.nemesis?.deathDay, 12);
  assert.deepEqual(loadedDeadNem.nemesis?.deeds, [
    { day: 4, text: 'Derrubou um guarda' },
    { day: 8, text: 'Sobreviveu à emboscada' },
  ]);
  assert.equal(loadedDeadNem.diary[0]?.text, 'Ascendeu como chefe de guerra.');
  assert.equal('nemesis' in loadedBadNem, false);

  // chronicles[].aiRefined vs diary
  const loadedChFalse = (rt.parsedWorld1.chronicles ?? []).find((c) => c.id === 'ch_v0412i_false')!;
  const loadedChTrue = (rt.parsedWorld1.chronicles ?? []).find((c) => c.id === 'ch_v0412i_true')!;
  const loadedChLegacy = (rt.parsedWorld1.chronicles ?? []).find((c) => c.id === 'ch_v0412i_legacy')!;
  assert.equal(loadedChFalse.aiRefined, false);
  assert.equal(loadedChTrue.aiRefined, true);
  assert.equal('aiRefined' in loadedChLegacy, false);
  assert.equal('aiRefined' in loadedOrcFalse.diary[0], false, 'diary não deve ser alterado');

  // 3) Teste direto no load de JSON cru: vazamento de nemesis inválido/humano bloqueado
  const rawLeak = JSON.parse(rt.json1) as { world: { agents: Array<Record<string, unknown>> } };
  const rawHuman = rawLeak.world.agents.find((a) => a.id === nonOrcInvalid.id)!;
  const rawGob = rawLeak.world.agents.find((a) => a.id === badNemesisGob.id)!;
  rawHuman.nemesis = validNemesis;
  rawGob.nemesis = { epithet: 'Corrompido', rank: 'invalido', strength: 'armored', weakness: 'fire' };
  const pNoLeak = parseWorldSaveJson(JSON.stringify(rawLeak));
  assert.equal(pNoLeak.ok, true);
  if (!pNoLeak.ok) return;
  assert.equal('nemesis' in pNoLeak.envelope.world.agents.find((a) => a.id === nonOrcInvalid.id)!, false);
  assert.equal('nemesis' in pNoLeak.envelope.world.agents.find((a) => a.id === badNemesisGob.id)!, false);

  // 4) Morto com councilRole fora de vila com conselho e em save sem clans:
  //    migrated=true apenas quando ag.councilRole != null (incluindo '' sujo), e false para undefined/null
  const cleanBase = stabilizeBaseWorld(createWorldState(412922, 'winding_river', 'classic', { mapSize: '3x3' }));
  const deadNoVillage = cleanBase.agents.find((a) => a.alive && a.species === 'human')!;
  deadNoVillage.alive = false;
  deadNoVillage.hp = 0;
  deadNoVillage.villageId = '';
  deadNoVillage.councilRole = null;
  const baseJson = serializeWorldSave(cleanBase, CAM).json;

  // Caso A: councilRole ausente (undefined) fora de vila -> null sem migrated=true
  const rawUndef = JSON.parse(baseJson) as { world: { agents: Array<Record<string, unknown>> } };
  delete rawUndef.world.agents.find((a) => a.id === deadNoVillage.id)!.councilRole;
  const pUndef = parseWorldSaveJson(JSON.stringify(rawUndef));
  assert.equal(pUndef.ok, true);
  if (!pUndef.ok) return;
  assert.equal(pUndef.migrated, false, 'councilRole undefined em morto fora de vila não deve marcar migrated');
  assert.equal(pUndef.envelope.world.agents.find((a) => a.id === deadNoVillage.id)?.councilRole, null);

  // Caso B: councilRole: null fora de vila -> null sem migrated=true
  const rawNull = JSON.parse(baseJson) as { world: { agents: Array<Record<string, unknown>> } };
  rawNull.world.agents.find((a) => a.id === deadNoVillage.id)!.councilRole = null;
  const pNull = parseWorldSaveJson(JSON.stringify(rawNull));
  assert.equal(pNull.ok, true);
  if (!pNull.ok) return;
  assert.equal(pNull.migrated, false);
  assert.equal(pNull.envelope.world.agents.find((a) => a.id === deadNoVillage.id)?.councilRole, null);

  // Caso C: councilRole: '' (string vazia suja) fora de vila -> null com migrated=true
  const rawEmptyStr = JSON.parse(baseJson) as { world: { agents: Array<Record<string, unknown>> } };
  rawEmptyStr.world.agents.find((a) => a.id === deadNoVillage.id)!.councilRole = '';
  const pEmptyStr = parseWorldSaveJson(JSON.stringify(rawEmptyStr));
  assert.equal(pEmptyStr.ok, true);
  if (!pEmptyStr.ok) return;
  assert.equal(pEmptyStr.migrated, true, 'councilRole "" sujo em morto deve marcar migrated=true');
  assert.equal(pEmptyStr.envelope.world.agents.find((a) => a.id === deadNoVillage.id)?.councilRole, null);

  // Caso D: councilRole: 'chief' em morto fora de vila -> null com migrated=true
  const rawChief = JSON.parse(baseJson) as { world: { agents: Array<Record<string, unknown>> } };
  rawChief.world.agents.find((a) => a.id === deadNoVillage.id)!.councilRole = 'chief';
  const pChief = parseWorldSaveJson(JSON.stringify(rawChief));
  assert.equal(pChief.ok, true);
  if (!pChief.ok) return;
  assert.equal(pChief.migrated, true);
  assert.equal(pChief.envelope.world.agents.find((a) => a.id === deadNoVillage.id)?.councilRole, null);

  // Caso E: save sem clans com morto tendo councilRole: 'marshal' -> null com migrated=true
  const rawNoClans = JSON.parse(baseJson) as {
    world: { clans?: unknown; agents: Array<Record<string, unknown>> };
  };
  delete rawNoClans.world.clans;
  rawNoClans.world.agents.find((a) => a.id === deadNoVillage.id)!.councilRole = 'marshal';
  const pNoClans = parseWorldSaveJson(JSON.stringify(rawNoClans));
  assert.equal(pNoClans.ok, true);
  if (!pNoClans.ok) return;
  assert.equal(pNoClans.migrated, true);
  assert.equal(pNoClans.envelope.world.agents.find((a) => a.id === deadNoVillage.id)?.councilRole, null);
});

test('v0.41.2i-4: 6 testes diretos de markupMultiplier (v0.41.2h) e invariantes SAVE_VERSION/dangerZones', () => {
  const world = stabilizeBaseWorld(createWorldState(412930, 'winding_river', 'classic', { mapSize: '3x3' }));
  const villageId = world.villages[0].id;

  const validCases: Array<{ input: number; expected: number; label: string }> = [
    { input: 5, expected: 5, label: 'teto exato 5 valido' },
    { input: 4.996, expected: 5, label: '4.996 arredonda para 5' },
    { input: 1.234, expected: 1.23, label: '1.234 arredonda para 1.23' },
    { input: 1.236, expected: 1.24, label: '1.236 arredonda para 1.24' },
    { input: 0.005, expected: 0.01, label: '0.005 arredonda para 0.01' },
  ];

  // Casos 1 a 5: válidos + arredondamento de 2 casas + não-mutação em memória + 0 diffs
  for (const tc of validCases) {
    const caravan = createBaseCaravan(villageId, { markupMultiplier: tc.input });
    world.merchantCaravan = caravan;
    const rt = assertZeroGlobalDiffTwoPasses(world, `v0412i-4-${tc.label}`);
    assert.equal(
      caravan.markupMultiplier,
      tc.input,
      `${tc.label}: sanitizeWorldForSave não pode mutar markupMultiplier em memória`
    );
    assert.equal(
      rt.parsedWorld1.merchantCaravan?.markupMultiplier,
      tc.expected,
      `${tc.label}: valor esperado após roundtrip`
    );
    assert.equal(rt.migrated1, false, `${tc.label}: não deve marcar migrated=true`);

    // Verifica invariantes globais: SAVE_VERSION = 1 e world.dangerZones = 0 bytes no JSON
    const rawEnv = JSON.parse(rt.json1) as { saveVersion: number; world: Record<string, unknown> };
    assert.equal(rawEnv.saveVersion, SAVE_VERSION);
    assert.equal(SAVE_VERSION, 1);
    assert.equal('dangerZones' in rawEnv.world, false, 'world.dangerZones deve ocupar 0 bytes no JSON');
  }

  // Caso 6: 5.01 rejeitado (null no save, null + migrated=true em JSON cru, sem mutar memória)
  const badCaravan = createBaseCaravan(villageId, { markupMultiplier: 5.01 });
  world.merchantCaravan = badCaravan;
  const sBad = serializeWorldSave(world, CAM);
  assert.equal(badCaravan.markupMultiplier, 5.01, 'não mutar memória em 5.01');
  const rawSavedBad = JSON.parse(sBad.json) as { world: { merchantCaravan: unknown } };
  assert.equal(rawSavedBad.world.merchantCaravan, null, '5.01 deve descartar caravana no save');

  // JSON cru com 5.01 direto no load
  world.merchantCaravan = createBaseCaravan(villageId, { markupMultiplier: 1.5 });
  const baseRaw = JSON.parse(serializeWorldSave(world, CAM).json) as {
    world: { merchantCaravan: Record<string, unknown> };
  };
  baseRaw.world.merchantCaravan.markupMultiplier = 5.01;
  const pBad = parseWorldSaveJson(JSON.stringify(baseRaw));
  assert.equal(pBad.ok, true);
  if (!pBad.ok) return;
  assert.equal(pBad.migrated, true, '5.01 em JSON cru deve marcar migrated=true');
  assert.equal(pBad.envelope.world.merchantCaravan, null, '5.01 em JSON cru deve retornar caravan=null');
});
