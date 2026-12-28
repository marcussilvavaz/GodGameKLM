import fs from 'node:fs';
import path from 'node:path';
import type { Season } from '../types/world';
import type {
  BackstageRecord,
  BackstageSink,
  CoinDeltaCategory,
  CoinDeltaSummary,
  DailyLedgerReconciliation,
  LedgerCompartment,
  LedgerFlowEntry,
  LedgerResource,
} from '../simulation/backstageHistory';

/**
 * Gravador Node-only do Histórico de Bastidores (v0.41.6 · Onda 1).
 *
 * - NUNCA importar este módulo em código browser (`src/simulation/`, `src/components/`, etc.).
 * - Segmentos meio-abertos `(fromStep, toStep]`:
 *   - ativo: `seg_<from6>_active.jsonl`
 *   - selado: `seg_<from6>_<to6>.jsonl` via flush -> fsync -> close -> rename -> lineage.json atômico
 * - Tentativas abortadas vão para `aborted/` fora do `lineage.json` principal.
 * - Fail-fast: qualquer erro de I/O lança `BackstageFatalError` (nunca engolido).
 */

export class BackstageFatalError extends Error {
  public readonly causeError?: unknown;

  constructor(message: string, causeError?: unknown) {
    super(message);
    this.name = 'BackstageFatalError';
    this.causeError = causeError;
  }
}

export interface BackstageFsOps {
  mkdirSync(target: string, options?: { recursive?: boolean }): void;
  openSync(target: string, flags: string): number;
  writeSync(fd: number, data: string): number;
  fsyncSync(fd: number): void;
  closeSync(fd: number): void;
  renameSync(oldPath: string, newPath: string): void;
  writeFileSync(target: string, data: string, encoding: BufferEncoding): void;
  readFileSync(target: string, encoding: BufferEncoding): string;
  existsSync(target: string): boolean;
  readdirSync(target: string): string[];
  statSync(target: string): { size: number };
  unlinkSync(target: string): void;
}

const DEFAULT_FS_OPS: BackstageFsOps = {
  mkdirSync: (target, options) => fs.mkdirSync(target, options),
  openSync: (target, flags) => fs.openSync(target, flags),
  writeSync: (fd, data) => fs.writeSync(fd, data, null, 'utf8'),
  fsyncSync: (fd) => fs.fsyncSync(fd),
  closeSync: (fd) => fs.closeSync(fd),
  renameSync: (oldPath, newPath) => fs.renameSync(oldPath, newPath),
  writeFileSync: (target, data, encoding) => fs.writeFileSync(target, data, encoding),
  readFileSync: (target, encoding) => fs.readFileSync(target, encoding),
  existsSync: (target) => fs.existsSync(target),
  readdirSync: (target) => fs.readdirSync(target),
  statSync: (target) => fs.statSync(target),
  unlinkSync: (target) => fs.unlinkSync(target),
};

export interface BackstageSegmentMeta {
  file: string;
  fromStep: number;
  toStep: number;
  recordCount: number;
  primaryRecordCount: number;
  attachmentCount: number;
  minYear: number | null;
  maxYear: number | null;
  minDay: number | null;
  maxDay: number | null;
  bytes: number;
  checkpointHash?: string;
}

export interface BackstageLineageManifest {
  formatVersion: 1;
  runId: string;
  parentRunId: string | null;
  forkStep: number;
  checkpointHash: string | null;
  coverageFromStep: number;
  coverageFromDay: number;
  coverageFromYear: number;
  completeCoverage: boolean;
  segments: BackstageSegmentMeta[];
  abortedAttempts: Array<{
    file: string;
    reason: string;
    fromStep: number;
    lastStep: number;
    abortedAtIso: string;
  }>;
  updatedAtIso: string;
}

