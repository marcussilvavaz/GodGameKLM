import test from 'node:test';
import assert from 'node:assert/strict';
import type { AdventurerParty, Agent, Structure, WorldState } from '../types/world';
import { createWorldState, stepWorld } from './engine';
import { createRng } from './mapGenerator';
import { enterUnconsciousState } from './combat';
import {
  clearOrphanPartyIds,
  detachAgentFromParty,
  shouldPartyRetreatCollectively,
  stepAdventurerParties,
} from './guild';
import {
  FAITH_SHRINE_MIN_HOUSES,
  FAITH_SHRINE_MIN_POPULATION,
  FAITH_SHRINE_WOOD_COST,
  consecrateProphet,
  ensureLostGodStatuesInWorld,
  getVillageAnchoredFaith,
  getVillageFaithShrine,
  isSacredProphet,
  startFaithShrineConstruction,
  syncVillageDiscoveredStatues,
} from './lostGod';
import {
  FAITH_CLASH_MIN_COOLDOWN_DAYS,
  FAITH_TENSION_ELECTION_PENALTY_PER_STACK,
  MAX_COUNCIL_FAITH_TENSION,
  evaluateClanElectionScore,
  evaluateProphetCouncilClashesDaily,
  handleCouncilSuccessionForVillage,
  runVillageCouncilElection,
} from './council';
import { getVillageFaithAspect } from './warfareEthics';
import { getOrCreateDiplomaticRelation } from './diplomacy';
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

function makeWorldWithGuildAndAdults(seed: number, minAdults = 4): {
  world: WorldState;
  guild: Structure;
  adults: Agent[];
} {
  const world = createWorldState(seed);
  ensureLostGodStatuesInWorld(world);
  const v = world.villages[0];
  let guild = world.structures.find(
    (s) => s.villageId === v.id && s.kind === 'adventurer_guild'
  );
  if (!guild) {
    guild = makeTestStructure(
      `guild_v380_${seed}`,
      'adventurer_guild',
      v.centerX + 80,
      v.centerY,
      v.id,
      { level: 1, targetLevel: 1, name: 'Guilda de Teste' }
    );
    world.structures.push(guild);
  }
  const adults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult' && a.villageId === v.id
  );
  while (adults.length < minAdults) {
    const clone: Agent = {
      ...adults[0],
      id: `ag_v380_extra_${seed}_${adults.length}`,
      name: `Voluntário ${adults.length + 1}`,
      homeId: adults[0].homeId,
      partyId: null,
      unconscious: false,
      relationships: {},
      acquiredTraits: [],
      moodMemories: [],
      diary: [],
    };
    world.agents.push(clone);
    adults.push(clone);
  }
  return { world, guild, adults };
}

function makeSurfaceParty(
  id: string,
  guild: Structure,
  members: Agent[],
  totalDays: number,
  extra?: Partial<AdventurerParty>
): AdventurerParty {
  for (const m of members) {
    m.partyId = id;
    m.inDungeonId = null;
    m.diplomaticMission = undefined;
    m.vendettaMission = undefined;
    m.action = 'exploring';
  }
  return {
    id,
    villageId: guild.villageId,
    leaderId: members[0].id,
    memberIds: members.map((m) => m.id),
    questId: null,
    state: 'returning',
    targetX: guild.x + 260,
    targetY: guild.y,
    startedDay: totalDays,
    maxDays: 4,
    ...extra,
  };
}

function addClanForTest(
  world: WorldState,
  id: string,
  name: string,
  leader: Agent,
  villageId: string
): void {
  world.clans.push({
    id,
    name,
    surname: name,
    founderId: leader.id,
    leaderId: leader.id,
    originClanId: null,
    villageId,
    foundedDay: world.time.totalDays,
    foundedYear: world.time.year,
    extinct: false,
    crest: {
      shield: 'heater',
      pattern: 'solid',
      symbol: 'star',
      primaryColor: '#7A2F2B',
      secondaryColor: '#EAD9B7',
    },
    history: [],
  });
  leader.clanId = id;
}

