import { CHUNK_HEIGHT, CHUNK_WIDTH, getMapGridDims } from '../types/world';
import type {
  ChunkBiomeRegion,
  CoastHarmonic,
  HillOutcrop,
  Season,
  Structure,
  StructureKind,
  WorldState,
} from '../types/world';
import {
  getBridgeCrossingAxis,
  getChunkBiomeAt,
  getRiverSignedDistance,
  isBridgeActive,
  isPointInWater,
  MOUNTAIN_BAND_Y,
  sampleIslandRadiusScale,
  sampleRiverAtT,
  sampleRiverAtY,
} from '../simulation/mapGenerator';
import { getHouseDoorPosition } from '../simulation/villages';
import { notifyExternalSpriteAssetLoaded, getLoadedSprite } from './spriteAssets';
import { isSoftwareRenderer } from './canvasRenderer';
import { getVillageRealmIdentity } from './realmIdentity';

const INK = '#3b2f24';

export type TerrainTextureKey =
  | 'meadow_olive_a'
  | 'meadow_sage_b'
  | 'swamp_bog_a'
  | 'swamp_moss_b'
  | 'highland_tundra_a'
  | 'highland_gravel_b'
  | 'ruins_dry_soil_a'
  | 'ruins_limestone_b'
  | 'autumn_golden_a'
  | 'autumn_loam_b';

export type TerrainTextureGroup = 'meadow' | 'swamp' | 'highland' | 'ruins' | 'autumn';

export const TERRAIN_TEXTURE_PATHS: Record<TerrainTextureKey, string> = {
  meadow_olive_a: '/sprites/terrain/meadow_olive_a.webp',
  meadow_sage_b: '/sprites/terrain/meadow_sage_b.webp',
  swamp_bog_a: '/sprites/terrain/swamp_bog_a.webp',
  swamp_moss_b: '/sprites/terrain/swamp_moss_b.webp',
  highland_tundra_a: '/sprites/terrain/highland_tundra_a.webp',
  highland_gravel_b: '/sprites/terrain/highland_gravel_b.webp',
  ruins_dry_soil_a: '/sprites/terrain/ruins_dry_soil_a.webp',
  ruins_limestone_b: '/sprites/terrain/ruins_limestone_b.webp',
  autumn_golden_a: '/sprites/terrain/autumn_golden_a.webp',
  autumn_loam_b: '/sprites/terrain/autumn_loam_b.webp',
};

export const TERRAIN_BIOME_PAIRS: Record<
  TerrainTextureGroup,
  { a: TerrainTextureKey; b: TerrainTextureKey }
> = {
  meadow: { a: 'meadow_olive_a', b: 'meadow_sage_b' },
  swamp: { a: 'swamp_bog_a', b: 'swamp_moss_b' },
  highland: { a: 'highland_tundra_a', b: 'highland_gravel_b' },
  ruins: { a: 'ruins_dry_soil_a', b: 'ruins_limestone_b' },
  autumn: { a: 'autumn_golden_a', b: 'autumn_loam_b' },
};

// Texturas otimizadas em 512×512 (tile leve para cache LRU de 4 chunks no mobile):
// cobre ~400px no mundo (escala 0.78125 em 512px, sem upscaling/borrão) para que
// pedrinhas, trevos e folhas fiquem proporcionais aos habitantes (~56px).
const TERRAIN_TARGET_TILE_WORLD_SIZE = 400;
const TERRAIN_CHUNK_BLEND_WIDTH = 280;

const loadedTerrainTextures = new Map<TerrainTextureKey, HTMLImageElement>();
const requestedTerrainTextures = new Set<TerrainTextureKey>();
const terrainTextureRetries = new Map<TerrainTextureKey, { count: number; nextRetryAt: number }>();
let terrainScratchCanvas: HTMLCanvasElement | null = null;
let terrainScratchCtx: CanvasRenderingContext2D | null = null;
let terrainDiagScratchCanvas: HTMLCanvasElement | null = null;
let terrainDiagScratchCtx: CanvasRenderingContext2D | null = null;

export function getTerrainGroupForBiome(
  theme: ChunkBiomeRegion['theme'] | undefined
): TerrainTextureGroup {
  switch (theme) {
    case 'sunken_marshes':
      return 'swamp';
    case 'northern_mountains':
    case 'pine_highlands':
      return 'highland';
    case 'rocky_ridges':
      return 'ruins';
    case 'whispering_woods':
      return 'autumn';
    case 'settled_valley':
    case 'south_coast':
    case 'beast_plains':
    default:
      return 'meadow';
  }
}

function getLoadedTerrainTexture(key: TerrainTextureKey): HTMLImageElement | null {
  const existing = loadedTerrainTextures.get(key);
  if (existing) return existing;

  const retryInfo = terrainTextureRetries.get(key);
  if (retryInfo && Date.now() < retryInfo.nextRetryAt) {
    return null;
  }

  if (
    !requestedTerrainTextures.has(key) &&
    typeof window !== 'undefined' &&
    typeof Image !== 'undefined'
  ) {
    requestedTerrainTextures.add(key);
    const img = new Image();
    img.decoding = 'async';
    const commit = () => {
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
      terrainTextureRetries.delete(key);
      loadedTerrainTextures.set(key, img);
      notifyExternalSpriteAssetLoaded();
    };
    const handleFailure = () => {
      loadedTerrainTextures.delete(key);
      requestedTerrainTextures.delete(key);
      const prev = terrainTextureRetries.get(key);
      const count = (prev?.count ?? 0) + 1;
      const backoffMs = Math.min(30000, 1500 * Math.pow(2, Math.min(count - 1, 5)));
      terrainTextureRetries.set(key, {
        count,
        nextRetryAt: Date.now() + backoffMs,
      });
    };
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(commit, handleFailure);
      } else {
        commit();
      }
    };
    img.onerror = handleFailure;
    img.src = TERRAIN_TEXTURE_PATHS[key];
  }
  return null;
}

function getTerrainDiagScratch(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} | null {
  if (typeof document === 'undefined') return null;
  if (!terrainDiagScratchCanvas) {
    terrainDiagScratchCanvas = document.createElement('canvas');
  }
  if (terrainDiagScratchCanvas.width !== width || terrainDiagScratchCanvas.height !== height) {
    terrainDiagScratchCanvas.width = width;
    terrainDiagScratchCanvas.height = height;
    terrainDiagScratchCtx = null;
  }
  if (!terrainDiagScratchCtx) {
    terrainDiagScratchCtx = terrainDiagScratchCanvas.getContext('2d');
  }
  if (!terrainDiagScratchCtx) return null;
  return { canvas: terrainDiagScratchCanvas, ctx: terrainDiagScratchCtx };
}

function getTerrainScratch(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} | null {
  if (typeof document === 'undefined') return null;
  if (!terrainScratchCanvas) {
    terrainScratchCanvas = document.createElement('canvas');
  }
  if (terrainScratchCanvas.width !== width || terrainScratchCanvas.height !== height) {
    terrainScratchCanvas.width = width;
    terrainScratchCanvas.height = height;
    terrainScratchCtx = null;
  }
  if (!terrainScratchCtx) {
    terrainScratchCtx = terrainScratchCanvas.getContext('2d');
  }
  if (!terrainScratchCtx) return null;
  return { canvas: terrainScratchCanvas, ctx: terrainScratchCtx };
}

function createScaledTerrainPattern(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement
): CanvasPattern | null {
  const pattern = ctx.createPattern(img, 'repeat');
  if (!pattern) return null;
  const scale = Math.min(
    0.88,
    TERRAIN_TARGET_TILE_WORLD_SIZE / Math.max(1, img.naturalWidth || 512)
  );
  if (typeof DOMMatrix !== 'undefined' && typeof pattern.setTransform === 'function') {
    pattern.setTransform(new DOMMatrix().scale(scale, scale));
  }
  return pattern;
}

function hashGrid2D(seed: number, gx: number, gy: number, salt: number): number {
  let h = (seed ^ Math.imul(gx, 374761393) ^ Math.imul(gy, 668265263) ^ salt) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function getChunkThemeAtColRow(
  world: WorldState,
  col: number,
  row: number,
  fallback: ChunkBiomeRegion['theme']
): ChunkBiomeRegion['theme'] {
  const found = world.map.chunks?.find((r) => r.col === col && r.row === row);
  return found ? found.theme : fallback;
}

/**
 * Renderiza o par de texturas A/B do bioma no canvas offscreen do chunk (cache LRU de 4 chunks),
 * alternando suavemente A e B por ruído determinístico ancorado ao mundo e misturando as divisas
 * entre biomas vizinhos numa faixa orgânica de ~280px sem quebrar 60 FPS no mobile.
 */
function paintTexturedGroundChunk(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  col: number,
  row: number,
  chunkX: number,
  chunkY: number,
  chunkW: number,
  chunkH: number
): boolean {
  const selfTheme = getChunkThemeAtColRow(world, col, row, 'settled_valley');
  const selfGroup = getTerrainGroupForBiome(selfTheme);
  const selfPair = TERRAIN_BIOME_PAIRS[selfGroup];
  const texA = getLoadedTerrainTexture(selfPair.a);
  const texB = getLoadedTerrainTexture(selfPair.b);

  if (!texA && !texB) return false;

  const baseImg = texA ?? texB!;
  const patBase = createScaledTerrainPattern(ctx, baseImg);
  if (!patBase) return false;

  // 1. Preenchimento base contínuo em coordenadas globais (Textura A)
  ctx.save();
  ctx.fillStyle = patBase;
  ctx.fillRect(chunkX, chunkY, chunkW, chunkH);
  ctx.restore();

  // 2. Alternância orgânica suave entre Textura A e Textura B por ruído mundial
  const altImg = texA && texB ? texB : null;
  if (altImg) {
    const subW = Math.min(800, chunkW);
    const subH = Math.min(800, chunkH);
    const scratch = getTerrainScratch(subW, subH);
    const patAlt = scratch ? createScaledTerrainPattern(scratch.ctx, altImg) : null;

    if (scratch && patAlt) {
      const cell = 360;
      for (let sy = 0; sy < chunkH; sy += subH) {
        for (let sx = 0; sx < chunkW; sx += subW) {
          const tileX = chunkX + sx;
          const tileY = chunkY + sy;
          const tileW = Math.min(subW, chunkW - sx);
          const tileH = Math.min(subH, chunkH - sy);
          const sCtx = scratch.ctx;

          sCtx.save();
          sCtx.globalCompositeOperation = 'source-over';
          sCtx.clearRect(0, 0, subW, subH);

          const gxMin = Math.floor((tileX - cell) / cell);
          const gxMax = Math.ceil((tileX + tileW + cell) / cell);
          const gyMin = Math.floor((tileY - cell) / cell);
          const gyMax = Math.ceil((tileY + tileH + cell) / cell);

          for (let gy = gyMin; gy <= gyMax; gy++) {
            for (let gx = gxMin; gx <= gxMax; gx++) {
              const h0 = hashGrid2D(world.seed, gx, gy, 0x2f19a3);
              if (h0 > 0.56) continue;
              const jx = (hashGrid2D(world.seed, gx, gy, 0x71b3c5) - 0.5) * cell * 0.72;
              const jy = (hashGrid2D(world.seed, gx, gy, 0x93d4e1) - 0.5) * cell * 0.72;
              const wx = gx * cell + cell * 0.5 + jx;
              const wy = gy * cell + cell * 0.5 + jy;
              const radius = 210 + hashGrid2D(world.seed, gx, gy, 0x45a117) * 185;
              const peak = 0.58 + hashGrid2D(world.seed, gx, gy, 0x8c23b9) * 0.36;

              const lx = wx - tileX;
              const ly = wy - tileY;
              if (lx + radius < 0 || lx - radius > tileW || ly + radius < 0 || ly - radius > tileH) {
                continue;
              }

              const grad = sCtx.createRadialGradient(lx, ly, radius * 0.12, lx, ly, radius);
              grad.addColorStop(0, `rgba(255, 255, 255, ${peak.toFixed(3)})`);
              grad.addColorStop(0.52, `rgba(255, 255, 255, ${(peak * 0.48).toFixed(3)})`);
              grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
              sCtx.fillStyle = grad;
              sCtx.beginPath();
              sCtx.arc(lx, ly, radius, 0, Math.PI * 2);
              sCtx.fill();
            }
          }

          sCtx.globalCompositeOperation = 'source-in';
          sCtx.translate(-tileX, -tileY);
          sCtx.fillStyle = patAlt;
          sCtx.fillRect(tileX, tileY, tileW, tileH);
          sCtx.restore();

          ctx.drawImage(scratch.canvas, 0, 0, tileW, tileH, tileX, tileY, tileW, tileH);
        }
      }
    }
  }

  // 3. Mistura suave (~280px) nas divisas e nas quinas entre chunks vizinhos
  const blendW = Math.min(TERRAIN_CHUNK_BLEND_WIDTH, Math.floor(chunkW * 0.25));
  const blendH = Math.min(TERRAIN_CHUNK_BLEND_WIDTH, Math.floor(chunkH * 0.25));
  const maxColIdx = Math.max(0, Math.ceil(world.map.width / chunkW) - 1);
  const maxRowIdx = Math.max(0, Math.ceil(world.map.height / chunkH) - 1);

  const paintGroupTileInScratch = (
    sCtx: CanvasRenderingContext2D,
    group: TerrainTextureGroup,
    boxX: number,
    boxY: number,
    boxW: number,
    boxH: number,
    seamSeedSalt: number
  ): boolean => {
    const pair = TERRAIN_BIOME_PAIRS[group];
    const nTexA = getLoadedTerrainTexture(pair.a) ?? getLoadedTerrainTexture(pair.b);
    if (!nTexA) return false;
    const nTexB = getLoadedTerrainTexture(pair.b);
    const patNA = createScaledTerrainPattern(sCtx, nTexA);
    if (!patNA) return false;

    sCtx.save();
    sCtx.translate(-boxX, -boxY);
    sCtx.fillStyle = patNA;
    sCtx.fillRect(boxX, boxY, boxW, boxH);

    if (nTexB && nTexB !== nTexA) {
      const patNB = createScaledTerrainPattern(sCtx, nTexB);
      if (patNB) {
        sCtx.fillStyle = patNB;
        sCtx.globalAlpha = 0.38;
        const step = 280;
        const gx0 = Math.floor(boxX / step);
        const gx1 = Math.ceil((boxX + boxW) / step);
        const gy0 = Math.floor(boxY / step);
        const gy1 = Math.ceil((boxY + boxH) / step);
        for (let gy = gy0; gy <= gy1; gy++) {
          for (let gx = gx0; gx <= gx1; gx++) {
            if (hashGrid2D(world.seed, gx, gy, seamSeedSalt) > 0.5) continue;
            const cx = gx * step + step * 0.5;
            const cy = gy * step + step * 0.5;
            sCtx.beginPath();
            sCtx.arc(cx, cy, 175, 0, Math.PI * 2);
            sCtx.fill();
          }
        }
        sCtx.globalAlpha = 1;
      }
    }
    sCtx.restore();
    return true;
  };

  const blendNeighborBand = (
    neighTheme: ChunkBiomeRegion['theme'],
    bandX: number,
    bandY: number,
    bandW: number,
    bandH: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    seamSeedSalt: number
  ) => {
    if (bandW <= 0 || bandH <= 0) return;
    const neighGroup = getTerrainGroupForBiome(neighTheme);
    if (neighGroup === selfGroup) return;

    const scratch = getTerrainScratch(bandW, bandH);
    if (!scratch) return;
    const sCtx = scratch.ctx;
    sCtx.save();
    sCtx.globalCompositeOperation = 'source-over';
    sCtx.clearRect(0, 0, bandW, bandH);
    const painted = paintGroupTileInScratch(sCtx, neighGroup, bandX, bandY, bandW, bandH, seamSeedSalt);
    sCtx.restore();
    if (!painted) return;

    // Máscara degradê linear simétrica (0.50 exato na divisa -> 0.00 a 280px)
    sCtx.save();
    sCtx.globalCompositeOperation = 'destination-in';
    const maskGrad = sCtx.createLinearGradient(x0, y0, x1, y1);
    maskGrad.addColorStop(0, 'rgba(255, 255, 255, 0.50)');
    maskGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.24)');
    maskGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    sCtx.fillStyle = maskGrad;
    sCtx.fillRect(0, 0, bandW, bandH);

    // Modulação orgânica ondulada ao longo da divisa (elimina linha reta rígida entre biomas)
    const isVert = y0 === y1;
    const spanLen = isVert ? bandH : bandW;
    const dabs = Math.max(6, Math.min(20, Math.floor(spanLen / 56)));
    sCtx.globalCompositeOperation = 'destination-out';
    for (let di = 0; di < dabs; di++) {
      const t = (di + 0.5) / dabs;
      const along = t * spanLen;
      const hVal = hashGrid2D(
        world.seed ^ seamSeedSalt,
        Math.floor((bandX + (isVert ? 0 : along)) / 70),
        Math.floor((bandY + (isVert ? along : 0)) / 70),
        0x7a31b
      );
      if (hVal < 0.44) continue;
      const wave = Math.sin(along * 0.022 + seamSeedSalt) * 14 + Math.cos(along * 0.048) * 8;
      const rad = 24 + hVal * 28;
      const seamOffset = isVert ? (x0 === 0 ? 0 : bandW) : y0 === 0 ? 0 : bandH;
      const px = isVert
        ? Math.max(0, Math.min(bandW, seamOffset + (x0 === 0 ? wave + rad * 0.4 : -wave - rad * 0.4)))
        : along;
      const py = isVert
        ? along
        : Math.max(0, Math.min(bandH, seamOffset + (y0 === 0 ? wave + rad * 0.4 : -wave - rad * 0.4)));
      sCtx.beginPath();
      sCtx.ellipse(px, py, isVert ? rad * 0.75 : rad, isVert ? rad : rad * 0.75, 0, 0, Math.PI * 2);
      sCtx.fillStyle = `rgba(0, 0, 0, ${(0.18 + hVal * 0.28).toFixed(3)})`;
      sCtx.fill();
    }
    sCtx.restore();

    ctx.drawImage(scratch.canvas, 0, 0, bandW, bandH, bandX, bandY, bandW, bandH);
  };

  // Mistura bilinear exata nas quinas (até 4 biomas convergindo em 0.25/0.25/0.25/0.25 no vértice)
  const blendCornerSquare = (
    cornerX: number,
    cornerY: number,
    horizTheme: ChunkBiomeRegion['theme'],
    vertTheme: ChunkBiomeRegion['theme'],
    diagTheme: ChunkBiomeRegion['theme'],
    fromLeft: boolean,
    fromTop: boolean
  ) => {
    const horizGroup = getTerrainGroupForBiome(horizTheme);
    const vertGroup = getTerrainGroupForBiome(vertTheme);
    const diagGroup = getTerrainGroupForBiome(diagTheme);
    if (vertGroup === selfGroup && diagGroup === horizGroup) return;

    // 1. Prepara base vertical (Vert) + componente diagonal mascarado por wX em canvas temporário leve
    const scratch = getTerrainScratch(blendW, blendH);
    if (!scratch) return;
    const sCtx = scratch.ctx;
    sCtx.save();
    sCtx.globalCompositeOperation = 'source-over';
    sCtx.clearRect(0, 0, blendW, blendH);
    const okVert = paintGroupTileInScratch(sCtx, vertGroup, cornerX, cornerY, blendW, blendH, 0x55e1);
    sCtx.restore();
    if (!okVert) return;

    if (diagGroup !== vertGroup && typeof document !== 'undefined') {
      const diagScratch = getTerrainDiagScratch(blendW, blendH);
      if (diagScratch) {
        const dCtx = diagScratch.ctx;
        dCtx.save();
        dCtx.globalCompositeOperation = 'source-over';
        dCtx.clearRect(0, 0, blendW, blendH);
        const okDiag = paintGroupTileInScratch(dCtx, diagGroup, cornerX, cornerY, blendW, blendH, 0x66f3);
        dCtx.restore();
        if (okDiag) {
          dCtx.save();
          dCtx.globalCompositeOperation = 'destination-in';
          const gx = dCtx.createLinearGradient(fromLeft ? 0 : blendW, 0, fromLeft ? blendW : 0, 0);
          gx.addColorStop(0, 'rgba(255, 255, 255, 0.50)');
          gx.addColorStop(0.45, 'rgba(255, 255, 255, 0.24)');
          gx.addColorStop(1, 'rgba(255, 255, 255, 0)');
          dCtx.fillStyle = gx;
          dCtx.fillRect(0, 0, blendW, blendH);
          dCtx.restore();

          sCtx.drawImage(diagScratch.canvas, 0, 0);
        }
      }
    }

    // 2. Aplica gradiente vertical wY (0.50 na borda superior/inferior -> 0.00 a 280px) sobre [(1-wX)*Vert + wX*Diag]
    sCtx.save();
    sCtx.globalCompositeOperation = 'destination-in';
    const gy = sCtx.createLinearGradient(0, fromTop ? 0 : blendH, 0, fromTop ? blendH : 0);
    gy.addColorStop(0, 'rgba(255, 255, 255, 0.50)');
    gy.addColorStop(0.45, 'rgba(255, 255, 255, 0.24)');
    gy.addColorStop(1, 'rgba(255, 255, 255, 0)');
    sCtx.fillStyle = gy;
    sCtx.fillRect(0, 0, blendW, blendH);
    sCtx.restore();

    ctx.drawImage(scratch.canvas, 0, 0, blendW, blendH, cornerX, cornerY, blendW, blendH);
  };

  // Faixas esquerda / direita em toda a altura -> entrega [(1-wX)*Self + wX*Horiz] inclusive nos cantos
  const halfH = Math.ceil(chunkH * 0.5);
  const leftTheme = col > 0 ? getChunkThemeAtColRow(world, col - 1, row, selfTheme) : selfTheme;
  const rightTheme =
    col < maxColIdx ? getChunkThemeAtColRow(world, col + 1, row, selfTheme) : selfTheme;

  if (col > 0) {
    for (let sy = 0; sy < chunkH; sy += halfH) {
      const hPart = Math.min(halfH, chunkH - sy);
      blendNeighborBand(leftTheme, chunkX, chunkY + sy, blendW, hPart, 0, 0, blendW, 0, 0x11a5);
    }
  }
  if (col < maxColIdx) {
    for (let sy = 0; sy < chunkH; sy += halfH) {
      const hPart = Math.min(halfH, chunkH - sy);
      blendNeighborBand(
        rightTheme,
        chunkX + chunkW - blendW,
        chunkY + sy,
        blendW,
        hPart,
        blendW,
        0,
        0,
        0,
        0x22b7
      );
    }
  }

  // Faixas topo / base APENAS no vão central entre quinas (sem empilhar duplamente sobre left/right)
  const midStartX = col > 0 ? chunkX + blendW : chunkX;
  const midEndX = col < maxColIdx ? chunkX + chunkW - blendW : chunkX + chunkW;
  const midSpanW = Math.max(0, midEndX - midStartX);
  const segW = Math.min(800, midSpanW || 1);

  if (row > 0) {
    const topTheme = getChunkThemeAtColRow(world, col, row - 1, selfTheme);
    if (midSpanW > 0) {
      for (let sx = 0; sx < midSpanW; sx += segW) {
        const wPart = Math.min(segW, midSpanW - sx);
        blendNeighborBand(topTheme, midStartX + sx, chunkY, wPart, blendH, 0, 0, 0, blendH, 0x33c9);
      }
    }
    if (col > 0) {
      const tlTheme = getChunkThemeAtColRow(world, col - 1, row - 1, topTheme);
      blendCornerSquare(chunkX, chunkY, leftTheme, topTheme, tlTheme, true, true);
    }
    if (col < maxColIdx) {
      const trTheme = getChunkThemeAtColRow(world, col + 1, row - 1, topTheme);
      blendCornerSquare(chunkX + chunkW - blendW, chunkY, rightTheme, topTheme, trTheme, false, true);
    }
  }
  if (row < maxRowIdx) {
    const bottomTheme = getChunkThemeAtColRow(world, col, row + 1, selfTheme);
    if (midSpanW > 0) {
      for (let sx = 0; sx < midSpanW; sx += segW) {
        const wPart = Math.min(segW, midSpanW - sx);
        blendNeighborBand(
          bottomTheme,
          midStartX + sx,
          chunkY + chunkH - blendH,
          wPart,
          blendH,
          0,
          blendH,
          0,
          0,
          0x44db
        );
      }
    }
    if (col > 0) {
      const blTheme = getChunkThemeAtColRow(world, col - 1, row + 1, bottomTheme);
      blendCornerSquare(chunkX, chunkY + chunkH - blendH, leftTheme, bottomTheme, blTheme, true, false);
    }
    if (col < maxColIdx) {
      const brTheme = getChunkThemeAtColRow(world, col + 1, row + 1, bottomTheme);
      blendCornerSquare(
        chunkX + chunkW - blendW,
        chunkY + chunkH - blendH,
        rightTheme,
        bottomTheme,
        brTheme,
        false,
        false
      );
    }
  }

  return true;
}

