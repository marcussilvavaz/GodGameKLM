import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createWorldState, stepWorld } from './engine';
import {
  beginBackstageStep,
  bindBackstageWorld,
  computeWorldDeterminismHash,
  endBackstageStep,
  getBackstageTraceFilter,
  recordBackstageAttachment,
  recordLedgerFlow,
  setBackstageSink,
  setBackstageTraceFilter,
  withBackstageCause,
  type BackstageRecord,
  type BackstageSink,
  type LedgerFlowEntry,
} from './backstageHistory';
import {
  clearActiveLedgerTracker,
  closeBackstageLedgerDay,
  initActiveLedgerTracker,
  trackAgentCarryBeforeDeath,
} from './backstageLedger';
import {
  forceDiplomaticState,
  getOrCreateDiplomaticRelation,
  updateDiplomacyDaily,
} from './diplomacy';
import { settleAgentDelivery } from './economy';
import { cleanupExpiredLootPouchesDaily, spawnLootPouch } from './monsters';
import { SAVE_VERSION, serializeWorldSave } from '../storage/saveManager';
import {
  BackstageFatalError,
  BackstageRecorder,
  loadLineageManifest,
  readSealedSegmentsChain,
  resumeBackstageFromCheckpoint,
  type BackstageFsOps,
} from '../testing/backstageRecorder';
import { grantNemesisKillRewards } from './nemesis';

function makeMemorySink(runId = 'mem_test') {
  const records: BackstageRecord[] = [];
  const flows: LedgerFlowEntry[] = [];
  const sink: BackstageSink = {
    runId,
    onRecord: (r) => records.push(r),
    onLedgerFlow: (f) => flows.push(f),
  };
  return { sink, records, flows };
}

test('v0.41.6 Onda 1: determinismo bit-a-bit OFF vs ON e 0 bytes no save (SAVE_VERSION=1)', () => {
  assert.equal(SAVE_VERSION, 1);

  const seed = 91827364;
  const runOff = createWorldState(seed);
  clearActiveLedgerTracker();
  setBackstageSink(null);
  for (let i = 0; i < 600; i++) {
    stepWorld(runOff, 0.25);
  }
  const hashOff = computeWorldDeterminismHash(runOff);
  const saveOff = serializeWorldSave(runOff);

  const runOn = createWorldState(seed);
  const mem = makeMemorySink('det_on');
  setBackstageSink(mem.sink, { initialStep: 0, world: runOn });
  initActiveLedgerTracker(runOn);
  try {
    for (let i = 0; i < 600; i++) {
      stepWorld(runOn, 0.25);
    }
    const hashOn = computeWorldDeterminismHash(runOn);
    const saveOn = serializeWorldSave(runOn);

    assert.equal(hashOn, hashOff, 'Hash determinístico deve ser bit-a-bit idêntico OFF vs ON');
    assert.ok(mem.records.length > 0, 'Deve registrar eventos quando ligado');

    // Nenhum campo do Histórico de Bastidores entra no save JSON
    assert.equal(saveOn.json.includes('backstage'), false);
    assert.equal(saveOn.json.includes('causeId'), false);
    assert.equal(saveOn.json.includes('isAttachment'), false);
    assert.equal(saveOn.bytes, saveOff.bytes, 'Tamanho do save deve permanecer idêntico (0 bytes extras)');
  } finally {
    clearActiveLedgerTracker();
    setBackstageSink(null);
  }
});

