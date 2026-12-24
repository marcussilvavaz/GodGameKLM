import test from 'node:test';
import assert from 'node:assert/strict';
import type { Agent, Structure, WorldState } from '../types/world';
import { getChunkKeyFromPoint } from '../types/world';
import { createWorldState, pushWorldEvent } from './engine';
import { createRng } from './mapGenerator';
import { consecrateProphet, ensureLostGodStatuesInWorld } from './lostGod';
import {
  HOLY_WAR_COMBAT_ATTACK_BONUS,
  HOLY_WAR_COMBAT_DAMAGE_BONUS,
  SACRED_LAND_INCIDENT_MIN_COOLDOWN_DAYS,
  getDiplomaticKey,
  getFaithRelationshipPolarity,
  getHolyWarCombatBonus,
  getOrCreateDiplomaticRelation,
  stepDiplomaticMissions,
  updateDiplomacyDaily,
} from './diplomacy';
import {
  isStatueEligibleForDesecration,
  tryDesecrateNearbyRivalStatue,
  tryDesecrateStatue,
} from './warfareEthics';
import { evaluateProphetCouncilClashesDaily } from './council';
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

function makeTwoKingdoms(seed: number): {
  world: WorldState;
  vAId: string;
  vBId: string;
  aAdults: Agent[];
  bAdults: Agent[];
} {
  const world = createWorldState(seed, undefined, 'classic', {
    mapSize: '7x7',
    startingMode: 'four_kingdoms',
  });
  ensureLostGodStatuesInWorld(world);
  world.villages = world.villages.slice(0, 2);
  world.time.totalDays = 30;
  world.time.season = 'Verão';
  const vA = world.villages[0];
  const vB = world.villages[1];
  vA.foundedDay = 1;
  vB.foundedDay = 1;
  vA.race = 'human';
  vB.race = 'human';
  vA.claimedChunks = [getChunkKeyFromPoint(world.map, vA.centerX, vA.centerY)];
  vB.claimedChunks = [getChunkKeyFromPoint(world.map, vB.centerX, vB.centerY)];
  vA.council = {
    chiefAgentId: null,
    marshalAgentId: null,
    treasurerAgentId: null,
    chiefClanId: null,
    nextElectionYear: 5,
    rulingFocus: 'balanced',
  };
  vB.council = {
    chiefAgentId: null,
    marshalAgentId: null,
    treasurerAgentId: null,
    chiefClanId: null,
    nextElectionYear: 5,
    rulingFocus: 'balanced',
  };
  const aAdults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult' && a.villageId === vA.id
  );
  const bAdults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult' && a.villageId === vB.id
  );
  vA.council.chiefAgentId = aAdults[0]?.id ?? null;
  vB.council.chiefAgentId = bAdults[0]?.id ?? null;
  return { world, vAId: vA.id, vBId: vB.id, aAdults, bAdults };
}

