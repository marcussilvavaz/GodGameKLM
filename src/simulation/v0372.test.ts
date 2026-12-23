import test from 'node:test';
import assert from 'node:assert/strict';
import type { Agent, DungeonSite, GuildParty, GuildQuest, Structure, WorldState } from '../types/world';
import {
  classifyWorldEventMilestone,
  createWorldState,
  pushWorldEvent,
  stepWorld,
} from './engine';
import { createRng, isPointInAnyVillageChunk } from './mapGenerator';
import {
  enterUnconsciousState,
  isAgentBusyInExclusiveMission,
  reviveOrHealAgent,
} from './combat';
import {
  clearOrphanPartyIds,
  formAdventurerParty,
  stepAdventurerParties,
} from './guild';
import {
  getDungeonHighestVisitedFloor,
  getDungeonShortcutStartFloor,
  recordDungeonFloorVisited,
} from './dungeons';
import {
  getOrCreateDiplomaticRelation,
  spawnRacialSettlement,
  stepDiplomaticMissions,
} from './diplomacy';
import {
  evaluateBloodFeudDuelsDaily,
  stepVendettaMissions,
  stepWildernessWarEncounters,
} from './warfareEthics';
import { createGoblinAgent, resolveAgentVsAgentAttack } from './goblins';
import { handleAgentLoss } from './social';
import { adjustClanRelation } from './clans';
import { consecrateProphet, ensureLostGodStatuesInWorld } from './lostGod';
import { extractChatterSummary } from '../services/chatterService';
import { buildDeterministicChronicleChapter } from '../services/macroDirector';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';

function makeTestStructure(
  id: string,
  kind: Structure['kind'],
  x: number,
  y: number,
  villageId: string,
  extra?: Partial<Structure>
): Structure {
  return {
    id,
    kind,
    name: kind,
    x,
    y,
    villageId,
    complete: true,
    buildProgress: 100,
    capacity: 6,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    roofColor: '#C69750',
    woodTone: '#B28256',
    variant: 0,
    ...extra,
  };
}

function makeFourKingdoms(seed: number): WorldState {
  const world = createWorldState(seed, undefined, 'classic', {
    mapSize: '7x7',
    startingMode: 'four_kingdoms',
  });
  ensureLostGodStatuesInWorld(world);
  return world;
}

function ensureTwoClans(world: WorldState, a1: Agent, a2: Agent, v1Id: string, v2Id: string): void {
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
  if (!world.clans.find((c) => c.id === 'clan_v372_a')) {
    world.clans.push(makeClan('clan_v372_a', 'Casa Alvorada', 'Alvorada', a1, v1Id));
  }
  if (!world.clans.find((c) => c.id === 'clan_v372_b')) {
    world.clans.push(makeClan('clan_v372_b', 'Casa Rubra', 'Rubra', a2, v2Id));
  }
  a1.clanId = 'clan_v372_a';
  a2.clanId = 'clan_v372_b';
}

