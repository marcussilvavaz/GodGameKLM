import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState, setSimulationSpeed, stepWorld } from './engine';
import { createNewbornAgent } from './villages';
import {
  formAdventurerParty,
  shouldPartyRetreatCollectively,
  stepAdventurerParties,
} from './guild';
import {
  GOBLIN_CAPTIVE_DEVOUR_FOOD,
  GOBLIN_DEVOUR_CHANNEL_SECONDS,
  getAliveCampGoblins,
  resolveAgentVsAgentAttack,
  stepGoblinWorld,
} from './goblins';
import type { Agent, GuildQuest, Structure, WorldEventType, WorldState } from '../types/world';

function addAdultVillager(
  world: WorldState,
  villageId: string,
  id: string,
  name: string,
  overrides?: Partial<Agent>
): Agent {
  const village = world.villages.find((v) => v.id === villageId)!;
  const usedNames = new Set(world.agents.map((a) => a.name));
  const agent = createNewbornAgent(
    id,
    villageId,
    null,
    village.centerX + 18,
    village.centerY + 18,
    usedNames,
    () => 0.4
  );
  agent.name = name;
  agent.lifeStage = 'adult';
  agent.age = 24;
  agent.needs.health = 95;
  agent.needs.energy = 90;
  agent.needs.hunger = 15;
  agent.hp = agent.maxHp;
  agent.guildMember = false;
  agent.partyId = null;
  agent.action = 'wandering';
  Object.assign(agent, overrides);
  world.agents.push(agent);
  return agent;
}

function addLv1Guild(world: WorldState, villageId: string, id = 'str_guild_v0301'): Structure {
  const village = world.villages.find((v) => v.id === villageId)!;
  const guild: Structure = {
    id,
    kind: 'adventurer_guild',
    name: 'Guilda dos Aventureiros',
    villageId,
    x: village.centerX + 80,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#4A5F7F',
    woodTone: '#7B5436',
    variant: 0,
  };
  world.structures.push(guild);
  return guild;
}

test('v0.30.1 — 1. Guilda Lv.1 forma esquadrão de 4 membros com contratados temporários preservando >= 2 adultos civis', () => {
  const world = createWorldState(301001, 'winding_river');
  const village = world.villages[0];
  addLv1Guild(world, village.id);

  // Garante 8 adultos saudáveis na vila (2 membros de guilda + 6 civis comuns com stats moderados)
  world.agents = world.agents.filter((a) => a.species !== 'human');
  addAdultVillager(world, village.id, 'agt_v301_lead', 'Vitor', {
    profession: 'Caçador',
    guildMember: true,
    stats: { vig: 7, agi: 7, ast: 5, cor: 7 },
  });
  addAdultVillager(world, village.id, 'agt_v301_vice', 'Helena', {
    profession: 'Curandeiro',
    guildMember: true,
    stats: { vig: 6, agi: 6, ast: 7, cor: 7 },
  });
  for (let i = 0; i < 6; i++) {
    addAdultVillager(world, village.id, `agt_v301_a_${i}`, `Aldeao${i}`, {
      profession: 'Fazendeiro',
      personality: 'Pacífico',
      guildMember: false,
      stats: { vig: 4, agi: 4, ast: 4, cor: 4 },
    });
  }

  const camp = world.goblinCamps![0];
  const clearQuest: GuildQuest = {
    id: 'quest_v301_clear',
    kind: 'clear_camp',
    title: `Expurgar ${camp.name}`,
    villageId: village.id,
    targetId: camp.id,
    targetX: camp.centerX,
    targetY: camp.centerY,
    dangerTier: 2,
    rewardCoins: 35,
    rewardXp: 40,
    status: 'open',
    source: 'auto',
    createdDay: world.time.totalDays,
    expiresDay: world.time.totalDays + 5,
    assignedPartyId: null,
  };
  world.guildQuests = [clearQuest];

  const party = formAdventurerParty(world, () => 0.5);
  assert.ok(party, 'Guilda Lv.1 deve despachar esquadrão para clear_camp');
  assert.equal(party!.memberIds.length, 4, 'clear_camp na Guilda Lv.1 deve formar grupo completo de 4 membros');

  const guildParty = world.guildParties!.find((gp) => gp.id === party!.id)!;
  assert.ok(guildParty, 'Deve registrar companhia persistente em world.guildParties');
  assert.equal(guildParty.contractorIds.length, 2, 'Deve ter 2 contratados temporários além de líder e vice');

  const leader = world.agents.find((a) => a.id === guildParty.leaderId)!;
  const vice = world.agents.find((a) => a.id === guildParty.viceLeaderId)!;
  assert.equal(leader.guildMember, true, 'Líder do núcleo deve virar membro permanente da Guilda');
  assert.equal(vice.guildMember, true, 'Vice-líder do núcleo deve virar membro permanente da Guilda');

  for (const contractorId of guildParty.contractorIds) {
    const contractor = world.agents.find((a) => a.id === contractorId)!;
    assert.equal(
      contractor.guildMember,
      false,
      'Contratado civil temporário NÃO deve virar guildMember permanente automaticamente'
    );
    assert.ok(contractor.guildClass, 'Contratado temporário deve receber classe para a expedição');
  }

  const freeAdults = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      a.villageId === village.id &&
      a.lifeStage !== 'child' &&
      a.lifeStage !== 'youth' &&
      !a.partyId
  ).length;
  assert.ok(freeAdults >= 2, `Deve preservar >= 2 adultos civis livres (encontrado: ${freeAdults})`);
});

