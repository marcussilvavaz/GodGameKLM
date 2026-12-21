import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldState } from './engine';
import { createRng } from './mapGenerator';
import {
  INTER_VILLAGE_CARAVAN_COOLDOWN_DAYS,
  getOrCreateDiplomaticRelation,
  maybeSpawnRacialSettlementDaily,
  stepDiplomaticMissions,
  stepInterVillageCaravans,
} from './diplomacy';
import { buildCaravanCraftedOffer } from './caravan';
import {
  applyMonsterDamageImmunities,
  castDungeonDivinePower,
  consolidateBlockLootAtMilestone,
  DUNGEON_DIVINE_POWER_CATALOG,
  DUNGEON_THEME_CATALOG,
  generateCurrentDungeonRoom,
  scaleDungeonMonsterStats,
  startDungeonRun,
  stepDungeonRuns,
} from './dungeons';
import { FORGE_RECIPES } from './economyTable';
import {
  formatMacroDirectiveLabel,
  formatMacroErrorReason,
  MACRO_ECONOMY_FOCUS_LABELS_PT,
  MACRO_FOCUS_GOAL_LABELS_PT,
  resetMacroDirectorBackoffForTests,
  shouldWakeMacroDirector,
} from '../services/macroDirector';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';
import { DEFAULT_WORLD_RULES } from './worldRules';
import { buildVisibleTraits } from './traits';
import type { Agent, DungeonSite, Structure, Village } from '../types/world';

function makeVillage(id: string, overrides: Partial<Village> = {}): Village {
  return {
    id,
    name: id,
    centerX: 3600,
    centerY: 2400,
    food: 50,
    wood: 50,
    pelts: 4,
    nextHouseNumber: 1,
    race: 'human',
    ...overrides,
  };
}

function makeHumanWarrior(
  world: ReturnType<typeof createWorldState>,
  id: string,
  villageId: string,
  x: number,
  y: number,
  overrides: Partial<Agent> = {}
): Agent {
  const base = world.agents.find((a) => a.species === 'human' && a.alive)!;
  return {
    ...structuredClone(base),
    id,
    name: id,
    villageId,
    alive: true,
    unconscious: false,
    isInsideHouse: false,
    inDungeonId: null,
    partyId: null,
    diplomaticMission: undefined,
    captiveInStructureId: null,
    profession: 'Caçador',
    lifeStage: 'adult',
    personality: 'Corajoso',
    hp: 60,
    maxHp: 60,
    combatCooldown: 0,
    x,
    y,
    ...overrides,
  };
}

test('1. v0.28.3: Comboios inter-vilas respeitam cooldown de 5 dias, entregam ervas/materiais e traduzem carga', () => {
  const world = createWorldState(902831);
  world.time.totalDays = 20;
  world.rules = { ...DEFAULT_WORLD_RULES, caravanRacialItemsEnabled: true };

  const vA = world.villages[0];
  vA.race = 'elf';
  const vB = makeVillage('vil_dest', {
    name: 'Vila Destino',
    centerX: vA.centerX + 200,
    centerY: vA.centerY,
    food: 20,
    wood: 20,
    materials: undefined,
  });
  world.villages.push(vB);

  const rel = getOrCreateDiplomaticRelation(world, vA.id, vB.id);
  rel.state = 'trade_pact';
  rel.trust = 35;
  rel.lastCaravanDay = -999;

  // Botica concluída na vila destino recebe ervas
  const hut: Structure = {
    id: 'str_hut_test',
    kind: 'herbalist_hut',
    name: 'Botica Teste',
    villageId: vB.id,
    x: vB.centerX + 40,
    y: vB.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#5B7F44',
    woodTone: '#6B4423',
    variant: 0,
    herbStock: 1,
  };
  world.structures.push(hut);

  const events: string[] = [];
  const emit = (_t: unknown, msg: string) => events.push(msg);

  // Dia 20: despacha comboio de elf (specialty = 'herbs')
  stepInterVillageCaravans(world, 0.1, emit);
  assert.equal(world.interVillageCaravans?.length, 1);
  assert.equal(rel.lastCaravanDay, 20);
  const caravan = world.interVillageCaravans![0];
  assert.equal(caravan.cargoKind, 'herbs');

  // Avança até chegada
  stepInterVillageCaravans(world, 10, emit);
  assert.equal(hut.herbStock, 7, 'Entrega de ervas deve somar +6 na botica concluída');
  assert.equal(vB.materials?.hardwood, 2, 'Bônus racial élfico (+2 hardwood) deve criar materials se undefined');
  assert.ok(
    events.some((e) => e.includes('remessa de ervas') && !e.includes('remessa de herbs')),
    `Evento deve traduzir carga para português: ${events.join(' | ')}`
  );

  // Simula encerramento do comboio e testa cooldown de 5 dias
  world.interVillageCaravans = [];
  world.time.totalDays = 20 + INTER_VILLAGE_CARAVAN_COOLDOWN_DAYS - 1;
  stepInterVillageCaravans(world, 0.1, emit);
  assert.equal(world.interVillageCaravans.length, 0, 'Não deve despachar antes de 5 dias');

  world.time.totalDays = 20 + INTER_VILLAGE_CARAVAN_COOLDOWN_DAYS;
  stepInterVillageCaravans(world, 0.1, emit);
  assert.equal(world.interVillageCaravans.length, 1, 'Deve despachar ao completar 5 dias');

  // Testa carga de ferro com destination.materials === undefined
  const ironDest = makeVillage('vil_iron', {
    name: 'Vila Ferro',
    centerX: 3000,
    centerY: 2000,
    materials: undefined,
  });
  world.villages.push(ironDest);
  world.interVillageCaravans = [
    {
      id: 'ivc_iron',
      fromVillageId: vA.id,
      toVillageId: ironDest.id,
      x: vA.centerX,
      y: vA.centerY,
      progress: 0.99,
      cargoKind: 'iron',
      returning: false,
      startedDay: world.time.totalDays,
    },
  ];
  stepInterVillageCaravans(world, 10, emit);
  assert.equal(ironDest.materials?.ironOre, 8, 'Carga de ferro deve inicializar materials e creditar +8 ironOre');
  assert.ok(events.some((e) => e.includes('remessa de ferro')));
});