test('v0.37.2 (1) [P0-1]: entrada parcial no portal libera partyId de atrasados e inconscientes e destrava rotina', () => {
  const world = createWorldState(37201);
  const v = world.villages[0];
  const adults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult' && a.villageId === v.id
  );
  assert.ok(adults.length >= 3, 'Esperava ao menos 3 adultos na vila');
  const [entrant, straggler, downed] = adults;

  const guild = makeTestStructure('guild_p01', 'adventurer_guild', v.centerX - 40, v.centerY, v.id);
  world.structures.push(guild);

  const portal: DungeonSite = {
    id: 'portal_p01',
    name: 'Fenda do Teste',
    kind: 'ruins',
    biomeTheme: 'beast_plains',
    chunkCol: 1,
    chunkRow: 1,
    dangerTier: 1,
    isBossLair: false,
    guardianSpecies: 'spider',
    guardianCount: 0,
    x: v.centerX + 420,
    y: v.centerY,
    state: 'active',
    clearedDay: null,
    respawnAfterDays: 10,
    chest: {
      x: v.centerX + 420,
      y: v.centerY,
      opened: false,
      coins: 15,
      specialItem: null,
    },
    isInfinitePortal: true,
    theme: 'spider_den',
    activeRunId: null,
  };
  world.dungeons = [portal];

  const partyId = 'party_p01';
  const gp: GuildParty = {
    id: partyId,
    name: 'Companhia do Umbral',
    villageId: v.id,
    leaderId: entrant.id,
    viceLeaderId: straggler.id,
    contractorIds: [downed.id],
    fame: 10,
    deepestFloorReached: 0,
    deepestFloorByTheme: {},
    status: 'marching',
    activeQuestId: 'quest_p01',
    inDungeonId: null,
    activeDungeonRunId: null,
    history: [],
  };
  world.guildParties = [gp];

  const quest: GuildQuest = {
    id: 'quest_p01',
    kind: 'clear_dungeon',
    title: 'Explorar Fenda do Teste',
    villageId: v.id,
    dangerTier: 1,
    targetX: portal.x,
    targetY: portal.y,
    targetId: portal.id,
    rewardCoins: 30,
    rewardXp: 40,
    createdDay: 1,
    expiresDay: 10,
    status: 'active',
    assignedPartyId: partyId,
  };
  world.guildQuests = [quest];

  const ensureRations = (a: Agent) => {
    a.hp = a.maxHp;
    a.needs.health = 100;
    a.needs.energy = 90;
    a.needs.hunger = 15;
    a.bag = {
      ...(a.bag ?? {
        hasCampTent: false,
        travelRations: 4,
        dungeonLoot: 0,
        spareRelic: null,
        materials: {},
        potions: 0,
      }),
      travelRations: 4,
    };
  };
  ensureRations(entrant);
  ensureRations(straggler);
  ensureRations(downed);

  entrant.partyId = partyId;
  entrant.x = portal.x - 20;
  entrant.y = portal.y;
  entrant.unconscious = false;
  entrant.isInsideHouse = false;

  // Membro atrasado (> 135px do portal)
  straggler.partyId = partyId;
  straggler.x = portal.x - 320;
  straggler.y = portal.y;
  straggler.unconscious = false;
  straggler.isInsideHouse = false;
  straggler.action = 'exploring';
  straggler.actionLabel = 'A caminho do portal';

  // Segundo membro também atrasado (> 135px do portal), que ficará inconsciente no instante da entrada
  downed.partyId = partyId;
  downed.x = portal.x - 280;
  downed.y = portal.y + 10;
  downed.unconscious = false;
  downed.isInsideHouse = false;

  world.adventurerParties = [
    {
      id: partyId,
      leaderId: entrant.id,
      villageId: v.id,
      questId: quest.id,
      memberIds: [entrant.id, straggler.id, downed.id],
      state: 'executing',
      targetX: portal.x,
      targetY: portal.y,
      targetId: portal.id,
      startedDay: 1,
      maxDays: 5,
    },
  ];

  const rng = createRng(77);
  // Avança além do GUILD_PORTAL_WAIT_TIMEOUT_SEC (10s) mantendo straggler e downed longe (> 135px)
  for (let i = 0; i < 25; i++) {
    straggler.x = portal.x - 320;
    straggler.y = portal.y;
    downed.x = portal.x - 280;
    downed.y = portal.y + 10;
    stepAdventurerParties(world, 0.5, rng);
    if ((world.dungeonRuns ?? []).length > 0) break;
  }

  assert.equal((world.dungeonRuns ?? []).length, 1, 'Esperava ActiveDungeonRun iniciada após timeout do portal');
  const run = world.dungeonRuns![0];
  assert.deepEqual(run.memberIds, [entrant.id], 'Apenas o membro no portal deve entrar');
  assert.equal(entrant.inDungeonId, portal.id);
  assert.equal(straggler.partyId, null, 'Membro atrasado não pode ficar preso com partyId órfão');
  assert.equal(downed.partyId, null, 'Segundo membro atrasado não pode ficar preso com partyId órfão');
  assert.equal(world.adventurerParties.length, 0, 'AdventurerParty de superfície deve ser removida');

  // Confirma que o atrasado voltou a rodar rotina normal via stepWorld (sem congelar)
  world.speed = 1;
  straggler.needs.hunger = 80;
  straggler.action = 'wandering';
  straggler.thoughtCooldown = 0;
  for (let t = 0; t < 15; t++) {
    stepWorld(world, 0.2);
  }
  assert.equal(straggler.partyId, null);
  const stragglerAction: string = straggler.action;
  assert.ok(
    stragglerAction !== 'exploring' || straggler.targetPos !== null,
    'Membro liberado do portal deve retomar tomada de decisão normal'
  );
});

test('v0.37.2 (2) [P1-4]: load de JSON bruto com partyId órfão e campos transitórios limpa tudo sem consumir RNG global', () => {
  const world = createWorldState(37202);
  const serialized = serializeWorldSave(world);
  const rawEnvelope = JSON.parse(serialized.json);

  // Injeta estado legado/corrompido direto no JSON bruto (bypassando sanitizeWorldForSave)
  const rawAgent = rawEnvelope.world.agents[0];
  rawAgent.partyId = 'party_fantasma_999';
  rawAgent.potionCooldownSec = 9.5;
  rawAgent.downedByAgentId = 'ag_fantasma';
  rawAgent.goblinDisorderTimer = 4.2;
  rawAgent.pendingReply = { fromId: 'ag_2', text: 'Oi', triggerAtSec: 999, priority: 3 };
  rawAgent.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: 'v_99',
    expiresSec: 40,
    resolved: false,
    arrived: false,
  };
  rawAgent.vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: 'ag_2',
    targetVillageId: 'v_99',
    clanRelationKey: 'c1::c2',
    expiresSec: 50,
    phase: 'traveling',
  };
  rawEnvelope.world.adventurerParties = [
    {
      id: 'party_valida_estado_ruim',
      leaderId: rawEnvelope.world.agents[1].id,
      villageId: rawEnvelope.world.villages[0].id,
      questId: 'q_1',
      memberIds: [rawEnvelope.world.agents[1].id],
      state: 'estado_invalido_legado',
      targetX: 100,
      targetY: 100,
      startedDay: 1,
      maxDays: 4,
    },
  ];
  rawEnvelope.world.agents[1].partyId = 'party_valida_estado_ruim';

  const origRandom = Math.random;
  let randomCalls = 0;
  Math.random = () => {
    randomCalls++;
    return origRandom();
  };
  try {
    const parsed = parseWorldSaveJson(JSON.stringify(rawEnvelope));
    assert.equal(parsed.ok, true, 'Save bruto deve carregar com migração defensiva');
    if (!parsed.ok) return;
    assert.equal(parsed.migrated, true);
    assert.equal(randomCalls, 0, 'Migração de load nunca pode consumir Math.random');

    const loadedA0 = parsed.envelope.world.agents.find((a) => a.id === rawAgent.id)!;
    assert.equal(loadedA0.partyId, null, 'partyId órfão deve ser limpo no load');
    assert.equal(loadedA0.diplomaticMission, undefined);
    assert.equal(loadedA0.vendettaMission, undefined);
    assert.equal(loadedA0.downedByAgentId, undefined);
    assert.equal(loadedA0.pendingReply, undefined);
    assert.equal(loadedA0.goblinDisorderTimer, undefined);
    assert.equal(loadedA0.potionCooldownSec, undefined);

    const loadedParty = parsed.envelope.world.adventurerParties![0];
    assert.equal(loadedParty.state, 'executing', 'Estado inválido de AdventurerParty deve normalizar para executing');
    const loadedA1 = parsed.envelope.world.agents.find((a) => a.id === rawEnvelope.world.agents[1].id)!;
    assert.equal(loadedA1.partyId, 'party_valida_estado_ruim', 'partyId válido deve ser preservado');

    // Sanity check direto no helper clearOrphanPartyIds
    loadedA1.partyId = 'party_inexistente_2';
    assert.equal(clearOrphanPartyIds(parsed.envelope.world), 1);
    assert.equal(loadedA1.partyId, null);
  } finally {
    Math.random = origRandom;
  }
});