export function getChunkTextureSignature(world: WorldState, col: number, row: number): string {
  const selfTheme = getChunkThemeAtColRow(world, col, row, 'settled_valley');
  const dims = getMapGridDims(world.map);
  const groups = new Set<TerrainTextureGroup>([getTerrainGroupForBiome(selfTheme)]);
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dc === 0 && dr === 0) continue;
      const nc = col + dc;
      const nr = row + dr;
      if (nc < 0 || nr < 0 || nc >= dims.cols || nr >= dims.rows) continue;
      groups.add(getTerrainGroupForBiome(getChunkThemeAtColRow(world, nc, nr, selfTheme)));
    }
  }
  let mask = 0;
  let bit = 0;
  const order: TerrainTextureGroup[] = ['meadow', 'swamp', 'highland', 'ruins', 'autumn'];
  for (const g of order) {
    const pair = TERRAIN_BIOME_PAIRS[g];
    if (groups.has(g)) {
      if (getLoadedTerrainTexture(pair.a)) mask |= 1 << bit;
      if (getLoadedTerrainTexture(pair.b)) mask |= 1 << (bit + 1);
    }
    bit += 2;
  }
  if (getLoadedSprite('water_base_tile')) {
    mask |= 1 << bit;
  }
  return mask.toString(36);
}

interface SeasonTerrainPalette {
  grassBase: string;
  grassWarm: string;
  grassDeep: string;
  meadowTint: string;
  brushLight: string;
  brushDark: string;
  dirtPlaza: string;
  dirtEdge: string;
  dirtGrain: string;
  bankSand: string;
  waterShallow: string;
  waterDeep: string;
  mountainFar: string;
  mountainMid: string;
  mountainNear: string;
  hillTop: string;
  hillShade: string;
  snowCap: string;
  skyTop: string;
  skyHorizon: string;
}

export function hexToRgba(hex: string, alpha: number): string {
  if (hex.startsWith('#') && hex.length === 7) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
  }
  return hex;
}

/**
 * Paleta quente/terrosa de livro ilustrado harmonizada exatamente com os 7 sprites pintados
 * (carvalhos verde-oliva, pinheiros profundos, casas de palha dourada e fogueira de pedra).
 */
const SEASON_PALETTES: Record<Season, SeasonTerrainPalette> = {
  Primavera: {
    grassBase: '#7E9E53',
    grassWarm: '#92AF60',
    grassDeep: '#688844',
    meadowTint: 'rgba(154, 186, 98, 0.28)',
    brushLight: 'rgba(182, 206, 118, 0.24)',
    brushDark: 'rgba(72, 102, 45, 0.2)',
    dirtPlaza: '#CCA976',
    dirtEdge: '#B28E5F',
    dirtGrain: 'rgba(116, 86, 52, 0.22)',
    bankSand: '#DEC593',
    waterShallow: '#68B4CC',
    waterDeep: '#3F86A8',
    mountainFar: '#93A8B2',
    mountainMid: '#789282',
    mountainNear: '#62805F',
    hillTop: '#88A659',
    hillShade: '#5C7B3E',
    snowCap: '#F5F2E8',
    skyTop: '#BEDAE8',
    skyHorizon: '#EBE2C4',
  },
  Verão: {
    grassBase: '#87A451',
    grassWarm: '#9FB862',
    grassDeep: '#6E8C40',
    meadowTint: 'rgba(196, 194, 104, 0.26)',
    brushLight: 'rgba(208, 212, 116, 0.22)',
    brushDark: 'rgba(84, 106, 42, 0.2)',
    dirtPlaza: '#D1A971',
    dirtEdge: '#B48D58',
    dirtGrain: 'rgba(122, 88, 48, 0.22)',
    bankSand: '#E2C68F',
    waterShallow: '#5EB0CA',
    waterDeep: '#387FA2',
    mountainFar: '#8FA4B0',
    mountainMid: '#768F78',
    mountainNear: '#5E7C58',
    hillTop: '#92AE5A',
    hillShade: '#627E3B',
    snowCap: '#EFEBE0',
    skyTop: '#B8D8EC',
    skyHorizon: '#F0E2BC',
  },
  Outono: {
    grassBase: '#9A9E54',
    grassWarm: '#B3AC62',
    grassDeep: '#7D8242',
    meadowTint: 'rgba(206, 150, 74, 0.26)',
    brushLight: 'rgba(218, 178, 94, 0.24)',
    brushDark: 'rgba(104, 86, 40, 0.22)',
    dirtPlaza: '#C59E6B',
    dirtEdge: '#A88154',
    dirtGrain: 'rgba(106, 76, 44, 0.24)',
    bankSand: '#D7B986',
    waterShallow: '#65A0B4',
    waterDeep: '#41778F',
    mountainFar: '#969CA4',
    mountainMid: '#86816E',
    mountainNear: '#796E5B',
    hillTop: '#A49E56',
    hillShade: '#76723B',
    snowCap: '#EFEBE2',
    skyTop: '#C9D2DA',
    skyHorizon: '#E8D4B2',
  },
  Inverno: {
    grassBase: '#A9B8A8',
    grassWarm: '#BECAC0',
    grassDeep: '#8DA094',
    meadowTint: 'rgba(236, 242, 244, 0.42)',
    brushLight: 'rgba(244, 248, 250, 0.34)',
    brushDark: 'rgba(116, 136, 130, 0.2)',
    dirtPlaza: '#BEB09C',
    dirtEdge: '#A39684',
    dirtGrain: 'rgba(98, 86, 74, 0.2)',
    bankSand: '#CFC6B8',
    waterShallow: '#73A6BE',
    waterDeep: '#487A96',
    mountainFar: '#95A8B6',
    mountainMid: '#8295A1',
    mountainNear: '#748793',
    hillTop: '#C4D0CA',
    hillShade: '#8A9E96',
    snowCap: '#FAFDFD',
    skyTop: '#C7D9E4',
    skyHorizon: '#E2EAEF',
  },
};

export interface ChunkTileCache {
  canvas: HTMLCanvasElement;
  key: string;
}

export const MAX_CACHED_TERRAIN_CHUNKS = 4;

export interface TerrainCache {
  chunks: Map<string, ChunkTileCache>;
  key: string;
  canvas?: HTMLCanvasElement;
}

export function createTerrainCache(): TerrainCache {
  return { chunks: new Map(), key: '' };
}