test('v0.41.6 Onda 1: deduplicação (withBackstageCause + anexos vs standalone) e escritas diretas', () => {
  const world = createWorldState(424242);
  const mem = makeMemorySink('dedup_test');
  setBackstageSink(mem.sink, { initialStep: 1, world });
  try {
    beginBackstageStep(world);
    // Fora de escopo causal => attachment_standalone
    recordBackstageAttachment('world.events', 'Evento solto fora de causa');

    // Dentro de escopo causal => isAttachment: true + parentId
    withBackstageCause('social', 'test_domain_event', { summary: 'Causa principal' }, () => {
      recordBackstageAttachment('world.events', 'Espelho em world.events');
      recordBackstageAttachment('agent.diary', 'Espelho no diário');
      recordBackstageAttachment('village.history', 'Espelho no histórico da vila');
      recordBackstageAttachment('clan.history', 'Espelho no clã');
      recordBackstageAttachment('guildParty.history', 'Espelho na guilda');
      recordBackstageAttachment('world.chronicles', 'Espelho na crônica');
    });

    // Nemesis Rank 3 direct write com isMilestone: true dentro de grantNemesisKillRewards
    const slayer = world.agents.find((a) => a.alive && a.species === 'human');
    const nemesis = world.agents.find((a) => a.alive && a.id !== slayer?.id);
    if (slayer && nemesis) {
      nemesis.nemesis = {
        rank: 3,
        tier: 'nemesis',
        title: 'o Cruel',
        kills: 5,
        encounters: 3,
        playerGrudge: 0,
        lastSeenDay: 1,
        traits: [],
      } as never;
      nemesis.alive = false;
      let emitIsMilestone: boolean | undefined;
      grantNemesisKillRewards(world, nemesis, slayer, () => 0.5, {
        emitEvent: (_type, _msg, _target, opts) => {
          emitIsMilestone = opts?.isMilestone;
        },
      });
      assert.equal(emitIsMilestone, true, 'Rank 3 deve propagar isMilestone: true no callback');
    }
    endBackstageStep();

    const standalone = mem.records.filter(
      (r) => r.kind === 'attachment_standalone' && r.summary === 'Evento solto fora de causa'
    );
    const attached = mem.records.filter((r) => r.isAttachment === true);
    const rootCause = mem.records.find((r) => r.kind === 'test_domain_event');

    assert.equal(standalone.length, 1);
    assert.ok(rootCause?.causeId);
    assert.ok(attached.length >= 6);
    for (const att of attached) {
      if (att.summary?.startsWith('Espelho')) {
        assert.equal(att.parentId, rootCause.causeId);
        assert.equal(att.isAttachment, true);
      }
    }

    const nemesisCause = mem.records.find((r) => r.system === 'nemesis' && r.kind === 'nemesis_kill_rewards');
    assert.ok(nemesisCause?.causeId, 'grantNemesisKillRewards Rank 3 deve abrir escopo causal');
  } finally {
    setBackstageSink(null);
  }
});

test('v0.41.6 Onda 1: cobertura causal de diplomacia (war/truce/alliance e delta diário)', () => {
  const world = createWorldState(112233);
  if (world.villages.length < 2) {
    // Clona uma segunda vila sintética mínima se a seed iniciar com 1
    const v0 = world.villages[0];
    world.villages.push({
      ...v0,
      id: 'vil_syn_2',
      name: 'Vila Espelho',
      centerX: v0.centerX + 1200,
      centerY: v0.centerY,
      history: [],
    });
  }
  const vA = world.villages[0];
  const vB = world.villages[1];

  const mem = makeMemorySink('dip_test');
  setBackstageSink(mem.sink, { initialStep: 1, world });
  try {
    beginBackstageStep(world);
    const rel = getOrCreateDiplomaticRelation(world, vA.id, vB.id);
    rel.state = 'neutral';
    rel.trust = 20;
    rel.lastStateChangeDay = 1;
    world.time.totalDays = 5;
    updateDiplomacyDaily(world);

    forceDiplomaticState(world, vA.id, vB.id, 'war');
    endBackstageStep();

    const dipRecords = mem.records.filter((r) => r.system === 'diplomacy');
    assert.ok(dipRecords.length >= 1, 'Deve emitir registro causal de diplomacia');
    const trustDelta = dipRecords.find((r) => r.kind === 'daily_trust_delta');
    assert.ok(trustDelta !== undefined || dipRecords.some((r) => r.kind.startsWith('state_transition')));
  } finally {
    setBackstageSink(null);
  }
});

