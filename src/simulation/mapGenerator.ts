import type {
  Animal,
  Bridge,
  ChunkBiomeRegion,
  CoastHarmonic,
  DecorProp,
  HillOutcrop,
  MapArchetype,
  MapGridSource,
  MapSizePreset,
  MountainPeak,
  ResourceNode,
  RiverOrientation,
  RiverPoint,
  StartingMode,
  Vec2,
  WaterLake,
  WorldMapData,
  WorldState,
} from '../types/world';
import {
  getCenterChunk,
  getMapGridDims,
  isPointInCenterChunk,
} from '../types/world';
import { recordTrailFootstep } from './trails';
import {
  circlesOverlap,
  getDecorFootprintRadius,
  getResourceFootprintRadius,
  getSolidCollisionRadiusForDecor,
  isPointInsideHill,
  resolveSolidObstacleSlide,
} from './placement';

export const CHUNK_WIDTH = 2400;
export const CHUNK_HEIGHT = 1600;
export const CHUNK_GRID_COLS = 3;
export const CHUNK_GRID_ROWS = 3;
export const WORLD_WIDTH = CHUNK_WIDTH * CHUNK_GRID_COLS; // 7200
export const WORLD_HEIGHT = CHUNK_HEIGHT * CHUNK_GRID_ROWS; // 4800
export const CHUNK_ORIGIN_X = CHUNK_WIDTH; // 2400
export const CHUNK_ORIGIN_Y = CHUNK_HEIGHT; // 1600
export const MOUNTAIN_BAND_Y = 235;

export function isPointInCentralChunk(
  x: number,
  y: number,
  margin = 0,
  map?: MapGridSource | null
): boolean {
  return isPointInCenterChunk(map, x, y, margin);
}

/**
 * Verdadeiro quando o ponto (com margem opcional em px) está dentro do chunk
 * (2400×1600) de qualquer vila existente. Mantém simetria em `four_kingdoms` e cisões.
 */
export function isPointInAnyVillageChunk(
  world: Pick<WorldState, 'villages'>,
  x: number,
  y: number,
  margin = 0
): boolean {
  const villages = world.villages;
  if (!villages || villages.length === 0) return false;
  for (let i = 0; i < villages.length; i++) {
    const v = villages[i];
    const col = Math.floor(v.centerX / CHUNK_WIDTH);
    const row = Math.floor(v.centerY / CHUNK_HEIGHT);
    const left = col * CHUNK_WIDTH - margin;
    const right = (col + 1) * CHUNK_WIDTH + margin;
    const top = row * CHUNK_HEIGHT - margin;
    const bottom = (row + 1) * CHUNK_HEIGHT + margin;
    if (x >= left && x <= right && y >= top && y <= bottom) {
      return true;
    }
  }
  return false;
}

export function getNearestVillageDistance(
  world: Pick<WorldState, 'villages' | 'map'>,
  x: number,
  y: number
): number {
  const villages = world.villages;
  if (!villages || villages.length === 0) {
    return Math.hypot(x - world.map.width * 0.5, y - world.map.height * 0.5);
  }
  let best = Infinity;
  for (let i = 0; i < villages.length; i++) {
    const d = Math.hypot(x - villages[i].centerX, y - villages[i].centerY);
    if (d < best) best = d;
  }
  return best;
}

export function getChunkCoordsAt(
  x: number,
  y: number,
  map?: MapGridSource | null
): { col: number; row: number } {
  const { cols, rows } = getMapGridDims(map);
  const col = Math.max(0, Math.min(cols - 1, Math.floor(x / CHUNK_WIDTH)));
  const row = Math.max(0, Math.min(rows - 1, Math.floor(y / CHUNK_HEIGHT)));
  return { col, row };
}

export function getChunkBiomeAt(
  x: number,
  y: number,
  map: Pick<WorldMapData, 'chunks'> & Partial<MapGridSource>
): NonNullable<WorldMapData['chunks']>[number] | null {
  if (!map.chunks || map.chunks.length === 0) return null;
  const gridMap: MapGridSource | undefined =
    typeof map.width === 'number' && typeof map.height === 'number'
      ? { width: map.width, height: map.height, chunks: map.chunks }
      : undefined;
  const { col, row } = getChunkCoordsAt(x, y, gridMap);
  return map.chunks.find((c) => c.col === col && c.row === row) ?? null;
}

const VALLEY_NAMES: Record<MapArchetype, string[]> = {
  winding_river: [
    'Vale do Sol Dourado',
    'Vale das Águas Claras',
    'Vale do Riacho Sereno',
    'Vale da Brisa Âmbar',
  ],
  lake_basin: [
    'Bacia dos Lagos Serenos',
    'Bacia das Águas Calmas',
    'Vale dos Espelhos d’Água',
    'Bacia do Pinhal Manso',
  ],
  green_island: [
    'Ilha Verde do Alvorecer',
    'Ilha dos Carvalhos',
    'Ilha da Brisa Dourada',
    'Ilha do Horizonte Calmo',
  ],
};

export const ARCHETYPE_LABELS: Record<MapArchetype, string> = {
  winding_river: 'Vale do Rio Sinuoso',
  lake_basin: 'Bacia de Lagos',
  green_island: 'Ilha Verde',
};

export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function formatSeedCode(seed: number): string {
  const num = 1000 + ((seed >>> 0) % 9000);
  return `VALE-${num}`;
}

export function pickArchetype(seed: number): MapArchetype {
  const archetypes: MapArchetype[] = ['winding_river', 'lake_basin', 'green_island'];
  const rng = createRng((seed ^ 0x27d4eb2d) >>> 0);
  return archetypes[Math.floor(rng() * archetypes.length)];
}

export function pickValleyName(seed: number, archetype: MapArchetype): string {
  const list = VALLEY_NAMES[archetype];
  const rng = createRng((seed ^ 0x9e3779b9) >>> 0);
  return list[Math.floor(rng() * list.length)];
}

/**
 * Calcula o fator radial orgânico da costa da Ilha Verde (enseadas, penínsulas e curvas irregulares)
 * compartilhado exatamente entre a física de colisão de água e o desenho do terreno.
 */
export function sampleIslandRadiusScale(
  angle: number,
  harmonics?: CoastHarmonic[]
): number {
  if (!harmonics || harmonics.length === 0) {
    return (
      1 +
      Math.sin(angle * 2 + 0.4) * 0.08 +
      Math.cos(angle * 3 - 0.8) * 0.065 +
      Math.sin(angle * 5 + 1.2) * 0.045 +
      Math.cos(angle * 7 - 0.3) * 0.024
    );
  }
  let scale = 1;
  for (let i = 0; i < harmonics.length; i++) {
    const h = harmonics[i];
    scale += Math.sin(angle * h.freq + h.phase) * h.amp;
  }
  // Enseada natural pronunciada em um dos flancos para quebrar completamente qualquer silhueta oval
  const coveAngle = harmonics[0].phase;
  const diff = Math.atan2(Math.sin(angle - coveAngle), Math.cos(angle - coveAngle));
  const coveDip = Math.exp(-(diff * diff) / 0.24) * 0.14;
  return Math.max(0.72, Math.min(1.16, scale - coveDip));
}

export function isBridgeActive(bridge?: Bridge | null): boolean {
  return Boolean(bridge && bridge.enabled !== false && bridge.width > 0 && bridge.height > 0);
}

export function getBridgeCrossingAxis(bridge: Bridge): { ax: number; ay: number } {
  const angle = bridge.angle ?? 0;
  return { ax: Math.cos(angle), ay: Math.sin(angle) };
}

export function isRiverHorizontal(
  river: RiverPoint[],
  orientation?: RiverOrientation
): boolean {
  if (orientation === 'horizontal') return true;
  if (
    orientation === 'vertical' ||
    orientation === 'diagonal_nw_se' ||
    orientation === 'diagonal_ne_sw'
  ) {
    return false;
  }
  if (river.length < 2) return false;
  const first = river[0];
  const last = river[river.length - 1];
  return Math.abs(last.x - first.x) > Math.abs(last.y - first.y);
}

/**
 * Interpola a posição X, largura e inclinação (dx/dy) de um rio vertical/diagonal para qualquer Y em O(1).
 */
export function sampleRiverAtY(
  y: number,
  river: RiverPoint[]
): { x: number; width: number; slope: number } {
  const n = river.length;
  if (n === 0) {
    return { x: WORLD_WIDTH * 0.65, width: 84, slope: 0 };
  }
  if (n === 1) {
    return { x: river[0].x, width: river[0].width, slope: 0 };
  }
  const first = river[0];
  const last = river[n - 1];
  if (y <= first.y) {
    const dy = Math.max(1, river[1].y - first.y);
    return { x: first.x, width: first.width, slope: (river[1].x - first.x) / dy };
  }
  if (y >= last.y) {
    const prev = river[n - 2];
    const dy = Math.max(1, last.y - prev.y);
    return { x: last.x, width: last.width, slope: (last.x - prev.x) / dy };
  }

  // O(1) direct index estimate for uniform polylines, fallback to O(log n) binary search
  const totalSpan = Math.max(1, last.y - first.y);
  let idx = Math.min(n - 2, Math.max(0, Math.floor(((y - first.y) / totalSpan) * (n - 1))));
  if (y < river[idx].y || y > river[idx + 1].y) {
    let lo = 0;
    let hi = n - 2;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (y < river[mid].y) {
        hi = mid - 1;
      } else if (y > river[mid + 1].y) {
        lo = mid + 1;
      } else {
        idx = mid;
        break;
      }
    }
  }

  const a = river[idx];
  const b = river[idx + 1];
  const span = Math.max(1, b.y - a.y);
  const t = Math.max(0, Math.min(1, (y - a.y) / span));
  const s = t * t * (3 - 2 * t);
  return {
    x: a.x + (b.x - a.x) * s,
    width: a.width + (b.width - a.width) * s,
    slope: (b.x - a.x) / span,
  };
}

/**
 * Interpola a posição Y, largura e inclinação (dy/dx) de um rio horizontal para qualquer X em O(1).
 */
export function sampleRiverAtX(
  x: number,
  river: RiverPoint[]
): { y: number; width: number; slope: number } {
  const n = river.length;
  if (n === 0) {
    return { y: WORLD_HEIGHT * 0.5, width: 84, slope: 0 };
  }
  if (n === 1) {
    return { y: river[0].y, width: river[0].width, slope: 0 };
  }
  const first = river[0];
  const last = river[n - 1];
  if (x <= first.x) {
    const dx = Math.max(1, river[1].x - first.x);
    return { y: first.y, width: first.width, slope: (river[1].y - first.y) / dx };
  }
  if (x >= last.x) {
    const prev = river[n - 2];
    const dx = Math.max(1, last.x - prev.x);
    return { y: last.y, width: last.width, slope: (last.y - prev.y) / dx };
  }

  const totalSpan = Math.max(1, last.x - first.x);
  let idx = Math.min(n - 2, Math.max(0, Math.floor(((x - first.x) / totalSpan) * (n - 1))));
  if (x < river[idx].x || x > river[idx + 1].x) {
    let lo = 0;
    let hi = n - 2;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (x < river[mid].x) {
        hi = mid - 1;
      } else if (x > river[mid + 1].x) {
        lo = mid + 1;
      } else {
        idx = mid;
        break;
      }
    }
  }

  const a = river[idx];
  const b = river[idx + 1];
  const span = Math.max(1, b.x - a.x);
  const t = Math.max(0, Math.min(1, (x - a.x) / span));
  const s = t * t * (3 - 2 * t);
  return {
    y: a.y + (b.y - a.y) * s,
    width: a.width + (b.width - a.width) * s,
    slope: (b.y - a.y) / span,
  };
}

/**
 * Amostra a polilinha do rio em O(1) ao longo do seu eixo primário (X se horizontal, Y caso contrário).
 */
export function sampleRiverAtParam(
  coord: number,
  river: RiverPoint[],
  orientation?: RiverOrientation
): { x: number; y: number; width: number; slope: number; horizontal: boolean } {
  const horizontal = isRiverHorizontal(river, orientation);
  if (horizontal) {
    const s = sampleRiverAtX(coord, river);
    return { x: coord, y: s.y, width: s.width, slope: s.slope, horizontal: true };
  }
  const s = sampleRiverAtY(coord, river);
  return { x: s.x, y: coord, width: s.width, slope: s.slope, horizontal: false };
}

/**
 * Amostra a polilinha do rio pelo parâmetro normalizado t ∈ [0, 1], retornando ponto, largura,
 * tangente unitária (tx, ty) e normal unitária (nx, ny) para renderização e margens.
 */
export function sampleRiverAtT(
  t: number,
  river: RiverPoint[]
): { x: number; y: number; width: number; tx: number; ty: number; nx: number; ny: number } {
  const n = river.length;
  if (n === 0) {
    return { x: 0, y: 0, width: 0, tx: 0, ty: 1, nx: 1, ny: 0 };
  }
  if (n === 1) {
    return { x: river[0].x, y: river[0].y, width: river[0].width, tx: 0, ty: 1, nx: 1, ny: 0 };
  }
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (n - 1);
  const idx = Math.min(n - 2, Math.floor(scaled));
  const localT = scaled - idx;
  const s = localT * localT * (3 - 2 * localT);
  const a = river[idx];
  const b = river[idx + 1];
  const x = a.x + (b.x - a.x) * s;
  const y = a.y + (b.y - a.y) * s;
  const width = a.width + (b.width - a.width) * s;

  const pPrev = river[Math.max(0, idx - 1)];
  const pNext = river[Math.min(n - 1, idx + 2)];
  const rawTx = pNext.x - pPrev.x;
  const rawTy = pNext.y - pPrev.y;
  const len = Math.hypot(rawTx, rawTy) || 1;
  const tx = rawTx / len;
  const ty = rawTy / len;
  // Normal perpendicular consistente apontando no sentido positivo de signedDist
  const nx = ty;
  const ny = -tx;
  return { x, y, width, tx, ty, nx, ny };
}

/**
 * Distância perpendicular assinada de (x, y) até o eixo central do rio.
 * - Rio vertical/diagonal: negativo = margem oeste, positivo = margem leste.
 * - Rio horizontal: negativo = margem norte, positivo = margem sul.
 * - Sem rio: retorna Infinity.
 */
export function getRiverSignedDistance(
  x: number,
  y: number,
  river: RiverPoint[],
  orientation?: RiverOrientation
): number {
  if (river.length < 2) return Infinity;
  if (isRiverHorizontal(river, orientation)) {
    const sample = sampleRiverAtX(x, river);
    const invLen = 1 / Math.hypot(1, sample.slope);
    return (y - sample.y) * invLen;
  }
  const sample = sampleRiverAtY(y, river);
  const invLen = 1 / Math.hypot(1, sample.slope);
  return (x - sample.x) * invLen;
}

export function arePointsSameSideOfRiver(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  map: Pick<WorldMapData, 'river' | 'riverOrientation'>
): boolean {
  if (map.river.length < 2) return true;
  const d1 = getRiverSignedDistance(x1, y1, map.river, map.riverOrientation);
  const d2 = getRiverSignedDistance(x2, y2, map.river, map.riverOrientation);
  return d1 * d2 >= 0;
}

export function isPointInRiver(
  x: number,
  y: number,
  river: RiverPoint[],
  extraMargin = 0,
  orientation?: RiverOrientation
): boolean {
  if (river.length < 2) return false;
  const horizontal = isRiverHorizontal(river, orientation);
  const effectiveMargin = extraMargin;
  if (horizontal) {
    const sample = sampleRiverAtX(x, river);
    const invLen = 1 / Math.hypot(1, sample.slope);
    return Math.abs(y - sample.y) * invLen < sample.width * 0.5 + effectiveMargin;
  }
  const sample = sampleRiverAtY(y, river);
  const invLen = 1 / Math.hypot(1, sample.slope);
  return Math.abs(x - sample.x) * invLen < sample.width * 0.5 + effectiveMargin;
}

