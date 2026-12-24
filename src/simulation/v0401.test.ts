import test from 'node:test';
import assert from 'node:assert/strict';
import type { Agent, StartingMode, WorldState } from '../types/world';
import { createWorldState } from './engine';
import { createRng } from './mapGenerator';
import {
  handleGuildPartyMemberLoss,
  stepAdventurerParties,
  syncGuildParties,
} from './guild';
import {
  applyHitToUnconsciousAgent,
  enterUnconsciousState,
  isValidHealingAlly,
  stepUnconsciousAgent,
  tryCastClericHealingPrayer,
} from './combat';
import {
  foundGoblinCamp,
  resolveAgentVsAgentAttack,
  updateGoblinCampsDaily,
  updateHumanDefenseVsGoblins,
} from './goblins';
import {
  attemptBanditExtortion,
  foundBanditCamp,
  shouldBanditRetreat,
  stepBanditWorld,
  tryBanditAmbushCaravan,
  updateBanditCampsDaily,
} from './bandits';
import {
  evaluateProphetCouncilClashesDaily,
  runVillageCouncilElection,
} from './council';
import {
  forceDiplomaticState,
  getOrCreateDiplomaticRelation,
  recordSacredGrievanceOnRelation,
  stepInterVillageCaravans,
  updateDiplomacyDaily,
} from './diplomacy';
import {
  consecrateProphet,
  damageOrDestroyFaithShrine,
  ensureLostGodStatuesInWorld,
  overrideVillagePrimaryFaith,
  replaceOrConsecrateProphet,
  startFaithShrineConstruction,
} from './lostGod';
import {
  evaluateBloodFeudDuelsDaily,
  igniteClanBloodFeud,
  stepVendettaMissions,
} from './warfareEthics';
import { foundClan } from './clans';

function makeWorld(seed = 40101, startingMode: StartingMode = 'four_kingdoms'): WorldState {
  const world = createWorldState(seed, undefined, 'classic', {
    mapSize: '7x7',
    startingMode,
  });
  world.divineFaith = 100;
  world.freeFaithMode = false;
  return world;
}

function getLivingAdults(world: WorldState, villageId: string): Agent[] {
  return world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === villageId && a.lifeStage !== 'child'
  );
}

test('v0.40.1 (1): Guilda — TPK real mantém party sob Death Saves sem despertar no campo e 2º inconsciente não desperta remotamente', () => {
  const world = makeWorld(40101, 'single_village');
  const village = world.villages[0];
  world.time.totalDays = 25;

  // Garante > 6 humanos vivos para habilitar inconsciência/Death Saves reais
  const baseAdult = getLivingAdults(world, village.id)[0];
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 9) {
    const idx = world.nextId++;
    world.agents.push({
      ...baseAdult,
      id: `agt_tpk_${idx}`,
      name: `Aventureiro ${idx}`,
      age: 26,
      lifeStage: 'adult',
      hp: baseAdult.maxHp,
      unconscious: false,
      partyId: null,
      x: village.centerX + 30,
      y: village.centerY,
      relationships: {},
      diary: [],
      moodMemories: [],
      acquiredTraits: [],
    });
  }

  const guild = {
    id: `guild_${world.nextId++}`,
    kind: 'adventurer_guild' as const,
    name: 'Guilda dos Aventureiros',
    villageId: village.id,
    x: village.centerX + 80,
    y: village.centerY,
    complete: true,
    buildProgress: 100,
    level: 1 as const,
    targetLevel: 1 as const,
    upgrading: false,
    capacity: 6,
    roofColor: '#7a4b32',
    woodTone: '#8f6340',
    variant: 0,
  };
  world.structures.push(guild);

  const adults = getLivingAdults(world, village.id);
  const [m1, m2] = adults;

  // Cenário A: TPK total (ambos inconscientes em retreating longe da Guilda)
  const partyId = `party_tpk_${world.nextId++}`;
  m1.partyId = partyId;
  m2.partyId = partyId;
  m1.x = guild.x + 900;
  m1.y = guild.y + 400;
  m2.x = guild.x + 920;
  m2.y = guild.y + 410;
  enterUnconsciousState(m1, world, 'goblin');
  enterUnconsciousState(m2, world, 'goblin');

  world.adventurerParties = [
    {
      id: partyId,
      villageId: village.id,
      questId: 'q_tpk',
      memberIds: [m1.id, m2.id],
      leaderId: m1.id,
      state: 'retreating',
      targetX: m1.x,
      targetY: m1.y,
      startedDay: world.time.totalDays,
      maxDays: 4,
    },
  ];
  world.guildQuests = [
    {
      id: 'q_tpk',
      villageId: village.id,
      kind: 'clear_camp',
      title: 'Limpar acampamento',
      dangerTier: 1,
      targetX: m1.x,
      targetY: m1.y,
      rewardCoins: 30,
      rewardXp: 25,
      status: 'active',
      assignedPartyId: partyId,
      createdDay: world.time.totalDays,
      expiresDay: world.time.totalDays + 5,
    },
  ];

  stepAdventurerParties(world, 0.5, createRng(401011));

  assert.equal((world.adventurerParties ?? []).length, 1, 'TPK não deve concluir retorno por vacuidade');
  assert.equal(m1.unconscious, true, 'Membro 1 não pode despertar magicamente no campo');
  assert.equal(m2.unconscious, true, 'Membro 2 não pode despertar magicamente no campo');

  // Cenário B: 1 carregador consciente + 2 caídos (1 carregado perto da Guilda, 2º longe no campo)
  const [carrier, fallen1, fallen2] = [adults[2], adults[3], adults[4]];
  const party2Id = `party_two_${world.nextId++}`;
  carrier.partyId = party2Id;
  fallen1.partyId = party2Id;
  fallen2.partyId = party2Id;
  carrier.unconscious = false;
  carrier.hp = carrier.maxHp;
  carrier.x = guild.x + 12;
  carrier.y = guild.y + 10;
  fallen1.x = guild.x + 18;
  fallen1.y = guild.y + 12;
  fallen2.x = guild.x + 880;
  fallen2.y = guild.y + 320;
  enterUnconsciousState(fallen1, world, 'wolf');
  enterUnconsciousState(fallen2, world, 'wolf');

  world.adventurerParties = [
    {
      id: party2Id,
      villageId: village.id,
      questId: 'q_two',
      memberIds: [carrier.id, fallen1.id, fallen2.id],
      leaderId: carrier.id,
      state: 'returning',
      targetX: fallen2.x,
      targetY: fallen2.y,
      startedDay: world.time.totalDays,
      maxDays: 4,
      carryingUnconsciousId: fallen1.id,
    },
  ];

  stepAdventurerParties(world, 0.25, createRng(401012));

  assert.equal((world.adventurerParties ?? []).length, 0, 'Party com carregador na Guilda conclui retorno');
  assert.equal(fallen1.unconscious, false, '1º caído trazido à Guilda desperta');
  assert.equal(fallen2.unconscious, true, '2º caído distante NÃO pode despertar remotamente');
  assert.equal(fallen2.partyId, null, '2º caído distante tem partyId limpo sem ficar órfão');
});

