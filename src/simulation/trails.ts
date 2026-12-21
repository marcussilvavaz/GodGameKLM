import {
  TRAIL_CELL_SIZE,
  TRAIL_GRID_COLS,
  TRAIL_GRID_ROWS,
  getTrailGridDims,
  type MapGridSource,
  type OrganicTrailsState,
  type WorldState,
} from '../types/world';
import { base64ToUint8Array, uint8ArrayToBase64 } from './fogOfWar';

export const TRAIL_SPEED_BONUS_MULTIPLIER = 1.15;
export const TRAIL_STEPS_PER_LEVEL = 4;

interface TrailCacheEntry {
  key: string;
  bytes: Uint8Array;
  accum: Uint8Array;
}

const trailsBytesCache = new WeakMap<OrganicTrailsState, TrailCacheEntry>();

/**
 * Quantidade esperada de bytes para grade com 2 bits por célula (4 células/byte).
 * Para 90×60 = 5.400 células => 1.350 bytes (~1.800 caracteres em Base64).
 */
export function getExpectedTrailsByteLength(
  cols = TRAIL_GRID_COLS,
  rows = TRAIL_GRID_ROWS
): number {
  return Math.ceil((cols * rows) / 4);
}

/**
 * Cria uma grade vazia de trilhas orgânicas (90×60 células de 80px, 2 bits/célula).
 */
export function createEmptyOrganicTrails(
  cols = TRAIL_GRID_COLS,
  rows = TRAIL_GRID_ROWS,
  cellSize = TRAIL_CELL_SIZE
): OrganicTrailsState {
  const bytes = new Uint8Array(getExpectedTrailsByteLength(cols, rows));
  return {
    cols,
    rows,
    cellSize,
    data: uint8ArrayToBase64(bytes),
  };
}

/**
 * Cria grade vazia de trilhas dimensionada dinamicamente para o mapa (`90×60` no `3×3`, `150×100` no `5×5`).
 */
export function createOrganicTrailsForMap(map?: MapGridSource | null): OrganicTrailsState {
  const { cols, rows, cellSize } = getTrailGridDims(map);
  return createEmptyOrganicTrails(cols, rows, cellSize);
}

/**
 * Valida defensivamente um objeto `organicTrails` vindo de save externo/localStorage.
 * Retorna `null` se dimensões ou comprimento Base64 forem inválidos.
 */
export function validateOrganicTrails(raw: unknown): OrganicTrailsState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const cols = typeof r.cols === 'number' && Number.isFinite(r.cols) ? Math.floor(r.cols) : 0;
  const rows = typeof r.rows === 'number' && Number.isFinite(r.rows) ? Math.floor(r.rows) : 0;
  const cellSize =
    typeof r.cellSize === 'number' && Number.isFinite(r.cellSize) ? Math.floor(r.cellSize) : 0;
  const data = typeof r.data === 'string' ? r.data : '';

  if (
    cols <= 0 ||
    cols > 512 ||
    rows <= 0 ||
    rows > 512 ||
    cellSize < 16 ||
    cellSize > 256 ||
    data.length === 0
  ) {
    return null;
  }

  try {
    const bytes = base64ToUint8Array(data);
    const expected = getExpectedTrailsByteLength(cols, rows);
    if (bytes.length !== expected) return null;
    return { cols, rows, cellSize, data };
  } catch {
    return null;
  }
}

function getOrDecodeTrailCache(trails: OrganicTrailsState): TrailCacheEntry {
  const expectedBytes = getExpectedTrailsByteLength(trails.cols, trails.rows);
  const totalCells = trails.cols * trails.rows;
  const cached = trailsBytesCache.get(trails);
  if (
    cached &&
    cached.key === trails.data &&
    cached.bytes.length === expectedBytes &&
    cached.accum.length === totalCells
  ) {
    return cached;
  }

  let decoded: Uint8Array;
  try {
    decoded = base64ToUint8Array(trails.data);
  } catch {
    decoded = new Uint8Array(expectedBytes);
  }

  const bytes =
    decoded.length === expectedBytes
      ? decoded
      : (() => {
          const sized = new Uint8Array(expectedBytes);
          sized.set(decoded.subarray(0, expectedBytes));
          return sized;
        })();

  const entry: TrailCacheEntry = {
    key: trails.data,
    bytes,
    accum: new Uint8Array(totalCells),
  };
  trailsBytesCache.set(trails, entry);
  return entry;
}

export function getCachedTrailsBytes(trails: OrganicTrailsState): Uint8Array {
  return getOrDecodeTrailCache(trails).bytes;
}