export function isPointInLake(
  x: number,
  y: number,
  lakes: WaterLake[],
  extraMargin = 0
): boolean {
  for (let i = 0; i < lakes.length; i++) {
    const lk = lakes[i];
    const cos = Math.cos(-lk.rotation);
    const sin = Math.sin(-lk.rotation);
    const dx = x - lk.x;
    const dy = y - lk.y;
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    const a = Math.atan2(ry, rx);
    const wobble = 1 + Math.sin(a * 3 + 0.5) * 0.08 + Math.cos(a * 5) * 0.04;
    const ax = (lk.rx + extraMargin) * wobble;
    const ay = (lk.ry + extraMargin) * wobble;
    if ((rx * rx) / (ax * ax) + (ry * ry) / (ay * ay) <= 1) {
      return true;
    }
  }
  return false;
}

export function isPointOutsideIsland(
  x: number,
  y: number,
  map: Pick<WorldMapData, 'archetype' | 'islandCenter' | 'islandRadii' | 'coastHarmonics'>,
  extraMargin = 0
): boolean {
  if (map.archetype !== 'green_island' || !map.islandCenter || !map.islandRadii) {
    return false;
  }
  const dx = x - map.islandCenter.x;
  const dy = y - map.islandCenter.y;
  const rx = Math.max(200, map.islandRadii.rx - extraMargin);
  const ry = Math.max(160, map.islandRadii.ry - extraMargin);
  const angle = Math.atan2(
    dy / Math.max(1, map.islandRadii.ry),
    dx / Math.max(1, map.islandRadii.rx)
  );
  const coastWave = sampleIslandRadiusScale(angle, map.coastHarmonics);
  const norm =
    (dx * dx) / (rx * rx * coastWave * coastWave) +
    (dy * dy) / (ry * ry * coastWave * coastWave);
  return norm > 1;
}

export function isPointInWater(
  x: number,
  y: number,
  map: Pick<
    WorldMapData,
    | 'archetype'
    | 'river'
    | 'riverOrientation'
    | 'lakes'
    | 'islandCenter'
    | 'islandRadii'
    | 'coastHarmonics'
  >,
  extraMargin = 0
): boolean {
  if (isPointOutsideIsland(x, y, map, extraMargin)) return true;
  if (isPointInRiver(x, y, map.river, extraMargin, map.riverOrientation)) return true;
  if (isPointInLake(x, y, map.lakes, extraMargin)) return true;
  return false;
}

/**
 * Faixa de areia seca ao redor de rios, lagos e praias da ilha, onde grama/flores/cogumelos
 * não devem brotar. Juncos ribeirinhos continuam permitidos na margem úmida.
 */
export function isPointInDrySandStrip(
  x: number,
  y: number,
  map: Pick<
    WorldMapData,
    | 'archetype'
    | 'river'
    | 'riverOrientation'
    | 'lakes'
    | 'islandCenter'
    | 'islandRadii'
    | 'coastHarmonics'
  >
): boolean {
  if (
    map.river.length >= 2 &&
    !isPointInRiver(x, y, map.river, 0, map.riverOrientation) &&
    isPointInRiver(x, y, map.river, 34, map.riverOrientation)
  ) {
    return true;
  }
  if (
    map.lakes.length > 0 &&
    !isPointInLake(x, y, map.lakes, 0) &&
    isPointInLake(x, y, map.lakes, 32)
  ) {
    return true;
  }
  if (
    map.archetype === 'green_island' &&
    !isPointOutsideIsland(x, y, map, 0) &&
    isPointOutsideIsland(x, y, map, 36)
  ) {
    return true;
  }
  return false;
}

export function isPointOnBridge(x: number, y: number, bridge?: Bridge | null): boolean {
  if (!isBridgeActive(bridge)) return false;
  const b = bridge!;
  const angle = b.angle ?? 0;
  if (Math.abs(angle) < 0.001) {
    return Math.abs(x - b.x) <= b.width * 0.56 && Math.abs(y - b.y) <= b.height * 0.62;
  }
  const dx = x - b.x;
  const dy = y - b.y;
  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  return Math.abs(lx) <= b.width * 0.56 && Math.abs(ly) <= b.height * 0.62;
}

export interface GenerateValleyOptions {
  forcedRiverOrientation?: RiverOrientation;
  forcedRiverSide?: 'left' | 'right' | 'north' | 'south';
  mapSize?: MapSizePreset;
  startingMode?: StartingMode;
}

export interface GeneratedValley {
  seedCode: string;
  valleyName: string;
  villageCenter: { x: number; y: number };
  map: WorldMapData;
  resources: ResourceNode[];
  animals: Animal[];
  nextId: number;
}

export type BiomeTreeVariant = 'oak' | 'pine' | 'birch' | 'swamp' | 'amber' | 'ash';

export function pickBiomeTreeVariant(
  theme: ChunkBiomeRegion['theme'],
  x: number,
  y: number,
  rng: () => number,
  map?: MapGridSource | null
): BiomeTreeVariant {
  const roll = rng();
  if (isPointInCentralChunk(x, y, 0, map) || theme === 'settled_valley') {
    if (y < MOUNTAIN_BAND_Y + 280) {
      return roll < 0.72 ? 'pine' : 'oak';
    }
    return roll < 0.56 ? 'oak' : roll < 0.86 ? 'pine' : 'birch';
  }
  if (theme === 'sunken_marshes') {
    return roll < 0.62 ? 'swamp' : roll < 0.86 ? 'ash' : roll < 0.94 ? 'oak' : 'birch';
  }
  if (theme === 'south_coast') {
    const localX = ((x % CHUNK_WIDTH) + CHUNK_WIDTH) % CHUNK_WIDTH;
    if (localX < 720) {
      return roll < 0.34 ? 'swamp' : roll < 0.58 ? 'amber' : roll < 0.84 ? 'oak' : 'birch';
    }
    return roll < 0.28 ? 'amber' : roll < 0.68 ? 'oak' : roll < 0.88 ? 'pine' : 'birch';
  }
  if (theme === 'northern_mountains' || theme === 'pine_highlands') {
    return roll < 0.72 ? 'pine' : roll < 0.88 ? 'ash' : 'oak';
  }
  if (theme === 'rocky_ridges') {
    return roll < 0.34 ? 'ash' : roll < 0.56 ? 'amber' : roll < 0.82 ? 'pine' : 'oak';
  }
  if (theme === 'whispering_woods') {
    return roll < 0.44 ? 'amber' : roll < 0.74 ? 'pine' : roll < 0.9 ? 'oak' : 'birch';
  }
  if (theme === 'beast_plains') {
    return roll < 0.28 ? 'amber' : roll < 0.66 ? 'oak' : roll < 0.86 ? 'pine' : 'birch';
  }
  return roll < 0.56 ? 'oak' : roll < 0.86 ? 'pine' : 'birch';
}

function getBiomeDecorPlan(
  theme: ChunkBiomeRegion['theme']
): Array<{
  kind:
    | 'frost_shrub'
    | 'swamp_reeds'
    | 'swamp_mushrooms'
    | 'ruins_pillar'
    | 'swamp_mud'
    | 'ruins_flagstone'
    | 'alpine_boulder'
    | 'wildflower_patch'
    | 'fallen_log_moss'
    | 'ancient_waystone'
    | 'broken_statue'
    | 'bone_pile_camp';
  count: number;
}> {
  switch (theme) {
    case 'northern_mountains':
      return [
        { kind: 'frost_shrub', count: 8 },
        { kind: 'alpine_boulder', count: 7 },
        { kind: 'ruins_pillar', count: 2 },
        { kind: 'broken_statue', count: 2 },
        { kind: 'ancient_waystone', count: 2 },
      ];
    case 'pine_highlands':
      return [
        { kind: 'frost_shrub', count: 10 },
        { kind: 'alpine_boulder', count: 5 },
        { kind: 'ruins_pillar', count: 2 },
        { kind: 'fallen_log_moss', count: 3 },
        { kind: 'wildflower_patch', count: 2 },
      ];
    case 'rocky_ridges':
      return [
        { kind: 'frost_shrub', count: 5 },
        { kind: 'ruins_flagstone', count: 5 },
        { kind: 'alpine_boulder', count: 5 },
        { kind: 'ruins_pillar', count: 5 },
        { kind: 'ancient_waystone', count: 2 },
        { kind: 'broken_statue', count: 2 },
      ];
    case 'whispering_woods':
      return [
        { kind: 'swamp_mushrooms', count: 5 },
        { kind: 'ruins_flagstone', count: 3 },
        { kind: 'ruins_pillar', count: 3 },
        { kind: 'fallen_log_moss', count: 4 },
        { kind: 'wildflower_patch', count: 3 },
        { kind: 'bone_pile_camp', count: 1 },
      ];
    case 'sunken_marshes':
      return [
        { kind: 'swamp_mud', count: 7 },
        { kind: 'swamp_reeds', count: 10 },
        { kind: 'swamp_mushrooms', count: 8 },
        { kind: 'ruins_pillar', count: 2 },
        { kind: 'bone_pile_camp', count: 2 },
      ];
    case 'south_coast':
      return [
        { kind: 'swamp_mud', count: 4 },
        { kind: 'swamp_reeds', count: 6 },
        { kind: 'swamp_mushrooms', count: 4 },
        { kind: 'wildflower_patch', count: 3 },
      ];
    case 'beast_plains':
      return [
        { kind: 'ruins_flagstone', count: 3 },
        { kind: 'ruins_pillar', count: 3 },
        { kind: 'wildflower_patch', count: 4 },
        { kind: 'ancient_waystone', count: 2 },
        { kind: 'bone_pile_camp', count: 1 },
      ];
    default:
      return [];
  }
}