test('v0.40.1 (2): Guilda — sem líder duplicado entre 2 equipes e extinção de acampamento goblin encerra rescue_captive sem fracasso', () => {
  const world = makeWorld(40102, 'single_village');
  const village = world.villages[0];
  const base = getLivingAdults(world, village.id)[0];
  while (getLivingAdults(world, village.id).length < 6) {
    const idx = world.nextId++;
    world.agents.push({
      ...base,
      id: `agt_g_${idx}`,
      name: `Guardiao ${idx}`,
      age: 28,
      lifeStage: 'adult',
      guildMember: true,
      guildRank: 'Prata',
      hp: base.maxHp,
      relationships: {},
      diary: [],
      moodMemories: [],
      acquiredTraits: [],
    });
  }
  const pool = getLivingAdults(world, village.id);
  for (const a of pool) {
    a.guildMember = true;
    a.guildRank = 'Prata';
  }
  const [a0, a1, a2, a3] = pool;
  world.guildParties = [
    {
      id: 'gp_1',
      villageId: village.id,
      name: 'Bando A',
      fame: 10,
      history: [],
      leaderId: a0.id,
      viceLeaderId: null,
      contractorIds: [],
      activeQuestId: null,
      status: 'idle',
      questsCompleted: 1,
      questsFailed: 0,
    },
    {
      id: 'gp_2',
      villageId: village.id,
      name: 'Bando B',
      fame: 10,
      history: [],
      leaderId: a1.id,
      viceLeaderId: a2.id,
      contractorIds: [],
      activeQuestId: null,
      status: 'idle',
      questsCompleted: 0,
      questsFailed: 0,
    },
  ];

  // Mata líder do Bando A (sem vice): sucessão NÃO pode promover a1 ou a2 que já lideram o Bando B
  a0.alive = false;
  handleGuildPartyMemberLoss(world, a0.id);
  syncGuildParties(world);

  const gp1 = (world.guildParties ?? []).find((p) => p.id === 'gp_1')!;
  const gp2 = (world.guildParties ?? []).find((p) => p.id === 'gp_2')!;
  assert.ok(gp1.leaderId !== gp2.leaderId, 'Duas equipes não podem compartilhar o mesmo líder');
  assert.ok(gp1.leaderId !== gp2.viceLeaderId, 'Líder promovido não pode ser vice de outra equipe');
  assert.equal(gp1.leaderId, a3.id, 'Sucessão deve escolher membro livre (a3)');

  // Extinção de acampamento goblin com cativo fecha rescue_captive sem contar questsFailed
  const camp = foundGoblinCamp(world, createRng(401021));
  assert.ok(camp);
  const cage = world.structures.find((s) => s.kind === 'goblin_cage' && s.villageId === camp!.id)!;
  assert.ok(cage);
  const captive = pool[4];
  captive.captiveInStructureId = cage.id;
  captive.action = 'captive';
  cage.captiveAgentId = captive.id;

  const rescuePartyId = gp2.id;
  const rescueQuestId = `q_res_${world.nextId++}`;
  gp2.activeQuestId = rescueQuestId;
  gp2.status = 'marching';
  world.guildQuests = [
    {
      id: rescueQuestId,
      villageId: village.id,
      kind: 'rescue_captive',
      title: `Resgatar ${captive.name}`,
      dangerTier: 1,
      targetX: cage.x,
      targetY: cage.y,
      targetId: cage.id,
      captiveAgentId: captive.id,
      targetCampId: camp!.id,
      rewardCoins: 40,
      rewardXp: 35,
      status: 'active',
      assignedPartyId: rescuePartyId,
      createdDay: world.time.totalDays,
      expiresDay: world.time.totalDays + 5,
    },
  ];
  world.adventurerParties = [
    {
      id: rescuePartyId,
      villageId: village.id,
      questId: rescueQuestId,
      memberIds: [a1.id],
      leaderId: a1.id,
      state: 'departing',
      targetX: cage.x,
      targetY: cage.y,
      startedDay: world.time.totalDays,
      maxDays: 4,
    },
  ];

  // Mata todos os goblins do acampamento e roda atualização diária
  for (const g of world.agents) {
    if (g.species === 'goblin' && g.goblinCampId === camp!.id) {
      g.alive = false;
    }
  }
  const failsBefore = gp2.questsFailed ?? 0;
  updateGoblinCampsDaily(world, createRng(401022));

  assert.equal(camp!.state, 'destroyed');
  assert.equal(captive.captiveInStructureId, null, 'Cativo deve ser libertado na extinção do acampamento');
  assert.equal(world.guildQuests![0].status, 'completed', 'Contrato rescue_captive deve encerrar sem falha');
  assert.equal(gp2.questsFailed ?? 0, failsBefore, 'Não pode contabilizar fracasso quando o cativo já foi salvo');
  assert.equal(world.adventurerParties![0].state, 'returning', 'Grupo deve retornar normalmente');
});