test('v0.30.1 — 2. Resgate prioriza cônjuge/parente e inclui youth (>=14) como contratado preservando trava civil + despacho à Tarde', () => {
  const world = createWorldState(301002, 'winding_river');
  const village = world.villages[0];
  addLv1Guild(world, village.id);

  // Deixa apenas 3 adultos livres na vila (localSpare = 1) + 1 cativa + 2 jovens (age 15 e 16)
  world.agents = world.agents.filter((a) => a.species !== 'human');
  const captive = addAdultVillager(world, village.id, 'agt_v301_cap', 'Clara', {
    gender: 'female',
    action: 'captive',
  });
  const spouse = addAdultVillager(world, village.id, 'agt_v301_spouse', 'Mateus', {
    gender: 'male',
    partnerId: captive.id,
    needs: { health: 62, energy: 50, hunger: 56 }, // Passa no piso relaxado de resgate mesmo após 30s
  });
  captive.partnerId = spouse.id;

  const adultCiv1 = addAdultVillager(world, village.id, 'agt_v301_civ1', 'Bento', {
    stats: { vig: 9, agi: 8, ast: 7, cor: 9 }, // Stats altos, mas sem vínculo afetivo com a cativa
  });
  const adultCiv2 = addAdultVillager(world, village.id, 'agt_v301_civ2', 'Lia', {
    stats: { vig: 8, agi: 8, ast: 7, cor: 8 },
  });
  const youthSon = addAdultVillager(world, village.id, 'agt_v301_son', 'Lucas', {
    lifeStage: 'youth',
    age: 15,
    parents: [captive.id, spouse.id],
    personality: 'Corajoso',
  });
  captive.childrenIds.push(youthSon.id);
  spouse.childrenIds.push(youthSon.id);

  const youthFriend = addAdultVillager(world, village.id, 'agt_v301_y2', 'Téo', {
    lifeStage: 'youth',
    age: 16,
    relationships: {
      [captive.id]: { targetId: captive.id, affinity: 60, relation: 'friend' },
    },
  });

  const camp = world.goblinCamps![0];
  const cage = world.structures.find((s) => s.kind === 'goblin_cage' && s.villageId === camp.id)!;
  cage.captiveAgentId = captive.id;
  cage.captiveSinceDay = world.time.totalDays;
  captive.captiveInStructureId = cage.id;

  const rescueQuest: GuildQuest = {
    id: 'quest_v301_rescue',
    kind: 'rescue_captive',
    title: `Resgatar ${captive.name}`,
    villageId: village.id,
    targetId: cage.id,
    targetX: cage.x,
    targetY: cage.y,
    dangerTier: 2,
    rewardCoins: 30,
    rewardXp: 35,
    status: 'open',
    source: 'auto',
    createdDay: world.time.totalDays,
    expiresDay: world.time.totalDays + 4,
    assignedPartyId: null,
  };
  world.guildQuests = [rescueQuest];

  // Despacho automático no Entardecer via stepWorld (speed 5 -> 0.05 * 5 = 0.25s/tick -> 140 ticks = 35s)
  world.time.dayProgress = 0.69;
  world.time.dayPhase = 'Entardecer';
  setSimulationSpeed(world, 5);
  for (let i = 0; i < 160 && (world.adventurerParties?.length ?? 0) === 0; i++) {
    stepWorld(world, 0.05);
  }

  assert.equal((world.adventurerParties?.length ?? 0), 1, 'Resgate urgente aberto deve ser despachado mesmo no Entardecer');
  const party = world.adventurerParties![0];
  assert.equal(party.memberIds.length, 3, 'Com 1 adulto sobrando + 2 jovens elegíveis, deve montar grupo de 3');
  assert.ok(party.memberIds.includes(spouse.id), 'Cônjuge da cativa deve ser priorizado (mesmo com energia 45/fome 58)');
  assert.ok(party.memberIds.includes(youthSon.id), 'Filho jovem (>=14) deve ser convocado como contratado temporário');
  assert.ok(party.memberIds.includes(youthFriend.id), 'Segundo jovem saudável deve reforçar o esquadrão');

  // Trava civil: 2 adultos livres (adultCiv1 + adultCiv2) preservados intactos!
  const freeAdults = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      a.villageId === village.id &&
      a.lifeStage !== 'child' &&
      a.lifeStage !== 'youth' &&
      !a.captiveInStructureId &&
      !a.partyId
  );
  assert.equal(freeAdults.length, 2, 'Trava civil de >= 2 adultos livres deve permanecer intacta');
  assert.ok(freeAdults.some((a) => a.id === adultCiv1.id) && freeAdults.some((a) => a.id === adultCiv2.id));
});