test('v0.39.0 (1): afinidade mesma fé vs atrito fés opostas + neutralidade sem primaryFaith', () => {
  assert.equal(getFaithRelationshipPolarity('light', 'light'), 'same');
  assert.equal(getFaithRelationshipPolarity('light', 'shadow'), 'opposed');
  assert.equal(getFaithRelationshipPolarity('flame', 'nature'), 'opposed');
  assert.equal(getFaithRelationshipPolarity('light', 'flame'), 'different');
  assert.equal(getFaithRelationshipPolarity(undefined, 'light'), 'none');

  // Mesma fé ganha +1 a cada 3 dias
  const same = makeTwoKingdoms(39001);
  same.world.villages[0].primaryFaith = 'light';
  same.world.villages[1].primaryFaith = 'light';
  const sameRel = getOrCreateDiplomaticRelation(same.world, same.vAId, same.vBId);
  sameRel.trust = 0;
  for (let d = 30; d < 39; d++) {
    same.world.time.totalDays = d;
    updateDiplomacyDaily(same.world);
  }
  assert.ok(sameRel.trust > 0, `Esperava ganho de confiança com mesma fé, obteve ${sameRel.trust}`);

  // Sem primaryFaith permanece neutro (sem bônus/atrito religioso)
  const neutral = makeTwoKingdoms(39002);
  neutral.world.villages[0].primaryFaith = undefined;
  neutral.world.villages[1].primaryFaith = 'shadow';
  const neutralRel = getOrCreateDiplomaticRelation(neutral.world, neutral.vAId, neutral.vBId);
  neutralRel.trust = 0;
  for (let d = 30; d < 36; d++) {
    neutral.world.time.totalDays = d;
    updateDiplomacyDaily(neutral.world);
  }
  assert.equal(neutralRel.trust >= 0, true, 'Sem primaryFaith não pode haver atrito religioso');

  // Fés opostas só sofrem atrito quando há Profeta vivo ou faith_shrine concluído
  const oppNoMob = makeTwoKingdoms(39003);
  oppNoMob.world.villages[0].primaryFaith = 'light';
  oppNoMob.world.villages[1].primaryFaith = 'shadow';
  const oppNoMobRel = getOrCreateDiplomaticRelation(oppNoMob.world, oppNoMob.vAId, oppNoMob.vBId);
  oppNoMobRel.trust = 0;
  oppNoMob.world.time.totalDays = 32; // (32 + 0 + 1) % 3 === 0
  updateDiplomacyDaily(oppNoMob.world);
  const trustWithoutMob = oppNoMobRel.trust;

  const oppMob = makeTwoKingdoms(39003);
  oppMob.world.villages[0].primaryFaith = 'light';
  oppMob.world.villages[1].primaryFaith = 'shadow';
  oppMob.world.structures.push(
    makeTestStructure('shrine_mob', 'faith_shrine', oppMob.world.villages[0].centerX + 50, oppMob.world.villages[0].centerY, oppMob.vAId, {
      shrineAspect: 'light',
    })
  );
  const oppMobRel = getOrCreateDiplomaticRelation(oppMob.world, oppMob.vAId, oppMob.vBId);
  oppMobRel.trust = 0;
  oppMob.world.time.totalDays = 32;
  updateDiplomacyDaily(oppMob.world);
  assert.ok(oppMobRel.trust < trustWithoutMob, 'Fés opostas com santuário devem gerar atrito maior');
});

test('v0.39.0 (2): trava de trégua preserva piso -35 apenas para queda passiva (trust=-50 não sobe) e cooldown de Terra Santa', () => {
  const { world, vAId, vBId } = makeTwoKingdoms(39004);
  const vA = world.villages[0];
  const vB = world.villages[1];
  vA.primaryFaith = 'light';
  vB.primaryFaith = 'shadow';
  // Coloca a estátua da Luz dentro do claimedChunk de vB (Terra Santa!)
  const lightStatue = world.lostGodStatues!.find((s) => s.aspect === 'light')!;
  lightStatue.x = vB.centerX + 20;
  lightStatue.y = vB.centerY + 20;
  vB.council!.rulingFocus = 'expansion';
  vA.council!.rulingFocus = 'expansion';
  world.structures.push(
    makeTestStructure('shrine_truce', 'faith_shrine', vA.centerX + 40, vA.centerY, vAId, {
      shrineAspect: 'light',
    })
  );

  // Caso A: trust = -50 vindo de save durante trégua (dia 31: só queda passiva, sem incidente ativo) -> NUNCA sobe para -35
  const rel = getOrCreateDiplomaticRelation(world, vAId, vBId);
  rel.state = 'neutral';
  rel.trust = -50;
  rel.truceUntilDay = 45;
  world.time.totalDays = 31;
  updateDiplomacyDaily(world);
  assert.equal(rel.trust, -50, 'Piso de trégua -35 jamais pode elevar trust=-50 para -35');
  assert.equal(rel.state, 'neutral', 'Durante trégua não declara guerra');
  assert.equal(rel.pendingSacredCouncilReview, undefined, 'Durante trégua não dispara incidente de Terra Santa');

  // Caso B: trust = -32 durante trégua -> trava exatamente em -35 contra queda passiva
  rel.trust = -32;
  world.time.totalDays = 33;
  updateDiplomacyDaily(world);
  assert.ok(rel.trust >= -35, `Queda passiva na trégua não deve passar de -35 (obteve ${rel.trust})`);

  // Caso C: pós-trégua -> dispara incidente de Terra Santa 1× e respeita cooldown 14–21d
  const emitted: Array<{ msg: string; isMilestone?: boolean }> = [];
  rel.trust = 0;
  world.time.totalDays = 46;
  updateDiplomacyDaily(world, (_t, msg, _tgt, opts) => {
    emitted.push({ msg, isMilestone: opts?.isMilestone });
  });
  const sacredEvents1 = emitted.filter((e) => e.msg.includes('Terra Santa'));
  assert.equal(sacredEvents1.length, 1);
  assert.equal(sacredEvents1[0].isMilestone, false, 'Incidente de Terra Santa não deve poluir Crônica Global');
  assert.equal(rel.pendingSacredCouncilReview, true);
  assert.equal(rel.pendingSacredReason, 'sacred_land');
  assert.equal(rel.pendingSacredVillageId, vAId);

  // Dia seguinte (e antes do cooldown mínimo de 14d): não repete incidente
  world.time.totalDays = 46 + SACRED_LAND_INCIDENT_MIN_COOLDOWN_DAYS - 1;
  updateDiplomacyDaily(world, (_t, msg, _tgt, opts) => {
    emitted.push({ msg, isMilestone: opts?.isMilestone });
  });
  assert.equal(emitted.filter((e) => e.msg.includes('Terra Santa')).length, 1);
});

