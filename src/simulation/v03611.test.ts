import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyWorldEventMilestone,
  createWorldState,
  pruneWorldHistoryDaily,
  pushWorldEvent,
  stepWorld,
} from './engine';
import {
  MAX_HISTORY_LINE_CHARS,
  MAX_VILLAGE_HISTORY,
  pushVillageHistory,
} from './villages';
import {
  addClanHistoryMilestone,
  foundClan,
  MAX_CLAN_HISTORY,
} from './clans';
import {
  extractDungeonRunSafely,
  recordDungeonMemberDeath,
  retreatDungeonRunEarly,
  startDungeonRun,
  stepDungeonRuns,
} from './dungeons';
import {
  canPlaceOutpostShelter,
  tryEstablishOutpostOnExpedition,
} from './settlement6A';
import {
  buildDeterministicChronicleChapter,
  MAX_CHRONICLE_CHAPTER_HIGHLIGHTS,
} from '../services/macroDirector';
import {
  MAX_SAFE_SAVE_BYTES,
  parseWorldSaveJson,
  serializeWorldSave,
} from '../storage/saveManager';
import type { DungeonSite, Structure } from '../types/world';

test('v0.36.11 (1): Ausência de canteiros/obras comuns na Crônica Global + registro em village.history, preservando Forja e itens Raros/Lendários', () => {
  const world = createWorldState(361101, 'winding_river', 'classic');
  const village = world.villages[0];
  const builder = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;

  // 1a. Classificador não promove canteiros, casas comuns, poços ou barraquinhas
  assert.equal(
    classifyWorldEventMilestone(world, 'construction', `${builder.name} abriu um canteiro de obras para erguer Cabana 1.`),
    false
  );
  assert.equal(
    classifyWorldEventMilestone(world, 'construction', `${builder.name} iniciou a ampliação in-place da Forja da Aldeia para Forja Rúnica (Nv.2)!`),
    false
  );
  assert.equal(
    classifyWorldEventMilestone(world, 'construction', 'Casa de Pedra 2 foi reformada em pedra por Clara!'),
    false
  );
  assert.equal(
    classifyWorldEventMilestone(world, 'construction', 'Barraquinha do Mercador foi inaugurada por Clara!'),
    false
  );

  // 1b. Forja Lv.1 / Lv.2 e forjas Raras/Lendárias permanecem marcos globais (Teste 66 compatível)
  assert.equal(
    classifyWorldEventMilestone(world, 'construction', 'A Forja do Ferreiro Lv.1 foi concluída.'),
    true
  );
  assert.equal(
    classifyWorldEventMilestone(world, 'construction', 'Forja Rúnica (Nv.2) foi concluída por Bento!'),
    true
  );
  assert.equal(
    classifyWorldEventMilestone(world, 'construction', 'Bento forjou Lâmina de Aço [Raro] na Forja da Aldeia!'),
    true
  );
  assert.equal(
    classifyWorldEventMilestone(world, 'construction', 'Bento forjou Machado Rúnico [Lendário] na Forja Rúnica!'),
    true
  );

  // 1c. Conclusão de casa comum e posto avançado vai para village.history e NÃO polui world.events
  world.events = [];
  const house: Structure = {
    id: `str_${world.nextId++}`,
    kind: 'house',
    name: 'Cabana 1',
    villageId: village.id,
    x: village.centerX + 180,
    y: village.centerY + 40,
    buildProgress: 99,
    complete: false,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 3,
    roofColor: '#C69750',
    woodTone: '#B28256',
    variant: 0,
  };
  world.structures.push(house);
  builder.x = house.x - 54;
  builder.y = house.y + 30;
  builder.action = 'building';
  builder.targetId = house.id;
  builder.targetPos = { x: house.x - 54, y: house.y + 30 };
  builder.needs.hunger = 5;
  builder.needs.energy = 95;
  builder.needs.health = 100;
  builder.hp = builder.maxHp;

  for (let i = 0; i < 6 && !house.complete; i++) {
    stepWorld(world, 0.25);
  }
  assert.equal(house.complete, true, 'Casa deve ser concluída');
  assert.equal(
    world.events.some((e) => e.type === 'construction' && e.message.includes('Cabana 1')),
    false,
    'Conclusão de cabana comum não deve poluir a Crônica Global'
  );
  assert.ok(
    (village.history ?? []).some((h) => h.includes('Cabana 1')),
    'Conclusão de cabana comum deve ser registrada no Diário do Reino (village.history)'
  );

  // Outpost shelter também vai para village.history, não para world.events
  world.time.totalDays = 12;
  world.map.decor = [];
  world.dungeons = [];
  world.lostGodStatues = [];
  village.wood = 80;
  let outpostSpot: { x: number; y: number } | null = null;
  for (let x = 600; x < world.map.width - 600 && !outpostSpot; x += 240) {
    for (let y = 500; y < world.map.height - 500 && !outpostSpot; y += 240) {
      if (canPlaceOutpostShelter(world, x, y)) {
        outpostSpot = { x, y };
      }
    }
  }
  assert.ok(outpostSpot, 'Deve existir ao menos um local periférico seco para posto avançado');
  builder.x = outpostSpot!.x;
  builder.y = outpostSpot!.y;
  const outpost = tryEstablishOutpostOnExpedition(world, builder, (type, msg, target) =>
    pushWorldEvent(world, type, msg, target)
  );
  assert.ok(outpost, 'Posto avançado deve ser erguido em local válido');
  assert.equal(
    world.events.some((e) => e.message.includes(outpost!.name)),
    false,
    'Posto avançado não deve entrar na Crônica Global'
  );
  assert.ok(
    (village.history ?? []).some((h) => h.includes(outpost!.name)),
    'Posto avançado deve entrar no Diário do Reino'
  );
});

