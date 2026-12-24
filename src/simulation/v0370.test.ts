import test from 'node:test';
import assert from 'node:assert/strict';
import type { Agent, WorldState } from '../types/world';
import { createWorldState, classifyWorldEventMilestone } from './engine';
import { createRng, isPointInAnyVillageChunk } from './mapGenerator';
import { resolveAgentVsAgentAttack } from './goblins';
import { enterUnconsciousState } from './combat';
import { canExileAgentToBandit, handleAgentLoss } from './social';
import { consecrateProphet, ensureLostGodStatuesInWorld } from './lostGod';
import { adjustClanRelation } from './clans';
import { getOrCreateDiplomaticRelation, spawnRacialSettlement } from './diplomacy';
import {
  evaluateBloodFeudDuelsDaily,
  evaluateWildernessMoralReaction,
  expireDesecratedStatuesDaily,
  getVillageFaithAspect,
  isStatueEligibleForDesecration,
  stepVendettaMissions,
  stepWildernessWarEncounters,
  tryDesecrateStatue,
  tryPurifyStatueByProphet,
} from './warfareEthics';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';

function makeTwoKingdomWorld(seed = 37001): {
  world: WorldState;
  v1Id: string;
  v2Id: string;
  a1: Agent;
  a2: Agent;
} {
  const world = createWorldState(seed);
  ensureLostGodStatuesInWorld(world);
  const v1 = world.villages[0];
  if (world.villages.length < 2) {
    spawnRacialSettlement(world, 'elf');
  }
  const v2 = world.villages[1];
  assert.ok(v1 && v2, 'Expected two villages in test world');

  // Clona residentes base se v2 ainda tiver poucos adultos
  const v1Adults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult' && a.villageId === v1.id
  );
  const v2Adults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult' && a.villageId === v2.id
  );
  const a1 = v1Adults[0];
  const a2 = v2Adults[0];
  assert.ok(a1 && a2, 'Expected living adult agents in both villages');

  // Garante dois clãs distintos e ativos para testar blood_feud, duelos e save round-trip
  if (world.clans.length < 2) {
    const makeClan = (id: string, name: string, surname: string, leader: Agent, villageId: string) => ({
      id,
      name,
      surname,
      founderId: leader.id,
      leaderId: leader.id,
      originClanId: null,
      villageId,
      foundedDay: world.time.totalDays,
      foundedYear: world.time.year,
      extinct: false,
      crest: {
        shield: 'heater' as const,
        pattern: 'solid' as const,
        symbol: 'star' as const,
        primaryColor: '#8C2D2D',
        secondaryColor: '#E8D8B5',
      },
      history: [],
    });
    if (!world.clans[0]) {
      world.clans.push(makeClan('clan_test_1', 'Casa Alvorada', 'da Alvorada', a1, v1.id));
    }
    if (!world.clans[1]) {
      world.clans.push(makeClan('clan_test_2', 'Casa Rubra', 'Rubra', a2, v2.id));
    }
  }
  a1.clanId = world.clans[0].id;
  a2.clanId = world.clans[1].id;
  world.clans[0].leaderId = a1.id;
  world.clans[1].leaderId = a2.id;
  world.clans[0].extinct = false;
  world.clans[1].extinct = false;
  return { world, v1Id: v1.id, v2Id: v2.id, a1, a2 };
}

