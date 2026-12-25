import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseNextAction, createWorldState } from './engine';
import { createRng, isPointInWater } from './mapGenerator';
import { computeEffectiveTargetAc, syncAgentHpFromHealthPct } from './combat';
import {
  foundGoblinCamp,
  getAliveCampGoblins,
  GOBLIN_RAID_MIN_DAY,
  GOBLIN_RAID_MIN_HOUSES,
  GOBLIN_RAID_MIN_HUMAN_POP,
  resolveAgentVsAgentAttack,
  startGoblinRaid,
  stepGoblinWorld,
  updateGoblinCampsDaily,
  updateHumanDefenseVsGoblins,
} from './goblins';
import { stepBanditWorld } from './bandits';
import { stepAdventurerParties } from './guild';
import { createMonsterEntity, resolveAgentAttackMonster } from './monsters';
import { stepDungeonRuns } from './dungeons';
import { createNewbornAgent } from './villages';
import type {
  ActiveDungeonRun,
  Agent,
  BanditCamp,
  DungeonSite,
  GuildParty,
  GuildQuest,
  StartingMode,
  Structure,
  WorldEventType,
  WorldState,
} from '../types/world';

function makeWorld(seed: number, startingMode: StartingMode = 'single_village'): WorldState {
  return createWorldState(seed, undefined, 'classic', {
    mapSize: '7x7',
    startingMode,
  });
}

function makeDryPoint(world: WorldState, baseX: number, baseY: number): { x: number; y: number } {
  for (let r = 0; r <= 300; r += 20) {
    for (let a = 0; a < 8; a++) {
      const ang = (a * Math.PI) / 4;
      const x = Math.max(80, Math.min(world.map.width - 80, baseX + Math.cos(ang) * r));
      const y = Math.max(80, Math.min(world.map.height - 80, baseY + Math.sin(ang) * r));
      if (!isPointInWater(x, y, world.map)) return { x, y };
    }
  }
  return { x: baseX, y: baseY };
}

function addHuman(world: WorldState, villageId: string, id: string, name: string, overrides?: Partial<Agent>): Agent {
  const village = world.villages.find((v) => v.id === villageId)!;
  const used = new Set(world.agents.map((a) => a.name));
  const pt = makeDryPoint(world, village.centerX + 20, village.centerY + 20);
  const a = createNewbornAgent(id, villageId, null, pt.x, pt.y, used, () => 0.45);
  a.name = name;
  a.lifeStage = 'adult';
  a.age = 24;
  a.alive = true;
  a.unconscious = false;
  a.needs.health = 100;
  a.needs.energy = 90;
  a.needs.hunger = 15;
  Object.assign(a, overrides);
  syncAgentHpFromHealthPct(a);
  world.agents.push(a);
  return a;
}

function buildHouse(world: WorldState, villageId: string, id: string, x: number, y: number): Structure {
  const s: Structure = {
    id,
    kind: 'house',
    name: 'Casa Teste',
    x,
    y,
    villageId,
    complete: true,
    buildProgress: 100,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 4,
    roofColor: '#8B4513',
    woodTone: '#A0522D',
    variant: 0,
  };
  world.structures.push(s);
  return s;
}

// ---------------------------------------------------------------------------
// 1. Balão goblin travado ("O Chefe caiu! Fujam!")
// ---------------------------------------------------------------------------
test('v0.40.4 (1): Balão goblin drena e limpa durante atualização normal e fuga após morte do Hobgoblin', () => {
  const world = makeWorld(40401);
  const village = world.villages[0];
  const camp = foundGoblinCamp(world, createRng(404011))!;
  assert.ok(camp);

  // Força raid com Hobgoblin e mata o Hobgoblin para acionar "O Chefe caiu! Fujam!"
  const started = startGoblinRaid(world, camp, createRng(404012), undefined, { force: true });
  assert.ok(started, 'Raid forçada deve retornar objeto GoblinRaidState');

  const raid = world.activeGoblinRaid!;
  assert.ok(raid, 'Raid forçada deve existir em world.activeGoblinRaid');

  const goblins = getAliveCampGoblins(world, camp.id).filter((g) => g.lifeStage !== 'child');
  const chief = goblins.find((g) => g.goblinRole === 'hobgoblin') ?? goblins[0];
  if (chief) chief.goblinRole = 'hobgoblin';
  const minion = goblins.find((g) => g.id !== chief?.id);
  assert.ok(chief && minion, 'Raid forçada deve possuir Hobgoblin e subordinado');

  // Coloca os goblins na raid perto da vila e abate o Hobgoblin via combate real para acionar "O Chefe caiu! Fujam!"
  chief.x = village.centerX + 90;
  chief.y = village.centerY;
  chief.hp = 1;
  chief.needs.health = 2;
  minion.x = village.centerX + 110;
  minion.y = village.centerY;
  if (!raid.raiderIds.includes(chief.id)) raid.raiderIds.push(chief.id);
  if (!raid.raiderIds.includes(minion.id)) raid.raiderIds.push(minion.id);
  raid.phase = 'skirmishing';

  const slayer = addHuman(world, village.id, 'agt_slayer_404', 'Gideon', {
    x: chief.x - 16,
    y: chief.y,
    stats: { vig: 9, agi: 7, ast: 5, cor: 8 },
  });
  const killRes = resolveAgentVsAgentAttack(slayer, chief, world, () => 0.95);
  assert.equal(killRes.died, true, 'Hobgoblin deve cair no golpe letal');
  assert.equal(minion.goblinRaidState, 'retreating', 'Subordinado deve entrar em debandada após queda do chefe');
  assert.equal(minion.speech?.text, 'O Chefe caiu! Fujam!');
  assert.ok((minion.speech?.timer ?? 0) > 0, 'timer do balão deve iniciar positivo');

  // Simula 6 segundos de fuga — o timer deve drenar até 0 e limpar speech
  for (let i = 0; i < 12; i++) {
    stepGoblinWorld(world, 0.5, () => 0.5);
  }

  assert.equal(minion.speech, null, 'Texto "O Chefe caiu! Fujam!" deve limpar após expirar o timer durante a fuga');

  // Também testa limpeza em rotina normal (fora de raid)
  world.activeGoblinRaid = null;
  minion.speech = { text: 'Hehe!', timer: 1.0, priority: 2 };
  stepGoblinWorld(world, 1.2, () => 0.5);
  assert.equal(minion.speech, null, 'Balão em rotina normal também deve drenar e limpar');
});

