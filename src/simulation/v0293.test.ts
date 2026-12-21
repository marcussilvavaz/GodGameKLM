import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import {
  getAgentActiveHobby,
  getAgentActiveQuarrel,
  resetAgentDailyLifeState,
  tryAssignDailyHobby,
  tryTriggerCampfireDrama,
} from './dailyLife';
import {
  buildDynamicOfflineLine,
  SPONTANEOUS_PRAYER_PRIORITY,
  triggerContextualSpeech,
  tryTriggerSpontaneousPrayer,
} from './dialogue';
import { formCouple } from './social';
import { runVillageCouncilElection } from './council';
import { foundClan } from './clans';
import {
  castMapControlledStorm,
  castMapEarthBounty,
  castMapFertileRain,
  MAX_MIRACLE_MEMORIES,
  summonDivineWeather,
} from './divinePowers';
import {
  getActiveInterVillageVisit,
  getActivePeacefulVisitor,
  getPetRuntimeState,
  MAX_GLOBAL_VILLAGE_PETS,
  resetValleyLifeState,
  settlePeacefulVisitor,
  stepInterVillageVisit,
  stepPeacefulVisitor,
  stepVillagePets,
  tryAdoptVillagePet,
  trySpawnInterVillageVisit,
  trySpawnPeacefulVisitor,
} from './valleyLife';
import { getOrCreateDiplomaticRelation } from './diplomacy';
import {
  parseWorldSaveJson,
  sanitizeWorldForSave,
  serializeWorldSave,
} from '../storage/saveManager';

function ensureTestCampfire(world: ReturnType<typeof createWorldState>, villageId: string) {
  let campfire = world.structures.find((s) => s.villageId === villageId && s.kind === 'campfire');
  if (!campfire) {
    const v = world.villages.find((vil) => vil.id === villageId) ?? world.villages[0];
    campfire = {
      id: `campfire_test_${villageId}`,
      kind: 'campfire',
      name: 'Fogueira Central',
      villageId: v.id,
      x: v.centerX,
      y: v.centerY,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 0,
      roofColor: '#8a5a3a',
      woodTone: '#7a5436',
      variant: 0,
    };
    world.structures.push(campfire);
  }
  return campfire;
}

test('v0.29.3 (1/7): Dramas cotidianos na fogueira respeitam Dias 1–7, não bloqueiam formCouple e acionam apaziguador', () => {
  const world = createWorldState(29301);
  const v = world.villages[0];
  const campfire = ensureTestCampfire(world, v.id);
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const [a, b, c] = humans;

  // Posiciona perto da fogueira, sem crise
  for (const ag of [a, b, c]) {
    ag.lifeStage = 'adult';
    ag.isInsideHouse = false;
    ag.needs = { hunger: 20, energy: 85, health: 95 };
    ag.x = campfire.x + 25;
    ag.y = campfire.y + 15;
    ag.partnerId = null;
    ag.parents = null;
    ag.childrenIds = [];
    resetAgentDailyLifeState(ag);
  }
  b.x = campfire.x + 48;
  c.x = campfire.x + 62;

  // Guarda dos Dias 1–7 bloqueia drama
  world.time.totalDays = 5;
  a.relationships[b.id] = { targetId: b.id, affinity: 34, relation: 'friend' };
  b.relationships[a.id] = { targetId: a.id, affinity: 34, relation: 'friend' };
  assert.equal(tryTriggerCampfireDrama(a, world), null);

  // Pós-Dia 7: flerte recusado na faixa 26..42 com memória social_friction e sem bloquear formCouple
  world.time.totalDays = 11;
  world.elapsedRealSeconds = 120;
  const courtship = tryTriggerCampfireDrama(a, world, {
    bypassCooldown: true,
    forceKind: 'courtship_rejection',
  });
  assert.ok(courtship, 'Deveria disparar cortejo recusado leve');
  assert.equal(courtship.kind, 'courtship_rejection');
  assert.ok(
    a.moodMemories?.some((m) => m.kind === 'social_friction'),
    'Iniciador deveria receber memória temporária social_friction'
  );
  assert.ok(b.pendingReply, 'Alvo deveria agendar resposta educada');

  // formCouple continua funcionando normalmente ao alcançar afinidade >= 44
  a.relationships[b.id].affinity = 50;
  b.relationships[a.id].affinity = 50;
  formCouple(a, b, world);
  assert.equal(a.partnerId, b.id, 'Flerte recusado anterior não pode bloquear formCouple');

  // Discussão entre traços opostos + 3º amigo apaziguador (+2 afinidade)
  resetAgentDailyLifeState(a);
  resetAgentDailyLifeState(b);
  a.innateTraits = ['Ganancioso'];
  b.innateTraits = ['Generoso'];
  c.personality = 'Pacífico';
  a.relationships[b.id].affinity = 20;
  b.relationships[a.id].affinity = 20;

  const quarrel = tryTriggerCampfireDrama(a, world, {
    bypassCooldown: true,
    forceKind: 'campfire_quarrel',
  });
  assert.ok(quarrel, 'Deveria disparar discussão entre traços opostos');
  assert.equal(quarrel.kind, 'campfire_quarrel');
  assert.equal(quarrel.peacemakerId, c.id, '3º amigo pacífico deveria intervir como apaziguador');
  assert.ok(getAgentActiveQuarrel(a), 'Estado da discussão deve existir no WeakMap');
  assert.equal(a.relationships[b.id].affinity, 22, 'Apaziguador deve recuperar +2 de afinidade');
  assert.ok(c.pendingReply, 'Apaziguador deve agendar fala calmante');
});

