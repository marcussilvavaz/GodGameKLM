import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import { createRng } from './mapGenerator';
import {
  buildWordOfGodSnapshot,
  executeWordOfGodPlan,
  parseWordOfGodOffline,
  type WordOfGodPlan,
} from './wordOfGod';
import {
  castMapControlledStorm,
  castMapFertileRain,
  castWhisperInduceMeeting,
  summonDivineWeather,
} from './divinePowers';
import {
  triggerCropBlightEvent,
  triggerWinterFeverOutbreakEvent,
} from './worldEvents';
import {
  ensureLostGodStatuesInWorld,
  replaceOrConsecrateProphet,
} from './lostGod';
import { getDiplomaticKey } from './diplomacy';
import { clearExpiredMacroDirective } from '../services/macroDirector';
import {
  getChatterBackoffUntilMs,
  requestAiChatterBatchAsync,
  resetChatterBackoffForTests,
} from '../services/chatterService';
import {
  parseWorldSaveJson,
  serializeWorldSave,
} from '../storage/saveManager';
import type { WorldState } from '../types/world';

function makeMultiVillageWorld(seed: number): WorldState {
  const world = createWorldState(seed, undefined, 'classic', {
    mapSize: '7x7',
    startingMode: 'four_kingdoms',
  });
  world.time.totalDays = 20;
  world.time.dayOfSeason = 5;
  world.divineFaith = 100;
  world.freeFaithMode = false;
  ensureLostGodStatuesInWorld(world);
  return world;
}

test('v0.40.2 (1): Tarifa justa pós-execução (estorno) e requestId não queimado em rejeições', () => {
  const world = makeMultiVillageWorld(40201);
  const vA = world.villages[0];

  // Parte A: requestId não pode ser queimado em invalid_plan, no_valid_actions nem insufficient_faith
  const reusedNonce = 'wog_reuse_40201';

  const invalidRes = executeWordOfGodPlan(
    world,
    { actions: [] },
    { requestId: reusedNonce }
  );
  assert.equal(invalidRes.ok, false);
  assert.equal(invalidRes.blockedReason, 'no_valid_actions');

  const noTargetRes = executeWordOfGodPlan(
    world,
    {
      actions: [{ type: 'adjust_village_resources', villageId: 'vila_fantasma_xyz', foodDelta: 40 }],
    },
    { requestId: reusedNonce }
  );
  assert.equal(noTargetRes.ok, false);
  assert.equal(noTargetRes.blockedReason, 'no_valid_actions');

  world.divineFaith = 5;
  const lowFaithRes = executeWordOfGodPlan(
    world,
    {
      actions: [{ type: 'adjust_village_resources', villageId: vA.id, foodDelta: 40 }],
    },
    { requestId: reusedNonce }
  );
  assert.equal(lowFaithRes.ok, false);
  assert.equal(lowFaithRes.blockedReason, 'insufficient_faith');

  // Após recarregar Fé, o MESMO requestId deve executar normalmente uma única vez
  world.divineFaith = 100;
  const okRes = executeWordOfGodPlan(
    world,
    {
      actions: [{ type: 'adjust_village_resources', villageId: vA.id, foodDelta: 40 }],
    },
    { requestId: reusedNonce }
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.faithCost, 20);
  assert.equal(world.divineFaith, 80);

  // Somente após execução aceita o mesmo requestId passa a ser bloqueado como duplicado
  const dupRes = executeWordOfGodPlan(
    world,
    {
      actions: [{ type: 'adjust_village_resources', villageId: vA.id, foodDelta: 40 }],
    },
    { requestId: reusedNonce }
  );
  assert.equal(dupRes.ok, false);
  assert.equal(dupRes.blockedReason, 'duplicate_request');

  // Parte B: 2 ações preparadas onde a 2ª falha em runtime (winter_fever_outbreak sem adultos saudáveis)
  // Deve cobrar apenas 1 ação simples (20 Fé) em vez de 45 Fé (2 ações com evento global).
  for (const ag of world.agents) {
    if (ag.alive && ag.species === 'human') {
      ag.condition = { kind: 'winter_fever', severity: 40, daysLeft: 2 };
    }
  }
  world.divineFaith = 100;
  const partialPlan: WordOfGodPlan = {
    actions: [
      { type: 'adjust_village_resources', villageId: vA.id, foodDelta: 30 },
      { type: 'trigger_world_event', eventKind: 'winter_fever_outbreak' },
    ],
  };
  const partialRes = executeWordOfGodPlan(world, partialPlan, { requestId: 'wog_refund_40201' });
  assert.equal(partialRes.ok, true);
  assert.equal(partialRes.manifested.length, 1, 'Apenas 1 ação deve manifestar');
  assert.equal(partialRes.rejected.length, 1, 'A 2ª ação deve falhar em runtime');
  assert.equal(partialRes.faithCost, 20, 'Deve cobrar apenas 20 Fé pela única ação manifestada');
  assert.equal(world.divineFaith, 80, 'Saldo deve refletir estorno da diferença de Fé');
});