// ---------------------------------------------------------------------------
// 2. Defesa da vila, descanso sob ataque, bandidos e travas de raid
// ---------------------------------------------------------------------------
test('v0.40.4 (2a): Abrigo encaminha pacífico/ferido para casa acessível ou fuga (nunca resting no campo)', () => {
  const world = makeWorld(40402);
  const village = world.villages[0];
  const camp = foundGoblinCamp(world, createRng(404021))!;
  const goblin = getAliveCampGoblins(world, camp.id).find((g) => g.lifeStage !== 'child')!;

  // Remove casas pré-existentes para controlar acessibilidade
  world.structures = world.structures.filter((s) => s.kind !== 'house');
  const dryBase = makeDryPoint(world, village.centerX, village.centerY);
  const housePt = makeDryPoint(world, dryBase.x - 140, dryBase.y);
  const house = buildHouse(world, village.id, 'str_safe_house', housePt.x, housePt.y);

  // Coloca goblin hostil invadindo a vila
  goblin.x = dryBase.x + 70;
  goblin.y = dryBase.y;
  goblin.goblinRaidState = 'raiding';
  world.activeGoblinRaid = {
    id: 'raid_404_2a',
    campId: camp.id,
    targetVillageId: village.id,
    phase: 'skirmishing',
    raiderIds: [goblin.id],
    initialRaiderCount: 1,
    startedDay: world.time.totalDays,
    lootStolen: 0,
    alertedVillage: true,
  };

  const peaceful = addHuman(world, village.id, 'agt_peaceful', 'Beto', {
    personality: 'Pacífico',
    x: dryBase.x,
    y: dryBase.y,
    homeId: house.id,
  });
  const woundedFighter = addHuman(world, village.id, 'agt_wounded', 'Davi', {
    personality: 'Corajoso',
    profession: 'Caçador',
    x: dryBase.x + 10,
    y: dryBase.y + 10,
    homeId: house.id,
    needs: { hunger: 10, energy: 80, health: 25 },
  });

  // 1) Com casa segura acessível -> encaminha para porta da casa (targetId = house.id e targetPos definido, nunca resting sem rota)
  updateHumanDefenseVsGoblins(world, 0.25, () => 0.5);
  assert.equal(peaceful.targetId, house.id, 'Pacífico buscando abrigo deve apontar para a casa acessível');
  assert.ok(peaceful.targetPos !== null, 'Pacífico buscando abrigo deve ter rota definida para a porta da casa');
  assert.equal(woundedFighter.targetId, house.id, 'Defensor ferido (<=38%) deve apontar para abrigo seguro');
  assert.ok(woundedFighter.targetPos !== null, 'Defensor ferido deve ter rota definida para abrigo');

  // 2) Sem casa acessível -> aciona fuga alternativa para longe da ameaça (sem resting no campo)
  world.structures = world.structures.filter((s) => s.id !== house.id);
  peaceful.homeId = null;
  peaceful.x = dryBase.x;
  peaceful.y = dryBase.y;
  peaceful.action = 'wandering';
  peaceful.targetPos = null;
  peaceful.targetId = null;
  const distBefore = Math.hypot(peaceful.x - goblin.x, peaceful.y - goblin.y);

  updateHumanDefenseVsGoblins(world, 0.5, () => 0.5);
  assert.equal(peaceful.action, 'fleeing', 'Sem casa acessível, morador deve fugir da ameaça (nunca resting)');
  assert.ok(peaceful.targetPos !== null, 'Fuga alternativa deve definir destino para longe da ameaça');
  const distAfter = Math.hypot(peaceful.x - goblin.x, peaceful.y - goblin.y);
  assert.ok(distAfter > distBefore - 1, 'Morador em fuga não deve avançar sobre a ameaça nem ficar travado');
});

test('v0.40.4 (2b): chooseNextAction bloqueia rest sob ameaça imediata, exceto dentro de abrigo seguro', () => {
  const world = makeWorld(40403);
  const village = world.villages[0];
  const camp = foundGoblinCamp(world, createRng(404031))!;
  const goblin = getAliveCampGoblins(world, camp.id).find((g) => g.lifeStage !== 'child')!;
  const dryBase = makeDryPoint(world, village.centerX, village.centerY);

  // Deixa noite e energia crítica para forçar tentativa natural de descansar
  world.time.dayPhase = 'Noite';
  world.time.dayProgress = 0.85;

  const house = buildHouse(world, village.id, 'str_shelter_test', dryBase.x - 160, dryBase.y);
  const villager = addHuman(world, village.id, 'agt_tired', 'Lia', {
    x: dryBase.x,
    y: dryBase.y,
    homeId: house.id,
    isInsideHouse: false,
    needs: { hunger: 20, energy: 8, health: 90 },
  });

  // Ameaça hostil a 90px
  goblin.x = dryBase.x + 90;
  goblin.y = dryBase.y;
  goblin.action = 'raiding';

  chooseNextAction(world, villager, createRng(404032));
  assert.notEqual(villager.action, 'resting', 'Fora de abrigo seguro sob ameaça imediata NÃO pode iniciar rest');
  assert.ok(
    villager.action === 'fleeing' || villager.action === 'defending',
    `Ação esperada sob ameaça era fleeing ou defending, recebeu ${villager.action}`
  );

  // Dentro de abrigo seguro (casa completa) -> pode permanecer descansando
  villager.x = house.x;
  villager.y = house.y;
  villager.isInsideHouse = true;
  villager.action = 'wandering';
  villager.needs.energy = 10;

  chooseNextAction(world, villager, createRng(404033));
  assert.equal(villager.action, 'resting', 'Dentro de casa segura completa pode continuar descansando');
});