export interface BackstageYearSummary {
  year: number;
  runId: string;
  coverageFromStep: number;
  coverageFromDay: number;
  coverageFromYear: number;
  completeCoverage: boolean;
  primaryRecordCount: number;
  structuredPrimaryCount: number;
  attachmentCount: number;
  standaloneAttachmentCount: number;
  standaloneRatePct: number;
  totalLines: number;
  bySystem: Record<string, number>;
  bySystemKind: Array<{ key: string; count: number; bytes: number }>;
  diplomacySummary: Record<string, number>;
  daysObserved: number;
  ledgerSummary: {
    daysClosed: number;
    totalUnexplainedAbs: number;
    maxSingleDayUnexplainedAbs: number;
    divergentDays: Array<{
      day: number;
      season: Season;
      totalUnexplainedAbs: number;
      divergentCells: DailyLedgerReconciliation['divergentCells'];
    }>;
    totalsByCell: Array<{
      compartment: Exclude<LedgerCompartment, 'external'>;
      resource: LedgerResource;
      unexplainedDeltaSum: number;
      maxAbsDelta: number;
      daysWithDelta: number;
    }>;
    externalTotals: Record<
      LedgerResource,
      { created: number; consumed: number; discarded_overflow: number }
    >;
    coinsAggregateStart: DailyLedgerReconciliation['coinsAggregate'] | null;
    coinsAggregateEnd: DailyLedgerReconciliation['coinsAggregate'] | null;
    coinDeltasByCategory: Record<CoinDeltaCategory, CoinDeltaSummary>;
  };
  files: {
    detailsJsonl: string;
    summaryJson: string;
    summaryMd: string;
  };
}

export interface BackstageRecorderOptions {
  baseDir: string;
  runId: string;
  parentRunId?: string | null;
  forkStep?: number;
  checkpointHash?: string | null;
  coverageFromStep?: number;
  coverageFromDay?: number;
  coverageFromYear?: number;
  flushThresholdBytes?: number;
  fsOps?: BackstageFsOps;
  onYearExport?: (summary: BackstageYearSummary) => void;
  checkpointHashProvider?: () => string | null;
}

function pad6(n: number): string {
  const safe = Math.max(0, Math.floor(n));
  return String(safe).padStart(6, '0');
}

function pad2(n: number): string {
  const safe = Math.max(0, Math.floor(n));
  return String(safe).padStart(2, '0');
}

function formatYearFilePrefix(year: number): string {
  return `ano-${pad2(year)}`;
}

function createEmptyExternalTotals(): Record<
  LedgerResource,
  { created: number; consumed: number; discarded_overflow: number }
> {
  return {
    food: { created: 0, consumed: 0, discarded_overflow: 0 },
    wood: { created: 0, consumed: 0, discarded_overflow: 0 },
    pelts: { created: 0, consumed: 0, discarded_overflow: 0 },
    herbs: { created: 0, consumed: 0, discarded_overflow: 0 },
    medicine: { created: 0, consumed: 0, discarded_overflow: 0 },
    plunder: { created: 0, consumed: 0, discarded_overflow: 0 },
    pouch_count: { created: 0, consumed: 0, discarded_overflow: 0 },
  };
}

const ALL_COIN_CATEGORIES: readonly CoinDeltaCategory[] = [
  'stall_trade',
  'caravan_trade',
  'guild_contracts',
  'loot_and_dungeons',
  'lifecycle_spawn',
  'plunder_extortion_other',
];

function createEmptyCoinCategoryTotals(): Record<CoinDeltaCategory, CoinDeltaSummary> {
  return {
    stall_trade: { minted: 0, spent: 0, net: 0 },
    caravan_trade: { minted: 0, spent: 0, net: 0 },
    guild_contracts: { minted: 0, spent: 0, net: 0 },
    loot_and_dungeons: { minted: 0, spent: 0, net: 0 },
    lifecycle_spawn: { minted: 0, spent: 0, net: 0 },
    plunder_extortion_other: { minted: 0, spent: 0, net: 0 },
  };
}

interface ActiveSegmentState {
  fromStep: number;
  fileName: string;
  filePath: string;
  fd: number;
  buffer: string;
  bufferBytes: number;
  writtenBytes: number;
  recordCount: number;
  primaryRecordCount: number;
  attachmentCount: number;
  minYear: number | null;
  maxYear: number | null;
  minDay: number | null;
  maxDay: number | null;
  lastStep: number;
}

export class BackstageRecorder implements BackstageSink {
  public readonly runId: string;
  public readonly runDir: string;
  public readonly abortedDir: string;
  public readonly exportsDir: string;
  public readonly lineagePath: string;

  private readonly fsOps: BackstageFsOps;
  private readonly flushThresholdBytes: number;
  private readonly onYearExport?: (summary: BackstageYearSummary) => void;
  private readonly checkpointHashProvider?: () => string | null;

  private manifest: BackstageLineageManifest;
  private activeSegment: ActiveSegmentState | null = null;
  private closed = false;
  private aborted = false;