test('v0.37.0: flankingAllies zera em duelo 1x1 e isola facção em guerra humano x humano', () => {
  const { world, v1Id, v2Id, a1, a2 } = makeTwoKingdomWorld(37002);
  a1.x = 2000;
  a1.y = 2000;
  a2.x = 2030;
  a2.y = 2000;
  a1.unconscious = false;
  a2.unconscious = false;
  a1.hp = a1.maxHp = 80;
  a2.hp = a2.maxHp = 80;

  // Posiciona outro humano da vila inimiga ao lado de a2: não deve dar flanqueamento para a1!
  const enemyBystander = world.agents.find(
    (a) => a.alive && a.species === 'human' && a.id !== a1.id && a.id !== a2.id
  )!;
  enemyBystander.villageId = v2Id;
  enemyBystander.x = 2035;
  enemyBystander.y = 2008;
  enemyBystander.isInsideHouse = false;
  enemyBystander.unconscious = false;

  const rel = getOrCreateDiplomaticRelation(world, v1Id, v2Id);
  rel.state = 'war';

  // Duelo 1x1 não deve matar protagonista inconsciente nem aplicar flanqueamento
  a2.isProtagonist = true;
  world.protagonistIds = [a2.id];
  enterUnconsciousState(a2, world, a1.name, 60, a1.id);
  assert.equal(a2.downedByAgentId, a1.id);
  const duelHitUnconscious = resolveAgentVsAgentAttack(a1, a2, world, createRng(11), {
    isDuel: true,
    extraAttackBonus: 20,
  });
  assert.equal(duelHitUnconscious.died, false);
  assert.equal(a2.alive, true);

  // Teste estatístico rápido de sameFactionOnly: bystander inimigo não infla acerto
  a2.unconscious = false;
  a2.hp = a2.maxHp = 200;
  let sameFactionHits = 0;
  for (let i = 0; i < 60; i++) {
    a2.hp = 200;
    const r = resolveAgentVsAgentAttack(a1, a2, world, createRng(100 + i), {
      sameFactionOnly: true,
    });
    if (r.hit) sameFactionHits++;
  }
  // Move o mesmo bystander para longe e confirma mesma taxa exata (zero flanqueamento indevido)
  enemyBystander.x = 4000;
  let isolatedHits = 0;
  for (let i = 0; i < 60; i++) {
    a2.hp = 200;
    const r = resolveAgentVsAgentAttack(a1, a2, world, createRng(100 + i), {
      sameFactionOnly: true,
    });
    if (r.hit) isolatedHits++;
  }
  assert.equal(sameFactionHits, isolatedHits);
});

test('v0.37.0: encontros no ermo ocorrem apenas em guerra, variam por fé/humor e protegem crianças', () => {
  const { world, v1Id, v2Id, a1, a2 } = makeTwoKingdomWorld(37003);
  // Encontra um ponto garantidamente fora de qualquer chunk de vila
  let wildX = 320;
  let wildY = 320;
  outer: for (let gx = 200; gx < world.map.width - 200; gx += 400) {
    for (let gy = 200; gy < world.map.height - 200; gy += 400) {
      if (
        !isPointInAnyVillageChunk(world, gx, gy, 20) &&
        !isPointInAnyVillageChunk(world, gx + 40, gy, 20)
      ) {
        wildX = gx;
        wildY = gy;
        break outer;
      }
    }
  }
  a1.x = wildX;
  a1.y = wildY;
  a2.x = wildX + 40;
  a2.y = wildY;
  a1.isInsideHouse = false;
  a2.isInsideHouse = false;
  a1.unconscious = false;
  a2.unconscious = false;
  a1.inDungeonId = null;
  a2.inDungeonId = null;
  a1.captiveInStructureId = null;
  a2.captiveInStructureId = null;
  a1.vendettaMission = undefined;
  a2.vendettaMission = undefined;
  a1.hp = a1.maxHp = 40;
  a2.hp = a2.maxHp = 40;

  // Em paz: zero encontros no ermo
  const rel = getOrCreateDiplomaticRelation(world, v1Id, v2Id);
  rel.state = 'neutral';
  assert.equal(stepWildernessWarEncounters(world, 1, createRng(1)), 0);

  // Matriz moral: child nunca recebe 'attack', mesmo sob fé flame + humor baixo
  const lightStatue = world.lostGodStatues!.find((s) => s.aspect === 'light')!;
  const flameStatue = world.lostGodStatues!.find((s) => s.aspect === 'flame')!;
  lightStatue.discoveredByVillageIds = [v1Id];
  assert.equal(getVillageFaithAspect(world, v1Id), 'light');

  const childTarget: Agent = { ...a2, id: 'child_test', lifeStage: 'child', age: 7 };
  flameStatue.discoveredByVillageIds = [v1Id];
  lightStatue.discoveredByVillageIds = [];
  a1.moodScore = 10;
  a1.personality = 'Corajoso';
  for (let i = 0; i < 40; i++) {
    const r = evaluateWildernessMoralReaction(a1, childTarget, world, createRng(500 + i));
    assert.notEqual(r, 'attack', 'Criança nunca pode sofrer ataque letal no ermo');
  }

  // Comparação Light (alta clemência) vs Flame (mais agressivo) contra civil ferido
  a2.profession = 'Fazendeiro';
  a2.guildMember = false;
  a2.personality = 'Pacífico';
  a2.hp = 12;
  a2.maxHp = 40;

  lightStatue.discoveredByVillageIds = [v1Id];
  flameStatue.discoveredByVillageIds = [];
  a1.moodScore = 80;
  let lightSpare = 0;
  for (let i = 0; i < 120; i++) {
    if (evaluateWildernessMoralReaction(a1, a2, world, createRng(1000 + i)) === 'spare') {
      lightSpare++;
    }
  }

  lightStatue.discoveredByVillageIds = [];
  flameStatue.discoveredByVillageIds = [v1Id];
  a1.moodScore = 25;
  let flameSpare = 0;
  for (let i = 0; i < 120; i++) {
    if (evaluateWildernessMoralReaction(a1, a2, world, createRng(1000 + i)) === 'spare') {
      flameSpare++;
    }
  }
  assert.ok(lightSpare > flameSpare, `Esperado light (${lightSpare}) > flame (${flameSpare})`);

  // Em guerra: encontro dispara e entra em cooldown de 45s
  rel.state = 'war';
  const firstRun = stepWildernessWarEncounters(world, 1, createRng(2));
  assert.equal(firstRun, 1);
  const secondRun = stepWildernessWarEncounters(world, 1, createRng(3));
  assert.equal(secondRun, 0);
});