test('v0.40.4 (2c): Golpe de bandido aciona triggerAgentAttackedResponse e alerta aliados próximos', () => {
  const world = makeWorld(40404);
  const village = world.villages[0];
  const dryBase = makeDryPoint(world, village.centerX, village.centerY);

  const victim = addHuman(world, village.id, 'agt_b_victim', 'Mateus', {
    x: dryBase.x,
    y: dryBase.y,
    personality: 'Pacífico',
    stats: { vig: 9, agi: 4, ast: 4, cor: 4 },
  });
  victim.maxHp = 60;
  victim.hp = 60;
  const ally = addHuman(world, village.id, 'agt_b_ally', 'Heitor', {
    x: dryBase.x + 70,
    y: dryBase.y,
    profession: 'Caçador',
    personality: 'Corajoso',
    stats: { vig: 8, agi: 7, ast: 4, cor: 8 },
    action: 'wandering',
  });

  const banditCamp: BanditCamp = {
    id: 'bcamp_404',
    name: 'Esconderijo',
    chunkCol: 1,
    chunkRow: 1,
    biomeTheme: 'settled_valley',
    centerX: dryBase.x + 300,
    centerY: dryBase.y,
    tentIds: [],
    plunder: 0,
    foundedDay: 1,
    state: 'active',
    destroyedDay: null,
    respawnAfterDays: 20,
    lastPatrolDay: 0,
    lastExtortDay: 0,
    initialBandSize: 2,
  };
  world.banditCamps = [banditCamp];

  const bandit = addHuman(world, village.id, 'agt_bandit_404', 'Kael Salteador', {
    species: 'bandit',
    villageId: '',
    banditCampId: banditCamp.id,
    banditState: 'fighting',
    banditRole: 'raider',
    x: dryBase.x + 18,
    y: dryBase.y,
    stats: { vig: 7, agi: 7, ast: 5, cor: 7 },
    combatCooldown: 0,
  });
  // Segundo bandido no acampamento para não disparar recuo por <=50% do bando
  addHuman(world, village.id, 'agt_bandit_404_b', 'Vex Salteador', {
    species: 'bandit',
    villageId: '',
    banditCampId: banditCamp.id,
    banditState: 'patrolling',
    banditRole: 'raider',
    x: dryBase.x + 280,
    y: dryBase.y,
  });

  // Sem passar 5º parâmetro, usa o handler padrão conectado por engine.ts -> triggerAgentAttackedResponse!
  stepBanditWorld(world, 0.25, () => 0.85);

  assert.ok(victim.hp < victim.maxHp && !victim.unconscious, 'Bandido deve acertar a vítima mantendo-a consciente');
  assert.equal(ally.action, 'defending', 'Aliado corajoso próximo deve ser alertado e defender contra o bandido');
  assert.equal(ally.targetId, bandit.id, 'Aliado alertado deve mirar o bandido agressor');
});

test('v0.40.4 (2d): Vila vizinha reage quando raid desviada de outra vila se aproxima fisicamente', () => {
  const world = makeWorld(40405, 'four_kingdoms');
  assert.ok(world.villages.length >= 2);
  const targetVillage = world.villages[0];
  const neighborVillage = world.villages[1];

  const camp = foundGoblinCamp(world, createRng(404051))!;
  const goblin = getAliveCampGoblins(world, camp.id).find((g) => g.lifeStage !== 'child')!;
  const neighborPt = makeDryPoint(world, neighborVillage.centerX, neighborVillage.centerY);

  // Raid oficialmente mirando a vila 0, mas o goblin desviou e entrou fisicamente perto da vila 1!
  goblin.x = neighborPt.x + 80;
  goblin.y = neighborPt.y;
  goblin.goblinRaidState = 'raiding';
  world.activeGoblinRaid = {
    id: 'raid_404_deviated',
    campId: camp.id,
    targetVillageId: targetVillage.id,
    phase: 'skirmishing',
    raiderIds: [goblin.id],
    initialRaiderCount: 1,
    startedDay: world.time.totalDays,
    lootStolen: 0,
    alertedVillage: true,
  };

  const neighborDefender = addHuman(world, neighborVillage.id, 'agt_nb_def', 'Artur', {
    x: neighborPt.x,
    y: neighborPt.y,
    profession: 'Caçador',
    personality: 'Corajoso',
    stats: { vig: 8, agi: 7, ast: 4, cor: 8 },
    action: 'wandering',
  });

  updateHumanDefenseVsGoblins(world, 0.25, () => 0.5);
  assert.equal(
    neighborDefender.action,
    'defending',
    'Defensor da vila vizinha deve reagir à ameaça fisicamente próxima mesmo com targetVillageId de outra vila'
  );
  assert.equal(neighborDefender.targetId, goblin.id);
});

test('v0.40.4 (2e): Travas dentro de startGoblinRaid bloqueiam chamadas automáticas prematuras e preservam force: true', () => {
  const world = makeWorld(40406, 'single_village');
  const camp = foundGoblinCamp(world, createRng(404061))!;

  // Dia 1, sem casas -> chamada direta sem force NÃO pode burlar as travas (mesmo com vila única!)
  world.time.totalDays = 1;
  world.structures = world.structures.filter((s) => s.kind !== 'house');
  world.discoveries.tools = false;
  world.discoveries.shelter = false;

  const autoBlocked = startGoblinRaid(world, camp, createRng(404062));
  assert.equal(autoBlocked, null, 'startGoblinRaid sem force deve bloquear no dia 1/sem casas mesmo com vila única');
  assert.equal(world.activeGoblinRaid ?? null, null);

  // Palavra de Deus (force: true) continua ignorando travas normais de progressão
  const forcedAllowed = startGoblinRaid(world, camp, createRng(404063), undefined, { force: true });
  assert.ok(forcedAllowed, 'startGoblinRaid com force: true deve continuar funcionando');
  assert.ok(world.activeGoblinRaid, 'Raid forçada deve ficar ativa');
});