test('v0.40.2 (2): Parser offline PT-BR — negações, frases específicas, substrings de vilas, múltiplos comandos e limite de 4 ações', () => {
  const world = makeMultiVillageWorld(40202);
  world.villages[0].name = 'Sol';
  world.villages[1].name = 'Sol Nascente';
  world.villages[2].name = 'Pedra Fria';

  // 1. "parar chuva" -> clear (nunca fertile_rain)
  const stopRain = parseWordOfGodOffline(world, 'Quero parar chuva agora');
  assert.equal(stopRain.actions.length, 1);
  assert.equal(stopRain.actions[0].type, 'set_weather');
  assert.equal(stopRain.actions[0].weather, 'clear');

  // 2. "chuva de ouro" -> impossível, não dispara fertile_rain
  const goldRain = parseWordOfGodOffline(world, 'Façam uma chuva de ouro sobre o vale');
  assert.equal(goldRain.actions.length, 0, 'chuva de ouro não pode disparar chuva fértil');
  assert.ok((goldRain.unsupportedRequests?.length ?? 0) > 0);

  // 3. "sem fome" / "acabar com a fome" -> foodDelta positivo, nunca -40
  const noHunger = parseWordOfGodOffline(world, 'Acabar com a fome em Sol');
  assert.equal(noHunger.actions.length, 1);
  assert.equal(noHunger.actions[0].type, 'adjust_village_resources');
  assert.ok((noHunger.actions[0].foodDelta ?? 0) > 0, 'sem fome deve somar comida, nunca reduzir');

  // 4. "matar goblins" -> aviso em unsupportedRequests, nunca trigger_goblin_raid
  const killGoblins = parseWordOfGodOffline(world, 'Quero matar goblins imediatamente');
  assert.equal(
    killGoblins.actions.some((a) => a.type === 'trigger_goblin_raid'),
    false,
    'Verbo hostil contra goblins não pode disparar ataque goblin'
  );
  assert.ok((killGoblins.unsupportedRequests?.length ?? 0) > 0);

  // 5. "febre de inverno" -> winter_fever_outbreak, nunca set_season: Inverno
  const fever = parseWordOfGodOffline(world, 'Que venha febre de inverno sobre o vale');
  assert.equal(fever.actions.some((a) => a.type === 'set_season'), false);
  assert.equal(
    fever.actions.some((a) => a.type === 'trigger_world_event' && a.eventKind === 'winter_fever_outbreak'),
    true
  );

  // 6. Negação explícita de guerra -> rejeita em vez de declarar guerra
  const noWar = parseWordOfGodOffline(world, 'Não quero guerra entre Sol e Pedra Fria');
  assert.equal(
    noWar.actions.some((a) => a.type === 'force_war' || a.type === 'force_holy_war'),
    false,
    'Frase negativa explícita não pode declarar guerra'
  );
  assert.ok((noWar.unsupportedRequests?.length ?? 0) > 0);

  // 7. Substring "Sol" dentro de "Sol Nascente" não pode casar 2 reinos!
  const subWar = parseWordOfGodOffline(world, 'Declarem guerra em Sol Nascente');
  assert.equal(
    subWar.actions.some((a) => a.type === 'force_war' || a.type === 'force_holy_war'),
    false,
    '"Sol Nascente" contém "Sol", mas representa apenas 1 reino'
  );

  // 8. Múltiplos recursos no mesmo comando (comida + madeira + ferro) sem else-if
  const multiRes = parseWordOfGodOffline(world, 'Mais comida, mais madeira e mais ferro em Pedra Fria');
  const resAction = multiRes.actions.find((a) => a.type === 'adjust_village_resources');
  assert.ok(resAction);
  assert.equal(resAction?.villageId, world.villages[2].id);
  assert.ok((resAction?.foodDelta ?? 0) > 0);
  assert.ok((resAction?.woodDelta ?? 0) > 0);
  assert.ok((resAction?.ironOreDelta ?? 0) > 0);

  // 9. Profeta nomeado inexistente -> rejeição clara, sem escolher candidato aleatório
  const badProphet = parseWordOfGodOffline(world, 'Nomeiem Zorgon Inexistente como profeta');
  assert.equal(
    badProphet.actions.some((a) => a.type === 'consecrate_or_replace_prophet'),
    false,
    'Nome específico inexistente não pode virar escolha aleatória de profeta'
  );
  assert.ok((badProphet.unsupportedRequests?.length ?? 0) > 0);

  // 10. > 4 ações -> trunca em 4 e registra aviso em unsupportedRequests
  const overflow = parseWordOfGodOffline(
    world,
    'Verão, chuva fértil, mais comida em Pedra Fria, invocar lobo em Pedra Fria, invocar dragão em Pedra Fria e lua de sangue'
  );
  assert.equal(overflow.actions.length, 4, 'Limite estrito de 4 ações');
  assert.ok(
    (overflow.unsupportedRequests ?? []).some((u) => /4 a[cç][oõ]es/i.test(u)),
    'Excesso de ações além de 4 deve ser reportado em unsupportedRequests'
  );
});