test('v0.30.1 — 3. Resgate exige >50% críticos para recuar, qualquer membro <=78px abre jaula e jaula vazia NÃO dá falsa vitória', () => {
  const world = createWorldState(301003, 'winding_river');
  const village = world.villages[0];
  addLv1Guild(world, village.id);
  const camp = world.goblinCamps![0];
  const cage = world.structures.find((s) => s.kind === 'goblin_cage' && s.villageId === camp.id)!;

  const captive = addAdultVillager(world, village.id, 'agt_v301_cap3', 'Helena', {
    action: 'captive',
    captiveInStructureId: cage.id,
    needs: { health: 10, energy: 50, hunger: 40 },
  });
  cage.captiveAgentId = captive.id;
  cage.captiveSinceDay = world.time.totalDays;

  const m1 = addAdultVillager(world, village.id, 'agt_v301_r1', 'Aldo');
  const m2 = addAdultVillager(world, village.id, 'agt_v301_r2', 'Bia');
  const m3 = addAdultVillager(world, village.id, 'agt_v301_r3', 'Caio');
  const m4 = addAdultVillager(world, village.id, 'agt_v301_r4', 'Dora');
  for (const m of [m1, m2, m3, m4]) {
    m.partyId = 'gp_v301_res';
    m.bag = { hasCampTent: false, travelRations: 2, dungeonLoot: 0, spareRelic: null };
  }

  const rescueQuest: GuildQuest = {
    id: 'quest_v301_res3',
    kind: 'rescue_captive',
    title: 'Resgatar Helena',
    villageId: village.id,
    targetId: cage.id,
    targetX: cage.x,
    targetY: cage.y,
    dangerTier: 2,
    rewardCoins: 40,
    rewardXp: 40,
    status: 'active',
    source: 'auto',
    createdDay: world.time.totalDays,
    expiresDay: world.time.totalDays + 4,
    assignedPartyId: 'gp_v301_res',
  };
  world.guildQuests = [rescueQuest];
  world.guildParties = [
    {
      id: 'gp_v301_res',
      name: 'Guarda do Vale',
      villageId: village.id,
      fame: 0,
      history: [],
      leaderId: m1.id,
      viceLeaderId: m2.id,
      contractorIds: [m3.id, m4.id],
      activeQuestId: rescueQuest.id,
      status: 'marching',
      inDungeonId: null,
      deepestFloorByTheme: {},
      defeatMarks: 0,
    },
  ];
  world.adventurerParties = [
    {
      id: 'gp_v301_res',
      villageId: village.id,
      leaderId: m1.id,
      memberIds: [m1.id, m2.id, m3.id, m4.id],
      questId: rescueQuest.id,
      state: 'executing',
      targetX: cage.x,
      targetY: cage.y,
      targetId: cage.id,
      startedDay: world.time.totalDays,
      maxDays: 2,
      carryingUnconsciousId: null,
    },
  ];

  // 2 de 4 com HP < 35% NÃO recua em resgate (precisa >50%, ou seja, 3 de 4)
  m1.needs.health = 25;
  m2.needs.health = 28;
  m3.needs.health = 85;
  m4.needs.health = 90;
  assert.equal(
    shouldPartyRetreatCollectively(world.adventurerParties[0], world).retreat,
    false,
    'Em resgate de 4 heróis, 2 feridos (50%) NÃO devem abortar o resgate'
  );
  m3.needs.health = 20;
  assert.equal(
    shouldPartyRetreatCollectively(world.adventurerParties[0], world).retreat,
    true,
    'Em resgate de 4 heróis, 3 feridos (>50%) devem recuar'
  );

  // Restaura HP e testa abertura da jaula por membro NÃO-líder (m4 a 70px da jaula, líder longe a 180px)
  m1.needs.health = 90;
  m2.needs.health = 90;
  m3.needs.health = 90;
  m4.needs.health = 90;
  m1.x = cage.x + 180;
  m1.y = cage.y;
  m2.x = cage.x + 170;
  m2.y = cage.y;
  m3.x = cage.x + 160;
  m3.y = cage.y;
  m4.x = cage.x + 70;
  m4.y = cage.y;

  stepAdventurerParties(world, 0.2, () => 0.5);
  assert.equal(cage.captiveAgentId, null, 'Membro não-líder a <=78px deve libertar a prisioneira');
  assert.equal(rescueQuest.status, 'completed', 'Resgate real com cativa viva deve concluir com sucesso');
  assert.ok(captive.needs.health >= 45, 'Prisioneira resgatada deve receber impulso mínimo de HP para fugir');

  // Cenário B: jaula já vazia/cativo perdido -> deve expirar SEM pagar moedas/Fama
  const fameBefore = world.guildParties[0].fame;
  const coinsBefore = m1.coins;
  const emptyQuest: GuildQuest = {
    ...rescueQuest,
    id: 'quest_v301_empty',
    status: 'active',
  };
  world.guildQuests = [emptyQuest];
  world.adventurerParties = [
    {
      id: 'gp_v301_res',
      villageId: village.id,
      leaderId: m1.id,
      memberIds: [m1.id, m2.id],
      questId: emptyQuest.id,
      state: 'executing',
      targetX: cage.x,
      targetY: cage.y,
      targetId: cage.id,
      startedDay: world.time.totalDays,
      maxDays: 2,
      carryingUnconsciousId: null,
    },
  ];
  const events: Array<{ type: WorldEventType; msg: string }> = [];
  // Opção B (v0.40.4): sem telepatia enquanto longe; constata a jaula vazia ao chegar fisicamente
  m1.x = cage.x + 25;
  m1.y = cage.y;
  stepAdventurerParties(world, 0.2, () => 0.5, (type, msg) => events.push({ type, msg }));
  assert.equal(emptyQuest.status, 'expired', 'Jaula vazia deve encerrar contrato como expired (sem falsa vitória)');
  assert.equal(world.guildParties[0].fame, fameBefore, 'Não deve conceder Fama quando o prisioneiro já foi perdido');
  assert.equal(m1.coins, coinsBefore, 'Não deve pagar moedas quando o prisioneiro já foi perdido');
  assert.equal(world.adventurerParties[0].state, 'returning', 'Party deve iniciar retorno seguro honestamente');
  assert.ok(events.some((e) => e.msg.includes('jaula vazia') && e.msg.toLowerCase().includes('tarde demais')), 'Crônica deve registrar que chegaram tarde demais e encontraram a jaula vazia');
});