test('v0.37.2 (3) [P1-1]: war_raid e ally_reinforce via diplomacy.ts não recebem flanqueamento de defensores inimigos', () => {
  const runWarRaidTrial = (defendersNearby: boolean): number => {
    const world = createWorldState(37203);
    if (world.villages.length < 2) spawnRacialSettlement(world, 'elf');
    const vAtt = world.villages[0];
    const vDef = world.villages[1];
    const rel = getOrCreateDiplomaticRelation(world, vAtt.id, vDef.id);
    rel.state = 'war';

    const attacker = world.agents.find((a) => a.alive && a.species === 'human' && a.villageId === vAtt.id)!;
    const defHumans = world.agents.filter(
      (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult' && a.villageId === vDef.id
    );
    assert.ok(defHumans.length >= 2);
    const mainDefender = defHumans[0];

    // Isola todos os outros humanos longe para evitar interferência
    for (const ag of world.agents) {
      ag.x = 100;
      ag.y = 100;
      ag.isInsideHouse = true;
      ag.diplomaticMission = undefined;
    }

    attacker.isInsideHouse = false;
    attacker.unconscious = false;
    attacker.hp = attacker.maxHp = 120;
    attacker.x = vDef.centerX - 18;
    attacker.y = vDef.centerY;
    attacker.equipment = {
      ...attacker.equipment!,
      weaponKind: 'spear',
      armorTier: 'none',
      hasShield: false,
    };
    attacker.diplomaticMission = {
      kind: 'war_raid',
      targetVillageId: vDef.id,
      expiresSec: 80,
      resolved: true,
      arrived: true,
    };

    mainDefender.isInsideHouse = false;
    mainDefender.unconscious = false;
    mainDefender.personality = 'Corajoso';
    mainDefender.hp = mainDefender.maxHp = 200;
    mainDefender.x = vDef.centerX;
    mainDefender.y = vDef.centerY;
    mainDefender.equipment = {
      ...mainDefender.equipment!,
      armorTier: 'iron',
      hasShield: true,
    };

    // 3 outros defensores da vila atacada próximos ao mainDefender (inimigos do attacker!)
    const extraDefenders = world.agents
      .filter((a) => a.alive && a.species === 'human' && a.id !== attacker.id && a.id !== mainDefender.id)
      .slice(0, 3);
    extraDefenders.forEach((bystander, idx) => {
      bystander.villageId = vDef.id;
      bystander.isInsideHouse = false;
      bystander.unconscious = false;
      bystander.personality = 'Pacífico'; // não é selecionado como nearestDefender, apenas testa flanqueamento!
      bystander.x = defendersNearby ? mainDefender.x + 12 + idx * 6 : 5000;
      bystander.y = defendersNearby ? mainDefender.y + 8 : 5000;
    });

    let hits = 0;
    for (let i = 0; i < 60; i++) {
      const prevHp = mainDefender.hp;
      attacker.combatCooldown = 0;
      attacker.x = vDef.centerX - 18;
      attacker.y = vDef.centerY;
      stepDiplomaticMissions(world, 0.1, createRng(1000 + i));
      if (mainDefender.hp < prevHp) hits++;
      mainDefender.hp = 200;
      mainDefender.unconscious = false;
    }
    return hits;
  };

  const hitsWithEnemyDefendersNearby = runWarRaidTrial(true);
  const hitsIsolated = runWarRaidTrial(false);
  assert.equal(
    hitsWithEnemyDefendersNearby,
    hitsIsolated,
    `Defensores da vila atacada não podem dar flanqueamento ao invasor (${hitsWithEnemyDefendersNearby} vs ${hitsIsolated})`
  );

  // Também valida ally_reinforce contra invasor cercado por outros invasores inimigos
  const runAllyReinforceTrial = (enemyRaidersNearby: boolean): number => {
    const world = makeFourKingdoms(37204);
    const vAlly = world.villages[0];
    const vDef = world.villages[1];
    const vEnemy = world.villages[2];
    getOrCreateDiplomaticRelation(world, vAlly.id, vDef.id).state = 'defensive_alliance';
    getOrCreateDiplomaticRelation(world, vEnemy.id, vDef.id).state = 'war';

    const ally = world.agents.find((a) => a.alive && a.species === 'human' && a.villageId === vAlly.id)!;
    const raider = world.agents.find((a) => a.alive && a.species === 'human' && a.villageId === vEnemy.id)!;
    for (const ag of world.agents) {
      ag.x = 100;
      ag.y = 100;
      ag.isInsideHouse = true;
      ag.diplomaticMission = undefined;
    }

    ally.isInsideHouse = false;
    ally.unconscious = false;
    ally.hp = ally.maxHp = 120;
    ally.x = vDef.centerX - 18;
    ally.y = vDef.centerY;
    ally.diplomaticMission = {
      kind: 'ally_reinforce',
      targetVillageId: vDef.id,
      expiresSec: 80,
      resolved: false,
      arrived: true,
    };

    raider.isInsideHouse = false;
    raider.unconscious = false;
    raider.hp = raider.maxHp = 200;
    raider.x = vDef.centerX;
    raider.y = vDef.centerY;
    raider.diplomaticMission = {
      kind: 'war_raid',
      targetVillageId: vDef.id,
      expiresSec: 80,
      resolved: true,
      arrived: true,
    };

    const enemyBystanders = world.agents
      .filter((a) => a.alive && a.species === 'human' && a.id !== ally.id && a.id !== raider.id)
      .slice(0, 3);
    enemyBystanders.forEach((b, idx) => {
      b.villageId = vEnemy.id;
      b.isInsideHouse = false;
      b.unconscious = false;
      b.x = enemyRaidersNearby ? raider.x + 15 + idx * 6 : 5000;
      b.y = enemyRaidersNearby ? raider.y + 8 : 5000;
    });

    let hits = 0;
    for (let i = 0; i < 60; i++) {
      const prevHp = raider.hp;
      ally.combatCooldown = 0;
      raider.combatCooldown = 99;
      ally.x = vDef.centerX - 18;
      ally.y = vDef.centerY;
      stepDiplomaticMissions(world, 0.1, createRng(2000 + i));
      if (raider.hp < prevHp) hits++;
      raider.hp = 200;
      raider.unconscious = false;
    }
    return hits;
  };

  assert.equal(
    runAllyReinforceTrial(true),
    runAllyReinforceTrial(false),
    'Invasores inimigos próximos não podem dar flanqueamento ao aliado em ally_reinforce'
  );
});

test('v0.37.2 (4) [P1-2 + P2-5]: isAgentBusyInExclusiveMission bloqueia recrutamento cruzado, aborta duelo inválido e protege encontros no ermo', () => {
  const world = createWorldState(37205);
  ensureLostGodStatuesInWorld(world);
  if (world.villages.length < 2) spawnRacialSettlement(world, 'elf');
  const v1 = world.villages[0];
  const v2 = world.villages[1];

  const v1Adults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult' && a.villageId === v1.id
  );
  const v2Adults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult' && a.villageId === v2.id
  );
  assert.ok(v1Adults.length >= 3 && v2Adults.length >= 2);

  // (a) Guilda não puxa agente em diplomaticMission nem em 'praying'
  world.structures.push(
    makeTestStructure('guild_p12', 'adventurer_guild', v1.centerX - 30, v1.centerY, v1.id)
  );
  const busyDip = v1Adults[0];
  const busyPray = v1Adults[1];
  busyDip.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: v2.id,
    expiresSec: 60,
    resolved: false,
    arrived: false,
  };
  busyPray.action = 'praying';
  assert.equal(isAgentBusyInExclusiveMission(busyDip), true);
  assert.equal(isAgentBusyInExclusiveMission(busyPray), true);

  // Garante só 1 humano livre em v1 (todos os demais, inclusive youths, indisponíveis) -> se busyDip e busyPray forem ignorados, não forma party
  const freeOne = v1Adults[2];
  for (const ag of world.agents) {
    if (
      ag.villageId === v1.id &&
      ag.id !== busyDip.id &&
      ag.id !== busyPray.id &&
      ag.id !== freeOne.id
    ) {
      ag.unconscious = true;
    }
  }
  world.guildQuests = [
    {
      id: 'q_p12',
      kind: 'hunt',
      title: 'Explorar Ermo',
      villageId: v1.id,
      dangerTier: 1,
      targetX: v1.centerX + 300,
      targetY: v1.centerY,
      rewardCoins: 15,
      rewardXp: 20,
      createdDay: 1,
      expiresDay: 10,
      status: 'open',
    },
  ];
  const createdParty = formAdventurerParty(world, createRng(12), undefined, v1.id);
  assert.equal(createdParty, null, 'Guilda não deve recrutar agentes em diplomaticMission ou praying');

  // Restaura agentes de v1
  busyDip.diplomaticMission = undefined;
  busyPray.action = 'wandering';
  for (const ag of world.agents) {
    if (ag.villageId === v1.id) {
      ag.unconscious = false;
    }
  }

  // (b) Diplomacia não puxa duelista (vendettaMission) nem Profeta para war_raid
  const rel = getOrCreateDiplomaticRelation(world, v1.id, v2.id);
  rel.state = 'war';
  rel.lastSkirmishDay = -10;

  const statue = world.lostGodStatues![0];
  statue.discoveredByVillageIds = [v1.id];
  const prophet = v1Adults[0];
  consecrateProphet(prophet, statue, world);

  const duelist = v1Adults[1];
  duelist.vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: v2Adults[0].id,
    targetVillageId: v2.id,
    clanRelationKey: 'c1::c2',
    expiresSec: 60,
    phase: 'traveling',
  };
  for (const ag of v1Adults) {
    ag.isInsideHouse = false;
    ag.personality = 'Corajoso';
    ag.guildMember = true;
    if (ag.id !== prophet.id && ag.id !== duelist.id) {
      ag.isInsideHouse = true; // apenas prophet e duelist fora de casa
    }
  }
  stepDiplomaticMissions(world, 0.2, createRng(13));
  assert.equal(prophet.diplomaticMission, undefined, 'Profeta não pode ser recrutado para war_raid');
  assert.equal(duelist.diplomaticMission, undefined, 'Duelista em vendettaMission não pode ser recrutado para war_raid');

  // (c) vendettaMission não puxa alvo ocupado/Profeta e cancela se alvo ficar unconscious ou isInsideHouse
  duelist.vendettaMission = undefined;
  const avenger = v1Adults[2];
  const target = v2Adults[0];
  ensureTwoClans(world, avenger, target, v1.id, v2.id);
  for (const ag of world.agents) {
    if (ag.id !== avenger.id && ag.id !== target.id && ag.clanId === target.clanId) {
      ag.clanId = null;
    }
  }
  adjustClanRelation(world, avenger.clanId!, target.clanId!, -90, 'blood_feud');
  avenger.isInsideHouse = false;
  avenger.unconscious = false;
  avenger.diplomaticMission = undefined;
  avenger.partyId = null;
  avenger.action = 'wandering';
  avenger.x = target.x = 1200;
  avenger.y = target.y = 1200;
  avenger.hp = avenger.maxHp = 60;
  avenger.needs.hunger = 10;
  target.isInsideHouse = false;
  target.unconscious = false;
  target.diplomaticMission = undefined;
  target.action = 'wandering';

  // Bloqueado enquanto alvo está em partyId
  target.partyId = 'party_busy_target';
  assert.equal(evaluateBloodFeudDuelsDaily(world), 0, 'Não deve disparar duelo contra alvo em partyId');
  // Bloqueado enquanto alvo é Profeta
  target.partyId = null;
  consecrateProphet(target, world.lostGodStatues![1], world);
  assert.equal(evaluateBloodFeudDuelsDaily(world), 0, 'Não deve disparar duelo contra Profeta');

  // Libera target -> duelo dispara, e então alvo entra em casa -> cancela imediatamente
  target.prophet = undefined;
  assert.equal(evaluateBloodFeudDuelsDaily(world), 1, 'Duelo deve disparar com alvo elegível');
  assert.ok(avenger.vendettaMission);
  target.isInsideHouse = true;
  stepVendettaMissions(world, 0.5, createRng(14));
  assert.equal(avenger.vendettaMission, undefined, 'Duelo deve abortar quando alvo entra em casa');

  // Re-dispara duelo e deixa alvo unconscious -> cancela sem vencer/extorquir
  const key = avenger.clanId! < target.clanId! ? `${avenger.clanId}::${target.clanId}` : `${target.clanId}::${avenger.clanId}`;
  world.clanRelations![key].lastFeudDuelDay = -99;
  target.isInsideHouse = false;
  assert.equal(evaluateBloodFeudDuelsDaily(world), 1);
  target.unconscious = true;
  stepVendettaMissions(world, 0.5, createRng(15));
  assert.equal(avenger.vendettaMission, undefined, 'Duelo deve abortar quando alvo cai inconsciente');

  // (d) Encontros no ermo ignoram Profeta, 'praying' e 'partyId'
  let wildX = 320;
  let wildY = 320;
  outer: for (let gx = 200; gx < world.map.width - 200; gx += 400) {
    for (let gy = 200; gy < world.map.height - 200; gy += 400) {
      if (
        !isPointInAnyVillageChunk(world, gx, gy, 20) &&
        !isPointInAnyVillageChunk(world, gx + 35, gy, 20)
      ) {
        wildX = gx;
        wildY = gy;
        break outer;
      }
    }
  }
  for (const ag of world.agents) {
    ag.isInsideHouse = true;
  }
  const wA = avenger;
  const wB = target;
  wA.isInsideHouse = false;
  wB.isInsideHouse = false;
  wA.unconscious = false;
  wB.unconscious = false;
  wA.x = wildX;
  wA.y = wildY;
  wB.x = wildX + 35;
  wB.y = wildY;
  wA.action = 'wandering';
  wB.action = 'wandering';
  wA.partyId = null;
  wB.partyId = null;
  wA.prophet = undefined;
  wB.prophet = undefined;

  // Profeta protegido (limpa consagração anterior em v1 para permitir consagrar wA)
  for (const ag of world.agents) {
    if (ag.villageId === v1.id) ag.prophet = undefined;
  }
  const statueWild = world.lostGodStatues![2] ?? world.lostGodStatues![0];
  statueWild.discoveredByVillageIds = [v1.id];
  const consecratedWild = consecrateProphet(wA, statueWild, world);
  assert.equal(consecratedWild, true, 'wA deve ser consagrado Profeta para validar proteção no ermo');
  assert.equal(stepWildernessWarEncounters(world, 1, createRng(16)), 0, 'Ermo deve ignorar Profeta');
  wA.prophet = undefined;

  // 'praying' protegido
  wA.action = 'praying';
  assert.equal(stepWildernessWarEncounters(world, 1, createRng(17)), 0, 'Ermo deve ignorar agente em praying');
  wA.action = 'wandering';

  // partyId protegido
  wB.partyId = 'party_wild_shield';
  assert.equal(stepWildernessWarEncounters(world, 1, createRng(18)), 0, 'Ermo deve ignorar membro em partyId');
});