test('v0.40.2 (3): Rigor de alvos (purify_statue, summon_creature, heal cativo, afflict/desecrate) e snapshot <= 3 KB', () => {
  const world = makeMultiVillageWorld(40203);
  const vA = world.villages[0];
  const vB = world.villages[1];
  const statue = world.lostGodStatues![0];
  statue.discoveredByVillageIds = [vA.id];
  statue.desecratedByVillageId = vB.id;
  statue.desecratedDay = world.time.totalDays;
  statue.desecratedUntilDay = world.time.totalDays + 6;

  // 1. purify_statue com villageId inválido deve ser rejeitado (sem fallback global)
  const badPurify = executeWordOfGodPlan(world, {
    actions: [{ type: 'purify_statue', aspect: statue.aspect, villageId: 'vila_inexistente_99' }],
  });
  assert.equal(badPurify.ok, false);
  assert.equal(badPurify.blockedReason, 'no_valid_actions');
  assert.equal(statue.desecratedByVillageId, vB.id, 'Estátua não pode ser purificada por fallback silencioso');

  // 2. summon_creature sem villageId em mapa multi-vila não pode adivinhar villages[0]
  const ambiguousSummon = executeWordOfGodPlan(world, {
    actions: [{ type: 'summon_creature', species: 'wolf', count: 1 }],
  });
  assert.equal(ambiguousSummon.ok, false);
  assert.equal(ambiguousSummon.blockedReason, 'no_valid_actions');

  // 3. heal não pode curar/acordar cativo dentro de jaula goblin
  const villageHumans = world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === vA.id);
  const captive = villageHumans[0];
  captive.captiveInStructureId = 'goblin_cage_test_1';
  captive.action = 'captive';
  captive.unconscious = true;
  captive.hp = 0;
  captive.needs.health = 10;

  const healRes = executeWordOfGodPlan(world, {
    actions: [{ type: 'heal_or_afflict_village', villageId: vA.id, mode: 'heal' }],
  });
  assert.equal(healRes.ok, true);
  assert.equal(captive.unconscious, true, 'Cativo em jaula goblin não pode ser acordado por heal');
  assert.equal(captive.hp, 0, 'Cativo em jaula goblin não pode recuperar HP via heal');

  // 4. afflict pré-validado falha antes de cobrar Fé quando 0 adultos saudáveis
  for (const ag of villageHumans) {
    ag.condition = { kind: 'winter_fever', severity: 45, daysLeft: 2 };
  }
  const faithBeforeAfflict = world.divineFaith!;
  const afflictFail = executeWordOfGodPlan(world, {
    actions: [{ type: 'heal_or_afflict_village', villageId: vA.id, mode: 'afflict' }],
  });
  assert.equal(afflictFail.ok, false);
  assert.equal(afflictFail.blockedReason, 'no_valid_actions');
  assert.equal(world.divineFaith, faithBeforeAfflict, 'Fé não pode ser cobrada quando afflict falha na pré-validação');

  // 5. desecrate_statue pré-validado rejeita estátua inelegível (sem devoto rival)
  const nonDiscoveredStatue = world.lostGodStatues![1];
  nonDiscoveredStatue.discoveredByVillageIds = [];
  const desecrateFail = executeWordOfGodPlan(world, {
    actions: [{ type: 'desecrate_statue', villageId: vA.id, aspect: nonDiscoveredStatue.aspect }],
  });
  assert.equal(desecrateFail.ok, false);
  assert.equal(desecrateFail.blockedReason, 'no_valid_actions');

  // 6. Snapshot completo <= 3 KB preservando ironOre, >12 clãs, estátuas e líderes
  vA.materials = { ...(vA.materials ?? {}), ironOre: 77 };
  world.clans = Array.from({ length: 16 }, (_, idx) => ({
    id: `clan_snap_${idx}`,
    name: `Clã ${idx + 1}`,
    surname: `Casa${idx + 1}`,
    originClanId: null,
    villageId: vA.id,
    foundedYear: 1,
    foundedDay: 1,
    founderId: villageHumans[0].id,
    leaderId: villageHumans[0].id,
    bannerColor: '#C9963B',
    crest: 'sun' as const,
    ethos: 'brave' as const,
    prestige: 10 + idx,
    extinct: false,
    history: ['Fundado'],
  })) as unknown as WorldState['clans'];

  const snap = buildWordOfGodSnapshot(world);
  const bytes = Buffer.byteLength(JSON.stringify(snap), 'utf8');
  assert.ok(bytes <= 3072, `Snapshot deve caber em <= 3072 bytes UTF-8 (obtido ${bytes})`);
  assert.equal(snap.villages[0].ironOre, 77, 'Snapshot deve preservar ironOre');
  assert.ok(snap.clans.length > 12, `Snapshot não deve cortar clãs em 12 (obtido ${snap.clans.length})`);
  assert.ok((snap.statues?.length ?? 0) >= 1, 'Snapshot deve incluir resumo de estátuas descobertas');
  assert.ok((snap.leaders?.length ?? 0) >= 1, 'Snapshot deve incluir resumo de líderes/candidatos');
});