test('v0.40.1 (3): Combate — golpe em inconsciente estabilizado limpa deathSaves.stable e retoma Death Saves', () => {
  const world = makeWorld(40103, 'single_village');
  const victim = getLivingAdults(world, world.villages[0].id)[0];

  enterUnconsciousState(victim, world, 'goblin');
  assert.ok(victim.deathSaves);
  victim.deathSaves!.stable = true;
  victim.deathSaves!.successes = 3;
  victim.deathSaves!.failures = 0;

  const died = applyHitToUnconsciousAgent(victim, false, world);
  assert.equal(died, false);
  assert.equal(victim.alive, true);
  assert.equal(victim.deathSaves!.failures, 1);
  assert.equal(victim.deathSaves!.stable, false, 'Golpe direto deve desfazer estabilização');
  assert.equal(victim.deathSaves!.successes, 0, 'Sucessos anteriores de estabilização devem zerar');

  // Avança o timer de Death Save: deve rolar novamente em vez de ficar congelado como estável
  victim.deathSaves!.rollTimer = 0.05;
  const stepRes = stepUnconsciousAgent(victim, 0.2, world, () => 0.1); // rolagem baixa -> falha
  assert.equal(stepRes, 'none');
  assert.equal(victim.deathSaves!.failures, 2, 'Death Save deve voltar a rolar normalmente após perder estabilização');
});

test('v0.40.1 (4): Combate — flankingAllies padrão sameFactionOnly=true exclui rival, defensor, cativo e agente em masmorra', () => {
  const world = makeWorld(40104, 'four_kingdoms');
  const vA = world.villages[0];
  const vB = world.villages[1];
  forceDiplomaticState(world, vA.id, vB.id, 'war');

  const attacker = getLivingAdults(world, vA.id)[0];
  const defender = getLivingAdults(world, vB.id)[0];
  const rivalBystander = getLivingAdults(world, vB.id)[1];
  const allyCaptive = getLivingAdults(world, vA.id)[1];
  const allyInDungeon = getLivingAdults(world, vA.id)[2];

  // Posiciona todos colados ao defensor
  defender.x = 2000;
  defender.y = 2000;
  attacker.x = 2020;
  attacker.y = 2000;
  rivalBystander.x = 1990;
  rivalBystander.y = 2000;
  allyCaptive.x = 2000;
  allyCaptive.y = 2015;
  allyCaptive.captiveInStructureId = 'cage_test';
  allyInDungeon.x = 2000;
  allyInDungeon.y = 1985;
  allyInDungeon.inDungeonId = 'dung_test';

  // Afasta qualquer outro agente vivo
  for (const a of world.agents) {
    if (![attacker.id, defender.id, rivalBystander.id, allyCaptive.id, allyInDungeon.id].includes(a.id)) {
      a.x = 500;
      a.y = 500;
    }
  }

  // Sem vantagem: 1ª rolagem 0.05 (nat 2 -> erro certo). Com vantagem (2d20): 2ª rolagem 0.96 (nat 20 -> acerto crítico garantido).
  let callIdx = 0;
  const seq = [0.05, 0.96, 0.5, 0.5, 0.5];
  const rng = () => seq[callIdx++ % seq.length];

  attacker.combatCooldown = 0;
  defender.hp = 80;
  defender.maxHp = 80;
  const resNoFlank = resolveAgentVsAgentAttack(attacker, defender, world, rng);
  assert.equal(resNoFlank.hit, false, 'Rival, cativo e agente em masmorra não podem conceder flanqueamento (2d20)');

  // Liberta allyCaptive para virar aliado válido da mesma facção -> ativa vantagem 2d20 -> pega nat 20 e acerta
  allyCaptive.captiveInStructureId = null;
  callIdx = 0;
  attacker.combatCooldown = 0;
  const resWithFlank = resolveAgentVsAgentAttack(attacker, defender, world, rng);
  assert.equal(resWithFlank.hit, true, 'Aliado livre da mesma facção deve conceder flanqueamento (2d20)');
});

