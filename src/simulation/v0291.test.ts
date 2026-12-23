import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import {
  clearAgentHobby,
  createDailyLifeRng,
  getAgentActiveFarewell,
  getAgentActiveHobby,
  notifyGuildPartyDeparture,
  notifyGuildPartyReturn,
  resetAgentDailyLifeState,
  stepAgentDailyLife,
  tryAssignDailyHobby,
  tryTriggerCareGesture,
} from './dailyLife';
import {
  BIRD_SCARE_RADIUS_PX,
  createAmbientLifeState,
  MAX_BIRDS,
  MAX_BUTTERFLIES,
  MAX_FIREFLIES,
  updateAmbientLife,
} from '../render/ambientLife';
import { computeAgentMotion } from '../render/paperDoll';
import { serializeWorldSave } from '../storage/saveManager';

test('v0.29.1 (1/5): sub-RNG isolado e determinístico sem poluir o localStorage', () => {
  const world = createWorldState(29101);
  world.time.totalDays = 12;
  world.time.dayProgress = 0.9; // noite
  world.naturalWeather = null;
  world.divineWeather = null;

  const agent = world.agents.find((a) => a.alive && a.species === 'human')!;
  agent.lifeStage = 'adult';
  agent.personality = 'Curioso';
  agent.action = 'wandering';
  agent.needs.hunger = 20;
  agent.needs.health = 95;
  agent.needs.energy = 80;
  agent.isInsideHouse = false;

  const rngA1 = createDailyLifeRng(world, agent.id, 17);
  const rngA2 = createDailyLifeRng(world, agent.id, 17);
  assert.equal(rngA1(), rngA2());
  assert.equal(rngA1(), rngA2());

  const beforeBytes = serializeWorldSave(world).bytes;
  const hobby = tryAssignDailyHobby(agent, world, { bypassCooldown: true });
  assert.ok(hobby);
  assert.equal(hobby.kind, 'stargazing');
  assert.ok((agent.moodMemories ?? []).some((m) => m.kind === 'stargazing'));

  // Estado transitório vive em WeakMap, sem campos extras no JSON salvo
  const savedAfter = JSON.parse(serializeWorldSave(world).json);
  const savedAgent = savedAfter.world.agents.find((a: { id: string }) => a.id === agent.id);
  assert.equal(savedAgent.activeHobby, undefined);
  assert.equal(savedAgent.activeFarewell, undefined);
  assert.ok(serializeWorldSave(world).bytes - beforeBytes < 600); // bytes = UTF-16 (json.length * 2)

  clearAgentHobby(agent);
  resetAgentDailyLifeState(agent);
});

test('v0.29.1 (2/5): hobbies respeitam proteção Dias 1–7, portões de crise e são interrompidos por ataque', () => {
  const world = createWorldState(29102);
  const child = world.agents.find((a) => a.alive && a.species === 'human')!;
  child.lifeStage = 'child';
  child.action = 'wandering';
  child.needs.hunger = 20;
  child.needs.health = 95;
  child.isInsideHouse = false;

  // Dias 1–7 protegidos
  world.time.totalDays = 3;
  assert.equal(tryAssignDailyHobby(child, world, { bypassCooldown: true }), null);

  // Após Dia 7, fome alta ou saúde baixa bloqueiam hobbies
  world.time.totalDays = 10;
  child.needs.hunger = 65;
  assert.equal(tryAssignDailyHobby(child, world, { bypassCooldown: true }), null);
  child.needs.hunger = 20;
  child.needs.health = 50;
  assert.equal(tryAssignDailyHobby(child, world, { bypassCooldown: true }), null);

  // Em calma, criança inicia brincadeira de pega-pega
  child.needs.health = 95;
  const started = tryAssignDailyHobby(child, world, { bypassCooldown: true });
  assert.ok(started);
  assert.equal(started.kind, 'children_play');
  assert.ok(getAgentActiveHobby(child));

  // Ataque/raid ativo interrompe o hobby imediatamente
  world.activeGoblinRaid = {
    id: 'raid_test',
    campId: 'camp_test',
    targetVillageId: world.villages[0].id,
    raiderIds: ['gob_test'],
    initialRaiderCount: 1,
    startedDay: 10,
    phase: 'skirmishing',
    lootStolen: 0,
    alertedVillage: true,
  };
  world.agents.push({
    ...child,
    id: 'gob_test',
    species: 'goblin',
    goblinRaidState: 'raiding',
    x: world.villages[0].centerX + 80,
    y: world.villages[0].centerY,
  });
  stepAgentDailyLife(child, world, 0.5);
  assert.equal(getAgentActiveHobby(child), null);
});

test('v0.29.1 (3/5): gesto de cuidado ajuda cônjuge ferido na vila secundária (getAgentVillage)', () => {
  const world = createWorldState(29103);
  world.time.totalDays = 14;
  world.elapsedRealSeconds = 120;

  const village2 = {
    ...world.villages[0],
    id: 'vil_elf_test',
    name: 'Bosque Alto',
    centerX: 1200,
    centerY: 1200,
    race: 'elf' as const,
  };
  world.villages.push(village2);
  world.monsters = [];

  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const caregiver = humans[0];
  const partner = humans[1];

  caregiver.villageId = village2.id;
  caregiver.lifeStage = 'adult';
  caregiver.x = village2.centerX + 20;
  caregiver.y = village2.centerY;
  caregiver.action = 'wandering';
  caregiver.needs.hunger = 25;
  caregiver.needs.health = 95;
  caregiver.needs.energy = 85;
  caregiver.isInsideHouse = false;
  caregiver.partnerId = partner.id;

  partner.villageId = village2.id;
  partner.lifeStage = 'adult';
  partner.x = village2.centerX - 18;
  partner.y = village2.centerY;
  partner.isInsideHouse = false;
  partner.needs.hunger = 50;
  partner.needs.energy = 24;
  partner.needs.health = 52;
  partner.partnerId = caregiver.id;

  const res = tryTriggerCareGesture(caregiver, world, { bypassCooldown: true });
  assert.ok(res);
  assert.equal(res.caregiverId, caregiver.id);
  assert.equal(res.recipientId, partner.id);
  assert.ok(partner.needs.hunger < 50);
  assert.ok(partner.needs.energy > 24);
  assert.ok(partner.needs.health > 52);
  assert.ok((partner.moodMemories ?? []).some((m) => m.kind === 'care_comfort'));
});