test('v0.40.2 (4): Poderes divinos, crises globais, clearExpiredMacroDirective e cancelamento abortado no chatterService', async () => {
  const world = makeMultiVillageWorld(40204);
  const vA = world.villages[0];
  const rng = createRng(40204);

  // 1. summonDivineWeather limpa fertile_rain ao invocar severe_storm e respeita ignoreCooldown
  castMapFertileRain(world, vA.centerX, vA.centerY);
  assert.equal(world.divineWeather?.kind, 'fertile_rain');
  world.lastNaturalWeatherDay = 5;
  const stormRes = summonDivineWeather(world, 'severe_storm', true, undefined, {
    skipFaithCost: true,
    ignoreCooldown: true,
  });
  assert.equal(stormRes.ok, true);
  assert.equal(world.divineWeather, null, 'severe_storm deve limpar divineWeather (fertile_rain)');
  assert.equal(
    world.lastNaturalWeatherDay,
    5,
    'ignoreCooldown: true não deve sobrescrever lastNaturalWeatherDay'
  );

  // 2. triggerWinterFeverOutbreakEvent com 0 adultos saudáveis retorna null e não suja activeWorldEvent
  world.activeWorldEvent = null;
  for (const ag of world.agents) {
    if (ag.alive && ag.species === 'human') {
      ag.condition = { kind: 'winter_fever', severity: 30, daysLeft: 2 };
    }
  }
  const emptyFever = triggerWinterFeverOutbreakEvent(world, rng, undefined, { force: true });
  assert.equal(emptyFever, null, 'Sem adultos saudáveis, surto de febre deve retornar null');
  assert.equal(world.activeWorldEvent, null, 'activeWorldEvent não pode ser ativado quando infected === 0');

  // 3. triggerCropBlightEvent com force: true atualiza globalCrisisCooldownUntilDay
  world.globalCrisisCooldownUntilDay = 0;
  const blight = triggerCropBlightEvent(world, rng, undefined, { force: true });
  assert.ok(blight);
  assert.ok(
    (world.globalCrisisCooldownUntilDay ?? 0) > world.time.totalDays,
    'force: true deve atualizar globalCrisisCooldownUntilDay'
  );

  // 4. castMapControlledStorm ignora agente inconsciente (não chama syncAgentHpFromHealthPct)
  const downed = world.agents.find((a) => a.alive && a.species === 'human' && a.villageId === vA.id)!;
  downed.x = vA.centerX + 10;
  downed.y = vA.centerY + 10;
  downed.isInsideHouse = false;
  downed.unconscious = true;
  downed.hp = 0;
  downed.needs.health = 45;
  castMapControlledStorm(world, vA.centerX, vA.centerY, rng);
  assert.equal(downed.hp, 0, 'Tempestade Controlada não pode ressuscitar HP de agente inconsciente');

  // 5. castWhisperInduceMeeting bloqueia agentes/parceiros em masmorra, cativos, inconscientes ou em missão
  const humans = world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === vA.id);
  const a0 = humans[1];
  const a1 = humans[2];
  a0.unconscious = false;
  a0.inDungeonId = null;
  a0.captiveInStructureId = null;
  a0.partyId = 'party_busy_1';
  const busySelfRes = castWhisperInduceMeeting(world, a0.id);
  assert.equal(busySelfRes.ok, false);
  assert.equal(busySelfRes.blockedReason, 'unavailable');

  // Parceiro em masmorra não pode ser puxado pelo Sussurro
  a0.partyId = null;
  a0.partnerId = a1.id;
  a1.partnerId = a0.id;
  a1.inDungeonId = 'dung_1';
  const meetRes = castWhisperInduceMeeting(world, a0.id);
  if (meetRes.ok) {
    assert.notEqual(a0.targetId, a1.id, 'Parceiro em masmorra não pode ser selecionado para encontro');
    assert.equal(a1.inDungeonId, 'dung_1');
  }
  a1.inDungeonId = null;

  // 6. clearExpiredMacroDirective unificado com <=
  world.macroDirector = {
    enabled: true,
    lastEvaluatedDay: world.time.totalDays - 3,
    activeDirective: {
      focusGoal: 'expand',
      riskAppetiteDelta: 0,
      expiresDay: world.time.totalDays,
    },
    aiChronicleEnabled: false,
  };
  clearExpiredMacroDirective(world);
  assert.equal(
    world.macroDirector?.activeDirective,
    null,
    'Diretriz com expiresDay === totalDays deve ser limpa por clearExpiredMacroDirective'
  );

  // 7. chatterService abortado pelo chamador não suja serverChatterBackoffUntil nem liveChatterPool
  resetChatterBackoffForTests();
  world.liveChatterPool = undefined;
  const ac = new AbortController();
  ac.abort();
  const abortedChatter = await requestAiChatterBatchAsync(world, { signal: ac.signal });
  assert.equal(abortedChatter.accepted, false);
  assert.equal(getChatterBackoffUntilMs(), 0, 'Abort pelo chamador não deve disparar backoff');
  assert.equal(world.liveChatterPool, undefined, 'Abort pelo chamador não deve gravar no pool');
});