test('v0.36.11 (2): classifyWorldEventMilestone marca diplomacia (guerra/paz/aliança) e arco completo de Dungeon em 3 marcos sem spam por andar', () => {
  const world = createWorldState(361102, 'winding_river', 'classic');
  const village = world.villages[0];
  const heroes = world.agents.filter((a) => a.alive && a.species === 'human').slice(0, 2);

  // Diplomacia
  assert.equal(
    classifyWorldEventMilestone(world, 'settlement', 'Declaração de Guerra! Tensões fronteiriças inflamaram combate entre Aldeia A e Aldeia B.'),
    true
  );
  assert.equal(
    classifyWorldEventMilestone(world, 'settlement', 'Tratado de Paz assinado entre Aldeia A e Aldeia B! Exaustão de guerra encerra o conflito.'),
    true
  );
  assert.equal(
    classifyWorldEventMilestone(world, 'settlement', 'Aliança Defensiva selada entre Aldeia A e Aldeia B!'),
    true
  );
  assert.equal(
    classifyWorldEventMilestone(world, 'settlement', 'Pacto Comercial firmado entre Aldeia A e Aldeia B!'),
    true
  );

  // Arco de Dungeon: entrada, marco 5, extração com baixas/relíquia, recuo e wipe total
  const dungeon: DungeonSite = {
    id: 'dng_test_3611',
    kind: 'ruins',
    name: 'Cripta dos Antigos',
    biomeTheme: 'whispering_woods',
    chunkCol: 1,
    chunkRow: 1,
    dangerTier: 2,
    isBossLair: false,
    guardianSpecies: 'skeleton',
    guardianCount: 1,
    x: village.centerX + 350,
    y: village.centerY + 120,
    state: 'active',
    clearedDay: null,
    respawnAfterDays: 10,
    chest: {
      x: village.centerX + 370,
      y: village.centerY + 120,
      opened: false,
      coins: 20,
      specialItem: null,
    },
    theme: 'cursed_crypt',
    activeRunId: null,
  };
  world.dungeons = [dungeon];
  world.events = [];

  const emit = (
    type: Parameters<typeof pushWorldEvent>[1],
    msg: string,
    tgt?: Parameters<typeof pushWorldEvent>[3]
  ) => pushWorldEvent(world, type, msg, tgt);

  const run = startDungeonRun(world, dungeon, heroes, () => 0.5, {
    startFloor: 1,
    emitEvent: emit,
  })!;
  assert.ok(run);
  assert.equal(world.events.length, 1);
  assert.equal(world.events[0].isMilestone, true, 'Entrada na dungeon deve ser marco');

  // Avançar salas/andares 2, 3 e 4 não deve gerar spam por andar
  for (let targetFloor = 2; targetFloor <= 4; targetFloor++) {
    run.roomIndex = run.totalRooms - 1;
    run.roomMonsters = [];
    run.roomEventResolved = true;
    run.phase = 'combat';
    run.phaseTimerSec = 0;
    stepDungeonRuns(world, 0.5, () => 0.5, emit);
    assert.equal(run.floor, targetFloor);
  }
  const nonFiveFloorEvents = world.events.filter(
    (e) => e.message.includes('Andar 2') || e.message.includes('Andar 3') || e.message.includes('Andar 4')
  );
  assert.equal(nonFiveFloorEvents.length, 0, 'Andares intermediários 2/3/4 não devem gerar spam na Crônica Global');

  // Andar 5 (múltiplo de 5) DEVE emitir marco
  run.roomIndex = run.totalRooms - 1;
  run.roomMonsters = [];
  run.roomEventResolved = true;
  run.phase = 'combat';
  run.phaseTimerSec = 0;
  stepDungeonRuns(world, 0.5, () => 0.5, emit);
  assert.equal(run.floor, 5);
  const floor5Evt = world.events.find((e) => e.type === 'dungeon' && e.message.includes('Andar 5'));
  assert.ok(floor5Evt, 'Múltiplo de 5 deve emitir evento de profundidade notável');
  assert.equal(floor5Evt!.isMilestone, true);

  // Morte de 1 membro + extração segura deve mencionar sobreviventes, baixa, moedas e relíquia
  recordDungeonMemberDeath(world, run, heroes[1], 'Esqueleto Guerreiro', () => 0.5, emit);
  run.securedLoot.coins = 75;
  run.securedLoot.items.push({
    id: 'rel_3611',
    name: 'Anel das Brumas',
    effect: 'lifesteal',
  });
  extractDungeonRunSafely(world, run, () => 0.5, emit);
  const extractEvt = world.events.find((e) => e.type === 'dungeon' && e.message.includes('extraiu'));
  assert.ok(extractEvt, 'Extração deve emitir evento');
  assert.equal(extractEvt!.isMilestone, true);
  assert.ok(extractEvt!.message.includes('1 sobrevivente'), extractEvt!.message);
  assert.ok(extractEvt!.message.includes('1 baixa'), extractEvt!.message);
  assert.ok(extractEvt!.message.includes('75 moedas'), extractEvt!.message);
  assert.ok(extractEvt!.message.includes('1 relíquia'), extractEvt!.message);

  // Recuo precoce é marco
  const survivor = heroes[0];
  const run2 = startDungeonRun(world, dungeon, [survivor], () => 0.5, { startFloor: 1, emitEvent: emit })!;
  retreatDungeonRunEarly(world, run2, 'energia baixa', () => 0.5, emit);
  const retreatEvt = world.events.find((e) => e.type === 'dungeon' && e.message.includes('recuou'));
  assert.ok(retreatEvt && retreatEvt.isMilestone === true, 'Recuo precoce deve ser marco');

  // Wipe total em stepDungeonRuns emite evento explícito de aniquilação
  const hero3 = world.agents.find((a) => a.alive && a.species === 'human' && a.id !== survivor.id)!;
  const run3 = startDungeonRun(world, dungeon, [hero3], () => 0.5, { startFloor: 3, emitEvent: emit })!;
  assert.ok(run3);
  hero3.alive = false;
  stepDungeonRuns(world, 0.5, () => 0.5, emit);
  const wipeEvt = world.events.find((e) => e.type === 'dungeon' && e.message.includes('aniquilado'));
  assert.ok(wipeEvt, 'Wipe total deve emitir evento explícito na Crônica Global');
  assert.equal(wipeEvt!.isMilestone, true, 'Wipe total deve ser isMilestone=true');
  assert.ok(
    (village.history ?? []).some((h) => h.includes('aniquilado')),
    'Wipe total deve ser registrado no Diário do Reino'
  );
});