test('v0.40.1 (5): Combate & Cura — fervor +1/+1 da Guerra Santa na defesa local humano×humano e bloqueio de cura em inimigo/cativo/masmorra', () => {
  const world = makeWorld(40105, 'four_kingdoms');
  const vA = world.villages[0];
  const vB = world.villages[1];
  forceDiplomaticState(world, vA.id, vB.id, 'war', { holyWar: true });

  const defender = getLivingAdults(world, vA.id)[0];
  const invader = getLivingAdults(world, vB.id)[0];
  const cleric = getLivingAdults(world, vA.id)[1];
  const captiveAlly = getLivingAdults(world, vA.id)[2];

  // Valida isValidHealingAlly e tryCastClericHealingPrayer
  assert.equal(isValidHealingAlly(cleric, invader, world), false, 'Não pode curar inimigo de vila em guerra');
  captiveAlly.captiveInStructureId = 'cage_99';
  assert.equal(isValidHealingAlly(cleric, captiveAlly, world), false, 'Não pode curar cativo');
  captiveAlly.captiveInStructureId = null;
  captiveAlly.inDungeonId = 'dungeon_other';
  assert.equal(isValidHealingAlly(cleric, captiveAlly, world), false, 'Não pode curar agente em outra masmorra');
  captiveAlly.inDungeonId = null;
  assert.equal(isValidHealingAlly(cleric, defender, world), true, 'Aliado livre da mesma vila é curável');

  // Clérigo não cura inimigo mesmo ferido ao lado
  cleric.guildClass = 'Clérigo';
  cleric.healCooldown = 0;
  cleric.x = vA.centerX;
  cleric.y = vA.centerY;
  invader.x = vA.centerX + 20;
  invader.y = vA.centerY;
  invader.hp = 5;
  invader.maxHp = 40;
  // Afasta outros aliados feridos para isolar o teste no invasor
  for (const a of world.agents) {
    if (a.id !== cleric.id && a.id !== invader.id) {
      a.hp = a.maxHp;
      a.x = vA.centerX + 1200;
      a.y = vA.centerY + 1200;
    }
  }
  const healedEnemy = tryCastClericHealingPrayer(cleric, world, createRng(401051));
  assert.equal(healedEnemy, null, 'Clérigo não pode curar invasor inimigo');
  assert.equal(invader.hp, 5);

  // Mobiliza a fé de vA (Profeta vivo) para ativar fervor +1/+1 da Guerra Santa
  ensureLostGodStatuesInWorld(world);
  overrideVillagePrimaryFaith(world, vA, 'light');
  const prophetRes = replaceOrConsecrateProphet(world, vA, 'light', cleric.id);
  assert.equal(prophetRes.ok, true);

  // Defesa local humano×humano em Guerra Santa recebe fervor +1/+1
  defender.x = vA.centerX;
  defender.y = vA.centerY;
  defender.hp = defender.maxHp;
  defender.needs.health = 100;
  defender.personality = 'Corajoso';
  defender.combatCooldown = 0;
  defender.partyId = null;
  defender.diplomaticMission = undefined;
  defender.vendettaMission = undefined;
  defender.stats.vig = 6;

  invader.x = vA.centerX + 22;
  invader.y = vA.centerY;
  invader.hp = 100;
  invader.maxHp = 100;
  invader.needs.health = 100;
  invader.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: vA.id,
    expiresSec: (world.elapsedRealSeconds ?? 0) + 120,
    arrived: true,
  };

  // Afasta outros agentes de vA para isolar o ataque de defender
  for (const a of world.agents) {
    if (a.id !== defender.id && a.id !== invader.id) {
      a.x = vA.centerX + 1200;
      a.y = vA.centerY + 1200;
    }
  }

  // Compara dano causado com Guerra Santa ativa vs guerra comum usando a mesma semente
  const hpBeforeHoly = invader.hp;
  updateHumanDefenseVsGoblins(world, 0.2, () => 0.85);
  const dmgHoly = hpBeforeHoly - invader.hp;

  const rel = getOrCreateDiplomaticRelation(world, vA.id, vB.id);
  rel.holyWar = false;
  invader.hp = 100;
  invader.needs.health = 100;
  defender.combatCooldown = 0;
  defender.x = vA.centerX;
  defender.y = vA.centerY;
  invader.x = vA.centerX + 22;
  invader.y = vA.centerY;
  updateHumanDefenseVsGoblins(world, 0.2, () => 0.85);
  const dmgNormal = 100 - invader.hp;

  assert.ok(dmgHoly > 0, 'Defensor local deve acertar o invasor');
  assert.equal(dmgHoly, dmgNormal + 1, 'Defensor local deve receber +1 de dano de fervor na Guerra Santa');
});