test('v0.38.0 (1a): retirada coletiva com 1 membro unconscious=true limpa partyId ao retornar', () => {
  const { world, guild, adults } = makeWorldWithGuildAndAdults(38001, 3);
  const [carrier, guard, fallen] = adults;
  carrier.x = guild.x + 20;
  carrier.y = guild.y + 10;
  guard.x = guild.x + 15;
  guard.y = guild.y - 10;
  fallen.x = guild.x + 25;
  fallen.y = guild.y + 5;
  enterUnconsciousState(fallen, world, 'goblin');
  assert.equal(fallen.unconscious, true);

  const party = makeSurfaceParty('party_v380_1a', guild, [carrier, guard, fallen], world.time.totalDays);
  world.adventurerParties = [party];

  const retreatDecision = shouldPartyRetreatCollectively(party, world);
  assert.equal(retreatDecision.retreat, true, 'Deve acionar retirada coletiva quando há caído');

  const rng = createRng(38001);
  stepAdventurerParties(world, 0.5, rng, () => {});

  assert.equal(world.adventurerParties.length, 0, 'Grupo deve se dissolver ao chegar à Guilda');
  assert.equal(carrier.partyId, null);
  assert.equal(guard.partyId, null);
  assert.equal(fallen.partyId, null, 'Membro inconsciente não pode ficar com partyId órfão');
  assert.equal(fallen.unconscious, false, 'Membro caído deve acordar na entrega à Guilda');
});

test('v0.38.0 (1b): clearOrphanPartyIds e detachAgentFromParty limpam agente unconscious=true', () => {
  const { world, guild, adults } = makeWorldWithGuildAndAdults(38002, 2);
  const [leader, downed] = adults;
  enterUnconsciousState(downed, world, 'goblin');
  assert.equal(downed.unconscious, true);

  // Teste direto de detachAgentFromParty em agente inconsciente
  const party = makeSurfaceParty('party_v380_1b', guild, [leader, downed], world.time.totalDays);
  world.adventurerParties = [party];
  detachAgentFromParty(world, downed);
  assert.equal(downed.partyId, null);
  assert.equal(party.memberIds.includes(downed.id), false);

  // Teste direto de clearOrphanPartyIds em agente inconsciente com partyId órfão
  downed.partyId = 'party_fantasma_inexistente';
  const cleared = clearOrphanPartyIds(world);
  assert.equal(cleared, 1);
  assert.equal(downed.partyId, null);
});

test('v0.38.0 (1c): cenário com 2 membros unconscious=true — documenta despertar remoto do 2º caído e zero partyId órfão', () => {
  const { world, guild, adults } = makeWorldWithGuildAndAdults(38003, 4);
  const [carrier, guard, fallen1, fallen2] = adults;

  // Começam longe da Guilda para observar o comportamento real de transporte
  const farX = guild.x + 280;
  const farY = guild.y + 40;
  carrier.x = farX;
  carrier.y = farY;
  guard.x = farX + 10;
  guard.y = farY;
  fallen1.x = farX;
  fallen1.y = farY;
  fallen2.x = farX + 22;
  fallen2.y = farY + 12;

  enterUnconsciousState(fallen1, world, 'goblin');
  enterUnconsciousState(fallen2, world, 'goblin');

  const party = makeSurfaceParty(
    'party_v380_1c',
    guild,
    [carrier, guard, fallen1, fallen2],
    world.time.totalDays
  );
  world.adventurerParties = [party];

  const rng = createRng(38003);
  // 1º tick longe da Guilda: apenas 1 caído (fallen1) é selecionado como carryingUnconsciousId
  stepAdventurerParties(world, 0.25, rng, () => {});
  assert.equal(party.carryingUnconsciousId, fallen1.id, 'IA atual carrega apenas o 1º inconsciente');
  assert.equal(fallen2.x, farX + 22, '2º inconsciente permanece parado no ponto de queda durante a retirada');
  assert.equal(fallen2.y, farY + 12);

  // Move conscientes para junto da Guilda; fallen2 continua fisicamente longe (> 250px)
  carrier.x = guild.x + 12;
  carrier.y = guild.y + 8;
  guard.x = guild.x + 10;
  guard.y = guild.y - 6;
  fallen1.x = carrier.x;
  fallen1.y = carrier.y;
  const distFallen2BeforeReturn = Math.hypot(fallen2.x - guild.x, fallen2.y - guild.y);
  assert.ok(distFallen2BeforeReturn > 200, '2º caído ainda está fisicamente distante da Guilda');

  stepAdventurerParties(world, 0.5, rng, () => {});

  // Comportamento real documentado (v0.38.0 Cut 1):
  // - grupo se dissolve quando os consciousMembers alcançam <= 110px da Guilda
  // - ZERO partyId órfão em todos os 4 membros
  // - fallen2 é despertado remotamente pela rotina de chegada mesmo estando > 200px da Guilda
  assert.equal(world.adventurerParties.length, 0);
  for (const m of [carrier, guard, fallen1, fallen2]) {
    assert.equal(m.partyId, null, `${m.name} não pode ficar com partyId órfão`);
  }
  assert.equal(fallen1.unconscious, false, '1º caído desperta na entrega à Guilda');
  assert.equal(
    fallen2.unconscious,
    false,
    'Comportamento real atual: 2º caído também desperta remotamente ao chegarem os conscientes'
  );
  assert.ok(
    Math.hypot(fallen2.x - guild.x, fallen2.y - guild.y) > 200,
    'Comportamento real atual: 2º caído não é teletransportado para a Guilda ao despertar'
  );
});