test('v0.29.3 (2/7): Ciúme leve pós-eleição no Conselho aplica social_friction e rumor pós-Dia 7', () => {
  const world = createWorldState(29302);
  world.time.totalDays = 16;
  world.time.year = 2;
  const v = world.villages[0];
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const [a, b, c, d] = humans;
  for (const ag of [a, b, c, d]) {
    ag.lifeStage = 'adult';
    ag.villageId = v.id;
  }

  // Cria 2 clãs na mesma vila (Clã 2 com líder ambicioso)
  world.clans = [];
  const clan1 = foundClan(a, world, () => 0.1, { reason: 'family' })!;
  const clan2 = foundClan(c, world, () => 0.7, { reason: 'family' })!;
  clan1.villageId = v.id;
  clan2.villageId = v.id;
  a.clanId = clan1.id;
  b.clanId = clan1.id;
  c.clanId = clan2.id;
  d.clanId = clan2.id;
  a.age = 38;
  a.mastery = 'Mestre';
  c.personality = 'Ambicioso';
  c.speech = null;

  const council = runVillageCouncilElection(world, v);
  assert.ok(council, 'Conselho deveria ser eleito');
  assert.ok(
    c.moodMemories?.some((m) => m.kind === 'social_friction'),
    'Líder derrotado ambicioso deve receber social_friction'
  );
  const loserSpeech = c.speech as { text: string; timer: number; priority: number } | null;
  assert.ok(
    loserSpeech && loserSpeech.text.includes(council.chiefAgentId === a.id ? a.name : ''),
    'Líder derrotado deve reagir com fala curta'
  );
  assert.ok(
    (world.recentRumors ?? []).some((r) => r.text.includes(c.name)),
    'Derrota inconformada deve gerar rumor breve'
  );
});