export function populatePeripheralBiomeDecorForChunk(
  mapCore: Pick<
    WorldMapData,
    | 'width'
    | 'height'
    | 'archetype'
    | 'river'
    | 'lakes'
    | 'islandCenter'
    | 'islandRadii'
    | 'coastHarmonics'
    | 'bridge'
    | 'decor'
  > &
    Partial<Pick<WorldMapData, 'chunks' | 'hills'>>,
  col: number,
  row: number,
  theme: ChunkBiomeRegion['theme'],
  resources: ResourceNode[],
  rng: () => number,
  avoidPoints: Array<{ x: number; y: number; minDist?: number }> = [],
  densityScale = 1
): number {
  const center = getCenterChunk(mapCore);
  if ((col === center.col && row === center.row) || theme === 'settled_valley') return 0;

  const plan = getBiomeDecorPlan(theme);
  if (plan.length === 0) return 0;

  const cLeft = col * CHUNK_WIDTH;
  const cRight = cLeft + CHUNK_WIDTH;
  const cTop = row * CHUNK_HEIGHT;
  const cBottom = cTop + CHUNK_HEIGHT;
  const minY = Math.max(row === 0 ? MOUNTAIN_BAND_Y + 55 : cTop + 70, cTop + 70);
  const maxY = cBottom - 70;
  let addedTotal = 0;

  for (const item of plan) {
    const scaledCount =
      densityScale >= 0.99 ? item.count : Math.max(1, Math.round(item.count * densityScale));
    const existing = mapCore.decor.filter(
      (d) =>
        d.kind === item.kind &&
        d.x >= cLeft &&
        d.x < cRight &&
        d.y >= cTop &&
        d.y < cBottom
    ).length;
    const needed = Math.max(0, scaledCount - existing);
    if (needed === 0) continue;

    let added = 0;
    for (let tries = 0; tries < 140 && added < needed; tries++) {
      let x = cLeft + 95 + rng() * (CHUNK_WIDTH - 190);
      if (
        (item.kind === 'swamp_reeds' || item.kind === 'swamp_mud') &&
        theme === 'south_coast'
      ) {
        x = cLeft + 95 + rng() * (CHUNK_WIDTH * 0.56);
      }
      const y = minY + rng() * Math.max(40, maxY - minY);

      if (x < cLeft + 80 || x > cRight - 80 || y < minY || y > maxY) continue;
      if (isPointInCentralChunk(x, y, 18, mapCore)) continue;
      if (isPointInWater(x, y, mapCore, 36)) continue;
      if (isPointInDrySandStrip(x, y, mapCore)) continue;
      if (mapCore.hills && isPointInsideHill(x, y, mapCore.hills, 6)) continue;
      if (
        isBridgeActive(mapCore.bridge) &&
        Math.hypot(x - mapCore.bridge.x, y - mapCore.bridge.y) < 96
      ) {
        continue;
      }

      const itemRadius = getDecorFootprintRadius({ kind: item.kind, scale: 1.05 });
      let blocked = false;
      for (let i = 0; i < resources.length; i++) {
        const res = resources[i];
        const resR = Math.max(18, getResourceFootprintRadius(res));
        if (circlesOverlap(x, y, itemRadius, res.x, res.y, resR + 10)) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      for (let i = 0; i < mapCore.decor.length; i++) {
        const d = mapCore.decor[i];
        if (
          d.kind !== 'rock' &&
          d.kind !== 'coastal_rock' &&
          d.kind !== 'frost_shrub' &&
          d.kind !== 'swamp_reeds' &&
          d.kind !== 'swamp_mushrooms' &&
          d.kind !== 'ruins_pillar' &&
          d.kind !== 'swamp_mud' &&
          d.kind !== 'ruins_flagstone' &&
          d.kind !== 'alpine_boulder' &&
          d.kind !== 'ancient_waystone' &&
          d.kind !== 'broken_statue' &&
          d.kind !== 'bone_pile_camp'
        ) {
          continue;
        }
        const dx = d.x - x;
        const dy = d.y - y;
        const isRuinPair =
          (item.kind === 'ruins_flagstone' && d.kind === 'ruins_pillar') ||
          (item.kind === 'ruins_pillar' && d.kind === 'ruins_flagstone');
        const minD = isRuinPair
          ? 26
          : Math.max(54, itemRadius + getSolidCollisionRadiusForDecor(d) + 8);
        if (dx * dx + dy * dy < minD * minD) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      for (let i = 0; i < avoidPoints.length; i++) {
        const ap = avoidPoints[i];
        const minDist = ap.minDist ?? 68;
        const dx = ap.x - x;
        const dy = ap.y - y;
        if (dx * dx + dy * dy < minDist * minDist) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      const scale =
        item.kind === 'ruins_pillar'
          ? 0.9 + rng() * 0.24
          : item.kind === 'alpine_boulder' ||
              item.kind === 'swamp_mud' ||
              item.kind === 'ruins_flagstone'
            ? 0.88 + rng() * 0.3
            : 0.86 + rng() * 0.34;
      const color =
        item.kind === 'frost_shrub'
          ? '#7E968F'
          : item.kind === 'swamp_reeds'
            ? '#637C46'
            : item.kind === 'swamp_mushrooms'
              ? '#737D43'
              : item.kind === 'swamp_mud'
                ? '#5E5A4C'
                : item.kind === 'ruins_flagstone'
                  ? '#8C8879'
                  : item.kind === 'alpine_boulder'
                    ? '#7B7C78'
                    : '#8E8A7E';

      mapCore.decor.push({
        x,
        y,
        kind: item.kind,
        color,
        scale,
        flipX: rng() > 0.5 ? 1 : -1,
      });
      added++;
      addedTotal++;
    }
  }

  return addedTotal;
}

export function makeTreeNode(
  id: string,
  variant: BiomeTreeVariant,
  x: number,
  y: number,
  scale: number,
  rng: () => number
): ResourceNode {
  return {
    id,
    kind: 'tree',
    variant,
    x,
    y,
    scale,
    flipX: rng() > 0.5 ? 1 : -1,
    amount: 5,
    maxAmount: 5,
    regenTimer: 0,
    swayOffset: rng() * Math.PI * 2,
    hitFlash: 0,
    treeStage: 'adult',
    fallProgress: 0,
    fallDirection: rng() > 0.5 ? 1 : -1,
    growthProgress: 1,
    shakeTimer: 0,
  };
}

export function makeBerryBushNode(
  id: string,
  x: number,
  y: number,
  scale: number,
  amount: number,
  rng: () => number
): ResourceNode {
  return {
    id,
    kind: 'berry_bush',
    variant: 'berry',
    x,
    y,
    scale,
    flipX: rng() > 0.5 ? 1 : -1,
    amount,
    maxAmount: 4,
    regenTimer: 0,
    swayOffset: rng() * Math.PI * 2,
    hitFlash: 0,
    treeStage: 'adult',
    fallProgress: 0,
    fallDirection: 1,
    growthProgress: 1,
    shakeTimer: 0,
  };
}

export function makeOreVeinNode(
  id: string,
  kind: 'ore_vein_iron' | 'ore_vein_arcane',
  x: number,
  y: number,
  scale: number,
  rng: () => number
): ResourceNode {
  const maxAmount = kind === 'ore_vein_arcane' ? 4 : 5;
  return {
    id,
    kind,
    variant: kind === 'ore_vein_arcane' ? 'arcane' : 'iron',
    x,
    y,
    scale,
    flipX: rng() > 0.5 ? 1 : -1,
    amount: maxAmount,
    maxAmount,
    regenTimer: 0,
    depletedUntilDay: undefined,
    swayOffset: rng() * Math.PI * 2,
    hitFlash: 0,
    treeStage: 'adult',
    fallProgress: 0,
    fallDirection: 1,
    growthProgress: 1,
    shakeTimer: 0,
  };
}

function makeFruitTreeNode(
  id: string,
  x: number,
  y: number,
  scale: number,
  amount: number,
  rng: () => number
): ResourceNode {
  return {
    id,
    kind: 'fruit_tree',
    variant: 'fruit',
    x,
    y,
    scale,
    flipX: rng() > 0.5 ? 1 : -1,
    amount,
    maxAmount: 5,
    regenTimer: 0,
    swayOffset: rng() * Math.PI * 2,
    hitFlash: 0,
    treeStage: 'adult',
    fallProgress: 0,
    fallDirection: 1,
    growthProgress: 1,
    shakeTimer: 0,
  };
}

function shuffleInPlace<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Permutação determinística pela Seed dos 8 chunks periféricos mantendo todos os biomas essenciais
 * para economia (T1/T2/T3) e doenças, com guardrail climático em row === 0 para mapas continentais
 * e embaralhamento totalmente livre em green_island.
 */
function buildProceduralChunks(
  valleyName: string,
  archetype: MapArchetype,
  rng: () => number
): ChunkBiomeRegion[] {
  const corePool: Array<{ name: string; theme: ChunkBiomeRegion['theme'] }> = [
    { name: 'Picos do Norte', theme: 'northern_mountains' },
    { name: 'Muralha de Gelo', theme: 'pine_highlands' },
    { name: 'Colinas Ancestrais', theme: 'rocky_ridges' },
    { name: 'Bosque dos Sussurros', theme: 'whispering_woods' },
    { name: 'Pântano das Brumas', theme: 'sunken_marshes' },
    { name: 'Delta das Águas Claras', theme: 'south_coast' },
    { name: 'Planície Selvagem', theme: 'beast_plains' },
  ];
  const wildcardPool: Array<{ name: string; theme: ChunkBiomeRegion['theme'] }> = [
    { name: 'Cume dos Ventos', theme: 'northern_mountains' },
    { name: 'Pinhal das Neves', theme: 'pine_highlands' },
    { name: 'Escarpa Cinzenta', theme: 'rocky_ridges' },
    { name: 'Bosque Âmbar', theme: 'whispering_woods' },
    { name: 'Charco Antigo', theme: 'sunken_marshes' },
    { name: 'Prado das Feras', theme: 'beast_plains' },
  ];
  const wildcard = wildcardPool[Math.floor(rng() * wildcardPool.length)];
  const pool = [...corePool, wildcard];

  const outerSlots: Array<{ col: number; row: number }> = [
    { col: 0, row: 0 },
    { col: 1, row: 0 },
    { col: 2, row: 0 },
    { col: 0, row: 1 },
    { col: 2, row: 1 },
    { col: 0, row: 2 },
    { col: 1, row: 2 },
    { col: 2, row: 2 },
  ];

  const assigned = new Map<string, { name: string; theme: ChunkBiomeRegion['theme'] }>();

  if (archetype === 'green_island') {
    shuffleInPlace(pool, rng);
    for (let i = 0; i < outerSlots.length; i++) {
      const slot = outerSlots[i];
      assigned.set(`${slot.col}_${slot.row}`, pool[i]);
    }
  } else {
    // Guardrail climático: garante >= 1 bioma frio/alpino em row === 0 e evita south_coast colado na cordilheira norte
    const coldIndices: number[] = [];
    for (let i = 0; i < pool.length; i++) {
      if (pool[i].theme === 'northern_mountains' || pool[i].theme === 'pine_highlands') {
        coldIndices.push(i);
      }
    }
    const chosenColdIdx = coldIndices[Math.floor(rng() * coldIndices.length)];
    const chosenCold = pool.splice(chosenColdIdx, 1)[0];
    const northCols = shuffleInPlace([0, 1, 2], rng);
    const reservedNorthCol = northCols[0];
    assigned.set(`${reservedNorthCol}_0`, chosenCold);

    const remainingNorthSlots = northCols.slice(1).map((col) => ({ col, row: 0 }));
    const southMidSlots = shuffleInPlace(
      outerSlots.filter((s) => s.row > 0),
      rng
    );

    // Garante que south_coast não caia em row === 0 nos mapas continentais
    const coastIdx = pool.findIndex((p) => p.theme === 'south_coast');
    if (coastIdx >= 0 && southMidSlots.length > 0) {
      const coastBiome = pool.splice(coastIdx, 1)[0];
      const coastSlot = southMidSlots.pop()!;
      assigned.set(`${coastSlot.col}_${coastSlot.row}`, coastBiome);
    }

    const leftoverSlots = shuffleInPlace([...remainingNorthSlots, ...southMidSlots], rng);
    shuffleInPlace(pool, rng);
    for (let i = 0; i < leftoverSlots.length; i++) {
      const slot = leftoverSlots[i];
      assigned.set(`${slot.col}_${slot.row}`, pool[i]);
    }
  }

  const chunks: ChunkBiomeRegion[] = [];
  for (let row = 0; row < CHUNK_GRID_ROWS; row++) {
    for (let col = 0; col < CHUNK_GRID_COLS; col++) {
      if (col === 1 && row === 1) {
        chunks.push({ col: 1, row: 1, name: valleyName, theme: 'settled_valley' });
      } else {
        const picked = assigned.get(`${col}_${row}`) ?? {
          name: 'Planície Selvagem',
          theme: 'beast_plains' as const,
        };
        chunks.push({ col, row, name: picked.name, theme: picked.theme });
      }
    }
  }
  return chunks;
}

/**
 * Gerador de anéis temáticos para mapas expandidos (`5×5` = 25 chunks e `7×7` = 49 chunks):
 * - Centro: vale fundador estável (`settled_valley`)
 * - Anel Interno (8 chunks): biomas médios para expansão inicial e vizinhos
 * - Anel Intermediário (16 chunks, exclusivo do 7×7): biomas ricos entre o vale e a fronteira
 * - Anel Externo (16 chunks no 5×5 / 24 chunks no 7×7): cordilheira norte (`row === 0`),
 *   costa/arquipélago sul (`row === gridRows - 1`, em mapas continentais) e fronteiras selvagens.
 */
function buildProceduralChunksRinged(
  gridCols: number,
  gridRows: number,
  valleyName: string,
  archetype: MapArchetype,
  rng: () => number
): ChunkBiomeRegion[] {
  type BiomeSlot = { name: string; theme: ChunkBiomeRegion['theme'] };
  const assigned = new Map<string, BiomeSlot>();
  const centerCol = Math.floor(gridCols / 2);
  const centerRow = Math.floor(gridRows / 2);

  // 1. Anel Interno (8 chunks ao redor do centro)
  const innerNorthPool: BiomeSlot[] = shuffleInPlace(
    [
      { name: 'Pinhal das Encostas', theme: 'pine_highlands' },
      { name: 'Colinas Ancestrais', theme: 'rocky_ridges' },
      { name: 'Bosque dos Sussurros', theme: 'whispering_woods' },
    ],
    rng
  );
  const innerMidSouthPool: BiomeSlot[] = shuffleInPlace(
    [
      { name: 'Bosque Âmbar', theme: 'whispering_woods' },
      { name: 'Planície Selvagem', theme: 'beast_plains' },
      { name: 'Prado das Feras', theme: 'beast_plains' },
      { name: 'Pântano das Brumas', theme: 'sunken_marshes' },
      { name: 'Escarpa Cinzenta', theme: 'rocky_ridges' },
    ],
    rng
  );

  if (archetype === 'green_island') {
    const allInner = shuffleInPlace([...innerNorthPool, ...innerMidSouthPool], rng);
    const innerCoords = [
      { col: centerCol - 1, row: centerRow - 1 },
      { col: centerCol, row: centerRow - 1 },
      { col: centerCol + 1, row: centerRow - 1 },
      { col: centerCol - 1, row: centerRow },
      { col: centerCol + 1, row: centerRow },
      { col: centerCol - 1, row: centerRow + 1 },
      { col: centerCol, row: centerRow + 1 },
      { col: centerCol + 1, row: centerRow + 1 },
    ];
    for (let i = 0; i < innerCoords.length; i++) {
      assigned.set(`${innerCoords[i].col}_${innerCoords[i].row}`, allInner[i]);
    }
  } else {
    const innerNorthCols = [centerCol - 1, centerCol, centerCol + 1];
    for (let i = 0; i < innerNorthCols.length; i++) {
      assigned.set(`${innerNorthCols[i]}_${centerRow - 1}`, innerNorthPool[i]);
    }
    const innerRest = [
      { col: centerCol - 1, row: centerRow },
      { col: centerCol + 1, row: centerRow },
      { col: centerCol - 1, row: centerRow + 1 },
      { col: centerCol, row: centerRow + 1 },
      { col: centerCol + 1, row: centerRow + 1 },
    ];
    for (let i = 0; i < innerRest.length; i++) {
      assigned.set(`${innerRest[i].col}_${innerRest[i].row}`, innerMidSouthPool[i]);
    }
  }

  // 1b. Anel Intermediário (16 chunks para mapas 7×7+ entre o anel interno e a borda)
  if (gridCols >= 7 && gridRows >= 7) {
    const midNorthPool: BiomeSlot[] = shuffleInPlace(
      [
        { name: 'Encosta dos Pinheiros', theme: 'pine_highlands' },
        { name: 'Serra Cinzenta', theme: 'rocky_ridges' },
        { name: 'Bosque Antigo', theme: 'whispering_woods' },
        { name: 'Desfiladeiro Alto', theme: 'rocky_ridges' },
        { name: 'Pinhal da Neblina', theme: 'pine_highlands' },
      ],
      rng
    );
    const midSouthPool: BiomeSlot[] = shuffleInPlace(
      [
        { name: 'Campos Dourados', theme: 'beast_plains' },
        { name: 'Mata dos Sussurros', theme: 'whispering_woods' },
        { name: 'Brejo Turvo', theme: 'sunken_marshes' },
        { name: 'Planície Alta', theme: 'beast_plains' },
        { name: 'Vale das Águas', theme: 'south_coast' },
      ],
      rng
    );
    const midFlankPool: BiomeSlot[] = shuffleInPlace(
      [
        { name: 'Floresta Âmbar', theme: 'whispering_woods' },
        { name: 'Pedregais do Oeste', theme: 'rocky_ridges' },
        { name: 'Pântano Verde', theme: 'sunken_marshes' },
        { name: 'Estepes Centrais', theme: 'beast_plains' },
        { name: 'Terras Altas', theme: 'pine_highlands' },
        { name: 'Charco das Brumas', theme: 'sunken_marshes' },
      ],
      rng
    );
    if (archetype === 'green_island') {
      const midIsland = shuffleInPlace([...midNorthPool, ...midSouthPool, ...midFlankPool], rng);
      let idx = 0;
      for (let r = centerRow - 2; r <= centerRow + 2; r++) {
        for (let c = centerCol - 2; c <= centerCol + 2; c++) {
          if (Math.max(Math.abs(c - centerCol), Math.abs(r - centerRow)) === 2) {
            assigned.set(`${c}_${r}`, midIsland[idx % midIsland.length]);
            idx++;
          }
        }
      }
    } else {
      for (let i = 0; i < 5; i++) {
        assigned.set(`${centerCol - 2 + i}_${centerRow - 2}`, midNorthPool[i]);
        assigned.set(`${centerCol - 2 + i}_${centerRow + 2}`, midSouthPool[i]);
      }
      const midFlanks = [
        { col: centerCol - 2, row: centerRow - 1 },
        { col: centerCol - 2, row: centerRow },
        { col: centerCol - 2, row: centerRow + 1 },
        { col: centerCol + 2, row: centerRow - 1 },
        { col: centerCol + 2, row: centerRow },
        { col: centerCol + 2, row: centerRow + 1 },
      ];
      for (let i = 0; i < midFlanks.length; i++) {
        assigned.set(`${midFlanks[i].col}_${midFlanks[i].row}`, midFlankPool[i]);
      }
    }
  }

  // 2. Anel Externo (16 chunks no 5×5; 24 chunks no 7×7)
  const northRangePool: BiomeSlot[] = shuffleInPlace(
    [
      { name: 'Picos do Norte', theme: 'northern_mountains' },
      { name: 'Muralha de Gelo', theme: 'pine_highlands' },
      { name: 'Cume dos Ventos', theme: 'northern_mountains' },
      { name: 'Pinhal das Neves', theme: 'pine_highlands' },
      { name: 'Cordilheira Alta', theme: 'rocky_ridges' },
      ...(gridCols >= 7
        ? [
            { name: 'Glaciar Antigo', theme: 'northern_mountains' as const },
            { name: 'Picos da Coroa', theme: 'northern_mountains' as const },
          ]
        : []),
    ],
    rng
  );
  const southCoastPool: BiomeSlot[] = shuffleInPlace(
    [
      { name: 'Delta das Águas Claras', theme: 'south_coast' },
      { name: 'Baía dos Navegantes', theme: 'south_coast' },
      { name: 'Charco Antigo', theme: 'sunken_marshes' },
      { name: 'Enseada do Sul', theme: 'south_coast' },
      { name: 'Brejo das Marés', theme: 'sunken_marshes' },
      ...(gridCols >= 7
        ? [
            { name: 'Costa dos Arrecifes', theme: 'south_coast' as const },
            { name: 'Estuário Meridional', theme: 'south_coast' as const },
          ]
        : []),
    ],
    rng
  );
  const flankFrontierPool: BiomeSlot[] = shuffleInPlace(
    [
      { name: 'Mata Profunda do Oeste', theme: 'whispering_woods' },
      { name: 'Desfiladeiro Sombrio', theme: 'rocky_ridges' },
      { name: 'Estepes da Fronteira', theme: 'beast_plains' },
      { name: 'Pântano Esquecido', theme: 'sunken_marshes' },
      { name: 'Terras Altas do Leste', theme: 'pine_highlands' },
      { name: 'Agulhas de Pedra', theme: 'northern_mountains' },
      ...(gridCols >= 7
        ? [
            { name: 'Bosque do Poente', theme: 'whispering_woods' as const },
            { name: 'Charco da Borda', theme: 'sunken_marshes' as const },
            { name: 'Savana Longínqua', theme: 'beast_plains' as const },
            { name: 'Escarpa do Oriente', theme: 'rocky_ridges' as const },
          ]
        : []),
    ],
    rng
  );

  if (archetype === 'green_island') {
    const outerIslandPool = shuffleInPlace(
      [...northRangePool, ...southCoastPool, ...flankFrontierPool],
      rng
    );
    const outerCoords: Array<{ col: number; row: number }> = [];
    for (let row = 0; row < gridRows; row++) {
      for (let col = 0; col < gridCols; col++) {
        if (row === 0 || row === gridRows - 1 || col === 0 || col === gridCols - 1) {
          outerCoords.push({ col, row });
        }
      }
    }
    for (let i = 0; i < outerCoords.length; i++) {
      assigned.set(
        `${outerCoords[i].col}_${outerCoords[i].row}`,
        outerIslandPool[i % outerIslandPool.length]
      );
    }
  } else {
    for (let col = 0; col < gridCols; col++) {
      assigned.set(`${col}_0`, northRangePool[col % northRangePool.length]);
      assigned.set(`${col}_${gridRows - 1}`, southCoastPool[col % southCoastPool.length]);
    }
    const flankCoords: Array<{ col: number; row: number }> = [];
    for (let row = 1; row < gridRows - 1; row++) {
      flankCoords.push({ col: 0, row });
    }
    for (let row = 1; row < gridRows - 1; row++) {
      flankCoords.push({ col: gridCols - 1, row });
    }
    for (let i = 0; i < flankCoords.length; i++) {
      assigned.set(
        `${flankCoords[i].col}_${flankCoords[i].row}`,
        flankFrontierPool[i % flankFrontierPool.length]
      );
    }
  }

  const chunks: ChunkBiomeRegion[] = [];
  for (let row = 0; row < gridRows; row++) {
    for (let col = 0; col < gridCols; col++) {
      if (col === centerCol && row === centerRow) {
        chunks.push({ col: centerCol, row: centerRow, name: valleyName, theme: 'settled_valley' });
      } else {
        const picked = assigned.get(`${col}_${row}`) ?? {
          name: 'Planície Selvagem',
          theme: 'beast_plains' as const,
        };
        chunks.push({ col, row, name: picked.name, theme: picked.theme });
      }
    }
  }
  return chunks;
}

export function generateValley(
  seed: number,
  forcedArchetype?: MapArchetype,
  options?: GenerateValleyOptions
): GeneratedValley {
  const rng = createRng(seed);
  const layoutRng = createRng((seed ^ 0x51a7c3d9) >>> 0);
  const biomeRng = createRng((seed ^ 0x93c467e1) >>> 0);
  const archetype = forcedArchetype ?? pickArchetype(seed);
  const seedCode = formatSeedCode(seed);
  const valleyName = pickValleyName(seed, archetype);

  const mapPreset: MapSizePreset =
    options?.mapSize === '7x7' ? '7x7' : options?.mapSize === '5x5' ? '5x5' : '3x3';
  const is5x5 = mapPreset === '5x5';
  const is7x7 = mapPreset === '7x7';
  const isExpanded = is5x5 || is7x7;
  const gridCols = is7x7 ? 7 : is5x5 ? 5 : CHUNK_GRID_COLS;
  const gridRows = is7x7 ? 7 : is5x5 ? 5 : CHUNK_GRID_ROWS;
  const mapWidth = gridCols * CHUNK_WIDTH; // 7200 (3x3), 12000 (5x5), 16800 (7x7)
  const mapHeight = gridRows * CHUNK_HEIGHT; // 4800 (3x3), 8000 (5x5), 11200 (7x7)
  const centerCol = Math.floor(gridCols / 2); // 1 (3x3), 2 (5x5), 3 (7x7)
  const centerRow = Math.floor(gridRows / 2); // 1 (3x3), 2 (5x5), 3 (7x7)
  const centerOriginX = centerCol * CHUNK_WIDTH;
  const centerOriginY = centerRow * CHUNK_HEIGHT;

  // 1. Geometria de água orgânica e posição inicial variável da vila dentro da faixa segura do Chunk central
  // Faixa segura aprovada: folga >= 360px das divisas do chunk central
  const river: RiverPoint[] = [];
  const lakes: WaterLake[] = [];
  let islandCenter: { x: number; y: number } | undefined;
  let islandRadii: { rx: number; ry: number } | undefined;
  let coastHarmonics: CoastHarmonic[] | undefined;

  let riverOrientation: RiverOrientation = 'none';
  let riverSide: 'left' | 'right' | 'north' | 'south' | undefined;
  let villageCenter = {
    x: Math.round(centerOriginX + 460 + layoutRng() * 1380),
    y: Math.round(centerOriginY + 380 + layoutRng() * 840),
  };
  let bridge: Bridge = {
    x: -9999,
    y: -9999,
    width: 0,
    height: 0,
    angle: 0,
    enabled: false,
  };

  const phase = rng() * Math.PI * 2;
  const phase2 = rng() * Math.PI * 2;

  if (archetype === 'green_island') {
    // Ilha Verde: costa orgânica recortada centrada na escala dinâmica (7200×4800, 12000×8000 ou 16800×11200)
    islandCenter = { x: mapWidth * 0.5, y: mapHeight * 0.53 };
    islandRadii = is7x7
      ? { rx: 7100, ry: 4500 }
      : is5x5
        ? { rx: 4950, ry: 3150 }
        : { rx: 2850, ry: 1850 };
    const coveSide = rng() > 0.5 ? 0.55 + rng() * 1.1 : -0.6 - rng() * 1.1;
    coastHarmonics = [
      { freq: 2, amp: 0.065 + rng() * 0.035, phase: coveSide },
      { freq: 3, amp: 0.055 + rng() * 0.03, phase: rng() * Math.PI * 2 },
      { freq: 5, amp: 0.038 + rng() * 0.022, phase: rng() * Math.PI * 2 },
      { freq: 7, amp: 0.018 + rng() * 0.014, phase: rng() * Math.PI * 2 },
    ];
  }

  if (archetype === 'lake_basin') {
    // Bacia de Lagos genuína: SEM rio central nem ponte, lagos orgânicos (1–2 perto da vila + periféricos)
    riverOrientation = 'none';
    const lakeAngle1 = layoutRng() * Math.PI * 2;
    const lake1Rx = 142 + rng() * 32;
    const lake1Ry = 94 + rng() * 24;
    const lake1Dist = 455 + layoutRng() * 80; // Margem a ~300–390px da vila (340–540px centro)
    const lake1X = Math.max(
      centerOriginX + 220,
      Math.min(centerOriginX + CHUNK_WIDTH - 220, villageCenter.x + Math.cos(lakeAngle1) * lake1Dist)
    );
    const lake1Y = Math.max(
      centerOriginY + 180,
      Math.min(centerOriginY + CHUNK_HEIGHT - 180, villageCenter.y + Math.sin(lakeAngle1) * lake1Dist)
    );
    lakes.push({
      x: lake1X,
      y: lake1Y,
      rx: lake1Rx,
      ry: lake1Ry,
      rotation: (rng() - 0.5) * 0.55,
    });

    // Segundo lago no hemisfério oposto do Chunk central/transição
    const lakeAngle2 = lakeAngle1 + Math.PI * (0.72 + layoutRng() * 0.56);
    const lake2Dist = 700 + layoutRng() * 220;
    const lake2X = Math.max(
      centerOriginX + 180,
      Math.min(centerOriginX + CHUNK_WIDTH - 180, villageCenter.x + Math.cos(lakeAngle2) * lake2Dist)
    );
    const lake2Y = Math.max(
      centerOriginY + 160,
      Math.min(centerOriginY + CHUNK_HEIGHT - 160, villageCenter.y + Math.sin(lakeAngle2) * lake2Dist)
    );
    if (Math.hypot(lake2X - lake1X, lake2Y - lake1Y) >= 440) {
      lakes.push({
        x: lake2X,
        y: lake2Y,
        rx: 158 + rng() * 42,
        ry: 102 + rng() * 28,
        rotation: (rng() - 0.5) * 0.55,
      });
    }

    // Lagos periféricos espalhados pelos chunks externos
    const rawOuterCells: Array<{ col: number; row: number }> = [];
    for (let r = 0; r < gridRows; r++) {
      for (let c = 0; c < gridCols; c++) {
        if (c === centerCol && r === centerRow) continue;
        rawOuterCells.push({ col: c, row: r });
      }
    }
    const outerChunkCenters = shuffleInPlace(rawOuterCells, layoutRng);
    const targetPeripheralLakes = is7x7
      ? 18 + (layoutRng() > 0.45 ? 3 : 0)
      : is5x5
        ? 11 + (layoutRng() > 0.45 ? 2 : 0)
        : 5 + (layoutRng() > 0.45 ? 1 : 0);
    for (let i = 0; i < outerChunkCenters.length && lakes.length < 2 + targetPeripheralLakes; i++) {
      const cell = outerChunkCenters[i];
      const lx = cell.col * CHUNK_WIDTH + 420 + rng() * (CHUNK_WIDTH - 840);
      const minY = cell.row === 0 ? MOUNTAIN_BAND_Y + 320 : cell.row * CHUNK_HEIGHT + 300;
      const maxY = (cell.row + 1) * CHUNK_HEIGHT - 300;
      const ly = minY + rng() * Math.max(120, maxY - minY);
      if (Math.hypot(lx - villageCenter.x, ly - villageCenter.y) < 560) continue;
      if (lakes.some((other) => Math.hypot(other.x - lx, other.y - ly) < 520)) continue;
      lakes.push({
        x: lx,
        y: ly,
        rx: 170 + rng() * 60,
        ry: 112 + rng() * 38,
        rotation: (rng() - 0.5) * 0.6,
      });
    }
  } else {
    // winding_river ou green_island: sorteia entre 6 layouts reais de rio pela Seed
    type RiverLayoutPreset =
      | { orientation: 'vertical'; side: 'right' }
      | { orientation: 'vertical'; side: 'left' }
      | { orientation: 'horizontal'; side: 'north' }
      | { orientation: 'horizontal'; side: 'south' }
      | { orientation: 'diagonal_nw_se'; side: 'right' | 'left' }
      | { orientation: 'diagonal_ne_sw'; side: 'right' | 'left' };

    const presets: RiverLayoutPreset[] = [
      { orientation: 'vertical', side: 'right' },
      { orientation: 'vertical', side: 'left' },
      { orientation: 'horizontal', side: 'north' },
      { orientation: 'horizontal', side: 'south' },
      { orientation: 'diagonal_nw_se', side: layoutRng() < 0.5 ? 'right' : 'left' },
      { orientation: 'diagonal_ne_sw', side: layoutRng() < 0.5 ? 'right' : 'left' },
    ];
    let chosen = presets[Math.floor(layoutRng() * presets.length)];
    if (options?.forcedRiverOrientation && options.forcedRiverOrientation !== 'none') {
      const forcedOri = options.forcedRiverOrientation;
      const forcedSide =
        options.forcedRiverSide ??
        (forcedOri === 'horizontal' ? 'south' : 'right');
      if (forcedOri === 'horizontal') {
        chosen = {
          orientation: 'horizontal',
          side: forcedSide === 'north' ? 'north' : 'south',
        };
      } else {
        chosen = {
          orientation: forcedOri,
          side: forcedSide === 'left' ? 'left' : 'right',
        };
      }
    }

    riverOrientation = chosen.orientation;
    riverSide = chosen.side;

    // Ajusta villageCenter na faixa segura do chunk central dando boa moldura ao rio
    if (riverOrientation === 'vertical' && riverSide === 'right') {
      villageCenter = {
        x: Math.round(centerOriginX + 460 + layoutRng() * 980),
        y: Math.round(centerOriginY + 380 + layoutRng() * 840),
      };
    } else if (riverOrientation === 'vertical' && riverSide === 'left') {
      villageCenter = {
        x: Math.round(centerOriginX + 860 + layoutRng() * 980),
        y: Math.round(centerOriginY + 380 + layoutRng() * 840),
      };
    } else if (riverOrientation === 'horizontal' && riverSide === 'north') {
      villageCenter = {
        x: Math.round(centerOriginX + 460 + layoutRng() * 1380),
        y: Math.round(centerOriginY + 640 + layoutRng() * 580),
      };
    } else if (riverOrientation === 'horizontal' && riverSide === 'south') {
      villageCenter = {
        x: Math.round(centerOriginX + 460 + layoutRng() * 1380),
        y: Math.round(centerOriginY + 380 + layoutRng() * 560),
      };
    } else if (riverSide === 'right') {
      villageCenter = {
        x: Math.round(centerOriginX + 460 + layoutRng() * 920),
        y: Math.round(centerOriginY + 420 + layoutRng() * 760),
      };
    } else {
      villageCenter = {
        x: Math.round(centerOriginX + 920 + layoutRng() * 920),
        y: Math.round(centerOriginY + 420 + layoutRng() * 760),
      };
    }

    const perpOffset = 385 + layoutRng() * 105; // 385..490px perpendicular à vila
    const isIsland = archetype === 'green_island';

    if (riverOrientation === 'horizontal') {
      const riverSteps = is7x7 ? 140 : is5x5 ? 104 : 72;
      const sideSign = riverSide === 'north' ? -1 : 1;
      const anchorY = Math.max(
        MOUNTAIN_BAND_Y + 260,
        Math.min(mapHeight - 260, villageCenter.y + sideSign * perpOffset)
      );
      const tVillage = (villageCenter.x + 40) / (mapWidth + 100);
      const waveAt = (t: number) =>
        Math.sin(t * Math.PI * 4.6 + phase) * (isIsland ? 115 : 150) +
        Math.cos(t * Math.PI * 9.2 + phase2) * (isIsland ? 34 : 46);
      const waveAtV = waveAt(tVillage);

      for (let i = 0; i <= riverSteps; i++) {
        const t = i / riverSteps;
        const x = -40 + t * (mapWidth + 100);
        const dtV = (t - tVillage) / 0.11;
        const villageCalm = 1 - 0.65 * Math.exp(-dtV * dtV);
        const meander = (waveAt(t) - waveAtV) * villageCalm;
        const y = Math.max(MOUNTAIN_BAND_Y + 220, Math.min(mapHeight - 220, anchorY + meander));
        const width = isIsland
          ? 62 + Math.sin(t * Math.PI * 6) * 12
          : 72 + Math.sin(t * Math.PI * 6.4 + 0.5) * 16 + t * 14;
        river.push({ x, y, width });
      }

      const bridgeX = villageCenter.x + (rng() - 0.5) * 48;
      const riverAtBridge = sampleRiverAtX(bridgeX, river);
      const clampedSlope = Math.max(-0.32, Math.min(0.32, riverAtBridge.slope));
      bridge = {
        x: bridgeX,
        y: riverAtBridge.y,
        width: riverAtBridge.width + 64,
        height: 48,
        angle: Math.atan2(1, -clampedSlope), // ≈ π/2 (travessia Norte-Sul)
        enabled: true,
      };
    } else {
      // vertical ou diagonal suave (|dx/dy| <= 0.52)
      const riverSteps = is7x7 ? 124 : is5x5 ? 92 : 64;
      const sideSign = riverSide === 'left' ? -1 : 1;
      const baseSlope =
        riverOrientation === 'diagonal_nw_se'
          ? 0.24 + layoutRng() * 0.12
          : riverOrientation === 'diagonal_ne_sw'
            ? -(0.24 + layoutRng() * 0.12)
            : 0;
      const slopeScale = Math.hypot(1, baseSlope);
      const anchorXAtVillage = villageCenter.x + sideSign * perpOffset * slopeScale;
      const tVillage = (villageCenter.y + 40) / (mapHeight + 100);
      const amp1 = baseSlope !== 0 ? 64 : isIsland ? 125 : 155;
      const amp2 = baseSlope !== 0 ? 20 : isIsland ? 36 : 48;
      const waveAt = (t: number) =>
        Math.sin(t * Math.PI * (baseSlope !== 0 ? 3.2 : 4.4) + phase) * amp1 +
        Math.cos(t * Math.PI * (baseSlope !== 0 ? 6.4 : 8.8) + phase2) * amp2;
      const waveAtV = waveAt(tVillage);

      for (let i = 0; i <= riverSteps; i++) {
        const t = i / riverSteps;
        const y = -40 + t * (mapHeight + 100);
        const dtV = (t - tVillage) / 0.11;
        const villageCalm = 1 - 0.65 * Math.exp(-dtV * dtV);
        const diagonalShift = (y - villageCenter.y) * baseSlope;
        const meander = (waveAt(t) - waveAtV) * villageCalm;
        const x = Math.max(
          220,
          Math.min(mapWidth - 220, anchorXAtVillage + diagonalShift + meander)
        );
        const width = isIsland
          ? 62 + Math.sin(t * Math.PI * 6) * 12
          : 74 + Math.sin(t * Math.PI * 6.8 + 0.6) * 16 + t * 18;
        river.push({ x, y, width });
      }

      const bridgeY = villageCenter.y + (rng() - 0.5) * 32;
      const riverAtBridge = sampleRiverAtY(bridgeY, river);
      const clampedSlope = Math.max(-0.5, Math.min(0.5, riverAtBridge.slope));
      bridge = {
        x: riverAtBridge.x,
        y: bridgeY,
        width: riverAtBridge.width + 64,
        height: 48,
        angle: Math.atan2(-clampedSlope, 1), // |angle| <= 26.6° (perspectiva 2.5D limpa)
        enabled: true,
      };
    }
  }

  // 2. Montanhas suaves ao fundo (colinas arredondadas em camadas atmosféricas ao longo do Norte)
  const mountains: MountainPeak[] = [];
  if (archetype !== 'green_island') {
    const mStep0Base = is7x7 ? 275 : is5x5 ? 230 : 175;
    const mStep0Var = is7x7 ? 135 : is5x5 ? 115 : 95;
    for (let x = -100; x < mapWidth + 220; x += mStep0Base + rng() * mStep0Var) {
      mountains.push({
        x,
        y: 182 + rng() * 28,
        width: 310 + rng() * 145,
        height: 135 + rng() * 65,
        layer: 0,
        snowCap: 0.22 + rng() * 0.12,
      });
    }
    const mStep1Base = is7x7 ? 250 : is5x5 ? 210 : 160;
    const mStep1Var = is7x7 ? 120 : is5x5 ? 105 : 85;
    for (let x = -60; x < mapWidth + 180; x += mStep1Base + rng() * mStep1Var) {
      mountains.push({
        x,
        y: 234 + rng() * 26,
        width: 260 + rng() * 125,
        height: 98 + rng() * 48,
        layer: 1,
        snowCap: 0.14 + rng() * 0.1,
      });
    }
  }

  // 3. Manchas orgânicas de prado quente (paleta oliva/terrosa coesa com os sprites pintados)
  const meadowTones = ['#789A4F', '#86A859', '#7EA053', '#6E8F47', '#8FAF60', '#83A356'];
  const meadowPatchCount = is7x7 ? 340 : is5x5 ? 240 : 140;
  const meadowPatches = Array.from({ length: meadowPatchCount }, () => ({
    x: 110 + rng() * (mapWidth - 220),
    y: MOUNTAIN_BAND_Y + 30 + rng() * (mapHeight - MOUNTAIN_BAND_Y - 100),
    rx: 95 + rng() * 215,
    ry: 65 + rng() * 135,
    tone: meadowTones[Math.floor(rng() * meadowTones.length)],
  }));

  const chunks = isExpanded
    ? buildProceduralChunksRinged(gridCols, gridRows, valleyName, archetype, biomeRng)
    : buildProceduralChunks(valleyName, archetype, biomeRng);

  const mapCore: WorldMapData = {
    width: mapWidth,
    height: mapHeight,
    archetype,
    archetypeLabel: ARCHETYPE_LABELS[archetype],
    river,
    riverOrientation,
    ...(riverSide ? { riverSide } : {}),
    lakes,
    hills: [],
    bridge,
    mountains,
    decor: [],
    meadowPatches,
    islandCenter,
    islandRadii,
    coastHarmonics,
    chunks,
  };

  // Colinas / afloramentos rochosos periféricos para enriquecer o relevo do vale
  const hills: HillOutcrop[] = [];
  const maxHills = is7x7 ? 20 : is5x5 ? 14 : 7;
  const maxHillAttempts = is7x7 ? 60 : is5x5 ? 42 : 18;
  for (let i = 0; i < maxHillAttempts && hills.length < maxHills; i++) {
    let hx: number;
    let hy: number;
    if (!isExpanded || i < 18) {
      const angle = (i / 10) * Math.PI * 2 + rng() * 0.5;
      const dist = 540 + rng() * 340;
      hx = villageCenter.x + Math.cos(angle) * dist;
      hy = villageCenter.y + Math.sin(angle) * dist * 0.68;
    } else {
      hx = 320 + rng() * (mapWidth - 640);
      hy = MOUNTAIN_BAND_Y + 180 + rng() * (mapHeight - MOUNTAIN_BAND_Y - 380);
      if (Math.hypot(hx - villageCenter.x, hy - villageCenter.y) < 760) continue;
    }
    if (hx < 170 || hx > mapWidth - 170) continue;
    if (hy < MOUNTAIN_BAND_Y + 115 || hy > mapHeight - 165) continue;
    if (isPointInWater(hx, hy, mapCore, 95)) continue;
    if (isBridgeActive(bridge) && Math.hypot(hx - bridge.x, hy - bridge.y) < 170) continue;
    if (hills.some((h) => Math.hypot(h.x - hx, h.y - hy) < 230)) continue;
    const kindRoll = rng();
    const hillKind: 'grass' | 'large' | 'rocky' =
      kindRoll < 0.38 ? 'grass' : kindRoll < 0.72 ? 'large' : 'rocky';
    hills.push({
      x: hx,
      y: hy,
      rx: 75 + rng() * 48,
      ry: 46 + rng() * 28,
      rotation: (rng() - 0.5) * 0.45,
      rockCount: 3 + Math.floor(rng() * 4),
      hillKind,
    });
  }
  mapCore.hills = hills;

  // 4. Recursos: Florestas densas nas bordas + bosques próximos + arbustos de frutas
  let nextId = 1;
  const resources: ResourceNode[] = [];

  const isTooCloseToResources = (x: number, y: number, minDist: number): boolean => {
    for (let i = 0; i < resources.length; i++) {
      const dx = resources[i].x - x;
      const dy = resources[i].y - y;
      if (dx * dx + dy * dy < minDist * minDist) return true;
    }
    return false;
  };

  // Trava mínima #1: garante pelo menos 8 árvores alcançáveis perto dos fundadores
  const guaranteedTreeAngles = [0.25, 0.95, 1.7, 2.35, 3.05, 3.8, 4.55, 5.4];
  for (const angle of guaranteedTreeAngles) {
    for (let tries = 0; tries < 6; tries++) {
      const dist = 220 + rng() * 145;
      const x = villageCenter.x + Math.cos(angle + tries * 0.18) * dist;
      const y = villageCenter.y + Math.sin(angle + tries * 0.18) * dist * 0.82;
      if (
        x > 100 &&
        x < mapWidth - 100 &&
        y > MOUNTAIN_BAND_Y + 60 &&
        y < mapHeight - 100 &&
        !isPointInWater(x, y, mapCore, 46) &&
        (!isBridgeActive(bridge) || Math.hypot(x - bridge.x, y - bridge.y) > 105) &&
        !isTooCloseToResources(x, y, 70)
      ) {
        const variant: 'oak' | 'pine' | 'birch' =
          rng() > 0.36 ? 'oak' : rng() > 0.4 ? 'pine' : 'birch';
        resources.push(
          makeTreeNode(`res_${nextId++}`, variant, x, y, 0.92 + rng() * 0.28, rng)
        );
        break;
      }
    }
  }

  // Florestas densas nas bordas e bosques orgânicos pelo vale e chunks vizinhos
  const targetTrees = is7x7 ? 780 : is5x5 ? 520 : 280;
  const maxTreeAttempts = is7x7 ? 13500 : is5x5 ? 9000 : 4500;
  let attempts = 0;
  while (resources.length < targetTrees && attempts < maxTreeAttempts) {
    attempts++;
    const x = 85 + rng() * (mapWidth - 170);
    const y = MOUNTAIN_BAND_Y + 35 + rng() * (mapHeight - MOUNTAIN_BAND_Y - 105);

    const distToVillage = Math.hypot(x - villageCenter.x, y - villageCenter.y);
    if (distToVillage < 205) continue;
    if (isPointInWater(x, y, mapCore, 44)) continue;
    if (isBridgeActive(bridge) && Math.hypot(x - bridge.x, y - bridge.y) < 110) continue;

    const farBank =
      river.length >= 2
        ? !arePointsSameSideOfRiver(x, y, villageCenter.x, villageCenter.y, mapCore)
        : !isPointInCentralChunk(x, y, 0, mapCore);
    const edgeFactor =
      Math.min(x, mapWidth - x) < 470 ||
      y < MOUNTAIN_BAND_Y + 230 ||
      y > mapHeight - 290 ||
      farBank;

    if (!edgeFactor && rng() > 0.3) continue;
    if (isTooCloseToResources(x, y, 66)) continue;

    const biomeTheme = getChunkBiomeAt(x, y, mapCore)?.theme ?? 'settled_valley';
    const variant = pickBiomeTreeVariant(biomeTheme, x, y, rng, mapCore);

    resources.push(
      makeTreeNode(`res_${nextId++}`, variant, x, y, 0.86 + rng() * 0.38, rng)
    );
  }

  // Trava mínima #2: garante pelo menos 6 arbustos de frutas alcançáveis perto dos fundadores
  const guaranteedBushAngles = [0.55, 1.45, 2.55, 3.45, 4.35, 5.15, 5.85];
  for (const angle of guaranteedBushAngles) {
    for (let tries = 0; tries < 6; tries++) {
      const dist = 148 + rng() * 145;
      const x = villageCenter.x + Math.cos(angle + tries * 0.2) * dist;
      const y = villageCenter.y + Math.sin(angle + tries * 0.2) * dist * 0.82;
      if (
        x > 95 &&
        x < mapWidth - 95 &&
        y > MOUNTAIN_BAND_Y + 55 &&
        y < mapHeight - 95 &&
        !isPointInWater(x, y, mapCore, 36) &&
        !isTooCloseToResources(x, y, 48)
      ) {
        resources.push(
          makeBerryBushNode(`res_${nextId++}`, x, y, 0.94 + rng() * 0.24, 4, rng)
        );
        break;
      }
    }
  }

  const targetBushes = is7x7 ? 150 : is5x5 ? 112 : 64;
  const maxBushAttempts = is7x7 ? 5200 : is5x5 ? 4000 : 2000;
  let bushCount = resources.filter((r) => r.kind === 'berry_bush').length;
  attempts = 0;
  while (bushCount < targetBushes && attempts < maxBushAttempts) {
    attempts++;
    const x = 110 + rng() * (mapWidth - 220);
    const y = MOUNTAIN_BAND_Y + 55 + rng() * (mapHeight - MOUNTAIN_BAND_Y - 125);
    if (Math.hypot(x - villageCenter.x, y - villageCenter.y) < 140) continue;
    if (isPointInWater(x, y, mapCore, 36)) continue;
    if (isTooCloseToResources(x, y, 50)) continue;

    resources.push(
      makeBerryBushNode(
        `res_${nextId++}`,
        x,
        y,
        0.88 + rng() * 0.28,
        3 + Math.floor(rng() * 2),
        rng
      )
    );
    bushCount++;
  }

  // Árvores frutíferas naturais (macieiras) distribuídas por Seed em clareiras e prados
  const guaranteedFruitAngles = [1.1, 4.15];
  for (const angle of guaranteedFruitAngles) {
    for (let tries = 0; tries < 8; tries++) {
      const dist = 178 + rng() * 115;
      const x = villageCenter.x + Math.cos(angle + tries * 0.24) * dist;
      const y = villageCenter.y + Math.sin(angle + tries * 0.24) * dist * 0.8;
      if (
        x > 110 &&
        x < mapWidth - 110 &&
        y > MOUNTAIN_BAND_Y + 70 &&
        y < mapHeight - 110 &&
        !isPointInWater(x, y, mapCore, 46) &&
        (!isBridgeActive(bridge) || Math.hypot(x - bridge.x, y - bridge.y) > 95) &&
        !isTooCloseToResources(x, y, 74)
      ) {
        resources.push(
          makeFruitTreeNode(`res_${nextId++}`, x, y, 0.9 + rng() * 0.2, 5, rng)
        );
        break;
      }
    }
  }

  const targetFruitTrees = is7x7 ? 58 : is5x5 ? 42 : 24;
  const maxFruitAttempts = is7x7 ? 3800 : is5x5 ? 2800 : 1400;
  let fruitTreeCount = resources.filter((r) => r.kind === 'fruit_tree').length;
  attempts = 0;
  while (fruitTreeCount < targetFruitTrees && attempts < maxFruitAttempts) {
    attempts++;
    const x = 180 + rng() * (mapWidth - 360);
    const y = MOUNTAIN_BAND_Y + 95 + rng() * (mapHeight - MOUNTAIN_BAND_Y - 210);
    const distToVillage = Math.hypot(x - villageCenter.x, y - villageCenter.y);
    if (distToVillage < 175) continue;
    if (isPointInWater(x, y, mapCore, 48)) continue;
    if (isBridgeActive(bridge) && Math.hypot(x - bridge.x, y - bridge.y) < 110) continue;
    // Prefere prados mais abertos sem poluir florestas densas de madeira
    if (isTooCloseToResources(x, y, 88)) continue;

    resources.push(
      makeFruitTreeNode(
        `res_${nextId++}`,
        x,
        y,
        0.9 + rng() * 0.2,
        4 + Math.floor(rng() * 2),
        rng
      )
    );
    fruitTreeCount++;
  }

  // 5. Fauna viva do vale & biomas (v0.41.3 Corte 1B: orçamento neutro substituindo parte dos chunks periféricos)
  const animals: Animal[] = [];
  const createGeneratedAnimal = (
    species: Animal['species'],
    x: number,
    y: number,
    forceAntlers = false
  ): Animal => {
    const isBear = species === 'bear';
    const isElk = species === 'elk';
    const isGoat = species === 'goat';
    const isDuck = species === 'duck';
    const isPheasant = species === 'pheasant';
    const isBoar = species === 'boar';
    const isRabbit = species === 'rabbit';
    const maxHealth = isBear
      ? 55
      : isElk
        ? 34
        : isBoar
          ? 30
          : isGoat
            ? 18
            : isDuck || isPheasant
              ? 6
              : isRabbit
                ? 7
                : 20;
    const armorClass = isBear ? 12 : isRabbit || isDuck || isPheasant ? 10 : 11;
    const coatTones = ['#AE7549', '#9F663C', '#BA8153', '#935F3A'];
    const coatColor = isBear
      ? '#4A3426'
      : isElk
        ? '#7D5B3E'
        : isGoat
          ? '#D8D0C0'
          : isDuck
            ? '#3B6E4C'
            : isPheasant
              ? '#9E532E'
              : isBoar
                ? '#5D4432'
                : isRabbit
                  ? '#C29A70'
                  : coatTones[Math.floor(rng() * coatTones.length)];
    const scale = isRabbit || isDuck || isPheasant
      ? 0.9 + rng() * 0.18
      : isBear || isElk
        ? 0.96 + rng() * 0.1
        : 0.94 + rng() * 0.16;
    const base: Animal = {
      id: `ani_${nextId++}`,
      species,
      x,
      y,
      vx: 0,
      vy: 0,
      facing: rng() > 0.5 ? 1 : -1,
      walkPhase: rng() * Math.PI * 2,
      state: 'grazing',
      stateTimer: 1.5 + rng() * 4,
      targetPos: null,
      health: maxHealth,
      maxHealth,
      armorClass,
      combatCooldown: 0,
      aggroTargetId: null,
      chargeTimer: 0,
      hasAntlers: isElk || (species === 'deer' && (forceAntlers || rng() > 0.55)),
      scale,
      coatColor,
      fadeTimer: 0,
    };
    if (isBear) {
      base.homeX = x;
      base.homeY = y;
    }
    return base;
  };

  const herdCenters = is7x7
    ? [
        { x: villageCenter.x - 290, y: villageCenter.y - 235 },
        { x: villageCenter.x - 255, y: villageCenter.y + 265 },
        { x: villageCenter.x + 295, y: villageCenter.y - 210 },
        { x: villageCenter.x + 280, y: villageCenter.y + 245 },
        { x: 5800, y: 5500 },
        { x: 11000, y: 5600 },
        { x: 8400, y: 3900 },
        { x: 8400, y: 7400 },
        { x: 3800, y: 5700 },
        { x: 13000, y: 5500 },
        { x: 3400, y: 2400 },
        { x: 13200, y: 2500 },
        { x: 3500, y: 8800 },
        { x: 13300, y: 8900 },
        { x: 1400, y: 5600 },
        { x: 15400, y: 5600 },
      ]
    : is5x5
      ? [
          { x: villageCenter.x - 290, y: villageCenter.y - 235 },
          { x: villageCenter.x - 255, y: villageCenter.y + 265 },
          { x: villageCenter.x + 295, y: villageCenter.y - 210 },
          { x: villageCenter.x + 280, y: villageCenter.y + 245 },
          { x: 3400, y: 3900 },
          { x: 8600, y: 4000 },
          { x: 6000, y: 2300 },
          { x: 6000, y: 5800 },
          { x: 1400, y: 4100 },
          { x: 10600, y: 3900 },
          { x: 3500, y: 6900 },
          { x: 8700, y: 1200 },
        ]
      : [
          { x: villageCenter.x - 290, y: villageCenter.y - 235 },
          { x: villageCenter.x - 255, y: villageCenter.y + 265 },
          { x: villageCenter.x + 295, y: villageCenter.y - 210 },
          { x: villageCenter.x + 280, y: villageCenter.y + 245 },
          { x: 1200, y: 2200 },
          { x: 5800, y: 2300 },
          { x: 3600, y: 3900 },
          { x: 2200, y: 1100 },
          { x: 5000, y: 3800 },
        ];

  for (let hIdx = 0; hIdx < herdCenters.length; hIdx++) {
    const herd = herdCenters[hIdx];
    const biomeTheme = getChunkBiomeAt(herd.x, herd.y, mapCore)?.theme;
    let herdSpecies: Animal['species'] = 'deer';
    let herdSize = 3;
    if (hIdx >= 4) {
      if (biomeTheme === 'northern_mountains' || biomeTheme === 'rocky_ridges') {
        herdSpecies = 'goat';
        herdSize = 3;
      } else if (biomeTheme === 'pine_highlands') {
        herdSpecies = hIdx % 2 === 0 ? 'goat' : 'elk';
        herdSize = herdSpecies === 'elk' ? 2 : 3;
      } else if (biomeTheme === 'whispering_woods' || biomeTheme === 'ancient_wilds') {
        herdSpecies = 'elk';
        herdSize = 2;
      } else if (biomeTheme === 'sunken_marshes' || biomeTheme === 'south_coast') {
        herdSpecies = 'duck';
        herdSize = 3;
      } else if (biomeTheme === 'beast_plains' && hIdx % 2 === 1) {
        herdSpecies = 'pheasant';
        herdSize = 3;
      }
    }
    const waterPad = herdSpecies === 'duck' ? 14 : 45;
    for (let i = 0; i < herdSize; i++) {
      for (let tries = 0; tries < 8; tries++) {
        const x = Math.max(130, Math.min(mapWidth - 130, herd.x + (rng() - 0.5) * 165));
        const y = Math.max(
          MOUNTAIN_BAND_Y + 85,
          Math.min(mapHeight - 130, herd.y + (rng() - 0.5) * 135)
        );
        if (isPointInWater(x, y, mapCore, waterPad)) continue;
        animals.push(createGeneratedAnimal(herdSpecies, x, y, i === 0));
        break;
      }
    }
  }

  let safetyDeer = 0;
  while (animals.length < 8 && safetyDeer < 80) {
    safetyDeer++;
    const angle = rng() * Math.PI * 2;
    const dist = 240 + rng() * 260;
    const x = villageCenter.x + Math.cos(angle) * dist;
    const y = villageCenter.y + Math.sin(angle) * dist * 0.8;
    if (
      x > 120 &&
      x < mapWidth - 120 &&
      y > MOUNTAIN_BAND_Y + 80 &&
      y < mapHeight - 120 &&
      !isPointInWater(x, y, mapCore, 44)
    ) {
      animals.push(createGeneratedAnimal('deer', x, y));
    }
  }

  // Coelhos, faisões e patos em prados, bordas de floresta e várzeas (orçamento neutro)
  const rabbitSpots = is7x7
    ? [
        { x: villageCenter.x - 165, y: villageCenter.y + 110 },
        { x: villageCenter.x + 170, y: villageCenter.y - 125 },
        { x: villageCenter.x - 120, y: villageCenter.y - 185 },
        { x: villageCenter.x + 145, y: villageCenter.y + 165 },
        { x: villageCenter.x - 360, y: villageCenter.y + 45 },
        { x: villageCenter.x + 310, y: villageCenter.y + 40 },
        { x: villageCenter.x + 60, y: villageCenter.y + 275 },
        { x: 5900, y: 5800 },
        { x: 10800, y: 5400 },
        { x: 8200, y: 7200 },
        { x: 8500, y: 4000 },
        { x: 3600, y: 2500 },
        { x: 13100, y: 8700 },
        { x: 1500, y: 3900 },
        { x: 15200, y: 7200 },
      ]
    : is5x5
      ? [
          { x: villageCenter.x - 165, y: villageCenter.y + 110 },
          { x: villageCenter.x + 170, y: villageCenter.y - 125 },
          { x: villageCenter.x - 120, y: villageCenter.y - 185 },
          { x: villageCenter.x + 145, y: villageCenter.y + 165 },
          { x: villageCenter.x - 360, y: villageCenter.y + 45 },
          { x: villageCenter.x + 310, y: villageCenter.y + 40 },
          { x: villageCenter.x + 60, y: villageCenter.y + 275 },
          { x: 3500, y: 4200 },
          { x: 8400, y: 3800 },
          { x: 5800, y: 5600 },
          { x: 6100, y: 2400 },
          { x: 1600, y: 2500 },
          { x: 10300, y: 5500 },
        ]
      : [
          { x: villageCenter.x - 165, y: villageCenter.y + 110 },
          { x: villageCenter.x + 170, y: villageCenter.y - 125 },
          { x: villageCenter.x - 120, y: villageCenter.y - 185 },
          { x: villageCenter.x + 145, y: villageCenter.y + 165 },
          { x: villageCenter.x - 360, y: villageCenter.y + 45 },
          { x: villageCenter.x + 310, y: villageCenter.y + 40 },
          { x: villageCenter.x + 60, y: villageCenter.y + 275 },
          { x: 1400, y: 2600 },
          { x: 5700, y: 2200 },
          { x: 3400, y: 3700 },
          { x: 4800, y: 1200 },
        ];
  for (let sIdx = 0; sIdx < rabbitSpots.length; sIdx++) {
    const spot = rabbitSpots[sIdx];
    const theme = getChunkBiomeAt(spot.x, spot.y, mapCore)?.theme;
    let sp: Animal['species'] = 'rabbit';
    if (sIdx === 5 || sIdx === 6) {
      sp = 'pheasant';
    } else if (sIdx >= 7) {
      if (theme === 'sunken_marshes' || theme === 'south_coast') {
        sp = 'duck';
      } else if (
        theme === 'northern_mountains' ||
        theme === 'pine_highlands' ||
        theme === 'rocky_ridges'
      ) {
        sp = 'goat';
      } else if (theme === 'whispering_woods' || theme === 'beast_plains') {
        sp = sIdx % 2 === 0 ? 'pheasant' : 'rabbit';
      }
    }
    const waterPad = sp === 'duck' ? 14 : 36;
    for (let tries = 0; tries < 8; tries++) {
      const x = Math.max(120, Math.min(mapWidth - 120, spot.x + (rng() - 0.5) * 95));
      const y = Math.max(
        MOUNTAIN_BAND_Y + 80,
        Math.min(mapHeight - 120, spot.y + (rng() - 0.5) * 85)
      );
      if (isPointInWater(x, y, mapCore, waterPad)) continue;
      animals.push(createGeneratedAnimal(sp, x, y));
      break;
    }
  }

  // Patos na margem do rio/lago do vale (substituindo 0 extras pesados — no máximo 2 aves aquáticas no vale)
  const duckAnchors: Vec2[] = [];
  if (mapCore.river.length >= 4) {
    const rPt = mapCore.river[Math.floor(mapCore.river.length * 0.45)];
    duckAnchors.push({ x: rPt.x + (rPt.width + 26), y: rPt.y });
    const rPt2 = mapCore.river[Math.floor(mapCore.river.length * 0.68)];
    duckAnchors.push({ x: rPt2.x - (rPt2.width + 26), y: rPt2.y });
  } else if (mapCore.lakes.length > 0) {
    const lk = mapCore.lakes[0];
    duckAnchors.push({ x: lk.x + lk.rx + 22, y: lk.y });
    duckAnchors.push({ x: lk.x - lk.rx - 22, y: lk.y + 14 });
  }
  for (const dAnchor of duckAnchors) {
    for (let tries = 0; tries < 8; tries++) {
      const x = Math.max(120, Math.min(mapWidth - 120, dAnchor.x + (rng() - 0.5) * 60));
      const y = Math.max(
        MOUNTAIN_BAND_Y + 85,
        Math.min(mapHeight - 120, dAnchor.y + (rng() - 0.5) * 60)
      );
      if (isPointInWater(x, y, mapCore, 12)) continue;
      animals.push(createGeneratedAnimal('duck', x, y));
      break;
    }
  }

  // Javalis perto da borda do vale e Ursos territoriais apenas nos biomas periféricos (>= 650px da vila inicial e fora do chunk central)
  const boarSpots = is7x7
    ? [
        { x: villageCenter.x - 350, y: villageCenter.y - 110 },
        { x: villageCenter.x - 180, y: villageCenter.y + 330 },
        { x: villageCenter.x + 90, y: villageCenter.y - 310 },
        { x: villageCenter.x + 350, y: villageCenter.y - 105 },
        { x: villageCenter.x + 305, y: villageCenter.y + 275 },
        { x: 5700, y: 4000 },
        { x: 11100, y: 7000 },
        { x: 3700, y: 7100 },
        { x: 12900, y: 3900 },
        { x: 8400, y: 8800 },
        { x: 6100, y: 2500 },
        { x: 1500, y: 7200 },
        { x: 15200, y: 3900 },
      ]
    : is5x5
      ? [
          { x: villageCenter.x - 350, y: villageCenter.y - 110 },
          { x: villageCenter.x - 180, y: villageCenter.y + 330 },
          { x: villageCenter.x + 90, y: villageCenter.y - 310 },
          { x: villageCenter.x + 350, y: villageCenter.y - 105 },
          { x: villageCenter.x + 305, y: villageCenter.y + 275 },
          { x: 3300, y: 2400 },
          { x: 8700, y: 5400 },
          { x: 1300, y: 5500 },
          { x: 10500, y: 2300 },
          { x: 6000, y: 7000 },
          { x: 3700, y: 1100 },
        ]
      : [
          { x: villageCenter.x - 350, y: villageCenter.y - 110 },
          { x: villageCenter.x - 180, y: villageCenter.y + 330 },
          { x: villageCenter.x + 90, y: villageCenter.y - 310 },
          { x: villageCenter.x + 350, y: villageCenter.y - 105 },
          { x: villageCenter.x + 305, y: villageCenter.y + 275 },
          { x: 1100, y: 1800 },
          { x: 6100, y: 2600 },
          { x: 3800, y: 4100 },
          { x: 5300, y: 3500 },
        ];
  const maxNaturalBears = is7x7 ? 4 : is5x5 ? 3 : 2;
  let naturalBearsSpawned = 0;

  for (let bIdx = 0; bIdx < boarSpots.length; bIdx++) {
    const spot = boarSpots[bIdx];
    const theme = getChunkBiomeAt(spot.x, spot.y, mapCore)?.theme;
    const isBearBiome =
      theme === 'whispering_woods' ||
      theme === 'pine_highlands' ||
      theme === 'northern_mountains' ||
      theme === 'ancient_wilds';
    for (let tries = 0; tries < 10; tries++) {
      const x = Math.max(125, Math.min(mapWidth - 125, spot.x + (rng() - 0.5) * 140));
      const y = Math.max(
        MOUNTAIN_BAND_Y + 85,
        Math.min(mapHeight - 125, spot.y + (rng() - 0.5) * 120)
      );
      if (isPointInWater(x, y, mapCore, 44)) continue;
      const farFromVillage = Math.hypot(x - villageCenter.x, y - villageCenter.y) >= 650;
      const outsideCentralChunk = !isPointInCentralChunk(x, y, 0, mapCore);
      let sp: Animal['species'] = 'boar';
      if (
        bIdx >= 5 &&
        isBearBiome &&
        farFromVillage &&
        outsideCentralChunk &&
        naturalBearsSpawned < maxNaturalBears
      ) {
        sp = 'bear';
        naturalBearsSpawned += 1;
      } else if (bIdx >= 5 && (theme === 'sunken_marshes' || theme === 'south_coast')) {
        sp = 'duck';
      }
      animals.push(createGeneratedAnimal(sp, x, y));
      break;
    }
  }

  // 6. Detalhes ricos de livro ilustrado: capim, flores, cogumelos, juncos e rochas pintadas (Y-sorted)
  const decor: DecorProp[] = [];
  const flowerColors = ['#F2CF5E', '#F8F2DE', '#D97C68', '#8EB5D8', '#DFABBF'];
  const tuftFlowerCount = is7x7 ? 460 : is5x5 ? 360 : 245;
  for (let i = 0; i < tuftFlowerCount; i++) {
    const x = 65 + rng() * (mapWidth - 130);
    const y = MOUNTAIN_BAND_Y + 35 + rng() * (mapHeight - MOUNTAIN_BAND_Y - 75);
    if (isPointInWater(x, y, mapCore, 36)) continue;
    if (isPointInDrySandStrip(x, y, mapCore)) continue;
    if (isPointInsideHill(x, y, hills, 6)) continue;
    if (isTooCloseToResources(x, y, 28)) continue;
    const roll = rng();
    decor.push({
      x,
      y,
      kind: roll < 0.64 ? 'tuft' : 'flower',
      color: flowerColors[Math.floor(rng() * flowerColors.length)],
      scale: 0.78 + rng() * 0.52,
    });
  }

  const isTooCloseToRocks = (x: number, y: number, minDist: number): boolean => {
    for (let i = 0; i < decor.length; i++) {
      const p = decor[i];
      if (p.kind !== 'rock' && p.kind !== 'coastal_rock') continue;
      const dx = p.x - x;
      const dy = p.y - y;
      if (dx * dx + dy * dy < minDist * minDist) return true;
    }
    return false;
  };

  // Rochas pintadas (rock_01) nas colinas e afloramentos
  for (const hill of hills) {
    const count = 2;
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const rx = hill.x + Math.cos(a) * hill.rx * (0.28 + rng() * 0.42);
      const ry = hill.y + Math.sin(a) * hill.ry * (0.28 + rng() * 0.42);
      if (isPointInWater(rx, ry, mapCore, 36)) continue;
      if (isTooCloseToResources(rx, ry, 42)) continue;
      if (isTooCloseToRocks(rx, ry, 58)) continue;
      decor.push({
        x: rx,
        y: ry,
        kind: 'rock',
        color: '#938D80',
        scale: 0.86 + rng() * 0.39,
        flipX: rng() > 0.5 ? 1 : -1,
      });
    }
  }

  // Rochas pintadas cênicas em prados/clareiras (inclui 2 próximas sem bloquear a praça central)
  const scenicRockAngles = [2.15, 5.55];
  for (const angle of scenicRockAngles) {
    for (let tries = 0; tries < 6; tries++) {
      const dist = 195 + rng() * 95;
      const rx = villageCenter.x + Math.cos(angle + tries * 0.22) * dist;
      const ry = villageCenter.y + Math.sin(angle + tries * 0.22) * dist * 0.8;
      if (
        rx > 100 &&
        rx < mapWidth - 100 &&
        ry > MOUNTAIN_BAND_Y + 60 &&
        ry < mapHeight - 100 &&
        !isPointInWater(rx, ry, mapCore, 36) &&
        !isTooCloseToResources(rx, ry, 46) &&
        !isTooCloseToRocks(rx, ry, 75)
      ) {
        decor.push({
          x: rx,
          y: ry,
          kind: 'rock',
          color: '#959085',
          scale: 0.82 + rng() * 0.34,
          flipX: rng() > 0.5 ? 1 : -1,
        });
        break;
      }
    }
  }

  const maxRockAttempts = is7x7 ? 300 : is5x5 ? 220 : 120;
  const maxRocks = is7x7 ? 125 : is5x5 ? 95 : 60;
  for (let i = 0; i < maxRockAttempts; i++) {
    const rx = 100 + rng() * (mapWidth - 200);
    const ry = MOUNTAIN_BAND_Y + 55 + rng() * (mapHeight - MOUNTAIN_BAND_Y - 115);
    if (Math.hypot(rx - villageCenter.x, ry - villageCenter.y) < 165) continue;
    if (isBridgeActive(bridge) && Math.hypot(rx - bridge.x, ry - bridge.y) < 92) continue;
    if (isPointInWater(rx, ry, mapCore, 36)) continue;
    if (isTooCloseToResources(rx, ry, 42) || isTooCloseToRocks(rx, ry, 140)) continue;
    decor.push({
      x: rx,
      y: ry,
      kind: 'rock',
      color: '#938E82',
      scale: 0.8 + rng() * 0.45,
      flipX: rng() > 0.5 ? 1 : -1,
    });
    if (decor.filter((d) => d.kind === 'rock').length >= maxRocks) break;
  }

  // Cogumelos aconchegantes perto da base das árvores da floresta
  const mushroomChance = is7x7 ? 0.18 : is5x5 ? 0.24 : 0.4;
  for (const r of resources) {
    if (r.kind !== 'tree') continue;
    if (rng() < mushroomChance) {
      const mx = r.x + (rng() > 0.5 ? 1 : -1) * (18 + rng() * 20);
      const my = r.y + 8 + rng() * 14;
      if (
        !isPointInWater(mx, my, mapCore, 34) &&
        !isPointInDrySandStrip(mx, my, mapCore) &&
        !isPointInsideHill(mx, my, hills, 4) &&
        !isTooCloseToRocks(mx, my, 28)
      ) {
        decor.push({
          x: mx,
          y: my,
          kind: 'mushroom',
          color: rng() < 0.65 ? '#C44B3A' : '#DBC293',
          scale: 0.8 + rng() * 0.45,
        });
      }
    }
  }

  // Juncos e rochas ribeirinhas pintadas ao longo das margens do rio (em qualquer orientação)
  if (river.length >= 2) {
    const riverReedCount = is7x7 ? 120 : is5x5 ? 92 : 64;
    for (let i = 0; i < riverReedCount; i++) {
      const t = 0.04 + rng() * 0.92;
      const sample = sampleRiverAtT(t, river);
      const side = rng() > 0.5 ? 1 : -1;
      const wantRockRoll = rng();
      const isRockCandidate = wantRockRoll <= 0.22;
      const bankOffset = isRockCandidate
        ? sample.width * 0.5 + 14 + rng() * 12
        : sample.width * 0.5 + 3 + rng() * 5;
      const x = sample.x + sample.nx * side * bankOffset;
      const y = sample.y + sample.ny * side * bankOffset;
      if (x < 45 || x > mapWidth - 45 || y < MOUNTAIN_BAND_Y + 25 || y > mapHeight - 30) {
        continue;
      }
      if (isBridgeActive(bridge) && Math.hypot(x - bridge.x, y - bridge.y) < 76) continue;
      if (isPointOutsideIsland(x, y, mapCore, 36)) continue;
      if (isPointInLake(x, y, lakes, 24)) continue;
      if (isPointInRiver(Math.round(x), Math.round(y), river, 1, riverOrientation)) continue;
      if (isPointInsideHill(x, y, hills, 4)) continue;
      if (isTooCloseToResources(x, y, 30)) continue;
      const wantRock =
        isRockCandidate && !isPointInWater(x, y, mapCore, 34) && !isTooCloseToRocks(x, y, 88);
      if (!wantRock && isTooCloseToRocks(x, y, 30)) continue;
      decor.push({
        x,
        y,
        kind: wantRock ? 'rock' : 'reed',
        color: wantRock ? '#8E8A7F' : '#527E3F',
        scale: wantRock ? 0.8 + rng() * 0.42 : 0.85 + rng() * 0.48,
        flipX: wantRock ? (rng() > 0.5 ? 1 : -1) : undefined,
      });
    }
  } else if (lakes.length > 0) {
    // Juncos ribeirinhos ao redor das margens dos lagos na Bacia de Lagos (em terra seca, fora do espelho d'água)
    const reedsPerLake = is7x7 ? 4 : is5x5 ? 6 : 8;
    for (const lake of lakes) {
      for (let i = 0; i < reedsPerLake; i++) {
        const a = (i / reedsPerLake) * Math.PI * 2 + (rng() - 0.5) * 0.65;
        const wobble = 1 + Math.sin(a * 3 + 0.5) * 0.08 + Math.cos(a * 5) * 0.04;
        const cosR = Math.cos(lake.rotation);
        const sinR = Math.sin(lake.rotation);
        const lx = Math.cos(a) * (lake.rx + 18 + rng() * 12) * wobble;
        const ly = Math.sin(a) * (lake.ry + 15 + rng() * 10) * wobble;
        const rx = lake.x + lx * cosR - ly * sinR;
        const ry = lake.y + lx * sinR + ly * cosR;
        if (rx < 45 || rx > mapWidth - 45 || ry < MOUNTAIN_BAND_Y + 25 || ry > mapHeight - 30) {
          continue;
        }
        if (isPointInWater(rx, ry, mapCore, 12)) continue;
        if (isPointInLake(Math.round(rx), Math.round(ry), lakes, 12)) continue;
        if (isPointInsideHill(rx, ry, hills, 4)) continue;
        if (isTooCloseToResources(rx, ry, 28) || isTooCloseToRocks(rx, ry, 30)) continue;
        decor.push({
          x: rx,
          y: ry,
          kind: 'reed',
          color: '#527E3F',
          scale: 0.85 + rng() * 0.45,
        });
      }
    }
  }

  // Rochas costeiras pintadas nas praias e enseadas da Ilha Verde
  if (archetype === 'green_island' && islandCenter && islandRadii) {
    const coastalCount = is7x7 ? 44 : is5x5 ? 32 : 20;
    for (let i = 0; i < coastalCount; i++) {
      const a = (i / coastalCount) * Math.PI * 2 + (rng() - 0.5) * 0.14;
      const wScale = sampleIslandRadiusScale(a, coastHarmonics);
      const rShift = 0.945 + rng() * 0.025;
      const cx = islandCenter.x + Math.cos(a) * islandRadii.rx * wScale * rShift;
      const cy = islandCenter.y + Math.sin(a) * islandRadii.ry * wScale * rShift;
      if (isPointInWater(cx, cy, mapCore, 34)) continue;
      if (isTooCloseToRocks(cx, cy, 78)) continue;
      decor.push({
        x: cx,
        y: cy,
        kind: 'coastal_rock',
        color: '#8D897E',
        scale: 0.82 + rng() * 0.43,
        flipX: rng() > 0.5 ? 1 : -1,
      });
    }
  }

  // Vitórias-régias nos lagos (Bacia de Lagos)
  const liliesPerLake = is7x7 ? 4 : is5x5 ? 5 : 7;
  for (const lake of lakes) {
    for (let i = 0; i < liliesPerLake; i++) {
      const a = rng() * Math.PI * 2;
      const rDist = 0.25 + rng() * 0.52;
      decor.push({
        x: lake.x + Math.cos(a) * lake.rx * rDist,
        y: lake.y + Math.sin(a) * lake.ry * rDist,
        kind: 'lily',
        color: '#558E49',
        scale: 0.85 + rng() * 0.4,
      });
    }
  }

  // Garante que nenhum tufo, flor ou cogumelo fique sobrepondo o footprintRadius de qualquer rocha
  const solidRocks = decor.filter((d) => d.kind === 'rock' || d.kind === 'coastal_rock');
  if (solidRocks.length > 0) {
    for (let i = decor.length - 1; i >= 0; i--) {
      const p = decor[i];
      if (p.kind !== 'tuft' && p.kind !== 'flower' && p.kind !== 'mushroom') continue;
      const pr = getDecorFootprintRadius(p);
      for (let j = 0; j < solidRocks.length; j++) {
        const rk = solidRocks[j];
        if (circlesOverlap(p.x, p.y, pr, rk.x, rk.y, getDecorFootprintRadius(rk))) {
          decor.splice(i, 1);
          break;
        }
      }
    }
  }

  mapCore.decor = decor;

  // 7. Elementos pintados de bioma exclusivamente nos chunks periféricos (Chunk Central intocado)
  const biomeDecorDensity = is7x7 ? 0.38 : is5x5 ? 0.55 : 1;
  for (const chunk of chunks) {
    if (chunk.col === centerCol && chunk.row === centerRow) continue;
    populatePeripheralBiomeDecorForChunk(
      mapCore,
      chunk.col,
      chunk.row,
      chunk.theme,
      resources,
      rng,
      [],
      biomeDecorDensity
    );
  }

  // 8. Estrada Comercial segura de 10-14 waypoints em terra seca (v0.25.3)
  mapCore.tradeRoad = generateTradeRoad(villageCenter, mapCore);

  return {
    seedCode,
    valleyName,
    villageCenter,
    map: mapCore,
    resources,
    animals,
    nextId,
  };
}

function nudgePointToDryGround(
  rawX: number,
  rawY: number,
  map: Pick<
    WorldMapData,
    | 'width'
    | 'height'
    | 'archetype'
    | 'river'
    | 'riverOrientation'
    | 'lakes'
    | 'islandCenter'
    | 'islandRadii'
    | 'coastHarmonics'
  >,
  waterPad = 24,
  requiredRiverSide?: -1 | 1
): Vec2 {
  const minX = 110;
  const maxX = map.width - 110;
  const minY = MOUNTAIN_BAND_Y + 75;
  const maxY = map.height - 110;
  const clampX = (v: number) => Math.round(Math.max(minX, Math.min(maxX, v)));
  const clampY = (v: number) => Math.round(Math.max(minY, Math.min(maxY, v)));

  const isAcceptable = (x: number, y: number): boolean => {
    if (isPointInWater(x, y, map, waterPad)) return false;
    if (requiredRiverSide !== undefined && map.river.length >= 2) {
      const side =
        getRiverSignedDistance(x, y, map.river, map.riverOrientation) < 0 ? -1 : 1;
      if (side !== requiredRiverSide) return false;
    }
    return true;
  };

  const cx = clampX(rawX);
  const cy = clampY(rawY);
  if (isAcceptable(cx, cy)) return { x: cx, y: cy };

  for (let r = 36; r <= 780; r += 48) {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const px = clampX(cx + Math.cos(a) * r);
      const py = clampY(cy + Math.sin(a) * r);
      if (isAcceptable(px, py)) return { x: px, y: py };
    }
  }
  return { x: cx, y: cy };
}

/**
 * Gera uma Estrada Comercial segura de 10–14 waypoints inteiros em terra seca.
 * - `winding_river`: entra pela margem oposta, cruza pelo eixo da ponte ativa, passa pela vila e sai no lado seco.
 * - `lake_basin`: cruza entre bordas secas contornando lagos pela praça da aldeia.
 * - `green_island`: conecta dois desembarques costeiros secos passando pela aldeia.
 */
export function generateTradeRoad(
  villageCenter: Vec2,
  map: Pick<
    WorldMapData,
    | 'width'
    | 'height'
    | 'archetype'
    | 'river'
    | 'riverOrientation'
    | 'lakes'
    | 'bridge'
    | 'islandCenter'
    | 'islandRadii'
    | 'coastHarmonics'
  >
): Vec2[] {
  const hubRaw = { x: villageCenter.x, y: villageCenter.y + 165 };

  if (map.archetype === 'green_island' && map.islandCenter && map.islandRadii) {
    const ic = map.islandCenter;
    const ir = map.islandRadii;
    const aStart = Math.PI * 0.92;
    const aEnd = Math.PI * 0.06;
    const startScale = sampleIslandRadiusScale(aStart, map.coastHarmonics);
    const endScale = sampleIslandRadiusScale(aEnd, map.coastHarmonics);

    const startLanding = nudgePointToDryGround(
      ic.x + Math.cos(aStart) * ir.rx * startScale * 0.88,
      ic.y + Math.sin(aStart) * ir.ry * startScale * 0.88,
      map,
      32
    );
    const endLanding = nudgePointToDryGround(
      ic.x + Math.cos(aEnd) * ir.rx * endScale * 0.88,
      ic.y + Math.sin(aEnd) * ir.ry * endScale * 0.88,
      map,
      32
    );
    const hub = nudgePointToDryGround(hubRaw.x, hubRaw.y, map, 28);

    const pts: Vec2[] = [];
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      const archY = Math.sin(t * Math.PI) * 140;
      pts.push(
        nudgePointToDryGround(
          startLanding.x + (hub.x - startLanding.x) * t,
          startLanding.y + (hub.y - startLanding.y) * t + archY * 0.4,
          map,
          28
        )
      );
    }
    for (let i = 1; i <= 5; i++) {
      const t = i / 5;
      const archY = Math.sin(t * Math.PI) * -110;
      pts.push(
        nudgePointToDryGround(
          hub.x + (endLanding.x - hub.x) * t,
          hub.y + (endLanding.y - hub.y) * t + archY * 0.4,
          map,
          28
        )
      );
    }
    return pts;
  }

  if (map.archetype === 'winding_river' && map.river.length >= 2) {
    const vSide: -1 | 1 =
      getRiverSignedDistance(
        villageCenter.x,
        villageCenter.y,
        map.river,
        map.riverOrientation
      ) < 0
        ? -1
        : 1;
    const oppSide: -1 | 1 = vSide === -1 ? 1 : -1;
    const hub = nudgePointToDryGround(hubRaw.x, hubRaw.y, map, 24, vSide);

    if (isBridgeActive(map.bridge)) {
      const bridge = map.bridge;
      const { ax, ay } = getBridgeCrossingAxis(bridge);
      const pxAxis = -ay;
      const pyAxis = ax;
      const bankSpan = Math.max(96, bridge.width * 0.62);
      const clampRoadPt = (x: number, y: number) => ({
        x: Math.max(240, Math.min(map.width - 240, x)),
        y: Math.max(MOUNTAIN_BAND_Y + 120, Math.min(map.height - 240, y)),
      });
      const entryRaw = clampRoadPt(
        bridge.x + oppSide * (ax * 950 + pxAxis * 1250),
        bridge.y + oppSide * (ay * 950 + pyAxis * 450)
      );
      const entrySideStart = nudgePointToDryGround(entryRaw.x, entryRaw.y, map, 24, oppSide);
      const bridgeApproach = nudgePointToDryGround(
        bridge.x + oppSide * ax * bankSpan,
        bridge.y + oppSide * ay * bankSpan,
        map,
        20,
        oppSide
      );
      const bridgeExit = nudgePointToDryGround(
        bridge.x + vSide * ax * bankSpan,
        bridge.y + vSide * ay * bankSpan,
        map,
        20,
        vSide
      );
      const exitRaw = clampRoadPt(
        villageCenter.x + vSide * (ax * 680 + pxAxis * 1250),
        villageCenter.y + vSide * (ay * 520) + 260
      );
      const exitSideEnd = nudgePointToDryGround(exitRaw.x, exitRaw.y, map, 24, vSide);

      const pts: Vec2[] = [entrySideStart];
      for (const t of [0.33, 0.67]) {
        pts.push(
          nudgePointToDryGround(
            entrySideStart.x + (bridgeApproach.x - entrySideStart.x) * t,
            entrySideStart.y + (bridgeApproach.y - entrySideStart.y) * t,
            map,
            24,
            oppSide
          )
        );
      }
      pts.push(bridgeApproach);
      pts.push(bridgeExit);
      for (const t of [0.35, 0.7]) {
        pts.push(
          nudgePointToDryGround(
            bridgeExit.x + (hub.x - bridgeExit.x) * t,
            bridgeExit.y + (hub.y - bridgeExit.y) * t,
            map,
            24,
            vSide
          )
        );
      }
      pts.push(hub);
      for (const t of [0.28, 0.56, 0.82]) {
        pts.push(
          nudgePointToDryGround(
            hub.x + (exitSideEnd.x - hub.x) * t,
            hub.y + (exitSideEnd.y - hub.y) * t,
            map,
            24,
            vSide
          )
        );
      }
      pts.push(exitSideEnd);
      return pts;
    }
  }

  // Fallback para lake_basin ou rio sem ponte ativa: estrada contínua em terra seca cruzando pela vila
  const startBorder = nudgePointToDryGround(210, Math.min(map.height - 260, villageCenter.y + 520), map, 26);
  const endBorder = nudgePointToDryGround(map.width - 210, Math.max(MOUNTAIN_BAND_Y + 260, villageCenter.y - 360), map, 26);
  const hub = nudgePointToDryGround(hubRaw.x, hubRaw.y, map, 26);

  const pts: Vec2[] = [];
  for (let i = 0; i <= 5; i++) {
    const t = i / 5;
    pts.push(
      nudgePointToDryGround(
        startBorder.x + (hub.x - startBorder.x) * t,
        startBorder.y + (hub.y - startBorder.y) * t + Math.sin(t * Math.PI) * 120,
        map,
        26
      )
    );
  }
  for (let i = 1; i <= 5; i++) {
    const t = i / 5;
    pts.push(
      nudgePointToDryGround(
        hub.x + (endBorder.x - hub.x) * t,
        hub.y + (endBorder.y - hub.y) * t - Math.sin(t * Math.PI) * 110,
        map,
        26
      )
    );
  }
  return pts;
}