test('v0.30.1 — 4. Goblins famintos devoram prisioneiro (canalização 2.5s interrompível, comida +10, Luto, Crônica e expira resgate)', () => {
  const world = createWorldState(301004, 'winding_river');
  const village = world.villages[0];
  const camp = world.goblinCamps![0];
  const cage = world.structures.find((s) => s.kind === 'goblin_cage' && s.villageId === camp.id)!;

  // Sem animais nem carcaças no entorno, acampamento sem comida, dia diurno
  world.animals = [];
  world.corpses = [];
  world.time.dayProgress = 0.35;
  world.time.dayPhase = 'Manhã';
  world.time.totalDays = 14;
  camp.food = 0;

  const captive = addAdultVillager(world, village.id, 'agt_v301_victim', 'Marcos', {
    gender: 'male',
    action: 'captive',
    captiveInStructureId: cage.id,
    x: cage.x,
    y: cage.y,
  });
  const spouse = addAdultVillager(world, village.id, 'agt_v301_widow', 'Sofia', {
    gender: 'female',
    partnerId: captive.id,
    x: village.centerX,
    y: village.centerY,
  });
  captive.partnerId = spouse.id;
  cage.captiveAgentId = captive.id;
  cage.captiveSinceDay = world.time.totalDays - 1; // >= 1 dia de cativeiro

  // Contrato de resgate ativo com grupo em marcha
  const rescueQuest: GuildQuest = {
    id: 'quest_v301_devour_res',
    kind: 'rescue_captive',
    title: 'Resgatar Marcos',
    villageId: village.id,
    targetId: cage.id,
    targetX: cage.x,
    targetY: cage.y,
    dangerTier: 2,
    rewardCoins: 40,
    rewardXp: 40,
    status: 'active',
    source: 'auto',
    createdDay: world.time.totalDays - 1,
    expiresDay: world.time.totalDays + 3,
    assignedPartyId: 'gp_v301_late',
  };
  world.guildQuests = [rescueQuest];
  world.guildParties = [
    {
      id: 'gp_v301_late',
      name: 'Lanças da Aurora',
      villageId: village.id,
      fame: 1,
      history: [],
      leaderId: spouse.id,
      viceLeaderId: null,
      contractorIds: [],
      activeQuestId: rescueQuest.id,
      status: 'marching',
      inDungeonId: null,
      deepestFloorByTheme: {},
      defeatMarks: 0,
    },
  ];
  world.adventurerParties = [
    {
      id: 'gp_v301_late',
      villageId: village.id,
      leaderId: spouse.id,
      memberIds: [spouse.id],
      questId: rescueQuest.id,
      state: 'executing',
      targetX: cage.x,
      targetY: cage.y,
      targetId: cage.id,
      startedDay: world.time.totalDays,
      maxDays: 2,
      carryingUnconsciousId: null,
    },
  ];

  // Afasta humanos do acampamento e coloca 2 goblins famintos ao lado da jaula
  for (const h of world.agents.filter((a) => a.species === 'human' && a.id !== captive.id)) {
    h.x = village.centerX;
    h.y = village.centerY;
  }
  const goblins = getAliveCampGoblins(world, camp.id);
  const hungryWarrior = goblins.find((g) => g.goblinRole === 'warrior')!;
  const hungryAlly = goblins.find((g) => g.id !== hungryWarrior.id && g.lifeStage !== 'child')!;
  for (const g of goblins) {
    g.needs.hunger = 20;
    g.needs.energy = 90;
    g.carryingFood = 0;
    g.carryingWood = 0;
    g.isInsideHouse = false;
  }
  hungryWarrior.x = cage.x + 14;
  hungryWarrior.y = cage.y;
  hungryWarrior.needs.hunger = 92; // Confirma também que o alívio mágico >=92 não reduz com cativo na jaula
  hungryAlly.x = cage.x + 80;
  hungryAlly.y = cage.y;
  hungryAlly.needs.hunger = 70;

  const events: Array<{ type: WorldEventType; msg: string }> = [];
  // 1s de canalização -> ainda vivo e com actionLabel 'Devorando prisioneiro'
  stepGoblinWorld(world, 1.0, () => 0.5, (type, msg) => events.push({ type, msg }));
  assert.equal(captive.alive, true, 'Antes de completar 2.5s o prisioneiro ainda deve estar vivo');
  assert.equal(hungryWarrior.actionLabel, 'Devorando prisioneiro');
  assert.ok(hungryWarrior.needs.hunger >= 92, 'Alívio mágico de fome deve estar desabilitado com cativo na jaula');

  // Interrupção por ataque reseta a canalização
  resolveAgentVsAgentAttack(spouse, hungryWarrior, world, () => 0.99);
  stepGoblinWorld(world, 1.8, () => 0.5, (type, msg) => events.push({ type, msg }));
  assert.equal(captive.alive, true, 'Após interrupção, 1.8s (< 2.5s) não deve completar o devoramento');

  // Completa os 2.5s acumulados (1.8 + 0.8 >= 2.5)
  stepGoblinWorld(world, GOBLIN_DEVOUR_CHANNEL_SECONDS - 1.7, () => 0.5, (type, msg) =>
    events.push({ type, msg })
  );

  assert.equal(captive.alive, false, 'Prisioneiro deve morrer ao concluir canalização de 2.5s');
  assert.equal(cage.captiveAgentId, null, 'Jaula deve ficar vazia após devoramento');
  assert.equal(
    camp.food,
    GOBLIN_CAPTIVE_DEVOUR_FOOD,
    `Acampamento deve ganhar +${GOBLIN_CAPTIVE_DEVOUR_FOOD} comida real (v0.41.4)`
  );
  assert.ok(hungryWarrior.needs.hunger <= 45, 'Goblin executor deve saciar grande parte da fome');
  assert.ok(hungryAlly.needs.hunger <= 45, 'Goblin aliado próximo (<=220px) também deve reduzir fome');
  assert.ok(
    events.some((e) => e.type === 'death' && e.msg.includes('devoraram') && e.msg.includes(captive.name)),
    'Crônica deve registrar evento de morte por devoramento'
  );
  assert.ok(
    spouse.acquiredTraits.includes('Luto') &&
      (spouse.moodMemories ?? []).some((m) => m.kind === 'lost_loved_one'),
    'handleAgentLoss deve aplicar Luto e memória de perda no cônjuge sobrevivente'
  );
  // v0.40.4 (Opção B — sem telepatia): enquanto o grupo vinculado está longe da jaula, o contrato permanece ativo
  assert.equal(rescueQuest.status, 'active', 'Com grupo já em marcha, contrato deve permanecer ativo até a inspeção física na jaula');
  assert.equal(rescueQuest.captiveAgentId, captive.id, 'Contrato deve ficar vinculado ao cativo específico');
  assert.equal(world.adventurerParties[0].state, 'executing', 'Grupo não deve recuar por telepatia antes de alcançar a jaula');

  // Ao chegar fisicamente à jaula vazia, o grupo constata que chegou tarde demais e inicia retorno seguro
  spouse.x = cage.x + 24;
  spouse.y = cage.y;
  stepAdventurerParties(world, 0.25, () => 0.5, (type, msg) => events.push({ type, msg }));

  assert.equal(rescueQuest.status, 'expired', 'Contrato de resgate deve expirar ao constatar a jaula vazia no local');
  assert.equal(world.adventurerParties[0].state, 'returning', 'Grupo de resgate deve iniciar retorno seguro');
  assert.equal(world.guildParties[0].fame, 1, 'Fama NÃO deve aumentar ao perder o prisioneiro');
  assert.equal(world.guildParties[0].questsFailed ?? 0, 0, 'Chegar tarde demais não deve penalizar questsFailed');
  assert.ok(
    events.some((e) => e.type === 'guild' && e.msg.toLowerCase().includes('tarde demais')),
    'Crônica deve registrar que o grupo chegou tarde demais'
  );
});