test('v0.29.3 (3/7): Visitante Pacífico vive no WeakMap sem vazar em world.agents e só fixa morada com casa vaga', () => {
  const world = createWorldState(29303);
  resetValleyLifeState(world);
  const v = world.villages[0];
  ensureTestCampfire(world, v.id);
  const initialAgentsCount = world.agents.length;

  // Bloqueado antes do Dia 10
  world.time.totalDays = 7;
  assert.equal(trySpawnPeacefulVisitor(world), null);

  // Dia 12: visitante chega no WeakMap (world.agents intacto!)
  world.time.totalDays = 12;
  const visitor = trySpawnPeacefulVisitor(world, { role: 'bard', villageId: v.id });
  assert.ok(visitor, 'Visitante pacífico deveria surgir no Dia 12');
  assert.equal(world.agents.length, initialAgentsCount, 'Visitante em trânsito NUNCA entra em world.agents');
  assert.equal(getActivePeacefulVisitor(world)?.id, visitor.id);

  // Avança até chegar à fogueira
  visitor.x = visitor.targetX - 3;
  visitor.y = visitor.targetY;
  const nearbyResident = world.agents.find((a) => a.alive && a.species === 'human')!;
  nearbyResident.isInsideHouse = false;
  nearbyResident.x = visitor.targetX + 20;
  nearbyResident.y = visitor.targetY + 10;

  stepPeacefulVisitor(world, 0.5);
  assert.equal(visitor.phase, 'staying');
  assert.equal(visitor.rumorDelivered, true);
  assert.ok(
    nearbyResident.moodMemories?.some((m) => m.kind === 'visitor_cheer'),
    'Visitante deve conceder visitor_cheer a aldeões próximos da fogueira'
  );

  // Sem casa vaga -> não pode fixar residência
  for (const s of world.structures) {
    if (s.kind === 'house') s.capacity = 1;
  }
  assert.equal(settlePeacefulVisitor(world, visitor), null, 'Sem casa vaga não pode fixar morada');
  assert.equal(world.agents.length, initialAgentsCount);

  // Adiciona casa vaga -> agora pode virar Agent real limpo!
  world.structures.push({
    id: 'house_free_v0293',
    kind: 'house',
    name: 'Abrigo Livre',
    villageId: v.id,
    x: v.centerX + 95,
    y: v.centerY + 45,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 12,
    buildProgress: 100,
    complete: true,
    roofColor: '#9c5a3c',
    woodTone: '#8a6242',
    variant: 0,
  });
  const settled = settlePeacefulVisitor(world, visitor);
  assert.ok(settled, 'Com casa vaga e pop < 54 visitante deve fixar residência');
  assert.equal(world.agents.length, initialAgentsCount + 1);
  assert.equal(settled.homeId, 'house_free_v0293');
  assert.equal(getActivePeacefulVisitor(world), null, 'Visitante convertido sai do WeakMap');
});

test('v0.29.3 (4/7): Visita simbólica inter-vilas segue rota pacífica e cancela imediatamente em guerra', () => {
  const world = createWorldState(29304);
  resetValleyLifeState(world);
  world.time.totalDays = 15;

  const v1 = world.villages[0];
  const v2 = {
    ...v1,
    id: 'vil_sister_2',
    name: 'Vale Irmão',
    parentVillageId: v1.id,
    centerX: v1.centerX + 420,
    centerY: v1.centerY + 60,
  };
  world.villages.push(v2);

  const rel = getOrCreateDiplomaticRelation(world, v1.id, v2.id);
  rel.state = 'trade_pact';
  rel.trust = 25;

  const visit = trySpawnInterVillageVisit(world, { bypassCooldown: true });
  assert.ok(visit, 'Deveria iniciar visita simbólica entre vilas irmãs/aliadas');
  assert.ok(visit.waypoints.length >= 2);
  assert.equal(getActiveInterVillageVisit(world)?.id, visit.id);

  // Chegada ao destino concede +2 de confiança diplomática
  const dest = visit.waypoints[visit.waypoints.length - 1];
  visit.waypointIndex = visit.waypoints.length - 1;
  visit.x = dest.x - 2;
  visit.y = dest.y;
  stepInterVillageVisit(world, 0.5);
  assert.equal(visit.phase, 'visiting');
  assert.equal(rel.trust, 27, 'Visita amigável deve aumentar confiança diplomática em +2');

  // Guerra estoura -> cancela imediatamente!
  rel.state = 'war';
  stepInterVillageVisit(world, 0.5);
  assert.equal(getActiveInterVillageVisit(world), null, 'Visita inter-vila deve cancelar imediatamente em guerra');
});