export function readTrailCellLevel(
  bytes: Uint8Array,
  cols: number,
  col: number,
  row: number
): 0 | 1 | 2 | 3 {
  const idx = row * cols + col;
  const byteIdx = idx >> 2;
  const shift = (idx & 3) << 1;
  return ((bytes[byteIdx] >> shift) & 0x03) as 0 | 1 | 2 | 3;
}

function writeTrailCellLevel(
  bytes: Uint8Array,
  cols: number,
  col: number,
  row: number,
  level: 0 | 1 | 2 | 3
): void {
  const idx = row * cols + col;
  const byteIdx = idx >> 2;
  const shift = (idx & 3) << 1;
  const mask = 0x03 << shift;
  bytes[byteIdx] = (bytes[byteIdx] & ~mask) | ((level & 0x03) << shift);
}

/**
 * Consulta o nível (0..3) de trilha batida na coordenada do mundo em O(1).
 */
export function getTrailLevelAt(world: WorldState, x: number, y: number): 0 | 1 | 2 | 3 {
  const trails = world.organicTrails;
  if (!trails) return 0;
  const col = Math.floor(x / trails.cellSize);
  const row = Math.floor(y / trails.cellSize);
  if (col < 0 || col >= trails.cols || row < 0 || row >= trails.rows) return 0;
  const bytes = getCachedTrailsBytes(trails);
  return readTrailCellLevel(bytes, trails.cols, col, row);
}

/**
 * Retorna o multiplicador de velocidade (+15% sobre células batidas nível >= 1).
 */
export function getTrailSpeedMultiplier(world: WorldState, x: number, y: number): number {
  return getTrailLevelAt(world, x, y) >= 1 ? TRAIL_SPEED_BONUS_MULTIPLIER : 1.0;
}

/**
 * Acumula desgaste orgânico por passos de agentes na célula (80×80px).
 * Atualiza o Base64 apenas quando o nível 2-bit efetivamente sobe (custo mínimo).
 */
export function recordTrailFootstep(
  world: WorldState,
  x: number,
  y: number,
  steps = 1
): 0 | 1 | 2 | 3 {
  if (!world.organicTrails) {
    world.organicTrails = createOrganicTrailsForMap(world.map);
  }
  const trails = world.organicTrails;
  const col = Math.floor(x / trails.cellSize);
  const row = Math.floor(y / trails.cellSize);
  if (col < 0 || col >= trails.cols || row < 0 || row >= trails.rows) return 0;

  const entry = getOrDecodeTrailCache(trails);
  const idx = row * trails.cols + col;
  let level = readTrailCellLevel(entry.bytes, trails.cols, col, row);
  const nextAccum = Math.min(255, entry.accum[idx] + Math.max(1, Math.round(steps)));
  entry.accum[idx] = nextAccum;

  if (level < 3 && entry.accum[idx] >= TRAIL_STEPS_PER_LEVEL) {
    const bumps = Math.floor(entry.accum[idx] / TRAIL_STEPS_PER_LEVEL);
    entry.accum[idx] = entry.accum[idx] % TRAIL_STEPS_PER_LEVEL;
    const nextLevel = Math.min(3, level + bumps) as 0 | 1 | 2 | 3;
    if (nextLevel !== level) {
      level = nextLevel;
      writeTrailCellLevel(entry.bytes, trails.cols, col, row, level);
      const encoded = uint8ArrayToBase64(entry.bytes);
      trails.data = encoded;
      entry.key = encoded;
    }
  }

  return level;
}

/**
 * Decaimento diário suave: células que não receberam passos recentes perdem 1 nível
 * até voltarem a grama (0); células muito frequentadas permanecem preservadas.
 */
export function decayOrganicTrailsDaily(world: WorldState): boolean {
  const trails = world.organicTrails;
  if (!trails) return false;

  const entry = getOrDecodeTrailCache(trails);
  const { cols, rows } = trails;
  let changed = false;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const idx = row * cols + col;
      const level = readTrailCellLevel(entry.bytes, cols, col, row);
      if (level > 0) {
        if (entry.accum[idx] === 0) {
          writeTrailCellLevel(entry.bytes, cols, col, row, (level - 1) as 0 | 1 | 2 | 3);
          changed = true;
        }
      }
      entry.accum[idx] = 0;
    }
  }

  if (changed) {
    const encoded = uint8ArrayToBase64(entry.bytes);
    trails.data = encoded;
    entry.key = encoded;
  }

  return changed;
}
