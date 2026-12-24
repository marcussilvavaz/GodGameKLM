import test from 'node:test';
import assert from 'node:assert/strict';
import type { Agent, StartingMode, WorldState } from '../types/world';
import { createWorldState, pushWorldEvent } from './engine';
import { createRng } from './mapGenerator';
import {
  WORD_OF_GOD_MAJOR_COST,
  WORD_OF_GOD_MULTI_COST,
  WORD_OF_GOD_SIMPLE_COST,
  buildWordOfGodSnapshot,
  executeWordOfGodPlan,
  parseWordOfGodOffline,
  sanitizeWordOfGodPlan,
} from './wordOfGod';
import {
  dispatchWarRaidNow,
  forceDiplomaticState,
  getDiplomaticKey,
  getHolyWarCombatBonus,
  getOrCreateDiplomaticRelation,
  updateDiplomacyDaily,
} from './diplomacy';
import {
  ensureLostGodStatuesInWorld,
  getVillageFaithShrine,
  getVillageLivingProphet,
  overrideVillagePrimaryFaith,
  replaceOrConsecrateProphet,
  startFaithShrineConstruction,
} from './lostGod';
import { overthrowVillageCouncil, triggerImmediateCouncilClash } from './council';
import { getActiveClans } from './clans';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';

function makeWorld(seed = 40001, startingMode: StartingMode = 'four_kingdoms'): WorldState {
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

test('v0.40.0 (1): schema fechado, alvo ambíguo/inexistente sem adivinhação, fallback PT-BR e snapshot <= 3 KB', () => {
  const world = makeWorld(40001);
  assert.ok(world.villages.length >= 2);

  // Snapshot compacto <= 3 KB
  const snapshot = buildWordOfGodSnapshot(world);
  const snapshotBytes = Buffer.byteLength(JSON.stringify(snapshot), 'utf8');
  assert.ok(snapshotBytes <= 3072, `Snapshot excedeu 3 KB: ${snapshotBytes} bytes`);
  assert.ok(!('agents' in snapshot), 'Snapshot não deve incluir array de agentes');
  assert.ok(!('structures' in snapshot), 'Snapshot não deve incluir array de estruturas');
  assert.ok(!('events' in snapshot), 'Snapshot não deve incluir array de eventos');

  // Rejeição de schema inválido e ações desconhecidas
  const invalidRoot = sanitizeWordOfGodPlan('não é um objeto');
  assert.equal(invalidRoot.plan, null);
  assert.ok(invalidRoot.rejected.length > 0);

  const mixedSchema = sanitizeWordOfGodPlan({
    actions: [
      { type: 'spawn_volcano', villageId: world.villages[0].id },
      { type: 'set_weather', weather: 'fertile_rain' },
    ],
    unsupportedRequests: ['Vulcão não existe neste mundo.'],
  });
  assert.ok(mixedSchema.plan);
  assert.equal(mixedSchema.plan!.actions.length, 1);
  assert.equal(mixedSchema.plan!.actions[0].type, 'set_weather');
  assert.ok(mixedSchema.rejected.length >= 1);

  // Alvo inexistente não é adivinhado e nada é mutado nem cobrado
  const faithBefore = world.divineFaith;
  const missingTargetRes = executeWordOfGodPlan(world, {
    actions: [{ type: 'adjust_village_resources', villageId: 'vila_fantasma_xyz', foodDelta: 90 }],
  });
  assert.equal(missingTargetRes.ok, false);
  assert.equal(missingTargetRes.blockedReason, 'no_valid_actions');
  assert.equal(missingTargetRes.faithCost, 0);
  assert.equal(world.divineFaith, faithBefore);

  // Alvo ambíguo (múltiplas vilas, sem villageId) não é adivinhado
  const ambiguousRes = executeWordOfGodPlan(world, {
    actions: [{ type: 'adjust_village_resources', foodDelta: 50 }],
  });
  assert.equal(ambiguousRes.ok, false);
  assert.equal(ambiguousRes.blockedReason, 'no_valid_actions');
  assert.ok(ambiguousRes.rejected.some((r) => r.toLowerCase().includes('múltiplas') || r.toLowerCase().includes('especifique')));
  assert.equal(world.divineFaith, faithBefore);

  // Parser offline PT-BR reporta pedidos fora do motor e respeita ambiguidade
  const volcanoPlan = parseWordOfGodOffline(world, 'Façam entrar em erupção um vulcão agora');
  assert.equal(volcanoPlan.actions.length, 0);
  assert.ok((volcanoPlan.unsupportedRequests ?? []).some((u) => u.toLowerCase().includes('vulc')));

  const ambiguousWar = parseWordOfGodOffline(world, 'Declarem guerra agora');
  assert.equal(ambiguousWar.actions.length, 0);
  assert.ok((ambiguousWar.unsupportedRequests ?? []).some((u) => u.toLowerCase().includes('dois reinos')));

  const winterPlan = parseWordOfGodOffline(world, 'Tragam o Inverno e chuva fértil');
  assert.ok(winterPlan.actions.some((a) => a.type === 'set_season' && a.season === 'Inverno'));
  assert.ok(winterPlan.actions.some((a) => a.type === 'set_weather' && a.weather === 'fertile_rain'));
});

test('v0.40.0 (2): custo parcial sem cobrança dupla, fé insuficiente intacta e freeFaithMode = 0 Fé', () => {
  const world = makeWorld(40002);
  const vA = world.villages[0];
  world.divineFaith = 60;

  // Decreto misto: 1 ação válida simples (20 Fé) + 1 alvo inexistente -> cobra apenas 20 Fé
  const partialRes = executeWordOfGodPlan(world, {
    actions: [
      { type: 'adjust_village_resources', villageId: vA.id, foodDelta: 25 },
      { type: 'adjust_village_resources', villageId: 'nao_existe', woodDelta: 50 },
    ],
  });
  assert.equal(partialRes.ok, true);
  assert.equal(partialRes.faithCost, WORD_OF_GOD_SIMPLE_COST);
  assert.equal(world.divineFaith, 40);
  assert.equal(partialRes.manifested.length, 1);
  assert.equal(partialRes.rejected.length, 1);

  // Fé insuficiente: nada é mutado nem cobrado
  const seasonBefore = world.time.season;
  world.divineFaith = 15;
  const blockedRes = executeWordOfGodPlan(world, {
    actions: [{ type: 'set_season', season: 'Inverno' }],
  });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.blockedReason, 'insufficient_faith');
  assert.equal(world.divineFaith, 15);
  assert.equal(world.time.season, seasonBefore);

  // Sem cobrança dupla ao invocar criatura + clima no mesmo decreto (45 Fé único)
  world.divineFaith = 100;
  const events: Array<{ type: string; msg: string; isMilestone?: boolean }> = [];
  const multiRes = executeWordOfGodPlan(
    world,
    {
      actions: [
        { type: 'summon_creature', species: 'wolf', villageId: vA.id },
        { type: 'set_weather', weather: 'severe_storm' },
      ],
    },
    {
      emitEvent: (type, msg, _target, opts) => {
        events.push({ type, msg, isMilestone: opts?.isMilestone });
      },
    }
  );
  assert.equal(multiRes.ok, true);
  assert.equal(multiRes.faithCost, WORD_OF_GOD_MULTI_COST);
  assert.equal(world.divineFaith, 100 - WORD_OF_GOD_MULTI_COST, 'Não pode descontar Fé dupla em summon_creature/weather');
  assert.equal(events.length, 1, 'Deve emitir apenas 1 evento consolidado na Crônica');
  assert.equal(events[0].type, 'divine');

  // Ação maior única = 35 Fé
  world.divineFaith = 50;
  const majorRes = executeWordOfGodPlan(world, {
    actions: [{ type: 'set_season', season: 'Outono' }],
  });
  assert.equal(majorRes.ok, true);
  assert.equal(majorRes.faithCost, WORD_OF_GOD_MAJOR_COST);
  assert.equal(world.divineFaith, 15);

  // freeFaithMode = 0 Fé mesmo com divineFaith = 0
  world.divineFaith = 0;
  const freeRes = executeWordOfGodPlan(
    world,
    { actions: [{ type: 'set_weather', weather: 'clear' }] },
    { freeFaithMode: true }
  );
  assert.equal(freeRes.ok, true);
  assert.equal(freeRes.faithCost, 0);
  assert.equal(world.divineFaith, 0);
});