test('v0.40.1 (6): Bandidos — proteção de crianças na extorsão, pedágio da caravana e saída de recuo eterno', () => {
  const world = makeWorld(40106, 'single_village');
  world.time.totalDays = 20;
  const camp = foundBanditCamp(world, createRng(401061));
  assert.ok(camp);
  const bandits = world.agents.filter((a) => a.alive && a.species === 'bandit' && a.banditCampId === camp!.id);
  const bandit = bandits[0];

  // Criança nunca é extorquida nem alvo de fallback sem sessão
  const child = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'child')!;
  assert.ok(child);
  child.coins = 30;
  child.x = camp!.centerX + 35;
  child.y = camp!.centerY;
  bandit.x = child.x + 25;
  bandit.y = child.y;
  bandit.banditState = 'extorting';

  // Afasta todos os adultos
  for (const a of world.agents) {
    if (a.species === 'human' && a.id !== child.id) {
      a.x = camp!.centerX + 1200;
      a.y = camp!.centerY + 1200;
    }
  }

  assert.equal(attemptBanditExtortion(world, bandit, child, camp!), 'fight', 'attemptBanditExtortion recusa cobrar criança');
  assert.equal(child.coins, 30, 'Moedas da criança permanecem intactas');
  stepBanditWorld(world, 0.2, createRng(401062));
  assert.equal(bandit.banditState, 'patrolling', 'Fallback sem sessão ignora criança e retorna a patrolling');
  assert.equal(child.coins, 30);

  // Caravana sem escolta conclui pedágio (paid: true); com escolta entra em combate (paid: false)
  world.merchantCaravan = {
    id: 'car_40106',
    merchantName: 'Bram',
    x: camp!.centerX + 180,
    y: camp!.centerY,
    anchorX: world.villages[0].centerX,
    anchorY: world.villages[0].centerY,
    facing: 1,
    phase: 'arriving',
    arrivedDay: 20,
    departDay: 23,
    coins: 80,
    markupMultiplier: 1.1,
    craftedStock: [],
    materialsOffer: {},
    medicineOffer: 1,
    fogMapOffer: 0,
    travelerAlive: true,
    travelerHp: 36,
    travelerMaxHp: 36,
  };
  const paidRes = tryBanditAmbushCaravan(world, world.merchantCaravan.x, world.merchantCaravan.y);
  assert.ok(paidRes);
  assert.equal(paidRes!.paid, true, 'Caravana sem escolta com moedas deve concluir pagamento');
  assert.equal(world.merchantCaravan.coins, 68);
  assert.equal(paidRes!.bandits[0].banditState, 'retreating');

  // Reativa bandidos e testa caravana com escolta -> combate (paid: false)
  for (const b of bandits) b.banditState = 'patrolling';
  world.merchantCaravan.escortPartyId = 'escort_1';
  const fightRes = tryBanditAmbushCaravan(world, world.merchantCaravan.x, world.merchantCaravan.y);
  assert.ok(fightRes);
  assert.equal(fightRes!.paid, false, 'Caravana com escolta não paga pedágio');
  assert.equal(fightRes!.bandits[0].banditState, 'fighting');

  // Saída do recuo eterno: reduz bando para 2 sobreviventes (initialBandSize=4)
  camp!.initialBandSize = 4;
  for (let i = 2; i < bandits.length; i++) {
    bandits[i].alive = false;
  }
  bandits[0].hp = bandits[0].maxHp;
  bandits[1].hp = bandits[1].maxHp;
  assert.equal(shouldBanditRetreat(world, bandits[0]), true, 'Antes da reorganização diária, 2/4 está em recuo');
  updateBanditCampsDaily(world, createRng(401063));
  assert.equal(camp!.state, 'active');
  assert.equal(camp!.initialBandSize, 2, 'Reorganização diária reajusta baseline para 2 sobreviventes');
  assert.equal(shouldBanditRetreat(world, bandits[0]), false, 'Bando reorganizado sai do recuo eterno');

  // Reduz para 1 sobrevivente -> acampamento sem viabilidade é dissolvido
  bandits[1].alive = false;
  updateBanditCampsDaily(world, createRng(401064));
  assert.equal(camp!.state, 'destroyed', 'Acampamento com 1 sobrevivente sem reforço deve dissolver');
});