// ---------------------------------------------------------------------------
// 3. Resgate da Guilda — Opção B, Fronteira Onda 1 & Watchdog de marcha
// ---------------------------------------------------------------------------
test('v0.40.4 (3a): Resgate Opção B — sem confusão com outro cativo e fronteira com Onda 1 (morto não vira salvo)', () => {
  const world = makeWorld(40407);
  const village = world.villages[0];
  const camp = foundGoblinCamp(world, createRng(404071))!;
  const cage = world.structures.find((s) => s.kind === 'goblin_cage' && s.villageId === camp.id)!;

  const captiveA = addHuman(world, village.id, 'agt_cap_A', 'Clara', {
    x: cage.x,
    y: cage.y,
    action: 'captive',
    captiveInStructureId: cage.id,
  });
  const captiveB = addHuman(world, village.id, 'agt_cap_B', 'Jonas', {
    x: cage.x,
    y: cage.y,
    action: 'captive',
    captiveInStructureId: null,
  });
  const rescuer = addHuman(world, village.id, 'agt_rescuer_B', 'Ronan', {
    guildMember: true,
    guildClass: 'Cavaleiro',
    x: village.centerX,
    y: village.centerY,
  });

  cage.captiveAgentId = captiveA.id;
  const gp: GuildParty = {
    id: 'gp_optB',
    villageId: village.id,
    name: 'Guarda do Norte',
    fame: 3,
    history: [],
    leaderId: rescuer.id,
    viceLeaderId: null,
    contractorIds: [],
    activeQuestId: 'q_optB',
    status: 'marching',
    questsCompleted: 1,
    questsFailed: 0,
    defeatMarks: 0,
  };
  const quest: GuildQuest = {
    id: 'q_optB',
    villageId: village.id,
    kind: 'rescue_captive',
    title: 'Resgatar Clara',
    dangerTier: 2,
    targetX: cage.x,
    targetY: cage.y,
    targetId: cage.id,
    captiveAgentId: captiveA.id,
    rewardCoins: 30,
    rewardXp: 40,
    createdDay: 5,
    expiresDay: 10,
    status: 'active',
    assignedPartyId: gp.id,
  };
  world.guildParties = [gp];
  world.guildQuests = [quest];
  world.adventurerParties = [
    {
      id: gp.id,
      villageId: village.id,
      questId: quest.id,
      memberIds: [rescuer.id],
      leaderId: rescuer.id,
      state: 'executing',
      targetX: cage.x,
      targetY: cage.y,
      startedDay: 5,
      maxDays: 4,
    },
  ];
  rescuer.partyId = gp.id;

  // Cativo A morre e OUTRO cativo (B) passa a ocupar a mesma jaula
  captiveA.alive = false;
  captiveA.captiveInStructureId = null;
  cage.captiveAgentId = captiveB.id;
  captiveB.captiveInStructureId = cage.id;

  // Grupo chega à jaula — NÃO deve confundir B com A nem soltar B como se fosse A
  const events: Array<{ type: WorldEventType; msg: string }> = [];
  rescuer.x = cage.x + 30;
  rescuer.y = cage.y;
  stepAdventurerParties(world, 0.25, () => 0.5, (type, msg) => events.push({ type, msg }));

  assert.equal(quest.status, 'expired', 'Contrato vinculado a A deve encerrar como expired');
  assert.equal(cage.captiveAgentId, captiveB.id, 'Outro cativo (B) na jaula não deve ser apagado/confundido');
  assert.equal(world.adventurerParties[0].state, 'returning', 'Grupo deve retornar em segurança');
  assert.equal(gp.fame, 3, 'Não pode dar fama nem recompensa ao chegar tarde demais');
  assert.equal(gp.questsFailed, 0, 'Não pode incrementar questsFailed ao chegar tarde demais');
  assert.ok(events.some((e) => e.msg.toLowerCase().includes('tarde demais')));

  // Fronteira Onda 1: se cativo já estava morto e acampamento é extinto depois, NÃO vira completed
  const questDeadBeforeFall: GuildQuest = {
    id: 'q_dead_before_fall',
    villageId: village.id,
    kind: 'rescue_captive',
    title: 'Resgatar Morto',
    dangerTier: 2,
    targetX: cage.x,
    targetY: cage.y,
    targetId: cage.id,
    captiveAgentId: captiveA.id,
    rewardCoins: 30,
    rewardXp: 40,
    createdDay: 5,
    expiresDay: 10,
    status: 'open',
    assignedPartyId: null,
  };
  world.guildQuests.push(questDeadBeforeFall);
  cage.captiveAgentId = captiveA.id; // aponta para cativo já morto
  for (const g of getAliveCampGoblins(world, camp.id)) g.alive = false;
  updateGoblinCampsDaily(world, createRng(404072));
  assert.equal(camp.state, 'destroyed');
  assert.notEqual(
    questDeadBeforeFall.status,
    'completed',
    'Extinção do acampamento NÃO pode marcar contrato de cativo já morto como completed'
  );
  assert.equal(
    questDeadBeforeFall.status,
    'expired',
    'Contrato aberto sem grupo vinculado deve expirar normalmente quando o cativo já estava morto'
  );
});

test('v0.40.4 (3b): Watchdog de progresso real de marcha aciona retorno seguro se grupo ficar travado', () => {
  const world = makeWorld(40408);
  const village = world.villages[0];
  const dryStart = makeDryPoint(world, village.centerX, village.centerY);

  const leader = addHuman(world, village.id, 'agt_stuck_lead', 'Varek', {
    guildMember: true,
    guildClass: 'Cavaleiro',
    x: dryStart.x,
    y: dryStart.y,
  });
  const gp: GuildParty = {
    id: 'gp_stuck',
    villageId: village.id,
    name: 'Marcha Presa',
    fame: 2,
    history: [],
    leaderId: leader.id,
    viceLeaderId: null,
    contractorIds: [],
    activeQuestId: 'q_stuck',
    status: 'marching',
    questsCompleted: 0,
    questsFailed: 0,
    defeatMarks: 0,
  };
  const quest: GuildQuest = {
    id: 'q_stuck',
    villageId: village.id,
    kind: 'hunt',
    title: 'Caçar Fera Além do Abismo',
    dangerTier: 1,
    targetX: dryStart.x + 900,
    targetY: dryStart.y,
    rewardCoins: 20,
    rewardXp: 25,
    createdDay: 2,
    expiresDay: 8,
    status: 'active',
    assignedPartyId: gp.id,
  };
  world.guildParties = [gp];
  world.guildQuests = [quest];
  world.adventurerParties = [
    {
      id: gp.id,
      villageId: village.id,
      questId: quest.id,
      memberIds: [leader.id],
      leaderId: leader.id,
      state: 'departing',
      targetX: quest.targetX,
      targetY: quest.targetY,
      startedDay: 2,
      maxDays: 4,
    },
  ];
  leader.partyId = gp.id;

  const events: Array<{ type: WorldEventType; msg: string }> = [];
  // Simula obstáculo intransponível mantendo o líder sem conseguir reduzir distância ao destino
  for (let i = 0; i < 60; i++) {
    if (world.adventurerParties[0]?.state !== 'departing') break;
    leader.x = dryStart.x;
    leader.y = dryStart.y;
    stepAdventurerParties(world, 0.5, () => 0.5, (type, msg) => events.push({ type, msg }));
  }

  assert.equal(
    world.adventurerParties[0].state,
    'returning',
    'Watchdog de progresso real deve acionar retorno seguro após esgotar desvios sem progresso'
  );
  assert.equal(quest.status, 'open', 'Contrato deve ser reaberto no mural após retorno por rota obstruída');
  assert.equal(gp.questsFailed, 0, 'Retorno por rota obstruída não deve penalizar questsFailed');
  assert.equal(gp.defeatMarks, 0, 'Retorno por rota obstruída não deve somar defeatMarks');
  assert.ok(events.some((e) => e.msg.toLowerCase().includes('obstruída')));
});