test('v0.40.2 (5): Save/Load round-trip (zero-RNG) — missões válidas/inválidas, Profeta vs councilRole, clima/evento expirado e pendingSacred órfão', () => {
  const world = makeMultiVillageWorld(40205);
  const vA = world.villages[0];
  const vB = world.villages[1];
  const humansA = world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === vA.id);
  const humansB = world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === vB.id);

  // 1. Missões válidas devem persistir; missões com alvo inexistente/morto devem ser descartadas
  const raiderValid = humansA[0];
  raiderValid.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: vB.id,
    expiresSec: 80,
    initialCount: 3,
  };
  const raiderInvalid = humansA[1];
  raiderInvalid.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: 'vila_fantasma_40205',
    expiresSec: 80,
  };
  const duelistValid = humansA[2];
  const duelTargetAlive = humansB[0];
  duelistValid.vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: duelTargetAlive.id,
    targetVillageId: vB.id,
    expiresSec: 65,
    phase: 'traveling',
  };
  const duelistInvalid = humansA[3] ?? humansB[1];
  duelistInvalid.vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: 'agente_morto_inexistente',
    targetVillageId: vB.id,
    expiresSec: 65,
    phase: 'traveling',
  };

  // 2. Profeta vivo com councilRole corrompido deve ter councilRole limpo no load
  const prophet = humansB[1] ?? humansB[0];
  const statue = world.lostGodStatues![0];
  statue.discoveredByVillageIds = [vB.id];
  const consecrateRes = replaceOrConsecrateProphet(world, vB, statue.aspect, prophet.id);
  assert.equal(consecrateRes.ok, true);
  prophet.councilRole = 'chief';
  vB.council = {
    chiefAgentId: prophet.id,
    chiefClanId: null,
    marshalAgentId: null,
    treasurerAgentId: null,
    nextElectionYear: world.time.year + 2,
    rulingFocus: 'balanced',
  };

  // 3. activeWorldEvent expirado e naturalWeather expirado (remainingSeconds <= 0)
  world.activeWorldEvent = {
    kind: 'blood_moon',
    expiresDay: world.time.totalDays, // já expirado (totalDays >= expiresDay)
  };
  world.naturalWeather = {
    kind: 'severe_storm',
    remainingSeconds: 0,
    durationSeconds: 45,
    intensity: 1,
    startedDay: world.time.totalDays,
  };

  // 4. pendingSacredCouncilReview órfão (sem pendingSacredReason)
  const relKey = getDiplomaticKey(vA.id, vB.id);
  world.diplomacy = world.diplomacy ?? {};
  world.diplomacy[relKey] = {
    villageAId: vA.id < vB.id ? vA.id : vB.id,
    villageBId: vA.id < vB.id ? vB.id : vA.id,
    state: 'neutral',
    trust: 0,
    warExhaustion: 0,
    truceUntilDay: 0,
    lastStateChangeDay: 1,
    lastSkirmishDay: -999,
    lastCaravanDay: -999,
    pendingSacredCouncilReview: true,
    pendingSacredVillageId: vA.id,
    // pendingSacredReason ausente -> deve descartar flag órfã no load!
  };

  const originalRandom = Math.random;
  let randomCalls = 0;
  Math.random = () => {
    randomCalls++;
    return 0.5;
  };
  let loaded: WorldState;
  try {
    const serialized = serializeWorldSave(world, null);
    const parsed = parseWorldSaveJson(serialized.json);
    assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.error);
    if (!parsed.ok) return;
    loaded = parsed.envelope.world;
  } finally {
    Math.random = originalRandom;
  }

  assert.equal(randomCalls, 0, 'Save/Load nunca pode chamar Math.random()');

  const loadedRaiderValid = loaded.agents.find((a) => a.id === raiderValid.id)!;
  const loadedRaiderInvalid = loaded.agents.find((a) => a.id === raiderInvalid.id)!;
  assert.equal(loadedRaiderValid.diplomaticMission?.kind, 'war_raid');
  assert.equal(loadedRaiderValid.diplomaticMission?.targetVillageId, vB.id);
  assert.equal(loadedRaiderInvalid.diplomaticMission, undefined, 'diplomaticMission com vila inexistente deve ser descartada');

  const loadedDuelValid = loaded.agents.find((a) => a.id === duelistValid.id)!;
  const loadedDuelInvalid = loaded.agents.find((a) => a.id === duelistInvalid.id)!;
  assert.equal(loadedDuelValid.vendettaMission?.targetAgentId, duelTargetAlive.id);
  assert.equal(loadedDuelInvalid.vendettaMission, undefined, 'vendettaMission com alvo inexistente deve ser descartada');

  const loadedProphet = loaded.agents.find((a) => a.id === prophet.id)!;
  const loadedVB = loaded.villages.find((v) => v.id === vB.id)!;
  assert.equal(loadedProphet.councilRole, null, 'Profeta vivo não pode reter councilRole após load');
  assert.equal(loadedVB.council?.chiefAgentId, null, 'Cadeira do conselho apontando para Profeta vivo deve ser limpa');

  assert.equal(loaded.activeWorldEvent, null, 'activeWorldEvent já expirado deve ser descartado no load');
  assert.equal(loaded.naturalWeather, null, 'naturalWeather com remainingSeconds <= 0 deve ser descartado no load');

  const loadedRel = loaded.diplomacy![relKey];
  assert.equal(
    loadedRel.pendingSacredCouncilReview,
    undefined,
    'pendingSacredCouncilReview órfão sem pendingSacredReason deve ser descartado no load'
  );
  assert.equal(loadedRel.pendingSacredVillageId, undefined);

  // 5. naturalWeather com kind fora da whitelist deve ser descartado no load
  const rawObj = JSON.parse(serializeWorldSave(loaded, null).json);
  rawObj.world.naturalWeather = {
    kind: 'invalid_meteor_storm',
    remainingSeconds: 30,
    durationSeconds: 45,
    intensity: 1,
    startedDay: loaded.time.totalDays,
  };
  const parsedBadWeather = parseWorldSaveJson(JSON.stringify(rawObj));
  assert.equal(parsedBadWeather.ok, true);
  if (parsedBadWeather.ok) {
    assert.equal(parsedBadWeather.envelope.world.naturalWeather, null);
  }
});