test('2. v0.28.3: war_raid causa dano real, pontua exaustão/evento 1x, é bidirecional e aciona ally_reinforce', () => {
  const world = createWorldState(902832);
  world.time.totalDays = 30;
  const vA = world.villages[0];
  const vB = makeVillage('vil_b', {
    name: 'Vila B',
    centerX: vA.centerX + 420,
    centerY: vA.centerY,
  });
  const vAlly = makeVillage('vil_ally', {
    name: 'Vila Aliada',
    centerX: vA.centerX - 380,
    centerY: vA.centerY,
  });
  world.villages.push(vB, vAlly);

  const warRel = getOrCreateDiplomaticRelation(world, vA.id, vB.id);
  warRel.state = 'war';
  warRel.warExhaustion = 0;
  warRel.lastSkirmishDay = 20;

  const allyRel = getOrCreateDiplomaticRelation(world, vA.id, vAlly.id);
  allyRel.state = 'defensive_alliance';
  allyRel.trust = 80;

  // 2 guerreiros em A, 2 em B e 2 na vila aliada
  const a1 = makeHumanWarrior(world, 'a1', vA.id, vA.centerX, vA.centerY);
  const a2 = makeHumanWarrior(world, 'a2', vA.id, vA.centerX + 10, vA.centerY);
  const b1 = makeHumanWarrior(world, 'b1', vB.id, vB.centerX, vB.centerY);
  const b2 = makeHumanWarrior(world, 'b2', vB.id, vB.centerX + 10, vB.centerY);
  const al1 = makeHumanWarrior(world, 'al1', vAlly.id, vAlly.centerX, vAlly.centerY);
  world.agents = [a1, a2, b1, b2, al1];

  const events: string[] = [];
  const emit = (_t: unknown, msg: string) => events.push(msg);

  // Disparo bidirecional + acionamento automático de ally_reinforce
  stepDiplomaticMissions(world, 0.1, () => 0.99, emit);
  assert.equal(a1.diplomaticMission?.kind, 'war_raid');
  assert.equal(a1.diplomaticMission?.targetVillageId, vB.id);
  assert.equal(b1.diplomaticMission?.kind, 'war_raid');
  assert.equal(b1.diplomaticMission?.targetVillageId, vA.id);
  assert.equal(al1.diplomaticMission?.kind, 'ally_reinforce');
  assert.equal(al1.diplomaticMission?.targetVillageId, vA.id);

  // Isola a1 perto de um defensor para testar dano real + unicidade de exaustão/evento
  const soloDefender = makeHumanWarrior(world, 'def_b', vB.id, vB.centerX, vB.centerY, {
    hp: 80,
    maxHp: 80,
    combatCooldown: 10,
  });
  a1.x = vB.centerX + 15;
  a1.y = vB.centerY;
  a1.combatCooldown = 0;
  a1.diplomaticMission = { kind: 'war_raid', targetVillageId: vB.id, expiresSec: 20, resolved: false };
  a2.diplomaticMission = undefined;
  b1.diplomaticMission = undefined;
  b2.diplomaticMission = undefined;
  al1.diplomaticMission = undefined;
  world.agents = [a1, soloDefender];

  warRel.warExhaustion = 10;
  warRel.lastSkirmishDay = world.time.totalDays; // impede novo despacho durante o teste
  events.length = 0;

  stepDiplomaticMissions(world, 0.1, () => 0.99, emit);
  const skirmishEventsAfter1 = events.filter((e) => e.includes('Escaramuça militar')).length;
  assert.equal(skirmishEventsAfter1, 1);
  assert.equal(warRel.warExhaustion, 18, 'Exaustão deve subir exatamente +8 uma única vez');
  assert.equal(a1.diplomaticMission?.resolved, true);
  assert.ok(a1.diplomaticMission!.expiresSec <= 12);
  assert.ok(soloDefender.hp < 80, 'war_raid deve causar dano real via resolveAgentVsAgentAttack');

  // Segundo tick não pode reaplicar +8 nem emitir novo evento
  stepDiplomaticMissions(world, 0.1, () => 0.99, emit);
  assert.equal(warRel.warExhaustion, 18);
  assert.equal(events.filter((e) => e.includes('Escaramuça militar')).length, 1);
});