// ---------------------------------------------------------------------------
// 4. Golpe de Escudo na masmorra
// ---------------------------------------------------------------------------
test('v0.40.4 (4): Golpe de Escudo aplica disadvantageTimer no DungeonRoomMonster, drena e impõe desvantagem no contra-ataque', () => {
  const world = makeWorld(40409);
  const village = world.villages[0];
  const knight = addHuman(world, village.id, 'agt_dgn_knight', 'Sir Aldo', {
    guildMember: true,
    guildClass: 'Cavaleiro',
    classSkillCooldown: 0,
    combatCooldown: 0,
    level: 4,
    stats: { vig: 10, agi: 6, ast: 4, cor: 8 },
    equipment: {
      weaponKind: 'sword',
      weaponTier: 'iron',
      armorTier: 'iron',
      armorCategory: 'heavy',
      hasShield: true,
      specialItem: null,
      weaponDurability: 100,
      weaponMaxDurability: 100,
      armorDurability: 100,
      armorMaxDurability: 100,
      shieldDurability: 100,
      shieldMaxDurability: 100,
    },
  });

  const site: DungeonSite = {
    id: 'dgn_404',
    name: 'Cripta Teste',
    kind: 'ruins',
    biomeTheme: 'settled_valley',
    chunkCol: 3,
    chunkRow: 3,
    isBossLair: false,
    guardianSpecies: 'skeleton_knight',
    guardianCount: 1,
    clearedDay: null,
    respawnAfterDays: 10,
    chest: { x: village.centerX + 250, y: village.centerY, opened: false, coins: 0, specialItem: null },
    theme: 'cursed_crypt',
    x: village.centerX + 250,
    y: village.centerY,
    state: 'active',
    dangerTier: 2,
    isInfinitePortal: true,
    activeRunId: 'run_404',
  };
  world.dungeons = [site];

  const run: ActiveDungeonRun = {
    id: 'run_404',
    dungeonId: site.id,
    theme: 'cursed_crypt',
    villageId: village.id,
    guildPartyId: null,
    memberIds: [knight.id],
    floor: 1,
    startFloor: 1,
    roomIndex: 0,
    totalRooms: 3,
    seed: 40409,
    phase: 'combat',
    phaseTimerSec: 0,
    roomKind: 'combat',
    blockLoot: { coins: 0, materials: {}, rarityBoost: 0 },
    securedLoot: { coins: 0, materials: {}, items: [] },
    roomMonsters: [
      {
        id: 'dmon_1',
        species: 'skeleton_knight',
        hp: 120,
        maxHp: 120,
        ac: 12,
        attackBonus: 3,
        damageDie: 6,
        damageBonus: 1,
        isBoss: false,
        attackCooldown: 5.0,
      },
    ],
    startedDay: 1,
  };
  world.dungeonRuns = [run];
  knight.inDungeonId = site.id;

  // 1) Cavaleiro ataca com rng alto (acerto garantido) -> Golpe de Escudo aplica disadvantageTimer = 4s
  stepDungeonRuns(world, 0.2, () => 0.9);
  const mon = run.roomMonsters![0];
  assert.ok(
    (mon.disadvantageTimer ?? 0) > 0,
    'Golpe de Escudo na masmorra deve gravar disadvantageTimer > 0 no DungeonRoomMonster'
  );
  const timerAfterHit = mon.disadvantageTimer!;

  // 2) Timer drena a cada tick
  knight.combatCooldown = 10;
  mon.attackCooldown = 10;
  stepDungeonRuns(world, 1.0, () => 0.5);
  assert.ok(
    (mon.disadvantageTimer ?? 0) < timerAfterHit,
    'disadvantageTimer do monstro na masmorra deve drenar com simDt'
  );

  // 3) Verifica consumo de desvantagem no contra-ataque:
  // Em rollD20 com desvantagem: 1º d20 alto (19 -> acertaria) e 2º d20 baixo (2 -> erra)!
  // Sem desvantagem, o 1º d20 (19) acertaria Sir Aldo; COM desvantagem, o menor (2) faz o monstro errar!
  const hpBefore = knight.hp;
  mon.disadvantageTimer = 3.0;
  mon.attackCooldown = 0;
  const seq = [0.94, 0.05, 0.5, 0.5, 0.5]; // d20 #1 = 19, d20 #2 = 2 -> min = 2 (miss!)
  let idx = 0;
  stepDungeonRuns(world, 0.1, () => seq[Math.min(idx++, seq.length - 1)]);
  assert.equal(
    knight.hp,
    hpBefore,
    'Monstro com disadvantageTimer > 0 deve rolar com desvantagem e errar quando o 2º dado é baixo'
  );
});