test('v0.37.0: duelo de vingança isolado da diplomacia, bloqueia exílio de Profeta e atribui blood_feud', () => {
  const { world, v1Id, v2Id, a1, a2 } = makeTwoKingdomWorld(37004);
  const rel = getOrCreateDiplomaticRelation(world, v1Id, v2Id);
  rel.state = 'neutral';
  rel.warExhaustion = 0;

  // Profeta sagrado nunca pode ser exilado para bandido (usa outro adulto de v2 para não bloquear a2 como alvo de duelo)
  const lightStatue = world.lostGodStatues!.find((s) => s.aspect === 'light')!;
  lightStatue.discoveredByVillageIds = [v2Id];
  const v2Prophet =
    world.agents.find(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        a.lifeStage === 'adult' &&
        a.villageId === v2Id &&
        a.id !== a2.id
    ) ?? a2;
  consecrateProphet(v2Prophet, lightStatue, world);
  assert.equal(canExileAgentToBandit(v2Prophet, world), false);

  // downedByAgentId grava blood_feud e feudInstigatorAgentId em handleAgentLoss
  const victim = world.agents.find(
    (a) => a.alive && a.species === 'human' && a.villageId === v1Id && a.id !== a1.id
  )!;
  victim.clanId = a1.clanId;
  victim.downedByAgentId = a2.id;
  victim.alive = false;
  handleAgentLoss(victim, world);
  const key = a1.clanId! < a2.clanId! ? `${a1.clanId}::${a2.clanId}` : `${a2.clanId}::${a1.clanId}`;
  assert.ok(world.clanRelations?.[key]);
  assert.equal(world.clanRelations![key].feudInstigatorAgentId, a2.id);

  // Eleva rixa para disparar duelo de vingança diário
  adjustClanRelation(world, a1.clanId!, a2.clanId!, -90, 'blood_feud');
  world.clanRelations![key].feudInstigatorAgentId = a2.id;
  a1.x = a2.x = 1200;
  a1.y = a2.y = 1200;
  a1.hp = a1.maxHp = 60;
  a2.hp = a2.maxHp = 60;
  a1.needs.hunger = 10;
  a1.diplomaticMission = undefined;
  a1.partyId = null;
  a1.inDungeonId = null;
  a1.captiveInStructureId = null;
  a1.unconscious = false;
  a2.unconscious = false;
  a2.coins = 50;

  const events: string[] = [];
  const dispatched = evaluateBloodFeudDuelsDaily(world, (_t, m) => events.push(m));
  assert.equal(dispatched, 1);
  assert.ok(a1.vendettaMission);
  assert.equal(a1.vendettaMission!.targetAgentId, a2.id);

  // Executa passos até resolver (wergild ou duelo) — diplomacia deve continuar em 'peace'
  for (let i = 0; i < 40 && a1.vendettaMission; i++) {
    stepVendettaMissions(world, 1.5, createRng(20 + i), (_t, m) => events.push(m));
  }
  assert.equal(rel.state, 'neutral', 'Duelo de vingança nunca deve reabrir guerra estadual');
  assert.equal(rel.warExhaustion, 0);
  assert.ok(
    classifyWorldEventMilestone(world, 'settlement', 'Estátua profanada por invasores'),
    'Marco de profanação deve ser classificado'
  );
  assert.ok(
    classifyWorldEventMilestone(world, 'settlement', 'Acordo de wergild encerrou o duelo de vingança'),
    'Marco de wergild/duelo deve ser classificado'
  );
});