test('3. v0.28.3: caravanRacialItemsEnabled liga/desliga itens raciais na Caravana e bônus inter-vilas', () => {
  const world = createWorldState(902833);
  world.time.totalDays = 40;
  world.villages.push(
    makeVillage('vil_elf', { race: 'elf', centerX: 2000, centerY: 2000 }),
    makeVillage('vil_dwarf', { race: 'dwarf', centerX: 5000, centerY: 2000 }),
    makeVillage('vil_orc', { race: 'orc', centerX: 2000, centerY: 3600 })
  );

  const racialIds = new Set([
    'forge_elven_cloak',
    'forge_light_crossbow',
    'forge_battle_greataxe',
    'forge_orc_hide',
  ]);

  // Ligado: deve incluir pelo menos 1 item racial na oferta
  world.rules = { ...DEFAULT_WORLD_RULES, caravanRacialItemsEnabled: true };
  for (let s = 1; s <= 6; s++) {
    const offer = buildCaravanCraftedOffer(world, createRng(s * 77));
    assert.ok(
      offer.some((it) => racialIds.has(it.recipeId)),
      `Seed ${s} deveria priorizar item racial quando caravanRacialItemsEnabled=true`
    );
  }

  // Desligado: nenhum item racial deve aparecer
  world.rules = { ...DEFAULT_WORLD_RULES, caravanRacialItemsEnabled: false };
  for (let s = 1; s <= 12; s++) {
    const offer = buildCaravanCraftedOffer(world, createRng(s * 131));
    assert.ok(
      offer.every((it) => !racialIds.has(it.recipeId)),
      `Seed ${s} não deve incluir item racial quando caravanRacialItemsEnabled=false`
    );
  }

  // Desligado: comboio inter-vila não concede bônus racial
  const dest = makeVillage('vil_plain', { centerX: 2200, centerY: 2000, materials: {} });
  world.villages.push(dest);
  world.interVillageCaravans = [
    {
      id: 'ivc_no_racial',
      fromVillageId: 'vil_elf',
      toVillageId: dest.id,
      x: 2000,
      y: 2000,
      progress: 0.99,
      cargoKind: 'wood',
      returning: false,
      startedDay: 40,
    },
  ];
  stepInterVillageCaravans(world, 10);
  assert.equal(dest.materials?.hardwood ?? 0, 0, 'Sem bônus racial quando toggle desligado');
});