test('v0.29.3 (5/7): Pets comunitários ficam fora de animals/monsters, respeitam teto 6 e alertam invasores', () => {
  const world = createWorldState(29305);
  resetValleyLifeState(world);
  const v = world.villages[0];
  const campfire = ensureTestCampfire(world, v.id);
  const initialAnimals = world.animals.length;
  const initialMonsters = (world.monsters ?? []).length;

  // Guarda antes do Dia 8
  world.time.totalDays = 5;
  assert.equal(tryAdoptVillagePet(world, v), null);

  // Pós-Dia 8: adota pet fora de animals/monsters
  world.time.totalDays = 10;
  const pet = tryAdoptVillagePet(world, v, { bypassDayGuard: true, kind: 'dog' });
  assert.ok(pet, 'Deveria adotar pet comunitário');
  assert.equal(world.animals.length, initialAnimals, 'Pet não deve entrar em world.animals');
  assert.equal((world.monsters ?? []).length, initialMonsters, 'Pet não deve entrar em world.monsters');
  assert.equal(world.villagePets?.length, 1);

  // Coloca bandido próximo (não recuando) -> pet alerta com "Au! Au!" sem tocar em fala de humanos
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  for (const h of humans) h.speech = null;
  const fakeBandit = {
    ...humans[0],
    id: 'bandit_test_pet',
    species: 'bandit' as const,
    alive: true,
    banditState: 'fighting' as const,
    x: campfire.x + 120,
    y: campfire.y + 10,
  };
  world.agents.push(fakeBandit);

  stepVillagePets(world, 0.5);
  const rt = getPetRuntimeState(pet);
  assert.equal(rt.alertText, 'Au! Au!', 'Cachorro deve latir ao detectar invasor próximo');
  assert.ok(rt.alertTimer > 0);
  assert.ok(humans.every((h) => h.speech === null), 'Alerta do pet não consome balões de fala dos humanos');

  // Teto global 6 respeitado
  while ((world.villagePets?.length ?? 0) < MAX_GLOBAL_VILLAGE_PETS) {
    world.villagePets!.push({ ...pet, id: `pet_extra_${world.villagePets!.length}` });
  }
  assert.equal(tryAdoptVillagePet(world, v, { bypassDayGuard: true }), null);
});