  private readonly reconciliations: DailyLedgerReconciliation[] = [];
  private readonly keyCounts = new Map<string, { count: number; bytes: number }>();
  private totalRecords = 0;
  private totalPrimaryRecords = 0;
  private totalAttachments = 0;
  private totalStandaloneAttachments = 0;
  private totalLedgerFlowsObserved = 0;
  private lastKnownStep = 0;

  constructor(options: BackstageRecorderOptions) {
    this.fsOps = options.fsOps ?? DEFAULT_FS_OPS;
    this.runId = options.runId;
    this.runDir = path.join(options.baseDir, options.runId);
    this.abortedDir = path.join(this.runDir, 'aborted');
    this.exportsDir = path.join(this.runDir, 'exports');
    this.lineagePath = path.join(this.runDir, 'lineage.json');
    this.flushThresholdBytes = Math.max(1024, options.flushThresholdBytes ?? 32 * 1024);
    this.onYearExport = options.onYearExport;
    this.checkpointHashProvider = options.checkpointHashProvider;

    const forkStep = Math.max(0, Math.floor(options.forkStep ?? 0));
    const coverageFromStep = Math.max(0, Math.floor(options.coverageFromStep ?? forkStep));
    const coverageFromDay = Math.max(1, Math.floor(options.coverageFromDay ?? 1));
    const coverageFromYear = Math.max(1, Math.floor(options.coverageFromYear ?? 1));
    const completeCoverage =
      coverageFromStep === 0 && coverageFromDay === 1 && coverageFromYear === 1;

    this.lastKnownStep = forkStep;

    this.manifest = {
      formatVersion: 1,
      runId: this.runId,
      parentRunId: options.parentRunId ?? null,
      forkStep,
      checkpointHash: options.checkpointHash ?? null,
      coverageFromStep,
      coverageFromDay,
      coverageFromYear,
      completeCoverage,
      segments: [],
      abortedAttempts: [],
      updatedAtIso: new Date().toISOString(),
    };

    try {
      this.fsOps.mkdirSync(this.runDir, { recursive: true });
      this.fsOps.mkdirSync(this.abortedDir, { recursive: true });
      this.fsOps.mkdirSync(this.exportsDir, { recursive: true });
      this.writeLineageAtomic();
      this.openNextSegment(forkStep);
    } catch (err) {
      throw new BackstageFatalError(
        `Falha ao inicializar BackstageRecorder em "${this.runDir}": ${err instanceof Error ? err.message : String(err)}`,
        err
      );
    }
  }