test('v0.41.6 Onda 1: reconciliação exata dos 7 compartimentos (overflow, morte, camp, pouch, traceFilter)', () => {
  const world = createWorldState(556677);
  const mem = makeMemorySink('ledger_test');
  setBackstageSink(mem.sink, { initialStep: 0, world });
  initActiveLedgerTracker(world);

  try {
    bindBackstageWorld(world);
    const v = world.villages[0];
    const agent = world.agents.find((a) => a.alive && a.villageId === v.id)!;
    assert.ok(agent);

    // 1. Overflow de entrega via settleAgentDelivery
    const prevFoodSetup = v.food;
    v.food = 99999; // força cap se existir
    recordLedgerFlow('food', 'created', 'external', 'village_stock', v.food - prevFoodSetup, 'test_setup_cap', {
      villageId: v.id,
    });
    agent.carryingFood += 15;
    recordLedgerFlow('food', 'created', 'external', 'agent_carry', 15, 'test_gather', { entityId: agent.id });
    settleAgentDelivery(agent, v, undefined, world, () => 0.5);

    // 2. Spawn + expiração de loot_pouch
    spawnLootPouch(world, { x: v.centerX, y: v.centerY, coins: 12, sourceName: 'Teste' });
    for (const p of world.lootPouches!) {
      p.neverExpires = false;
      p.expiresDay = world.time.totalDays - 1;
    }
    cleanupExpiredLootPouchesDaily(world);

    // 3. Morte de agente com carga (não pode recontar no dia seguinte)
    const doomed = world.agents.find((a) => a.alive && a.id !== agent.id)!;
    doomed.carryingFood += 4;
    recordLedgerFlow('food', 'created', 'external', 'agent_carry', 4, 'test_doomed_gather', { entityId: doomed.id });
    trackAgentCarryBeforeDeath(doomed);
    doomed.alive = false;

    const day1 = closeBackstageLedgerDay(world);
    assert.ok(day1);
    assert.equal(day1.totalUnexplainedAbs, 0, `Dia 1 deve reconciliar 0; obteve: ${JSON.stringify(day1.divergentCells)}`);

    // Dia seguinte não deve re-liquidar o agente morto
    world.time.totalDays += 1;
    const day2 = closeBackstageLedgerDay(world);
    assert.ok(day2);
    assert.equal(day2.totalUnexplainedAbs, 0, `Dia 2 deve reconciliar 0; obteve: ${JSON.stringify(day2.divergentCells)}`);

    // 4. Acampamento destruído liquida saldo residual com Δ=0
    if (world.goblinCamps && world.goblinCamps.length > 0) {
      world.goblinCamps[0].state = 'destroyed' as never;
      world.time.totalDays += 1;
      const day3 = closeBackstageLedgerDay(world);
      assert.ok(day3);
      assert.equal(day3.totalUnexplainedAbs, 0, `Dia 3 (camp destruído) deve reconciliar 0; obteve: ${JSON.stringify(day3.divergentCells)}`);
    }

    // 5. Auto-traceFilter restrito a 1 par divergente por até 2 dias
    setBackstageTraceFilter(null);
    world.villages[0].wood += 7; // mutação intencionalmente sem ledger
    world.time.totalDays += 1;
    const dayDiv = closeBackstageLedgerDay(world);
    assert.ok(dayDiv && dayDiv.totalUnexplainedAbs === 7);
    const filter = getBackstageTraceFilter();
    assert.ok(filter);
    assert.equal(filter.compartment, 'village_stock');
    assert.equal(filter.resource, 'wood');
    assert.equal(filter.untilDay, world.time.totalDays + 2);
    assert.equal(filter.autoActivated, true);

    // Após 3 dias o auto-traceFilter se desliga automaticamente
    world.time.totalDays += 3;
    closeBackstageLedgerDay(world);
    assert.equal(getBackstageTraceFilter(), null);
  } finally {
    clearActiveLedgerTracker();
    setBackstageSink(null);
  }
});