test('v0.40.1 (7): Política & Religião — encadeamento real evaluateProphetCouncilClashesDaily → updateDiplomacyDaily no mesmo dia', () => {
  const world = makeWorld(40107, 'four_kingdoms');
  ensureLostGodStatuesInWorld(world);
  const vA = world.villages[0];
  const vB = world.villages[1];

  world.time.totalDays = 40;
  world.time.year = 3;
  world.time.season = 'Verão';

  overrideVillagePrimaryFaith(world, vA, 'light');
  overrideVillagePrimaryFaith(world, vB, 'shadow');
  replaceOrConsecrateProphet(world, vA, 'light');
  replaceOrConsecrateProphet(world, vB, 'shadow');

  // Garante clã/adultos suficientes para formar o Conselho em vA
  const nonProphetA = getLivingAdults(world, vA.id).find((a) => !a.prophet);
  assert.ok(nonProphetA);
  foundClan(nonProphetA!, world, createRng(401071), { reason: 'renown' });
  const elected = runVillageCouncilElection(world, vA);
  assert.ok(elected && vA.council?.chiefAgentId, 'vA deve ter Conselho com Chefe ativo');

  // Simula choque recente dentro do cooldown de 5–7 dias: incidente sagrado pendente DEVE furar cooldown
  vA.council!.lastFaithClashDay = world.time.totalDays - 1;
  vA.council!.rulingFocus = 'trade';

  const rel = getOrCreateDiplomaticRelation(world, vA.id, vB.id);
  rel.state = 'war';
  rel.holyWar = false;
  rel.trust = -70;
  rel.truceUntilDay = 0;

  recordSacredGrievanceOnRelation(rel, vA.id, 'desecration', world.time.totalDays);
  assert.equal(rel.pendingSacredCouncilReview, true);
  assert.equal(rel.pendingSacredReason, 'desecration');
  assert.equal(rel.pendingSacredVillageId, vA.id);

  // Passo 1 do tick diário: Conselho revisa o incidente sagrado furando cooldown, mas PRESERVA pendingSacredReason/VillageId
  evaluateProphetCouncilClashesDaily(world);
  assert.ok(!rel.pendingSacredCouncilReview, 'Flag de revisão do Conselho foi consumida');
  assert.equal(rel.pendingSacredReason, 'desecration', 'Motivo sagrado deve ser preservado para updateDiplomacyDaily');
  assert.equal(rel.pendingSacredVillageId, vA.id, 'Vila ofendida deve ser preservada para updateDiplomacyDaily');
  assert.equal(vA.council?.lastFaithClashDay, world.time.totalDays, 'Incidente sagrado furou o cooldown rotineiro');

  // Passo 2 do tick diário no mesmo dia: Diplomacia lê pendingSacredReason e proclama Guerra Santa no mesmo dia
  updateDiplomacyDaily(world);
  assert.equal(rel.state, 'war');
  assert.equal(rel.holyWar, true, 'Guerra deve escalar para Guerra Santa no mesmo dia');
  assert.equal(rel.holyWarReason, 'desecration');
  assert.equal(rel.pendingSacredReason, undefined, 'pendingSacredReason deve ser limpo após proclamar Guerra Santa');
  assert.equal(rel.pendingSacredVillageId, undefined, 'pendingSacredVillageId deve ser limpo após proclamar Guerra Santa');
});