test('v0.40.0 (3): trava de idempotência por requestId bloqueia reenvio duplicado', () => {
  const world = makeWorld(40003);
  const vA = world.villages[0];
  const initialFood = vA.food;
  world.divineFaith = 100;

  const first = executeWordOfGodPlan(
    world,
    { actions: [{ type: 'adjust_village_resources', villageId: vA.id, foodDelta: 40 }] },
    { requestId: 'nonce-decreto-unico-01' }
  );
  assert.equal(first.ok, true);
  assert.equal(vA.food, initialFood + 40);
  assert.equal(world.divineFaith, 100 - WORD_OF_GOD_SIMPLE_COST);

  const duplicate = executeWordOfGodPlan(
    world,
    { actions: [{ type: 'adjust_village_resources', villageId: vA.id, foodDelta: 40 }] },
    { requestId: 'nonce-decreto-unico-01' }
  );
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.blockedReason, 'duplicate_request');
  assert.equal(duplicate.faithCost, 0);
  assert.equal(vA.food, initialFood + 40, 'Não pode duplicar recurso');
  assert.equal(world.divineFaith, 100 - WORD_OF_GOD_SIMPLE_COST, 'Não pode duplicar cobrança de Fé');
});

test('v0.40.0 (4): Guerra Santa soberana fura trégua, sobrevive tick + save/load sem Math.random e limpa ao terminar', () => {
  const world = makeWorld(40004);
  const vA = world.villages[0];
  const vB = world.villages[1];

  // Garante ausência de Profetas vivos em ambos os lados
  for (const ag of world.agents) {
    if (ag.prophet) ag.prophet = undefined;
  }

  // Impõe trégua ativa antes do decreto
  const rel = getOrCreateDiplomaticRelation(world, vA.id, vB.id);
  rel.state = 'neutral';
  rel.truceUntilDay = world.time.totalDays + 15;
  rel.trust = 20;

  const holyRes = executeWordOfGodPlan(
    world,
    {
      actions: [{ type: 'force_holy_war', villageId: vA.id, targetVillageId: vB.id }],
    },
    {
      emitEvent: (type, msg, target, opts) => pushWorldEvent(world, type, msg, target, undefined, opts),
    }
  );
  assert.equal(holyRes.ok, true);
  assert.equal(holyRes.isMilestone, true);

  const afterDecreeRel = world.diplomacy![getDiplomaticKey(vA.id, vB.id)];
  assert.equal(afterDecreeRel.state, 'war');
  assert.equal(afterDecreeRel.truceUntilDay, 0, 'Decreto soberano deve furar trégua');
  assert.equal(afterDecreeRel.holyWar, true);
  assert.equal(afterDecreeRel.holyWarReason, 'divine_decree');
  assert.equal(afterDecreeRel.holyWarInitiatorId, vA.id);

  // Sem fervor de Guerra Santa para lados não mobilizados (sem Profeta nem Santuário)
  const unmobilizedBonus = getHolyWarCombatBonus(world, vA.id, vB.id);
  assert.equal(unmobilizedBonus.attack, 0);
  assert.equal(unmobilizedBonus.damage, 0);

  // Sobrevive tick diário sem Profeta vivo e sem duplicar marco
  const milestoneCountBefore = world.events.filter(
    (e) => e.isMilestone && e.message.includes('Palavra de Deus')
  ).length;
  world.time.totalDays += 1;
  updateDiplomacyDaily(world, createRng(4000401));
  const afterTickRel = world.diplomacy![getDiplomaticKey(vA.id, vB.id)];
  assert.equal(afterTickRel.holyWar, true);
  assert.equal(afterTickRel.holyWarReason, 'divine_decree');
  const milestoneCountAfter = world.events.filter(
    (e) => e.isMilestone && e.message.includes('Palavra de Deus')
  ).length;
  assert.equal(milestoneCountAfter, milestoneCountBefore);

  // Despacha war_raid para validar honestamente o comportamento de save/load
  const warriorsA = getLivingAdults(world, vA.id).slice(0, 3);
  for (const w of warriorsA) {
    w.lifeStage = 'adult';
    w.isInsideHouse = false;
    w.unconscious = false;
    w.hp = w.maxHp;
    w.needs.hunger = 10;
    w.inDungeonId = undefined;
    w.partyId = undefined;
    w.diplomaticMission = undefined;
    w.prophet = undefined;
    w.profession = 'Caçador';
  }
  const raidRes = dispatchWarRaidNow(world, vA.id, vB.id);
  assert.equal(raidRes.ok, true, raidRes.message);
  assert.ok(raidRes.dispatched >= 2);

  // Round-trip de save/load com spy de Math.random() = 0 chamadas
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
    assert.ok(parsed.ok, parsed.ok ? '' : parsed.error);
    loaded = parsed.envelope.world;
  } finally {
    Math.random = originalRandom;
  }
  assert.equal(randomCalls, 0, 'Migração/load do save não pode chamar Math.random()');

  const loadedRel = loaded.diplomacy![getDiplomaticKey(vA.id, vB.id)];
  assert.equal(loadedRel.state, 'war');
  assert.equal(loadedRel.holyWar, true);
  assert.equal(loadedRel.holyWarReason, 'divine_decree');
  assert.equal(loadedRel.holyWarInitiatorId, vA.id);

  // v0.40.2: war_raid em trânsito com alvo válido deve persistir após save/load (zero-RNG)
  const raidsAfterLoad = loaded.agents.filter((a) => a.diplomaticMission?.kind === 'war_raid');
  assert.ok(
    raidsAfterLoad.length >= 2,
    `war_raid em trânsito deve persistir após reload (obtido ${raidsAfterLoad.length})`
  );
  assert.ok(
    raidsAfterLoad.every((a) => a.diplomaticMission?.targetVillageId === vB.id),
    'war_raid persistido deve apontar para a vila alvo válida'
  );

  // Paz forçada limpa holyWar* e aborta incursões ativas
  const peaceRes = forceDiplomaticState(world, vA.id, vB.id, 'neutral', { truceDays: 6 });
  assert.equal(peaceRes.ok, true);
  const endedRel = world.diplomacy![getDiplomaticKey(vA.id, vB.id)];
  assert.equal(endedRel.state, 'neutral');
  assert.equal(endedRel.holyWar, undefined);
  assert.equal(endedRel.holyWarReason, undefined);
  assert.equal(endedRel.holyWarInitiatorId, undefined);
  const activeRaidsAfterPeace = world.agents.filter(
    (a) => a.diplomaticMission?.kind === 'war_raid' && a.diplomaticMission.targetVillageId === vB.id
  );
  assert.equal(activeRaidsAfterPeace.length, 0, 'Paz forçada deve abortar war_raid em curso');
});