// ---------------------------------------------------------------------------
// 5. Raio Arcano — regra D&D uniforme (agente, superfície e masmorra)
// ---------------------------------------------------------------------------
test('v0.40.4 (5): Raio Arcano exige acerto contra CA ajustada (0 dano no erro) e usa perfuração uniforme max(arma, 2)', () => {
  // 5a) Helper uniforme de CA: sem empilhamento duplo arma + magia
  assert.equal(
    computeEffectiveTargetAc({ rawTargetAc: 16, weaponArmorPiercing: 1, isArcaneBolt: true, capPhysicalPiercingAtAc15: true }),
    14,
    'Raio Arcano deve usar max(1, 2) = 2 de perfuração (não empilhar para 3)'
  );
  assert.equal(
    computeEffectiveTargetAc({ rawTargetAc: 16, weaponArmorPiercing: 3, isArcaneBolt: true, capPhysicalPiercingAtAc15: false }),
    13,
    'Se a arma já perfura mais que 2, usa o maior valor (3), sem somar +2 extra'
  );
  assert.equal(
    computeEffectiveTargetAc({ rawTargetAc: 15, weaponArmorPiercing: 0, isArcaneBolt: true, targetArmorBonus: 4 }),
    13,
    'Contra agente com armadura, Raio Arcano perfura 2 (15 -> 13)'
  );

  const world = makeWorld(40410);
  const village = world.villages[0];
  const dryBase = makeDryPoint(world, village.centerX, village.centerY);

  const mage = addHuman(world, village.id, 'agt_mage_404', 'Alaric', {
    x: dryBase.x,
    y: dryBase.y,
    guildMember: true,
    guildClass: 'Mago',
    classSkillCooldown: 0,
    combatCooldown: 0,
    level: 1,
    stats: { vig: 5, agi: 5, ast: 6, cor: 5 },
    equipment: {
      weaponKind: 'staff',
      weaponTier: 'iron',
      armorTier: 'none',
      hasShield: false,
      specialItem: null,
      weaponDurability: 100,
      weaponMaxDurability: 100,
    },
  });

  // 5b) Superfície — Monstro (Troll): erro NÃO causa dano arcano nem cauteriza regeneração
  const troll = createMonsterEntity(
    'mon_troll_404',
    'troll',
    dryBase.x + 80,
    dryBase.y,
    null,
    createRng(404101)
  );
  troll.armorClass = 22; // CA alta para garantir erro com d20 baixo
  const trollHpBefore = troll.hp;
  troll.fireSuppressedTimer = 0;

  // rng 0.05 -> d20 = 2 (erro garantido)
  resolveAgentAttackMonster(mage, troll, 'staff', world, () => 0.05);
  assert.equal(troll.hp, trollHpBefore, 'Raio Arcano que erra em monstro de superfície deve causar 0 dano');
  assert.equal(troll.fireSuppressedTimer, 0, 'Raio Arcano que erra NÃO deve cauterizar Troll');
  assert.equal(mage.classSkillCooldown ?? 0, 0, 'Skill que erra não consome cooldown');

  // Acerto com Raio Arcano em monstro de superfície (CA 16 -> efetiva 14; com d20 = 15 acerta e aplica dano + cauteriza)
  troll.armorClass = 16;
  resolveAgentAttackMonster(mage, troll, 'staff', world, () => 0.72); // d20 = 15
  assert.ok(troll.hp < trollHpBefore, 'Raio Arcano que acerta CA ajustada (16->14) deve causar dano');
  assert.ok((troll.fireSuppressedTimer ?? 0) > 0, 'Raio Arcano que acerta Troll deve cauterizar');

  // 5c) Agente vs Agente: erro NÃO causa dano arcano
  mage.classSkillCooldown = 0;
  const targetGoblin = addHuman(world, village.id, 'agt_gob_ac', 'Grok Blindado', {
    species: 'goblin',
    villageId: '',
    x: dryBase.x + 70,
    y: dryBase.y,
    stats: { vig: 8, agi: 10, ast: 4, cor: 6 },
    equipment: {
      weaponKind: 'sword',
      weaponTier: 'iron',
      armorTier: 'iron',
      armorCategory: 'heavy',
      hasShield: true,
      specialItem: null,
      armorDurability: 100,
      armorMaxDurability: 100,
      shieldDurability: 100,
      shieldMaxDurability: 100,
    },
  });
  const gobHpBefore = targetGoblin.hp;
  const agentMiss = resolveAgentVsAgentAttack(mage, targetGoblin, world, () => 0.05, { isMagic: true });
  assert.equal(agentMiss.damage, 0, 'Raio Arcano que erra em agente deve causar 0 dano');
  assert.equal(targetGoblin.hp, gobHpBefore);

  // 5d) Masmorra: erro NÃO causa dano arcano
  mage.classSkillCooldown = 0;
  mage.combatCooldown = 0;
  const site: DungeonSite = {
    id: 'dgn_mage_404',
    name: 'Torre Arcana',
    kind: 'ruins',
    biomeTheme: 'settled_valley',
    chunkCol: 3,
    chunkRow: 3,
    isBossLair: false,
    guardianSpecies: 'golem',
    guardianCount: 1,
    clearedDay: null,
    respawnAfterDays: 10,
    chest: { x: village.centerX + 260, y: village.centerY, opened: false, coins: 0, specialItem: null },
    theme: 'cursed_crypt',
    x: village.centerX + 260,
    y: village.centerY,
    state: 'active',
    dangerTier: 2,
    isInfinitePortal: true,
    activeRunId: 'run_mage_404',
  };
  world.dungeons = [site];
  const run: ActiveDungeonRun = {
    id: 'run_mage_404',
    dungeonId: site.id,
    theme: 'cursed_crypt',
    villageId: village.id,
    guildPartyId: null,
    memberIds: [mage.id],
    floor: 1,
    startFloor: 1,
    roomIndex: 0,
    totalRooms: 3,
    seed: 40410,
    phase: 'combat',
    phaseTimerSec: 0,
    roomKind: 'combat',
    blockLoot: { coins: 0, materials: {}, rarityBoost: 0 },
    securedLoot: { coins: 0, materials: {}, items: [] },
    roomMonsters: [
      {
        id: 'dmon_arc_1',
        species: 'golem',
        hp: 100,
        maxHp: 100,
        ac: 24, // garante erro com d20 baixo
        attackBonus: 4,
        damageDie: 6,
        damageBonus: 1,
        isBoss: false,
        attackCooldown: 10,
      },
    ],
    startedDay: 1,
  };
  world.dungeonRuns = [run];
  mage.inDungeonId = site.id;

  stepDungeonRuns(world, 0.2, () => 0.05);
  assert.equal(
    run.roomMonsters![0].hp,
    100,
    'Raio Arcano que erra na masmorra deve causar 0 dano (sem dano garantido no erro)'
  );
  assert.equal(mage.classSkillCooldown ?? 0, 0, 'Raio Arcano que erra na masmorra não deve consumir cooldown');
});