test('4. v0.28.3: dungeons aplicam statMult ao avançar sala, shadow_ambush respeita tier, 6C em marcos e imunidades', () => {
  const world = createWorldState(902834);
  world.rules = { ...DEFAULT_WORLD_RULES, monsterStatMultiplier: 1.5 };
  world.divineFaith = 100;

  const portal = (world.dungeons ?? []).find(
    (d: DungeonSite) => d.isInfinitePortal && d.theme === 'volcanic_cavern'
  )!;
  const hero = makeHumanWarrior(world, 'h_dun', world.villages[0].id, portal.x, portal.y, {
    guildClass: 'Cavaleiro',
    hp: 100,
    maxHp: 100,
  });
  world.agents.push(hero);

  // startDungeonRun + avançar sala via stepDungeonRuns com sala vazia
  const run = startDungeonRun(world, portal, [hero], createRng(555), { startFloor: 1 })!;
  run.roomIndex = 0;
  run.totalRooms = 5;
  run.roomKind = 'combat';
  run.roomMonsters = []; // dispara advanceDungeonRoomOrFloor
  run.phase = 'combat';
  stepDungeonRuns(world, 0.2, () => 0.1);
  assert.equal(run.roomIndex, 1);

  if (run.roomKind === 'combat' && (run.roomMonsters?.length ?? 0) > 0) {
    const mon = run.roomMonsters![0];
    const baseStats = scaleDungeonMonsterStats(mon.species, run.floor, {
      isElite: mon.isElite,
      isBoss: mon.isBoss,
      enraged: mon.enraged,
      statMultiplier: 1.0,
    });
    assert.ok(
      mon.maxHp > baseStats.maxHp,
      `monsterStatMultiplier=1.5 deve aumentar HP (${mon.maxHp} vs base ${baseStats.maxHp})`
    );
  }

  // shadow_ambush no Andar 1 usa apenas tier1Pool
  run.floor = 1;
  run.roomMonsters = [];
  const res = castDungeonDivinePower(world, run.id, 'shadow_ambush', { rng: createRng(777) });
  assert.equal(res.ok, true);
  assert.ok((run.roomMonsters?.length ?? 0) >= 1);
  for (const m of run.roomMonsters!) {
    assert.ok(
      DUNGEON_THEME_CATALOG.volcanic_cavern.tier1Pool.includes(m.species),
      `shadow_ambush Andar 1 deve usar tier1Pool, gerou ${m.species}`
    );
  }

  // Labels curtos explícitos nos 6 poderes
  assert.equal(DUNGEON_DIVINE_POWER_CATALOG.healing_light.shortLabel, 'Cura');
  assert.equal(DUNGEON_DIVINE_POWER_CATALOG.valor_blessing.shortLabel, 'Bênção');
  assert.equal(DUNGEON_DIVINE_POWER_CATALOG.refuge_flame.shortLabel, 'Refúgio');
  assert.equal(DUNGEON_DIVINE_POWER_CATALOG.shadow_ambush.shortLabel, 'Emboscada');
  assert.equal(DUNGEON_DIVINE_POWER_CATALOG.trap_curse.shortLabel, 'Armadilha');
  assert.equal(DUNGEON_DIVINE_POWER_CATALOG.guardian_fury.shortLabel, 'Fúria');

  // consolidateBlockLootAtMilestone no andar 10 inclui receitas stage === '6C'
  const stage6CIds = new Set(FORGE_RECIPES.filter((r) => r.stage === '6C').map((r) => r.id));
  assert.ok(stage6CIds.size > 0);
  let saw6C = false;
  for (let seed = 1; seed <= 80; seed++) {
    run.floor = 10;
    hero.bag = undefined;
    consolidateBlockLootAtMilestone(world, run, createRng(seed * 97), false);
    const spare = (hero.bag as Agent['bag'])?.spareCraftedItem;
    if (spare && stage6CIds.has(spare.recipeId)) {
      saw6C = true;
      break;
    }
  }
  assert.equal(saw6C, true, 'Marco 10 deve sortear receitas stage 6C');

  // applyMonsterDamageImmunities
  const toxicRes = applyMonsterDamageImmunities('slime_toxic', { fire: 10, poison: 12, acid: 8 });
  assert.equal(toxicRes.poison, 0);
  assert.equal(toxicRes.acid, 0);
  assert.equal(toxicRes.fire, 10);
  assert.equal(toxicRes.total, 10);

  const mummyRes = applyMonsterDamageImmunities('mummy', { fire: 10, poison: 9, acid: 5 });
  assert.equal(mummyRes.fire, 15, 'Múmia deve sofrer +50% de fogo');
  assert.equal(mummyRes.poison, 0, 'Múmia é imune a veneno');
  assert.equal(mummyRes.acid, 5);
  assert.equal(mummyRes.total, 20);
});