test('v0.37.2 (5) [P1-3 + P1-4]: reviveOrHealAgent e captura em jaula limpam downedByAgentId/partyId/missões e morte aciona sucessão da Guilda', () => {
  const world = createWorldState(37206);
  if (world.villages.length < 2) spawnRacialSettlement(world, 'elf');
  const v1 = world.villages[0];
  const v2 = world.villages[1];

  const v1Adults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult' && a.villageId === v1.id
  );
  const v2Adults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult' && a.villageId === v2.id
  );
  assert.ok(v1Adults.length >= 3 && v2Adults.length >= 1);

  const victim = v1Adults[0];
  const formerAttacker = v2Adults[0];
  ensureTwoClans(world, victim, formerAttacker, v1.id, v2.id);

  // (a) Derruba vítima -> Clérigo levanta via reviveOrHealAgent -> downedByAgentId === null -> morte futura não cria blood_feud falso
  enterUnconsciousState(victim, world, formerAttacker.name, 60, formerAttacker.id);
  assert.equal(victim.downedByAgentId, formerAttacker.id);
  const healRes = reviveOrHealAgent(victim, 15);
  assert.equal(healRes.wokeFromUnconscious, true);
  assert.equal(victim.downedByAgentId, null, 'reviveOrHealAgent deve limpar downedByAgentId');

  // Simula morte tardia sem agressor -> não deve creditar blood_feud contra formerAttacker
  victim.alive = false;
  handleAgentLoss(victim, world);
  const key =
    victim.clanId! < formerAttacker.clanId!
      ? `${victim.clanId}::${formerAttacker.clanId}`
      : `${formerAttacker.clanId}::${victim.clanId}`;
  assert.equal(
    world.clanRelations?.[key]?.feudInstigatorAgentId,
    undefined,
    'Morte tardia após cura não pode gerar rixa de sangue falsa contra antigo agressor'
  );

  // (b) Captura em jaula goblin limpa partyId, downedByAgentId, vendettaMission, diplomaticMission e aciona handleGuildPartyMemberLoss
  world.rules = {
    ...(world.rules ?? {}),
    earlyDeathProtection: false,
    captivityEnabled: true,
    goblinsEnabled: true,
  } as WorldState['rules'];
  const captive = v1Adults[1];
  const successor = v1Adults[2];
  successor.guildMember = true;
  captive.guildMember = true;
  captive.isInsideHouse = false;
  captive.unconscious = true;
  captive.hp = 0;
  captive.downedByAgentId = formerAttacker.id;
  captive.partyId = 'gp_cap_test';
  captive.vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: formerAttacker.id,
    targetVillageId: v2.id,
    clanRelationKey: key,
    expiresSec: 50,
    phase: 'traveling',
  };
  captive.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: v2.id,
    expiresSec: 50,
    resolved: false,
    arrived: false,
  };

  world.guildParties = [
    {
      id: 'gp_cap_test',
      name: 'Guarda do Carvalho',
      villageId: v1.id,
      leaderId: captive.id,
      viceLeaderId: successor.id,
      contractorIds: [],
      fame: 5,
      deepestFloorReached: 0,
      deepestFloorByTheme: {},
      status: 'marching',
      activeQuestId: null,
      inDungeonId: null,
      activeDungeonRunId: null,
      history: [],
    },
  ];
  world.adventurerParties = [
    {
      id: 'gp_cap_test',
      leaderId: captive.id,
      villageId: v1.id,
      questId: 'q_cap',
      memberIds: [captive.id, successor.id],
      state: 'executing',
      targetX: captive.x + 100,
      targetY: captive.y,
      startedDay: 1,
      maxDays: 5,
    },
  ];

  const campId = 'gcamp_test_p13';
  const camp = {
    id: campId,
    name: 'Acampamento Teste',
    chunkCol: 0,
    chunkRow: 0,
    biomeTheme: 'beast_plains' as const,
    centerX: captive.x + 120,
    centerY: captive.y,
    bannerId: null,
    food: 10,
    wood: 10,
    plunder: 0,
    foundedDay: 1,
    nextTentNumber: 1,
    state: 'active' as const,
    destroyedDay: null,
    respawnAfterDays: 10,
    lastRaidDay: 0,
    lastSpawnDay: 1,
  };
  world.goblinCamps = [...(world.goblinCamps ?? []), camp];
  const cage = makeTestStructure('cage_p13', 'goblin_cage', captive.x + 120, captive.y, campId, {
    captiveAgentId: null,
  });
  world.structures.push(cage);

  const raider = createGoblinAgent(
    world,
    camp,
    'warrior',
    captive.x + 12,
    captive.y,
    null,
    createRng(21)
  );
  raider.goblinRaidState = 'raiding';
  raider.action = 'raiding';
  world.agents.push(raider);

  resolveAgentVsAgentAttack(raider, captive, world, () => 0.99);
  assert.equal(captive.captiveInStructureId, cage.id, 'Defensor inconsciente deve ser capturado na jaula');
  assert.equal(captive.downedByAgentId, null, 'Captura deve limpar downedByAgentId');
  assert.equal(captive.partyId, null, 'Captura deve limpar partyId');
  assert.equal(captive.vendettaMission, undefined, 'Captura deve limpar vendettaMission');
  assert.equal(captive.diplomaticMission, undefined, 'Captura deve limpar diplomaticMission');
  assert.equal(
    world.adventurerParties[0].memberIds.includes(captive.id),
    false,
    'Cativo deve ser removido da AdventurerParty'
  );
  assert.equal(
    world.guildParties![0].leaderId,
    successor.id,
    'Captura de líder deve acionar sucessão em GuildParty'
  );

  // (c) Morte humano × humano via handleAgentLoss aciona handleGuildPartyMemberLoss mesmo sem callback onHumanKilled
  const thirdMember =
    world.agents.find(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        (a.lifeStage === 'adult' || a.lifeStage === 'elder') &&
        a.villageId === v1.id &&
        a.id !== successor.id &&
        a.id !== captive.id
    ) ??
    world.agents.find(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        a.id !== successor.id &&
        a.id !== captive.id
    )!;
  thirdMember.villageId = v1.id;
  thirdMember.guildMember = true;
  world.guildParties![0].viceLeaderId = thirdMember.id;
  successor.alive = false;
  handleAgentLoss(successor, world);
  assert.equal(
    world.guildParties![0].leaderId,
    thirdMember.id,
    'Morte via handleAgentLoss deve acionar handleGuildPartyMemberLoss automaticamente'
  );
});