test('v0.39.0 (3): estátuas compartilhadas na seleção e execução sem duplicar efeitos e integrando com Conselho', () => {
  const { world, vAId, vBId, aAdults, bAdults } = makeTwoKingdoms(39005);
  const vA = world.villages[0];
  const vB = world.villages[1];
  vA.primaryFaith = 'flame';
  vB.primaryFaith = 'nature';
  const rel = getOrCreateDiplomaticRelation(world, vAId, vBId);
  rel.state = 'war';
  rel.warExhaustion = 10;

  const natureStatue = world.lostGodStatues!.find((s) => s.aspect === 'nature')!;
  // Ambas descobriram a estátua da Natureza, mas apenas vB tem primaryFaith === 'nature'
  natureStatue.discoveredByVillageIds = [vAId, vBId];

  assert.equal(
    isStatueEligibleForDesecration(world, natureStatue, vAId, vBId),
    true,
    'Com ambas primaryFaith definidas e divergentes, atacante pode profanar estátua descoberta'
  );
  assert.equal(
    isStatueEligibleForDesecration(world, natureStatue, vBId, vAId),
    false,
    'Vila cuja primaryFaith é igual ao aspecto nunca pode profanar a própria estátua'
  );

  // Executa profanação: +6 exaustão UMA única vez e grava agravante pendente (sem duplicar)
  const ok = tryDesecrateStatue(world, natureStatue, vAId, aAdults[0]);
  assert.equal(ok, true);
  assert.equal(rel.warExhaustion, 16, 'Exaustão deve subir exatamente +6 uma única vez');
  assert.equal(rel.pendingSacredCouncilReview, true);
  assert.equal(rel.pendingSacredReason, 'desecration');
  assert.equal(rel.pendingSacredVillageId, vBId);

  // Conselho de vB consome pendingSacredCouncilReview ao avaliar com Profeta vivo
  consecrateProphet(bAdults[1], natureStatue, world);
  world.time.totalDays = 35;
  vB.council!.rulingFocus = 'balanced';
  vB.council!.chiefAgentId = bAdults[0].id;
  evaluateProphetCouncilClashesDaily(world);
  assert.equal(rel.pendingSacredCouncilReview, undefined, 'Aviso pendente é limpo após avaliação do Conselho');
});