test('v0.36.11 (3): Capítulo anual suporta até 20 destaques sem truncar anos movimentados e prune preserva <= 85 eventos', () => {
  assert.equal(MAX_CHRONICLE_CHAPTER_HIGHLIGHTS, 20);
  const world = createWorldState(361103, 'winding_river', 'classic', { startingMode: 'four_kingdoms' });
  world.events = [];
  world.time.year = 3;

  for (let i = 1; i <= 24; i++) {
    pushWorldEvent(
      world,
      'discovery',
      `Marco histórico #${i} dos Quatro Reinos no Ano 3.`
    );
  }

  const chapter = buildDeterministicChronicleChapter(world, 3);
  assert.equal(chapter.highlights.length, 20, 'Capítulo anual deve comportar até 20 destaques únicos');

  // Verificar que pruneWorldHistoryDaily preserva teto <= 85 (Teste 67 compatível)
  for (let i = 1; i <= 110; i++) {
    pushWorldEvent(world, 'trade', `Rotina comercial ${i}`);
  }
  pruneWorldHistoryDaily(world);
  assert.ok(world.events.length <= 85, `Esperado <= 85 eventos após poda, veio ${world.events.length}`);
});

test('v0.36.11 (4): Teto FIFO de 16 em village.history e 12 em clan.history preservando índice [0], dedup e <= 120 chars', () => {
  assert.equal(MAX_VILLAGE_HISTORY, 16);
  assert.equal(MAX_CLAN_HISTORY, 12);
  const world = createWorldState(361104, 'winding_river', 'classic');
  const village = world.villages[0];
  assert.ok(village.history && village.history.length >= 1, 'Vila fundadora nasce com entrada [0]');
  const villageFounding = village.history![0];

  // Deduplicação consecutiva + truncamento em 120 chars
  const hugeLine = `Ano 1: ${'X'.repeat(160)}`;
  pushVillageHistory(village, hugeLine);
  pushVillageHistory(village, hugeLine);
  assert.equal(village.history!.length, 2, 'Linha idêntica consecutiva não deve duplicar');
  assert.equal(village.history![1].length, MAX_HISTORY_LINE_CHARS);

  // Rotação FIFO em 16 preservando [0]
  for (let i = 1; i <= 22; i++) {
    pushVillageHistory(village, `Ano ${i}: Evento Cívico #${i}`);
  }
  assert.equal(village.history!.length, 16);
  assert.equal(village.history![0], villageFounding, 'Índice [0] de fundação da vila deve ser preservado');
  assert.equal(village.history![15], 'Ano 22: Evento Cívico #22');

  // Clã: teto 12 preservando [0] e truncamento em 120 chars
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const clan = foundClan(humans[0], world, () => 0.3, {
    reason: 'family',
    initialMembers: [humans[0], humans[1]],
  })!;
  const clanFounding = clan.history![0];
  addClanHistoryMilestone(clan, `Ano 1: ${'Y'.repeat(150)}`);
  assert.equal(clan.history![clan.history!.length - 1].length, MAX_HISTORY_LINE_CHARS);
  for (let i = 1; i <= 18; i++) {
    addClanHistoryMilestone(clan, `Feito Dinástico #${i} no Ano ${i}`);
  }
  assert.equal(clan.history!.length, 12);
  assert.equal(clan.history![0], clanFounding, 'Índice [0] de fundação do clã deve ser preservado');
  assert.equal(clan.history![11], 'Feito Dinástico #18 no Ano 18');
});