test('v0.37.2 (6) [P1-7 + P2-1]: decremento exato 1x de combatCooldown e potionCooldownSec em 3 cenários + após dissolver party', () => {
  const world = createWorldState(37207);
  if (world.villages.length < 2) spawnRacialSettlement(world, 'elf');
  const v1 = world.villages[0];
  const v2 = world.villages[1];

  // Ativa guerra entre v1 e v2 para garantir que stepWildernessWarEncounters rode no loop
  const rel = getOrCreateDiplomaticRelation(world, v1.id, v2.id);
  rel.state = 'war';
  world.monsters = [];
  world.animals = [];

  const v1Adults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult' && a.villageId === v1.id
  );
  assert.ok(v1Adults.length >= 3);
  const [freeAgent, partyAgent, warAgent] = v1Adults;

  // Ponto isolado no ermo fora de vilas para warAgent (garantindo exercício do caminho de guerra)
  let wildX = 320;
  let wildY = 320;
  outer: for (let gx = 200; gx < world.map.width - 200; gx += 400) {
    for (let gy = 200; gy < world.map.height - 200; gy += 400) {
      if (!isPointInAnyVillageChunk(world, gx, gy, 40)) {
        wildX = gx;
        wildY = gy;
        break outer;
      }
    }
  }

  for (const ag of [freeAgent, partyAgent, warAgent]) {
    ag.isInsideHouse = false;
    ag.unconscious = false;
    ag.inDungeonId = null;
    ag.captiveInStructureId = null;
    ag.needs.hunger = 10;
    ag.needs.energy = 90;
    ag.needs.health = 100;
    ag.hp = ag.maxHp;
    ag.combatCooldown = 5.0;
    ag.potionCooldownSec = 10.0;
  }

  // Cenário 1: agente livre fora de missão
  freeAgent.partyId = null;
  freeAgent.diplomaticMission = undefined;
  freeAgent.vendettaMission = undefined;
  freeAgent.x = v1.centerX;
  freeAgent.y = v1.centerY;

  // Cenário 2: agente em AdventurerParty ativa
  const partyId = 'party_cd_test';
  partyAgent.partyId = partyId;
  partyAgent.x = v1.centerX + 50;
  partyAgent.y = v1.centerY;
  world.guildQuests = [
    {
      id: 'q_cd_test',
      kind: 'hunt',
      title: 'Patrulha Teste',
      villageId: v1.id,
      dangerTier: 1,
      targetX: v1.centerX + 900,
      targetY: v1.centerY,
      rewardCoins: 10,
      rewardXp: 10,
      createdDay: 1,
      expiresDay: 20,
      status: 'active',
      assignedPartyId: partyId,
    },
  ];
  world.adventurerParties = [
    {
      id: partyId,
      leaderId: partyAgent.id,
      villageId: v1.id,
      questId: 'q_cd_test',
      memberIds: [partyAgent.id],
      state: 'executing',
      targetX: v1.centerX + 900,
      targetY: v1.centerY,
      startedDay: 1,
      maxDays: 10,
    },
  ];

  // Cenário 3: agente em war_raid durante guerra ativa (com stepWildernessWarEncounters ativo!)
  warAgent.partyId = null;
  warAgent.x = wildX;
  warAgent.y = wildY;
  warAgent.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: v2.id,
    expiresSec: 120,
    resolved: false,
    arrived: false,
  };

  // Executa exatamente N = 20 ticks de 0.05s em speed = 1 (total simDt = 1.0s; > 0.75s dispara stepWildernessWarEncounters)
  world.speed = 1;
  const N = 20;
  const tickDt = 0.05;
  for (let i = 0; i < N; i++) {
    stepWorld(world, tickDt);
  }

  const assertClose = (actual: number | undefined, expected: number, label: string) => {
    assert.ok(
      typeof actual === 'number' && Math.abs(actual - expected) < 1e-5,
      `${label}: esperado ${expected}, obtive ${actual}`
    );
  };

  assertClose(freeAgent.combatCooldown, 4.0, 'freeAgent.combatCooldown (1x exato)');
  assertClose(freeAgent.potionCooldownSec, 9.0, 'freeAgent.potionCooldownSec (1x exato)');
  assertClose(partyAgent.combatCooldown, 4.0, 'partyAgent.combatCooldown (1x exato)');
  assertClose(partyAgent.potionCooldownSec, 9.0, 'partyAgent.potionCooldownSec (1x exato)');
  assertClose(warAgent.combatCooldown, 4.0, 'warAgent.combatCooldown em guerra (1x exato)');
  assertClose(warAgent.potionCooldownSec, 9.0, 'warAgent.potionCooldownSec em guerra (1x exato)');

  // Dissolve a AdventurerParty do partyAgent e confirma que potionCooldownSec continua decrementando fora da party
  partyAgent.partyId = null;
  world.adventurerParties = [];
  for (let i = 0; i < N; i++) {
    stepWorld(world, tickDt);
  }
  assertClose(
    partyAgent.potionCooldownSec,
    8.0,
    'potionCooldownSec deve continuar decrementando 1x após dissolução da AdventurerParty'
  );
});