test('v0.38.0 (2): primaryFaith impede troca silenciosa de fé e migração legada prioriza Profeta vivo', () => {
  const world = createWorldState(38004);
  ensureLostGodStatuesInWorld(world);
  const v = world.villages[0];
  const shadowStatue = world.lostGodStatues!.find((s) => s.aspect === 'shadow')!;
  const lightStatue = world.lostGodStatues!.find((s) => s.aspect === 'light')!;
  const flameStatue = world.lostGodStatues!.find((s) => s.aspect === 'flame')!;

  // Descobre apenas Sombra primeiro -> ancora primaryFaith = 'shadow'
  shadowStatue.discoveredByVillageIds = [v.id];
  syncVillageDiscoveredStatues(world);
  assert.equal(v.primaryFaith, 'shadow');
  assert.equal(getVillageFaithAspect(world, v.id), 'shadow');

  // Depois descobre Luz (vem antes no catálogo) -> fé ancorada NÃO pode trocar silenciosamente
  lightStatue.discoveredByVillageIds = [v.id, ...lightStatue.discoveredByVillageIds];
  syncVillageDiscoveredStatues(world);
  assert.equal(v.primaryFaith, 'shadow');
  assert.equal(getVillageAnchoredFaith(world, v), 'shadow');
  assert.equal(getVillageFaithAspect(world, v.id), 'shadow');

  // Save legado sem primaryFaith, com discoveredStatues=['light','flame'] e Profeta vivo de 'flame'
  delete v.primaryFaith;
  v.discoveredStatues = ['light', 'flame'];
  const adult = world.agents.find(
    (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult' && a.villageId === v.id
  )!;
  consecrateProphet(adult, flameStatue, world);
  delete v.primaryFaith; // simula save antigo sem o campo

  const saved = serializeWorldSave(world);
  const origRandom = Math.random;
  let randomCalls = 0;
  Math.random = () => {
    randomCalls++;
    return origRandom();
  };
  try {
    const parsed = parseWorldSaveJson(saved.json);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(randomCalls, 0, 'Migração de save legado deve ter zero chamadas a Math.random');
    assert.equal(
      parsed.envelope.world.villages[0].primaryFaith,
      'flame',
      'Sem primaryFaith salvo, deve priorizar o aspecto do Profeta vivo antes da ordem do catálogo'
    );
  } finally {
    Math.random = origRandom;
  }

  // Sem Profeta vivo nem primaryFaith, deve usar discoveredStatues[0]
  adult.alive = false;
  delete v.primaryFaith;
  v.discoveredStatues = ['nature', 'light'];
  const parsed2 = parseWorldSaveJson(serializeWorldSave(world).json);
  assert.equal(parsed2.ok, true);
  if (!parsed2.ok) return;
  assert.equal(parsed2.envelope.world.villages[0].primaryFaith, 'nature');
});

test('v0.38.0 (3): separação de poderes exclui Profeta do Conselho, vaga cargo ao consagrar e tolera vila mínima', () => {
  const { world, adults } = makeWorldWithGuildAndAdults(38005, 4);
  const v = world.villages[0];
  const statue = world.lostGodStatues![0];
  const [a1, a2, a3, a4] = adults;
  addClanForTest(world, 'clan_sep_1', 'Alvorada', a1, v.id);
  a2.clanId = 'clan_sep_1';
  a3.clanId = 'clan_sep_1';
  a4.clanId = 'clan_sep_1';

  const council = runVillageCouncilElection(world, v);
  assert.ok(council?.chiefAgentId);
  const sittingChief = world.agents.find((a) => a.id === council!.chiefAgentId)!;

  // Consagrar o Chefe em exercício deve vagar imediatamente o assento dele
  assert.equal(consecrateProphet(sittingChief, statue, world), true);
  assert.equal(isSacredProphet(sittingChief), true);
  assert.equal(sittingChief.councilRole ?? null, null);
  assert.notEqual(v.council?.chiefAgentId, sittingChief.id);

  // Sucessão preenche com adulto não-Profeta
  handleCouncilSuccessionForVillage(world, v);
  assert.ok(v.council?.chiefAgentId);
  assert.notEqual(v.council?.chiefAgentId, sittingChief.id);

  // Nova eleição nunca coloca Profeta em nenhum dos 3 assentos
  const nextCouncil = runVillageCouncilElection(world, v)!;
  assert.notEqual(nextCouncil.chiefAgentId, sittingChief.id);
  assert.notEqual(nextCouncil.marshalAgentId, sittingChief.id);
  assert.notEqual(nextCouncil.treasurerAgentId, sittingChief.id);

  // Vila mínima com apenas 1 adulto que é Profeta: sem crash, sem loop, retorno null
  for (const ag of world.agents) {
    if (ag.villageId === v.id && ag.id !== sittingChief.id) {
      ag.alive = false;
    }
  }
  const tinyElection = runVillageCouncilElection(world, v);
  assert.equal(tinyElection, null);
});

test('v0.38.0 (4): faith_shrine respeita custo/unicidade, preenche shrineAspect e usa action=praying', () => {
  const { world, adults } = makeWorldWithGuildAndAdults(38006, FAITH_SHRINE_MIN_POPULATION);
  const v = world.villages[0];
  const natureStatue = world.lostGodStatues!.find((s) => s.aspect === 'nature')!;
  natureStatue.discoveredByVillageIds = [v.id];
  syncVillageDiscoveredStatues(world);
  assert.equal(v.primaryFaith, 'nature');

  // Garante pré-requisitos de estrutura/recursos
  v.wood = FAITH_SHRINE_WOOD_COST - 1;
  const rng = createRng(38006);
  assert.equal(
    startFaithShrineConstruction(world, v, rng),
    null,
    'Sem madeira suficiente não inicia santuário'
  );

  // Checa constantes de portão
  assert.equal(FAITH_SHRINE_WOOD_COST, 14);
  assert.equal(FAITH_SHRINE_MIN_POPULATION, 7);
  assert.equal(FAITH_SHRINE_MIN_HOUSES, 2);

  v.wood = 40;
  const shrine = startFaithShrineConstruction(world, v, rng);
  assert.ok(shrine, 'Deve iniciar construção do faith_shrine com madeira suficiente');
  assert.equal(shrine!.kind, 'faith_shrine');
  assert.equal(shrine!.shrineAspect, 'nature');
  assert.equal(v.wood, 26);

  // Unicidade: máximo 1 por vila
  assert.equal(startFaithShrineConstruction(world, v, rng), null);
  assert.equal(getVillageFaithShrine(world, v.id, false)?.id, shrine!.id);

  // Conclui santuário e verifica oração segura usando action='praying'
  shrine!.complete = true;
  shrine!.buildProgress = 100;
  world.divineFaith = 50;
  const worshipper = adults[0];
  worshipper.x = shrine!.x - 20;
  worshipper.y = shrine!.y + 20;
  worshipper.action = 'praying';
  worshipper.targetId = shrine!.id;
  worshipper.targetPos = { x: shrine!.x - 26, y: shrine!.y + 22 };
  worshipper.actionTimer = 0.05;
  worshipper.actionProgress = 0;

  stepWorld(world, 0.25);

  assert.ok(
    (worshipper.moodMemories ?? []).some((m) => m.label === 'Serenidade no Santuário'),
    'Rezar no santuário deve registrar memória de serenidade (+4)'
  );
  assert.ok((world.divineFaith ?? 0) >= 51, 'Oração no santuário deve somar fé divina');
});

test('v0.38.0 (5): choques Profeta×Conselho respeitam trava guerra/inverno, cooldown, zero RNG global e penalidade eleitoral', () => {
  const { world, adults } = makeWorldWithGuildAndAdults(38007, 5);
  const v = world.villages[0];
  const flameStatue = world.lostGodStatues!.find((s) => s.aspect === 'flame')!;
  const [chief, prophet, disc1, disc2, otherLeader] = adults;

  addClanForTest(world, 'clan_ruling', 'Ferro', chief, v.id);
  addClanForTest(world, 'clan_other', 'Vento', otherLeader, v.id);
  disc1.acquiredTraits.push('Devoto');
  disc2.relationships[prophet.id] = { targetId: prophet.id, affinity: 50, relation: 'friend' };

  consecrateProphet(prophet, flameStatue, world);
  v.food = 100;
  v.council = {
    chiefAgentId: chief.id,
    marshalAgentId: null,
    treasurerAgentId: null,
    chiefClanId: 'clan_ruling',
    nextElectionYear: 3,
    rulingFocus: 'defense',
  };

  // Trava dura: inverno + defesa nunca gera choque
  world.time.season = 'Inverno';
  assert.equal(evaluateProphetCouncilClashesDaily(world).length, 0);

  // Trava dura: guerra ativa + defesa nunca gera choque
  world.time.season = 'Verão';
  world.villages.push({
    ...v,
    id: 'vil_rival_test',
    name: 'Vila Rival',
    centerX: v.centerX + 800,
    centerY: v.centerY,
  });
  const rel = getOrCreateDiplomaticRelation(world, v.id, 'vil_rival_test');
  rel.state = 'war';
  assert.equal(evaluateProphetCouncilClashesDaily(world).length, 0);

  // Sem guerra/inverno, chama + balanced + rivalidade gera choques determinísticos sem Math.random
  rel.state = 'neutral';
  rel.trust = -40;
  v.council.rulingFocus = 'balanced';
  chief.personality = 'Ambicioso';
  chief.relationships[prophet.id] = { targetId: prophet.id, affinity: -30, relation: 'rival' };
  prophet.relationships[chief.id] = { targetId: chief.id, affinity: -30, relation: 'rival' };

  const origRandom = Math.random;
  let randomCalls = 0;
  Math.random = () => {
    randomCalls++;
    return origRandom();
  };

  const eventsEmitted: boolean[] = [];
  let sawResisted = false;
  let sawYielded = false;
  try {
    for (let d = 1; d <= 160 && (!sawResisted || !sawYielded); d++) {
      world.time.totalDays = d;
      v.council.rulingFocus = 'balanced';
      if (sawResisted && !sawYielded) {
        chief.personality = 'Pacífico';
        chief.relationships[prophet.id] = { targetId: prophet.id, affinity: 60, relation: 'friend' };
      }
      const prevEvents = world.events.length;
      const beforeAff = chief.relationships[prophet.id]?.affinity ?? 0;
      const res = evaluateProphetCouncilClashesDaily(world);
      assert.equal(world.events.length, prevEvents, 'Não deve poluir world.events com marcos globais');
      if (res.length > 0) {
        eventsEmitted.push(true);
        const dispute = v.council.lastFaithDispute!;
        assert.ok(dispute);
        assert.ok(v.history![v.history!.length - 1].length <= 115);
        if (dispute.outcome === 'resisted' && !sawResisted) {
          sawResisted = true;
          assert.equal(v.council.rulingFocus, 'balanced');
          assert.ok((v.council.faithTension ?? 0) >= 1);
          assert.equal((chief.relationships[prophet.id]?.affinity ?? 0) - beforeAff, -12);
          assert.ok((prophet.moodMemories ?? []).some((m) => m.label === 'Atrito com o Conselho' && m.delta === -4));
          assert.ok((disc1.moodMemories ?? []).some((m) => m.label === 'Atrito com o Conselho' && m.delta === -4));
          assert.ok((disc2.moodMemories ?? []).some((m) => m.label === 'Atrito com o Conselho' && m.delta === -4));
          // Verifica cooldown mínimo (próximo dia não dispara novo choque)
          world.time.totalDays = d + FAITH_CLASH_MIN_COOLDOWN_DAYS - 1;
          assert.equal(evaluateProphetCouncilClashesDaily(world).length, 0);
        } else if (dispute.outcome === 'yielded' && !sawYielded) {
          sawYielded = true;
          assert.notEqual(v.council.rulingFocus, 'balanced');
        }
      }
    }
  } finally {
    Math.random = origRandom;
  }

  assert.equal(randomCalls, 0, 'Choque Profeta×Conselho não pode consumir Math.random');
  assert.ok(sawResisted, 'Esperava observar pelo menos 1 desfecho resisted');
  assert.ok(sawYielded, 'Esperava observar pelo menos 1 desfecho yielded');

  // Peso político na eleição: penalidade de -22 por acúmulo no clã do Chefe em exercício
  const rulingClan = world.clans.find((c) => c.id === 'clan_ruling')!;
  v.council.faithTension = 0;
  const score0 = evaluateClanElectionScore(world, rulingClan, v.id);
  v.council.faithTension = MAX_COUNCIL_FAITH_TENSION;
  const score3 = evaluateClanElectionScore(world, rulingClan, v.id);
  assert.equal(
    score3,
    Math.max(1, score0 - MAX_COUNCIL_FAITH_TENSION * FAITH_TENSION_ELECTION_PENALTY_PER_STACK)
  );
});

test('v0.38.0 (6): round-trip de save preserva e sanitiza campos de fé e faith_shrine', () => {
  const world = createWorldState(38008);
  ensureLostGodStatuesInWorld(world);
  const v = world.villages[0];
  v.primaryFaith = 'shadow';
  v.discoveredStatues = ['shadow', 'light'];
  v.council = {
    chiefAgentId: null,
    marshalAgentId: null,
    treasurerAgentId: null,
    chiefClanId: null,
    nextElectionYear: 4,
    rulingFocus: 'trade',
    faithTension: 2,
    lastFaithClashDay: 19,
    lastFaithDispute: {
      day: 19,
      aspect: 'shadow',
      prophetName: 'Vespera',
      requestedFocus: 'defense',
      councilFocusBefore: 'trade',
      councilFocusAfter: 'trade',
      outcome: 'resisted',
      reason: 'A'.repeat(140),
    },
  };
  world.structures.push(
    makeTestStructure('shrine_rt', 'faith_shrine', v.centerX + 90, v.centerY + 90, v.id, {
      shrineAspect: 'shadow',
      name: 'Santuário da Sombra',
    })
  );

  const saved = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const rv = parsed.envelope.world.villages[0];
  assert.equal(rv.primaryFaith, 'shadow');
  assert.equal(rv.council?.faithTension, 2);
  assert.equal(rv.council?.lastFaithClashDay, 19);
  assert.equal(rv.council?.lastFaithDispute?.reason.length, 96);
  const rs = parsed.envelope.world.structures.find((s: Structure) => s.id === 'shrine_rt');
  assert.equal(rs?.kind, 'faith_shrine');
  assert.equal(rs?.shrineAspect, 'shadow');

  // Sanitiza tension fora do intervalo [0..3]
  const tampered = JSON.parse(saved.json);
  tampered.world.villages[0].council.faithTension = 99;
  const parsedHigh = parseWorldSaveJson(JSON.stringify(tampered));
  assert.equal(parsedHigh.ok, true);
  if (!parsedHigh.ok) return;
  assert.equal(parsedHigh.envelope.world.villages[0].council?.faithTension, 3);
});