test('v0.36.11 (5): Round-trip de save (16/12/20) e migração determinística de saves legados sem consumir RNG global', () => {
  const world = createWorldState(361105, 'winding_river', 'classic', { startingMode: 'four_kingdoms' });
  const v0 = world.villages[0];
  for (let i = 1; i <= 20; i++) {
    pushVillageHistory(v0, `Ano ${i}: Obra cívica ${i}`);
  }
  const humans = world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === v0.id);
  const clan = foundClan(humans[0], world, () => 0.4, {
    reason: 'family',
    initialMembers: humans.slice(0, 2),
  })!;
  for (let i = 1; i <= 15; i++) {
    addClanHistoryMilestone(clan, `Marco Dinástico ${i} no Ano ${i}`);
  }
  world.events = [];
  for (let i = 1; i <= 20; i++) {
    pushWorldEvent(world, 'discovery', `Descoberta anual #${i} no Ano 1.`);
  }
  world.chronicles = world.chronicles ?? [];
  world.chronicles.push(buildDeterministicChronicleChapter(world, 1));

  const saved = serializeWorldSave(world);
  assert.ok(saved.bytes < MAX_SAFE_SAVE_BYTES, `Save deve ficar muito abaixo do teto (${saved.bytes} bytes)`);

  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const loadedV0 = parsed.envelope.world.villages.find((v) => v.id === v0.id)!;
  assert.equal(loadedV0.history?.length, 16);
  assert.equal(loadedV0.history?.[0], v0.history?.[0]);

  const loadedClan = parsed.envelope.world.clans.find((c) => c.id === clan.id)!;
  assert.equal(loadedClan.history?.length, 12);
  assert.equal(loadedClan.history?.[0], clan.history?.[0]);

  const loadedChronicles = parsed.envelope.world.chronicles ?? [];
  assert.equal(
    loadedChronicles[0]?.highlights.length,
    20,
    'Save/Load deve preservar todos os 20 destaques do capítulo anual'
  );

  // Migração de save legado sem village.history e sem clan.history deve ser 100% determinística (zero Math.random)
  const legacyRaw = JSON.parse(saved.json);
  for (const v of legacyRaw.world.villages) delete v.history;
  for (const c of legacyRaw.world.clans) delete c.history;
  const legacyJson = JSON.stringify(legacyRaw);

  const origRandom = Math.random;
  let randomCalls = 0;
  Math.random = () => {
    randomCalls++;
    return origRandom();
  };
  try {
    const legacy1 = parseWorldSaveJson(legacyJson);
    const legacy2 = parseWorldSaveJson(legacyJson);
    assert.equal(legacy1.ok, true);
    assert.equal(legacy2.ok, true);
    if (!legacy1.ok || !legacy2.ok) return;
    assert.equal(randomCalls, 0, 'Migração de saves legados nunca deve chamar Math.random');
    for (let i = 0; i < legacy1.envelope.world.villages.length; i++) {
      const h1: string[] | undefined = legacy1.envelope.world.villages[i].history;
      const h2: string[] | undefined = legacy2.envelope.world.villages[i].history;
      assert.ok(h1 && h1.length === 1 && h1[0].includes('Fundação de'), `Fallback legado esperado para vila ${i}`);
      assert.deepEqual(h1, h2, 'Fallback legado deve ser 100% determinístico');
    }
  } finally {
    Math.random = origRandom;
  }
});