test('v0.39.0 (4): Guerra Santa dá fervor +1/+1 simétrico sem empilhar em dobro, calibra warExhaustion e emite 1 milestone', () => {
  const { world, vAId, vBId, aAdults, bAdults } = makeTwoKingdoms(39006);
  const vA = world.villages[0];
  const vB = world.villages[1];
  vA.primaryFaith = 'light';
  vB.primaryFaith = 'shadow';

  const lightStatue = world.lostGodStatues!.find((s) => s.aspect === 'light')!;
  const shadowStatue = world.lostGodStatues!.find((s) => s.aspect === 'shadow')!;
  // vA tem Profeta E Santuário concluído (não pode empilhar para +2/+2!)
  consecrateProphet(aAdults[1], lightStatue, world);
  world.structures.push(
    makeTestStructure('shrine_a', 'faith_shrine', vA.centerX + 30, vA.centerY, vAId, {
      shrineAspect: 'light',
    })
  );
  // vB tem apenas Santuário concluído (também recebe +1/+1!)
  world.structures.push(
    makeTestStructure('shrine_b', 'faith_shrine', vB.centerX + 30, vB.centerY, vBId, {
      shrineAspect: 'shadow',
    })
  );

  const rel = getOrCreateDiplomaticRelation(world, vAId, vBId);
  rel.state = 'war';
  rel.warExhaustion = 10;
  rel.pendingSacredReason = 'desecration';
  rel.pendingSacredVillageId = vAId;
  rel.lastSkirmishDay = world.time.totalDays; // evita novo despacho durante teste de escaramuça

  // Escala para Guerra Santa com exatamente 1 milestone
  updateDiplomacyDaily(world, (type, msg, target, opts) =>
    pushWorldEvent(world, type, msg, target, undefined, opts)
  );
  assert.equal(rel.holyWar, true);
  assert.equal(rel.holyWarInitiatorId, vAId);
  assert.equal(rel.holyWarReason, 'desecration');
  const holyMilestones = world.events.filter(
    (e) => e.isMilestone && e.message.includes('Guerra Santa!')
  );
  assert.equal(holyMilestones.length, 1);

  // Não duplica proclamação em dias seguintes
  world.time.totalDays += 1;
  updateDiplomacyDaily(world, (type, msg, target, opts) =>
    pushWorldEvent(world, type, msg, target, undefined, opts)
  );
  assert.equal(
    world.events.filter((e) => e.isMilestone && e.message.includes('Guerra Santa!')).length,
    1
  );

  // Fervor +1/+1 para AMBOS os lados mobilizados sem empilhar em dobro
  const bonusA = getHolyWarCombatBonus(world, vAId, vBId);
  const bonusB = getHolyWarCombatBonus(world, vBId, vAId);
  assert.deepEqual(bonusA, {
    attack: HOLY_WAR_COMBAT_ATTACK_BONUS,
    damage: HOLY_WAR_COMBAT_DAMAGE_BONUS,
  });
  assert.deepEqual(bonusB, {
    attack: HOLY_WAR_COMBAT_ATTACK_BONUS,
    damage: HOLY_WAR_COMBAT_DAMAGE_BONUS,
  });

  // Escaramuça em Guerra Santa sobe +6 (e não +8)
  rel.warExhaustion = 20;
  const raider = aAdults[0];
  raider.x = vB.centerX + 80;
  raider.y = vB.centerY;
  raider.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: vBId,
    expiresSec: 20,
    resolved: false,
  };
  world.agents = [raider, bAdults[0], bAdults[1]];
  rel.lastSkirmishDay = world.time.totalDays;
  stepDiplomaticMissions(world, 0.1, () => 0.99);
  assert.equal(rel.warExhaustion, 26, 'Escaramuça em Guerra Santa deve somar +6');

  // Remove Santuário de vB e Profeta de vB -> vB não tem mobilização -> bônus 0/0
  world.structures = world.structures.filter((s) => s.id !== 'shrine_b');
  assert.deepEqual(getHolyWarCombatBonus(world, vBId, vAId), { attack: 0, damage: 0 });
  // Se vB consagrar Profeta em shadowStatue, volta a ter +1/+1
  consecrateProphet(bAdults[1], shadowStatue, world);
  assert.deepEqual(getHolyWarCombatBonus(world, vBId, vAId), { attack: 1, damage: 1 });
});

test('v0.39.0 (5): paz automática em warExhaustion=100 limpa Guerra Santa e aborta tropas war_raid em marcha', () => {
  const { world, vAId, vBId, aAdults } = makeTwoKingdoms(39007);
  const rel = getOrCreateDiplomaticRelation(world, vAId, vBId);
  rel.state = 'war';
  rel.holyWar = true;
  rel.holyWarInitiatorId = vAId;
  rel.holyWarReason = 'zeal';
  rel.warExhaustion = 100;

  const raider = aAdults[0];
  raider.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: vBId,
    expiresSec: 45,
    resolved: false,
  };
  raider.action = 'defending';

  updateDiplomacyDaily(world);

  assert.equal(rel.state, 'neutral');
  assert.equal(rel.holyWar, undefined);
  assert.equal(rel.holyWarInitiatorId, undefined);
  assert.equal(rel.holyWarReason, undefined);
  assert.ok(rel.truceUntilDay > world.time.totalDays, 'Trégua obrigatória deve estar ativa');
  assert.equal(raider.diplomaticMission, undefined, 'Tropas em war_raid devem ser abortadas na paz');
  assert.equal(raider.action, 'wandering');

  // Guarda defensiva em stepDiplomaticMissions também aborta se houver missão residual fora de guerra
  raider.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: vBId,
    expiresSec: 30,
    resolved: false,
  };
  stepDiplomaticMissions(world, 0.25, createRng(39007));
  assert.equal(raider.diplomaticMission, undefined);
});