test('v0.37.0: profanação bloqueia estátua compartilhada, purificação pelo Profeta e expiração em 8 dias', () => {
  const { world, v1Id, v2Id, a2 } = makeTwoKingdomWorld(37005);
  const rel = getOrCreateDiplomaticRelation(world, v1Id, v2Id);
  rel.state = 'war';

  const statue = world.lostGodStatues![0];
  statue.discoveredByVillageIds = [v1Id, v2Id];
  assert.equal(
    isStatueEligibleForDesecration(world, statue, v1Id, v2Id),
    false,
    'Estátua venerada pelo atacante não pode ser profanada'
  );

  statue.discoveredByVillageIds = [v2Id];
  assert.equal(isStatueEligibleForDesecration(world, statue, v1Id, v2Id), true);
  assert.equal(tryDesecrateStatue(world, statue, v1Id), true);
  assert.equal(statue.desecratedByVillageId, v1Id);
  assert.equal(statue.desecratedUntilDay, world.time.totalDays + 8);

  // Purificação pelo Profeta
  consecrateProphet(a2, statue, world);
  assert.equal(tryPurifyStatueByProphet(world, statue, a2), true);
  assert.equal(statue.desecratedByVillageId, undefined);

  // Nova profanação expira automaticamente após 8 dias
  assert.equal(tryDesecrateStatue(world, statue, v1Id), true);
  world.time.totalDays += 8;
  assert.equal(expireDesecratedStatuesDaily(world), 1);
  assert.equal(statue.desecratedByVillageId, undefined);
});

test('v0.37.0: save round-trip preserva profanação/feud e descarta transitórios sem consumir RNG', () => {
  const { world, v1Id, v2Id, a1, a2 } = makeTwoKingdomWorld(37006);
  const statue = world.lostGodStatues![0];
  statue.discoveredByVillageIds = [v2Id];
  statue.desecratedByVillageId = v1Id;
  statue.desecratedDay = 5;
  statue.desecratedUntilDay = 13;

  adjustClanRelation(world, a1.clanId!, a2.clanId!, -80, 'blood_feud');
  const key = a1.clanId! < a2.clanId! ? `${a1.clanId}::${a2.clanId}` : `${a2.clanId}::${a1.clanId}`;
  world.clanRelations![key].lastFeudDuelDay = 6;
  world.clanRelations![key].feudInstigatorAgentId = a2.id;

  // Campos transitórios devem ser descartados no save
  a1.downedByAgentId = a2.id;
  a1.vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: a2.id,
    targetVillageId: v2Id,
    clanRelationKey: key,
    expiresSec: 50,
    phase: 'traveling',
  };

  const serialized = serializeWorldSave(world);
  const loaded = parseWorldSaveJson(serialized.json);
  assert.equal(loaded.ok, true, 'Save deve carregar corretamente');
  if (!loaded.ok) return;

  const loadedStatue = loaded.envelope.world.lostGodStatues!.find((s) => s.id === statue.id)!;
  assert.equal(loadedStatue.desecratedByVillageId, v1Id);
  assert.equal(loadedStatue.desecratedDay, 5);
  assert.equal(loadedStatue.desecratedUntilDay, 13);

  const loadedRel = loaded.envelope.world.clanRelations![key];
  assert.equal(loadedRel.lastFeudDuelDay, 6);
  assert.equal(loadedRel.feudInstigatorAgentId, a2.id);

  const loadedA1 = loaded.envelope.world.agents.find((a) => a.id === a1.id)!;
  assert.equal(loadedA1.downedByAgentId, undefined);
  // v0.40.2: vendettaMission com alvo vivo e vila válida persiste após save/load
  assert.ok(loadedA1.vendettaMission, 'vendettaMission válida deve persistir no round-trip');
  assert.equal(loadedA1.vendettaMission?.targetAgentId, a2.id);
  assert.equal(loadedA1.vendettaMission?.targetVillageId, v2Id);

  // Migração legada (sem os novos campos) deve ser determinística e sem Math.random
  const legacyObj = JSON.parse(serialized.json);
  delete legacyObj.world.lostGodStatues[0].desecratedByVillageId;
  delete legacyObj.world.lostGodStatues[0].desecratedDay;
  delete legacyObj.world.lostGodStatues[0].desecratedUntilDay;
  delete legacyObj.world.clanRelations[key].lastFeudDuelDay;
  delete legacyObj.world.clanRelations[key].feudInstigatorAgentId;
  const legacyJson = JSON.stringify(legacyObj);

  const origRandom = Math.random;
  let randomCalls = 0;
  Math.random = () => {
    randomCalls++;
    return origRandom();
  };
  try {
    const legacyLoaded = parseWorldSaveJson(legacyJson);
    assert.equal(legacyLoaded.ok, true);
    assert.equal(randomCalls, 0, 'Migração de save antigo não deve consumir Math.random');
  } finally {
    Math.random = origRandom;
  }
});