test('v0.29.1 (4/5): despedida e recepção da Guilda reagem em <= 220px sem bloquear partida', () => {
  const world = createWorldState(29104);
  world.time.totalDays = 15;
  world.elapsedRealSeconds = 200;

  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const member = humans[0];
  const spouse = humans[1];
  const farFriend = humans[2];

  const anchorX = world.villages[0].centerX;
  const anchorY = world.villages[0].centerY;

  member.x = anchorX;
  member.y = anchorY;
  member.partnerId = spouse.id;
  member.action = 'exploring';

  spouse.x = anchorX + 120;
  spouse.y = anchorY;
  spouse.partnerId = member.id;
  spouse.action = 'wandering';
  spouse.needs.hunger = 20;
  spouse.needs.health = 95;
  spouse.isInsideHouse = false;

  farFriend.x = anchorX + 420;
  farFriend.y = anchorY;
  farFriend.relationships[member.id] = { targetId: member.id, affinity: 80, relation: 'friend' };
  farFriend.action = 'wandering';
  farFriend.needs.hunger = 20;
  farFriend.needs.health = 95;
  farFriend.isInsideHouse = false;

  const greetedDepart = notifyGuildPartyDeparture(world, [member.id], anchorX, anchorY, 'party_test');
  assert.equal(greetedDepart, 1);
  assert.equal(getAgentActiveFarewell(spouse)?.kind, 'departure');
  assert.equal(getAgentActiveFarewell(farFriend), null);
  // A partida nunca é bloqueada pela despedida
  assert.equal(member.action, 'exploring');

  const greetedReturn = notifyGuildPartyReturn(world, [member.id], anchorX, anchorY, 'party_test', 'victory');
  assert.equal(greetedReturn, 1);
  assert.equal(getAgentActiveFarewell(spouse)?.kind, 'reunion_joy');
  assert.ok((spouse.moodMemories ?? []).some((m) => m.kind === 'daily_joy'));

  // Linguagem corporal procedural: frio treme, tempestade inclina
  const baseMotion = computeAgentMotion({ action: 'wandering', actionProgress: 0, walkPhase: 1.2, lifeStage: 'adult', x: 100, vx: 20, vy: 0 }, 1.5);
  const stormMotion = computeAgentMotion({ action: 'wandering', actionProgress: 0, walkPhase: 1.2, lifeStage: 'adult', x: 100, vx: 20, vy: 0 }, 1.5, { isHeavyStorm: true });
  assert.ok(stormMotion.bodyTilt > baseMotion.bodyTilt);
});

test('v0.29.1 (5/5): ambientLife usa pools fixos, filtros de clima/estação e pássaros decolam em < 75px', () => {
  const world = createWorldState(29105);
  const state = createAmbientLifeState();

  assert.equal(state.butterflies.length, MAX_BUTTERFLIES);
  assert.equal(state.fireflies.length, MAX_FIREFLIES);
  assert.equal(state.birds.length, MAX_BIRDS);

  // Dia limpo de Primavera: borboletas ativas, vaga-lumes desligados
  world.time.season = 'Primavera';
  world.naturalWeather = null;
  world.divineWeather = null;
  updateAmbientLife(state, world, 1.0, 0.016, 0.0);
  assert.equal(state.butterfliesActiveCount, MAX_BUTTERFLIES);
  assert.equal(state.firefliesActiveCount, 0);

  // Noite de Verão sem tempestade: vaga-lumes ativos, borboletas desligadas
  world.time.season = 'Verão';
  updateAmbientLife(state, world, 2.0, 0.016, 0.9);
  assert.equal(state.butterfliesActiveCount, 0);
  assert.equal(state.firefliesActiveCount, MAX_FIREFLIES);

  // Inverno à noite: sem borboletas nem vaga-lumes
  world.time.season = 'Inverno';
  updateAmbientLife(state, world, 3.0, 0.016, 0.9);
  assert.equal(state.butterfliesActiveCount, 0);
  assert.equal(state.firefliesActiveCount, 0);

  // Pássaro decola em arco quando um agente se aproxima a < 75px
  world.time.season = 'Primavera';
  updateAmbientLife(state, world, 4.0, 0.016, 0.1);
  const targetBird = state.birds[0];
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  hero.isInsideHouse = false;
  hero.inDungeonId = null;
  hero.x = targetBird.homeX + Math.min(20, BIRD_SCARE_RADIUS_PX - 10);
  hero.y = targetBird.homeY;

  updateAmbientLife(state, world, 4.1, 0.05, 0.1);
  assert.equal(targetBird.state, 'flying');
  assert.ok(targetBird.y < targetBird.homeY);
  assert.ok(state.birdsFlyingCount >= 1);

  // Referências de pool permanecem idênticas (zero realocação)
  const bfRef = state.butterflies;
  const ffRef = state.fireflies;
  const bdRef = state.birds;
  updateAmbientLife(state, world, 4.2, 0.05, 0.1);
  assert.equal(state.butterflies, bfRef);
  assert.equal(state.fireflies, ffRef);
  assert.equal(state.birds, bdRef);
});