test('v0.39.0 (6): save round-trip zero-RNG preserva aviso pendente e bloqueia incidente retroativo em save legado', () => {
  const { world, vAId, vBId } = makeTwoKingdoms(39008);
  const vA = world.villages[0];
  const vB = world.villages[1];
  vA.primaryFaith = 'light';
  vB.primaryFaith = 'shadow';

  const rel = getOrCreateDiplomaticRelation(world, vAId, vBId);
  rel.state = 'war';
  rel.holyWar = true;
  rel.holyWarInitiatorId = vAId;
  rel.holyWarReason = 'sacred_land';
  rel.lastSacredIncidentDay = 25;
  rel.pendingSacredCouncilReview = true;
  rel.pendingSacredVillageId = vAId;
  rel.pendingSacredReason = 'sacred_land';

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
    assert.equal(randomCalls, 0, 'Load de save não pode chamar Math.random');
    const key = Object.keys(parsed.envelope.world.diplomacy ?? {})[0];
    const r = parsed.envelope.world.diplomacy![key];
    assert.equal(r.holyWar, true);
    assert.equal(r.holyWarInitiatorId, vAId);
    assert.equal(r.holyWarReason, 'sacred_land');
    assert.equal(r.lastSacredIncidentDay, 25);
    assert.equal(r.pendingSacredCouncilReview, true);
    assert.equal(r.pendingSacredVillageId, vAId);
    assert.equal(r.pendingSacredReason, 'sacred_land');

    // Se state !== 'war', sanitizador deve forçar holyWar=false
    const tampered = JSON.parse(saved.json);
    const tKey = Object.keys(tampered.world.diplomacy)[0];
    tampered.world.diplomacy[tKey].state = 'neutral';
    tampered.world.diplomacy[tKey].holyWar = true;
    const parsedPeace = parseWorldSaveJson(JSON.stringify(tampered));
    assert.equal(parsedPeace.ok, true);
    if (!parsedPeace.ok) return;
    assert.equal(parsedPeace.envelope.world.diplomacy![tKey].holyWar, undefined);

    // Save legado sem lastSacredIncidentDay e com estátua já dentro de claimedChunks -> migração anti-retroativa
    const legacy = JSON.parse(saved.json);
    const lKey = Object.keys(legacy.world.diplomacy)[0];
    legacy.world.diplomacy[lKey].state = 'neutral';
    delete legacy.world.diplomacy[lKey].holyWar;
    delete legacy.world.diplomacy[lKey].lastSacredIncidentDay;
    delete legacy.world.diplomacy[lKey].pendingSacredCouncilReview;
    const lightS = legacy.world.lostGodStatues.find((s: { aspect: string }) => s.aspect === 'light');
    lightS.x = vB.centerX + 10;
    lightS.y = vB.centerY + 10;
    const parsedLegacy = parseWorldSaveJson(JSON.stringify(legacy));
    assert.equal(parsedLegacy.ok, true);
    if (!parsedLegacy.ok) return;
    assert.equal(
      parsedLegacy.envelope.world.diplomacy![lKey].lastSacredIncidentDay,
      parsedLegacy.envelope.world.time.totalDays,
      'Migração legada deve marcar lastSacredIncidentDay=totalDays para não disparar incidente retroativo'
    );
  } finally {
    Math.random = origRandom;
  }
});

