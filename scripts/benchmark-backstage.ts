import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { Season } from '../src/types/world';
import { createWorldState, stepWorld } from '../src/simulation/engine';
import {
  computeWorldDeterminismHash,
  setBackstageSink,
} from '../src/simulation/backstageHistory';
import {
  clearActiveLedgerTracker,
  initActiveLedgerTracker,
} from '../src/simulation/backstageLedger';
import { BackstageRecorder } from '../src/testing/backstageRecorder';

const SEED = 20260416;
const DT = 0.05;
const SIM_SPEED = 5;
const MAX_STEPS = 40000;

function runSimulationYear(enableBackstage: boolean): {
  steps: number;
  elapsedMs: number;
  hash: string;
  rssMb: number;
  heapMb: number;
  recorder?: BackstageRecorder;
  tmpDir?: string;
} {
  const world = createWorldState(SEED);
  world.speed = SIM_SPEED;
  let recorder: BackstageRecorder | undefined;
  let tmpDir: string | undefined;

  if (enableBackstage) {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backstage-bench-'));
    recorder = new BackstageRecorder({
      baseDir: tmpDir,
      runId: 'bench_on',
      forkStep: 0,
      coverageFromStep: 0,
      coverageFromDay: 1,
      coverageFromYear: 1,
      checkpointHashProvider: () => computeWorldDeterminismHash(world),
    });
    setBackstageSink(recorder, { initialStep: 0, world });
    initActiveLedgerTracker(world);
  } else {
    clearActiveLedgerTracker();
    setBackstageSink(null);
  }

  let steps = 0;
  let lastSeason: Season | string = world.time.season;
  const startNs = process.hrtime.bigint();
  let peakRss = process.memoryUsage().rss;
  let peakHeap = process.memoryUsage().heapUsed;

  while (world.time.year < 2 && steps < MAX_STEPS) {
    stepWorld(world, DT);
    steps += 1;
    if (enableBackstage && recorder && world.time.season !== lastSeason && world.time.year < 2) {
      lastSeason = world.time.season;
      recorder.sealSegment(steps, computeWorldDeterminismHash(world));
    }
    if (steps % 200 === 0) {
      const mem = process.memoryUsage();
      if (mem.rss > peakRss) peakRss = mem.rss;
      if (mem.heapUsed > peakHeap) peakHeap = mem.heapUsed;
    }
  }

  const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;
  const hash = computeWorldDeterminismHash(world);

  if (enableBackstage && recorder) {
    recorder.close(steps, hash);
    clearActiveLedgerTracker();
    setBackstageSink(null);
  }

  return {
    steps,
    elapsedMs,
    hash,
    rssMb: peakRss / (1024 * 1024),
    heapMb: peakHeap / (1024 * 1024),
    recorder,
    tmpDir,
  };
}

function measureDirSizes(runDir: string): { rawBytes: number; gzBytes: number } {
  let rawBytes = 0;
  let gzBytes = 0;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.startsWith('seg_') && entry.name.endsWith('.jsonl')) {
        const buf = fs.readFileSync(full);
        rawBytes += buf.length;
        gzBytes += zlib.gzipSync(buf).length;
      }
    }
  };
  walk(runDir);
  return { rawBytes, gzBytes };
}