/**
 * Distância mínima de um ponto até a polilinha da Estrada Comercial.
 * Usada para manter covis T3/Chefes a uma faixa segura (`180–220px`) da rota de comércio.
 */
export function isPointNearTradeRoad(
  x: number,
  y: number,
  tradeRoad?: Vec2[] | null,
  halfWidth = 200
): boolean {
  if (!tradeRoad || tradeRoad.length < 2) return false;
  const maxDistSq = halfWidth * halfWidth;
  for (let i = 0; i < tradeRoad.length - 1; i++) {
    const a = tradeRoad[i];
    const b = tradeRoad[i + 1];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lenSq = abx * abx + aby * aby;
    let t = 0;
    if (lenSq > 0.0001) {
      t = Math.max(0, Math.min(1, ((x - a.x) * abx + (y - a.y) * aby) / lenSq));
    }
    const px = a.x + abx * t;
    const py = a.y + aby * t;
    const dx = x - px;
    const dy = y - py;
    if (dx * dx + dy * dy <= maxDistSq) return true;
  }
  return false;
}

/**
 * Move uma entidade em direção ao alvo desviando de rios/lagos/costa pela ponte de pedra.
 * Compartilhada entre engine.ts e guild.ts (v0.25.3) para evitar dependência circular.
 */