test('v0.39.1 (1): na trégua, queda passiva trava em -35 mas incidente ativo de fronteira derruba abaixo de -35', () => {
  let foundPassiveOnlyDay: number | null = null;
  let foundActiveIncidentDay: number | null = null;
  const seed = 39101;

  for (let day = 30; day < 120 && (foundPassiveOnlyDay === null || foundActiveIncidentDay === null); day++) {
    const { world, vAId, vBId } = makeTwoKingdoms(seed);
    const vA = world.villages[0];
    const vB = world.villages[1];
    vA.council!.rulingFocus = 'expansion';
    vB.council!.rulingFocus = 'expansion';
    // Chunks adjacentes para ativar borderTension e incidentes de fronteira
    vB.claimedChunks = [...(vA.claimedChunks ?? [])];
    const rel = getOrCreateDiplomaticRelation(world, vAId, vBId);
    rel.state = 'neutral';
    rel.trust = -35;
    rel.truceUntilDay = day + 10;
    world.time.totalDays = day;

    const dayRng = createRng((world.seed ^ (day * 0x85ebca6b)) >>> 0);
    const roll = dayRng();
    const borderFrictionChance = 0.16;

    updateDiplomacyDaily(world);

    if (roll >= borderFrictionChance + 0.08 && foundPassiveOnlyDay === null) {
      foundPassiveOnlyDay = day;
      assert.equal(rel.trust, -35, `Dia ${day} (só queda passiva): trust deve travar em -35, obteve ${rel.trust}`);
      assert.equal(rel.state, 'neutral');
    } else if (roll < borderFrictionChance && foundActiveIncidentDay === null) {
      foundActiveIncidentDay = day;
      assert.ok(rel.trust < -35, `Dia ${day} (incidente ativo de fronteira): trust deve cair abaixo de -35, obteve ${rel.trust}`);
      assert.equal(rel.state, 'neutral', 'Trégua ainda bloqueia declaração de guerra');
    }
  }

  assert.notEqual(foundPassiveOnlyDay, null, 'Deve encontrar dia com queda passiva pura');
  assert.notEqual(foundActiveIncidentDay, null, 'Deve encontrar dia com incidente ativo de fronteira');
});

test('v0.39.1 (2): profanação oportunista de outro inimigo em guerra funciona sem duplicação', () => {
  const world = createWorldState(39102, undefined, 'classic', {
    mapSize: '7x7',
    startingMode: 'four_kingdoms',
  });
  ensureLostGodStatuesInWorld(world);
  world.villages = world.villages.slice(0, 3);
  world.time.totalDays = 40;
  const [vA, vB, vC] = world.villages;
  vA.primaryFaith = 'flame';
  vB.primaryFaith = 'light';
  vC.primaryFaith = 'nature';

  const relAB = getOrCreateDiplomaticRelation(world, vA.id, vB.id);
  relAB.state = 'war';
  relAB.warExhaustion = 0;

  const relAC = getOrCreateDiplomaticRelation(world, vA.id, vC.id);
  relAC.state = 'war';
  relAC.warExhaustion = 0;

  const raider = world.agents.find((a) => a.alive && a.villageId === vA.id && a.lifeStage === 'adult')!;
  raider.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: vB.id,
    expiresSec: 60,
    resolved: false,
  };

  // Estátua de vC (Natureza) no caminho da tropa que marchava contra vB (Luz)
  const natureStatue = world.lostGodStatues!.find((s) => s.aspect === 'nature')!;
  natureStatue.discoveredByVillageIds = [vA.id, vC.id];
  delete natureStatue.desecratedByVillageId;
  delete natureStatue.desecratedUntilDay;
  raider.x = natureStatue.x + 60;
  raider.y = natureStatue.y;

  const emitted: string[] = [];
  const firstAttempt = tryDesecrateNearbyRivalStatue(world, raider, (_t, msg) => emitted.push(msg));
  assert.equal(firstAttempt, true, 'Profanação oportunista de outro inimigo em guerra é esperada');
  assert.equal(natureStatue.desecratedByVillageId, vA.id);
  assert.equal(relAC.warExhaustion, 6, 'Exaustão de vA vs vC deve subir exatamente +6');
  assert.equal(relAB.warExhaustion, 0, 'Alvo original vB não deve sofrer exaustão pela estátua de vC');
  assert.equal(relAC.pendingSacredReason, 'desecration');
  assert.equal(relAC.pendingSacredVillageId, vC.id);
  assert.equal(emitted.length, 1);

  const cVillagers = world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === vC.id);
  const initialMoodCount = cVillagers[0]?.moodMemories?.filter((m) => m.kind === 'statue_desecrated').length ?? 0;
  assert.equal(initialMoodCount, 1);

  // Repetição imediata não duplica efeitos
  const secondAttempt = tryDesecrateNearbyRivalStatue(world, raider, (_t, msg) => emitted.push(msg));
  assert.equal(secondAttempt, false);
  assert.equal(relAC.warExhaustion, 6);
  assert.equal(emitted.length, 1);
  assert.equal(
    cVillagers[0]?.moodMemories?.filter((m) => m.kind === 'statue_desecrated').length ?? 0,
    1
  );
});