function drawIslandMask(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  harmonics?: CoastHarmonic[]
): void {
  const steps = 96;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    const wave = sampleIslandRadiusScale(angle, harmonics);
    const px = cx + Math.cos(angle) * rx * wave;
    const py = cy + Math.sin(angle) * ry * wave;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/**
 * Gera no canvas offscreen do chunk uma textura suave de pinceladas orgânicas
 * e granulação pictórica para que a grama e a terra batida conversem com o estilo pintado
 * dos 7 sprites sem custar FPS.
 */
function paintMeadowBrushTexture(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  palette: SeasonTerrainPalette,
  chunkX = 0,
  chunkY = 0,
  chunkW = world.map.width,
  chunkH = world.map.height
): void {
  const { map } = world;
  let s = (world.seed ^ 0x51f2a9c3) >>> 0;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  ctx.save();
  // Camada 1: Pinceladas largas e suaves em direção diagonal de luz solar
  for (let i = 0; i < 680; i++) {
    const x = next() * map.width;
    const y = MOUNTAIN_BAND_Y - 10 + next() * (map.height - MOUNTAIN_BAND_Y + 10);
    if (
      x < chunkX - 45 ||
      x > chunkX + chunkW + 45 ||
      y < chunkY - 25 ||
      y > chunkY + chunkH + 25
    ) {
      continue;
    }
    if (isPointInWater(x, y, map, 10)) continue;
    const rx = 14 + next() * 34;
    const ry = 4.5 + next() * 10;
    const angle = -0.35 + (next() - 0.5) * 0.45;
    ctx.fillStyle = i % 2 === 0 ? palette.brushLight : palette.brushDark;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
    ctx.fill();
  }

  // Camada 2: Ruído sutil de pincel seco (pequenos traços terrosos e folha seca)
  ctx.lineWidth = 1.3;
  ctx.lineCap = 'round';
  for (let i = 0; i < 720; i++) {
    const gx = 36 + next() * (map.width - 72);
    const gy = MOUNTAIN_BAND_Y + 18 + next() * (map.height - MOUNTAIN_BAND_Y - 54);
    if (
      gx < chunkX - 35 ||
      gx > chunkX + chunkW + 35 ||
      gy < chunkY - 25 ||
      gy > chunkY + chunkH + 25
    ) {
      continue;
    }
    if (isPointInWater(gx, gy, map, 12)) continue;
    ctx.strokeStyle = i % 3 === 0 ? palette.brushLight : palette.brushDark;
    const len = 3 + next() * 5.5;
    ctx.beginPath();
    ctx.moveTo(gx, gy);
    ctx.quadraticCurveTo(gx - 1.8, gy - len * 0.65, gx - 3.4, gy - len);
    ctx.moveTo(gx + 3.2, gy + 0.8);
    ctx.quadraticCurveTo(gx + 4.4, gy - len * 0.55, gx + 6.2, gy - len * 0.9);
    ctx.stroke();
  }
  ctx.restore();
}

function drawHillOutcrop(
  ctx: CanvasRenderingContext2D,
  hill: HillOutcrop,
  palette: SeasonTerrainPalette,
  season: Season
): void {
  const { x, y, rx, ry, hillKind = 'grass' } = hill;
  const spriteKey =
    hillKind === 'rocky'
      ? 'hill_rocky_ridge'
      : hillKind === 'large'
        ? 'hill_grass_mound_large'
        : 'hill_grass_mound';

  const sprite = getLoadedSprite(spriteKey);
  if (!sprite || isSoftwareRenderer()) {
    // Fallback procedural clássico de elipse se sprite indisponível
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = 'rgba(42, 36, 24, 0.16)';
    ctx.beginPath();
    ctx.ellipse(6, ry * 0.25, rx * 1.04, ry * 0.64, 0, 0, Math.PI * 2);
    ctx.fill();
    const grad = ctx.createLinearGradient(-rx * 0.5, -ry * 0.9, rx * 0.6, ry * 0.6);
    grad.addColorStop(0, palette.hillTop);
    grad.addColorStop(1, palette.hillShade);
    ctx.fillStyle = grad;
    ctx.strokeStyle = 'rgba(59, 47, 36, 0.36)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-rx, ry * 0.25);
    ctx.bezierCurveTo(-rx * 0.92, -ry * 0.72, -rx * 0.25, -ry * 0.95, 0, -ry * 0.88);
    ctx.bezierCurveTo(rx * 0.35, -ry * 0.92, rx * 0.92, -ry * 0.55, rx, ry * 0.25);
    ctx.bezierCurveTo(rx * 0.45, ry * 0.62, -rx * 0.45, ry * 0.62, -rx, ry * 0.25);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.save();
  // Largura proporcional à área de cobertura da colina procedural (~2.3x rx)
  const drawW = rx * 2.25;
  const drawH = (sprite.height / sprite.width) * drawW;
  const drawX = x - drawW * 0.5;
  const drawY = y - drawH * 0.68;

  // Sombra base suave no solo
  ctx.fillStyle = 'rgba(38, 30, 20, 0.18)';
  ctx.beginPath();
  ctx.ellipse(x, y + ry * 0.18, rx * 0.85, ry * 0.38, 0, 0, Math.PI * 2);
  ctx.fill();

  const tintedSource = getSeasonallyTintedHillSource(
    hill.hillKind ?? 'grass',
    sprite,
    season
  );
  if (season === 'Inverno') {
    ctx.save();
    ctx.drawImage(tintedSource, drawX, drawY, drawW, drawH);
    // Tonalidade de neve leve sobre a crista sem criar retângulo transparente
    ctx.fillStyle = 'rgba(235, 244, 250, 0.24)';
    ctx.beginPath();
    ctx.ellipse(x, drawY + drawH * 0.4, drawW * 0.4, drawH * 0.28, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else {
    ctx.drawImage(tintedSource, drawX, drawY, drawW, drawH);
  }

  ctx.restore();
}

const hillSeasonalTintCache = new Map<string, HTMLCanvasElement>();

function getSeasonallyTintedHillSource(
  hillKind: string,
  sprite: { source: CanvasImageSource; width: number; height: number },
  season: Season
): CanvasImageSource {
  if (season !== 'Inverno' && season !== 'Outono') return sprite.source;
  if (typeof document === 'undefined') return sprite.source;
  const key = `${hillKind}|${season}`;
  const cached = hillSeasonalTintCache.get(key);
  if (cached) return cached;

  const w = Math.max(1, sprite.width);
  const h = Math.max(1, sprite.height);
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const octx = off.getContext('2d');
  if (!octx) return sprite.source;

  octx.drawImage(sprite.source, 0, 0, w, h);
  octx.globalCompositeOperation = 'source-atop';
  octx.fillStyle =
    season === 'Inverno' ? 'rgba(232, 242, 250, 0.30)' : 'rgba(176, 130, 68, 0.22)';
  octx.fillRect(0, 0, w, h);
  octx.globalCompositeOperation = 'source-over';

  if (hillSeasonalTintCache.size >= 16) {
    hillSeasonalTintCache.forEach((cv) => {
      cv.width = 0;
      cv.height = 0;
    });
    hillSeasonalTintCache.clear();
  }
  hillSeasonalTintCache.set(key, off);
  return off;
}

interface GlazeRgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function getBiomeGlazeRgba(
  theme: ChunkBiomeRegion['theme'],
  isWinter: boolean,
  textured = false
): GlazeRgba {
  const scale = textured ? (isWinter ? 0.68 : 0.34) : 1;
  switch (theme) {
    case 'sunken_marshes':
      return isWinter
        ? { r: 84, g: 108, b: 98, a: 0.56 * scale }
        : { r: 52, g: 76, b: 48, a: 0.64 * scale };
    case 'whispering_woods':
      return isWinter
        ? { r: 86, g: 112, b: 108, a: 0.44 * scale }
        : { r: 54, g: 82, b: 42, a: 0.48 * scale };
    case 'pine_highlands':
      return isWinter
        ? { r: 146, g: 168, b: 182, a: 0.56 * scale }
        : { r: 64, g: 94, b: 84, a: 0.56 * scale };
    case 'northern_mountains':
      return isWinter
        ? { r: 162, g: 176, b: 188, a: 0.58 * scale }
        : { r: 112, g: 108, b: 96, a: 0.62 * scale };
    case 'rocky_ridges':
      return isWinter
        ? { r: 148, g: 156, b: 162, a: 0.5 * scale }
        : { r: 134, g: 112, b: 78, a: 0.58 * scale };
    case 'beast_plains':
      return isWinter
        ? { r: 158, g: 164, b: 148, a: 0.4 * scale }
        : { r: 178, g: 146, b: 70, a: 0.52 * scale };
    case 'south_coast':
      return isWinter
        ? { r: 148, g: 166, b: 172, a: 0.34 * scale }
        : { r: 174, g: 162, b: 104, a: 0.4 * scale };
    case 'settled_valley':
    default:
      return isWinter ? { r: 169, g: 184, b: 168, a: 0 } : { r: 126, g: 158, b: 83, a: 0 };
  }
}

function blendGlazeRgba(c1: GlazeRgba, c2: GlazeRgba, t: number): GlazeRgba {
  const clamped = Math.max(0, Math.min(1, t));
  const a1 = c1.a * (1 - clamped);
  const a2 = c2.a * clamped;
  const totalA = a1 + a2;
  if (totalA <= 0.0001) {
    return {
      r: c1.a > c2.a ? c1.r : c2.r,
      g: c1.a > c2.a ? c1.g : c2.g,
      b: c1.a > c2.a ? c1.b : c2.b,
      a: 0,
    };
  }
  return {
    r: Math.round((c1.r * a1 + c2.r * a2) / totalA),
    g: Math.round((c1.g * a1 + c2.g * a2) / totalA),
    b: Math.round((c1.b * a1 + c2.b * a2) / totalA),
    a: totalA,
  };
}

function glazeToCss(c: GlazeRgba, partner?: GlazeRgba): string {
  if (c.a <= 0.0001 && partner && partner.a > 0.0001) {
    return `rgba(${partner.r}, ${partner.g}, ${partner.b}, 0.000)`;
  }
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${c.a.toFixed(3)})`;
}

function sampleChunkGlazeAt(
  world: WorldState,
  col: number,
  row: number,
  fallback: GlazeRgba,
  isWinter: boolean,
  textured = false
): GlazeRgba {
  const regions = world.map.chunks;
  if (!regions || regions.length === 0) return fallback;
  const found = regions.find((r) => r.col === col && r.row === row);
  if (!found) return fallback;
  return getBiomeGlazeRgba(found.theme, isWinter, textured);
}

/**
 * Aplica identidade visual de livro ilustrado aos chunks com interpolação suave
 * nas fronteiras (~260px) e pinceladas orgânicas cruzando as divisas, sem cortes quadrados
 * e mantendo o interior do Chunk Central (1,1) preservado e cacheado por chunk.
 */
function paintPeripheralBiomeOverlay(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  chunkX: number,
  chunkY: number,
  chunkW: number,
  chunkH: number,
  textured = false
): void {
  const biome = getChunkBiomeAt(chunkX + chunkW * 0.5, chunkY + chunkH * 0.5, world.map);
  if (!biome) return;

  const isWinter = world.time.season === 'Inverno';
  const selfGlaze = getBiomeGlazeRgba(biome.theme, isWinter, textured);

  const leftGlaze = sampleChunkGlazeAt(world, biome.col - 1, biome.row, selfGlaze, isWinter, textured);
  const rightGlaze = sampleChunkGlazeAt(world, biome.col + 1, biome.row, selfGlaze, isWinter, textured);
  const topGlaze = sampleChunkGlazeAt(world, biome.col, biome.row - 1, selfGlaze, isWinter, textured);
  const bottomGlaze = sampleChunkGlazeAt(world, biome.col, biome.row + 1, selfGlaze, isWinter, textured);

  const tlGlaze = sampleChunkGlazeAt(world, biome.col - 1, biome.row - 1, selfGlaze, isWinter, textured);
  const trGlaze = sampleChunkGlazeAt(world, biome.col + 1, biome.row - 1, selfGlaze, isWinter, textured);
  const blGlaze = sampleChunkGlazeAt(world, biome.col - 1, biome.row + 1, selfGlaze, isWinter, textured);
  const brGlaze = sampleChunkGlazeAt(world, biome.col + 1, biome.row + 1, selfGlaze, isWinter, textured);

  const midLeft = blendGlazeRgba(leftGlaze, selfGlaze, 0.5);
  const midRight = blendGlazeRgba(selfGlaze, rightGlaze, 0.5);
  const midTop = blendGlazeRgba(topGlaze, selfGlaze, 0.5);
  const midBottom = blendGlazeRgba(selfGlaze, bottomGlaze, 0.5);

  const cornerTL = blendGlazeRgba(
    blendGlazeRgba(tlGlaze, topGlaze, 0.5),
    midLeft,
    0.5
  );
  const cornerTR = blendGlazeRgba(
    blendGlazeRgba(topGlaze, trGlaze, 0.5),
    midRight,
    0.5
  );
  const cornerBL = blendGlazeRgba(
    midLeft,
    blendGlazeRgba(blGlaze, bottomGlaze, 0.5),
    0.5
  );
  const cornerBR = blendGlazeRgba(
    midRight,
    blendGlazeRgba(bottomGlaze, brGlaze, 0.5),
    0.5
  );

  const blendW = Math.min(260, Math.floor(chunkW * 0.25));
  const blendH = Math.min(260, Math.floor(chunkH * 0.25));
  const innerL = chunkX + blendW;
  const innerR = chunkX + chunkW - blendW;
  const innerT = chunkY + blendH;
  const innerB = chunkY + chunkH - blendH;
  const innerW = Math.max(0, innerR - innerL);
  const innerH = Math.max(0, innerB - innerT);

  ctx.save();

  // 1. Veladura contínua com interpolação linear nas bordas (zero linha reta entre chunks)
  if (selfGlaze.a > 0.001 && innerW > 0 && innerH > 0) {
    ctx.fillStyle = glazeToCss(selfGlaze);
    ctx.fillRect(innerL, innerT, innerW, innerH);
  }

  if (innerH > 0) {
    if (midLeft.a > 0.001 || selfGlaze.a > 0.001) {
      const gL = ctx.createLinearGradient(chunkX, 0, innerL, 0);
      gL.addColorStop(0, glazeToCss(midLeft, selfGlaze));
      gL.addColorStop(1, glazeToCss(selfGlaze, midLeft));
      ctx.fillStyle = gL;
      ctx.fillRect(chunkX, innerT, blendW, innerH);
    }
    if (midRight.a > 0.001 || selfGlaze.a > 0.001) {
      const gR = ctx.createLinearGradient(innerR, 0, chunkX + chunkW, 0);
      gR.addColorStop(0, glazeToCss(selfGlaze, midRight));
      gR.addColorStop(1, glazeToCss(midRight, selfGlaze));
      ctx.fillStyle = gR;
      ctx.fillRect(innerR, innerT, blendW, innerH);
    }
  }

  if (innerW > 0) {
    if (midTop.a > 0.001 || selfGlaze.a > 0.001) {
      const gT = ctx.createLinearGradient(0, chunkY, 0, innerT);
      gT.addColorStop(0, glazeToCss(midTop, selfGlaze));
      gT.addColorStop(1, glazeToCss(selfGlaze, midTop));
      ctx.fillStyle = gT;
      ctx.fillRect(innerL, chunkY, innerW, blendH);
    }
    if (midBottom.a > 0.001 || selfGlaze.a > 0.001) {
      const gB = ctx.createLinearGradient(0, innerB, 0, chunkY + chunkH);
      gB.addColorStop(0, glazeToCss(selfGlaze, midBottom));
      gB.addColorStop(1, glazeToCss(midBottom, selfGlaze));
      ctx.fillStyle = gB;
      ctx.fillRect(innerL, innerB, innerW, blendH);
    }
  }

  const paintCornerBilinear = (
    x0: number,
    y0: number,
    cTL: GlazeRgba,
    cTR: GlazeRgba,
    cBL: GlazeRgba,
    cBR: GlazeRgba
  ) => {
    if (cTL.a + cTR.a + cBL.a + cBR.a <= 0.002) return;
    const strips = 12;
    const stripH = blendH / strips;
    for (let sIdx = 0; sIdx < strips; sIdx++) {
      const v = (sIdx + 0.5) / strips;
      const leftC = blendGlazeRgba(cTL, cBL, v);
      const rightC = blendGlazeRgba(cTR, cBR, v);
      const g = ctx.createLinearGradient(x0, 0, x0 + blendW, 0);
      g.addColorStop(0, glazeToCss(leftC, rightC));
      g.addColorStop(1, glazeToCss(rightC, leftC));
      ctx.fillStyle = g;
      ctx.fillRect(x0, y0 + sIdx * stripH, blendW, stripH + 0.8);
    }
  };

  paintCornerBilinear(chunkX, chunkY, cornerTL, midTop, midLeft, selfGlaze);
  paintCornerBilinear(innerR, chunkY, midTop, cornerTR, selfGlaze, midRight);
  paintCornerBilinear(chunkX, innerB, midLeft, selfGlaze, cornerBL, midBottom);
  paintCornerBilinear(innerR, innerB, selfGlaze, midRight, midBottom, cornerBR);

  // 1b. Pinceladas orgânicas ancoradas na coordenada global das divisas entre chunks:
  // ambos os chunks vizinhos desenham as mesmas manchas transfronteiriças para quebrar
  // qualquer linha reta de transição.
  ctx.save();
  ctx.beginPath();
  ctx.rect(chunkX, chunkY, chunkW, chunkH);
  ctx.clip();

  const paintSeamDabs = (
    seamId: number,
    isVertical: boolean,
    seamPos: number,
    spanStart: number,
    spanLen: number,
    colorA: GlazeRgba,
    colorB: GlazeRgba
  ) => {
    if (colorA.a <= 0.002 && colorB.a <= 0.002) return;
    let hs = (world.seed ^ seamId) >>> 0;
    const nextH = () => {
      hs = (Math.imul(hs, 1664525) + 1013904223) >>> 0;
      return hs / 4294967296;
    };
    const count = Math.max(26, Math.min(36, Math.round(spanLen / 68)));
    for (let i = 0; i < count; i++) {
      const tAlong = (i + 0.15 + nextH() * 0.7) / count;
      const along = spanStart + tAlong * spanLen;
      const offset = (nextH() - 0.5) * 320;
      const px = isVertical ? seamPos + offset : along;
      const py = isVertical ? along : seamPos + offset;
      const rx = 64 + nextH() * 88;
      const ry = 36 + nextH() * 54;
      const rot = (nextH() - 0.5) * 0.8;
      if (isPointInWater(px, py, world.map, 16)) continue;
      const dabColor = offset >= 0 ? colorA : colorB;
      if (dabColor.a <= 0.004) continue;
      ctx.fillStyle = `rgba(${dabColor.r}, ${dabColor.g}, ${dabColor.b}, ${(dabColor.a * 0.42).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  if (biome.col > 0 && biome.theme !== leftGlazeTheme(world, biome.col - 1, biome.row, biome.theme)) {
    paintSeamDabs(
      (biome.col * 73856093) ^ (biome.row * 19349663) ^ 0x11a5,
      true,
      chunkX,
      chunkY,
      chunkH,
      leftGlaze,
      selfGlaze
    );
  }
  if (
    chunkX + chunkW < world.map.width &&
    biome.theme !== leftGlazeTheme(world, biome.col + 1, biome.row, biome.theme)
  ) {
    paintSeamDabs(
      ((biome.col + 1) * 73856093) ^ (biome.row * 19349663) ^ 0x11a5,
      true,
      chunkX + chunkW,
      chunkY,
      chunkH,
      selfGlaze,
      rightGlaze
    );
  }
  if (biome.row > 0 && biome.theme !== leftGlazeTheme(world, biome.col, biome.row - 1, biome.theme)) {
    paintSeamDabs(
      (biome.col * 83492791) ^ (biome.row * 2971215073) ^ 0x44c9,
      false,
      chunkY,
      chunkX,
      chunkW,
      topGlaze,
      selfGlaze
    );
  }
  if (
    chunkY + chunkH < world.map.height &&
    biome.theme !== leftGlazeTheme(world, biome.col, biome.row + 1, biome.theme)
  ) {
    paintSeamDabs(
      (biome.col * 83492791) ^ ((biome.row + 1) * 2971215073) ^ 0x44c9,
      false,
      chunkY + chunkH,
      chunkX,
      chunkW,
      selfGlaze,
      bottomGlaze
    );
  }
  ctx.restore();

  if (biome.theme === 'settled_valley') {
    ctx.restore();
    return;
  }

  let s = (world.seed ^ (biome.col * 73856093) ^ (biome.row * 19349663)) >>> 0;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // 2. Texturas pictóricas do chão específicas de cada bioma (3–4x mais ricas, cacheadas no chunk)
  if (biome.theme === 'sunken_marshes') {
    for (let i = 0; i < 42; i++) {
      const px = chunkX + 110 + next() * (chunkW - 220);
      const py = Math.max(MOUNTAIN_BAND_Y + 75, chunkY + 95) + next() * (chunkH - 210);
      if (isPointInWater(px, py, world.map, 24)) continue;
      const rx = 32 + next() * 64;
      const ry = 14 + next() * 30;
      const rot = (next() - 0.5) * 0.45;
      ctx.fillStyle = isWinter ? 'rgba(96, 124, 126, 0.34)' : 'rgba(56, 84, 66, 0.44)';
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isWinter ? 'rgba(148, 174, 178, 0.25)' : 'rgba(84, 118, 86, 0.28)';
      ctx.beginPath();
      ctx.ellipse(px - rx * 0.14, py - ry * 0.14, rx * 0.62, ry * 0.55, rot, 0, Math.PI * 2);
      ctx.fill();

      if (i % 2 === 0) {
        ctx.strokeStyle = isWinter ? 'rgba(130, 152, 148, 0.35)' : 'rgba(72, 102, 54, 0.4)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(px - rx * 0.4, py + 2);
        ctx.lineTo(px - rx * 0.44, py - 8);
        ctx.moveTo(px - rx * 0.3, py + 1);
        ctx.lineTo(px - rx * 0.26, py - 9);
        ctx.stroke();
      }
    }
  } else if (biome.theme === 'northern_mountains' || biome.theme === 'rocky_ridges') {
    for (let i = 0; i < 44; i++) {
      const px = chunkX + 95 + next() * (chunkW - 190);
      const py = Math.max(MOUNTAIN_BAND_Y + 60, chunkY + 95) + next() * (chunkH - 195);
      if (isPointInWater(px, py, world.map, 22)) continue;
      const rx = 26 + next() * 56;
      const ry = 12 + next() * 24;
      const rot = (next() - 0.5) * 0.65;
      ctx.fillStyle =
        i % 3 === 0
          ? 'rgba(148, 140, 122, 0.3)'
          : i % 2 === 0
            ? 'rgba(116, 110, 98, 0.28)'
            : 'rgba(90, 86, 78, 0.22)';
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2);
      ctx.fill();

      // Fissuras e seixos em lote sobre placas de rocha
      if (i % 2 === 0) {
        ctx.strokeStyle = 'rgba(66, 58, 48, 0.28)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(px - rx * 0.45, py - 2);
        ctx.lineTo(px - rx * 0.08, py + 3);
        ctx.lineTo(px + rx * 0.35, py - 1);
        ctx.stroke();
      }
    }
  } else if (biome.theme === 'whispering_woods' || biome.theme === 'pine_highlands') {
    for (let i = 0; i < 36; i++) {
      const px = chunkX + 95 + next() * (chunkW - 190);
      const py = Math.max(MOUNTAIN_BAND_Y + 60, chunkY + 95) + next() * (chunkH - 195);
      if (isPointInWater(px, py, world.map, 20)) continue;
      ctx.fillStyle = isWinter
        ? 'rgba(186, 204, 210, 0.24)'
        : biome.theme === 'whispering_woods'
          ? i % 2 === 0
            ? 'rgba(54, 88, 44, 0.24)'
            : 'rgba(132, 108, 48, 0.16)'
          : 'rgba(58, 92, 68, 0.22)';
      ctx.beginPath();
      ctx.ellipse(px, py, 34 + next() * 68, 18 + next() * 34, (next() - 0.5) * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (biome.theme === 'beast_plains' || biome.theme === 'south_coast') {
    for (let i = 0; i < 34; i++) {
      const px = chunkX + 95 + next() * (chunkW - 190);
      const py = Math.max(MOUNTAIN_BAND_Y + 60, chunkY + 95) + next() * (chunkH - 195);
      if (isPointInWater(px, py, world.map, 20)) continue;
      ctx.fillStyle =
        biome.theme === 'south_coast'
          ? 'rgba(202, 188, 134, 0.22)'
          : i % 2 === 0
            ? 'rgba(194, 166, 92, 0.22)'
            : 'rgba(156, 134, 70, 0.18)';
      ctx.beginPath();
      ctx.ellipse(px, py, 36 + next() * 64, 16 + next() * 28, (next() - 0.5) * 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 2b. Micro-acentos sutis no chão por bioma (folhas âmbar, musgo úmido e cascalho alpino)
  if (!isWinter && (biome.theme === 'whispering_woods' || biome.theme === 'beast_plains')) {
    ctx.fillStyle = 'rgba(196, 136, 54, 0.28)';
    for (let i = 0; i < 72; i++) {
      const lx = chunkX + 80 + next() * (chunkW - 160);
      const ly = Math.max(MOUNTAIN_BAND_Y + 55, chunkY + 80) + next() * (chunkH - 160);
      if (isPointInWater(lx, ly, world.map, 18)) continue;
      ctx.beginPath();
      ctx.ellipse(lx, ly, 4 + next() * 5.5, 2 + next() * 2.8, next() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (
    biome.theme === 'rocky_ridges' ||
    biome.theme === 'pine_highlands' ||
    biome.theme === 'northern_mountains'
  ) {
    ctx.fillStyle = isWinter ? 'rgba(208, 222, 226, 0.26)' : 'rgba(120, 128, 114, 0.26)';
    for (let i = 0; i < 64; i++) {
      const sx = chunkX + 80 + next() * (chunkW - 160);
      const sy = Math.max(MOUNTAIN_BAND_Y + 55, chunkY + 80) + next() * (chunkH - 160);
      if (isPointInWater(sx, sy, world.map, 18)) continue;
      ctx.beginPath();
      ctx.ellipse(sx, sy, 5 + next() * 8, 2.5 + next() * 3.5, next() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 3. Lajes de pedra musgosas ao redor de ruínas antigas neste chunk
  for (const dungeon of world.dungeons ?? []) {
    if (dungeon.kind !== 'ruins') continue;
    if (
      dungeon.x < chunkX - 120 ||
      dungeon.x > chunkX + chunkW + 120 ||
      dungeon.y < chunkY - 120 ||
      dungeon.y > chunkY + chunkH + 120
    ) {
      continue;
    }
    for (let k = 0; k < 10; k++) {
      const angle = (k / 10) * Math.PI * 2 + 0.3;
      const dist = 36 + (k % 3) * 24;
      const fx = dungeon.x + Math.cos(angle) * dist * 1.15;
      const fy = dungeon.y + 8 + Math.sin(angle) * dist * 0.68;
      ctx.fillStyle = k % 2 === 0 ? 'rgba(154, 148, 132, 0.52)' : 'rgba(128, 124, 108, 0.46)';
      ctx.beginPath();
      ctx.roundRect(fx - 10, fy - 5, 20, 10, 3);
      ctx.fill();
    }
  }

  ctx.restore();
}

function leftGlazeTheme(
  world: WorldState,
  col: number,
  row: number,
  fallback: ChunkBiomeRegion['theme']
): ChunkBiomeRegion['theme'] {
  const found = world.map.chunks?.find((r) => r.col === col && r.row === row);
  return found ? found.theme : fallback;
}

function buildChunkTerrain(
  tile: ChunkTileCache,
  world: WorldState,
  col: number,
  row: number,
  softwareMode = false
): void {
  const { map, time, villages, structures } = world;
  const palette = SEASON_PALETTES[time.season];

  const chunkW = Math.min(CHUNK_WIDTH, map.width);
  const chunkH = Math.min(CHUNK_HEIGHT, map.height);
  const chunkX = col * chunkW;
  const chunkY = row * chunkH;

  tile.canvas.width = chunkW;
  tile.canvas.height = chunkH;
  const ctx = tile.canvas.getContext('2d');
  if (!ctx) return;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.save();
  ctx.translate(-chunkX, -chunkY);

  // 1. Fundo base (costa orgânica com enseadas na Ilha Verde ou prado nos demais arquétipos)
  if (map.archetype === 'green_island' && map.islandCenter && map.islandRadii) {
    const seaGrad = ctx.createRadialGradient(
      map.islandCenter.x,
      map.islandCenter.y,
      map.islandRadii.ry * 0.7,
      map.islandCenter.x,
      map.islandCenter.y,
      map.islandRadii.rx * 1.45
    );
    seaGrad.addColorStop(0, palette.waterShallow);
    seaGrad.addColorStop(0.55, palette.waterDeep);
    seaGrad.addColorStop(1, '#2D6886');
    ctx.fillStyle = seaGrad;
    ctx.fillRect(chunkX, chunkY, chunkW, chunkH);

    // Água rasa costeira acompanhando a curva orgânica da ilha
    drawIslandMask(
      ctx,
      map.islandCenter.x,
      map.islandCenter.y,
      map.islandRadii.rx + 58,
      map.islandRadii.ry + 48,
      map.coastHarmonics
    );
    ctx.fillStyle = palette.waterShallow;
    ctx.fill();

    // Linha suave de espuma na rebentação
    ctx.strokeStyle = 'rgba(242, 250, 252, 0.38)';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Praia arenosa orgânica
    drawIslandMask(
      ctx,
      map.islandCenter.x,
      map.islandCenter.y,
      map.islandRadii.rx + 22,
      map.islandRadii.ry + 17,
      map.coastHarmonics
    );
    ctx.fillStyle = palette.bankSand;
    ctx.fill();

    // Contorno sutil de margem arenosa
    ctx.strokeStyle = 'rgba(130, 108, 72, 0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Recorte da ilha verde para as camadas de prado
    ctx.save();
    drawIslandMask(
      ctx,
      map.islandCenter.x,
      map.islandCenter.y,
      map.islandRadii.rx,
      map.islandRadii.ry,
      map.coastHarmonics
    );
    ctx.clip();
  }

  const bgGrad = ctx.createLinearGradient(0, MOUNTAIN_BAND_Y - 30, 0, map.height);
  bgGrad.addColorStop(0, palette.grassDeep);
  bgGrad.addColorStop(0.28, palette.grassBase);
  bgGrad.addColorStop(0.66, palette.grassWarm);
  bgGrad.addColorStop(1, palette.grassDeep);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(chunkX, chunkY, chunkW, chunkH);

  // 1b. Texturas pintadas dos 5 biomas (A/B por ruído + mistura suave ~280px entre chunks)
  const hasTexturedGround = paintTexturedGroundChunk(
    ctx,
    world,
    col,
    row,
    chunkX,
    chunkY,
    chunkW,
    chunkH
  );

  if (hasTexturedGround && time.season === 'Inverno') {
    ctx.fillStyle = 'rgba(224, 236, 240, 0.34)';
    ctx.fillRect(chunkX, chunkY, chunkW, chunkH);
  } else if (hasTexturedGround && time.season === 'Outono') {
    ctx.fillStyle = 'rgba(202, 148, 72, 0.10)';
    ctx.fillRect(chunkX, chunkY, chunkW, chunkH);
  }

  // 2. Manchas de prado + textura pictórica de pinceladas gerada sob demanda no offscreen
  const chunkBiome = getChunkBiomeAt(chunkX + chunkW * 0.5, chunkY + chunkH * 0.5, map);
  const isCentralValley = !chunkBiome || chunkBiome.theme === 'settled_valley';
  for (const patch of map.meadowPatches) {
    if (
      patch.x + patch.rx < chunkX ||
      patch.x - patch.rx > chunkX + chunkW ||
      patch.y + patch.ry < chunkY ||
      patch.y - patch.ry > chunkY + chunkH
    ) {
      continue;
    }
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(patch.x, patch.y, patch.rx, patch.ry, 0, 0, Math.PI * 2);
    ctx.fillStyle =
      time.season === 'Primavera' || time.season === 'Verão'
        ? patch.tone
        : palette.meadowTint;
    ctx.globalAlpha = hasTexturedGround
      ? isCentralValley
        ? time.season === 'Inverno'
          ? 0.22
          : 0.10
        : 0.08
      : isCentralValley
        ? time.season === 'Inverno'
          ? 0.36
          : 0.34
        : 0.16;
    ctx.fill();
    ctx.restore();
  }

  if (hasTexturedGround) {
    ctx.save();
    ctx.globalAlpha = 0.42;
    paintMeadowBrushTexture(ctx, world, palette, chunkX, chunkY, chunkW, chunkH);
    ctx.restore();
  } else {
    paintMeadowBrushTexture(ctx, world, palette, chunkX, chunkY, chunkW, chunkH);
  }

  // 2b. Veladura e detalhes pictóricos próprios dos 8 biomas periféricos (aplicados APÓS o prado para
  // preservar a paleta base de cada bioma e suavizar somente as faixas de fronteira ~260px; Chunk 1,1 intacto no miolo)
  paintPeripheralBiomeOverlay(ctx, world, chunkX, chunkY, chunkW, chunkH, hasTexturedGround);

  // 3. Clareira e trilhas orgânicas de terra batida ligando acampamento/fogueira, portas das casas e ponte
  for (const village of villages) {
    const hasCampfire = structures.some(
      (s) => s.villageId === village.id && s.kind === 'campfire'
    );
    const plazaRadius = hasCampfire ? 156 : 98;

    const inPlazaBounds =
      village.centerX + plazaRadius * 1.5 >= chunkX &&
      village.centerX - plazaRadius * 1.5 <= chunkX + chunkW &&
      village.centerY + plazaRadius * 1.5 >= chunkY &&
      village.centerY - plazaRadius * 1.5 <= chunkY + chunkH;

    if (inPlazaBounds) {
      // Clareira central orgânica (contorno irregular com bordas esfumadas, sem círculo geométrico)
      const plazaSeed = (world.seed ^ 0x3b7a19) >>> 0;
      const drawOrganicPlazaPath = (scaleX: number, scaleY: number, phaseOffset: number) => {
        const steps = 48;
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const a = (i / steps) * Math.PI * 2;
          const wobble =
            1 +
            Math.sin(a * 3 + phaseOffset) * 0.095 +
            Math.cos(a * 5 - phaseOffset * 0.7) * 0.055 +
            Math.sin(a * 7 + phaseOffset * 1.3) * 0.032;
          const px = village.centerX + Math.cos(a) * plazaRadius * scaleX * wobble;
          const py = village.centerY + Math.sin(a) * plazaRadius * scaleY * wobble;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      };

      // Halo externo suave misturando terra batida com a grama do prado
      ctx.save();
      const outerGrad = ctx.createRadialGradient(
        village.centerX,
        village.centerY,
        plazaRadius * 0.25,
        village.centerX,
        village.centerY,
        plazaRadius * 1.24
      );
      outerGrad.addColorStop(0, `${palette.dirtEdge}7A`);
      outerGrad.addColorStop(0.72, `${palette.dirtEdge}3E`);
      outerGrad.addColorStop(1, `${palette.dirtEdge}00`);
      ctx.fillStyle = outerGrad;
      drawOrganicPlazaPath(1.18, 0.9, (plazaSeed % 17) * 0.37);
      ctx.fill();

      // Miolo irregular de terra quente pisoteada
      const plazaGrad = ctx.createRadialGradient(
        village.centerX - 8,
        village.centerY - 6,
        14,
        village.centerX,
        village.centerY,
        plazaRadius * 1.05
      );
      plazaGrad.addColorStop(0, palette.dirtPlaza);
      plazaGrad.addColorStop(0.64, `${palette.dirtPlaza}CC`);
      plazaGrad.addColorStop(0.88, `${palette.dirtEdge}52`);
      plazaGrad.addColorStop(1, `${palette.dirtPlaza}00`);
      ctx.fillStyle = plazaGrad;
      drawOrganicPlazaPath(1.06, 0.8, (plazaSeed % 23) * 0.41 + 1.1);
      ctx.fill();

      // Pinceladas orgânicas, manchas esfumadas de transição e pedrinhas na clareira
      let dSeed = plazaSeed;
      const dNext = () => {
        dSeed = (Math.imul(dSeed, 1664525) + 1013904223) >>> 0;
        return dSeed / 4294967296;
      };
      for (let i = 0; i < 36; i++) {
        const a = dNext() * Math.PI * 2;
        const r = Math.sqrt(dNext()) * plazaRadius * 0.86;
        const dx = village.centerX + Math.cos(a) * r * 1.04;
        const dy = village.centerY + Math.sin(a) * r * 0.76;
        ctx.fillStyle =
          i % 4 === 0
            ? 'rgba(234, 212, 166, 0.24)'
            : i % 4 === 1
              ? 'rgba(128, 96, 58, 0.13)'
              : `${palette.grassBase}26`;
        ctx.beginPath();
        ctx.ellipse(dx, dy, 9 + dNext() * 16, 4.5 + dNext() * 8, (dNext() - 0.5) * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
      // Tufinhos discretos invadindo a borda irregular da clareira
      ctx.strokeStyle = time.season === 'Inverno' ? 'rgba(138, 158, 150, 0.62)' : 'rgba(78, 108, 48, 0.56)';
      ctx.lineWidth = 1.35;
      ctx.lineCap = 'round';
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * Math.PI * 2 + (dNext() - 0.5) * 0.22;
        const edgeR = plazaRadius * (0.86 + dNext() * 0.22);
        const tx = village.centerX + Math.cos(a) * edgeR * 1.04;
        const ty = village.centerY + Math.sin(a) * edgeR * 0.78;
        if (isPointInWater(tx, ty, map, 14)) continue;
        ctx.beginPath();
        ctx.moveTo(tx - 2.5, ty);
        ctx.quadraticCurveTo(tx - 3.5, ty - 4, tx - 5, ty - 6);
        ctx.moveTo(tx + 1.2, ty + 0.5);
        ctx.quadraticCurveTo(tx + 2.2, ty - 4.5, tx + 3.8, ty - 6.5);
        ctx.stroke();
      }
      // Pedrinhas pisoteadas esparsas
      for (let i = 0; i < 20; i++) {
        const a = dNext() * Math.PI * 2;
        const r = (0.3 + dNext() * 0.58) * plazaRadius;
        const dx = village.centerX + Math.cos(a) * r;
        const dy = village.centerY + Math.sin(a) * r * 0.72;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(116, 92, 62, 0.28)' : 'rgba(154, 134, 104, 0.3)';
        ctx.beginPath();
        ctx.ellipse(dx, dy, 1.8 + dNext() * 2.1, 1.1 + dNext() * 1.2, dNext() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // 3b. Rede limpa de caminhos ligando todos os edifícios de cada vila (árvore MST cacheada) + Estrada Comercial
  if (world.showOrganicTrails !== false) {
    const pathSegments = getCachedVillagePathSegments(world, buildVillagePathsSignature(world));
    if (pathSegments.length > 0) {
      drawVillagePathsInChunk(ctx, pathSegments, palette, chunkX, chunkY, chunkW, chunkH);
    }

    if (map.tradeRoad && map.tradeRoad.length >= 2) {
      drawTradeRoadInChunk(ctx, map, palette, chunkX, chunkY, chunkW, chunkH);
    }
  }

  // 4. Rios e Lagos (com margens arenosas orgânicas, borda úmida, seixos e tufos ribeirinhos)
  const riverSpan = map.riverOrientation === 'horizontal' ? map.width : map.height;
  drawRiverRibbon(ctx, map.river, 44, `${palette.bankSand}52`, world.seed, 0.4, riverSpan);
  drawRiverRibbon(ctx, map.river, 32, palette.bankSand, world.seed, 0, riverSpan);
  for (const lk of map.lakes) {
    drawOrganicLake(ctx, lk.x, lk.y, lk.rx + 22, lk.ry + 18, lk.rotation, `${palette.bankSand}56`);
    drawOrganicLake(ctx, lk.x, lk.y, lk.rx + 16, lk.ry + 13, lk.rotation, palette.bankSand);
  }

  // Borda úmida sutil antes da água rasa
  drawRiverRibbon(ctx, map.river, 13, 'rgba(132, 114, 84, 0.32)', world.seed, 0.15, riverSpan);
  drawRiverRibbon(ctx, map.river, 8, palette.waterShallow, world.seed, 0.25, riverSpan);
  for (const lk of map.lakes) {
    drawOrganicLake(ctx, lk.x, lk.y, lk.rx + 4, lk.ry + 4, lk.rotation, palette.waterShallow);
  }

  // Pré-assa a textura pintada `water_base_tile.webp` diretamente no chunk estático (0 ms/frame no rAF!)
  const waterBaseSprite = getLoadedSprite('water_base_tile');
  const staticWaterPattern = waterBaseSprite
    ? getStaticWaterBasePattern(ctx, waterBaseSprite.source, waterBaseSprite.width)
    : null;
  if (staticWaterPattern) {
    ctx.save();
    ctx.globalAlpha = 0.82;
    drawRiverRibbon(ctx, map.river, 6, staticWaterPattern, world.seed, 0.25, riverSpan);
    for (const lk of map.lakes) {
      drawOrganicLake(ctx, lk.x, lk.y, lk.rx + 3, lk.ry + 3, lk.rotation, staticWaterPattern);
    }
    ctx.globalAlpha = 0.26;
    drawRiverRibbon(ctx, map.river, -15, palette.waterDeep, world.seed, 0.6, riverSpan);
    for (const lk of map.lakes) {
      drawOrganicLake(ctx, lk.x, lk.y, lk.rx - 14, lk.ry - 12, lk.rotation, palette.waterDeep);
    }
    ctx.restore();
  } else {
    drawRiverRibbon(ctx, map.river, -15, palette.waterDeep, world.seed, 0.6, riverSpan);
    for (const lk of map.lakes) {
      drawOrganicLake(ctx, lk.x, lk.y, lk.rx - 14, lk.ry - 12, lk.rotation, palette.waterDeep);
    }
  }

  paintRiverBankDetails(ctx, world, palette, chunkX, chunkY, chunkW, chunkH);

  // Colinas naturais suaves nas bordas do terreno
  for (const hill of map.hills) {
    if (
      hill.x + hill.rx < chunkX ||
      hill.x - hill.rx > chunkX + chunkW ||
      hill.y + hill.ry < chunkY ||
      hill.y - hill.ry > chunkY + chunkH
    ) {
      continue;
    }
    drawHillOutcrop(ctx, hill, palette, time.season);
  }

  if (map.archetype === 'green_island') {
    ctx.restore();
  }

  // 5. Montanhas suaves arredondadas ao fundo (apenas nos chunks que tocam a faixa norte)
  if (map.mountains.length > 0 && chunkY <= MOUNTAIN_BAND_Y + 70) {
    const skyGrad = ctx.createLinearGradient(0, 0, 0, MOUNTAIN_BAND_Y + 46);
    skyGrad.addColorStop(0, palette.skyTop);
    skyGrad.addColorStop(0.65, palette.skyHorizon);
    skyGrad.addColorStop(1, 'rgba(234, 228, 200, 0)');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(chunkX, 0, chunkW, MOUNTAIN_BAND_Y + 46);

    const hasNorthRiverEntry =
      map.river.length >= 2 &&
      map.riverOrientation !== 'horizontal' &&
      map.river[0].y <= MOUNTAIN_BAND_Y + 40;
    const riverSource = hasNorthRiverEntry
      ? sampleRiverAtY(MOUNTAIN_BAND_Y - 12, map.river)
      : null;

    for (const layer of [0, 1] as const) {
      const peaks = map.mountains.filter((m) => m.layer === layer);
      for (const m of peaks) {
        if (m.x + m.width * 0.6 < chunkX || m.x - m.width * 0.6 > chunkX + chunkW) continue;
        if (layer === 1 && riverSource && Math.abs(m.x - riverSource.x) < 92) continue;

        const leftX = m.x - m.width * 0.56;
        const rightX = m.x + m.width * 0.56;
        const baseY = m.y + 46;
        const topY = m.y - m.height + 34;

        ctx.beginPath();
        ctx.moveTo(leftX, baseY);
        ctx.bezierCurveTo(
          m.x - m.width * 0.32,
          baseY - m.height * 0.16,
          m.x - m.width * 0.18,
          topY,
          m.x,
          topY
        );
        ctx.bezierCurveTo(
          m.x + m.width * 0.18,
          topY,
          m.x + m.width * 0.34,
          baseY - m.height * 0.18,
          rightX,
          baseY
        );
        ctx.closePath();

        const mGrad = ctx.createLinearGradient(leftX, topY, rightX, baseY);
        if (layer === 0) {
          mGrad.addColorStop(0, palette.mountainFar);
          mGrad.addColorStop(1, '#7992A2');
        } else {
          mGrad.addColorStop(0, palette.mountainNear);
          mGrad.addColorStop(1, palette.mountainMid);
        }
        ctx.fillStyle = mGrad;
        ctx.fill();

        ctx.save();
        ctx.clip();
        ctx.fillStyle = 'rgba(255, 245, 214, 0.18)';
        ctx.beginPath();
        ctx.ellipse(
          m.x - m.width * 0.15,
          topY + m.height * 0.32,
          m.width * 0.22,
          m.height * 0.48,
          -0.3,
          0,
          Math.PI * 2
        );
        ctx.fill();

        const snowH = m.height * (time.season === 'Inverno' ? m.snowCap + 0.16 : m.snowCap);
        ctx.fillStyle = palette.snowCap;
        ctx.globalAlpha = layer === 0 ? 0.72 : 0.84;
        ctx.beginPath();
        ctx.ellipse(m.x, topY + snowH * 0.25, m.width * 0.16, snowH * 0.85, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    const foothillGrad = ctx.createLinearGradient(
      0,
      MOUNTAIN_BAND_Y - 12,
      0,
      MOUNTAIN_BAND_Y + 66
    );
    foothillGrad.addColorStop(0, 'rgba(236, 238, 222, 0.4)');
    foothillGrad.addColorStop(1, 'rgba(116, 152, 78, 0)');
    ctx.fillStyle = foothillGrad;
    ctx.fillRect(chunkX, MOUNTAIN_BAND_Y - 12, chunkW, 78);
  }

  // 6. Detalhes do chão do chunk: capim, florzinhas silvestres, cogumelos e vitórias-régias
  for (const prop of map.decor) {
    if (
      prop.kind === 'reed' ||
      prop.kind === 'rock' ||
      prop.kind === 'coastal_rock' ||
      prop.kind === 'frost_shrub' ||
      prop.kind === 'swamp_reeds' ||
      prop.kind === 'swamp_mushrooms' ||
      prop.kind === 'ruins_pillar' ||
      prop.kind === 'swamp_mud' ||
      prop.kind === 'ruins_flagstone' ||
      prop.kind === 'alpine_boulder'
    ) {
      continue;
    }
    if (
      prop.x < chunkX - 20 ||
      prop.x > chunkX + chunkW + 20 ||
      prop.y < chunkY - 20 ||
      prop.y > chunkY + chunkH + 20
    ) {
      continue;
    }
    ctx.save();
    ctx.translate(prop.x, prop.y);
    ctx.scale(prop.scale, prop.scale);

    if (prop.kind === 'tuft') {
      ctx.strokeStyle = time.season === 'Inverno' ? '#8CA096' : '#4D6D34';
      ctx.lineWidth = 1.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-4, 0);
      ctx.quadraticCurveTo(-6, -5, -8, -7.5);
      ctx.moveTo(0, 1);
      ctx.quadraticCurveTo(0, -6.5, 1, -9.5);
      ctx.moveTo(4, 0);
      ctx.quadraticCurveTo(6, -4.5, 8, -6.5);
      ctx.stroke();
    } else if (prop.kind === 'flower' && time.season !== 'Inverno') {
      ctx.fillStyle = '#4E7034';
      ctx.beginPath();
      ctx.ellipse(0, 1.5, 5.5, 2.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = prop.color;
      ctx.strokeStyle = 'rgba(59, 47, 36, 0.42)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(-2.6, -2, 2.3, 0, Math.PI * 2);
      ctx.arc(2.8, -1.1, 2, 0, Math.PI * 2);
      ctx.arc(0.3, -4.4, 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#F6D155';
      ctx.beginPath();
      ctx.arc(0.3, -4.4, 0.9, 0, Math.PI * 2);
      ctx.fill();
    } else if (prop.kind === 'mushroom' && time.season !== 'Inverno') {
      ctx.fillStyle = 'rgba(40, 32, 24, 0.2)';
      ctx.beginPath();
      ctx.ellipse(0, 2, 5.5, 2.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#F2E7CF';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(-2, -4, 4, 5.5, 1.5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = prop.color;
      ctx.beginPath();
      ctx.arc(0, -4, 5.2, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      if (prop.color === '#C84B3B') {
        ctx.fillStyle = '#FAF5E6';
        ctx.beginPath();
        ctx.arc(-1.8, -6.2, 1, 0, Math.PI * 2);
        ctx.arc(1.9, -5.6, 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (prop.kind === 'lily') {
      ctx.fillStyle = '#4F8242';
      ctx.strokeStyle = 'rgba(44, 68, 38, 0.55)';
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.arc(0, 0, 7.2, 0.25, Math.PI * 1.92);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      if (time.season !== 'Inverno') {
        ctx.fillStyle = '#F6D7DF';
        ctx.beginPath();
        ctx.arc(-1, -1, 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  ctx.restore();
}

const VILLAGE_PATH_BUILDING_KINDS = new Set<StructureKind>([
  'house',
  'water_well',
  'market_stall',
  'blacksmith_forge',
  'adventurer_guild',
  'herbalist_hut',
  'watchtower_wood',
  'memorial_gravestone',
  'memorial_family_tomb',
  'clan_banner',
]);

interface VillagePathSegment {
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  x2: number;
  y2: number;
}

let cachedVillagePathNetwork: { sig: string; segments: VillagePathSegment[] } = {
  sig: '',
  segments: [],
};

function getStructurePathAnchor(s: Structure): { x: number; y: number } {
  switch (s.kind) {
    case 'house': {
      const door = getHouseDoorPosition(s);
      return { x: door.x, y: door.y + 6 };
    }
    case 'adventurer_guild':
      return { x: s.x, y: s.y + 20 };
    case 'blacksmith_forge':
      return { x: s.x, y: s.y + 18 };
    case 'market_stall':
    case 'herbalist_hut':
      return { x: s.x, y: s.y + 16 };
    case 'watchtower_wood':
      return { x: s.x, y: s.y + 14 };
    case 'water_well':
    case 'memorial_family_tomb':
      return { x: s.x, y: s.y + 12 };
    case 'memorial_gravestone':
    case 'clan_banner':
    default:
      return { x: s.x, y: s.y + 10 };
  }
}

function buildVillagePathsSignature(world: WorldState): string {
  let sig = `${world.seed}|v${world.villages.length}|b${isBridgeActive(world.map.bridge) ? 1 : 0}|`;
  for (let i = 0; i < world.villages.length; i++) {
    const v = world.villages[i];
    sig += `${v.id}:${Math.round(v.centerX)},${Math.round(v.centerY)};`;
  }
  sig += '|';
  for (let i = 0; i < world.structures.length; i++) {
    const s = world.structures[i];
    if (s.kind === 'campfire' || VILLAGE_PATH_BUILDING_KINDS.has(s.kind)) {
      sig += `${s.id}:${s.kind === 'house' ? s.level : 0}:${Math.round(s.x)},${Math.round(s.y)},`;
    }
  }
  return sig;
}

function segmentCrossesWater(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  map: WorldState['map']
): boolean {
  for (let i = 1; i <= 3; i++) {
    const t = i / 4;
    if (isPointInWater(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, map, 10)) {
      return true;
    }
  }
  return false;
}

/**
 * Calcula e cacheia uma árvore geradora limpa (Prim) enraizada na fogueira central de cada vila,
 * conectando todos os edifícios colocados sem cruzamentos em grade e sem custo por frame.
 */
function getCachedVillagePathSegments(world: WorldState, sig: string): VillagePathSegment[] {
  if (cachedVillagePathNetwork.sig === sig) {
    return cachedVillagePathNetwork.segments;
  }

  const segments: VillagePathSegment[] = [];
  const { map, structures, villages } = world;
  const bridgeActive = isBridgeActive(map.bridge) && map.river.length >= 2;

  for (let vIdx = 0; vIdx < villages.length; vIdx++) {
    const village = villages[vIdx];
    const campfire = structures.find((s) => s.villageId === village.id && s.kind === 'campfire');
    const root = {
      id: campfire?.id ?? village.id,
      x: campfire ? campfire.x : village.centerX,
      y: campfire ? campfire.y : village.centerY,
      isRoot: true,
    };

    const buildingNodes: Array<{ id: string; x: number; y: number; isRoot: boolean }> = [];
    for (let i = 0; i < structures.length; i++) {
      const s = structures[i];
      if (s.villageId !== village.id || !VILLAGE_PATH_BUILDING_KINDS.has(s.kind)) continue;
      const anchor = getStructurePathAnchor(s);
      buildingNodes.push({ id: s.id, x: anchor.x, y: anchor.y, isRoot: false });
    }

    // Ordenação determinística por ID para estabilidade entre recomputações
    buildingNodes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    // Inclui a cabeceira da ponte do lado desta vila quando a ponte pertence à sua área
    if (bridgeActive && Math.hypot(map.bridge.x - village.centerX, map.bridge.y - village.centerY) <= 950) {
      const vSigned = getRiverSignedDistance(
        village.centerX,
        village.centerY,
        map.river,
        map.riverOrientation
      );
      const vSide = vSigned < 0 ? -1 : 1;
      const { ax, ay } = getBridgeCrossingAxis(map.bridge);
      buildingNodes.push({
        id: `__bridge_${village.id}`,
        x: map.bridge.x + vSide * ax * map.bridge.width * 0.48,
        y: map.bridge.y + vSide * ay * map.bridge.width * 0.48,
        isRoot: false,
      });
    }

    if (buildingNodes.length === 0) continue;

    const connected = [root];
    const remaining = buildingNodes;

    while (remaining.length > 0) {
      let bestConnIdx = 0;
      let bestRemIdx = 0;
      let bestScore = Infinity;

      for (let r = 0; r < remaining.length; r++) {
        const u = remaining[r];
        for (let c = 0; c < connected.length; c++) {
          const from = connected[c];
          const dist = Math.hypot(u.x - from.x, u.y - from.y);
          // Leve afinidade com a fogueira central para o anel interno, ramificando naturalmente nos externos
          let score = from.isRoot ? dist * 0.9 : dist;
          if (dist > 48 && segmentCrossesWater(from.x, from.y, u.x, u.y, map)) {
            score += 900;
          }
          if (score < bestScore) {
            bestScore = score;
            bestConnIdx = c;
            bestRemIdx = r;
          }
        }
      }

      const from = connected[bestConnIdx];
      const to = remaining.splice(bestRemIdx, 1)[0];
      connected.push(to);

      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const len = Math.hypot(dx, dy);
      if (len < 6) continue;

      // Curva orgânica bem sutil e determinística (sem traços rígidos em grade)
      const bowMag = len < 28 ? 0 : Math.min(18, Math.max(3.5, len * 0.065));
      const sign = ((Math.round(from.x + to.y) & 1) === 0 ? 1 : -1);
      const nx = -dy / len;
      const ny = dx / len;
      const cx = (from.x + to.x) * 0.5 + nx * bowMag * sign;
      const cy = (from.y + to.y) * 0.5 + ny * bowMag * sign;

      segments.push({ x1: from.x, y1: from.y, cx, cy, x2: to.x, y2: to.y });
    }
  }

  cachedVillagePathNetwork = { sig, segments };
  return segments;
}

/**
 * Desenha todos os segmentos de caminho visíveis no chunk em 2 passadas em lote único:
 * elimina nós escuros de sobreposição nas junções, dispensa bordas duras e mantém 60 FPS no mobile.
 */
function drawVillagePathsInChunk(
  ctx: CanvasRenderingContext2D,
  segments: VillagePathSegment[],
  palette: SeasonTerrainPalette,
  chunkX: number,
  chunkY: number,
  chunkW: number,
  chunkH: number
): void {
  const pad = 40;
  const visible: VillagePathSegment[] = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const minX = Math.min(seg.x1, seg.cx, seg.x2) - pad;
    const maxX = Math.max(seg.x1, seg.cx, seg.x2) + pad;
    const minY = Math.min(seg.y1, seg.cy, seg.y2) - pad;
    const maxY = Math.max(seg.y1, seg.cy, seg.y2) + pad;
    if (
      maxX >= chunkX &&
      minX <= chunkX + chunkW &&
      maxY >= chunkY &&
      minY <= chunkY + chunkH
    ) {
      visible.push(seg);
    }
  }
  if (visible.length === 0) return;

  const traceBatch = () => {
    ctx.beginPath();
    for (let i = 0; i < visible.length; i++) {
      const seg = visible[i];
      ctx.moveTo(seg.x1, seg.y1);
      ctx.quadraticCurveTo(seg.cx, seg.cy, seg.x2, seg.y2);
    }
  };

  ctx.save();
  ctx.beginPath();
  ctx.rect(chunkX, chunkY, chunkW, chunkH);
  ctx.clip();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Halo difuso bem suave para fundir na grama (sem borda dura de 1px, sem ctx.filter/shadowBlur)
  ctx.strokeStyle = hexToRgba(palette.dirtEdge, 0.14);
  ctx.lineWidth = 22;
  traceBatch();
  ctx.stroke();

  // Leito contínuo quente ocre/areia (~17px, opacidade efetiva combinada ~0.48)
  ctx.strokeStyle = hexToRgba(palette.dirtPlaza, 0.40);
  ctx.lineWidth = 17;
  traceBatch();
  ctx.stroke();

  ctx.restore();
}

function drawTradeRoadInChunk(
  ctx: CanvasRenderingContext2D,
  map: WorldState['map'],
  palette: SeasonTerrainPalette,
  chunkX: number,
  chunkY: number,
  chunkW: number,
  chunkH: number
): void {
  const pts = map.tradeRoad;
  if (!pts || pts.length < 2) return;

  const pad = 52;
  let touchesChunk = false;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const minX = Math.min(a.x, b.x) - pad;
    const maxX = Math.max(a.x, b.x) + pad;
    const minY = Math.min(a.y, b.y) - pad;
    const maxY = Math.max(a.y, b.y) + pad;
    if (
      maxX >= chunkX &&
      minX <= chunkX + chunkW &&
      maxY >= chunkY &&
      minY <= chunkY + chunkH
    ) {
      touchesChunk = true;
      break;
    }
  }
  if (!touchesChunk) return;

  const traceSmoothRoad = (offsetDist = 0) => {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)];
      const curr = pts[i];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      let ox = 0;
      let oy = 0;
      if (offsetDist !== 0) {
        const tx = next.x - prev.x;
        const ty = next.y - prev.y;
        const tLen = Math.hypot(tx, ty) || 1;
        ox = (-ty / tLen) * offsetDist;
        oy = (tx / tLen) * offsetDist;
      }
      const px = curr.x + ox;
      const py = curr.y + oy;
      if (i === 0) {
        ctx.moveTo(px, py);
      } else {
        const prevP = pts[i - 1];
        const prevPrev = pts[Math.max(0, i - 2)];
        let pox = 0;
        let poy = 0;
        if (offsetDist !== 0) {
          const ptx = curr.x - prevPrev.x;
          const pty = curr.y - prevPrev.y;
          const ptLen = Math.hypot(ptx, pty) || 1;
          pox = (-pty / ptLen) * offsetDist;
          poy = (ptx / ptLen) * offsetDist;
        }
        const mx = (prevP.x + pox + px) * 0.5;
        const my = (prevP.y + poy + py) * 0.5;
        ctx.quadraticCurveTo(prevP.x + pox, prevP.y + poy, mx, my);
        if (i === pts.length - 1) {
          ctx.lineTo(px, py);
        }
      }
    }
  };

  ctx.save();
  ctx.beginPath();
  ctx.rect(chunkX, chunkY, chunkW, chunkH);
  ctx.clip();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Mesmo estilo limpo e suave dos caminhos da vila (sem borda dura de 1px, sem ctx.filter/shadowBlur)
  ctx.strokeStyle = hexToRgba(palette.dirtEdge, 0.14);
  ctx.lineWidth = 24;
  traceSmoothRoad(0);
  ctx.stroke();

  // Leito contínuo ocre/areia (~19px, opacidade efetiva combinada ~0.50)
  ctx.strokeStyle = hexToRgba(palette.dirtPlaza, 0.42);
  ctx.lineWidth = 19;
  traceSmoothRoad(0);
  ctx.stroke();

  // Dois sulcos bem sutis de rodas de carroça
  ctx.strokeStyle = 'rgba(98, 76, 52, 0.14)';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([14, 10]);
  traceSmoothRoad(-4.5);
  ctx.stroke();
  traceSmoothRoad(4.5);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.restore();
}

function traceOrganicLakePath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  rotation: number
): void {
  const steps = 36;
  const cosR = Math.cos(rotation);
  const sinR = Math.sin(rotation);
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const wobble = 1 + Math.sin(a * 3 + 0.5) * 0.08 + Math.cos(a * 5) * 0.04;
    const lx = Math.cos(a) * rx * wobble;
    const ly = Math.sin(a) * ry * wobble;
    const px = x + lx * cosR - ly * sinR;
    const py = y + lx * sinR + ly * cosR;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawOrganicLake(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  rotation: number,
  fillStyle: string | CanvasPattern
): void {
  ctx.beginPath();
  traceOrganicLakePath(ctx, x, y, rx, ry, rotation);
  ctx.fillStyle = fillStyle;
  ctx.fill();
}

function drawRiverRibbon(
  ctx: CanvasRenderingContext2D,
  river: WorldState['map']['river'],
  widthDelta: number,
  fillStyle: string | CanvasPattern,
  seed = 1,
  phaseShift = 0,
  riverSpan = 4800
): void {
  if (river.length < 2) return;
  const samples = Math.max(112, Math.round((riverSpan / 4800) * 112));
  const seedPhase = ((seed % 97) / 97) * Math.PI * 2 + phaseShift;

  const leftPts: Array<{ x: number; y: number }> = [];
  const rightPts: Array<{ x: number; y: number }> = [];

  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const s = sampleRiverAtT(t, river);
    const param = t * riverSpan;
    // Ondulação independente para margem esquerda e direita ao longo da normal do rio
    const leftNoise =
      Math.sin(param * 0.036 + seedPhase) * 5.2 +
      Math.cos(param * 0.017 - seedPhase * 0.6) * 3.1 +
      Math.sin(param * 0.078 + 1.2) * 1.6;
    const rightNoise =
      Math.cos(param * 0.031 - seedPhase * 0.8) * 5.4 +
      Math.sin(param * 0.021 + seedPhase * 0.5) * 2.9 +
      Math.cos(param * 0.071 - 0.7) * 1.5;

    const halfL = Math.max(8, s.width * 0.5 + widthDelta * 0.5 + leftNoise);
    const halfR = Math.max(8, s.width * 0.5 + widthDelta * 0.5 + rightNoise);
    leftPts.push({ x: s.x - s.nx * halfL, y: s.y - s.ny * halfL });
    rightPts.push({ x: s.x + s.nx * halfR, y: s.y + s.ny * halfR });
  }

  ctx.beginPath();
  ctx.moveTo(leftPts[0].x, leftPts[0].y);
  for (let i = 1; i < leftPts.length; i++) {
    ctx.lineTo(leftPts[i].x, leftPts[i].y);
  }
  for (let i = rightPts.length - 1; i >= 0; i--) {
    ctx.lineTo(rightPts[i].x, rightPts[i].y);
  }
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
}

/**
 * Desenha uma única vez no canvas offscreen do terreno seixos arredondados, manchas de musgo
 * e tufinhos de capim acompanhando a linha natural das margens do rio e dos lagos.
 */
function paintRiverBankDetails(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  palette: SeasonTerrainPalette,
  chunkX = 0,
  chunkY = 0,
  chunkW = world.map.width,
  chunkH = world.map.height
): void {
  const { map, time } = world;
  let s = (world.seed ^ 0x7c41b5) >>> 0;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  ctx.save();
  const pebbleColors =
    time.season === 'Inverno'
      ? ['#A6AEA8', '#8F9A96', '#C2C9C4']
      : ['#9C8F79', '#B3A48B', '#7F735F', '#8E836D'];
  const tuftColor =
    time.season === 'Inverno'
      ? 'rgba(130, 148, 142, 0.72)'
      : time.season === 'Outono'
        ? 'rgba(128, 110, 56, 0.72)'
        : 'rgba(66, 98, 44, 0.72)';

  const hasBridge = isBridgeActive(map.bridge);
  const drawBankAccent = (bx: number, by: number, outX: number, outY: number) => {
    if (by < MOUNTAIN_BAND_Y + 24 || by > map.height - 28) return;
    if (bx < chunkX - 35 || bx > chunkX + chunkW + 35 || by < chunkY - 35 || by > chunkY + chunkH + 35) return;
    if (hasBridge && Math.hypot(bx - map.bridge.x, by - map.bridge.y) < map.bridge.width * 0.56) return;

    // 1. Seixos arredondados perto da linha d'água (orientados pela normal externa)
    const pebbleCount = 1 + Math.floor(next() * 3);
    for (let k = 0; k < pebbleCount; k++) {
      const outDist = 2 + next() * 9;
      const tangJitter = (next() - 0.5) * 10;
      const px = bx + outX * outDist - outY * tangJitter;
      const py = by + outY * outDist + outX * tangJitter;
      const rx = 2.1 + next() * 3.1;
      const ry = 1.4 + next() * 1.9;
      const rot = (next() - 0.5) * 0.9;
      ctx.fillStyle = pebbleColors[Math.floor(next() * pebbleColors.length)];
      ctx.strokeStyle = 'rgba(59, 47, 36, 0.45)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Brilho leve no topo do seixo
      ctx.fillStyle = 'rgba(248, 240, 222, 0.32)';
      ctx.beginPath();
      ctx.ellipse(px - rx * 0.22, py - ry * 0.25, rx * 0.42, ry * 0.32, rot, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Tufo ribeirinho na transição entre areia e grama (apenas em terra seca, nunca na água)
    if (next() < 0.68) {
      const tuftOut = 12 + next() * 11;
      const tuftTang = (next() - 0.5) * 8;
      const tx = bx + outX * tuftOut - outY * tuftTang;
      const ty = by + outY * tuftOut + outX * tuftTang;
      if (!isPointInWater(tx, ty, map, 2)) {
        ctx.strokeStyle = tuftColor;
        ctx.lineWidth = 1.45;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tx - 2.5, ty);
        ctx.quadraticCurveTo(tx - 4, ty - 5, tx - 5.5, ty - 7.5);
        ctx.moveTo(tx, ty + 0.5);
        ctx.quadraticCurveTo(tx + 0.5, ty - 5.5, tx + 1.2, ty - 8.5);
        ctx.moveTo(tx + 2.8, ty);
        ctx.quadraticCurveTo(tx + 4.4, ty - 4.5, tx + 6, ty - 6.8);
        ctx.stroke();
      }
    }
  };

  if (map.river.length >= 2) {
    const steps = 54;
    for (let i = 0; i <= steps; i++) {
      const t = Math.max(0.01, Math.min(0.99, i / steps + (next() - 0.5) * 0.009));
      const sample = sampleRiverAtT(t, map.river);
      const half = sample.width * 0.5 + 8;
      if (next() < 0.72) {
        drawBankAccent(
          sample.x - sample.nx * half,
          sample.y - sample.ny * half,
          -sample.nx,
          -sample.ny
        );
      }
      if (next() < 0.72) {
        drawBankAccent(
          sample.x + sample.nx * half,
          sample.y + sample.ny * half,
          sample.nx,
          sample.ny
        );
      }
    }
  }

  for (const lk of map.lakes) {
    const spots = 14;
    const cosR = Math.cos(lk.rotation);
    const sinR = Math.sin(lk.rotation);
    for (let i = 0; i < spots; i++) {
      const a = (i / spots) * Math.PI * 2 + (next() - 0.5) * 0.25;
      const wobble = 1 + Math.sin(a * 3 + 0.5) * 0.08 + Math.cos(a * 5) * 0.04;
      const lx = Math.cos(a) * (lk.rx + 16) * wobble;
      const ly = Math.sin(a) * (lk.ry + 13) * wobble;
      const bx = lk.x + lx * cosR - ly * sinR;
      const by = lk.y + lx * sinR + ly * cosR;
      const outLen = Math.hypot(bx - lk.x, by - lk.y) || 1;
      drawBankAccent(bx, by, (bx - lk.x) / outLen, (by - lk.y) / outLen);
    }
  }

  // Leve filete de espuma/borda de água junto às margens para leitura clara
  if (map.river.length >= 2) {
    ctx.strokeStyle = `${palette.bankSand}88`;
    ctx.lineWidth = 1.6;
  }

  ctx.restore();
}

export interface WaterRippleAnchor {
  x: number;
  y: number;
  scale?: number;
}

const MAX_VISIBLE_WATER_FOAM = 12;
const MAX_VISIBLE_WATER_RIPPLES = 8;

let cachedStaticWaterSource: CanvasImageSource | null = null;
let cachedStaticWaterPattern: CanvasPattern | null = null;
const alphaWaterStripCache = new WeakMap<CanvasImageSource, HTMLCanvasElement>();

/**
 * Cria o CanvasPattern de `water_base_tile.webp` UMA única vez em cache global
 * (nunca dentro do loop rAF) para pré-assar a textura de água nos chunks offscreen.
 */
function getStaticWaterBasePattern(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceWidth: number
): CanvasPattern | null {
  if (cachedStaticWaterSource === source && cachedStaticWaterPattern) {
    return cachedStaticWaterPattern;
  }
  const pattern = ctx.createPattern(source, 'repeat');
  if (!pattern) return null;
  if (typeof DOMMatrix !== 'undefined' && typeof pattern.setTransform === 'function') {
    const scale = 230 / Math.max(1, sourceWidth);
    const m = new DOMMatrix();
    m.a = scale;
    m.d = scale;
    pattern.setTransform(m);
  }
  cachedStaticWaterSource = source;
  cachedStaticWaterPattern = pattern;
  return pattern;
}

/**
 * Converte tiras em fundo preto (`water_foam_strip`, `water_ripple_strip`) UMA única vez
 * em canvas offscreen com canal alpha real, eliminando `globalCompositeOperation = 'screen'`
 * do loop de 60 FPS no mobile (evita blend-barrier / readback em GPUs móveis).
 */
function getAlphaPrebakedStrip(
  source: CanvasImageSource,
  width: number,
  height: number
): CanvasImageSource {
  if (typeof document === 'undefined' || width <= 0 || height <= 0) return source;
  const cached = alphaWaterStripCache.get(source);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const sctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!sctx) return source;

  sctx.drawImage(source, 0, 0, width, height);
  try {
    const img = sctx.getImageData(0, 0, width, height);
    const data = img.data;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      if (maxC <= 14) {
        data[i + 3] = 0;
      } else {
        const a = maxC >= 220 ? 255 : Math.round(((maxC - 14) / 206) * 255);
        data[i + 3] = a;
        // Des-pré-multiplica suavemente para manter o branco/ciano luminoso sem borda cinza
        const inv = 255 / maxC;
        data[i] = Math.min(255, Math.round(r * inv));
        data[i + 1] = Math.min(255, Math.round(g * inv));
        data[i + 2] = Math.min(255, Math.round(b * inv));
      }
    }
    sctx.putImageData(img, 0, 0);
    // Copia para um canvas final sem willReadFrequently para permanecer acelerado na GPU
    const gpuCanvas = document.createElement('canvas');
    gpuCanvas.width = width;
    gpuCanvas.height = height;
    const gctx = gpuCanvas.getContext('2d');
    if (gctx) {
      gctx.drawImage(canvas, 0, 0);
      canvas.width = 0;
      canvas.height = 0;
      alphaWaterStripCache.set(source, gpuCanvas);
      return gpuCanvas;
    }
    alphaWaterStripCache.set(source, canvas);
    return canvas;
  } catch {
    return source;
  }
}

/**
 * Camadas animadas leves de água sobre o chunk pré-assado com `water_base_tile`:
 * - Zero `ctx.clip()` por frame, zero `globalCompositeOperation = 'screen'`, zero alocações.
 * - Limite rígido de sprites visíveis simultâneos (máx. 12 espumas + máx. 8 anéis) apenas no viewport.
 */
function drawLiveWaterLayers(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  animTime: number,
  viewLeft: number,
  viewTop: number,
  viewRight: number,
  viewBottom: number,
  extraWaterRipples?: readonly WaterRippleAnchor[],
  extraRippleCount = 0
): void {
  const { map } = world;
  const hasRiver = map.river.length >= 2;
  const lakes = map.lakes;
  const hasLakes = lakes.length > 0;
  const activeExtraCount = extraWaterRipples ? extraRippleCount : 0;
  if (!hasRiver && !hasLakes && activeExtraCount === 0) {
    return;
  }

  const waterBase = getLoadedSprite('water_base_tile');
  const waterFoam = getLoadedSprite('water_foam_strip');
  const waterRipple = getLoadedSprite('water_ripple_strip');

  // Margem justa ao viewport real da câmera (evita desenhar água fora da tela no mobile)
  const cullLeft = viewLeft + 120;
  const cullRight = viewRight - 120;
  const cullTop = viewTop + 140;
  const cullBottom = viewBottom - 140;
  const minX = cullLeft < cullRight ? cullLeft : viewLeft;
  const maxX = cullLeft < cullRight ? cullRight : viewRight;
  const minY = cullTop < cullBottom ? cullTop : viewTop;
  const maxY = cullTop < cullBottom ? cullBottom : viewBottom;

  const prevAlpha = ctx.globalAlpha;

  // Camada 2 (animada): Espuma branca nas margens com alpha pré-assado (source-over, máx. 12/frame)
  if (waterFoam && (hasRiver || hasLakes)) {
    const foamSource = getAlphaPrebakedStrip(waterFoam.source, waterFoam.width, waterFoam.height);
    const frameW = waterFoam.width / 4;
    const frameH = waterFoam.height;
    const bridge = map.bridge;
    const bridgeActive = isBridgeActive(bridge);
    const riverSpan = map.riverOrientation === 'horizontal' ? map.width : map.height;
    let drawnFoam = 0;

    if (hasRiver) {
      const foamSamples = Math.max(20, Math.min(36, Math.round(riverSpan / 160)));
      for (let i = 0; i < foamSamples && drawnFoam < MAX_VISIBLE_WATER_FOAM; i++) {
        const t = (i + 0.5) / foamSamples;
        const s = sampleRiverAtT(t, map.river);
        if (s.x < minX - 40 || s.x > maxX + 40 || s.y < minY - 40 || s.y > maxY + 40) {
          continue;
        }
        if (bridgeActive && bridge) {
          const bdx = s.x - bridge.x;
          const bdy = s.y - bridge.y;
          if (bdx * bdx + bdy * bdy < 58 * 58) continue;
        }
        const halfW = Math.max(10, s.width * 0.5 + 1);
        const tangentAngle = Math.atan2(s.ty, s.tx);
        for (let side = -1; side <= 1 && drawnFoam < MAX_VISIBLE_WATER_FOAM; side += 2) {
          const fx = s.x + s.nx * halfW * side;
          const fy = s.y + s.ny * halfW * side;
          const frameIdx = Math.floor(animTime * 4.2 + i * 0.7 + (side > 0 ? 1.5 : 0)) & 3;
          const drawW = 54;
          const drawH = drawW * (frameH / Math.max(1, frameW));
          const rot = tangentAngle + (side < 0 ? Math.PI : 0);
          ctx.globalAlpha = prevAlpha * (0.58 + 0.14 * Math.sin(animTime * 2.1 + i + side));
          ctx.translate(fx, fy);
          ctx.rotate(rot);
          ctx.drawImage(
            foamSource,
            frameIdx * frameW,
            0,
            frameW,
            frameH,
            -drawW * 0.5,
            -drawH * 0.5,
            drawW,
            drawH
          );
          ctx.rotate(-rot);
          ctx.translate(-fx, -fy);
          drawnFoam += 1;
        }
      }
    }

    for (let l = 0; l < lakes.length && drawnFoam < MAX_VISIBLE_WATER_FOAM; l++) {
      const lk = lakes[l];
      if (
        lk.x + lk.rx + 28 < minX ||
        lk.x - lk.rx - 28 > maxX ||
        lk.y + lk.ry + 28 < minY ||
        lk.y - lk.ry - 28 > maxY
      ) {
        continue;
      }
      const cosR = Math.cos(lk.rotation);
      const sinR = Math.sin(lk.rotation);
      const count = Math.max(6, Math.min(10, Math.round((lk.rx + lk.ry) / 48)));
      for (let i = 0; i < count && drawnFoam < MAX_VISIBLE_WATER_FOAM; i++) {
        const a = (i / count) * Math.PI * 2;
        const wobble = 1 + Math.sin(a * 3 + 0.5) * 0.08 + Math.cos(a * 5) * 0.04;
        const lx = Math.cos(a) * (lk.rx + 2) * wobble;
        const ly = Math.sin(a) * (lk.ry + 2) * wobble;
        const fx = lk.x + lx * cosR - ly * sinR;
        const fy = lk.y + lx * sinR + ly * cosR;
        if (fx < minX - 32 || fx > maxX + 32 || fy < minY - 32 || fy > maxY + 32) {
          continue;
        }
        const tx = -Math.sin(a) * lk.rx;
        const ty = Math.cos(a) * lk.ry;
        const wtx = tx * cosR - ty * sinR;
        const wty = tx * sinR + ty * cosR;
        const rot = Math.atan2(wty, wtx);
        const frameIdx = Math.floor(animTime * 4.0 + i * 0.65 + l * 1.3) & 3;
        const drawW = 48;
        const drawH = drawW * (frameH / Math.max(1, frameW));
        ctx.globalAlpha = prevAlpha * (0.6 + 0.14 * Math.sin(animTime * 1.9 + i * 0.9 + l));
        ctx.translate(fx, fy);
        ctx.rotate(rot);
        ctx.drawImage(
          foamSource,
          frameIdx * frameW,
          0,
          frameW,
          frameH,
          -drawW * 0.5,
          -drawH * 0.5,
          drawW,
          drawH
        );
        ctx.rotate(-rot);
        ctx.translate(-fx, -fy);
        drawnFoam += 1;
      }
    }
  }

  // Camada 3 (animada): Anéis de ondulação com alpha pré-assado (source-over, zero save/restore, máx. 8/frame)
  if (waterRipple) {
    const rippleSource = getAlphaPrebakedStrip(
      waterRipple.source,
      waterRipple.width,
      waterRipple.height
    );
    const frameW = waterRipple.width / 4;
    const frameH = waterRipple.height;
    let drawnRipples = 0;

    if (extraWaterRipples && activeExtraCount > 0) {
      for (let i = 0; i < activeExtraCount && drawnRipples < MAX_VISIBLE_WATER_RIPPLES; i++) {
        const anchor = extraWaterRipples[i];
        if (
          anchor.x < minX - 44 ||
          anchor.x > maxX + 44 ||
          anchor.y < minY - 44 ||
          anchor.y > maxY + 44
        ) {
          continue;
        }
        const scale = anchor.scale ?? 1;
        const phase = (animTime * 0.8 + i * 0.41) % 1;
        const frameIdx = Math.min(3, Math.floor(phase * 4));
        const size = (42 + phase * 16) * scale;
        ctx.globalAlpha = prevAlpha * Math.sin(phase * Math.PI) * 0.68;
        ctx.drawImage(
          rippleSource,
          frameIdx * frameW,
          0,
          frameW,
          frameH,
          anchor.x - size * 0.5,
          anchor.y - size * 0.32,
          size,
          size * 0.64
        );
        drawnRipples += 1;
      }
    }

    if (hasRiver && drawnRipples < MAX_VISIBLE_WATER_RIPPLES) {
      for (let i = 0; i < 12 && drawnRipples < MAX_VISIBLE_WATER_RIPPLES; i++) {
        const t = (((i / 12) + animTime * 0.0036) % 1 + 1) % 1;
        const s = sampleRiverAtT(t, map.river);
        const lane = Math.sin(i * 2.3) * s.width * 0.22;
        const rx = s.x + s.nx * lane;
        const ry = s.y + s.ny * lane;
        if (rx < minX - 36 || rx > maxX + 36 || ry < minY - 36 || ry > maxY + 36) {
          continue;
        }
        const phase = (animTime * 0.68 + i * 0.37) % 1;
        const frameIdx = Math.min(3, Math.floor(phase * 4));
        const size = (30 + phase * 14) * (0.88 + (i % 3) * 0.1);
        ctx.globalAlpha = prevAlpha * Math.sin(phase * Math.PI) * 0.56;
        ctx.drawImage(
          rippleSource,
          frameIdx * frameW,
          0,
          frameW,
          frameH,
          rx - size * 0.5,
          ry - size * 0.32,
          size,
          size * 0.64
        );
        drawnRipples += 1;
      }
    }

    for (let l = 0; l < lakes.length && drawnRipples < MAX_VISIBLE_WATER_RIPPLES; l++) {
      const lk = lakes[l];
      if (lk.x + lk.rx < minX || lk.x - lk.rx > maxX || lk.y + lk.ry < minY || lk.y - lk.ry > maxY) {
        continue;
      }
      const rippleCount = Math.max(2, Math.min(4, Math.round((lk.rx + lk.ry) / 110)));
      for (let i = 0; i < rippleCount && drawnRipples < MAX_VISIBLE_WATER_RIPPLES; i++) {
        const rx = lk.x + Math.sin(i * 2.1 + l * 1.7) * lk.rx * 0.44;
        const ry = lk.y + Math.cos(i * 1.9 + l * 1.3) * lk.ry * 0.4;
        if (rx < minX - 36 || rx > maxX + 36 || ry < minY - 36 || ry > maxY + 36) {
          continue;
        }
        const phase = (animTime * 0.58 + i * 0.29 + l * 0.19) % 1;
        const frameIdx = Math.min(3, Math.floor(phase * 4));
        const size = 34 + phase * 16;
        ctx.globalAlpha = prevAlpha * Math.sin(phase * Math.PI) * 0.6;
        ctx.drawImage(
          rippleSource,
          frameIdx * frameW,
          0,
          frameW,
          frameH,
          rx - size * 0.5,
          ry - size * 0.32,
          size,
          size * 0.64
        );
        drawnRipples += 1;
      }
    }
  }

  ctx.globalAlpha = prevAlpha;

  // Fallback vetorial leve somente se a textura base ou os anéis ainda não carregaram
  if (!waterBase || !waterRipple) {
    ctx.save();
    ctx.lineCap = 'round';
    if (hasRiver) {
      for (let i = 0; i < 16; i++) {
        const t = (((i / 16) + animTime * 0.0048) % 1 + 1) % 1;
        const sample = sampleRiverAtT(t, map.river);
        const laneOffset = Math.sin(i * 2.7) * (sample.width * 0.24);
        const sx = sample.x + sample.nx * laneOffset;
        const sy = sample.y + sample.ny * laneOffset;
        if (sx < minX - 24 || sx > maxX + 24 || sy < minY - 24 || sy > maxY + 24) {
          continue;
        }
        const shimmerAlpha = 0.24 + 0.16 * Math.sin(animTime * 2.5 + i * 1.4);
        ctx.strokeStyle = `rgba(238, 250, 255, ${shimmerAlpha.toFixed(3)})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(sx - sample.tx * 7 - sample.nx * 2, sy - sample.ty * 7 - sample.ny * 2);
        ctx.quadraticCurveTo(
          sx + sample.nx * 3.5,
          sy + sample.ny * 3.5,
          sx + sample.tx * 8 - sample.nx * 1.5,
          sy + sample.ty * 8 - sample.ny * 1.5
        );
        ctx.stroke();
      }
    }

    for (let l = 0; l < lakes.length; l++) {
      const lk = lakes[l];
      if (lk.x + lk.rx < minX || lk.x - lk.rx > maxX || lk.y + lk.ry < minY || lk.y - lk.ry > maxY) {
        continue;
      }
      for (let i = 0; i < 3; i++) {
        const rx = lk.x + Math.sin(i * 2.1 + l) * lk.rx * 0.45;
        const ry = lk.y + Math.cos(i * 1.9 + l) * lk.ry * 0.42;
        const alpha = 0.2 + 0.16 * Math.sin(animTime * 2.1 + i + l);
        ctx.strokeStyle = `rgba(238, 250, 255, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(rx - 10, ry);
        ctx.quadraticCurveTo(rx, ry - 2.5, rx + 10, ry);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

export function drawTerrain(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  cache: TerrainCache,
  animTime: number,
  viewBounds?: { left: number; top: number; right: number; bottom: number },
  softwareMode = false,
  preFilteredReeds?: WorldState['map']['decor'],
  extraWaterRipples?: readonly WaterRippleAnchor[],
  extraRippleCount?: number
): void {
  const pathsSig = buildVillagePathsSignature(world);
  const showPaths = world.showOrganicTrails !== false ? 1 : 0;
  let biomeSig = '';
  if (world.map.chunks) {
    for (let i = 0; i < world.map.chunks.length; i++) {
      if (i > 0) biomeSig += ',';
      biomeSig += world.map.chunks[i].theme;
    }
  }
  const riverSig = `${world.map.riverOrientation ?? 'vertical'}_${isBridgeActive(world.map.bridge) ? 1 : 0}`;
  const key = `${world.seed}_${world.map.archetype}_${riverSig}_${world.time.season}_${showPaths}_${pathsSig}_${biomeSig}`;
  if (cache.key !== key) {
    cache.chunks.forEach((tile) => {
      tile.canvas.width = 0;
      tile.canvas.height = 0;
      tile.key = '';
    });
    cache.chunks.clear();
    cache.key = key;
  }

  const chunkW = Math.min(CHUNK_WIDTH, world.map.width);
  const chunkH = Math.min(CHUNK_HEIGHT, world.map.height);
  const maxColIdx = Math.max(0, Math.ceil(world.map.width / chunkW) - 1);
  const maxRowIdx = Math.max(0, Math.ceil(world.map.height / chunkH) - 1);

  const viewLeft = viewBounds ? viewBounds.left : 0;
  const viewRight = viewBounds ? viewBounds.right : world.map.width;
  const viewTop = viewBounds ? viewBounds.top : 0;
  const viewBottom = viewBounds ? viewBounds.bottom : world.map.height;

  const minCol = Math.max(0, Math.min(maxColIdx, Math.floor(viewLeft / chunkW)));
  const maxCol = Math.max(0, Math.min(maxColIdx, Math.floor(viewRight / chunkW)));
  const minRow = Math.max(0, Math.min(maxRowIdx, Math.floor(viewTop / chunkH)));
  const maxRow = Math.max(0, Math.min(maxRowIdx, Math.floor(viewBottom / chunkH)));

  for (let r = minRow; r <= maxRow; r++) {
    for (let c = minCol; c <= maxCol; c++) {
      const chunkId = `${c}_${r}`;
      let tile = cache.chunks.get(chunkId);
      if (tile) {
        // Atualiza ordem LRU do chunk atualmente visível
        cache.chunks.delete(chunkId);
        cache.chunks.set(chunkId, tile);
      } else {
        tile = { canvas: document.createElement('canvas'), key: '' };
        cache.chunks.set(chunkId, tile);
      }
      const chunkKey = `${key}_tx${getChunkTextureSignature(world, c, r)}`;
      if (tile.key !== chunkKey || tile.canvas.width !== chunkW || tile.canvas.height !== chunkH) {
        buildChunkTerrain(tile, world, c, r, softwareMode);
        tile.key = chunkKey;
      }
      ctx.drawImage(tile.canvas, c * chunkW, r * chunkH);
    }
  }

  // Evicção LRU para manter no máximo 4 chunks em memória VRAM no mobile (~60 MB max)
  if (cache.chunks.size > MAX_CACHED_TERRAIN_CHUNKS) {
    for (const [candidateId, candidateTile] of cache.chunks) {
      if (cache.chunks.size <= MAX_CACHED_TERRAIN_CHUNKS) break;
      const sep = candidateId.indexOf('_');
      const cc = Number(candidateId.slice(0, sep));
      const rr = Number(candidateId.slice(sep + 1));
      const isVisible = cc >= minCol && cc <= maxCol && rr >= minRow && rr <= maxRow;
      if (isVisible) continue;
      candidateTile.canvas.width = 0;
      candidateTile.canvas.height = 0;
      cache.chunks.delete(candidateId);
    }
  }

  // Água viva otimizada (textura base já assada no chunk + espuma e anéis com alpha pré-assado e cap no viewport)
  drawLiveWaterLayers(
    ctx,
    world,
    animTime,
    viewLeft,
    viewTop,
    viewRight,
    viewBottom,
    extraWaterRipples,
    extraRippleCount ?? extraWaterRipples?.length ?? 0
  );

  // Juncos nas margens balançando ao vento (culled por viewport)
  ctx.save();
  const reedList = preFilteredReeds ?? world.map.decor;
  for (let i = 0; i < reedList.length; i++) {
    const prop = reedList[i];
    if (prop.kind !== 'reed') continue;
    if (
      viewBounds &&
      (prop.x < viewBounds.left - 25 ||
        prop.x > viewBounds.right + 25 ||
        prop.y < viewBounds.top - 25 ||
        prop.y > viewBounds.bottom + 25)
    ) {
      continue;
    }
    const sway = Math.sin(animTime * 2.1 + prop.x * 0.03) * 2.2;
    ctx.strokeStyle = world.time.season === 'Outono' ? '#9B8548' : '#4A7238';
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(prop.x - 3, prop.y);
    ctx.quadraticCurveTo(
      prop.x - 3 + sway,
      prop.y - 7,
      prop.x - 4 + sway * 1.3,
      prop.y - 13 * prop.scale
    );
    ctx.moveTo(prop.x + 2, prop.y + 1);
    ctx.quadraticCurveTo(
      prop.x + 3 + sway,
      prop.y - 8,
      prop.x + 4 + sway * 1.2,
      prop.y - 15 * prop.scale
    );
    ctx.stroke();
  }
  ctx.restore();

  // Ponte de pedra em arco sobre o rio (culled por viewport; oculta em bacias sem rio)
  if (isBridgeActive(world.map.bridge)) {
    const bridgeReach = Math.max(world.map.bridge.width, world.map.bridge.height) + 60;
    if (
      !viewBounds ||
      (world.map.bridge.x + bridgeReach >= viewBounds.left &&
        world.map.bridge.x - bridgeReach <= viewBounds.right &&
        world.map.bridge.y + bridgeReach >= viewBounds.top &&
        world.map.bridge.y - bridgeReach <= viewBounds.bottom)
    ) {
      drawStoneArchBridge(ctx, world, animTime);
    }
  }

  // Fronteira territorial discreta por chunk 3×3 (Fase 5A — zero ctx.filter/shadowBlur)
  drawTerritorialBorders(ctx, world, viewBounds);
}

interface TerritorialBorderCacheEntry {
  chunksSnapshot: string[];
  /** Segmentos externos pré-calculados em grupos de 4: [x0, y0, x1, y1, ...] */
  edges: number[];
}

const territorialBorderCacheByVillage = new Map<string, TerritorialBorderCacheEntry>();

export function clearTerritorialBorderCache(): void {
  territorialBorderCacheByVillage.clear();
}

function getCachedTerritorialBorderEdges(villageId: string, chunks: string[]): number[] {
  const existing = territorialBorderCacheByVillage.get(villageId);
  if (existing && existing.chunksSnapshot.length === chunks.length) {
    let same = true;
    for (let i = 0; i < chunks.length; i++) {
      if (existing.chunksSnapshot[i] !== chunks[i]) {
        same = false;
        break;
      }
    }
    if (same) {
      return existing.edges;
    }
  }

  const owned = new Set(chunks);
  const edges: number[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const parts = chunks[i].split(',');
    if (parts.length !== 2) continue;
    const col = Number(parts[0]);
    const row = Number(parts[1]);
    if (!Number.isFinite(col) || !Number.isFinite(row)) continue;

    const x0 = col * CHUNK_WIDTH + 6;
    const y0 = row * CHUNK_HEIGHT + 6;
    const x1 = (col + 1) * CHUNK_WIDTH - 6;
    const y1 = (row + 1) * CHUNK_HEIGHT - 6;

    // Apenas arestas externas (onde o vizinho não pertence à mesma vila)
    if (!owned.has(`${col},${row - 1}`)) {
      edges.push(x0, y0, x1, y0);
    }
    if (!owned.has(`${col + 1},${row}`)) {
      edges.push(x1, y0, x1, y1);
    }
    if (!owned.has(`${col},${row + 1}`)) {
      edges.push(x0, y1, x1, y1);
    }
    if (!owned.has(`${col - 1},${row}`)) {
      edges.push(x0, y0, x0, y1);
    }
  }

  territorialBorderCacheByVillage.set(villageId, {
    chunksSnapshot: chunks.slice(),
    edges,
  });
  return edges;
}

function drawTerritorialBorders(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  viewBounds?: { left: number; top: number; right: number; bottom: number }
): void {
  if (!Array.isArray(world.villages) || world.villages.length === 0) return;

  const vLeft = viewBounds ? viewBounds.left - 32 : 0;
  const vRight = viewBounds ? viewBounds.right + 32 : world.map.width;
  const vTop = viewBounds ? viewBounds.top - 32 : 0;
  const vBottom = viewBounds ? viewBounds.bottom + 32 : world.map.height;

  ctx.save();
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.setLineDash([12, 10]);

  for (let vIdx = 0; vIdx < world.villages.length; vIdx++) {
    const village = world.villages[vIdx];
    const chunks = village.claimedChunks;
    if (!Array.isArray(chunks) || chunks.length === 0) continue;
    // Só desenha fronteira discreta quando a vila expandiu além de 1 chunk ou quando há múltiplas vilas
    if (world.villages.length === 1 && chunks.length <= 1) continue;

    const edges = getCachedTerritorialBorderEdges(village.id, chunks);
    if (edges.length === 0) continue;

    ctx.strokeStyle = getVillageRealmIdentity(village, world.villages).borderRgba;
    ctx.beginPath();

    for (let i = 0; i < edges.length; i += 4) {
      const x0 = edges[i];
      const y0 = edges[i + 1];
      const x1 = edges[i + 2];
      const y1 = edges[i + 3];
      if (
        Math.max(x0, x1) < vLeft ||
        Math.min(x0, x1) > vRight ||
        Math.max(y0, y1) < vTop ||
        Math.min(y0, y1) > vBottom
      ) {
        continue;
      }
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    }

    ctx.stroke();
  }

  ctx.restore();
}

interface BridgeGradientCacheEntry {
  key: string;
  archGrad: CanvasGradient;
  deckGrad: CanvasGradient;
  wearGrad: CanvasGradient;
}

const bridgeGradCacheNS = new WeakMap<CanvasRenderingContext2D, BridgeGradientCacheEntry>();
const bridgeGradCacheEW = new WeakMap<CanvasRenderingContext2D, BridgeGradientCacheEntry>();

function getOrCreateNSBridgeGradients(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  deckW: number,
  season: Season
): BridgeGradientCacheEntry {
  const key = `${x.toFixed(1)}|${y.toFixed(1)}|${deckW.toFixed(1)}|${season}`;
  const cached = bridgeGradCacheNS.get(ctx);
  if (cached && cached.key === key) return cached;

  const archGrad = ctx.createLinearGradient(x + deckW - 4, y, x + deckW + 11, y);
  archGrad.addColorStop(0, '#999284');
  archGrad.addColorStop(1, '#756F64');

  const deckGrad = ctx.createLinearGradient(x, y, x + deckW, y);
  deckGrad.addColorStop(0, '#D4CBB6');
  deckGrad.addColorStop(0.5, '#C7BDA7');
  deckGrad.addColorStop(1, '#B4AA94');

  const wearGrad = ctx.createLinearGradient(x + deckW * 0.22, y, x + deckW * 0.78, y);
  wearGrad.addColorStop(0, 'rgba(176, 148, 108, 0)');
  wearGrad.addColorStop(0.5, 'rgba(176, 148, 108, 0.22)');
  wearGrad.addColorStop(1, 'rgba(176, 148, 108, 0)');

  const entry: BridgeGradientCacheEntry = { key, archGrad, deckGrad, wearGrad };
  bridgeGradCacheNS.set(ctx, entry);
  return entry;
}

function getOrCreateEWBridgeGradients(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  h: number,
  season: Season
): BridgeGradientCacheEntry {
  const key = `${x.toFixed(1)}|${y.toFixed(1)}|${h.toFixed(1)}|${season}`;
  const cached = bridgeGradCacheEW.get(ctx);
  if (cached && cached.key === key) return cached;

  const archGrad = ctx.createLinearGradient(x, y + h - 4, x, y + h + 12);
  archGrad.addColorStop(0, '#999284');
  archGrad.addColorStop(1, '#756F64');

  const deckGrad = ctx.createLinearGradient(x, y, x, y + h);
  deckGrad.addColorStop(0, '#D4CBB6');
  deckGrad.addColorStop(0.5, '#C7BDA7');
  deckGrad.addColorStop(1, '#B4AA94');

  const wearGrad = ctx.createLinearGradient(x, y + h * 0.25, x, y + h * 0.75);
  wearGrad.addColorStop(0, 'rgba(176, 148, 108, 0)');
  wearGrad.addColorStop(0.5, 'rgba(176, 148, 108, 0.22)');
  wearGrad.addColorStop(1, 'rgba(176, 148, 108, 0)');

  const entry: BridgeGradientCacheEntry = { key, archGrad, deckGrad, wearGrad };
  bridgeGradCacheEW.set(ctx, entry);
  return entry;
}

function drawNorthSouthStoneBridge(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  animTime: number,
  angle: number
): void {
  const { bridge } = world.map;
  // Travessia Norte-Sul sobre rio horizontal: span vertical = bridge.width, largura do piso = bridge.height
  const deckW = bridge.height;
  const spanH = bridge.width;
  const x = bridge.x - deckW * 0.5;
  const y = bridge.y - spanH * 0.5;
  const isWinter = world.time.season === 'Inverno';
  const tilt = angle - Math.PI * 0.5;

  ctx.save();
  if (Math.abs(tilt) > 0.005) {
    ctx.translate(bridge.x, bridge.y);
    ctx.rotate(tilt);
    ctx.translate(-bridge.x, -bridge.y);
  }

  // Sombra projetada na água (perspectiva 2.5D para leste/sul)
  ctx.fillStyle = 'rgba(24, 46, 64, 0.28)';
  ctx.beginPath();
  ctx.roundRect(x + 9, y + 6, deckW + 2, spanH, 8);
  ctx.fill();

  // Marolas delicadas do rio horizontal passando por baixo da ponte
  const ripple = Math.sin(animTime * 3.2) * 2.2;
  ctx.strokeStyle = 'rgba(236, 250, 255, 0.56)';
  ctx.lineWidth = 1.9;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + deckW + 10 + ripple, bridge.y - 18);
  ctx.quadraticCurveTo(x + deckW + 14.5 + ripple, bridge.y, x + deckW + 10 + ripple, bridge.y + 18);
  ctx.stroke();

  // Cabeceiras de terra/cascalho integrando a ponte às margens Norte e Sul
  ctx.fillStyle = isWinter ? 'rgba(182, 174, 162, 0.55)' : 'rgba(196, 166, 118, 0.55)';
  ctx.beginPath();
  ctx.ellipse(bridge.x, y + 2, deckW * 0.58, 13, 0, 0, Math.PI * 2);
  ctx.ellipse(bridge.x, y + spanH - 2, deckW * 0.58, 13, 0, 0, Math.PI * 2);
  ctx.fill();

  // Flanco lateral em arco de alvenaria visível na face Leste (3/4 top-down) — gradientes cacheados
  const { archGrad, deckGrad, wearGrad } = getOrCreateNSBridgeGradients(
    ctx,
    x,
    y,
    deckW,
    world.time.season
  );
  ctx.fillStyle = archGrad;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.55;
  ctx.beginPath();
  ctx.moveTo(x + deckW - 3, y);
  ctx.lineTo(x + deckW + 10, y);
  ctx.lineTo(x + deckW + 10, y + spanH * 0.24);
  ctx.quadraticCurveTo(x + deckW - 3, bridge.y, x + deckW + 10, y + spanH * 0.76);
  ctx.lineTo(x + deckW + 10, y + spanH);
  ctx.lineTo(x + deckW - 3, y + spanH);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Base de pedra sob a cabeceira Sul
  ctx.fillStyle = '#7C756A';
  ctx.fillRect(x + 2, y + spanH - 2, deckW - 4, 6);

  // Tabuleiro da ponte (eixo Norte-Sul)
  ctx.fillStyle = deckGrad;
  ctx.beginPath();
  ctx.roundRect(x, y, deckW, spanH, 5);
  ctx.fill();

  // Lajes de pedra individuais ao longo do tabuleiro vertical
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + 1, y + 1, deckW - 2, spanH - 2, 4);
  ctx.clip();

  const stonePalette = ['#CFC5AF', '#C2B79E', '#D7CEBB', '#B8AD95', '#C9BFA9'];
  const cols = 3;
  const colW = (deckW - 2) / cols;
  const rows = Math.max(7, Math.floor(spanH / 16));
  const rowH = spanH / rows;

  for (let c = 0; c < cols; c++) {
    const colOffset = c % 2 === 1 ? rowH * 0.45 : 0;
    for (let r = -1; r <= rows; r++) {
      const sx = x + 1 + c * colW;
      const sy = y + r * rowH + colOffset;
      const jitterH = Math.sin(r * 2.1 + c * 3.7) * 2.0;
      ctx.fillStyle = stonePalette[Math.abs(r * 3 + c * 5) % stonePalette.length];
      ctx.strokeStyle = 'rgba(59, 47, 36, 0.32)';
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.roundRect(sx + 0.8, sy + 0.8, colW - 1.6, rowH + jitterH - 1.6, 2.2);
      ctx.fill();
      ctx.stroke();
    }
  }

  // Desgaste terroso central no eixo Norte-Sul
  ctx.fillStyle = wearGrad;
  ctx.fillRect(x + deckW * 0.22, y, deckW * 0.56, spanH);

  if (isWinter) {
    ctx.fillStyle = 'rgba(246, 250, 252, 0.32)';
    ctx.fillRect(x + 1, y + 2, 5, spanH - 4);
    ctx.fillRect(x + deckW - 6, y + 2, 5, spanH - 4);
  }
  ctx.restore();

  // Contorno principal em tinta quente #3b2f24
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.65;
  ctx.beginPath();
  ctx.roundRect(x, y, deckW, spanH, 5);
  ctx.stroke();

  // Parapeitos laterais Oeste e Leste em blocos de pedra esculpidos com musgo e pilaretes
  const drawSideParapet = (px: number, isEast: boolean) => {
    const blockCount = 7;
    const bh = (spanH - 10) / blockCount;
    for (let i = 0; i < blockCount; i++) {
      const by = y + 5 + i * bh;
      const bw = 8.8 + (i % 2 === 0 ? 0.5 : -0.4);
      const bx = isEast ? px - bw + 2 : px - 2;

      ctx.fillStyle = 'rgba(59, 47, 36, 0.16)';
      ctx.fillRect(bx + 1, by + bh - 2, bw - 1, 2.5);

      ctx.fillStyle = i % 3 === 0 ? '#ACA596' : i % 3 === 1 ? '#9F988B' : '#B5AE9E';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh - 1.4, 2.4);
      ctx.fill();
      ctx.stroke();

      // Chanfro iluminado no topo do bloco
      ctx.fillStyle = isWinter ? '#EDF2F2' : '#DDD5C4';
      ctx.beginPath();
      ctx.roundRect(bx + 1.2, by + 1.1, bw - 2.6, 2.6, 1);
      ctx.fill();

      if (!isWinter && (i === 1 || i === 4 || (isEast && i === 5))) {
        ctx.fillStyle = i % 2 === 0 ? '#6A8B49' : '#58783D';
        ctx.beginPath();
        ctx.ellipse(bx + bw * 0.5, by + bh * 0.35, 2.4, 1.5, 0.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Pilaretes nas cabeceiras Norte e Sul
    for (const postY of [y - 2, y + spanH - 10]) {
      const postX = isEast ? px - 9 : px - 2;
      ctx.fillStyle = '#A49D8F';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.45;
      ctx.beginPath();
      ctx.roundRect(postX, postY, 11, 12, 2.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isWinter ? '#EEF3F4' : '#DCD4C2';
      ctx.fillRect(postX + 1.6, postY + 1.4, 7.8, 2.5);
    }
  };

  drawSideParapet(x + 1, false);
  drawSideParapet(x + deckW - 1, true);

  ctx.restore();
}

function drawStoneArchBridge(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  animTime: number
): void {
  const { bridge } = world.map;
  if (!isBridgeActive(bridge)) return;
  const angle = bridge.angle ?? 0;

  // Rios horizontais usam ponte Norte-Sul dedicada para preservar perspectiva 2.5D 3/4
  if (Math.abs(Math.sin(angle)) > 0.72) {
    drawNorthSouthStoneBridge(ctx, world, animTime, angle);
    return;
  }

  const x = bridge.x - bridge.width * 0.5;
  const y = bridge.y - bridge.height * 0.5;
  const w = bridge.width;
  const h = bridge.height;
  const isWinter = world.time.season === 'Inverno';

  ctx.save();
  if (Math.abs(angle) > 0.005) {
    ctx.translate(bridge.x, bridge.y);
    ctx.rotate(angle);
    ctx.translate(-bridge.x, -bridge.y);
  }

  // Sombra suave projetada na água
  ctx.fillStyle = 'rgba(24, 46, 64, 0.3)';
  ctx.beginPath();
  ctx.roundRect(x + 3, y + 12, w, h + 2, 8);
  ctx.fill();

  // Marolas delicadas passando sob o arco
  const ripple = Math.sin(animTime * 3.2) * 2;
  ctx.strokeStyle = 'rgba(236, 250, 255, 0.58)';
  ctx.lineWidth = 1.9;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(bridge.x - 18, y + h + 10 + ripple);
  ctx.quadraticCurveTo(bridge.x, y + h + 14.5 + ripple, bridge.x + 18, y + h + 10 + ripple);
  ctx.stroke();

  // Cabeceiras de terra/cascalho integrando a ponte às margens
  ctx.fillStyle = isWinter ? 'rgba(182, 174, 162, 0.55)' : 'rgba(196, 166, 118, 0.55)';
  ctx.beginPath();
  ctx.ellipse(x + 2, bridge.y, 13, h * 0.58, 0, 0, Math.PI * 2);
  ctx.ellipse(x + w - 2, bridge.y, 13, h * 0.58, 0, 0, Math.PI * 2);
  ctx.fill();

  // Base em arco de alvenaria de pedra com sombra inferior — gradientes cacheados
  const { archGrad, deckGrad, wearGrad } = getOrCreateEWBridgeGradients(
    ctx,
    x,
    y,
    h,
    world.time.season
  );
  ctx.fillStyle = archGrad;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x, y + h - 4);
  ctx.lineTo(x + w, y + h - 4);
  ctx.lineTo(x + w, y + h + 11);
  ctx.lineTo(x + w * 0.77, y + h + 11);
  ctx.quadraticCurveTo(bridge.x, y + h - 5, x + w * 0.23, y + h + 11);
  ctx.lineTo(x, y + h + 11);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Pedras do arco (aduelas) + mancha úmida de musgo nos pilares
  ctx.strokeStyle = 'rgba(59, 47, 36, 0.42)';
  ctx.lineWidth = 1.1;
  for (let i = 1; i <= 5; i++) {
    const t = i / 6;
    const ax = x + w * (0.24 + t * 0.52);
    const ay = y + h + 9 - Math.sin(t * Math.PI) * 10.5;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax + (t - 0.5) * 4, ay - 5.5);
    ctx.stroke();
  }
  ctx.fillStyle = isWinter ? 'rgba(218, 228, 228, 0.36)' : 'rgba(84, 114, 58, 0.42)';
  ctx.fillRect(x + 2, y + h + 5, w * 0.19, 5);
  ctx.fillRect(x + w * 0.79, y + h + 5, w * 0.19, 5);

  // Tabuleiro da ponte com calçamento de lajes irregulares
  ctx.fillStyle = deckGrad;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h - 2, 5);
  ctx.fill();

  // Lajes de pedra individuais alternadas (estilo pintado)
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + 1, y + 1, w - 2, h - 4, 4);
  ctx.clip();

  const stonePalette = ['#CFC5AF', '#C2B79E', '#D7CEBB', '#B8AD95', '#C9BFA9'];
  const rows = 3;
  const rowH = (h - 4) / rows;
  const cols = Math.max(7, Math.floor(w / 16));
  const colW = w / cols;

  for (let r = 0; r < rows; r++) {
    const rowOffset = r % 2 === 1 ? colW * 0.45 : 0;
    for (let c = -1; c <= cols; c++) {
      const sx = x + c * colW + rowOffset;
      const sy = y + 1 + r * rowH;
      const jitterW = Math.sin(c * 2.1 + r * 3.7) * 2.2;
      ctx.fillStyle = stonePalette[(Math.abs(c * 3 + r * 5)) % stonePalette.length];
      ctx.strokeStyle = 'rgba(59, 47, 36, 0.32)';
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.roundRect(sx + 0.8, sy + 0.8, colW + jitterW - 1.6, rowH - 1.6, 2.2);
      ctx.fill();
      ctx.stroke();
    }
  }

  // Desgaste terroso suave no centro por onde passam os habitantes
  ctx.fillStyle = wearGrad;
  ctx.fillRect(x, y + h * 0.22, w, h * 0.56);

  if (isWinter) {
    ctx.fillStyle = 'rgba(246, 250, 252, 0.32)';
    ctx.fillRect(x + 2, y + 1, w - 4, 5);
    ctx.fillRect(x + 2, y + h - 8, w - 4, 5);
  }
  ctx.restore();

  // Contorno principal em tinta quente #3b2f24
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.65;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h - 2, 5);
  ctx.stroke();

  // Parapeitos de blocos de pedra esculpidos com musgo nos rejuntes e postes nas pontas
  const drawParapet = (py: number, isSouth: boolean) => {
    const blockCount = 7;
    const bw = (w - 10) / blockCount;
    for (let i = 0; i < blockCount; i++) {
      const bx = x + 5 + i * bw;
      const archLift = Math.sin(((i + 0.5) / blockCount) * Math.PI) * 3.8;
      const bh = 9.2 + (i % 2 === 0 ? 0.6 : -0.4);
      const by = py - 7 - archLift;

      // Sombra interna da mureta sobre o piso
      ctx.fillStyle = 'rgba(59, 47, 36, 0.16)';
      ctx.fillRect(bx + 1, by + bh - 1, bw - 2, 2.5);

      ctx.fillStyle = i % 3 === 0 ? '#ACA596' : i % 3 === 1 ? '#9F988B' : '#B5AE9E';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw - 1.4, bh, 2.6);
      ctx.fill();
      ctx.stroke();

      // Chanfro iluminado no topo do bloco
      ctx.fillStyle = isWinter ? '#EDF2F2' : '#DDD5C4';
      ctx.beginPath();
      ctx.roundRect(bx + 1.4, by + 1.1, bw - 4.2, 2.4, 1);
      ctx.fill();

      // Detalhe de musgo aconchegante entre algumas pedras
      if (!isWinter && (i === 1 || i === 4 || (isSouth && i === 5))) {
        ctx.fillStyle = i % 2 === 0 ? '#6A8B49' : '#58783D';
        ctx.beginPath();
        ctx.ellipse(bx + bw * 0.2, by + bh - 1.5, 3.1, 1.7, -0.15, 0, Math.PI * 2);
        ctx.ellipse(bx + bw * 0.34, by + bh - 1, 2.1, 1.3, 0.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Marcos de pedra (pilaretes) nas extremidades da ponte
    for (const postX of [x - 1, x + w - 9]) {
      ctx.fillStyle = '#A49D8F';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.45;
      ctx.beginPath();
      ctx.roundRect(postX, py - 9, 10, 12, 2.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isWinter ? '#EEF3F4' : '#DCD4C2';
      ctx.fillRect(postX + 1.6, py - 7.6, 6.8, 2.5);
    }
  };

  drawParapet(y + 1, false);
  drawParapet(y + h - 3, true);

  ctx.restore();
}