  private wrapIo<T>(label: string, fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      if (err instanceof BackstageFatalError) throw err;
      throw new BackstageFatalError(
        `Falha de I/O no Histórico de Bastidores (${label}): ${err instanceof Error ? err.message : String(err)}`,
        err
      );
    }
  }

  private openNextSegment(fromStep: number): void {
    const fileName = `seg_${pad6(fromStep)}_active.jsonl`;
    const filePath = path.join(this.runDir, fileName);
    const fd = this.wrapIo(`openSync ${fileName}`, () => this.fsOps.openSync(filePath, 'w'));
    this.activeSegment = {
      fromStep,
      fileName,
      filePath,
      fd,
      buffer: '',
      bufferBytes: 0,
      writtenBytes: 0,
      recordCount: 0,
      primaryRecordCount: 0,
      attachmentCount: 0,
      minYear: null,
      maxYear: null,
      minDay: null,
      maxDay: null,
      lastStep: fromStep,
    };
  }

  private flushBuffer(seg: ActiveSegmentState): void {
    if (seg.buffer.length === 0) return;
    const chunk = seg.buffer;
    const chunkBytes = seg.bufferBytes;
    seg.buffer = '';
    seg.bufferBytes = 0;
    this.wrapIo(`writeSync ${seg.fileName}`, () => {
      this.fsOps.writeSync(seg.fd, chunk);
    });
    seg.writtenBytes += chunkBytes;
  }

  private writeLineageAtomic(): void {
    this.manifest.updatedAtIso = new Date().toISOString();
    const payload = JSON.stringify(this.manifest, null, 2);
    const tmpPath = `${this.lineagePath}.tmp`;
    this.wrapIo('writeLineageAtomic', () => {
      const fd = this.fsOps.openSync(tmpPath, 'w');
      try {
        this.fsOps.writeSync(fd, payload);
        this.fsOps.fsyncSync(fd);
      } finally {
        this.fsOps.closeSync(fd);
      }
      this.fsOps.renameSync(tmpPath, this.lineagePath);
    });
  }

  public onRecord(record: BackstageRecord): void {
    if (this.closed || this.aborted) return;
    if (!this.activeSegment) {
      throw new BackstageFatalError('Tentativa de gravar registro sem segmento ativo.');
    }
    const seg = this.activeSegment;
    const line = `${JSON.stringify(record)}\n`;
    const byteLen = Buffer.byteLength(line, 'utf8');

    seg.buffer += line;
    seg.bufferBytes += byteLen;
    seg.recordCount += 1;
    if (record.step > seg.lastStep) seg.lastStep = record.step;
    if (record.step > this.lastKnownStep) this.lastKnownStep = record.step;
    if (seg.minYear === null || record.year < seg.minYear) seg.minYear = record.year;
    if (seg.maxYear === null || record.year > seg.maxYear) seg.maxYear = record.year;
    if (seg.minDay === null || record.day < seg.minDay) seg.minDay = record.day;
    if (seg.maxDay === null || record.day > seg.maxDay) seg.maxDay = record.day;

    this.totalRecords += 1;
    if (record.isAttachment) {
      seg.attachmentCount += 1;
      this.totalAttachments += 1;
    } else {
      seg.primaryRecordCount += 1;
      this.totalPrimaryRecords += 1;
      if (record.kind === 'attachment_standalone') {
        this.totalStandaloneAttachments += 1;
      }
    }

    const key = `${record.system}::${record.kind}`;
    const existing = this.keyCounts.get(key);
    if (existing) {
      existing.count += 1;
      existing.bytes += byteLen;
    } else {
      this.keyCounts.set(key, { count: 1, bytes: byteLen });
    }

    if (seg.bufferBytes >= this.flushThresholdBytes) {
      this.flushBuffer(seg);
    }
  }

  public onLedgerFlow(_flow: LedgerFlowEntry): void {
    if (this.closed || this.aborted) return;
    this.totalLedgerFlowsObserved += 1;
  }

  public onDayClose(reconciliation: DailyLedgerReconciliation): void {
    if (this.closed || this.aborted) return;
    this.reconciliations.push(reconciliation);
    if (reconciliation.step > this.lastKnownStep) this.lastKnownStep = reconciliation.step;
  }

  public onYearClose(year: number, step: number, _day: number, _season: Season): void {
    if (this.closed || this.aborted) return;
    const cpHash = this.checkpointHashProvider?.() ?? undefined;
    this.sealSegment(step, cpHash);
    const summary = this.exportYearSummary(year);
    this.onYearExport?.(summary);
  }

  /**
   * Sela o segmento ativo `(fromStep, toStep]`:
   * flush -> fsync -> close -> rename -> atualização atômica de `lineage.json`.
   * Abre automaticamente o próximo segmento a partir de `toStep`.
   */
  public sealSegment(
    toStep: number,
    checkpointHash?: string,
    options?: { reopenNext?: boolean }
  ): BackstageSegmentMeta | null {
    if (this.aborted || this.closed || !this.activeSegment) return null;
    const seg = this.activeSegment;
    const sealedToStep = Math.max(seg.fromStep, Math.floor(toStep), seg.lastStep);
    const sealedName = `seg_${pad6(seg.fromStep)}_${pad6(sealedToStep)}.jsonl`;
    const sealedPath = path.join(this.runDir, sealedName);

    this.flushBuffer(seg);
    this.wrapIo(`fsyncSync ${seg.fileName}`, () => this.fsOps.fsyncSync(seg.fd));
    this.wrapIo(`closeSync ${seg.fileName}`, () => this.fsOps.closeSync(seg.fd));
    this.wrapIo(`renameSync ${seg.fileName} -> ${sealedName}`, () =>
      this.fsOps.renameSync(seg.filePath, sealedPath)
    );

    const meta: BackstageSegmentMeta = {
      file: sealedName,
      fromStep: seg.fromStep,
      toStep: sealedToStep,
      recordCount: seg.recordCount,
      primaryRecordCount: seg.primaryRecordCount,
      attachmentCount: seg.attachmentCount,
      minYear: seg.minYear,
      maxYear: seg.maxYear,
      minDay: seg.minDay,
      maxDay: seg.maxDay,
      bytes: seg.writtenBytes,
      ...(checkpointHash ? { checkpointHash } : {}),
    };

    this.manifest.segments.push(meta);
    if (checkpointHash && !this.manifest.checkpointHash) {
      this.manifest.checkpointHash = checkpointHash;
    }
    this.writeLineageAtomic();

    this.activeSegment = null;
    if (options?.reopenNext !== false) {
      this.openNextSegment(sealedToStep);
    }
    return meta;
  }

  /**
   * Isola o segmento ativo em `aborted/` sem contaminar `segments` do `lineage.json`.
   */
  public abortRun(reason: string): string | null {
    if (this.aborted) return null;
    this.aborted = true;
    this.closed = true;
    const seg = this.activeSegment;
    this.activeSegment = null;
    if (!seg) return null;

    let movedFile: string | null = null;
    try {
      this.flushBuffer(seg);
      this.fsOps.fsyncSync(seg.fd);
    } catch {
      // Melhor esforço ao isolar tentativa abortada
    }
    try {
      this.fsOps.closeSync(seg.fd);
    } catch {
      // Segue para isolamento
    }

    const abortName = `seg_${pad6(seg.fromStep)}_${pad6(seg.lastStep)}_aborted_${Date.now()}.jsonl`;
    const abortPath = path.join(this.abortedDir, abortName);
    this.wrapIo(`isolate aborted ${seg.fileName}`, () => {
      if (this.fsOps.existsSync(seg.filePath)) {
        this.fsOps.renameSync(seg.filePath, abortPath);
        movedFile = abortName;
      }
    });

    if (movedFile) {
      this.manifest.abortedAttempts.push({
        file: path.join('aborted', movedFile),
        reason,
        fromStep: seg.fromStep,
        lastStep: seg.lastStep,
        abortedAtIso: new Date().toISOString(),
      });
      this.writeLineageAtomic();
    }
    return movedFile ? abortPath : null;
  }

  /**
   * Fecha o gravador selando o segmento ativo final.
   */
  public close(finalStep?: number, checkpointHash?: string): void {
    if (this.closed) return;
    const toStep = Math.max(this.lastKnownStep, Math.floor(finalStep ?? this.lastKnownStep));
    this.sealSegment(toStep, checkpointHash, { reopenNext: false });
    this.closed = true;
  }

  public getManifest(): BackstageLineageManifest {
    return JSON.parse(JSON.stringify(this.manifest)) as BackstageLineageManifest;
  }

  public getReconciliations(): readonly DailyLedgerReconciliation[] {
    return this.reconciliations;
  }

  public getStats(): {
    totalRecords: number;
    totalPrimaryRecords: number;
    totalAttachments: number;
    totalStandaloneAttachments: number;
    totalLedgerFlowsObserved: number;
    totalBytesOnDisk: number;
    segmentsSealed: number;
    ranking: Array<{ key: string; count: number; bytes: number }>;
  } {
    let totalBytesOnDisk = 0;
    for (const seg of this.manifest.segments) {
      totalBytesOnDisk += seg.bytes;
    }
    if (this.activeSegment) {
      totalBytesOnDisk += this.activeSegment.writtenBytes + this.activeSegment.bufferBytes;
    }
    const ranking = Array.from(this.keyCounts.entries())
      .map(([key, v]) => ({ key, count: v.count, bytes: v.bytes }))
      .sort((a, b) => b.bytes - a.bytes || b.count - a.count);
    return {
      totalRecords: this.totalRecords,
      totalPrimaryRecords: this.totalPrimaryRecords,
      totalAttachments: this.totalAttachments,
      totalStandaloneAttachments: this.totalStandaloneAttachments,
      totalLedgerFlowsObserved: this.totalLedgerFlowsObserved,
      totalBytesOnDisk,
      segmentsSealed: this.manifest.segments.length,
      ranking,
    };
  }

  private readAllRecordsForYear(year: number): BackstageRecord[] {
    const out: BackstageRecord[] = [];
    for (const seg of this.manifest.segments) {
      if (seg.minYear !== null && seg.maxYear !== null && (year < seg.minYear || year > seg.maxYear)) {
        continue;
      }
      const segPath = path.join(this.runDir, seg.file);
      const raw = this.wrapIo(`readFileSync ${seg.file}`, () =>
        this.fsOps.readFileSync(segPath, 'utf8')
      );
      const lines = raw.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const parsed = JSON.parse(line) as BackstageRecord;
        if (parsed.year === year) out.push(parsed);
      }
    }
    if (this.activeSegment) {
      this.flushBuffer(this.activeSegment);
      const segPath = this.activeSegment.filePath;
      if (this.fsOps.existsSync(segPath)) {
        const raw = this.wrapIo(`readFileSync ${this.activeSegment.fileName}`, () =>
          this.fsOps.readFileSync(segPath, 'utf8')
        );
        const lines = raw.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (!line) continue;
          const parsed = JSON.parse(line) as BackstageRecord;
          if (parsed.year === year) out.push(parsed);
        }
      }
    }
    return out;
  }

  /**
   * Exporta os arquivos anuais obrigatórios:
   * - `ano-XX-detalhes.jsonl`
   * - `ano-XX-resumo.json`
   * - `ano-XX-resumo.md`
   *
   * Conta APENAS registros primários (`!r.isAttachment`) nos totais de eventos.
   */
  public exportYearSummary(year: number): BackstageYearSummary {
    const prefix = formatYearFilePrefix(year);
    const detailsName = `${prefix}-detalhes.jsonl`;
    const summaryJsonName = `${prefix}-resumo.json`;
    const summaryMdName = `${prefix}-resumo.md`;

    const detailsPath = path.join(this.exportsDir, detailsName);
    const summaryJsonPath = path.join(this.exportsDir, summaryJsonName);
    const summaryMdPath = path.join(this.exportsDir, summaryMdName);

    const records = this.readAllRecordsForYear(year);
    let primaryRecordCount = 0;
    let attachmentCount = 0;
    let standaloneAttachmentCount = 0;
    const bySystem: Record<string, number> = {};
    const diplomacySummary: Record<string, number> = {};
    const byKey = new Map<string, { count: number; bytes: number }>();
    const daysSet = new Set<number>();

    const detailLines: string[] = [];
    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      const line = JSON.stringify(r);
      const byteLen = Buffer.byteLength(line, 'utf8') + 1;
      detailLines.push(line);
      daysSet.add(r.day);

      if (r.isAttachment) {
        attachmentCount += 1;
      } else {
        primaryRecordCount += 1;
        if (r.kind === 'attachment_standalone') standaloneAttachmentCount += 1;
        bySystem[r.system] = (bySystem[r.system] ?? 0) + 1;
        if (r.system === 'diplomacy') {
          diplomacySummary[r.kind] = (diplomacySummary[r.kind] ?? 0) + 1;
        }
      }
      const key = `${r.system}::${r.kind}`;
      const existing = byKey.get(key);
      if (existing) {
        existing.count += 1;
        existing.bytes += byteLen;
      } else {
        byKey.set(key, { count: 1, bytes: byteLen });
      }
    }

    const yearRecs = this.reconciliations.filter((rc) => rc.year === year);
    let totalUnexplainedAbs = 0;
    let maxSingleDayUnexplainedAbs = 0;
    const divergentDays: BackstageYearSummary['ledgerSummary']['divergentDays'] = [];
    const cellAgg = new Map<
      string,
      {
        compartment: Exclude<LedgerCompartment, 'external'>;
        resource: LedgerResource;
        unexplainedDeltaSum: number;
        maxAbsDelta: number;
        daysWithDelta: number;
      }
    >();
    const externalTotals = createEmptyExternalTotals();
    const coinDeltasByCategory = createEmptyCoinCategoryTotals();

    for (const rc of yearRecs) {
      totalUnexplainedAbs += rc.totalUnexplainedAbs;
      if (rc.totalUnexplainedAbs > maxSingleDayUnexplainedAbs) {
        maxSingleDayUnexplainedAbs = rc.totalUnexplainedAbs;
      }
      if (rc.divergentCells.length > 0) {
        divergentDays.push({
          day: rc.day,
          season: rc.season,
          totalUnexplainedAbs: rc.totalUnexplainedAbs,
          divergentCells: rc.divergentCells,
        });
      }
      for (const row of rc.rows) {
        const k = `${row.compartment}::${row.resource}`;
        const prev = cellAgg.get(k) ?? {
          compartment: row.compartment,
          resource: row.resource,
          unexplainedDeltaSum: 0,
          maxAbsDelta: 0,
          daysWithDelta: 0,
        };
        prev.unexplainedDeltaSum = Math.round((prev.unexplainedDeltaSum + row.unexplainedDelta) * 1000) / 1000;
        const absD = Math.abs(row.unexplainedDelta);
        if (absD > prev.maxAbsDelta) prev.maxAbsDelta = absD;
        if (absD > 0.001) prev.daysWithDelta += 1;
        cellAgg.set(k, prev);
      }
      for (const res of Object.keys(externalTotals) as LedgerResource[]) {
        externalTotals[res].created += rc.externalTotals[res].created;
        externalTotals[res].consumed += rc.externalTotals[res].consumed;
        externalTotals[res].discarded_overflow += rc.externalTotals[res].discarded_overflow;
      }
      if (rc.coinDeltasByCategory) {
        for (const cat of ALL_COIN_CATEGORIES) {
          const entry = rc.coinDeltasByCategory[cat];
          if (!entry) continue;
          coinDeltasByCategory[cat].minted += entry.minted;
          coinDeltasByCategory[cat].spent += entry.spent;
          coinDeltasByCategory[cat].net += entry.net;
        }
      }
    }

    const bySystemKind = Array.from(byKey.entries())
      .map(([key, v]) => ({ key, count: v.count, bytes: v.bytes }))
      .sort((a, b) => b.bytes - a.bytes || b.count - a.count);

    const structuredPrimaryCount = Math.max(0, primaryRecordCount - standaloneAttachmentCount);
    const standaloneRatePct =
      primaryRecordCount > 0
        ? Math.round((standaloneAttachmentCount / primaryRecordCount) * 1000) / 10
        : 0;

    const summary: BackstageYearSummary = {
      year,
      runId: this.runId,
      coverageFromStep: this.manifest.coverageFromStep,
      coverageFromDay: this.manifest.coverageFromDay,
      coverageFromYear: this.manifest.coverageFromYear,
      completeCoverage: this.manifest.completeCoverage,
      primaryRecordCount,
      structuredPrimaryCount,
      attachmentCount,
      standaloneAttachmentCount,
      standaloneRatePct,
      totalLines: records.length,
      bySystem,
      bySystemKind,
      diplomacySummary,
      daysObserved: daysSet.size,
      ledgerSummary: {
        daysClosed: yearRecs.length,
        totalUnexplainedAbs: Math.round(totalUnexplainedAbs * 1000) / 1000,
        maxSingleDayUnexplainedAbs: Math.round(maxSingleDayUnexplainedAbs * 1000) / 1000,
        divergentDays,
        totalsByCell: Array.from(cellAgg.values()),
        externalTotals,
        coinsAggregateStart: yearRecs.length > 0 ? yearRecs[0].coinsAggregate : null,
        coinsAggregateEnd: yearRecs.length > 0 ? yearRecs[yearRecs.length - 1].coinsAggregate : null,
        coinDeltasByCategory,
      },
      files: {
        detailsJsonl: detailsName,
        summaryJson: summaryJsonName,
        summaryMd: summaryMdName,
      },
    };

    const mdLines: string[] = [
      `# Histórico de Bastidores — Ano ${year}`,
      '',
      `- **runId:** \`${this.runId}\``,
      `- **Cobertura completa:** ${summary.completeCoverage ? 'SIM' : 'NÃO'} (a partir do step ${summary.coverageFromStep}, dia ${summary.coverageFromDay}, ano ${summary.coverageFromYear})`,
      `- **Eventos primários (sem anexos duplicados):** ${summary.primaryRecordCount} (estruturados: ${summary.structuredPrimaryCount}, soltos: ${summary.standaloneAttachmentCount} / ${summary.standaloneRatePct}%)`,
      `- **Anexos vinculados (\`isAttachment\`):** ${summary.attachmentCount}`,
      `- **Anexos soltos (\`attachment_standalone\`):** ${summary.standaloneAttachmentCount}`,
      `- **Dias observados:** ${summary.daysObserved}`,
      '',
      '## Reconciliação do Ledger (7 Compartimentos)',
      '',
      `- **Dias fechados:** ${summary.ledgerSummary.daysClosed}`,
      `- **Soma absoluta não explicada:** ${summary.ledgerSummary.totalUnexplainedAbs}`,
      `- **Maior divergência diária:** ${summary.ledgerSummary.maxSingleDayUnexplainedAbs}`,
      `- **Dias com divergência:** ${summary.ledgerSummary.divergentDays.length}`,
      '',
      '| Compartimento | Recurso | Δ Não Explicado | Máx |Δ| | Dias c/ Δ |',
      '| --- | --- | ---: | ---: | ---: |',
    ];
    for (const c of summary.ledgerSummary.totalsByCell) {
      mdLines.push(
        `| ${c.compartment} | ${c.resource} | ${c.unexplainedDeltaSum} | ${c.maxAbsDelta} | ${c.daysWithDelta} |`
      );
    }
    if (summary.ledgerSummary.coinsAggregateStart && summary.ledgerSummary.coinsAggregateEnd) {
      mdLines.push(
        '',
        `- **Moedas (agregado diário):** início ${summary.ledgerSummary.coinsAggregateStart.total} → fim ${summary.ledgerSummary.coinsAggregateEnd.total}`
      );
    }
    mdLines.push('', '## Deltas Diários de Moedas por Categoria', '', '| Categoria | Cunhadas | Gastas | Líquido |', '| --- | ---: | ---: | ---: |');
    for (const cat of ALL_COIN_CATEGORIES) {
      const entry = coinDeltasByCategory[cat];
      mdLines.push(`| ${cat} | ${entry.minted} | ${entry.spent} | ${entry.net} |`);
    }
    const diplomacyKeys = Object.keys(diplomacySummary);
    if (diplomacyKeys.length > 0) {
      mdLines.push('', '## Resumo Causal de Diplomacia', '', '| Tipo | Contagem |', '| --- | ---: |');
      for (const dk of diplomacyKeys.sort()) {
        mdLines.push(`| ${dk} | ${diplomacySummary[dk]} |`);
      }
    }
    mdLines.push('', '## Top 15 Tipos por Volume', '', '| system::kind | Contagem | Bytes |', '| --- | ---: | ---: |');
    for (const item of bySystemKind.slice(0, 15)) {
      mdLines.push(`| ${item.key} | ${item.count} | ${item.bytes} |`);
    }

    this.wrapIo(`exportYearSummary(${year})`, () => {
      this.fsOps.writeFileSync(
        detailsPath,
        detailLines.length > 0 ? `${detailLines.join('\n')}\n` : '',
        'utf8'
      );
      this.fsOps.writeFileSync(summaryJsonPath, JSON.stringify(summary, null, 2), 'utf8');
      this.fsOps.writeFileSync(summaryMdPath, `${mdLines.join('\n')}\n`, 'utf8');
    });

    return summary;
  }
}