test('v0.39.1 (3a): save legado sem relação diplomática registrada e com estátua sobreposta migra zero-RNG sem incidente retroativo', () => {
  const { world, vAId, vBId } = makeTwoKingdoms(39103);
  const vA = world.villages[0];
  const vB = world.villages[1];
  vA.primaryFaith = 'light';
  vB.primaryFaith = 'shadow';
  const lightStatue = world.lostGodStatues!.find((s) => s.aspect === 'light')!;
  lightStatue.x = vB.centerX + 12;
  lightStatue.y = vB.centerY + 12;

  const saved = serializeWorldSave(world);
  const key = getDiplomaticKey(vAId, vBId);

  const origRandom = Math.random;
  let randomCalls = 0;
  Math.random = () => {
    randomCalls++;
    return origRandom();
  };
  try {
    for (const mode of ['deleted', 'empty'] as const) {
      const legacy = JSON.parse(saved.json);
      if (mode === 'deleted') {
        delete legacy.world.diplomacy;
      } else {
        legacy.world.diplomacy = {};
      }
      const parsed = parseWorldSaveJson(JSON.stringify(legacy));
      assert.equal(parsed.ok, true);
      if (!parsed.ok) return;
      assert.equal(randomCalls, 0, `Modo ${mode} não pode chamar Math.random`);
      const hydrated = parsed.envelope.world;
      const migratedRel = hydrated.diplomacy?.[key];
      assert.ok(migratedRel, `Modo ${mode} deve inicializar relação com lastSacredIncidentDay`);
      assert.equal(migratedRel.state, 'neutral');
      assert.equal(migratedRel.lastSacredIncidentDay, hydrated.time.totalDays);

      const emitted: string[] = [];
      updateDiplomacyDaily(hydrated, (_t, msg) => emitted.push(msg));
      assert.equal(
        emitted.filter((m) => m.includes('Terra Santa')).length,
        0,
        `Modo ${mode} não pode disparar Terra Santa retroativa no primeiro dia após load`
      );
    }
  } finally {
    Math.random = origRandom;
  }
});

test('v0.39.1 (3b): save legado em guerra com sobreposição sagrada preserva guerra zero-RNG e evita Terra Santa retroativa', () => {
  const { world, vAId, vBId } = makeTwoKingdoms(39104);
  const vA = world.villages[0];
  const vB = world.villages[1];
  vA.primaryFaith = 'light';
  vB.primaryFaith = 'shadow';
  const lightStatue = world.lostGodStatues!.find((s) => s.aspect === 'light')!;
  lightStatue.x = vB.centerX + 12;
  lightStatue.y = vB.centerY + 12;

  const rel = getOrCreateDiplomaticRelation(world, vAId, vBId);
  rel.state = 'war';
  rel.warExhaustion = 42;
  delete rel.holyWar;
  delete rel.lastSacredIncidentDay;
  delete rel.pendingSacredCouncilReview;

  const saved = serializeWorldSave(world);
  const key = getDiplomaticKey(vAId, vBId);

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
    assert.equal(randomCalls, 0, 'Load de guerra legada não pode chamar Math.random');

    const hydrated = parsed.envelope.world;
    const migratedRel = hydrated.diplomacy![key];
    assert.equal(migratedRel.state, 'war');
    assert.equal(migratedRel.warExhaustion, 42);
    assert.equal(migratedRel.lastSacredIncidentDay, hydrated.time.totalDays);
    assert.equal(migratedRel.pendingSacredCouncilReview, undefined);

    const emitted: string[] = [];
    updateDiplomacyDaily(hydrated, (_t, msg) => emitted.push(msg));
    assert.equal(migratedRel.state, 'war');
    assert.equal(emitted.filter((m) => m.includes('Terra Santa')).length, 0);

    // Mesmo se a guerra voltar a ficar neutra logo depois, lastSacredIncidentDay impede disparo retroativo
    migratedRel.state = 'neutral';
    migratedRel.truceUntilDay = 0;
    hydrated.time.totalDays += 1;
    updateDiplomacyDaily(hydrated, (_t, msg) => emitted.push(msg));
    assert.equal(emitted.filter((m) => m.includes('Terra Santa')).length, 0);
  } finally {
    Math.random = origRandom;
  }
});