export function moveEntityTowardWithBridge(
  entity: { x: number; y: number; vx: number; vy: number; facing: 1 | -1; walkPhase: number },
  targetX: number,
  targetY: number,
  speed: number,
  simDt: number,
  world: WorldState
): number {
  const bridge = world.map.bridge;
  const bridgeActive = world.map.river.length >= 2 && isBridgeActive(bridge);

  let waypointX = targetX;
  let waypointY = targetY;

  let ax = 1;
  let ay = 0;
  let pxAxis = 0;
  let pyAxis = 1;
  let curSide: -1 | 1 = -1;
  let onBridgeNow = false;
  let bridgeHalfW = 0;

  if (bridgeActive) {
    const axis = getBridgeCrossingAxis(bridge);
    ax = axis.ax;
    ay = axis.ay;
    pxAxis = -ay;
    pyAxis = ax;
    bridgeHalfW = bridge.width * 0.5;

    const curSigned = getRiverSignedDistance(
      entity.x,
      entity.y,
      world.map.river,
      world.map.riverOrientation
    );
    const tgtSigned = getRiverSignedDistance(
      targetX,
      targetY,
      world.map.river,
      world.map.riverOrientation
    );
    curSide = curSigned < 0 ? -1 : 1;
    const tgtSide: -1 | 1 = tgtSigned < 0 ? -1 : 1;

    onBridgeNow = isPointOnBridge(entity.x, entity.y, bridge);
    const overWaterNow = isPointInWater(entity.x, entity.y, world.map, 4);

    const relX = entity.x - bridge.x;
    const relY = entity.y - bridge.y;
    const alongBridge = relX * ax + relY * ay;
    const perpBridge = relX * pxAxis + relY * pyAxis;

    const entryX = bridge.x + curSide * ax * (bridgeHalfW + 22);
    const entryY = bridge.y + curSide * ay * (bridgeHalfW + 22);
    const exitX = bridge.x + tgtSide * ax * (bridgeHalfW + 38);
    const exitY = bridge.y + tgtSide * ay * (bridgeHalfW + 38);

    if (curSide !== tgtSide) {
      if (
        !onBridgeNow &&
        (Math.abs(alongBridge) > bridgeHalfW + 36 || Math.abs(perpBridge) > 36)
      ) {
        waypointX = entryX;
        waypointY = entryY;
      } else {
        waypointX = exitX;
        waypointY = exitY;
      }
    } else if (
      onBridgeNow ||
      (overWaterNow && Math.abs(perpBridge) < 55 && Math.abs(alongBridge) < bridgeHalfW + 55)
    ) {
      waypointX = exitX;
      waypointY = exitY;
    }
  }

  const dx = waypointX - entity.x;
  const dy = waypointY - entity.y;
  const distToWaypoint = Math.hypot(dx, dy);
  const distToFinal = Math.hypot(targetX - entity.x, targetY - entity.y);

  if (distToWaypoint > 1) {
    const step = Math.min(distToWaypoint, speed * simDt);
    const nx = dx / distToWaypoint;
    const ny = dy / distToWaypoint;
    let nextX = entity.x + nx * step;
    let nextY = entity.y + ny * step;

    nextX = Math.max(58, Math.min(world.map.width - 58, nextX));
    nextY = Math.max(MOUNTAIN_BAND_Y + 20, Math.min(world.map.height - 58, nextY));

    const canWalk = (px: number, py: number) => {
      if (!isPointInWater(px, py, world.map, 4)) return true;
      if (!bridgeActive) return false;
      if (isPointOnBridge(px, py, bridge)) return true;
      const rdx = px - bridge.x;
      const rdy = py - bridge.y;
      const aLocal = rdx * ax + rdy * ay;
      const pLocal = rdx * pxAxis + rdy * pyAxis;
      return Math.abs(pLocal) < 32 && Math.abs(aLocal) < bridgeHalfW + 42;
    };

    if (!canWalk(nextX, nextY)) {
      const entityOverWater = isPointInWater(entity.x, entity.y, world.map, 4);
      if (
        entityOverWater &&
        !onBridgeNow &&
        world.map.river.length >= 2 &&
        isPointInRiver(entity.x, entity.y, world.map.river, 4, world.map.riverOrientation)
      ) {
        const horiz = isRiverHorizontal(world.map.river, world.map.riverOrientation);
        const slope = horiz
          ? sampleRiverAtX(entity.x, world.map.river).slope
          : sampleRiverAtY(entity.y, world.map.river).slope;
        const invN = 1 / Math.hypot(1, slope);
        const outNx = horiz ? -slope * invN * curSide : invN * curSide;
        const outNy = horiz ? invN * curSide : -slope * invN * curSide;
        const tangNx = -outNy;
        const tangNy = outNx;
        const slideSign = dx * tangNx + dy * tangNy >= 0 ? 1 : -1;
        const escX = outNx * 0.85 + tangNx * slideSign * 0.52;
        const escY = outNy * 0.85 + tangNy * slideSign * 0.52;
        const eLen = Math.hypot(escX, escY) || 1;
        nextX = entity.x + (escX / eLen) * step;
        nextY = entity.y + (escY / eLen) * step;
      } else if (!onBridgeNow && world.map.lakes.length > 0 && isPointInLake(nextX, nextY, world.map.lakes, 6)) {
        let nearestLake = world.map.lakes[0];
        let bestDistSq = Infinity;
        for (let i = 0; i < world.map.lakes.length; i++) {
          const lk = world.map.lakes[i];
          const ldx = nextX - lk.x;
          const ldy = nextY - lk.y;
          const d2 = ldx * ldx + ldy * ldy;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            nearestLake = lk;
          }
        }
        const outX = entity.x - nearestLake.x;
        const outY = entity.y - nearestLake.y;
        const outLen = Math.hypot(outX, outY) || 1;
        const rx = outX / outLen;
        const ry = outY / outLen;
        const t1x = -ry;
        const t1y = rx;
        const t2x = ry;
        const t2y = -rx;
        const dot1 = t1x * nx + t1y * ny;
        const dot2 = t2x * nx + t2y * ny;
        const useT1 = dot1 >= dot2 - 0.05;
        const tx = useT1 ? t1x : t2x;
        const ty = useT1 ? t1y : t2y;

        const blend1X = tx * 0.86 + rx * 0.38;
        const blend1Y = ty * 0.86 + ry * 0.38;
        const b1Len = Math.hypot(blend1X, blend1Y) || 1;
        const cand1X = entity.x + (blend1X / b1Len) * step;
        const cand1Y = entity.y + (blend1Y / b1Len) * step;

        const candOutX = entity.x + rx * step;
        const candOutY = entity.y + ry * step;

        if (canWalk(cand1X, cand1Y)) {
          nextX = cand1X;
          nextY = cand1Y;
        } else if (canWalk(entity.x + tx * step, entity.y + ty * step)) {
          nextX = entity.x + tx * step;
          nextY = entity.y + ty * step;
        } else if (canWalk(candOutX, candOutY) || entityOverWater) {
          nextX = candOutX;
          nextY = candOutY;
        } else if (canWalk(entity.x, nextY)) {
          nextX = entity.x;
        } else if (canWalk(nextX, entity.y)) {
          nextY = entity.y;
        } else {
          nextX = entity.x;
          nextY = entity.y;
        }
      } else if (canWalk(entity.x, nextY)) {
        nextX = entity.x;
      } else if (canWalk(nextX, entity.y)) {
        nextY = entity.y;
      } else if (bridgeActive && onBridgeNow) {
        const relX = entity.x - bridge.x;
        const relY = entity.y - bridge.y;
        const perpBridge = relX * pxAxis + relY * pyAxis;
        const pullSign = perpBridge > 0 ? -1 : 1;
        const advanceSign = dx * ax + dy * ay >= 0 ? 1 : -1;
        const vxPull = ax * advanceSign * 0.85 + pxAxis * pullSign * 0.52;
        const vyPull = ay * advanceSign * 0.85 + pyAxis * pullSign * 0.52;
        const vLen = Math.hypot(vxPull, vyPull) || 1;
        const pxPull = entity.x + (vxPull / vLen) * step;
        const pyPull = entity.y + (vyPull / vLen) * step;
        if (canWalk(pxPull, pyPull)) {
          nextX = pxPull;
          nextY = pyPull;
        } else {
          nextX = entity.x;
          nextY = entity.y;
        }
      } else if (bridgeActive) {
        const slideSign = dx * pxAxis + dy * pyAxis >= 0 ? 1 : -1;
        const awayX = curSide * ax * 0.72 + slideSign * pxAxis * 0.69;
        const awayY = curSide * ay * 0.72 + slideSign * pyAxis * 0.69;
        const aLen = Math.hypot(awayX, awayY) || 1;
        const c1x = entity.x + (awayX / aLen) * step;
        const c1y = entity.y + (awayY / aLen) * step;
        const c2x = entity.x + curSide * ax * step;
        const c2y = entity.y + curSide * ay * step;
        if (canWalk(c1x, c1y)) {
          nextX = c1x;
          nextY = c1y;
        } else if (canWalk(c2x, c2y)) {
          nextX = c2x;
          nextY = c2y;
        } else {
          nextX = entity.x;
          nextY = entity.y;
        }
      } else if (entityOverWater && world.map.archetype === 'green_island' && world.map.islandCenter) {
        const ix = world.map.islandCenter.x - entity.x;
        const iy = world.map.islandCenter.y - entity.y;
        const iLen = Math.hypot(ix, iy) || 1;
        nextX = entity.x + (ix / iLen) * step;
        nextY = entity.y + (iy / iLen) * step;
      } else {
        nextX = entity.x;
        nextY = entity.y;
      }
    }

    const slid = resolveSolidObstacleSlide(
      entity.x,
      entity.y,
      nextX,
      nextY,
      targetX,
      targetY,
      step,
      6,
      world
    );
    if (slid.slid && canWalk(slid.x, slid.y)) {
      nextX = slid.x;
      nextY = slid.y;
    }

    nextX = Math.max(58, Math.min(world.map.width - 58, nextX));
    nextY = Math.max(MOUNTAIN_BAND_Y + 20, Math.min(world.map.height - 58, nextY));

    entity.vx = (nextX - entity.x) / Math.max(simDt, 0.001);
    entity.vy = (nextY - entity.y) / Math.max(simDt, 0.001);
    entity.x = nextX;
    entity.y = nextY;

    if (Math.abs(nx) > 0.08) {
      entity.facing = nx >= 0 ? 1 : -1;
    }
    const prevWalkPhase = entity.walkPhase;
    entity.walkPhase += step * 0.175;
    if (
      Math.floor(prevWalkPhase / 3) !== Math.floor(entity.walkPhase / 3) &&
      (!('species' in entity) || (entity as { species?: string }).species === 'human')
    ) {
      recordTrailFootstep(world, entity.x, entity.y, 1);
    }
  } else {
    entity.vx = 0;
    entity.vy = 0;
  }

  return distToFinal;
}