export function loadLineageManifest(
  lineagePath: string,
  fsOps: BackstageFsOps = DEFAULT_FS_OPS
): BackstageLineageManifest {
  try {
    const raw = fsOps.readFileSync(lineagePath, 'utf8');
    return JSON.parse(raw) as BackstageLineageManifest;
  } catch (err) {
    throw new BackstageFatalError(
      `Falha ao ler lineage.json em "${lineagePath}": ${err instanceof Error ? err.message : String(err)}`,
      err
    );
  }
}

export function resumeBackstageFromCheckpoint(params: {
  parentLineagePath: string;
  baseDir: string;
  newRunId: string;
  forkStep: number;
  checkpointHash: string;
  coverageFromDay: number;
  coverageFromYear: number;
  fsOps?: BackstageFsOps;
  flushThresholdBytes?: number;
  checkpointHashProvider?: () => string | null;
}): BackstageRecorder {
  const fsOps = params.fsOps ?? DEFAULT_FS_OPS;
  const parent = loadLineageManifest(params.parentLineagePath, fsOps);
  // Verifica se o forkStep tem continuidade coberta no pai; se não, declara cobertura parcial a partir do fork.
  const parentMaxTo = parent.segments.reduce((m, s) => Math.max(m, s.toStep), parent.forkStep);
  const inheritsFullCoverage = params.forkStep <= parentMaxTo;
  return new BackstageRecorder({
    baseDir: params.baseDir,
    runId: params.newRunId,
    parentRunId: parent.runId,
    forkStep: params.forkStep,
    checkpointHash: params.checkpointHash,
    coverageFromStep: inheritsFullCoverage ? parent.coverageFromStep : params.forkStep,
    coverageFromDay: inheritsFullCoverage ? parent.coverageFromDay : params.coverageFromDay,
    coverageFromYear: inheritsFullCoverage ? parent.coverageFromYear : params.coverageFromYear,
    fsOps,
    flushThresholdBytes: params.flushThresholdBytes,
    checkpointHashProvider: params.checkpointHashProvider,
  });
}

export function readSealedSegmentsChain(
  runDir: string,
  fsOps: BackstageFsOps = DEFAULT_FS_OPS
): BackstageRecord[] {
  const manifest = loadLineageManifest(path.join(runDir, 'lineage.json'), fsOps);
  const records: BackstageRecord[] = [];
  for (const seg of manifest.segments) {
    const raw = fsOps.readFileSync(path.join(runDir, seg.file), 'utf8');
    for (const line of raw.split('\n')) {
      if (!line) continue;
      records.push(JSON.parse(line) as BackstageRecord);
    }
  }
  return records;
}