test('5. v0.28.3: saveManager preserva campos de sala/monstros de dungeon e lastCaravanDay sem regenerar sala resolvida', () => {
  const world = createWorldState(902835);
  const vA = world.villages[0];
  const vB = makeVillage('vil_save_b', { centerX: vA.centerX + 300, centerY: vA.centerY });
  world.villages.push(vB);
  const rel = getOrCreateDiplomaticRelation(world, vA.id, vB.id);
  rel.state = 'trade_pact';
  rel.lastCaravanDay = 42;

  const portal = (world.dungeons ?? []).find((d: DungeonSite) => d.isInfinitePortal)!;
  const hero = makeHumanWarrior(world, 'h_save', vA.id, portal.x, portal.y, { guildClass: 'Cavaleiro' });
  world.agents.push(hero);

  const run = startDungeonRun(world, portal, [hero], createRng(888), { startFloor: 5 })!;
  run.roomKind = 'chest';
  run.roomEventResolved = true;
  run.roomMonsters = [
    {
      ...scaleDungeonMonsterStats('green_hag', 5, { isBoss: true }),
      id: 'hag_save',
      hasSummoned: true,
      isSummonedMinion: false,
      isMimicAmbush: true,
      hitCount: 3,
    },
  ];

  const serialized = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(serialized.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const loadedRel = getOrCreateDiplomaticRelation(parsed.envelope.world, vA.id, vB.id);
  assert.equal(loadedRel.lastCaravanDay, 42);

  const loadedRun = parsed.envelope.world.dungeonRuns?.[0];
  assert.ok(loadedRun);
  assert.equal(loadedRun!.roomKind, 'chest');
  assert.equal(loadedRun!.roomEventResolved, true);
  assert.equal(loadedRun!.roomMonsters?.length, 1);
  const lm = loadedRun!.roomMonsters![0];
  assert.equal(lm.id, 'hag_save');
  assert.equal(lm.hasSummoned, true);
  assert.equal(lm.isMimicAmbush, true);
  assert.equal(lm.hitCount, 3);

  // Também garante que sala não-combate vazia não é regenerada com monstros no load
  run.roomKind = 'fountain';
  run.roomEventResolved = false;
  run.roomMonsters = [];
  const parsed2 = parseWorldSaveJson(serializeWorldSave(world).json);
  assert.equal(parsed2.ok, true);
  if (!parsed2.ok) return;
  const lr2 = parsed2.envelope.world.dungeonRuns?.[0]!;
  assert.equal(lr2.roomKind, 'fountain');
  assert.equal(lr2.roomMonsters?.length ?? 0, 0);

  // Preserva flag explícita no helper direto
  generateCurrentDungeonRoom(lr2, true, 1);
  assert.equal(lr2.roomKind, 'fountain');
  assert.equal(lr2.roomMonsters?.length ?? 0, 0);
});

test('6. v0.28.3: maybeSpawnRacialSettlementDaily numera casas, limpa obstáculos e varia personalidade/traços', () => {
  const world = createWorldState(902836);
  world.time.totalDays = 25;
  world.lastRacialSettlementDay = -999;
  world.rules = { ...DEFAULT_WORLD_RULES, racialVillagesEnabled: true };

  // Garante >= 7 humanos vivos na aldeia principal
  const mainId = world.villages[0].id;
  while (world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === mainId).length < 8) {
    const idx = world.agents.length;
    world.agents.push(makeHumanWarrior(world, `pop_${idx}`, mainId, world.villages[0].centerX, world.villages[0].centerY));
  }

  const spawned = maybeSpawnRacialSettlementDaily(world);
  assert.ok(spawned, 'Deve fundar assentamento racial com >= 7 humanos e cooldown livre');

  const houses = world.structures.filter((s) => s.villageId === spawned!.id && s.kind === 'house');
  assert.equal(houses.length, 2);
  assert.equal(houses[0].name, 'Casa de Madeira #1');
  assert.equal(houses[1].name, 'Casa de Madeira #2');
  assert.equal(spawned!.nextHouseNumber, 3);

  const founders = world.agents.filter((a) => a.villageId === spawned!.id && a.alive);
  assert.equal(founders.length, 4);
  for (const f of founders) {
    const expectedTraits = buildVisibleTraits(f.personality, f.innateTraits, f.acquiredTraits ?? []);
    assert.deepEqual(f.traits, expectedTraits, 'traits deve estar sincronizado com personality/innateTraits');
    assert.ok(f.personality, 'Cada fundador racial deve receber uma personalidade válida');
  }

  // Nenhuma árvore/pedra/recurso ativo deve permanecer sob o footprint da fogueira ou casas recém-fundadas
  const newStructures = world.structures.filter(
    (s) => s.villageId === spawned!.id && (s.kind === 'campfire' || s.kind === 'house')
  );
  for (const st of newStructures) {
    const overlapping = world.resources.filter(
      (r) => r.amount > 0 && Math.hypot(r.x - st.x, r.y - st.y) < 18
    );
    assert.equal(overlapping.length, 0, `Não deve restar obstáculo sob ${st.name}`);
  }
});