test('v0.30.1 — 5. Preservação da cativa com comida/caça normal e prioridade de procriação (não-fêmea antes da única mulher adulta)', () => {
  const world = createWorldState(301005, 'winding_river');
  const village = world.villages[0];
  const camp = world.goblinCamps![0];
  const cage1 = world.structures.find((s) => s.kind === 'goblin_cage' && s.villageId === camp.id)!;

  // Segunda jaula no mesmo acampamento para testar prioridade não-fêmea vs mulher adulta
  const cage2: Structure = {
    ...cage1,
    id: 'str_v301_cage2',
    x: cage1.x + 48,
    y: cage1.y,
    captiveAgentId: null,
    captiveSinceDay: null,
  };
  world.structures.push(cage2);

  world.time.dayProgress = 0.35;
  world.time.dayPhase = 'Manhã';
  world.time.totalDays = 16;

  const femaleCaptive = addAdultVillager(world, village.id, 'agt_v301_fem', 'Elisa', {
    gender: 'female',
    lifeStage: 'adult',
    action: 'captive',
    captiveInStructureId: cage1.id,
    x: cage1.x,
    y: cage1.y,
  });
  const maleCaptive = addAdultVillager(world, village.id, 'agt_v301_male', 'Bruno', {
    gender: 'male',
    lifeStage: 'adult',
    action: 'captive',
    captiveInStructureId: cage2.id,
    x: cage2.x,
    y: cage2.y,
  });
  cage1.captiveAgentId = femaleCaptive.id;
  cage1.captiveSinceDay = world.time.totalDays - 2;
  cage2.captiveAgentId = maleCaptive.id;
  cage2.captiveSinceDay = world.time.totalDays - 1;

  for (const h of world.agents.filter(
    (a) => a.species === 'human' && a.id !== femaleCaptive.id && a.id !== maleCaptive.id
  )) {
    h.x = village.centerX;
    h.y = village.centerY;
  }
  const goblins = getAliveCampGoblins(world, camp.id);
  const warrior = goblins.find((g) => g.goblinRole === 'warrior')!;
  for (const g of goblins) {
    g.needs.hunger = 20;
    g.needs.energy = 90;
    g.carryingFood = 0;
    g.carryingWood = 0;
    g.isInsideHouse = false;
  }
  warrior.x = cage1.x + 12;
  warrior.y = cage1.y;

  // Caso A: Com comida normal no acampamento (camp.food = 15), NÃO devora ninguém
  world.animals = [];
  world.corpses = [];
  camp.food = 15;
  warrior.needs.hunger = 80;
  for (let i = 0; i < 10; i++) stepGoblinWorld(world, 0.5, () => 0.5);
  assert.equal(femaleCaptive.alive, true, 'Com comida normal, mulher cativa deve permanecer viva');
  assert.equal(maleCaptive.alive, true, 'Com comida normal, homem cativo deve permanecer vivo');

  // Caso B: Sem comida mas com animal vivo a <=720px, caça o animal e NÃO devora prisioneiro
  camp.food = 0;
  warrior.needs.hunger = 85;
  world.animals = [
    {
      id: 'an_v301_rabbit',
      species: 'rabbit',
      x: camp.centerX + 200,
      y: camp.centerY,
      vx: 0,
      vy: 0,
      facing: 1,
      walkPhase: 0,
      state: 'grazing',
      stateTimer: 5,
      health: 40,
      maxHealth: 40,
      armorClass: 10,
      targetPos: null,
      hasAntlers: false,
      scale: 1,
      coatColor: '#C8B69A',
      fadeTimer: 0,
      hitAnimTimer: 0,
    },
  ];
  for (let i = 0; i < 8; i++) stepGoblinWorld(world, 0.5, () => 0.5);
  assert.equal(femaleCaptive.alive, true, 'Com fauna viva no entorno, cativa não deve ser devorada');
  assert.equal(maleCaptive.alive, true, 'Com fauna viva no entorno, cativo não deve ser devorado');

  // Caso C: Sem caça nem carcaça e sem comida no estoque (camp.food = 0), hunger = 78 -> devora o prisioneiro MASCULINO e preserva a única mulher adulta
  world.animals = [];
  world.corpses = [];
  camp.food = 0;
  warrior.x = cage2.x + 10;
  warrior.y = cage2.y;
  warrior.needs.hunger = 78;
  for (let i = 0; i < 8; i++) stepGoblinWorld(world, 0.5, () => 0.5);
  assert.equal(maleCaptive.alive, false, 'Prisioneiro não-fêmea deve ser priorizado para devoramento');
  assert.equal(femaleCaptive.alive, true, 'Única mulher adulta deve ser preservada quando há outro prisioneiro');

  // Caso D: Agora resta apenas a única mulher adulta. Com camp.food = 0 e hunger = 78 (< 84), ainda preserva;
  // em fome crítica extrema (camp.food = 0 e hunger >= 84), devora para sobreviver!
  camp.food = 0;
  warrior.x = cage1.x + 10;
  warrior.y = cage1.y;
  warrior.needs.hunger = 78;
  for (let i = 0; i < 4; i++) stepGoblinWorld(world, 0.5, () => 0.5);
  assert.equal(
    femaleCaptive.alive,
    true,
    'Única mulher adulta NÃO deve ser devorada antes da fome crítica (hunger >= 84)'
  );

  camp.food = 0;
  warrior.needs.hunger = 86;
  for (let i = 0; i < 8; i++) stepGoblinWorld(world, 0.5, () => 0.5);
  assert.equal(
    femaleCaptive.alive,
    false,
    'Em fome crítica extrema (food === 0 && hunger >= 84), a única mulher adulta também é devorada'
  );
});