test('v0.41.6 Onda 1: BackstageRecorder (segmentos meio-abertos, aborted/, lineage, retomada, export anual e fail-fast)', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'backstage-rec-test-'));
  try {
    // Run 1: steps (0, 20] selado, depois tenta (20, ...] e aborta
    const rec1 = new BackstageRecorder({
      baseDir: tmpRoot,
      runId: 'run_parent',
      forkStep: 0,
      coverageFromStep: 0,
      coverageFromDay: 1,
      coverageFromYear: 1,
      flushThresholdBytes: 1024,
    });

    const mkRec = (runId: string, step: number, seq: number, isAtt = false): BackstageRecord => ({
      runId,
      step,
      seq,
      year: 1,
      season: 'Primavera',
      day: 1,
      dayOfSeason: 1,
      system: isAtt ? 'events' : 'diplomacy',
      kind: isAtt ? 'attachment' : 'test_event',
      ...(isAtt ? { isAttachment: true as const, parentId: `c_${step}` } : { causeId: `c_${step}` }),
      summary: `msg_${step}_${seq}`,
    });

    rec1.onRecord(mkRec('run_parent', 5, 1, false));
    rec1.onRecord(mkRec('run_parent', 5, 2, true));
    rec1.onRecord(mkRec('run_parent', 20, 3, false));
    const sealed1 = rec1.sealSegment(20, 'hash_cp_20');
    assert.ok(sealed1);
    assert.equal(sealed1.file, 'seg_000000_000020.jsonl');
    assert.equal(sealed1.primaryRecordCount, 2);
    assert.equal(sealed1.attachmentCount, 1);

    // Tentativa abortada vai para aborted/ fora do segments do lineage.json
    rec1.onRecord(mkRec('run_parent', 25, 4, false));
    const abortedPath = rec1.abortRun('queda simulada');
    assert.ok(abortedPath && fs.existsSync(abortedPath));
    const parentManifest = loadLineageManifest(rec1.lineagePath);
    assert.equal(parentManifest.segments.length, 1);
    assert.equal(parentManifest.abortedAttempts.length, 1);
    assert.equal(parentManifest.completeCoverage, true);

    // Export anual conta apenas registros primários (!isAttachment)
    const summary1 = rec1.exportYearSummary(1);
    assert.equal(summary1.primaryRecordCount, 2);
    assert.equal(summary1.attachmentCount, 1);
    assert.ok(fs.existsSync(path.join(rec1.exportsDir, 'ano-01-detalhes.jsonl')));
    assert.ok(fs.existsSync(path.join(rec1.exportsDir, 'ano-01-resumo.json')));
    assert.ok(fs.existsSync(path.join(rec1.exportsDir, 'ano-01-resumo.md')));

    // Retomada a partir do checkpoint 20
    const rec2 = resumeBackstageFromCheckpoint({
      parentLineagePath: rec1.lineagePath,
      baseDir: tmpRoot,
      newRunId: 'run_child',
      forkStep: 20,
      checkpointHash: 'hash_cp_20',
      coverageFromDay: 1,
      coverageFromYear: 1,
    });
    rec2.onRecord(mkRec('run_child', 21, 1, false));
    rec2.close(30, 'hash_cp_30');

    const childManifest = loadLineageManifest(rec2.lineagePath);
    assert.equal(childManifest.parentRunId, 'run_parent');
    assert.equal(childManifest.forkStep, 20);
    assert.equal(childManifest.checkpointHash, 'hash_cp_20');
    assert.equal(childManifest.completeCoverage, true);

    const parentRecords = readSealedSegmentsChain(rec1.runDir);
    const childRecords = readSealedSegmentsChain(rec2.runDir);
    assert.equal(parentRecords.length, 3);
    assert.equal(childRecords.length, 1);
    assert.equal(childRecords[0].step, 21);

    // Falha de I/O injetada deve lançar BackstageFatalError (fail-fast)
    const faultyFs: BackstageFsOps = {
      mkdirSync: (t, o) => fs.mkdirSync(t, o),
      openSync: (t, f) => fs.openSync(t, f),
      writeSync: () => {
        throw new Error('ENOSPC: disk full');
      },
      fsyncSync: (fd) => fs.fsyncSync(fd),
      closeSync: (fd) => fs.closeSync(fd),
      renameSync: (a, b) => fs.renameSync(a, b),
      writeFileSync: (t, d, e) => fs.writeFileSync(t, d, e),
      readFileSync: (t, e) => fs.readFileSync(t, e),
      existsSync: (t) => fs.existsSync(t),
      readdirSync: (t) => fs.readdirSync(t),
      statSync: (t) => fs.statSync(t),
      unlinkSync: (t) => fs.unlinkSync(t),
    };

    assert.throws(
      () =>
        new BackstageRecorder({
          baseDir: tmpRoot,
          runId: 'run_faulty',
          fsOps: faultyFs,
        }),
      BackstageFatalError
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