test('v0.40.1 (8): Profeta & Santuário — ex-Profetas não duplicam atributos, validação prévia sem vazar fé, Conselho informal e santuário a 0%', () => {
  const world = makeWorld(40108, 'four_kingdoms');
  ensureLostGodStatuesInWorld(world);
  const vA = world.villages[0];
  const adults = getLivingAdults(world, vA.id);
  const [candA, candB] = adults;

  // 1) Validação prévia: sem candidato elegível, não revela estátua nem ancora primaryFaith
  for (const a of adults) a.inDungeonId = 'dung_lock';
  vA.primaryFaith = undefined;
  const statue = (world.lostGodStatues ?? []).find((s) => s.aspect === 'flame')!;
  statue.discoveredByVillageIds = statue.discoveredByVillageIds.filter((id) => id !== vA.id);
  const failRes = replaceOrConsecrateProphet(world, vA, 'flame');
  assert.equal(failRes.ok, false);
  assert.equal(vA.primaryFaith, undefined, 'Sem candidato elegível não pode ancorar primaryFaith');
  assert.equal(statue.discoveredByVillageIds.includes(vA.id), false, 'Sem candidato elegível não pode revelar estátua');
  for (const a of adults) a.inDungeonId = null;

  // 2) Alternância A -> B -> A não duplica bônus de atributos
  candA.stats.cor = 5;
  candA.stats.ast = 5;
  candA.stats.vig = 5;
  candA.stats.agi = 5;

  const r1 = replaceOrConsecrateProphet(world, vA, 'light', candA.id);
  assert.equal(r1.ok, true);
  assert.equal(candA.prophetStatsGranted, true);
  const statsAfterFirst = { ...candA.stats };

  const r2 = replaceOrConsecrateProphet(world, vA, 'light', candB.id);
  assert.equal(r2.ok, true);
  const r3 = replaceOrConsecrateProphet(world, vA, 'light', candA.id);
  assert.equal(r3.ok, true);
  assert.deepEqual(candA.stats, statsAfterFirst, 'Alternar ex-Profeta não pode duplicar bônus de atributos');

  // 3) Consagrar Chefe de Conselho informal (chiefClanId === null) dispara sucessão imediata
  const vB = world.villages[1];
  const adultsB = getLivingAdults(world, vB.id);
  const informalChief = adultsB[0];
  vB.council = {
    chiefClanId: null,
    chiefAgentId: informalChief.id,
    marshalAgentId: adultsB[1]?.id ?? null,
    treasurerAgentId: adultsB[2]?.id ?? null,
    rulingFocus: 'balanced',
    nextElectionYear: 3,
  };
  informalChief.councilRole = 'chief';
  const natureStatue = (world.lostGodStatues ?? []).find((s) => s.aspect === 'nature')!;
  consecrateProphet(informalChief, natureStatue, world);
  assert.notEqual(vB.council!.chiefAgentId, informalChief.id, 'Novo Profeta deixa de ser Chefe');
  assert.ok(vB.council!.chiefAgentId !== null, 'Sucessão imediata deve preencher vaga de Chefe em Conselho informal');

  // 4) Dano em santuário a 0% ou 10% nunca aumenta buildProgress
  const shrine = startFaithShrineConstruction(world, vA, createRng(401081), { force: true });
  assert.ok(shrine, 'Deve iniciar santuário da fé');
  shrine!.complete = false;
  shrine!.buildProgress = 0;
  damageOrDestroyFaithShrine(world, vA, 'damage');
  assert.equal(shrine!.buildProgress, 0, 'Dano em santuário a 0% jamais pode elevar buildProgress');

  shrine!.buildProgress = 10;
  damageOrDestroyFaithShrine(world, vA, 'damage');
  assert.ok(shrine!.buildProgress <= 10, 'Dano em santuário a 10% jamais pode aumentar buildProgress');
});