function main() {
  console.log(`=== Benchmark Histórico de Bastidores (Onda 1 · v0.41.6) ===`);
  console.log(`Seed: ${SEED} | dt: ${DT} | Meta: 1 ano completo (year 1 -> 2)`);

  const off = runSimulationYear(false);
  const on = runSimulationYear(true);

  const msPer1kOff = (off.elapsedMs / off.steps) * 1000;
  const msPer1kOn = (on.elapsedMs / on.steps) * 1000;
  const overheadPct = ((msPer1kOn - msPer1kOff) / msPer1kOff) * 100;

  console.log('\n--- Determinismo & Desempenho ---');
  console.log(`OFF: ${off.steps} steps em ${off.elapsedMs.toFixed(1)} ms (${msPer1kOff.toFixed(2)} ms/1k) | RSS peak ${off.rssMb.toFixed(1)} MB | Heap ${off.heapMb.toFixed(1)} MB | hash=${off.hash}`);
  console.log(`ON : ${on.steps} steps em ${on.elapsedMs.toFixed(1)} ms (${msPer1kOn.toFixed(2)} ms/1k) | RSS peak ${on.rssMb.toFixed(1)} MB | Heap ${on.heapMb.toFixed(1)} MB | hash=${on.hash}`);
  console.log(`Overhead: ${overheadPct.toFixed(2)}% | Hash igual bit-a-bit: ${off.hash === on.hash ? 'SIM' : 'NÃO'}`);

  if (on.recorder && on.tmpDir) {
    const stats = on.recorder.getStats();
    const { rawBytes, gzBytes } = measureDirSizes(on.recorder.runDir);
    const recs = on.recorder.getReconciliations();
    const totalDays = recs.length;

    console.log('\n--- Volume em Disco (segmentos JSONL) ---');
    const structured = Math.max(0, stats.totalPrimaryRecords - stats.totalStandaloneAttachments);
    const standalonePct =
      stats.totalPrimaryRecords > 0
        ? ((stats.totalStandaloneAttachments / stats.totalPrimaryRecords) * 100).toFixed(1)
        : '0.0';
    console.log(`Registros totais: ${stats.totalRecords} (primários=${stats.totalPrimaryRecords}, estruturados=${structured}, anexos=${stats.totalAttachments}, standalone=${stats.totalStandaloneAttachments} [${standalonePct}% dos primários])`);
    console.log(`Fluxos Ledger observados em memória: ${stats.totalLedgerFlowsObserved}`);
    console.log(`Dias fechados: ${totalDays} | Linhas/dia: ${(stats.totalRecords / Math.max(1, totalDays)).toFixed(1)}`);
    console.log(`Segmentos selados: ${stats.segmentsSealed}`);
    console.log(`Raw JSONL: ${(rawBytes / 1024).toFixed(1)} KB | gzip: ${(gzBytes / 1024).toFixed(1)} KB | ratio: ${((gzBytes / Math.max(1, rawBytes)) * 100).toFixed(1)}%`);

    console.log('\n--- Reconciliação dos 7 Compartimentos (14 células) ---');
    const agg = new Map<string, { sum: number; maxAbs: number; days: number }>();
    const sampleDivergences: string[] = [];
    for (const r of recs) {
      for (const row of r.rows) {
        const key = `${row.compartment}::${row.resource}`;
        const cur = agg.get(key) ?? { sum: 0, maxAbs: 0, days: 0 };
        cur.sum = Math.round((cur.sum + row.unexplainedDelta) * 1000) / 1000;
        const abs = Math.abs(row.unexplainedDelta);
        if (abs > cur.maxAbs) cur.maxAbs = abs;
        if (abs > 0.001) {
          cur.days += 1;
          if (sampleDivergences.length < 25) {
            sampleDivergences.push(
              `  [D${r.day} ${r.season}] ${key}: open=${row.opening} in=${row.inbound} out=${row.outbound} exp=${row.expectedClosing} act=${row.actualClosing} Δ=${row.unexplainedDelta}`
            );
          }
        }
        agg.set(key, cur);
      }
    }
    let totalDivergentCells = 0;
    for (const [key, v] of agg.entries()) {
      const ok = v.days === 0;
      if (!ok) totalDivergentCells += 1;
      console.log(`  ${ok ? 'OK ' : 'DIV'} ${key.padEnd(28)} sumΔ=${String(v.sum).padStart(8)} max|Δ|=${String(v.maxAbs).padStart(8)} dias=${v.days}`);
    }
    if (sampleDivergences.length > 0) {
      console.log('\nAmostra de divergências:');
      for (const line of sampleDivergences) console.log(line);
    }

    const firstCoins = recs[0]?.coinsAggregate;
    const lastCoins = recs[recs.length - 1]?.coinsAggregate;
    if (firstCoins && lastCoins) {
      console.log(`\nMoedas agregado diário: início=${firstCoins.total} (ag=${firstCoins.agentsAlive}, stalls=${firstCoins.stalls}, caravan=${firstCoins.caravan}, pouches=${firstCoins.lootPouches}) -> fim=${lastCoins.total} (ag=${lastCoins.agentsAlive}, stalls=${lastCoins.stalls}, caravan=${lastCoins.caravan}, pouches=${lastCoins.lootPouches})`);
    }
    const coinCats = new Map<string, { minted: number; spent: number; net: number }>();
    for (const r of recs) {
      if (!r.coinDeltasByCategory) continue;
      for (const [cat, entry] of Object.entries(r.coinDeltasByCategory)) {
        const cur = coinCats.get(cat) ?? { minted: 0, spent: 0, net: 0 };
        cur.minted += entry.minted;
        cur.spent += entry.spent;
        cur.net += entry.net;
        coinCats.set(cat, cur);
      }
    }
    console.log('\n--- Deltas de Moedas por Categoria ---');
    let netSum = 0;
    for (const [cat, v] of coinCats.entries()) {
      netSum += v.net;
      console.log(`  ${cat.padEnd(26)} minted=${String(v.minted).padStart(6)} spent=${String(v.spent).padStart(6)} net=${String(v.net).padStart(6)}`);
    }
    console.log(`  ${'TOTAL CATEGORIZADO'.padEnd(26)} net=${netSum}`);

    console.log('\n--- Top 20 system::kind por volume ---');
    for (const item of stats.ranking.slice(0, 20)) {
      console.log(`  ${item.key.padEnd(42)} ${String(item.count).padStart(6)} regs  ${(item.bytes / 1024).toFixed(1).padStart(7)} KB`);
    }

    // Amostra de attachment_standalone restantes (se houver) para diagnóstico rápido
    if (stats.totalStandaloneAttachments > 0) {
      const exportsSummaryPath = path.join(on.recorder.exportsDir, 'ano-01-detalhes.jsonl');
      if (fs.existsSync(exportsSummaryPath)) {
        const lines = fs.readFileSync(exportsSummaryPath, 'utf8').split('\n').filter(Boolean);
        const byTarget = new Map<string, { count: number; sample: string }>();
        for (const l of lines) {
          const rec = JSON.parse(l) as { kind: string; attachmentTarget?: string; summary?: string; data?: { type?: string } };
          if (rec.kind !== 'attachment_standalone') continue;
          const k = `${rec.attachmentTarget ?? '?'}::${rec.data?.type ?? '-'}`;
          const prev = byTarget.get(k) ?? { count: 0, sample: (rec.summary ?? '').slice(0, 90) };
          prev.count += 1;
          byTarget.set(k, prev);
        }
        console.log('\n--- Diagnóstico attachment_standalone restantes ---');
        for (const [k, v] of Array.from(byTarget.entries()).sort((a, b) => b[1].count - a[1].count).slice(0, 12)) {
          console.log(`  ${k.padEnd(32)} ${String(v.count).padStart(5)}  ex: ${v.sample}`);
        }
      }
    }

    // Export check
    const exportsPath = path.join(on.recorder.exportsDir);
    const exportedFiles = fs.existsSync(exportsPath) ? fs.readdirSync(exportsPath) : [];
    console.log(`\nArquivos exportados (${exportedFiles.length}): ${exportedFiles.join(', ')}`);

    fs.rmSync(on.tmpDir, { recursive: true, force: true });

    if (off.hash !== on.hash) {
      console.error('FALHA: hash divergente OFF vs ON!');
      process.exitCode = 1;
    } else if (totalDivergentCells > 0) {
      console.log(`\nATENÇÃO: ${totalDivergentCells} célula(s) apresentaram divergência.`);
    }
  }
}

main();