// ---------------------------------------------------------------------------
// 6. Endurecimento v0.40.5b (4 testes)
// ---------------------------------------------------------------------------
test('v0.40.5b (1): startGoblinRaid sem force bloqueia isolando apenas falta de casas', () => {
  const world = makeWorld(405101, 'single_village');
  const village = world.villages[0];
  const camp = foundGoblinCamp(world, createRng(405102))!;

  // Satisfaz dia, descobertas e população mínima — mantém apenas casas abaixo do mínimo
  world.time.totalDays = GOBLIN_RAID_MIN_DAY + 2;
  world.discoveries.shelter = true;
  world.discoveries.tools = true;
  const currentPop = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === village.id
  ).length;
  for (let i = currentPop; i < GOBLIN_RAID_MIN_HUMAN_POP + 2; i++) {
    addHuman(world, village.id, `agt_iso_h_${i}`, `Aldeão ${i}`);
  }
  world.structures = world.structures.filter((s) => !(s.villageId === village.id && s.kind === 'house'));
  // 1 casa completa (< GOBLIN_RAID_MIN_HOUSES = 2)
  const dry = makeDryPoint(world, village.centerX, village.centerY);
  buildHouse(world, village.id, 'str_only_one_house', dry.x - 40, dry.y);
  assert.ok(GOBLIN_RAID_MIN_HOUSES >= 2);

  const blocked = startGoblinRaid(world, camp, createRng(405103));
  assert.equal(blocked, null, 'Sem casas suficientes, startGoblinRaid sem force deve bloquear mesmo com dia/pop/descobertas OK');
  assert.equal(world.activeGoblinRaid ?? null, null);
});

test('v0.40.5b (2): startGoblinRaid elegível normal (sem force) inicia raid quando todos os requisitos são cumpridos', () => {
  const world = makeWorld(405104, 'single_village');
  const village = world.villages[0];
  const camp = foundGoblinCamp(world, createRng(405105))!;

  world.time.totalDays = GOBLIN_RAID_MIN_DAY + 2;
  world.discoveries.shelter = true;
  world.discoveries.tools = true;
  const currentPop = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === village.id
  ).length;
  for (let i = currentPop; i < GOBLIN_RAID_MIN_HUMAN_POP + 2; i++) {
    addHuman(world, village.id, `agt_elig_h_${i}`, `Aldeão E${i}`);
  }
  world.structures = world.structures.filter((s) => !(s.villageId === village.id && s.kind === 'house'));
  const dry = makeDryPoint(world, village.centerX, village.centerY);
  for (let i = 0; i < GOBLIN_RAID_MIN_HOUSES; i++) {
    buildHouse(world, village.id, `str_elig_house_${i}`, dry.x - 50 - i * 70, dry.y);
  }
  for (const g of getAliveCampGoblins(world, camp.id)) {
    g.lifeStage = 'adult';
    g.needs.health = 100;
  }

  const started = startGoblinRaid(world, camp, createRng(405106));
  assert.ok(started, 'Com dia, descobertas, população e casas satisfeitas, chamada normal sem force deve iniciar a raid');
  assert.equal(world.activeGoblinRaid?.id, started.id);
  assert.equal(world.activeGoblinRaid?.targetVillageId, village.id);
  assert.ok((world.activeGoblinRaid?.raiderIds.length ?? 0) >= 2);
});

test('v0.40.5b (3): Sequência completa natural de Golpe de Escudo na masmorra sem forçar disadvantageTimer manualmente', () => {
  const world = makeWorld(405107);
  const village = world.villages[0];
  const knight = addHuman(world, village.id, 'agt_dgn_knight_nat', 'Sir Brenno', {
    guildMember: true,
    guildClass: 'Cavaleiro',
    classSkillCooldown: 0,
    combatCooldown: 0,
    level: 4,
    stats: { vig: 10, agi: 6, ast: 4, cor: 8 },
    equipment: {
      weaponKind: 'sword',
      weaponTier: 'iron',
      armorTier: 'iron',
      armorCategory: 'heavy',
      hasShield: true,
      specialItem: null,
      weaponDurability: 100,
      weaponMaxDurability: 100,
      armorDurability: 100,
      armorMaxDurability: 100,
      shieldDurability: 100,
      shieldMaxDurability: 100,
    },
  });

  const site: DungeonSite = {
    id: 'dgn_405b_nat',
    name: 'Cripta Natural',
    kind: 'ruins',
    biomeTheme: 'settled_valley',
    chunkCol: 3,
    chunkRow: 3,
    isBossLair: false,
    guardianSpecies: 'skeleton_knight',
    guardianCount: 1,
    clearedDay: null,
    respawnAfterDays: 10,
    chest: { x: village.centerX + 250, y: village.centerY, opened: false, coins: 0, specialItem: null },
    theme: 'cursed_crypt',
    x: village.centerX + 250,
    y: village.centerY,
    state: 'active',
    dangerTier: 2,
    isInfinitePortal: true,
    activeRunId: 'run_405b_nat',
  };
  world.dungeons = [site];

  const run: ActiveDungeonRun = {
    id: 'run_405b_nat',
    dungeonId: site.id,
    theme: 'cursed_crypt',
    villageId: village.id,
    guildPartyId: null,
    memberIds: [knight.id],
    floor: 1,
    startFloor: 1,
    roomIndex: 0,
    totalRooms: 3,
    seed: 405107,
    phase: 'combat',
    phaseTimerSec: 0,
    roomKind: 'combat',
    blockLoot: { coins: 0, materials: {}, rarityBoost: 0 },
    securedLoot: { coins: 0, materials: {}, items: [] },
    roomMonsters: [
      {
        id: 'dmon_nat_1',
        species: 'skeleton_knight',
        hp: 140,
        maxHp: 140,
        ac: 12,
        attackBonus: 5,
        damageDie: 8,
        damageBonus: 2,
        isBoss: false,
        attackCooldown: 1.0,
      },
    ],
    startedDay: 1,
  };
  world.dungeonRuns = [run];
  knight.inDungeonId = site.id;

  // Passo 1: Cavaleiro acerta Golpe de Escudo naturalmente -> grava disadvantageTimer > 0 (3.0s)
  stepDungeonRuns(world, 0.2, () => 0.9);
  const mon = run.roomMonsters![0];
  assert.ok((mon.disadvantageTimer ?? 0) >= 2.5, 'Golpe de Escudo deve gravar disadvantageTimer naturalmente (3.0s)');
  const hpBeforeCounter = knight.hp;

  // Passo 2: Sem alterar mon.disadvantageTimer manualmente, deixa o cooldown do monstro expirar naturalmente e contra-atacar!
  knight.combatCooldown = 10;
  // 0.85s drena mon.attackCooldown (de 0.8s -> 0) mantendo mon.disadvantageTimer ainda ativo (> 1.5s)
  const counterSeq = [0.95, 0.04, 0.5, 0.5, 0.5]; // d20 #1 = 20 (acertaria), d20 #2 = 1 (erro crítico por desvantagem!)
  let cIdx = 0;
  stepDungeonRuns(world, 0.85, () => counterSeq[Math.min(cIdx++, counterSeq.length - 1)]);
  assert.ok((mon.disadvantageTimer ?? 0) > 0, 'disadvantageTimer natural ainda deve estar ativo durante o contra-ataque');
  assert.equal(
    knight.hp,
    hpBeforeCounter,
    'Contra-ataque natural do monstro após Golpe de Escudo deve consumir desvantagem e errar quando o 2º d20 é baixo'
  );
});