test('7. v0.28.3+: Cérebro IA traduz Diretriz Ativa, foco econômico e motivo de fallback para português', () => {
  for (const [key, label] of Object.entries(MACRO_FOCUS_GOAL_LABELS_PT)) {
    assert.ok(label.length > 0 && label !== key, `focusGoal ${key} deve ter rótulo em português`);
  }
  for (const [key, label] of Object.entries(MACRO_ECONOMY_FOCUS_LABELS_PT)) {
    assert.ok(label.length > 0 && label !== key, `economyFocus ${key} deve ter rótulo em português`);
  }
  const formatted = formatMacroDirectiveLabel({
    focusGoal: 'prepare_winter',
    economyFocus: 'harvest',
    missionTitle: 'Garantir celeiros',
    riskAppetiteDelta: -3,
    expiresDay: 12,
  });
  assert.equal(formatted, 'Preparar para o inverno · Foco: Colheita — Garantir celeiros');
  assert.ok(!formatted.includes('prepare_winter'));
  assert.ok(!formatted.includes('harvest'));
  assert.equal(formatMacroErrorReason('timeout'), 'Tempo limite excedido');
  assert.equal(formatMacroErrorReason('rate_limit'), 'Limite de requisições atingido');
  assert.equal(formatMacroErrorReason('missing_key'), 'Chave de IA não configurada no servidor');
});

test('8. v0.28.3+: retry inteligente após fallback não trava por 4 dias e saveManager não persiste timeout transitório', () => {
  resetMacroDirectorBackoffForTests();
  const world = createWorldState(902838);
  world.time.totalDays = 1;
  const now = 1_700_000_000_000;

  world.macroDirector = {
    enabled: true,
    lastEvaluatedDay: 1,
    lastAppliedAtDay: 1,
    lastStatus: 'fallback',
    lastErrorReason: 'timeout',
    cooldownUntilMs: now + 35_000,
    aiChronicleEnabled: false,
    activeDirective: {
      focusGoal: 'expand',
      economyFocus: 'expansion',
      riskAppetiteDelta: 0,
      expiresDay: 5, // 4 dias à frente
    },
  };

  // Durante o cooldown, aguarda
  const duringCooldown = shouldWakeMacroDirector(world, now + 10_000);
  assert.equal(duringCooldown.wake, false);
  assert.equal(duringCooldown.reason, 'cooldown');

  // Assim que o cooldown vence, reavalia mesmo com expiresDay = 5
  const afterCooldown = shouldWakeMacroDirector(world, now + 36_000);
  assert.equal(afterCooldown.wake, true);
  assert.equal(afterCooldown.reason, 'retry_after_fallback');

  // missing_key não fica fazendo retry agressivo
  world.macroDirector.lastErrorReason = 'missing_key';
  world.macroDirector.cooldownUntilMs = now - 1;
  assert.equal(shouldWakeMacroDirector(world, now).wake, false);

  // saveManager não persiste lastErrorReason === 'timeout' como definitivo
  world.macroDirector.lastErrorReason = 'timeout';
  world.macroDirector.cooldownUntilMs = now + 35_000;
  const parsed = parseWorldSaveJson(serializeWorldSave(world).json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.envelope.world.macroDirector?.lastErrorReason, undefined);
  assert.equal(parsed.envelope.world.macroDirector?.cooldownUntilMs, undefined);

  // Em compensação, preserva motivos não-transitórios (ex.: missing_key)
  world.macroDirector.lastErrorReason = 'missing_key';
  const parsedMissing = parseWorldSaveJson(serializeWorldSave(world).json);
  assert.equal(parsedMissing.ok, true);
  if (!parsedMissing.ok) return;
  assert.equal(parsedMissing.envelope.world.macroDirector?.lastErrorReason, 'missing_key');
});