test('v0.40.1 (9): Diplomacia & Duelos — guerra bloqueia caravana inter-vilas, preserva trégua e bênção de duelo afeta só 1 lado', () => {
  const world = makeWorld(40109, 'four_kingdoms');
  ensureLostGodStatuesInWorld(world);
  const vA = world.villages[0];
  const vB = world.villages[1];

  // 1) Caravana inter-vilas é cancelada ao declarar guerra e não entrega carga nem +4 trust
  const rel = getOrCreateDiplomaticRelation(world, vA.id, vB.id);
  rel.state = 'trade_pact';
  rel.trust = 25;
  const foodBefore = vB.food;
  world.interVillageCaravans = [
    {
      id: 'ivc_test_1',
      fromVillageId: vA.id,
      toVillageId: vB.id,
      x: vB.centerX + 10,
      y: vB.centerY,
      progress: 0.99,
      cargoKind: 'food',
      returning: false,
      startedDay: world.time.totalDays,
    },
  ];

  forceDiplomaticState(world, vA.id, vB.id, 'war');
  assert.equal(world.interVillageCaravans![0].returning, true, 'Declaração de guerra deve retornar caravana do par');

  // Mesmo se forçada de volta a ida na porta da vila inimiga (progress=0.95), stepInterVillageCaravans não entrega carga nem +4 trust
  const trustAtWar = rel.trust;
  world.interVillageCaravans![0].returning = false;
  world.interVillageCaravans![0].progress = 0.95;
  world.interVillageCaravans![0].x = vB.centerX + 5;
  world.interVillageCaravans![0].y = vB.centerY;
  stepInterVillageCaravans(world, 0.2);
  assert.equal(world.interVillageCaravans![0].returning, true, 'Caravana em guerra é revertida antes da entrega');
  assert.equal(vB.food, foodBefore, 'Carga não pode ser entregue em guerra');
  assert.equal(rel.trust, trustAtWar, 'Caravana em guerra não pode somar +4 trust');

  // 2) forceDiplomaticState(..., 'neutral') sem truceDays preserva truceUntilDay existente
  world.time.totalDays = 20;
  rel.state = 'trade_pact';
  rel.truceUntilDay = 35;
  forceDiplomaticState(world, vA.id, vB.id, 'neutral');
  assert.equal(rel.truceUntilDay, 35, 'Trégua existente deve ser preservada quando truceDays não é informado');

  // 3) igniteClanBloodFeud rejeita clãs fora do escopo da vila
  const adultsA = getLivingAdults(world, vA.id);
  const adultsB = getLivingAdults(world, vB.id);
  const clanA1 = foundClan(adultsA[0], world, createRng(401091), { reason: 'renown' });
  const clanB1 = foundClan(adultsB[0], world, createRng(401092), { reason: 'renown' });
  assert.ok(clanA1 && clanB1);
  const badFeud = igniteClanBloodFeud(world, { villageId: vA.id, clanAId: clanA1!.id, clanBId: clanB1!.id });
  assert.equal(badFeud.ok, false, 'igniteClanBloodFeud deve rejeitar clã explícito de outra vila');

  // 4) Bênção de duelo de vingança (blessedAgentId) aplica +2/+2 só ao duelista abençoado e reserva alvo
  const [duelist1, duelist2, duelist3] = adultsA;
  duelist1.x = vA.centerX;
  duelist1.y = vA.centerY;
  duelist2.x = vA.centerX + 20;
  duelist2.y = vA.centerY;
  duelist1.hp = 80;
  duelist1.maxHp = 80;
  duelist2.hp = 80;
  duelist2.maxHp = 80;
  duelist1.combatCooldown = 0;
  duelist2.combatCooldown = 0;
  duelist1.stats = { vig: 6, agi: 5, ast: 5, cor: 5 };
  duelist2.stats = { vig: 6, agi: 5, ast: 5, cor: 5 };
  duelist1.vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: duelist2.id,
    targetVillageId: vA.id,
    expiresSec: (world.elapsedRealSeconds ?? 0) + 120,
    phase: 'dueling',
    blessedByAspect: 'flame',
    blessedAgentId: duelist1.id,
  };

  // Reserva de alvo: outro duelo no mesmo dia não pode mirar duelist2
  if (duelist3 && clanA1) {
    const clanA2 = foundClan(duelist3, world, createRng(401093), { reason: 'renown' });
    if (clanA2) {
      duelist2.clanId = clanA2.id;
      duelist3.clanId = clanA1.id;
      const key = [clanA1.id, clanA2.id].sort().join('|');
      world.clanRelations = {
        ...world.clanRelations,
        [key]: { score: -90, lastDay: world.time.totalDays },
      };
      evaluateBloodFeudDuelsDaily(world);
      const duelingTarget2 = world.agents.filter((a) => a.vendettaMission?.targetAgentId === duelist2.id);
      assert.equal(duelingTarget2.length, 1, 'Alvo já em duelo não pode receber 2º duelo simultâneo');
    }
  }

  // Compara dano determinístico isolando cada turno (evita deslocamento do stream duelRng entre acerto/erro):
  // (a) bênção em duelist1 -> duelist1 causa +2 de dano; duelist2 NÃO recebe +2
  // (b) sem bênção -> duelist1 perde os +2; duelist2 mantém exatamente o mesmo dano
  const runIsolatedStrike = (attackerSlot: 1 | 2, blessed: boolean): number => {
    duelist1.hp = 80;
    duelist1.maxHp = 80;
    duelist1.needs.health = 100;
    duelist2.hp = 80;
    duelist2.maxHp = 80;
    duelist2.needs.health = 100;
    duelist1.stats = { vig: 10, agi: 4, ast: 4, cor: 4 };
    duelist2.stats = { vig: 10, agi: 4, ast: 4, cor: 4 };
    duelist1.equipment = { weaponKind: 'spear', weaponTier: 'wood', armorTier: 'none', hasShield: false, specialItem: null };
    duelist2.equipment = { weaponKind: 'spear', weaponTier: 'wood', armorTier: 'none', hasShield: false, specialItem: null };
    duelist1.x = vA.centerX;
    duelist1.y = vA.centerY;
    duelist2.x = vA.centerX + 20;
    duelist2.y = vA.centerY;
    duelist1.vendettaMission = {
      kind: 'duel_challenge',
      targetAgentId: duelist2.id,
      targetVillageId: vA.id,
      expiresSec: 42,
      phase: 'dueling',
      blessedByAspect: blessed ? 'flame' : undefined,
      blessedAgentId: blessed ? duelist1.id : undefined,
    };
    let totalDmg = 0;
    for (let step = 0; step < 5; step++) {
      duelist1.combatCooldown = attackerSlot === 1 ? 0 : 99;
      duelist2.combatCooldown = attackerSlot === 2 ? 0 : 99;
      const before = attackerSlot === 1 ? duelist2.hp : duelist1.hp;
      stepVendettaMissions(world, 1.0, createRng(401099));
      const after = attackerSlot === 1 ? duelist2.hp : duelist1.hp;
      totalDmg += before - after;
    }
    return totalDmg;
  };

  const d1Blessed = runIsolatedStrike(1, true);
  const d1Unblessed = runIsolatedStrike(1, false);
  const d2WhenD1Blessed = runIsolatedStrike(2, true);
  const d2WhenNoneBlessed = runIsolatedStrike(2, false);
  assert.ok(d1Blessed > d1Unblessed, 'Duelista abençoado deve causar mais dano com a bênção +2/+2');
  assert.equal(
    d2WhenD1Blessed,
    d2WhenNoneBlessed,
    'Duelista NÃO abençoado não pode receber o bônus +2/+2 da bênção unilateral'
  );
});
