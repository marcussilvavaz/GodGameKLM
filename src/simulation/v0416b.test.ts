import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWorldState, stepWorld } from './engine';
import {
  computeWorldDeterminismHash,
  recordCoinDelta,
  recordBackstageAttachment,
  setBackstageSink,
  withBackstageCause,
  type BackstageRecord,
  type CoinDeltaCategory,
  type DailyLedgerReconciliation,
} from './backstageHistory';
import {
  clearActiveLedgerTracker,
  closeBackstageLedgerDay,
  initActiveLedgerTracker,
} from './backstageLedger';
import { BackstageRecorder } from '../testing/backstageRecorder';
import { createRng } from './mapGenerator';
import {
  triggerBountifulSeasonEvent,
  triggerMeteorFallEvent,
} from './worldEvents';
import {
  maybeGeneratePrayerDaily,
  applyPrayerReply,
  buildOfflinePrayerReply,
} from './prayers';
import { startSeasonalFestival } from './settlement6A';
import {
  grantNemesisKillRewards,
  NEMESIS_STRENGTH_IDS,
  NEMESIS_WEAKNESS_IDS,
} from './nemesis';
import { claimLootPouch, spawnLootPouch } from './monsters';

function withTempDir<T>(fn: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backstage-v0416b-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function makeMemorySink() {
  const records: BackstageRecord[] = [];
  const days: DailyLedgerReconciliation[] = [];
  return {
    runId: 'mem_v0416b',
    records,
    days,
    onRecord(r: BackstageRecord) {
      records.push(r);
    },
    onDayClose(d: DailyLedgerReconciliation) {
      days.push(d);
    },
  };
}

test('v0.41.6 Onda 2 · 1. Cobertura causal de eventos, orações, festivais e recompensas Nêmesis sem attachment_standalone', () => {
  const world = createWorldState(20260416);
  const sink = makeMemorySink();
  setBackstageSink(sink, { initialStep: 1, world });
  initActiveLedgerTracker(world);

  try {
    const rng = createRng(9911);
    const emit = (type: string, msg: string, target?: { x: number; y: number; agentId?: string; structureId?: string }) => {
      world.events.unshift({
        id: `evt_${world.nextId++}`,
        day: world.time.dayOfSeason,
        year: world.time.year,
        season: world.time.season,
        type: type as 'discovery',
        message: msg,
        ...(target ? { target } : {}),
      });
      recordBackstageAttachment('world.events', msg, {
        actorId: target?.agentId,
        targetId: target?.structureId,
        data: { type },
        time: world.time,
      });
    };

    // Bloco 5: Eventos mundiais + festival + oração
    triggerMeteorFallEvent(world, rng, emit);
    triggerBountifulSeasonEvent(world, rng, emit);
    if (!world.structures.some((s) => s.kind === 'campfire')) {
      const village = world.villages[0];
      world.structures.push({
        id: 'struct_campfire_test',
        kind: 'campfire',
        name: 'Fogueira Central',
        villageId: village.id,
        x: village.centerX,
        y: village.centerY,
        buildProgress: 100,
        complete: true,
        level: 1,
        targetLevel: 1,
        upgrading: false,
        capacity: 0,
        roofColor: '#C4603C',
        woodTone: '#8B5A3C',
        variant: 0,
      });
    }
    assert.equal(startSeasonalFestival(world, emit), true, 'Festival sazonal deveria iniciar');

    const prayer = maybeGeneratePrayerDaily(world, { force: true });
    assert.ok(prayer, 'Oração forçada deveria ser gerada');
    const reply = buildOfflinePrayerReply(prayer, 'cura e paz', 'bless');
    const applied = applyPrayerReply(world, prayer.id, reply);
    assert.ok(applied?.applied, 'Resposta à oração deveria ser aplicada');

    // Bloco 6: Abate de Nêmesis com fama/histórico de grupo e moeda
    const slayer = world.agents.find((a) => a.alive && a.species === 'human')!;
    const camp = world.goblinCamps?.[0];
    const nemesis = world.agents.find((a) => a.alive && a.species === 'goblin');
    if (nemesis && camp) {
      nemesis.nemesis = {
        rank: 1,
        epithet: 'o Cruel',
        strength: NEMESIS_STRENGTH_IDS[0],
        weakness: NEMESIS_WEAKNESS_IDS[0],
        promotedDay: world.time.totalDays,
        notoriety: 10,
        killsCount: 1,
        guildEncountersSurvived: 0,
        cheatedDeathUsed: false,
        deeds: [],
      };
      nemesis.alive = false;
      world.guildParties = world.guildParties ?? [];
      world.guildParties.push({
        id: 'gp_test_v0416b',
        name: 'Falcões de Teste',
        villageId: slayer.villageId ?? world.villages[0].id,
        fame: 0,
        leaderId: slayer.id,
        viceLeaderId: null,
        contractorIds: [],
        status: 'idle',
        activeQuestId: null,
        history: [],
      });
      grantNemesisKillRewards(world, nemesis, slayer, rng, {
        involvedPartyIds: ['gp_test_v0416b'],
        emitEvent: (t, m, tgt) => emit(t, m, tgt),
      });
    }

    // Fechamento do dia para verificar categorias de moedas
    const rec = closeBackstageLedgerDay(world);
    assert.ok(rec, 'Reconciliação diária deve existir');

    const prim = sink.records.filter((r) => !r.isAttachment);
    const standalone = prim.filter((r) => r.kind === 'attachment_standalone');
    assert.equal(
      standalone.length,
      0,
      `Nenhum evento deveria cair em attachment_standalone: ${standalone.map((s) => s.summary).join(' | ')}`
    );

    const kinds = new Set(prim.map((r) => `${r.system}::${r.kind}`));
    assert.ok(kinds.has('events::meteor_fall'), 'Deve registrar events::meteor_fall');
    assert.ok(kinds.has('events::bountiful_season'), 'Deve registrar events::bountiful_season');
    assert.ok(kinds.has('social::seasonal_festival'), 'Deve registrar social::seasonal_festival');
    assert.ok(kinds.has('faith::prayer_created'), 'Deve registrar faith::prayer_created');
    assert.ok(kinds.has('faith::prayer_replied'), 'Deve registrar faith::prayer_replied');

    if (nemesis && camp) {
      assert.ok(kinds.has('nemesis::nemesis_slain'), 'Deve registrar nemesis::nemesis_slain');
      const gpAttach = sink.records.find(
        (r) => r.isAttachment && r.attachmentTarget === 'guildParty.history'
      );
      assert.ok(gpAttach, 'Deve registrar attachment guildParty.history em grantNemesisKillRewards');
      assert.ok(
        rec.coinDeltasByCategory.loot_and_dungeons.minted > 0,
        'Recompensa de Nêmesis deve alimentar coinDeltasByCategory.loot_and_dungeons'
      );
    }
  } finally {
    clearActiveLedgerTracker();
    setBackstageSink(null);
  }
});

test('v0.41.6 Onda 2 · 2. Deltas diários de moedas por 6 categorias e resumo anual enriquecido', () => {
  withTempDir((tmpDir) => {
    const world = createWorldState(20260417);
    const recorder = new BackstageRecorder({
      baseDir: tmpDir,
      runId: 'test_coins_v0416b',
      forkStep: 0,
      coverageFromStep: 0,
      coverageFromDay: 1,
      coverageFromYear: 1,
    });
    setBackstageSink(recorder, { initialStep: 0, world });
    initActiveLedgerTracker(world);

    try {
      const categories: CoinDeltaCategory[] = [
        'stall_trade',
        'caravan_trade',
        'guild_contracts',
        'loot_and_dungeons',
        'lifecycle_spawn',
        'plunder_extortion_other',
      ];
      for (let i = 0; i < categories.length; i++) {
        recordCoinDelta(categories[i], (i + 1) * 10);
      }
      recordCoinDelta('stall_trade', -4);

      const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
      world.lootPouches = [];
      const spawned = spawnLootPouch(world, {
        x: hero.x,
        y: hero.y,
        coins: 17,
        rarity: 'Comum',
        sourceName: 'Teste',
      });
      claimLootPouch(world, hero, spawned);

      withBackstageCause(
        'diplomacy',
        'daily_trust_delta',
        { villageId: world.villages[0]?.id, time: world.time, summary: 'Teste diplomacia' },
        () => {
          recordBackstageAttachment('world.events', 'Anexo de diplomacia', { time: world.time });
        }
      );

      const rec = closeBackstageLedgerDay(world);
      assert.ok(rec);
      assert.equal(rec.coinDeltasByCategory.stall_trade.minted, 10);
      assert.equal(rec.coinDeltasByCategory.stall_trade.spent, 4);
      assert.equal(rec.coinDeltasByCategory.stall_trade.net, 6);
      assert.equal(rec.coinDeltasByCategory.caravan_trade.net, 20);
      assert.equal(rec.coinDeltasByCategory.guild_contracts.net, 30);
      // 40 manual + 17 via spawnLootPouch; claimLootPouch é transferência zero-net (sem dupla contagem).
      assert.equal(rec.coinDeltasByCategory.loot_and_dungeons.net, 40 + 17);
      assert.equal(rec.coinDeltasByCategory.lifecycle_spawn.net, 50);
      assert.equal(rec.coinDeltasByCategory.plunder_extortion_other.net, 60);

      recorder.close(1, computeWorldDeterminismHash(world));
      const summary = recorder.exportYearSummary(world.time.year);
      assert.equal(summary.standaloneAttachmentCount, 0);
      assert.equal(summary.standaloneRatePct, 0);
      assert.equal(summary.structuredPrimaryCount, summary.primaryRecordCount);
      assert.equal(summary.diplomacySummary.daily_trust_delta, 1);
      assert.equal(summary.ledgerSummary.coinDeltasByCategory.stall_trade.net, 6);
      assert.equal(summary.ledgerSummary.coinDeltasByCategory.loot_and_dungeons.net, 57);

      const md = fs.readFileSync(path.join(recorder.exportsDir, summary.files.summaryMd), 'utf8');
      assert.ok(md.includes('Deltas Diários de Moedas por Categoria'));
      assert.ok(md.includes('Resumo Causal de Diplomacia'));
      assert.ok(md.includes('stall_trade'));
    } finally {
      clearActiveLedgerTracker();
      setBackstageSink(null);
    }
  });
});

test('v0.41.6 Onda 2 · 3. Determinismo bit-a-bit OFF vs ON e 14/14 células reconciliadas', () => {
  const run = (on: boolean) => {
    const world = createWorldState(20260418);
    world.speed = 5;
    const sink = on ? makeMemorySink() : null;
    if (sink) {
      setBackstageSink(sink, { initialStep: 0, world });
      initActiveLedgerTracker(world);
    } else {
      clearActiveLedgerTracker();
      setBackstageSink(null);
    }
    try {
      for (let i = 0; i < 600; i++) {
        stepWorld(world, 0.05);
      }
      return { hash: computeWorldDeterminismHash(world), sink };
    } finally {
      clearActiveLedgerTracker();
      setBackstageSink(null);
    }
  };

  const off = run(false);
  const on = run(true);
  assert.equal(off.hash, on.hash, 'Hash de mundo deve ser idêntico bit-a-bit OFF vs ON');
  assert.ok(on.sink && on.sink.records.length > 0);
  for (const day of on.sink.days) {
    assert.equal(
      day.totalUnexplainedAbs,
      0,
      `Divergência no dia ${day.day}: ${JSON.stringify(day.divergentCells)}`
    );
  }
});