test('v0.40.5b (4): Resgate Opção B com chegada natural (marcha desde a vila até a jaula)', () => {
  const world = makeWorld(405108);
  const village = world.villages[0];
  const camp = foundGoblinCamp(world, createRng(405109))!;
  const cage = world.structures.find((s) => s.kind === 'goblin_cage' && s.villageId === camp.id)!;

  // Posiciona vila e jaula em terreno plano seco com distância real de marcha (> 220px, fora do raio de retorno à vila)
  const startPt = makeDryPoint(world, village.centerX, village.centerY);
  const cagePt = makeDryPoint(world, startPt.x + 280, startPt.y);
  cage.x = cagePt.x;
  cage.y = cagePt.y;
  // Garante que não há obstáculos nem goblins no trajeto curto para marcha limpa
  for (const g of getAliveCampGoblins(world, camp.id)) {
    g.x = cagePt.x + 400;
    g.y = cagePt.y + 400;
  }

  const captiveA = addHuman(world, village.id, 'agt_cap_nat_A', 'Helena', {
    x: cage.x,
    y: cage.y,
    action: 'captive',
    captiveInStructureId: cage.id,
  });
  const captiveB = addHuman(world, village.id, 'agt_cap_nat_B', 'Lucas', {
    x: cage.x,
    y: cage.y,
    action: 'captive',
    captiveInStructureId: null,
  });
  const rescuer = addHuman(world, village.id, 'agt_rescuer_nat', 'Ronan', {
    guildMember: true,
    guildClass: 'Cavaleiro',
    x: startPt.x,
    y: startPt.y,
  });

  const gp: GuildParty = {
    id: 'gp_optB_nat',
    villageId: village.id,
    name: 'Marcha do Resgate',
    fame: 4,
    history: [],
    leaderId: rescuer.id,
    viceLeaderId: null,
    contractorIds: [],
    activeQuestId: 'q_optB_nat',
    status: 'marching',
    questsCompleted: 1,
    questsFailed: 0,
    defeatMarks: 0,
  };
  const quest: GuildQuest = {
    id: 'q_optB_nat',
    villageId: village.id,
    kind: 'rescue_captive',
    title: 'Resgatar Helena',
    dangerTier: 2,
    targetX: cage.x,
    targetY: cage.y,
    targetId: cage.id,
    captiveAgentId: captiveA.id,
    rewardCoins: 35,
    rewardXp: 45,
    createdDay: 5,
    expiresDay: 12,
    status: 'active',
    assignedPartyId: gp.id,
  };
  world.guildParties = [gp];
  world.guildQuests = [quest];
  world.adventurerParties = [
    {
      id: gp.id,
      villageId: village.id,
      questId: quest.id,
      memberIds: [rescuer.id],
      leaderId: rescuer.id,
      state: 'departing',
      targetX: cage.x,
      targetY: cage.y,
      startedDay: 5,
      maxDays: 6,
    },
  ];
  rescuer.partyId = gp.id;

  // Cativo A já morreu e outro cativo (B) ocupou a jaula antes da chegada do grupo
  captiveA.alive = false;
  captiveA.captiveInStructureId = null;
  cage.captiveAgentId = captiveB.id;
  captiveB.captiveInStructureId = cage.id;

  const events: Array<{ type: WorldEventType; msg: string }> = [];
  let reachedReturning = false;
  for (let i = 0; i < 40; i++) {
    stepAdventurerParties(world, 0.25, () => 0.5, (type, msg) => events.push({ type, msg }));
    if (world.adventurerParties[0]?.state === 'returning') {
      reachedReturning = true;
      break;
    }
  }

  assert.equal(reachedReturning, true, 'Grupo deve marchar naturalmente até a jaula e passar para returning');
  assert.equal(quest.status, 'expired', 'Contrato do cativo A deve encerrar como expired');
  assert.equal(cage.captiveAgentId, captiveB.id, 'Cativo B não deve ser confundido nem libertado');
  assert.equal(gp.fame, 4, 'Não deve conceder fama/recompensa');
  assert.equal(gp.questsFailed, 0, 'Não deve contabilizar falha');
  assert.ok(events.some((e) => e.msg.toLowerCase().includes('tarde demais')));
});