test('v0.29.3 (6/7): Memória de milagres (cap 3), oração de Devoto, fala cética e prece espontânea (prioridade 5.5)', () => {
  const world = createWorldState(29306);
  world.time.totalDays = 14;
  world.elapsedRealSeconds = 200;
  const v = world.villages[0];
  const campfire = ensureTestCampfire(world, v.id);

  // Grava 4 poderes -> cap rígido em 3 (mais recente primeiro)
  castMapEarthBounty(world, campfire.x + 30, campfire.y + 20);
  castMapFertileRain(world, campfire.x + 40, campfire.y + 25);
  castMapControlledStorm(world, campfire.x + 50, campfire.y + 30);
  summonDivineWeather(world, 'heatwave_drought', true);

  assert.equal(world.miracleMemories?.length, MAX_MIRACLE_MEMORIES);
  assert.equal(world.miracleMemories![0].k, 'divine_weather');

  // Coloca um milagre positivo recente perto da vila para Devoto rezar
  castMapFertileRain(world, campfire.x + 35, campfire.y + 18);
  assert.equal(world.miracleMemories![0].k, 'fertile_rain');
  assert.equal(world.miracleMemories![0].positive, true);

  const [devout, skeptic] = world.agents.filter((a) => a.alive && a.species === 'human');
  devout.lifeStage = 'adult';
  devout.isInsideHouse = false;
  devout.action = 'wandering';
  devout.needs = { hunger: 18, energy: 85, health: 95 };
  devout.acquiredTraits = ['Devoto'];
  resetAgentDailyLifeState(devout);

  const hobby = tryAssignDailyHobby(devout, world, { bypassCooldown: true });
  assert.ok(hobby, 'Devoto deveria iniciar micro-atividade');
  assert.equal(hobby.kind, 'miracle_prayer');
  assert.equal(getAgentActiveHobby(devout)?.kind, 'miracle_prayer');
  assert.ok(devout.moodMemories?.some((m) => m.kind === 'miracle_awe'));

  // Cético rebate milagre como coincidência do clima
  skeptic.acquiredTraits = [];
  skeptic.personality = 'Cauteloso';
  const skepticalLine = buildDynamicOfflineLine(skeptic, world, () => 0.05);
  assert.ok(
    /coincidência|clima|vento|fruto/i.test(skepticalLine),
    `Esperava fala cética sobre milagre, recebeu: "${skepticalLine}"`
  );

  // Prece espontânea com prioridade 5.5 durante seca e preemptada por emergência (prioridade 10)
  world.naturalWeather = {
    kind: 'heatwave_drought',
    remainingSeconds: 40,
    durationSeconds: 45,
    intensity: 1,
    startedDay: 14,
  };
  devout.speech = null;
  const prayer = tryTriggerSpontaneousPrayer(devout, world, { bypassCooldown: true });
  assert.ok(prayer, 'Devoto deve emitir prece espontânea durante seca');
  const prayerSpeech = devout.speech as { text: string; timer: number; priority: number } | null;
  assert.equal(prayerSpeech?.priority, SPONTANEOUS_PRAYER_PRIORITY);

  // Emergência (prioridade 10) interrompe imediatamente a prece 5.5
  triggerContextualSpeech(devout, { kind: 'raid_alert' }, world, () => 0.1);
  const emergencySpeech = devout.speech as { text: string; timer: number; priority: number } | null;
  assert.equal(emergencySpeech?.priority, 10, 'Emergência deve interromper prece espontânea imediatamente');
});

test('v0.29.3 (7/7): Persistência esparsa no saveManager omite vazios, aplica caps (6 pets / 3 milagres) e WeakMaps somam 0 bytes', () => {
  const world = createWorldState(29307);
  resetValleyLifeState(world);
  world.time.totalDays = 15;
  ensureTestCampfire(world, world.villages[0].id);

  // Quando vazios, não poluem o JSON salvo
  const cleanEmpty = sanitizeWorldForSave(world);
  assert.equal(cleanEmpty.villagePets, undefined);
  assert.equal(cleanEmpty.miracleMemories, undefined);

  // Ativa visitante no WeakMap -> 0 bytes no JSON serializado
  trySpawnPeacefulVisitor(world, { role: 'pilgrim' });
  assert.ok(getActivePeacefulVisitor(world));
  const jsonWithVisitor = serializeWorldSave(world).json;
  assert.equal(jsonWithVisitor.includes('pvis_'), false, 'Estado do WeakMap não deve vazar para o save JSON');

  // Popula acima dos caps -> sanitize/parse respeita cap 6 pets e cap 3 milagres
  const v = world.villages[0];
  world.villagePets = Array.from({ length: 9 }, (_, i) => ({
    id: `pet_${i}`,
    villageId: v.id,
    kind: i % 3 === 0 ? 'dog' : i % 3 === 1 ? 'cat' : 'fox',
    name: `Pet${i}`,
    x: v.centerX + i * 5,
    y: v.centerY,
  }));
  world.miracleMemories = Array.from({ length: 5 }, (_, i) => ({
    k: 'fertile_rain' as const,
    x: v.centerX + i * 10,
    y: v.centerY,
    day: 10 + i,
    positive: true,
  }));

  const saved = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(saved.json);
  assert.ok(parsed.ok);
  assert.equal(parsed.envelope.world.villagePets?.length, 6, 'Cap de 6 pets no save');
  assert.equal(parsed.envelope.world.miracleMemories?.length, 3, 'Cap de 3 milagres no save');
});