test('v0.40.0 (5): fé/profeta/santuário/conselho/estação/ironOre/crises globais { force: true }', () => {
  const world = makeWorld(40005);
  ensureLostGodStatuesInWorld(world);
  const vA = world.villages[0];
  const vB = world.villages[1];

  // ironOre atualizado em village.materials.ironOre (sem campo village.iron)
  const ironBefore = vA.materials?.ironOre ?? 0;
  const ironRes = executeWordOfGodPlan(world, {
    actions: [{ type: 'adjust_village_resources', villageId: vA.id, ironOreDelta: 15 }],
  });
  assert.equal(ironRes.ok, true);
  assert.equal(vA.materials?.ironOre, ironBefore + 15);
  assert.equal((vA as unknown as Record<string, unknown>).iron, undefined);

  // Fé + Santuário + Profeta sincronizados e 1 único Profeta vivo sem duplicar atributos
  const shrine = startFaithShrineConstruction(world, vA, createRng(400051), {
    force: true,
    completeImmediately: true,
    aspectOverride: 'light',
  });
  assert.ok(shrine && shrine.complete);

  const firstProphetRes = replaceOrConsecrateProphet(world, vA, 'light');
  assert.equal(firstProphetRes.ok, true);
  assert.ok(firstProphetRes.prophet);

  const secondProphetRes = replaceOrConsecrateProphet(world, vA, 'light', firstProphetRes.prophet!.id);
  assert.equal(secondProphetRes.ok, true);
  const livingProphets = world.agents.filter((a) => a.alive && a.villageId === vA.id && Boolean(a.prophet));
  assert.equal(livingProphets.length, 1, 'Deve existir apenas 1 Profeta vivo por vila');

  const faithChange = overrideVillagePrimaryFaith(world, vA, 'shadow');
  assert.equal(faithChange.ok, true);
  assert.equal(vA.primaryFaith, 'shadow');
  assert.equal(getVillageLivingProphet(world, vA.id)?.prophet?.aspect, 'shadow');
  assert.equal(getVillageFaithShrine(world, vA.id, true)?.shrineAspect, 'shadow');

  // Choque imediato no Conselho (quando houver Chefe distinto do Profeta)
  const adultsA = getLivingAdults(world, vA.id);
  const nonProphetChief = adultsA.find((a) => !a.prophet);
  if (nonProphetChief) {
    vA.council = {
      chiefAgentId: nonProphetChief.id,
      chiefClanId: nonProphetChief.clanId,
      marshalAgentId: null,
      treasurerAgentId: null,
      rulingFocus: 'balanced',
      nextElectionYear: world.time.year + 1,
      faithTension: 0,
    };
    nonProphetChief.councilRole = 'chief';
    const clash = triggerImmediateCouncilClash(world, vA, 'expansion');
    assert.equal(clash.ok, true);
    assert.ok((vA.council?.faithTension ?? 0) >= 1);

    // overthrowVillageCouncil limpa councilRole de TODOS os moradores da vila
    const overthrow = overthrowVillageCouncil(world, vA, false);
    assert.equal(overthrow.ok, true);
    assert.equal(vA.council?.chiefAgentId, null);
    assert.equal(
      world.agents.filter((a) => a.villageId === vA.id && a.councilRole).length,
      0,
      'Derrubar conselho deve limpar agent.councilRole de todos os moradores'
    );
  }

  // set_season mantém calendário coerente sem alterar year
  const yearBefore = world.time.year;
  const seasonRes = executeWordOfGodPlan(world, {
    actions: [{ type: 'set_season', season: 'Inverno' }],
  });
  assert.equal(seasonRes.ok, true);
  assert.equal(world.time.season, 'Inverno');
  assert.equal(world.time.seasonIndex, 3);
  assert.equal(world.time.dayOfSeason, 1);
  assert.equal(world.time.year, yearBefore);

  // Crises globais forçadas funcionam mesmo no dia 2 (ignorando carência)
  world.time.totalDays = 2;
  world.activeWorldEvent = null;
  const bloodMoonRes = executeWordOfGodPlan(world, {
    actions: [{ type: 'trigger_world_event', eventKind: 'blood_moon' }],
  });
  assert.equal(bloodMoonRes.ok, true);
  assert.equal((world.activeWorldEvent as { kind?: string } | null)?.kind, 'blood_moon');

  // Rixa de sangue entre 2 clãs ativos (quando disponíveis)
  const clans = getActiveClans(world);
  if (clans.length >= 2) {
    const feudRes = executeWordOfGodPlan(world, {
      actions: [{ type: 'ignite_blood_feud', clanAId: clans[0].id, clanBId: clans[1].id }],
    });
    assert.equal(feudRes.ok, true);
  }

  // Garantir que paz forçada também funciona no executor
  world.divineFaith = 100;
  forceDiplomaticState(world, vA.id, vB.id, 'war');
  const execPeace = executeWordOfGodPlan(world, {
    actions: [{ type: 'force_peace', villageId: vA.id, targetVillageId: vB.id, truceDays: 5 }],
  });
  assert.equal(execPeace.ok, true);
  assert.equal(world.diplomacy![getDiplomaticKey(vA.id, vB.id)].state, 'neutral');
});