test('v0.37.2 (7) [P1-6 + P1-8]: Crônica Global bloqueia spam de contratos no mural, classifica marcos divinos e chatter/diálogo usam maior andar visitado', () => {
  const world = makeFourKingdoms(37208);

  // Classificação unitária de eventos guild / divine / profanação
  assert.equal(
    classifyWorldEventMilestone(world, 'guild', 'Mural da Guilda: novo contrato "Caçar Slime"!'),
    false,
    'Abertura automática de contrato no mural não deve ser marco'
  );
  assert.equal(
    classifyWorldEventMilestone(world, 'guild', 'Mural da Guilda: contrato urgente "Resgatar Lia"!'),
    false,
    'Abertura no mural urgente não deve duplicar marco (o evento raid já registra o cativeiro)'
  );
  assert.equal(
    classifyWorldEventMilestone(
      world,
      'guild',
      'Novo contrato do jogador publicado na Guilda: "Caçar Dragão".'
    ),
    true,
    'Contrato publicado pelo jogador deve continuar sendo marco'
  );
  assert.equal(
    classifyWorldEventMilestone(
      world,
      'guild',
      'Contrato "Explorar Cripta" concluído na extração segura (+30 moedas, +40 XP)!'
    ),
    true,
    'Conclusão de contrato deve continuar sendo marco'
  );
  assert.equal(
    classifyWorldEventMilestone(world, 'divine', 'Luz de Cura atuou no Andar 3 da Cripta Amaldiçoada.'),
    true,
    'Eventos divinos devem ser classificados como marco'
  );

  // Simula 4 Reinos com 25 aberturas de contratos no mural + 6 marcos reais (guerras, descoberta, divino, profanação)
  world.events = [];
  const realMilestones = [
    { type: 'settlement' as const, msg: 'Declaração de guerra entre Reino do Norte e Reino do Sul!' },
    { type: 'discovery' as const, msg: 'Exploradores descobriram a Estátua do Deus Perdido!' },
    { type: 'divine' as const, msg: 'Bênção divina iluminou os campos de Vila Alvorada.' },
    { type: 'settlement' as const, msg: 'A Estátua da Luz foi profanada por incursores rivais!' },
    { type: 'settlement' as const, msg: 'O Profeta purificou a Estátua da Luz com prece sagrada.' },
    { type: 'settlement' as const, msg: 'Tratado de paz selou a fronteira entre dois reinos.' },
  ];
  for (const m of realMilestones) {
    pushWorldEvent(world, m.type, m.msg);
  }
  for (let i = 1; i <= 25; i++) {
    pushWorldEvent(world, 'guild', `Mural da Guilda: novo contrato "Caçada #${i}"!`);
  }

  const chapter = buildDeterministicChronicleChapter(world, world.time.year);
  for (const m of realMilestones) {
    assert.ok(
      chapter.highlights.some((h) => h.includes(m.msg.slice(0, 24))),
      `Marco real "${m.msg}" não pode ser expulso do teto anual de 20 por spam de contratos`
    );
  }
  assert.equal(
    chapter.highlights.some((h) => h.includes('Mural da Guilda: novo contrato')),
    false,
    'Aberturas automáticas de contrato no mural não devem ocupar os destaques anuais'
  );

  // [P1-8] Alinhamento de maior andar visitado vs atalho (5/10/15) em chatterService
  world.deepestFloorByTheme = {
    spider_den: 0,
    cursed_crypt: 0,
    volcanic_cavern: 0,
    toxic_pit: 0,
  };
  world.highestVisitedFloorByTheme = {
    spider_den: 0,
    cursed_crypt: 0,
    volcanic_cavern: 0,
    toxic_pit: 0,
  };
  recordDungeonFloorVisited(world, 'cursed_crypt', 3);
  assert.equal(getDungeonHighestVisitedFloor(world, 'cursed_crypt'), 3);
  assert.equal(getDungeonShortcutStartFloor(world, 'cursed_crypt'), 1, 'Andar 3 não libera atalho');
  const chatterCtx = extractChatterSummary(world);
  assert.equal(
    chatterCtx.deepestFloor,
    3,
    'chatterService deve refletir maior andar visitado real (3), não 0 de deepestFloorByTheme'
  );
});
