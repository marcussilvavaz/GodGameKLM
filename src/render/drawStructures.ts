import type {
  ActiveCampTent,
  Agent,
  CivilizedRace,
  ClanCrest,
  DecorProp,
  FarmPlot,
  InterVillageCaravan,
  LootPouch,
  LostGodStatue,
  MerchantCaravanState,
  ResourceNode,
  Season,
  Structure,
} from '../types/world';
import { LOST_GOD_STATUE_CATALOG } from '../simulation/lostGod';
import { getForageSpritePhase, getLoadedSprite, type ProcessedSprite, type SpriteKey } from './spriteAssets';
import {
  drawClanCrestCanvas,
  getClanBannerSprite,
  getRealmCrestSprite,
  getTintedAgentSprite,
  getTintedBannerSprite,
} from './spriteTintCache';
import { drawVillagerRig } from './villagerRig';
import type { RealmIdentity } from './realmIdentity';

const INK_OUTLINE = '#3b2f24';

const FARM_PLOT_SPRITE_WIDTH = 116;
export const FARM_TILE_SIZE = 48;

export const FORGE_CHIMNEY_ANCHORS = {
  lv1: { nx: 0.775, ny: 0.135 },
  lv2: { nx: 0.255, ny: 0.165 },
} as const;

export const HOUSE_CHIMNEY_ANCHORS = {
  house: { nx: 0.72, ny: 0.105 },
  house_stone: { nx: 0.71, ny: 0.055 },
  house_elf: { nx: 0.66, ny: 0.075 },
  house_dwarf: { nx: 0.27, ny: 0.105 },
  house_orc: { nx: 0.36, ny: 0.145 },
} as const;

export interface FarmBlockLayout {
  key: string;
  villageId: string;
  cols: number;
  rows: number;
  originX: number;
  originY: number;
  topY: number;
  bottomY: number;
  width: number;
  height: number;
  plots: FarmPlot[];
}

/**
 * Agrupa os canteiros de cada vila em retângulos ortogonais estilo Stardew Valley
 * (máximo 3×3 por bloco, mantendo retrocompatibilidade total com saves antigos).
 */
export function computeFarmBlockLayouts(plots: FarmPlot[]): FarmBlockLayout[] {
  if (plots.length === 0) return [];
  const byVillage = new Map<string, FarmPlot[]>();
  for (let i = 0; i < plots.length; i++) {
    const p = plots[i];
    let arr = byVillage.get(p.villageId);
    if (!arr) {
      arr = [];
      byVillage.set(p.villageId, arr);
    }
    arr.push(p);
  }

  const blocks: FarmBlockLayout[] = [];
  byVillage.forEach((vPlots, villageId) => {
    const sorted = vPlots.slice().sort((a, b) => a.id.localeCompare(b.id));
    for (let start = 0; start < sorted.length; start += 9) {
      const chunk = sorted.slice(start, start + 9);
      const count = chunk.length;
      const cols = count <= 2 ? count : count <= 4 ? 2 : 3;
      const rows = Math.ceil(count / cols);
      let sumX = 0;
      let sumY = 0;
      for (let i = 0; i < count; i++) {
        sumX += chunk[i].x;
        sumY += chunk[i].y;
      }
      const cx = sumX / count;
      const cy = sumY / count;
      const width = cols * FARM_TILE_SIZE;
      const height = rows * FARM_TILE_SIZE;
      const originX = cx - width * 0.5;
      const originY = cy - height * 0.5;
      blocks.push({
        key: `${villageId}_${start}`,
        villageId,
        cols,
        rows,
        originX,
        originY,
        topY: originY,
        bottomY: originY + height,
        width,
        height,
        plots: chunk,
      });
    }
  });
  return blocks;
}

function resolveSeasonalCropSpriteKey(
  stage: FarmPlot['stage'],
  season: Season
): SpriteKey | null {
  if (stage === 'empty' || stage === 'planted') {
    return season === 'Inverno' ? 'crop_winter_dormant' : null;
  }
  if (season === 'Inverno') {
    return 'crop_winter_dormant';
  }
  const ready = stage === 'ripe';
  if (season === 'Primavera') {
    return ready ? 'crop_spring_ready' : 'crop_spring_growing';
  }
  if (season === 'Verão') {
    return ready ? 'crop_summer_ready' : 'crop_summer_growing';
  }
  return ready ? 'crop_autumn_ready' : 'crop_autumn_growing';
}

function resolveSoilSpriteKey(stage: FarmPlot['stage'], season: Season): SpriteKey {
  if (season === 'Inverno') {
    return 'soil_tilled_dry';
  }
  if (stage === 'empty') {
    return 'soil_tilled_dry';
  }
  if (stage === 'planted') {
    return 'soil_seeded';
  }
  return 'soil_tilled_watered';
}

export function isFarmBlockInView(
  block: FarmBlockLayout,
  viewBounds: { left: number; right: number; top: number; bottom: number },
  margin = 90
): boolean {
  return (
    block.originX + block.width >= viewBounds.left - margin &&
    block.originX <= viewBounds.right + margin &&
    block.originY + block.height >= viewBounds.top - margin &&
    block.originY <= viewBounds.bottom + margin
  );
}

/**
 * Desenha os solos contínuos (sem fresta) e as plantações sazonais de um bloco retangular de horta.
 */
export function drawFarmBlockSoilAndCrops(
  ctx: CanvasRenderingContext2D,
  block: FarmBlockLayout,
  animTime: number,
  season: Season,
  isPlotVisible?: (plot: FarmPlot) => boolean
): void {
  const drySoil = getLoadedSprite('soil_tilled_dry');
  if (!drySoil) {
    for (let i = 0; i < block.plots.length; i++) {
      const plot = block.plots[i];
      if (isPlotVisible && !isPlotVisible(plot)) continue;
      drawFarmPlot(ctx, plot, animTime, season);
    }
    return;
  }

  ctx.save();
  for (let i = 0; i < block.plots.length; i++) {
    const plot = block.plots[i];
    if (isPlotVisible && !isPlotVisible(plot)) continue;
    const col = i % block.cols;
    const row = Math.floor(i / block.cols);
    const tx = block.originX + col * FARM_TILE_SIZE;
    const ty = block.originY + row * FARM_TILE_SIZE;

    const soilKey = resolveSoilSpriteKey(plot.stage, season);
    const soilSprite = getLoadedSprite(soilKey) ?? drySoil;
    // +0.75px overlap elimina linhas sub-pixel em zoom fracionário no mobile
    ctx.drawImage(soilSprite.source, tx - 0.35, ty - 0.35, FARM_TILE_SIZE + 0.7, FARM_TILE_SIZE + 0.7);

    const cropKey = resolveSeasonalCropSpriteKey(plot.stage, season);
    const cropSprite = cropKey ? getLoadedSprite(cropKey) : null;
    if (cropSprite) {
      const sway =
        plot.stage === 'ripe'
          ? Math.sin(animTime * 2.1 + tx * 0.06) * 0.032
          : plot.stage === 'growing'
            ? Math.sin(animTime * 1.85 + tx * 0.06) * 0.018
            : 0;
      const drawW = FARM_TILE_SIZE * (plot.stage === 'ripe' ? 0.92 : 0.76);
      const drawH = drawW * (cropSprite.height / Math.max(1, cropSprite.width));
      const cx = tx + FARM_TILE_SIZE * 0.5;
      const footY = ty + FARM_TILE_SIZE * 0.84;
      if (sway !== 0) {
        ctx.save();
        ctx.translate(cx, footY);
        ctx.rotate(sway);
        ctx.drawImage(cropSprite.source, -drawW * 0.5, -drawH * cropSprite.contentBottomRatio, drawW, drawH);
        ctx.restore();
      } else {
        ctx.drawImage(cropSprite.source, cx - drawW * 0.5, footY - drawH * cropSprite.contentBottomRatio, drawW, drawH);
      }
    }
  }
  ctx.restore();
}

/**
 * Desenha o perímetro modular da cerca de horta em duas camadas Y-sorted:
 * - `'top'`: fileira traseira reta `fence_horizontal` (antes das plantações)
 * - `'front'`: laterais `fence_vertical` + fileira frontal reta com portão central `fence_gate_horizontal` (na frente das plantações)
 */
export function drawFarmBlockFenceLayer(
  ctx: CanvasRenderingContext2D,
  block: FarmBlockLayout,
  side: 'top' | 'front'
): void {
  const corner = getLoadedSprite('fence_corner');
  const vert = getLoadedSprite('fence_vertical');
  const seg = getLoadedSprite('fence_horizontal');
  const gate = getLoadedSprite('fence_gate_horizontal');
  if (!corner && !seg && !vert && !gate) return;

  const pad = 6;
  const left = block.originX - pad;
  const right = block.originX + block.width + pad;
  const top = block.originY - pad;
  const bottom = block.originY + block.height + pad;
  const spanW = right - left;
  const spanH = bottom - top;

  // Nos WebPs `fence_horizontal` e `fence_gate_horizontal` (256×256), os postes ocupam y=[124..232] (108px, base em 232).
  // Escala vertical exata para postes de 22px de altura alinhados exatamente na mesma linha horizontal.
  const normFenceH = 22 * (256 / 108);
  const normBaselineOff = normFenceH * (232 / 256);

  ctx.save();
  if (side === 'top') {
    if (seg) {
      const segY = top + 4 - normBaselineOff;
      for (let i = 0; i < block.cols; i++) {
        const sx = block.originX + i * FARM_TILE_SIZE;
        ctx.drawImage(seg.source, sx - 2, segY, FARM_TILE_SIZE + 4, normFenceH);
      }
    }
    if (corner) {
      ctx.drawImage(corner.source, left - 7, top - 20, 14, 26);
      ctx.drawImage(corner.source, right - 7, top - 20, 14, 26);
    }
    ctx.restore();
    return;
  }

  // Laterais verticais contínuas
  if (vert) {
    const segCount = Math.max(1, block.rows);
    const vStep = spanH / segCount;
    for (let r = 0; r < segCount; r++) {
      const vy = top + r * vStep;
      ctx.drawImage(vert.source, left - 5, vy - 12, 10, vStep + 14);
      ctx.drawImage(vert.source, right - 5, vy - 12, 10, vStep + 14);
    }
  }

  // Fileira frontal com portão central `fence_gate_horizontal`
  const gateCol = Math.floor(block.cols / 2);
  for (let i = 0; i < block.cols; i++) {
    const sx = block.originX + i * FARM_TILE_SIZE;
    if (i === gateCol && gate) {
      const gateY = bottom + 4 - normBaselineOff;
      ctx.drawImage(gate.source, sx - 3, gateY, FARM_TILE_SIZE + 6, normFenceH);
    } else if (seg) {
      const segY = bottom + 4 - normBaselineOff;
      ctx.drawImage(seg.source, sx - 2, segY, FARM_TILE_SIZE + 4, normFenceH);
    }
  }
  if (corner) {
    ctx.drawImage(corner.source, left - 7, bottom - 19, 14, 26);
    ctx.drawImage(corner.source, right - 7, bottom - 19, 14, 26);
  }
  void spanW;
  ctx.restore();
}

let cachedWarmRadialGlowCanvas: HTMLCanvasElement | null = null;

function getWarmRadialGlowCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (cachedWarmRadialGlowCanvas) return cachedWarmRadialGlowCanvas;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const gctx = canvas.getContext('2d');
  if (!gctx) return null;
  const half = size * 0.5;
  const grad = gctx.createRadialGradient(half, half, 2, half, half, half);
  grad.addColorStop(0, 'rgba(255, 212, 118, 1)');
  grad.addColorStop(0.5, 'rgba(246, 158, 66, 0.42)');
  grad.addColorStop(1, 'rgba(242, 138, 48, 0)');
  gctx.fillStyle = grad;
  gctx.fillRect(0, 0, size, size);
  cachedWarmRadialGlowCanvas = canvas;
  return canvas;
}

export function drawWarmRadialGlow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  alpha: number
): void {
  if (alpha <= 0.005 || rx <= 0 || ry <= 0) return;
  const glowCanvas = getWarmRadialGlowCanvas();
  if (!glowCanvas) return;
  const prevAlpha = ctx.globalAlpha;
  ctx.globalAlpha = prevAlpha * Math.min(1, alpha);
  ctx.drawImage(glowCanvas, x - rx, y - ry, rx * 2, ry * 2);
  ctx.globalAlpha = prevAlpha;
}

/**
 * Desenha um canteiro funcional de horta da aldeia:
 * - Quando o sprite WebP do estágio (`farm_plot_seeded`, `farm_plot_sprouts`, `farm_plot_winter`,
 *   `crop_greens`, `crop_roots`, `crop_wheat`) está carregado, renderiza diretamente o sprite em
 *   escala harmônica (`116px` de largura, alinhado às casas `114–138px` e humanos `56px`) sem base
 *   procedural por baixo.
 * - No Inverno, canteiros vazios ou recém-plantados dormentes exibem `farm_plot_winter`; nas demais
 *   estações, canteiros `empty` reutilizam `farm_plot_seeded`.
 * - Mantém o desenho em Canvas 2D (`#3b2f24`) estritamente como fallback antes do sprite carregar.
 */
export function drawFarmPlot(
  ctx: CanvasRenderingContext2D,
  plot: FarmPlot,
  animTime: number,
  season: Season
): void {
  const { x, y, stage, cropKind } = plot;
  const isWinter = season === 'Inverno';

  const spriteKey: SpriteKey =
    stage === 'empty'
      ? isWinter
        ? 'farm_plot_winter'
        : 'farm_plot_seeded'
      : stage === 'planted'
        ? isWinter
          ? 'farm_plot_winter'
          : 'farm_plot_seeded'
        : stage === 'growing'
          ? 'farm_plot_sprouts'
          : cropKind === 'wheat'
            ? 'crop_wheat'
            : cropKind === 'roots'
              ? 'crop_roots'
              : 'crop_greens';
  const plotSprite =
    getLoadedSprite(spriteKey) ??
    (spriteKey === 'farm_plot_winter' ? getLoadedSprite('farm_plot_seeded') : null);

  ctx.save();

  // Todos os sprites WebP de horta já possuem base de terra pintada — renderização limpa sem moldura 2D
  if (plotSprite) {
    const anchorY = y + 30;
    const sway =
      stage === 'ripe'
        ? Math.sin(animTime * 2.1 + x * 0.05) * (cropKind === 'wheat' ? 0.022 : 0.011)
        : stage === 'growing'
          ? Math.sin(animTime * 1.85 + x * 0.05) * 0.009
          : 0;

    if (sway !== 0) {
      ctx.save();
      ctx.translate(x, anchorY);
      ctx.rotate(sway);
      drawAnchoredSprite(ctx, plotSprite, 0, 0, FARM_PLOT_SPRITE_WIDTH);
      ctx.restore();
    } else {
      drawAnchoredSprite(ctx, plotSprite, x, anchorY, FARM_PLOT_SPRITE_WIDTH);
    }

    if (isWinter && spriteKey !== 'farm_plot_winter') {
      ctx.fillStyle = 'rgba(244, 250, 255, 0.2)';
      ctx.beginPath();
      ctx.ellipse(x, y + 2, FARM_PLOT_SPRITE_WIDTH * 0.44, 24, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
    return;
  }

  // Fallback Canvas 2D (usado enquanto sprites carregam ou em canteiro vazio recém-colhido)
  const width = Math.max(plot.width, 92);
  const height = Math.max(plot.height, 52);
  const left = x - width * 0.5;
  const top = y - height * 0.5;

  ctx.fillStyle = 'rgba(42, 32, 22, 0.2)';
  ctx.beginPath();
  ctx.roundRect(left + 2, top + 3, width, height, 6);
  ctx.fill();

  ctx.fillStyle = isWinter ? '#8E8478' : '#7A5438';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, 5);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = isWinter ? 'rgba(232, 240, 244, 0.45)' : 'rgba(56, 36, 22, 0.55)';
  ctx.lineWidth = 2.1;
  for (let row = 0; row < 3; row++) {
    const ry = top + 12 + row * 14;
    ctx.beginPath();
    ctx.moveTo(left + 7, ry);
    ctx.lineTo(left + width - 7, ry);
    ctx.stroke();
  }

  const corners = [
    [left - 1, top - 2],
    [left + width - 3, top - 2],
    [left - 1, top + height - 5],
    [left + width - 3, top + height - 5],
  ];
  ctx.fillStyle = '#9C6D44';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1;
  for (const [cx, cy] of corners) {
    ctx.fillRect(cx, cy, 4, 7);
    ctx.strokeRect(cx, cy, 4, 7);
  }

  if (stage !== 'empty') {
    const sway = Math.sin(animTime * 2.1 + x * 0.05) * 1.1;
    const cols = 4;
    const rows = 3;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const px = left + 14 + c * ((width - 28) / (cols - 1));
        const py = top + 12 + r * 14;

        if (stage === 'planted') {
          ctx.fillStyle = isWinter ? '#9FB3A4' : '#73A244';
          ctx.beginPath();
          ctx.ellipse(px - 2, py - 2, 2.6, 1.5, -0.5, 0, Math.PI * 2);
          ctx.ellipse(px + 2, py - 2, 2.6, 1.5, 0.5, 0, Math.PI * 2);
          ctx.fill();
        } else if (stage === 'growing') {
          ctx.strokeStyle = INK_OUTLINE;
          ctx.lineWidth = 0.9;
          ctx.fillStyle = isWinter ? '#8DA394' : '#5E9139';
          ctx.beginPath();
          ctx.arc(px + sway * 0.4, py - 4, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (stage === 'ripe') {
          if (cropKind === 'wheat') {
            ctx.strokeStyle = '#7E652B';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.quadraticCurveTo(px + sway, py - 7, px + sway * 1.3, py - 12);
            ctx.stroke();

            ctx.fillStyle = '#EAB844';
            ctx.strokeStyle = INK_OUTLINE;
            ctx.lineWidth = 0.85;
            ctx.beginPath();
            ctx.ellipse(px + sway * 1.3, py - 12, 2.8, 4.6, 0.25, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          } else if (cropKind === 'roots') {
            ctx.fillStyle = '#D97832';
            ctx.strokeStyle = INK_OUTLINE;
            ctx.lineWidth = 0.9;
            ctx.beginPath();
            ctx.arc(px, py - 1.5, 3.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = '#4F8435';
            ctx.beginPath();
            ctx.ellipse(px - 2.4, py - 6, 3.0, 1.8, -0.5, 0, Math.PI * 2);
            ctx.ellipse(px + 2.4, py - 6, 3.0, 1.8, 0.5, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillStyle = '#4B8236';
            ctx.strokeStyle = INK_OUTLINE;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(px + sway * 0.3, py - 4, 5.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = '#89BC58';
            ctx.beginPath();
            ctx.arc(px - 1.2 + sway * 0.3, py - 5.4, 2.8, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
  }

  if (isWinter) {
    ctx.fillStyle = 'rgba(244, 250, 255, 0.22)';
    ctx.beginPath();
    ctx.roundRect(left + 2, top + 2, width - 4, height - 4, 4);
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Desenha um sprite recortado mantendo exatamente sua proporção original e ancorado pela base.
 */
function drawAnchoredSprite(
  ctx: CanvasRenderingContext2D,
  sprite: ProcessedSprite,
  anchorX: number,
  anchorY: number,
  targetWidth: number
): { drawW: number; drawH: number; left: number; top: number } {
  const aspect = sprite.height / Math.max(1, sprite.width);
  const drawW = targetWidth;
  const drawH = drawW * aspect;
  const left = anchorX - drawW * 0.5;
  const top = anchorY - drawH * sprite.contentBottomRatio;
  ctx.drawImage(sprite.source, left, top, drawW, drawH);
  return { drawW, drawH, left, top };
}

function drawBottomAnchoredSprite(
  ctx: CanvasRenderingContext2D,
  sprite: ProcessedSprite,
  anchorX: number,
  anchorY: number,
  targetWidth: number,
  bottomAnchor = 0.85
): { drawW: number; drawH: number; left: number; top: number } {
  const aspect = sprite.height / Math.max(1, sprite.width);
  const drawW = targetWidth;
  const drawH = drawW * aspect;
  const left = anchorX - drawW * 0.5;
  const top = anchorY - drawH * bottomAnchor;
  ctx.drawImage(sprite.source, left, top, drawW, drawH);
  return { drawW, drawH, left, top };
}

function drawStripFrameBottomAnchored(
  ctx: CanvasRenderingContext2D,
  sprite: ProcessedSprite,
  frameCount: number,
  frameIndex: number,
  anchorX: number,
  anchorY: number,
  targetWidth: number,
  bottomAnchor = 0.85
): { drawW: number; drawH: number; left: number; top: number } {
  const frameW = sprite.width / Math.max(1, frameCount);
  const frameH = sprite.height;
  const clampedIdx = ((frameIndex % frameCount) + frameCount) % frameCount;
  const aspect = frameH / Math.max(1, frameW);
  const drawW = targetWidth;
  const drawH = drawW * aspect;
  const left = anchorX - drawW * 0.5;
  const top = anchorY - drawH * bottomAnchor;
  ctx.drawImage(
    sprite.source,
    clampedIdx * frameW,
    0,
    frameW,
    frameH,
    left,
    top,
    drawW,
    drawH
  );
  return { drawW, drawH, left, top };
}

const alphaSmokeStripCache = new WeakMap<CanvasImageSource, HTMLCanvasElement>();

function getAlphaSmokeStripCanvas(
  source: CanvasImageSource,
  width: number,
  height: number
): CanvasImageSource {
  if (typeof document === 'undefined' || width <= 0 || height <= 0) return source;
  const cached = alphaSmokeStripCache.get(source);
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
        data[i + 3] = maxC >= 220 ? 255 : Math.round(((maxC - 14) / 206) * 255);
        const inv = 255 / maxC;
        data[i] = Math.min(255, Math.round(r * inv));
        data[i + 1] = Math.min(255, Math.round(g * inv));
        data[i + 2] = Math.min(255, Math.round(b * inv));
      }
    }
    sctx.putImageData(img, 0, 0);
    const gpuCanvas = document.createElement('canvas');
    gpuCanvas.width = width;
    gpuCanvas.height = height;
    const gctx = gpuCanvas.getContext('2d');
    if (gctx) {
      gctx.drawImage(canvas, 0, 0);
      canvas.width = 0;
      canvas.height = 0;
      alphaSmokeStripCache.set(source, gpuCanvas);
      return gpuCanvas;
    }
    alphaSmokeStripCache.set(source, canvas);
    return canvas;
  } catch {
    return source;
  }
}

function drawChimneySmokeOverlay(
  ctx: CanvasRenderingContext2D,
  chimX: number,
  chimTopY: number,
  animTime: number,
  phaseOffset: number,
  targetWidth = 42,
  alpha = 0.58
): void {
  const smokeStrip = getLoadedSprite('chimney_smoke_strip');
  if (smokeStrip) {
    const smokeSource = getAlphaSmokeStripCanvas(
      smokeStrip.source,
      smokeStrip.width,
      smokeStrip.height
    );
    const frameW = smokeStrip.width / 4;
    const frameH = smokeStrip.height;
    const frameIdx = Math.floor(animTime * 4.2 + phaseOffset * 3.1) & 3;
    const swayX = Math.sin(animTime * 1.4 + phaseOffset) * 2.4;
    const drawW = targetWidth;
    const drawH = drawW * (frameH / Math.max(1, frameW));
    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = prevAlpha * alpha;
    ctx.drawImage(
      smokeSource,
      frameIdx * frameW,
      0,
      frameW,
      frameH,
      chimX + swayX - drawW * 0.5,
      chimTopY + 4 - drawH * 0.92,
      drawW,
      drawH
    );
    ctx.globalAlpha = prevAlpha;
    return;
  }

  for (let i = 0; i < 4; i++) {
    const t = (animTime * 0.3 + i * 0.25 + phaseOffset * 0.13) % 1;
    const puffX = chimX + Math.sin(animTime * 1.4 + i * 1.7) * (3 + t * 11) + t * 10;
    const puffY = chimTopY - 2 - t * 42;
    const radius = 3.6 + t * 7.8;
    const puffAlpha = Math.sin(t * Math.PI) * 0.42;
    ctx.fillStyle = `rgba(248, 245, 236, ${puffAlpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(puffX, puffY, radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

let cachedSoftShadowCanvas: HTMLCanvasElement | null = null;

function getSoftShadowCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (cachedSoftShadowCanvas) return cachedSoftShadowCanvas;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const sctx = canvas.getContext('2d');
  if (!sctx) return null;
  const half = size * 0.5;
  const grad = sctx.createRadialGradient(half, half, half * 0.15, half, half, half);
  grad.addColorStop(0, 'rgba(38, 28, 18, 1)');
  grad.addColorStop(0.68, 'rgba(38, 28, 18, 0.55)');
  grad.addColorStop(1, 'rgba(38, 28, 18, 0)');
  sctx.fillStyle = grad;
  sctx.beginPath();
  sctx.arc(half, half, half, 0, Math.PI * 2);
  sctx.fill();
  cachedSoftShadowCanvas = canvas;
  return canvas;
}

function drawSoftGroundShadow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  alpha = 0.24
): void {
  if (alpha <= 0.005 || rx <= 0 || ry <= 0) return;
  const shadowCanvas = getSoftShadowCanvas();
  if (!shadowCanvas) return;
  const prevAlpha = ctx.globalAlpha;
  ctx.globalAlpha = prevAlpha * Math.min(1, alpha);
  ctx.drawImage(shadowCanvas, x - rx, y - ry, rx * 2, ry * 2);
  ctx.globalAlpha = prevAlpha;
}

/**
 * Desenha o escudo heráldico pintado do reino (~17 px de altura, tintado pela cor primária)
 * na fachada/cumeeira de prédios públicos concluídos — com fallback vetorial compacto
 * enquanto o sprite lazy carrega, sempre sem haste vertical para não confundir com `clan_banner`.
 */
function drawRealmShieldBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  identity: RealmIdentity | null | undefined
): void {
  if (!identity) return;

  const crestSprite = getRealmCrestSprite(identity.race, identity.primaryHex);
  if (crestSprite) {
    const drawH = 17;
    const drawW = drawH * (crestSprite.width / Math.max(1, crestSprite.height));
    ctx.drawImage(crestSprite.source, cx - drawW * 0.5, cy - drawH * 0.5, drawW, drawH);
    return;
  }

  const hw = 5.5;
  const hh = 6.5;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx - hw, cy - hh);
  ctx.lineTo(cx + hw, cy - hh);
  ctx.lineTo(cx + hw, cy + 0.6);
  ctx.quadraticCurveTo(cx + hw * 0.72, cy + hh * 0.68, cx, cy + hh);
  ctx.quadraticCurveTo(cx - hw * 0.72, cy + hh * 0.68, cx - hw, cy + 0.6);
  ctx.closePath();

  ctx.fillStyle = identity.primaryHex;
  ctx.fill();
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = identity.borderHex;
  ctx.stroke();

  // Contorno externo sutil de tinta para contraste limpo contra telhados/pedras
  ctx.lineWidth = 0.85;
  ctx.strokeStyle = INK_OUTLINE;
  ctx.stroke();

  // Glifo racial minimalista centralizado
  ctx.fillStyle = identity.borderHex;
  ctx.strokeStyle = identity.borderHex;
  ctx.lineWidth = 1.1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (identity.glyph === 'crown') {
    // Coroa / sol de 3 pontas
    ctx.beginPath();
    ctx.moveTo(cx - 3.1, cy + 2.0);
    ctx.lineTo(cx - 3.1, cy - 1.5);
    ctx.lineTo(cx - 1.3, cy + 0.2);
    ctx.lineTo(cx, cy - 2.6);
    ctx.lineTo(cx + 1.3, cy + 0.2);
    ctx.lineTo(cx + 3.1, cy - 1.5);
    ctx.lineTo(cx + 3.1, cy + 2.0);
    ctx.closePath();
    ctx.fill();
  } else if (identity.glyph === 'leaf') {
    // Folha / estrela élfica alongada
    ctx.beginPath();
    ctx.moveTo(cx, cy - 3.2);
    ctx.quadraticCurveTo(cx + 3.2, cy - 0.6, cx, cy + 3.0);
    ctx.quadraticCurveTo(cx - 3.2, cy - 0.6, cx, cy - 3.2);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = identity.primaryHex;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 1.6);
    ctx.lineTo(cx, cy + 1.9);
    ctx.stroke();
  } else if (identity.glyph === 'anvil') {
    // Bigorna / losango anão
    ctx.beginPath();
    ctx.moveTo(cx, cy - 3.0);
    ctx.lineTo(cx + 3.0, cy);
    ctx.lineTo(cx, cy + 3.0);
    ctx.lineTo(cx - 3.0, cy);
    ctx.closePath();
    ctx.fill();
  } else {
    // Presas / cruzado orc
    ctx.beginPath();
    ctx.moveTo(cx - 2.6, cy + 2.2);
    ctx.quadraticCurveTo(cx - 2.8, cy - 0.8, cx - 1.2, cy - 2.5);
    ctx.moveTo(cx + 2.6, cy + 2.2);
    ctx.quadraticCurveTo(cx + 2.8, cy - 0.8, cx + 1.2, cy - 2.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 2.4, cy + 1.4);
    ctx.lineTo(cx + 2.4, cy + 1.4);
    ctx.stroke();
  }

  ctx.restore();
}


export function drawStructure(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  season: Season,
  isSelected: boolean,
  nightStrength = 0,
  sleepingOccupants = 0,
  clanCrest: ClanCrest | null = null,
  villageRace?: CivilizedRace,
  captiveAgent: Agent | null = null,
  captiveSelected = false,
  realmIdentity: RealmIdentity | null = null
): void {
  if (structure.kind === 'campfire') {
    drawCampfire(ctx, structure, animTime, isSelected, nightStrength);
  } else if (structure.kind === 'water_well') {
    drawWaterWell(ctx, structure, animTime, season, isSelected);
  } else if (structure.kind === 'market_stall') {
    drawMarketStall(ctx, structure, animTime, season, isSelected, nightStrength, realmIdentity);
  } else if (structure.kind === 'blacksmith_forge') {
    drawBlacksmithForge(ctx, structure, animTime, season, isSelected, nightStrength, realmIdentity);
  } else if (structure.kind === 'adventurer_guild') {
    drawAdventurerGuild(ctx, structure, animTime, season, isSelected, nightStrength, realmIdentity);
  } else if (structure.kind === 'herbalist_hut') {
    drawHerbalistHut(ctx, structure, animTime, season, isSelected, nightStrength, realmIdentity);
  } else if (structure.kind === 'watchtower_wood') {
    drawWatchtowerWood(ctx, structure, animTime, season, isSelected, nightStrength, realmIdentity);
  } else if (structure.kind === 'outpost_shelter') {
    drawOutpostShelter(ctx, structure, animTime, season, isSelected, nightStrength, realmIdentity);
  } else if (structure.kind === 'memorial_gravestone') {
    drawMemorialGravestone(ctx, structure, animTime, season, isSelected);
  } else if (structure.kind === 'memorial_family_tomb') {
    drawMemorialFamilyTomb(ctx, structure, animTime, season, isSelected, clanCrest);
  } else if (structure.kind === 'goblin_tent') {
    drawGoblinTent(ctx, structure, animTime, season, isSelected, sleepingOccupants);
  } else if (structure.kind === 'goblin_banner') {
    drawGoblinBanner(ctx, structure, animTime, isSelected);
  } else if (structure.kind === 'goblin_totem') {
    drawGoblinTotem(ctx, structure, animTime, isSelected);
  } else if (structure.kind === 'goblin_cage') {
    drawGoblinCage(
      ctx,
      structure,
      animTime,
      season,
      isSelected,
      captiveAgent,
      captiveSelected
    );
  } else if (structure.kind === 'bandit_tent') {
    drawBanditTent(ctx, structure, season, isSelected);
  } else if (structure.kind === 'clan_banner') {
    drawClanBanner(ctx, structure, animTime, isSelected, clanCrest);
  } else if (structure.kind === 'faith_shrine') {
    drawFaithShrine(ctx, structure, animTime, season, isSelected, nightStrength);
  } else {
    drawHouse(
      ctx,
      structure,
      animTime,
      season,
      isSelected,
      nightStrength,
      sleepingOccupants,
      villageRace
    );
  }
}

function drawBuildProgressBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  progress: number
): void {
  const norm = progress > 1 ? progress / 100 : progress;
  const clamped = Math.max(0, Math.min(1, norm));
  ctx.fillStyle = 'rgba(34, 26, 20, 0.72)';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x - 24, y, 48, 6, 3);
  ctx.fill();
  ctx.stroke();

  if (clamped > 0.02) {
    ctx.fillStyle = '#E5B53B';
    ctx.beginPath();
    ctx.roundRect(x - 22.5, y + 1.4, Math.max(3, 45 * clamped), 3.2, 2);
    ctx.fill();
  }
}

function drawWaterWell(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  season: Season,
  isSelected: boolean
): void {
  const { x, y, buildProgress, complete } = structure;
  const isWinter = season === 'Inverno';
  const normProgress = buildProgress > 1 ? buildProgress / 100 : buildProgress;

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 8, 44, 26, animTime);
  }
  drawSoftGroundShadow(ctx, x + 2, y + 12, 34, 17, 0.22);

  if (!complete) {
    const siteSprite = getLoadedSprite('construction_site');
    if (siteSprite) {
      drawAnchoredSprite(ctx, siteSprite, x, y + 18, 86);
    } else {
      ctx.fillStyle = '#8E887E';
      ctx.strokeStyle = INK_OUTLINE;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(x, y + 2, 22, 11.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#3E484D';
      ctx.beginPath();
      ctx.ellipse(x, y + 1, 14, 7, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    drawBuildProgressBar(ctx, x, y + 22, normProgress);
    ctx.restore();
    return;
  }

  const villageWellSprite = getLoadedSprite('village_well');
  if (villageWellSprite) {
    drawBottomAnchoredSprite(ctx, villageWellSprite, x, y + 14, 86, 0.85);
    ctx.restore();
    return;
  }

  const sprite = getLoadedSprite('water_well');
  if (sprite) {
    drawAnchoredSprite(ctx, sprite, x, y + 18, 78);
    ctx.restore();
    return;
  }

  ctx.fillStyle = '#8B857C';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(x, y + 7, 24, 12, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#9D978E';
  ctx.beginPath();
  ctx.moveTo(x - 22, y - 6);
  ctx.lineTo(x - 22, y + 5);
  ctx.ellipse(x, y + 5, 22, 10.5, 0, Math.PI, 0, true);
  ctx.lineTo(x + 22, y - 6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = 'rgba(59, 47, 36, 0.45)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(x - 11, y - 4);
  ctx.lineTo(x - 11, y + 12);
  ctx.moveTo(x + 2, y - 2);
  ctx.lineTo(x + 2, y + 14);
  ctx.moveTo(x + 13, y - 4);
  ctx.lineTo(x + 13, y + 11);
  ctx.stroke();

  ctx.fillStyle = '#ADA79E';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.45;
  ctx.beginPath();
  ctx.ellipse(x, y - 6, 22, 10.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isWinter ? '#89B2C4' : '#4C8AA8';
  ctx.beginPath();
  ctx.ellipse(x, y - 6, 15.5, 7, 0, 0, Math.PI * 2);
  ctx.fill();

  const ripple = Math.sin(animTime * 2.6 + x) * 1.4;
  ctx.strokeStyle = 'rgba(232, 248, 255, 0.55)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.ellipse(x + ripple * 0.4, y - 6, 8.5, 3.2, 0, 0, Math.PI);
  ctx.stroke();

  ctx.fillStyle = '#855736';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.roundRect(x - 20, y - 40, 4.8, 34, 1.5);
  ctx.roundRect(x + 15.2, y - 40, 4.8, 34, 1.5);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = '#6E4527';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(x - 19, y - 28);
  ctx.lineTo(x + 19, y - 28);
  ctx.stroke();

  const sway = Math.sin(animTime * 1.8) * 1.4;
  ctx.strokeStyle = '#D7C39B';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x, y - 28);
  ctx.lineTo(x + sway, y - 16);
  ctx.stroke();

  ctx.fillStyle = '#9E6E44';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.roundRect(x - 4 + sway, y - 16, 8, 7.5, 1.5);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isWinter ? '#CAD8DF' : '#8C5234';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.55;
  ctx.beginPath();
  ctx.moveTo(x - 28, y - 34);
  ctx.lineTo(x, y - 52);
  ctx.lineTo(x + 28, y - 34);
  ctx.lineTo(x + 22, y - 31);
  ctx.lineTo(x, y - 44);
  ctx.lineTo(x - 22, y - 31);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

function drawMarketStall(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  season: Season,
  isSelected: boolean,
  nightStrength: number,
  realmIdentity: RealmIdentity | null = null
): void {
  const { x, y, buildProgress, complete } = structure;
  const isWinter = season === 'Inverno';
  const normProgress = buildProgress > 1 ? buildProgress / 100 : buildProgress;

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 12, 60, 34, animTime);
  }
  drawSoftGroundShadow(ctx, x + 2, y + 16, 52, 24, 0.24);

  if (!complete) {
    const siteSprite = getLoadedSprite('construction_site');
    if (siteSprite) {
      drawAnchoredSprite(ctx, siteSprite, x, y + 24, 108);
    } else {
      ctx.fillStyle = '#7E5434';
      ctx.strokeStyle = INK_OUTLINE;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.roundRect(x - 36, y + 2, 72, 12, 3);
      ctx.fill();
      ctx.stroke();
    }

    drawBuildProgressBar(ctx, x, y + 28, normProgress);
    ctx.restore();
    return;
  }

  const sprite = getLoadedSprite('market_stall');
  if (sprite) {
    const drawn = drawAnchoredSprite(ctx, sprite, x, y + 24, 116);
    // Lanterna de ferro pendurada no esteio direito do sprite: halo acolhedor à noite
    if (nightStrength > 0.12) {
      const lanX = drawn.left + drawn.drawW * 0.81;
      const lanY = drawn.top + drawn.drawH * 0.52;
      drawWarmRadialGlow(ctx, lanX, lanY, 28, 28, nightStrength * 0.72);
    }
    drawRealmShieldBadge(ctx, x, drawn.top + drawn.drawH * 0.34, realmIdentity);
    ctx.restore();
    return;
  }

  ctx.fillStyle = '#4B3626';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.35;
  ctx.beginPath();
  ctx.roundRect(x - 36, y - 30, 72, 36, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#B88856';
  ctx.beginPath();
  ctx.ellipse(x - 16, y - 16, 7, 10, -0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#C99B62';
  ctx.beginPath();
  ctx.arc(x + 14, y - 11, 7.5, Math.PI, 0);
  ctx.lineTo(x + 21.5, y - 4);
  ctx.lineTo(x + 6.5, y - 4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#875735';
  ctx.beginPath();
  ctx.roundRect(x - 38, y - 34, 5.5, 48, 1.5);
  ctx.roundRect(x + 32.5, y - 34, 5.5, 48, 1.5);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#9D693E';
  ctx.beginPath();
  ctx.roundRect(x - 40, y - 4, 80, 17, 3);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#BA8451';
  ctx.beginPath();
  ctx.roundRect(x - 42, y - 7, 84, 5.5, 2.5);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#D44A3A';
  ctx.beginPath();
  ctx.arc(x - 22, y - 9.5, 3.2, 0, Math.PI * 2);
  ctx.arc(x - 16, y - 9, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#DFAC54';
  ctx.beginPath();
  ctx.ellipse(x + 18, y - 9.2, 5.5, 3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#E5B53B';
  ctx.beginPath();
  ctx.arc(x, y + 4.5, 4.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  const stripeCount = 6;
  const awLeft = x - 44;
  const awW = 88;
  const sw = awW / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#C4573D' : '#F2E5C6';
    ctx.strokeStyle = INK_OUTLINE;
    ctx.lineWidth = 1.25;
    const sx = awLeft + i * sw;
    ctx.beginPath();
    ctx.moveTo(sx + 3, y - 44);
    ctx.lineTo(sx + sw + 3 - (i === stripeCount - 1 ? 6 : 0), y - 44);
    ctx.lineTo(sx + sw, y - 27);
    ctx.arc(sx + sw * 0.5, y - 27, sw * 0.5, 0, Math.PI);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  if (isWinter) {
    ctx.fillStyle = 'rgba(240, 248, 255, 0.36)';
    ctx.beginPath();
    ctx.roundRect(x - 41, y - 45, 82, 7, 3);
    ctx.fill();
  }

  const lanX = x + 35;
  const lanY = y - 22;
  if (nightStrength > 0.14) {
    drawWarmRadialGlow(ctx, lanX, lanY, 26, 26, nightStrength * 0.65);
  }
  ctx.fillStyle = nightStrength > 0.14 ? '#FFE27A' : '#E7BC5A';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.roundRect(lanX - 3, lanY - 4, 6, 7.5, 1.5);
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

function drawBlacksmithForge(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  season: Season,
  isSelected: boolean,
  nightStrength: number,
  realmIdentity: RealmIdentity | null = null
): void {
  const { x, y, buildProgress, complete, level } = structure;
  const isWinter = season === 'Inverno';
  const normProgress = buildProgress > 1 ? buildProgress / 100 : buildProgress;

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 14, 68, 36, animTime);
  }
  drawSoftGroundShadow(ctx, x + 2, y + 18, 58, 26, 0.25);

  if (!complete) {
    drawHouseUnderConstruction(ctx, x, y - 4, buildProgress, structure.woodTone || '#7B5436');
    ctx.restore();
    return;
  }

  const spriteKey = level >= 2 ? 'blacksmith_forge_lv2' : 'blacksmith_forge_lv1';
  const sprite = getLoadedSprite(spriteKey);
  const flicker = 0.8 + 0.2 * Math.sin(animTime * 8.4 + x * 0.05);

  // Brilho quente da fornalha (intensifica à noite e na Forja Rúnica Lv.2)
  drawWarmRadialGlow(
    ctx,
    x - 8,
    y + 2,
    (level >= 2 ? 48 : 38) * flicker,
    (level >= 2 ? 36 : 28) * flicker,
    (0.32 + nightStrength * 0.44) * flicker
  );

  if (sprite) {
    const drawn = drawAnchoredSprite(ctx, sprite, x, y + 28, level >= 2 ? 136 : 124);
    const chimAnchor = level >= 2 ? FORGE_CHIMNEY_ANCHORS.lv2 : FORGE_CHIMNEY_ANCHORS.lv1;
    drawChimneySmokeOverlay(
      ctx,
      drawn.left + drawn.drawW * chimAnchor.nx,
      drawn.top + drawn.drawH * chimAnchor.ny,
      animTime,
      x * 0.03,
      level >= 2 ? 50 : 44,
      0.66
    );
    if (level >= 2) {
      const runePulse = 0.45 + 0.35 * Math.sin(animTime * 3.4);
      ctx.fillStyle = `rgba(116, 224, 255, ${(0.28 * runePulse).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x + 12, y - 16, 10 + runePulse * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    drawRealmShieldBadge(ctx, x + 2, drawn.top + drawn.drawH * 0.38, realmIdentity);
    ctx.restore();
    return;
  }

  // Fallback Canvas 2D limpo da Forja (fornalha de pedra + bigorna + telheiro)
  ctx.fillStyle = '#7A746C';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x - 36, y - 34, 34, 44, 4);
  ctx.fill();
  ctx.stroke();

  // Boca incandescente da fornalha
  ctx.fillStyle = level >= 2 ? '#FF9436' : '#E86A2C';
  ctx.beginPath();
  ctx.arc(x - 19, y - 4, 9, Math.PI, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Bigorna de ferro
  ctx.fillStyle = '#4B5058';
  ctx.beginPath();
  ctx.roundRect(x + 10, y - 4, 20, 10, 2);
  ctx.fill();
  ctx.stroke();

  // Telheiro escuro
  ctx.fillStyle = isWinter ? '#CED8DD' : level >= 2 ? '#5A4A5E' : '#6A4E3A';
  ctx.beginPath();
  ctx.moveTo(x - 44, y - 32);
  ctx.lineTo(x, y - 54);
  ctx.lineTo(x + 44, y - 32);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (normProgress < 1) {
    drawBuildProgressBar(ctx, x, y + 22, normProgress);
  }
  drawRealmShieldBadge(ctx, x, y - 36, realmIdentity);
  ctx.restore();
}

function drawAdventurerGuild(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  season: Season,
  isSelected: boolean,
  nightStrength: number,
  realmIdentity: RealmIdentity | null = null
): void {
  const { x, y, buildProgress, complete, level } = structure;
  const isWinter = season === 'Inverno';
  const normProgress = buildProgress > 1 ? buildProgress / 100 : buildProgress;

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 14, 72, 38, animTime);
  }
  drawSoftGroundShadow(ctx, x + 2, y + 18, 62, 28, 0.26);

  if (!complete) {
    drawHouseUnderConstruction(ctx, x, y - 4, buildProgress, structure.woodTone || '#7B5436');
    ctx.restore();
    return;
  }

  if (nightStrength > 0.14) {
    drawWarmRadialGlow(ctx, x, y - 6, 52, 36, nightStrength * 0.45);
  }

  const spriteKey = level >= 2 ? 'guild_hall' : 'adventurer_guild_lv1';
  const sprite = getLoadedSprite(spriteKey) ?? getLoadedSprite('adventurer_guild_lv1');
  if (sprite) {
    const drawn = drawAnchoredSprite(ctx, sprite, x, y + 30, level >= 2 ? 152 : 138);
    drawRealmShieldBadge(ctx, x, drawn.top + drawn.drawH * 0.35, realmIdentity);
    ctx.restore();
    return;
  }

  // Fallback Canvas 2D da Guilda
  ctx.fillStyle = '#D9CEB8';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.roundRect(x - 42, y - 34, 84, 46, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isWinter ? '#CED8DD' : level >= 2 ? '#3F5678' : '#526582';
  ctx.beginPath();
  ctx.moveTo(x - 50, y - 32);
  ctx.lineTo(x, y - 64);
  ctx.lineTo(x + 50, y - 32);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Emblema de escudo na fachada
  if (realmIdentity) {
    drawRealmShieldBadge(ctx, x, y - 16, realmIdentity);
  } else {
    ctx.fillStyle = '#E5B53B';
    ctx.beginPath();
    ctx.arc(x, y - 16, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  if (normProgress < 1) {
    drawBuildProgressBar(ctx, x, y + 22, normProgress);
  }
  ctx.restore();
}

function drawGoblinCage(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  season: Season,
  isSelected: boolean,
  captiveAgent: Agent | null = null,
  captiveSelected = false
): void {
  const { x, y, captiveAgentId } = structure;
  const aliveCaptive = captiveAgent && captiveAgent.alive ? captiveAgent : null;
  const occupied = Boolean(captiveAgentId || aliveCaptive);

  ctx.save();
  if (isSelected || captiveSelected) {
    drawSelectionGlow(ctx, x, y + 10, 42, 22, animTime);
  }
  drawSoftGroundShadow(ctx, x + 1, y + 12, 34, 16, 0.24);

  const sprite =
    getLoadedSprite(occupied ? 'goblin_cage_occupied' : 'goblin_cage') ??
    getLoadedSprite('goblin_cage');
  if (sprite) {
    drawAnchoredSprite(ctx, sprite, x, y + 18, 76);
    if (aliveCaptive) {
      // Desenha a cativa sobre as tábuas internas e por trás das barras frontais
      const cageScale =
        aliveCaptive.lifeStage === 'child'
          ? 0.72
          : aliveCaptive.lifeStage === 'youth'
            ? 0.79
            : 0.84;
      ctx.save();
      ctx.translate(x - 1, y + 10);
      const calmMotion = {
        hopY: 0,
        swayX: Math.sin(animTime * 1.8) * 0.4,
        bodyTilt: 0,
        stretchX: 1,
        stretchY: 1,
        toolSwing: 0,
        toolThrust: 0,
        shadowScale: 1,
      };
      const drewRig = drawVillagerRig(ctx, {
        bodyH: 48 * cageScale,
        stridePhase: 0,
        speedRatio: 0,
        animTime,
        tunicColor: aliveCaptive.appearance.tunicColor,
        facing: aliveCaptive.facing || 1,
        agent: aliveCaptive,
        season,
        effectiveItem: 'none',
        motion: calmMotion,
        expression: 'tired',
      });
      if (!drewRig) {
        ctx.scale(cageScale * (aliveCaptive.facing || 1), cageScale);
        ctx.fillStyle = aliveCaptive.appearance.tunicColor;
        ctx.strokeStyle = INK_OUTLINE;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.roundRect(-7, -22, 14, 18, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = aliveCaptive.appearance.skinTone;
        ctx.beginPath();
        ctx.arc(0, -28, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();

      // Barras frontais e cadeado fechando a cela à frente da cativa
      const barXs = [x - 17, x - 6, x + 5, x + 16];
      for (const bx of barXs) {
        ctx.fillStyle = '#5B4028';
        ctx.strokeStyle = INK_OUTLINE;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.roundRect(bx - 1.4, y - 34, 2.8, 43, 1);
        ctx.fill();
        ctx.stroke();
      }
      ctx.fillStyle = '#4B4B52';
      ctx.strokeStyle = INK_OUTLINE;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(x + 11, y - 12, 7, 8, 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // Fallback Canvas 2D de jaula de madeira e ferro (inclui silhueta racial se ocupada)
  ctx.fillStyle = occupied ? 'rgba(180, 62, 42, 0.22)' : 'rgba(65, 50, 38, 0.2)';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.roundRect(x - 22, y - 32, 44, 42, 4);
  ctx.fill();
  ctx.stroke();

  if (aliveCaptive) {
    ctx.fillStyle = aliveCaptive.appearance.tunicColor;
    ctx.beginPath();
    ctx.roundRect(x - 7, y - 13, 14, 17, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = aliveCaptive.appearance.skinTone;
    ctx.beginPath();
    ctx.arc(x, y - 20, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (aliveCaptive.race === 'elf') {
      ctx.beginPath();
      ctx.moveTo(x - 6, y - 21);
      ctx.lineTo(x - 11, y - 24);
      ctx.lineTo(x - 5, y - 18);
      ctx.moveTo(x + 6, y - 21);
      ctx.lineTo(x + 11, y - 24);
      ctx.lineTo(x + 5, y - 18);
      ctx.fill();
    } else if (aliveCaptive.race === 'orc') {
      ctx.fillStyle = '#F2EAD7';
      ctx.fillRect(x - 3.5, y - 17, 1.5, 2.5);
      ctx.fillRect(x + 2, y - 17, 1.5, 2.5);
    }
  }

  for (let bx = -14; bx <= 14; bx += 7) {
    ctx.beginPath();
    ctx.moveTo(x + bx, y - 32);
    ctx.lineTo(x + bx, y + 10);
    ctx.stroke();
  }
  ctx.restore();
}

const GOBLIN_TENT_SPRITE_WIDTH = 108;
const GOBLIN_BANNER_SPRITE_HEIGHT = 82;

function drawGoblinTent(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  season: Season,
  isSelected: boolean,
  sleepingOccupants: number
): void {
  const { x, y, buildProgress, complete } = structure;
  const isWinter = season === 'Inverno';
  const normProgress = buildProgress > 1 ? buildProgress / 100 : buildProgress;

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 12, 56, 30, animTime);
  }
  drawSoftGroundShadow(ctx, x + 2, y + 14, 48, 22, 0.25);

  if (!complete) {
    const siteSprite = getLoadedSprite('construction_site');
    if (siteSprite) {
      drawAnchoredSprite(ctx, siteSprite, x, y + 20, 96);
    } else {
      ctx.strokeStyle = '#6A472B';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x - 32, y + 10);
      ctx.lineTo(x, y - 34);
      ctx.lineTo(x + 32, y + 10);
      ctx.stroke();
    }

    drawBuildProgressBar(ctx, x, y + 24, normProgress);
    ctx.restore();
    return;
  }

  const sprite = getLoadedSprite('goblin_tent');
  if (sprite) {
    const drawn = drawAnchoredSprite(ctx, sprite, x, y + 22, GOBLIN_TENT_SPRITE_WIDTH);
    if (isWinter) {
      ctx.fillStyle = 'rgba(240, 248, 255, 0.16)';
      ctx.beginPath();
      ctx.ellipse(x, drawn.top + drawn.drawH * 0.42, 34, 14, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (sleepingOccupants > 0) {
      drawSleepingZzz(ctx, x + 4, drawn.top + 8, animTime);
    }
    ctx.restore();
    return;
  }

  // Fallback Canvas 2D de tenda goblin costurada com peles e estacas
  ctx.fillStyle = isWinter ? '#9C9482' : '#8C623E';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(x - 42, y + 14);
  ctx.quadraticCurveTo(x - 24, y - 28, x, y - 42);
  ctx.quadraticCurveTo(x + 24, y - 28, x + 42, y + 14);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Remendo de couro e entrada escura
  ctx.fillStyle = '#A87A4D';
  ctx.beginPath();
  ctx.roundRect(x + 8, y - 16, 14, 12, 3);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#3B281B';
  ctx.beginPath();
  ctx.moveTo(x - 14, y + 14);
  ctx.quadraticCurveTo(x - 8, y - 10, x, y - 14);
  ctx.quadraticCurveTo(x + 8, y - 10, x + 14, y + 14);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (sleepingOccupants > 0) {
    drawSleepingZzz(ctx, x, y - 46, animTime);
  }
  ctx.restore();
}

function drawBanditTent(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  season: Season,
  isSelected: boolean
): void {
  const { x, y } = structure;
  const isWinter = season === 'Inverno';
  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 10, 52, 26, 0);
  }
  const drawCampfireEmbers = () => {
    if (structure.variant !== 0) return;
    const fx = x - 44;
    const fy = y + 20;
    ctx.fillStyle = '#3C281E';
    ctx.beginPath();
    ctx.ellipse(fx, fy, 8, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(244, 148, 56, 0.85)';
    ctx.beginPath();
    ctx.arc(fx, fy - 3, 3.8, 0, Math.PI * 2);
    ctx.fill();
  };

  const sprite = getLoadedSprite('bandit_tent');
  if (sprite) {
    const drawn = drawAnchoredSprite(ctx, sprite, x, y + 22, GOBLIN_TENT_SPRITE_WIDTH);
    if (isWinter) {
      ctx.fillStyle = 'rgba(240, 248, 255, 0.16)';
      ctx.beginPath();
      ctx.ellipse(x, drawn.top + drawn.drawH * 0.4, 34, 13, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    drawCampfireEmbers();
    ctx.restore();
    return;
  }
  // Fallback 2D caso o sprite ainda esteja carregando
  ctx.fillStyle = isWinter ? '#8D857B' : '#5B3A33';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(x - 44, y + 16);
  ctx.lineTo(x, y - 34);
  ctx.lineTo(x + 44, y + 16);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#2B1F1B';
  ctx.beginPath();
  ctx.moveTo(x - 14, y + 16);
  ctx.lineTo(x, y - 8);
  ctx.lineTo(x + 14, y + 16);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  drawCampfireEmbers();
  ctx.restore();
}

function drawGoblinBanner(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  isSelected: boolean
): void {
  const { x, y } = structure;
  const sway =
    Math.sin(animTime * 2.3 + x * 0.04) * 0.024 +
    Math.sin(animTime * 3.7 + x * 0.09) * 0.008;

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 8, 30, 16, animTime);
  }
  drawSoftGroundShadow(ctx, x + 2, y + 10, 22, 10, 0.24);

  const sprite =
    getTintedBannerSprite('goblin_banner', structure.roofColor || '#9E3428') ??
    getLoadedSprite('goblin_banner');
  if (sprite) {
    // `goblin_banner.webp` é estreito e alto (166×508) — calibrado por ALTURA (~82px)
    const aspect = sprite.width / Math.max(1, sprite.height);
    const targetWidth = GOBLIN_BANNER_SPRITE_HEIGHT * aspect;
    ctx.save();
    ctx.translate(x, y + 14);
    ctx.rotate(sway);
    drawAnchoredSprite(ctx, sprite, 0, 0, targetWidth);
    ctx.restore();
    ctx.restore();
    return;
  }

  // Fallback Canvas 2D de estandarte tribal goblin (mastro + flâmula carmesim + crânio)
  ctx.save();
  ctx.translate(x, y + 10);
  ctx.rotate(sway);

  ctx.strokeStyle = '#5E3E26';
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, -72);
  ctx.stroke();

  ctx.strokeStyle = '#6E4B2E';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-16, -58);
  ctx.lineTo(16, -58);
  ctx.stroke();

  ctx.fillStyle = '#9E342A';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-12, -57);
  ctx.lineTo(12, -57);
  ctx.lineTo(10, -24);
  ctx.lineTo(0, -16);
  ctx.lineTo(-10, -24);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Crânio estilizado no centro do estandarte
  ctx.fillStyle = '#EFE5CC';
  ctx.beginPath();
  ctx.arc(0, -40, 5.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.restore();
  ctx.restore();
}

const GOBLIN_TOTEM_SPRITE_HEIGHT = 78;
const CLAN_BANNER_SPRITE_HEIGHT = 76;

function drawGoblinTotem(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  isSelected: boolean
): void {
  const { x, y } = structure;
  const pulse = 0.65 + 0.35 * Math.sin(animTime * 2.8 + x * 0.05);

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 8, 30, 16, animTime);
  }
  drawSoftGroundShadow(ctx, x + 2, y + 10, 22, 10, 0.25);

  const sprite = getLoadedSprite('goblin_totem');
  if (sprite) {
    const aspect = sprite.width / Math.max(1, sprite.height);
    const targetWidth = GOBLIN_TOTEM_SPRITE_HEIGHT * aspect;
    const drawn = drawAnchoredSprite(ctx, sprite, x, y + 14, targetWidth);
    // Brilho xamânico discreto no topo do totem
    ctx.fillStyle = `rgba(92, 224, 128, ${(0.22 * pulse).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, drawn.top + drawn.drawH * 0.26, 7 + pulse * 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // Fallback Canvas 2D do totem tribal goblin
  ctx.fillStyle = '#5C3E27';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.roundRect(x - 6, y - 54, 12, 64, 3);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#E8DEC3';
  ctx.beginPath();
  ctx.arc(x, y - 56, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = `rgba(88, 226, 128, ${(0.75 * pulse).toFixed(2)})`;
  ctx.beginPath();
  ctx.arc(x - 2.6, y - 56, 1.8, 0, Math.PI * 2);
  ctx.arc(x + 2.6, y - 56, 1.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawClanBanner(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  isSelected: boolean,
  clanCrest: ClanCrest | null = null
): void {
  const { x, y } = structure;
  const effectiveCrest = clanCrest;
  const sway =
    Math.sin(animTime * 2.1 + x * 0.04) * 0.022 +
    Math.sin(animTime * 3.6 + x * 0.08) * 0.007;

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 8, 28, 15, animTime);
  }
  drawSoftGroundShadow(ctx, x + 2, y + 10, 20, 9, 0.23);

  const sprite = getClanBannerSprite(effectiveCrest) ?? getLoadedSprite('clan_banner');
  if (sprite) {
    const aspect = sprite.width / Math.max(1, sprite.height);
    const targetWidth = CLAN_BANNER_SPRITE_HEIGHT * aspect;
    ctx.save();
    ctx.translate(x, y + 14);
    ctx.rotate(sway);
    drawAnchoredSprite(ctx, sprite, 0, 0, targetWidth);
    ctx.restore();
    ctx.restore();
    return;
  }

  // Fallback Canvas 2D do estandarte do clã humano (ou bege quente com borda marrom sem clã ativo)
  ctx.save();
  ctx.translate(x, y + 10);
  ctx.rotate(sway);

  ctx.strokeStyle = '#6D4B30';
  ctx.lineWidth = 3.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, -68);
  ctx.stroke();

  ctx.fillStyle = effectiveCrest ? effectiveCrest.primaryColor : '#DEC9A4';
  ctx.strokeStyle = effectiveCrest ? INK_OUTLINE : '#6B482B';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-11, -56);
  ctx.lineTo(11, -56);
  ctx.lineTo(10, -24);
  ctx.lineTo(0, -16);
  ctx.lineTo(-10, -24);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (effectiveCrest) {
    drawClanCrestCanvas(ctx, effectiveCrest, 0, -39, 13);
  }

  ctx.restore();
  ctx.restore();
}

function drawSelectionGlow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  animTime: number
): void {
  const pulse = 0.65 + 0.25 * Math.sin(animTime * 4.5);
  ctx.save();
  ctx.strokeStyle = `rgba(244, 193, 78, ${pulse.toFixed(2)})`;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 246, 214, 0.85)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.ellipse(x, y, rx + 3, ry + 2, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawSleepingZzz(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  animTime: number
): void {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 3; i++) {
    const life = (animTime * 0.42 + i * 0.33) % 1;
    const zx = x + Math.sin(animTime * 1.9 + i * 2.1) * 5 + life * 9;
    const zy = y - life * 28;
    const alpha = Math.sin(life * Math.PI) * 0.92;
    const size = 9 + life * 5;
    ctx.font = `700 ${size.toFixed(1)}px "Plus Jakarta Sans", sans-serif`;
    ctx.strokeStyle = `rgba(43, 35, 28, ${(alpha * 0.78).toFixed(3)})`;
    ctx.lineWidth = 2.6;
    ctx.strokeText(i === 2 ? 'Z' : 'z', zx, zy);
    ctx.fillStyle = `rgba(232, 242, 255, ${alpha.toFixed(3)})`;
    ctx.fillText(i === 2 ? 'Z' : 'z', zx, zy);
  }
  ctx.restore();
}

function drawCampfire(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  isSelected: boolean,
  nightStrength: number
): void {
  const { x, y } = structure;

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 6, 56, 34, animTime);
  }

  // Halo radial quente sobre o chão (intensifica à noite)
  const flicker = 1 + Math.sin(animTime * 9.2) * 0.06 + Math.cos(animTime * 14.3) * 0.04;
  const glowRadius = (76 + nightStrength * 58) * flicker;
  drawWarmRadialGlow(ctx, x, y + 2, glowRadius, glowRadius * 0.7, 0.36 + nightStrength * 0.24);

  // Fogueira animada 4×1 da Onda 7 (prioridade) com fallback instantâneo para `campfire.webp`
  const campfireStrip = getLoadedSprite('campfire_strip');
  if (campfireStrip) {
    drawSoftGroundShadow(ctx, x + 2, y + 10, 44, 24, 0.24);
    const frameIdx = Math.floor(animTime * 7.2 + x * 0.03) & 3;
    drawStripFrameBottomAnchored(ctx, campfireStrip, 4, frameIdx, x, y + 14, 90, 0.85);

    // Fumaça sutil + faíscas luminosas subindo da ponta das chamas
    drawChimneySmokeOverlay(ctx, x, y - 26, animTime, x * 0.05, 36, 0.36);
    for (let i = 0; i < 6; i++) {
      const life = (animTime * 0.85 + i * 0.17) % 1;
      const ex = x + Math.sin(animTime * 4.2 + i * 2.1) * (5 + life * 11);
      const ey = y - 16 - life * 36;
      ctx.fillStyle = `rgba(255, 228, 134, ${(1 - life) * 0.94})`;
      ctx.beginPath();
      ctx.arc(ex, ey, 1.65 * (1 - life * 0.45), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
    return;
  }

  // Sprite pintado da fogueira (já inclui os 4 troncos de assento ao redor!)
  const sprite = getLoadedSprite('campfire');
  if (sprite) {
    drawSoftGroundShadow(ctx, x + 2, y + 10, 56, 31, 0.22);

    drawAnchoredSprite(ctx, sprite, x, y + 32, 114);

    // Chamas vivas sutis e cintilação animada sobre o miolo do sprite pintado
    const sway = Math.sin(animTime * 8.4) * 2.1;
    const hFlame = 18 * flicker;
    ctx.globalAlpha = 0.72;
    ctx.beginPath();
    ctx.moveTo(x - 6, y - 6);
    ctx.quadraticCurveTo(x - 7, y - 6 - hFlame * 0.55, x + sway, y - 6 - hFlame);
    ctx.quadraticCurveTo(x + 7, y - 6 - hFlame * 0.55, x + 6, y - 6);
    ctx.closePath();
    ctx.fillStyle = '#FFBE42';
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(x + sway * 0.35, y - 10, 3.2, 5.4 * flicker, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#FFF5C4';
    ctx.fill();
    ctx.globalAlpha = 1;

    // Fumaça leve subindo
    for (let i = 0; i < 3; i++) {
      const t = (animTime * 0.35 + i * 0.33) % 1;
      const sx = x + Math.sin(animTime * 1.6 + i * 2) * (3 + t * 8) + t * 5;
      const sy = y - 24 - t * 34;
      const alpha = Math.sin(t * Math.PI) * 0.28;
      ctx.fillStyle = `rgba(242, 236, 226, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, 3.4 + t * 6.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Faíscas luminosas subindo
    for (let i = 0; i < 6; i++) {
      const life = (animTime * 0.85 + i * 0.17) % 1;
      const ex = x + Math.sin(animTime * 4.2 + i * 2.1) * (5 + life * 11);
      const ey = y - 14 - life * 36;
      ctx.fillStyle = `rgba(255, 228, 134, ${(1 - life) * 0.94})`;
      ctx.beginPath();
      ctx.arc(ex, ey, 1.65 * (1 - life * 0.45), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
    return;
  }

  // Fallback procedural caso o sprite ainda não tenha carregado
  const seats = [
    { sx: x - 34, sy: y + 8, rot: -0.45 },
    { sx: x + 34, sy: y + 7, rot: 0.42 },
    { sx: x, sy: y - 25, rot: 0.04 },
  ];
  for (const seat of seats) {
    ctx.save();
    ctx.translate(seat.sx, seat.sy);
    ctx.rotate(seat.rot);
    ctx.fillStyle = 'rgba(42, 32, 22, 0.22)';
    ctx.beginPath();
    ctx.ellipse(1, 3.5, 13, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#875A3A';
    ctx.strokeStyle = INK_OUTLINE;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.roundRect(-12, -4, 24, 8, 3.5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#D9BE91';
    ctx.beginPath();
    ctx.ellipse(10.5, 0, 2.6, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  ctx.fillStyle = 'rgba(46, 34, 24, 0.22)';
  ctx.beginPath();
  ctx.ellipse(x + 2, y + 5, 24, 14, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#4B433E';
  ctx.beginPath();
  ctx.ellipse(x, y + 2, 15, 8.5, 0, 0, Math.PI * 2);
  ctx.fill();

  const stoneCount = 9;
  for (let i = 0; i < stoneCount; i++) {
    const angle = (i / stoneCount) * Math.PI * 2 + 0.2;
    const sx = x + Math.cos(angle) * 17;
    const sy = y + 2 + Math.sin(angle) * 10;
    ctx.fillStyle = i % 2 === 0 ? '#8E8A82' : '#A29D95';
    ctx.strokeStyle = INK_OUTLINE;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.ellipse(sx, sy, 5.6, 4.1, angle * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  const sway = Math.sin(animTime * 8.5) * 2.6;
  const h1 = 24 * flicker;
  ctx.beginPath();
  ctx.moveTo(x - 9.5, y + 1);
  ctx.quadraticCurveTo(x - 12, y - h1 * 0.55, x + sway, y - h1);
  ctx.quadraticCurveTo(x + 12, y - h1 * 0.55, x + 9.5, y + 1);
  ctx.closePath();
  ctx.fillStyle = '#E86A2C';
  ctx.fill();

  const h2 = 17 * flicker;
  ctx.beginPath();
  ctx.moveTo(x - 6, y + 1);
  ctx.quadraticCurveTo(x - 6.8, y - h2 * 0.5, x + sway * 0.7, y - h2);
  ctx.quadraticCurveTo(x + 6.8, y - h2 * 0.5, x + 6, y + 1);
  ctx.closePath();
  ctx.fillStyle = '#F7B733';
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(x + sway * 0.25, y - 4, 3.4, 5.2 * flicker, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#FFF6C8';
  ctx.fill();

  ctx.restore();
}

function drawHouse(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  season: Season,
  isSelected: boolean,
  nightStrength: number,
  sleepingOccupants: number,
  villageRace?: CivilizedRace
): void {
  const { x, y, buildProgress, complete, level, roofColor, woodTone, variant } = structure;

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 20, 72, 38, animTime);
  }

  // Sombra suave difusa ancorada na base da casa (~2.8x altura do habitante)
  drawSoftGroundShadow(ctx, x + 4, y + 22, level === 1 && complete ? 58 : level >= 3 ? 74 : 70, 32, 0.24);

  // 1. Obra em andamento (0%..99%) — usa sprite pintado `construction_site.png`
  if (!complete) {
    drawHouseUnderConstruction(ctx, x, y, buildProgress, woodTone);
    ctx.restore();
    return;
  }

  // 2. Casas não-humanas (Elfo / Anão / Orc) usam sprite racial em TODOS os níveis (Lv.1–3).
  // Enquanto o lazy load não conclui, caem no fluxo humano abaixo como fallback.
  if (villageRace && villageRace !== 'human') {
    const racialHouseKey: SpriteKey =
      villageRace === 'elf'
        ? 'house_elf'
        : villageRace === 'dwarf'
          ? 'house_dwarf'
          : 'house_orc';
    const racialSprite = getLoadedSprite(racialHouseKey);
    if (racialSprite) {
      const targetW =
        level <= 1 ? Math.round(138 * 0.86) : level >= 3 ? Math.round(138 * 1.08) : 138;
      const anchorY = level <= 1 ? y + 32 : level >= 3 ? y + 38 : y + 36;
      const drawn = drawAnchoredSprite(ctx, racialSprite, x, anchorY, targetW);

      const houseAnchor = HOUSE_CHIMNEY_ANCHORS[racialHouseKey];
      const chimX = drawn.left + drawn.drawW * houseAnchor.nx;
      const chimTopY = drawn.top + drawn.drawH * houseAnchor.ny;
      drawChimneySmokeOverlay(ctx, chimX, chimTopY, animTime, variant, level >= 3 ? 46 : 42, level >= 3 ? 0.58 : 0.54);

      if (nightStrength > 0.12) {
        const winX = drawn.left + drawn.drawW * 0.56;
        const winY = drawn.top + drawn.drawH * 0.64;
        const glowSize = level >= 3 ? 34 : level <= 1 ? 24 : 28;
        drawWarmRadialGlow(ctx, winX, winY, glowSize, glowSize, nightStrength * (level >= 3 ? 0.68 : 0.6));

        if (level >= 2) {
          const lanX = drawn.left + drawn.drawW * 0.19;
          const lanY = drawn.top + drawn.drawH * 0.56;
          drawWarmRadialGlow(ctx, lanX, lanY, 24, 24, nightStrength * 0.56);
        }
      }

      if (sleepingOccupants > 0) {
        drawSleepingZzz(ctx, x - 4, drawn.top + 8, animTime);
      }

      ctx.restore();
      return;
    }
  }

  // 3. Abrigo Primitivo Humano (Nível 1) — usa sprite pintado `hut_primitive.png`
  if (level === 1) {
    const hutSprite = getLoadedSprite('hut_primitive');
    if (hutSprite) {
      // Halo aconchegante na entrada do abrigo à noite
      if (nightStrength > 0.14) {
        drawWarmRadialGlow(ctx, x - 16, y + 8, 36, 36, nightStrength * 0.56);
      }

      const drawn = drawAnchoredSprite(ctx, hutSprite, x, y + 32, 114);

      if (sleepingOccupants > 0) {
        drawSleepingZzz(ctx, x + 2, drawn.top + 8, animTime);
      }
      ctx.restore();
      return;
    }
    // Fallback Canvas 2D para Abrigo Primitivo
    drawPrimitiveHutFallback(ctx, x, y, season, nightStrength);
    if (sleepingOccupants > 0) {
      drawSleepingZzz(ctx, x, y - 48, animTime);
    }
    ctx.restore();
    return;
  }

  // 4. Casa de Pedra Humana (Nível 3) ou Casa de Madeira Humana (Nível 2)
  // v0.35.0: Quintais produtivos (`coop`, `apiary`, `garden`) agora são desenhados no Y-sort principal
  // em `canvasRenderer.ts` fora do `footprintRadius` da casa.
  if (level >= 3) {
    const stoneSprite = getLoadedSprite('house_stone');
    if (stoneSprite) {
      const drawn = drawAnchoredSprite(ctx, stoneSprite, x, y + 38, 146);

      const chimX = drawn.left + drawn.drawW * HOUSE_CHIMNEY_ANCHORS.house_stone.nx;
      const chimTopY = drawn.top + drawn.drawH * HOUSE_CHIMNEY_ANCHORS.house_stone.ny;
      drawChimneySmokeOverlay(ctx, chimX, chimTopY, animTime, variant + 0.7, 44, 0.56);

      if (nightStrength > 0.12) {
        const winX = drawn.left + drawn.drawW * 0.56;
        const winY = drawn.top + drawn.drawH * 0.63;
        drawWarmRadialGlow(ctx, winX, winY, 30, 30, nightStrength * 0.64);
      }

      if (sleepingOccupants > 0) {
        drawSleepingZzz(ctx, x - 4, drawn.top + 8, animTime);
      }

      ctx.restore();
      return;
    }
  }

  const houseSprite = getLoadedSprite('house');
  if (houseSprite) {
    const drawn = drawAnchoredSprite(ctx, houseSprite, x, y + 36, 138);

    // Fumaça animada calibrada pela boca da chaminé
    const houseAnchor = HOUSE_CHIMNEY_ANCHORS.house;
    const chimX = drawn.left + drawn.drawW * houseAnchor.nx;
    const chimTopY = drawn.top + drawn.drawH * houseAnchor.ny;
    drawChimneySmokeOverlay(ctx, chimX, chimTopY, animTime, variant, 42, 0.54);

    // Brilho quente na janela frontal e na lanterna pendurada à noite
    if (nightStrength > 0.12) {
      const winX = drawn.left + drawn.drawW * 0.56;
      const winY = drawn.top + drawn.drawH * 0.64;
      drawWarmRadialGlow(ctx, winX, winY, 28, 28, nightStrength * 0.62);

      const lanX = drawn.left + drawn.drawW * 0.19;
      const lanY = drawn.top + drawn.drawH * 0.56;
      drawWarmRadialGlow(ctx, lanX, lanY, 24, 24, nightStrength * 0.58);
    }

    if (sleepingOccupants > 0) {
      drawSleepingZzz(ctx, x - 4, drawn.top + 8, animTime);
    }

    ctx.restore();
    return;
  }

  // Fallback Canvas 2D completo para Casa de Madeira/Pedra
  drawHouseSideGardenLeft(ctx, x, y, season);
  drawTimberHouseFallback(ctx, x, y, animTime, season, roofColor, woodTone, variant, nightStrength);
  if (sleepingOccupants > 0) {
    drawSleepingZzz(ctx, x, y - 68, animTime);
  }
  ctx.restore();
}

/**
 * Calcula posição desobstruída para o quintal produtivo fora do `footprintRadius` da casa:
 * tenta direita → esquerda → fundos, rejeitando colisões com outras construções, recursos ou rochas.
 */
export function resolveHouseBackyardPosition(
  house: Pick<Structure, 'id' | 'x' | 'y' | 'level'>,
  structures: readonly Pick<Structure, 'id' | 'x' | 'y'>[],
  resources: readonly Pick<ResourceNode, 'x' | 'y'>[] = [],
  rocks: readonly Pick<DecorProp, 'x' | 'y'>[] = []
): { x: number; y: number } {
  const footprintOffset = house.level >= 3 ? 98 : 92;
  const candidates: Array<{ x: number; y: number }> = [
    { x: house.x + footprintOffset, y: house.y + 18 },
    { x: house.x - footprintOffset, y: house.y + 18 },
    { x: house.x, y: house.y - 72 },
  ];
  const minStrDistSq = 68 * 68;
  const minObjDistSq = 36 * 36;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    let blocked = false;
    for (let s = 0; s < structures.length; s++) {
      const other = structures[s];
      if (other.id === house.id) continue;
      const dx = other.x - c.x;
      const dy = other.y - c.y;
      if (dx * dx + dy * dy < minStrDistSq) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;
    for (let r = 0; r < resources.length; r++) {
      const res = resources[r];
      const dx = res.x - c.x;
      const dy = res.y - c.y;
      if (dx * dx + dy * dy < minObjDistSq) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;
    for (let k = 0; k < rocks.length; k++) {
      const rk = rocks[k];
      const dx = rk.x - c.x;
      const dy = rk.y - c.y;
      if (dx * dx + dy * dy < minObjDistSq) {
        blocked = true;
        break;
      }
    }
    if (!blocked) return c;
  }
  return candidates[0];
}

/**
 * Renderiza o quintal produtivo (v0.35.0) em sprite WebP dedicado no Y-sort principal,
 * mantendo abelhas orbitando no apiário e 2–3 galinhas animadas com variantes de plumagem no galinheiro.
 */
export function drawHouseBackyardProp(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  kind: 'coop' | 'garden' | 'apiary',
  season: Season,
  animTime: number
): void {
  const spriteKey: SpriteKey =
    kind === 'coop'
      ? 'backyard_coop'
      : kind === 'apiary'
        ? 'backyard_apiary'
        : 'backyard_garden';
  const sprite = getLoadedSprite(spriteKey);

  ctx.save();
  if (sprite) {
    const targetW = kind === 'coop' ? 58 : kind === 'apiary' ? 52 : 56;
    drawSoftGroundShadow(ctx, bx, by + 6, targetW * 0.44, 10, 0.2);
    drawAnchoredSprite(ctx, sprite, bx, by + 10, targetW);
  } else {
    drawHouseBackyardMicroDetail(ctx, bx - 56, by - 18, kind, season, animTime);
  }

  // Galinhas animadas ao redor do galinheiro (`idle` caramelo / `peck` creme)
  if (kind === 'coop') {
    const idleBase = getLoadedSprite('animal_chicken_idle');
    const peckBase = getLoadedSprite('animal_chicken_peck');
    if (idleBase || peckBase) {
      const chickens = [
        { ox: -14, oy: 12, phase: 0.0, facing: 1, tint: '#A8643A' },
        { ox: 12, oy: 14, phase: 1.9, facing: -1, tint: '#F2ECE0' },
        { ox: 2, oy: 19, phase: 3.7, facing: 1, tint: undefined },
      ] as const;
      for (let i = 0; i < chickens.length; i++) {
        const ch = chickens[i];
        const peckCycle = Math.sin(animTime * 2.4 + bx * 0.07 + ch.phase);
        const isPecking = peckCycle > 0.35;
        const base = isPecking ? (peckBase ?? idleBase) : (idleBase ?? peckBase);
        if (!base) continue;
        const key: SpriteKey = isPecking ? 'animal_chicken_peck' : 'animal_chicken_idle';
        const spr = ch.tint
          ? (getTintedAgentSprite(key, 'chicken_plumage', ch.tint) ?? base)
          : base;
        const cw = 15;
        const chH = cw * (spr.height / Math.max(1, spr.width));
        const hop = Math.max(0, Math.sin(animTime * 3.8 + ch.phase)) * (isPecking ? 0.5 : 1.4);
        const wanderX = Math.sin(animTime * 0.65 + bx * 0.03 + ch.phase) * 3.5;
        ctx.save();
        ctx.translate(bx + ch.ox + wanderX, by + ch.oy - hop);
        if (ch.facing < 0) ctx.scale(-1, 1);
        ctx.drawImage(spr.source, -cw * 0.5, -chH * spr.contentBottomRatio, cw, chH);
        ctx.restore();
      }
    }
  }

  // Abelhas orbitando no apiário fora do Inverno
  if (kind === 'apiary' && season !== 'Inverno') {
    ctx.fillStyle = '#F5D061';
    for (let b = 0; b < 3; b++) {
      const beeAng = animTime * (2.2 + b * 0.45) + bx * 0.03 + b * 2.1;
      const rx = 14 + b * 3;
      const ry = 6 + (b % 2) * 3;
      ctx.beginPath();
      ctx.arc(
        bx + Math.cos(beeAng) * rx,
        by - 14 + Math.sin(beeAng * 1.45) * ry,
        1.35,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
  }

  ctx.restore();
}

/**
 * Fallback vetorial leve de Quintal Produtivo enquanto o sprite WebP ainda carrega.
 */
function drawHouseBackyardMicroDetail(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  kind: 'coop' | 'garden' | 'apiary',
  season: Season,
  animTime: number
): void {
  const bx = x + 56;
  const by = y + 18;
  ctx.save();
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = '#3B2F24';

  if (kind === 'coop') {
    ctx.fillStyle = 'rgba(138, 108, 72, 0.34)';
    ctx.beginPath();
    ctx.ellipse(bx, by + 4, 17, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#6E4C2E';
    ctx.beginPath();
    ctx.rect(bx - 13, by - 4, 24, 12);
    ctx.stroke();
    ctx.fillStyle = '#B88952';
    ctx.fillRect(bx - 12, by - 11, 10, 9);
    ctx.strokeStyle = '#3B2F24';
    ctx.strokeRect(bx - 12, by - 11, 10, 9);
    ctx.fillStyle = '#A85C3A';
    ctx.beginPath();
    ctx.moveTo(bx - 14, by - 10);
    ctx.lineTo(bx - 7, by - 16);
    ctx.lineTo(bx, by - 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (kind === 'garden') {
    ctx.fillStyle = season === 'Inverno' ? '#8C8175' : '#6F4E35';
    ctx.fillRect(bx - 14, by - 5, 26, 15);
    ctx.strokeStyle = '#5B402A';
    ctx.strokeRect(bx - 14, by - 5, 26, 15);
  } else {
    for (let i = 0; i < 2; i++) {
      const hx = bx - 6 + i * 11;
      const hy = by + (i === 0 ? 1 : 4);
      ctx.fillStyle = '#D9A74A';
      ctx.beginPath();
      ctx.ellipse(hx, hy, 4.4, 5.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    void animTime;
  }

  ctx.restore();
}

function drawHouseSideGardenLeft(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  season: Season
): void {
  const gx = x - 86;
  const gy = y + 2;

  // Pequena cerca rústica à esquerda
  ctx.strokeStyle = '#6C472B';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(gx - 2, gy - 8);
  ctx.lineTo(gx + 22, gy - 8);
  ctx.moveTo(gx - 2, gy - 3);
  ctx.lineTo(gx + 22, gy - 3);
  ctx.stroke();

  ctx.fillStyle = '#7E5434';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1;
  for (let i = 0; i < 3; i++) {
    ctx.fillRect(gx + i * 9.5, gy - 12, 3.2, 12);
    ctx.strokeRect(gx + i * 9.5, gy - 12, 3.2, 12);
  }

  // Mini canteiro de hortaliças
  ctx.fillStyle = '#7B5A3C';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.roundRect(gx, gy + 1, 24, 14, 3);
  ctx.fill();
  ctx.stroke();

  if (season !== 'Inverno') {
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 3; c++) {
        const px = gx + 5 + c * 7;
        const py = gy + 5 + r * 5.8;
        ctx.fillStyle = r === 0 ? '#547D3A' : '#709846';
        ctx.beginPath();
        ctx.arc(px, py, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

function drawPrimitiveHutFallback(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  season: Season,
  nightStrength: number
): void {
  const base = y + 18;
  ctx.fillStyle = season === 'Inverno' ? '#DDE4E2' : '#C89B58';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x - 42, base);
  ctx.quadraticCurveTo(x - 30, base - 42, x, base - 54);
  ctx.quadraticCurveTo(x + 30, base - 42, x + 42, base);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = nightStrength > 0.2 ? '#D99C4A' : '#3E2B1E';
  ctx.beginPath();
  ctx.moveTo(x - 14, base);
  ctx.quadraticCurveTo(x - 12, base - 24, x - 4, base - 26);
  ctx.quadraticCurveTo(x + 6, base - 24, x + 6, base);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function drawTimberHouseFallback(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  animTime: number,
  season: Season,
  roofColor: string,
  woodTone: string,
  variant: number,
  nightStrength: number
): void {
  const w = 88;
  const h = 46;
  const left = x - w * 0.5;
  const base = y + 20;
  const wallTop = base - h;

  ctx.fillStyle = '#8F8A7E';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(left - 3, base - 8, w + 6, 10, 3);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#EFE3C8';
  ctx.beginPath();
  ctx.rect(left, wallTop, w, h - 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = woodTone;
  ctx.fillRect(left + 1, base - 20, w - 2, 13);

  ctx.fillStyle = '#6E482D';
  ctx.fillRect(left, wallTop, 5.5, h - 6);
  ctx.fillRect(left + w - 5.5, wallTop, 5.5, h - 6);

  const doorW = 16;
  const doorH = 24;
  ctx.fillStyle = '#6F4428';
  ctx.beginPath();
  ctx.moveTo(x - doorW * 0.5, base - 7);
  ctx.lineTo(x - doorW * 0.5, base - 7 - doorH + 7);
  ctx.arc(x, base - 7 - doorH + 7, doorW * 0.5, Math.PI, 0);
  ctx.lineTo(x + doorW * 0.5, base - 7);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  const chimX = x + 26;
  const chimTopY = wallTop - 39;
  for (let i = 0; i < 4; i++) {
    const t = (animTime * 0.32 + i * 0.25 + variant * 0.13) % 1;
    ctx.fillStyle = `rgba(248, 245, 236, ${(Math.sin(t * Math.PI) * 0.44).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(chimX + 4 + t * 10, chimTopY - 4 - t * 40, 4 + t * 7.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#8F8880';
  ctx.beginPath();
  ctx.roundRect(chimX - 4.5, chimTopY, 12, 24, 2);
  ctx.fill();
  ctx.stroke();

  const roofPeakY = wallTop - 36;
  const roofOverhangX = 54;
  ctx.fillStyle = season === 'Inverno' ? '#E4ECEC' : roofColor;
  ctx.beginPath();
  ctx.moveTo(x - roofOverhangX, wallTop + 6);
  ctx.quadraticCurveTo(x - roofOverhangX + 6, wallTop - 16, x - roofOverhangX + 16, roofPeakY);
  ctx.lineTo(x + roofOverhangX - 16, roofPeakY);
  ctx.quadraticCurveTo(x + roofOverhangX - 6, wallTop - 16, x + roofOverhangX, wallTop + 6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (nightStrength > 0.15) {
    ctx.fillStyle = '#FFE38C';
    ctx.beginPath();
    ctx.roundRect(x + 16, wallTop + 11, 14, 12, 2.5);
    ctx.fill();
    ctx.stroke();
  }
}

function drawHouseUnderConstruction(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  progress: number,
  woodTone: string
): void {
  const pct = Math.max(0, Math.min(1, progress / 100));
  const base = y + 34;

  const siteSprite = getLoadedSprite('construction_site');
  let barY = base - 86;
  if (siteSprite) {
    const drawn = drawAnchoredSprite(ctx, siteSprite, x, base, 134);
    barY = drawn.top - 12;
  } else {
    const w = 84;
    const left = x - w * 0.5;
    ctx.fillStyle = '#9C968B';
    ctx.strokeStyle = INK_OUTLINE;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(left - 2, base - 18, w + 4, 10, 3);
    ctx.fill();
    ctx.stroke();

    const builtHeight = Math.max(8, pct * 42);
    ctx.fillStyle = woodTone;
    ctx.fillRect(left + 2, base - 17 - builtHeight, w - 4, builtHeight);
    ctx.strokeRect(left + 2, base - 17 - builtHeight, w - 4, builtHeight);
    barY = base - 74;
  }

  // Barra discreta de progresso posicionada acima do topo do canteiro (sem cobrir moradores/animais à frente)
  const barW = 72;
  const barH = 6.5;
  ctx.fillStyle = 'rgba(43, 34, 26, 0.86)';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.roundRect(x - barW * 0.5, barY, barW, barH, 3.25);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#EAB354';
  ctx.beginPath();
  ctx.roundRect(x - barW * 0.5 + 1.1, barY + 1.1, Math.max(4, (barW - 2.2) * pct), barH - 2.2, 2.2);
  ctx.fill();
}

export function drawResourceNode(
  ctx: CanvasRenderingContext2D,
  node: ResourceNode,
  animTime: number,
  season: Season
): void {
  if (node.kind === 'tree') {
    drawTree(ctx, node, animTime, season);
  } else if (node.kind === 'fruit_tree') {
    drawFruitTree(ctx, node, animTime, season);
  } else if (node.kind === 'ore_vein_iron' || node.kind === 'ore_vein_arcane') {
    drawOreVein(ctx, node, animTime, season);
  } else if (node.kind === 'herb_patch_wild') {
    drawHerbPatchWild(ctx, node, animTime, season);
  } else {
    drawBerryBush(ctx, node, animTime, season);
  }
}

function drawHerbalistHut(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  season: Season,
  isSelected: boolean,
  nightStrength: number,
  realmIdentity: RealmIdentity | null = null
): void {
  const { x, y, buildProgress, complete } = structure;
  const isWinter = season === 'Inverno';

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 12, 62, 34, animTime);
  }
  drawSoftGroundShadow(ctx, x + 2, y + 16, 52, 24, 0.24);

  if (!complete) {
    drawHouseUnderConstruction(ctx, x, y - 4, buildProgress, structure.woodTone || '#6F5841');
    ctx.restore();
    return;
  }

  if (nightStrength > 0.12) {
    drawWarmRadialGlow(ctx, x + 6, y + 4, 34, 24, 0.26 * nightStrength);
  }

  const sprite = getLoadedSprite('herbalist_hut');
  if (sprite) {
    const drawn = drawAnchoredSprite(ctx, sprite, x, y + 26, 118);
    drawRealmShieldBadge(ctx, x, drawn.top + drawn.drawH * 0.42, realmIdentity);
    ctx.restore();
    return;
  }

  // Fallback Canvas 2D limpo da Botica / Cabana do Ervanário
  ctx.fillStyle = '#B89B75';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.roundRect(x - 28, y - 20, 56, 34, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isWinter ? '#CFD9DD' : '#4E7454';
  ctx.beginPath();
  ctx.moveTo(x - 34, y - 16);
  ctx.lineTo(x, y - 44);
  ctx.lineTo(x + 34, y - 16);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Porta de madeira + raminho de ervas secas
  ctx.fillStyle = '#5F432C';
  ctx.beginPath();
  ctx.roundRect(x - 7, y - 6, 14, 20, 3);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#4C9A76';
  ctx.beginPath();
  ctx.arc(x + 15, y - 6, 5, 0, Math.PI * 2);
  ctx.fill();
  drawRealmShieldBadge(ctx, x, y - 24, realmIdentity);
  ctx.restore();
}

function drawWatchtowerWood(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  season: Season,
  isSelected: boolean,
  nightStrength: number,
  realmIdentity: RealmIdentity | null = null
): void {
  const { x, y, buildProgress, complete } = structure;
  const isWinter = season === 'Inverno';

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 12, 54, 30, animTime);
  }
  drawSoftGroundShadow(ctx, x + 2, y + 18, 44, 20, 0.26);

  if (!complete) {
    drawHouseUnderConstruction(ctx, x, y - 4, buildProgress, structure.woodTone || '#7C5838');
    ctx.restore();
    return;
  }

  if (nightStrength > 0.12) {
    drawWarmRadialGlow(ctx, x, y - 34, 42, 32, 0.34 * nightStrength);
  }

  const sprite = getLoadedSprite('watchtower_wood');
  if (sprite) {
    const drawn = drawAnchoredSprite(ctx, sprite, x, y + 26, 126);
    if (structure.assignedWatcherId) {
      // Pequeno sinalizador âmbar discreto indicando vigia ativo no posto
      ctx.fillStyle = '#F6C94E';
      ctx.strokeStyle = INK_OUTLINE;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(x + 14, y - 58, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    drawRealmShieldBadge(ctx, x, drawn.top + drawn.drawH * 0.44, realmIdentity);
    ctx.restore();
    return;
  }

  // Fallback Canvas 2D limpo da Torre de Vigia
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.5;
  ctx.fillStyle = '#7A5434';
  ctx.fillRect(x - 16, y - 38, 6, 54);
  ctx.strokeRect(x - 16, y - 38, 6, 54);
  ctx.fillRect(x + 10, y - 38, 6, 54);
  ctx.strokeRect(x + 10, y - 38, 6, 54);

  // Plataforma e parapeito
  ctx.fillStyle = '#9C7148';
  ctx.beginPath();
  ctx.roundRect(x - 24, y - 52, 48, 18, 3);
  ctx.fill();
  ctx.stroke();

  // Telhado inclinado
  ctx.fillStyle = isWinter ? '#CFD9DD' : '#5B4330';
  ctx.beginPath();
  ctx.moveTo(x - 28, y - 52);
  ctx.lineTo(x, y - 74);
  ctx.lineTo(x + 28, y - 52);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  drawRealmShieldBadge(ctx, x, y - 43, realmIdentity);
  ctx.restore();
}

function drawOutpostShelter(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  season: Season,
  isSelected: boolean,
  nightStrength: number,
  realmIdentity: RealmIdentity | null = null
): void {
  const { x, y, buildProgress, complete } = structure;
  const isWinter = season === 'Inverno';

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 12, 58, 32, animTime);
  }
  drawSoftGroundShadow(ctx, x + 2, y + 16, 48, 22, 0.24);

  if (!complete) {
    drawHouseUnderConstruction(ctx, x, y - 4, buildProgress, structure.woodTone || '#866242');
    ctx.restore();
    return;
  }

  if (nightStrength > 0.12) {
    drawWarmRadialGlow(ctx, x + 10, y + 6, 44, 30, 0.34 * nightStrength);
  }

  const sprite = getLoadedSprite('outpost_shelter');
  if (sprite) {
    const drawn = drawAnchoredSprite(ctx, sprite, x, y + 24, 112);
    drawRealmShieldBadge(ctx, x, drawn.top + drawn.drawH * 0.42, realmIdentity);
    ctx.restore();
    return;
  }

  // Fallback Canvas 2D limpo do Posto Avançado
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.4;
  ctx.fillStyle = '#946B45';
  ctx.beginPath();
  ctx.roundRect(x - 26, y - 18, 52, 30, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isWinter ? '#D3DCE0' : '#6A533C';
  ctx.beginPath();
  ctx.moveTo(x - 32, y - 14);
  ctx.lineTo(x, y - 38);
  ctx.lineTo(x + 32, y - 14);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  drawRealmShieldBadge(ctx, x, y - 22, realmIdentity);
  ctx.restore();
}

function drawMemorialFlowers(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  count: number
): void {
  const n = Math.min(2, Math.max(0, Math.floor(count)));
  if (n <= 0) return;

  for (let i = 0; i < n; i++) {
    const fx = i === 0 ? x - 7 : x + 8;
    const fy = i === 0 ? y + 7 : y + 6;
    ctx.fillStyle = '#4B7D3E';
    ctx.beginPath();
    ctx.ellipse(fx, fy + 1.8, 2.8, 1.2, i === 0 ? -0.3 : 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = i === 0 ? '#E8B84B' : '#F4ECE0';
    ctx.beginPath();
    ctx.arc(fx, fy, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = i === 0 ? '#B86A28' : '#E2A93B';
    ctx.beginPath();
    ctx.arc(fx, fy, 0.9, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawMemorialGravestone(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  season: Season,
  isSelected: boolean
): void {
  const { x, y } = structure;
  const isWinter = season === 'Inverno';
  const flowers = structure.flowersCount ?? 0;

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 6, 30, 18, animTime);
  }
  drawSoftGroundShadow(ctx, x + 1, y + 7, 18, 8, 0.22);

  const sprite = getLoadedSprite('memorial_gravestone');
  if (sprite) {
    drawAnchoredSprite(ctx, sprite, x, y + 12, 48);
    drawMemorialFlowers(ctx, x, y, flowers);
    ctx.restore();
    return;
  }

  // Fallback Canvas 2D limpo de lápide de pedra
  ctx.fillStyle = isWinter ? '#B8C2C8' : '#8E8B84';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(x - 9, y + 6);
  ctx.lineTo(x - 9, y - 12);
  ctx.arc(x, y - 12, 9, Math.PI, 0);
  ctx.lineTo(x + 9, y + 6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Flores deixadas por visitantes (até 2; fallback mantém ao menos 1 discretinha)
  drawMemorialFlowers(ctx, x, y, Math.max(1, flowers));
  ctx.restore();
}

function drawMemorialFamilyTomb(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  season: Season,
  isSelected: boolean,
  clanCrest: ClanCrest | null = null
): void {
  const { x, y } = structure;
  const isWinter = season === 'Inverno';
  const flowers = structure.flowersCount ?? 0;

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 8, 44, 24, animTime);
  }
  drawSoftGroundShadow(ctx, x + 1, y + 10, 26, 12, 0.28);

  const sprite = getLoadedSprite('memorial_family_tomb');
  if (sprite) {
    drawAnchoredSprite(ctx, sprite, x, y + 14, 56);

    // Pintar a cor e o emblema do clã centralizados dentro da moldura lisa do escudo frontal do sprite
    if (clanCrest) {
      drawClanCrestCanvas(ctx, clanCrest, x, y - 10, 11);
    }
    drawMemorialFlowers(ctx, x, y + 2, flowers);

    ctx.restore();
    return;
  }

  // Fallback Canvas 2D limpo de mausoléu familiar
  ctx.fillStyle = isWinter ? '#A8B2B8' : '#7D7A74';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.4;

  ctx.beginPath();
  ctx.roundRect(x - 18, y - 14, 36, 24, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isWinter ? '#C4CDD2' : '#8E8B84';
  ctx.beginPath();
  ctx.moveTo(x - 20, y - 14);
  ctx.lineTo(x, y - 26);
  ctx.lineTo(x + 20, y - 14);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (clanCrest) {
    drawClanCrestCanvas(ctx, clanCrest, x, y - 2, 10);
  }
  drawMemorialFlowers(ctx, x, y + 2, flowers);

  ctx.restore();
}

function drawHerbPatchWild(
  ctx: CanvasRenderingContext2D,
  node: ResourceNode,
  animTime: number,
  season: Season
): void {
  const { x, y, scale, amount } = node;
  const depleted = amount <= 0;
  const sway = Math.sin(animTime * 2.2 + x * 0.08) * 1.1;

  ctx.save();
  ctx.translate(x, y);
  drawSoftGroundShadow(ctx, 1 * scale, 4 * scale, 16 * scale, 7 * scale, depleted ? 0.1 : 0.2);

  if (depleted) {
    ctx.globalAlpha = 0.45;
  }

  const sprite = getLoadedSprite('herb_patch_wild');
  if (sprite) {
    drawAnchoredSprite(ctx, sprite, sway * 0.5, 9 * scale, 42 * scale);
    ctx.restore();
    return;
  }

  // Fallback Canvas 2D limpo de moita de ervas medicinais
  ctx.scale(scale, scale);
  ctx.fillStyle = season === 'Inverno' ? '#587A68' : '#3F8456';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.ellipse(-6 + sway * 0.4, -2, 8, 5, -0.2, 0, Math.PI * 2);
  ctx.ellipse(6 + sway * 0.4, -1, 8, 5, 0.25, 0, Math.PI * 2);
  ctx.ellipse(sway * 0.6, -6, 9, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (!depleted) {
    ctx.fillStyle = '#8FE3B8';
    ctx.beginPath();
    ctx.arc(-4 + sway * 0.5, -7, 2.2, 0, Math.PI * 2);
    ctx.arc(4 + sway * 0.5, -5, 2.0, 0, Math.PI * 2);
    ctx.arc(sway * 0.5, -10, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawOreVein(
  ctx: CanvasRenderingContext2D,
  node: ResourceNode,
  animTime: number,
  season: Season
): void {
  const { x, y, scale, kind, amount } = node;
  const depleted = amount <= 0;
  const isArcane = kind === 'ore_vein_arcane';

  ctx.save();
  ctx.translate(x, y);
  drawSoftGroundShadow(ctx, 2 * scale, 5 * scale, 26 * scale, 11 * scale, depleted ? 0.14 : 0.24);

  if (depleted) {
    ctx.globalAlpha = 0.52;
  }

  const sprite = getLoadedSprite(isArcane ? 'ore_vein_arcane' : 'ore_vein_iron');
  if (sprite) {
    drawAnchoredSprite(ctx, sprite, 0, 12 * scale, 60 * scale);
    if (!depleted && isArcane) {
      const pulse = 0.5 + 0.5 * Math.sin(animTime * 3.1 + x * 0.05);
      ctx.fillStyle = `rgba(118, 228, 255, ${(0.24 * pulse).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(0, -10 * scale, (11 + pulse * 3) * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  // Fallback vetorial de veio mineral (ferro ou cristal arcano)
  ctx.scale(scale, scale);
  ctx.fillStyle = season === 'Inverno' ? '#8A9096' : '#73767B';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-20, 6);
  ctx.lineTo(-14, -12);
  ctx.lineTo(2, -17);
  ctx.lineTo(18, -7);
  ctx.lineTo(20, 6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (!depleted) {
    ctx.fillStyle = isArcane ? '#6CE0FF' : '#B9C4D0';
    ctx.beginPath();
    ctx.moveTo(-7, -2);
    ctx.lineTo(-2, -13);
    ctx.lineTo(4, -3);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

export function drawLootPouch(
  ctx: CanvasRenderingContext2D,
  pouch: LootPouch,
  animTime: number
): void {
  if (pouch.claimed) return;
  const { x, y, isHighRarity } = pouch;
  const bob = Math.sin(animTime * 3.2 + x * 0.09) * 1.4;

  ctx.save();
  drawSoftGroundShadow(ctx, x, y + 4, 13, 6, 0.24);

  if (isHighRarity) {
    const pulse = 0.68 + 0.32 * Math.sin(animTime * 4.2 + x * 0.1);
    drawWarmRadialGlow(ctx, x, y - 4, 18 * pulse, 13 * pulse, 0.36 * pulse);
    ctx.strokeStyle = `rgba(255, 224, 118, ${(0.52 * pulse).toFixed(2)})`;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(x, y + 2, 13 + pulse * 2.0, 6.8 + pulse * 1.0, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  const sprite = getLoadedSprite('loot_pouch');
  if (sprite) {
    drawAnchoredSprite(ctx, sprite, x, y + 6 + bob, isHighRarity ? 30 : 25);
    ctx.restore();
    return;
  }

  // Fallback vetorial de saquinho de couro amarrado
  ctx.fillStyle = isHighRarity ? '#C58A2C' : '#96683C';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.ellipse(x, y - 2 + bob, 7.5, 6.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isHighRarity ? '#FFE484' : '#D5B26E';
  ctx.fillRect(x - 3.5, y - 8.5 + bob, 7, 2.6);
  ctx.restore();
}

/**
 * Desenha rochas pintadas (`rock_01`) ancoradas corretamente no Y-sorting,
 * com espelhamento horizontal e variação natural de escala (0.80–1.25).
 */
export function drawPaintedRock(
  ctx: CanvasRenderingContext2D,
  prop: DecorProp,
  season: Season
): void {
  const { x, y, scale, kind, color } = prop;
  const flip = prop.flipX ?? 1;
  ctx.save();
  ctx.translate(x, y);

  if (kind === 'coastal_rock') {
    ctx.strokeStyle = 'rgba(242, 250, 252, 0.46)';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.ellipse(0, 4 * scale, 26 * scale, 11.5 * scale, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  drawSoftGroundShadow(ctx, 2 * scale, 4 * scale, 25 * scale, 10.5 * scale, 0.23);

  const rockSprite = getLoadedSprite('rock_01');
  if (rockSprite) {
    ctx.save();
    ctx.scale(flip, 1);
    const drawn = drawAnchoredSprite(ctx, rockSprite, 0, 10 * scale, 54 * scale);
    if (season === 'Inverno') {
      ctx.fillStyle = 'rgba(240, 248, 252, 0.22)';
      ctx.beginPath();
      ctx.ellipse(
        0,
        drawn.top + drawn.drawH * 0.28,
        drawn.drawW * 0.28,
        drawn.drawH * 0.14,
        0,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
    ctx.restore();
    ctx.restore();
    return;
  }

  // Fallback vetorial harmonizado caso o sprite ainda não tenha carregado
  ctx.scale(scale * flip, scale);
  ctx.fillStyle = color || '#8F8A7E';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-16, 4);
  ctx.quadraticCurveTo(-15, -9, -3, -12);
  ctx.quadraticCurveTo(12, -10, 16, 3);
  ctx.quadraticCurveTo(5, 8, -16, 4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = 'rgba(130, 158, 72, 0.55)';
  ctx.beginPath();
  ctx.ellipse(-4, -7.5, 6.2, 2.8, -0.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawPaintedStump(
  ctx: CanvasRenderingContext2D,
  scale: number
): void {
  ctx.fillStyle = 'rgba(38, 36, 26, 0.22)';
  ctx.beginPath();
  ctx.ellipse(2, 4, 21 * scale, 10 * scale, 0, 0, Math.PI * 2);
  ctx.fill();

  const stumpSprite = getLoadedSprite('tree_stump');
  if (stumpSprite) {
    drawAnchoredSprite(ctx, stumpSprite, 0, 10 * scale, 52 * scale);
    return;
  }

  // Fallback Canvas 2D para o toco
  ctx.fillStyle = '#7E5438';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.roundRect(-8.5 * scale, -7.5 * scale, 17 * scale, 10.5 * scale, 3);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#DEC193';
  ctx.beginPath();
  ctx.ellipse(0, -7 * scale, 8.5 * scale, 3.8 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawTree(
  ctx: CanvasRenderingContext2D,
  node: ResourceNode,
  animTime: number,
  season: Season
): void {
  const {
    x,
    y,
    scale,
    variant,
    swayOffset,
    hitFlash,
    treeStage,
    fallProgress,
    fallDirection,
    growthProgress,
    shakeTimer,
  } = node;

  ctx.save();
  ctx.translate(x, y);

  // Estágio 1: Toco de árvore cortada (`tree_stump.png`)
  if (treeStage === 'stump') {
    drawPaintedStump(ctx, scale);
    ctx.restore();
    return;
  }

  // Árvores usam sprites pintados (carregamento lazy para swamp/amber/ash; fallback dedicado para ash)
  const treeKey =
    variant === 'swamp'
      ? 'tree_swamp'
      : variant === 'amber'
        ? 'tree_amber_grove'
        : variant === 'ash'
          ? 'tree_ash_dead'
          : variant === 'pine'
            ? 'tree_pine'
            : 'tree_oak';
  const treeSprite =
    getLoadedSprite(treeKey) ??
    (variant === 'swamp' || variant === 'amber' ? getLoadedSprite('tree_oak') : null);
  const birchWidthFactor = variant === 'birch' ? 0.88 : 1.0;
  const targetWidth =
    (variant === 'swamp'
      ? 128
      : variant === 'amber'
        ? 122
        : variant === 'ash'
          ? 116
          : variant === 'pine'
            ? 104
            : 118) *
    scale *
    birchWidthFactor;

  // Estágio 2: Árvore tombando ao ser derrubada!
  if (treeStage === 'falling') {
    drawPaintedStump(ctx, scale);

    const t = Math.max(0, Math.min(1, fallProgress));
    const eased = t * t; // Aceleração gravitacional natural
    const angle = fallDirection * eased * 1.46;
    const alpha = t < 0.62 ? 1 : Math.max(0, 1 - (t - 0.62) / 0.38);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.rotate(angle);
    if (treeSprite) {
      drawAnchoredSprite(ctx, treeSprite, 0, 8 * scale, targetWidth);
    } else {
      drawTreeFallback(ctx, variant, scale, 0, season);
    }
    ctx.restore();
    ctx.restore();
    return;
  }

  // Estágio 3: Muda / Broto em crescimento (`growthProgress`: 0..1)
  if (treeStage === 'sapling') {
    const g = Math.max(0, Math.min(1, growthProgress));
    if (g < 0.24 || !treeSprite) {
      // Broto ilustrado recém-nascido no solo
      const sproutScale = (0.55 + g * 2.2) * scale;
      ctx.fillStyle = 'rgba(38, 46, 26, 0.2)';
      ctx.beginPath();
      ctx.ellipse(0, 2, 10 * sproutScale, 4.5 * sproutScale, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#6A472C';
      ctx.lineWidth = 2.4 * sproutScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 1);
      ctx.quadraticCurveTo(-1, -8 * sproutScale, 0, -16 * sproutScale);
      ctx.stroke();

      ctx.fillStyle =
        variant === 'amber'
          ? '#D18E38'
          : variant === 'ash'
            ? '#9A8A70'
            : season === 'Outono'
              ? '#C78A3C'
              : '#6A9440';
      ctx.strokeStyle = INK_OUTLINE;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.ellipse(-5 * sproutScale, -14 * sproutScale, 5.2 * sproutScale, 3.1 * sproutScale, -0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(5 * sproutScale, -15 * sproutScale, 5.2 * sproutScale, 3.1 * sproutScale, 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      return;
    }

    const growScale = 0.26 + ((g - 0.24) / 0.76) * 0.74;
    const saplingSway = Math.sin(animTime * 1.65 + swayOffset) * 0.022;
    ctx.fillStyle = 'rgba(36, 44, 24, 0.2)';
    ctx.beginPath();
    ctx.ellipse(4 * scale * growScale, 5 * scale * growScale, 34 * scale * growScale, 15 * scale * growScale, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(0, 11 * scale * growScale);
    ctx.rotate(saplingSway);
    drawAnchoredSprite(ctx, treeSprite, 0, 0, targetWidth * growScale);
    ctx.restore();
    ctx.restore();
    return;
  }

  // Estágio 4: Árvore adulta (com balanço ao vento ancorado na base + tremor vivo a cada machadada!)
  const activeShake = Math.max(shakeTimer, hitFlash);
  const shakeX =
    activeShake > 0 ? Math.sin(activeShake * 68) * 4.8 * Math.min(1, activeShake / 0.34) : 0;
  const swayAngle =
    Math.sin(animTime * 1.2 + swayOffset) * 0.017 +
    Math.sin(animTime * 2.35 + swayOffset * 1.7) * 0.006;

  // Sombra elíptica suave ancorada na raiz
  ctx.fillStyle = 'rgba(34, 42, 24, 0.24)';
  ctx.beginPath();
  ctx.ellipse(6 * scale, 6 * scale, 38 * scale, 16 * scale, 0, 0, Math.PI * 2);
  ctx.fill();

  if (treeSprite) {
    ctx.save();
    ctx.translate(shakeX, 13 * scale);
    // Suave balanço natural ancorado na raiz (zero distorção da base)
    ctx.rotate(swayAngle);
    const drawn = drawAnchoredSprite(ctx, treeSprite, 0, 0, targetWidth);

    // Halo sutil de luz dourada de Outono ou geada leve de Inverno na copa (sem box!)
    if (season === 'Outono' && variant !== 'pine' && variant !== 'ash') {
      ctx.fillStyle =
        variant === 'amber'
          ? 'rgba(232, 168, 54, 0.14)'
          : variant === 'birch'
            ? 'rgba(230, 178, 66, 0.16)'
            : 'rgba(208, 118, 44, 0.15)';
      ctx.beginPath();
      ctx.ellipse(0, drawn.top + drawn.drawH * 0.38, drawn.drawW * 0.34, drawn.drawH * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (season === 'Inverno') {
      ctx.fillStyle = variant === 'ash' ? 'rgba(236, 244, 248, 0.12)' : 'rgba(242, 248, 252, 0.2)';
      ctx.beginPath();
      ctx.ellipse(0, drawn.top + drawn.drawH * 0.24, drawn.drawW * 0.28, drawn.drawH * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
    ctx.restore();
    return;
  }

  // Fallback Canvas 2D se sprite ainda estiver carregando
  ctx.translate(shakeX, 0);
  drawTreeFallback(ctx, variant, scale, Math.sin(animTime * 1.4 + swayOffset) * 1.8, season);
  ctx.restore();
}

function drawTreeFallback(
  ctx: CanvasRenderingContext2D,
  variant: ResourceNode['variant'],
  scale: number,
  sway: number,
  season: Season
): void {
  ctx.save();
  ctx.scale(scale, scale);

  ctx.fillStyle = '#754C30';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-9, 4);
  ctx.quadraticCurveTo(-6, -4, -5, -28);
  ctx.lineTo(5, -28);
  ctx.quadraticCurveTo(6, -4, 10, 4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (variant === 'ash') {
    ctx.strokeStyle = INK_OUTLINE;
    ctx.lineCap = 'round';
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(-1, -24);
    ctx.quadraticCurveTo(-11, -36, -18, -46);
    ctx.moveTo(1, -26);
    ctx.quadraticCurveTo(10, -37, 17, -45);
    ctx.moveTo(0, -27);
    ctx.quadraticCurveTo(-2, -40, 4, -52);
    ctx.stroke();

    ctx.strokeStyle = '#7B7268';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(-1, -24);
    ctx.quadraticCurveTo(-11, -36, -18, -46);
    ctx.moveTo(1, -26);
    ctx.quadraticCurveTo(10, -37, 17, -45);
    ctx.moveTo(0, -27);
    ctx.quadraticCurveTo(-2, -40, 4, -52);
    ctx.stroke();

    ctx.restore();
    return;
  }

  const isAmber = variant === 'amber';
  const darkLeaf = isAmber
    ? '#9A5624'
    : season === 'Outono'
      ? '#8C4C28'
      : season === 'Inverno'
        ? '#62796F'
        : '#3C5E2E';
  const midLeaf = isAmber
    ? '#C87C2E'
    : season === 'Outono'
      ? '#C07234'
      : season === 'Inverno'
        ? '#839A90'
        : '#587E3C';
  const brightLeaf = isAmber
    ? '#E7AE45'
    : season === 'Outono'
      ? '#E2A448'
      : season === 'Inverno'
        ? '#DCE6E9'
        : '#7CA04E';

  if (variant === 'pine') {
    const tiers = [
      { y: -23, w: 28, h: 25 },
      { y: -40, w: 23, h: 23 },
      { y: -55, w: 16, h: 20 },
    ];
    for (let i = 0; i < tiers.length; i++) {
      const t = tiers[i];
      ctx.beginPath();
      ctx.moveTo(sway, t.y - t.h);
      ctx.lineTo(t.w, t.y);
      ctx.lineTo(-t.w, t.y);
      ctx.closePath();
      ctx.fillStyle = i === 0 ? darkLeaf : midLeaf;
      ctx.fill();
      ctx.stroke();
    }
  } else {
    const puffs = [
      { px: sway - 14, py: -32, r: 16.5 },
      { px: sway + 14, py: -31, r: 15.5 },
      { px: sway, py: -46, r: 20 },
    ];
    ctx.fillStyle = INK_OUTLINE;
    for (const p of puffs) {
      ctx.beginPath();
      ctx.arc(p.px, p.py, p.r + 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = darkLeaf;
    for (const p of puffs) {
      ctx.beginPath();
      ctx.arc(p.px, p.py, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = midLeaf;
    ctx.beginPath();
    ctx.arc(sway - 10, -35, 13, 0, Math.PI * 2);
    ctx.arc(sway + 10, -34, 12, 0, Math.PI * 2);
    ctx.arc(sway, -47, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = brightLeaf;
    ctx.beginPath();
    ctx.arc(sway - 6, -49, 10, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawFruitTree(
  ctx: CanvasRenderingContext2D,
  node: ResourceNode,
  animTime: number,
  season: Season
): void {
  const { x, y, scale, flipX, amount, maxAmount, swayOffset, hitFlash, shakeTimer } = node;
  const phase = getForageSpritePhase(amount, maxAmount);
  const spriteKey =
    phase === 'full'
      ? 'tree_fruit_full'
      : phase === 'half'
        ? 'tree_fruit_half'
        : 'tree_fruit_empty';
  const sprite = getLoadedSprite(spriteKey);

  const activeShake = Math.max(shakeTimer, hitFlash);
  const shakeX =
    activeShake > 0 ? Math.sin(activeShake * 62) * 3.8 * Math.min(1, activeShake / 0.3) : 0;
  const swayAngle =
    Math.sin(animTime * 1.28 + swayOffset) * 0.016 +
    Math.sin(animTime * 2.4 + swayOffset * 1.5) * 0.005;

  ctx.save();
  ctx.translate(x, y);

  // Sombra suave ancorada na base da macieira
  drawSoftGroundShadow(ctx, 4 * scale, 6 * scale, 35 * scale, 14.5 * scale, 0.24);

  if (sprite) {
    ctx.save();
    ctx.translate(shakeX, 12 * scale);
    ctx.rotate(swayAngle);
    ctx.scale(flipX || 1, 1);
    const drawn = drawAnchoredSprite(ctx, sprite, 0, 0, 108 * scale);

    if (season === 'Outono') {
      ctx.fillStyle = 'rgba(214, 134, 48, 0.14)';
      ctx.beginPath();
      ctx.ellipse(
        0,
        drawn.top + drawn.drawH * 0.36,
        drawn.drawW * 0.34,
        drawn.drawH * 0.26,
        0,
        0,
        Math.PI * 2
      );
      ctx.fill();
    } else if (season === 'Inverno') {
      ctx.fillStyle = 'rgba(242, 248, 252, 0.2)';
      ctx.beginPath();
      ctx.ellipse(
        0,
        drawn.top + drawn.drawH * 0.24,
        drawn.drawW * 0.28,
        drawn.drawH * 0.15,
        0,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    ctx.restore();
    ctx.restore();
    return;
  }

  // Fallback vetorial para árvore frutífera com 3 fases de frutos
  ctx.translate(shakeX, 0);
  ctx.scale(flipX || 1, 1);
  drawTreeFallback(ctx, 'oak', scale * 0.92, Math.sin(animTime * 1.4 + swayOffset) * 1.5, season);
  if (phase !== 'empty') {
    const spots = [
      { ax: -14, ay: -36 },
      { ax: -4, ay: -48 },
      { ax: 8, ay: -42 },
      { ax: 14, ay: -32 },
      { ax: -2, ay: -32 },
      { ax: 4, ay: -52 },
    ];
    const count = phase === 'full' ? spots.length : 3;
    for (let i = 0; i < count; i++) {
      const a = spots[i];
      ctx.fillStyle = '#CE3C32';
      ctx.strokeStyle = INK_OUTLINE;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(a.ax * scale, a.ay * scale, 3.2 * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawBerryBush(
  ctx: CanvasRenderingContext2D,
  node: ResourceNode,
  animTime: number,
  season: Season
): void {
  const { x, y, scale, flipX, amount, maxAmount, swayOffset, hitFlash, shakeTimer } = node;
  const phase = getForageSpritePhase(amount, maxAmount);
  const spriteKey =
    phase === 'full' ? 'bush_full' : phase === 'half' ? 'bush_half' : 'bush_empty';
  const sprite = getLoadedSprite(spriteKey);

  const activeShake = Math.max(shakeTimer, hitFlash);
  const shake =
    activeShake > 0 ? Math.sin(activeShake * 62) * 2.8 * Math.min(1, activeShake / 0.28) : 0;
  const swayShear = Math.sin(animTime * 1.85 + swayOffset) * 0.024;

  ctx.save();
  ctx.translate(x, y);

  drawSoftGroundShadow(ctx, 1.5 * scale, 3 * scale, 21 * scale, 9.5 * scale, 0.23);

  if (sprite) {
    ctx.save();
    ctx.translate(shake, 0);
    ctx.transform(1, 0, swayShear, 1, 0, 0);
    ctx.scale(flipX || 1, 1);
    const drawn = drawAnchoredSprite(ctx, sprite, 0, 7 * scale, 48 * scale);

    if (season === 'Inverno') {
      ctx.fillStyle = 'rgba(242, 248, 252, 0.22)';
      ctx.beginPath();
      ctx.ellipse(
        0,
        drawn.top + drawn.drawH * 0.24,
        drawn.drawW * 0.3,
        drawn.drawH * 0.16,
        0,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    ctx.restore();
    ctx.restore();
    return;
  }

  // Fallback vetorial em Canvas 2D se o sprite ainda estiver carregando
  const sway = Math.sin(animTime * 1.9 + swayOffset) * 0.7;
  ctx.translate(shake, 0);
  ctx.scale(scale * (flipX || 1), scale);

  const darkGreen = season === 'Outono' ? '#586430' : season === 'Inverno' ? '#5E756A' : '#3C592C';
  const midGreen = season === 'Outono' ? '#75823E' : season === 'Inverno' ? '#7A9186' : '#577A3A';
  const brightGreen = season === 'Outono' ? '#95A14E' : season === 'Inverno' ? '#A4B9AE' : '#7B9D4D';

  const lobes = [
    { lx: -9 + sway * 0.5, ly: -5, r: 10 },
    { lx: 9 + sway * 0.5, ly: -5, r: 9.5 },
    { lx: sway, ly: -11.5, r: 11.5 },
  ];

  ctx.fillStyle = INK_OUTLINE;
  for (const l of lobes) {
    ctx.beginPath();
    ctx.arc(l.lx, l.ly, l.r + 1.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = darkGreen;
  for (const l of lobes) {
    ctx.beginPath();
    ctx.arc(l.lx, l.ly, l.r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = midGreen;
  ctx.beginPath();
  ctx.arc(-7 + sway * 0.5, -7, 8, 0, Math.PI * 2);
  ctx.arc(7 + sway * 0.5, -7, 7.5, 0, Math.PI * 2);
  ctx.arc(sway, -12, 9.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = brightGreen;
  ctx.beginPath();
  ctx.arc(-4 + sway, -13, 6.2, 0, Math.PI * 2);
  ctx.arc(4.5 + sway, -11.5, 4.8, 0, Math.PI * 2);
  ctx.fill();

  if (phase !== 'empty') {
    const berrySpots = [
      { bx: -8.5, by: -9 },
      { bx: 0, by: -14.5 },
      { bx: 7.5, by: -8 },
      { bx: -2, by: -5 },
      { bx: 5, by: -13.5 },
      { bx: -6, by: -4 },
    ];
    const visibleCount = phase === 'full' ? berrySpots.length : 3;
    for (let i = 0; i < visibleCount; i++) {
      const b = berrySpots[i];
      ctx.fillStyle = '#C93836';
      ctx.strokeStyle = INK_OUTLINE;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.arc(b.bx + sway, b.by, 2.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FFB8B0';
      ctx.beginPath();
      ctx.arc(b.bx + sway - 0.9, b.by - 0.9, 0.95, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

const CAMP_TENT_SPRITE_WIDTH = 114;

/**
 * Renderiza a barraca portátil armada por um habitante durante expedições (`agent.activeCamp`).
 * - Usa `camp_tent.webp` (~114px de largura, carregamento lazy sob demanda) com fallback Canvas 2D.
 * - Exibe anel de seleção dourado quando o habitante acampado está selecionado e `zZ` suave.
 */
export function drawCampTent(
  ctx: CanvasRenderingContext2D,
  camp: ActiveCampTent,
  animTime: number,
  season: Season,
  isSelected: boolean,
  nightStrength = 0
): void {
  const { x, y } = camp;
  const isWinter = season === 'Inverno';

  ctx.save();

  if (isSelected) {
    ctx.strokeStyle = 'rgba(244, 200, 92, 0.92)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(x, y + 10, 58, 28, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(244, 200, 92, 0.14)';
    ctx.fill();
  }

  drawSoftGroundShadow(ctx, x, y + 13, 52, 22, 0.25);

  const sprite = getLoadedSprite('camp_tent');
  if (sprite) {
    const { top, drawH } = drawAnchoredSprite(
      ctx,
      sprite,
      x,
      y + 18,
      CAMP_TENT_SPRITE_WIDTH
    );

    if (isWinter) {
      ctx.fillStyle = 'rgba(242, 249, 255, 0.16)';
      ctx.beginPath();
      ctx.ellipse(x - 10, top + drawH * 0.42, 34, 15, -0.08, 0, Math.PI * 2);
      ctx.fill();
    }

    // Cintilação sutil na fogueirinha de pedras à direita do sprite
    const firePulse = 0.72 + Math.sin(animTime * 11 + x * 0.1) * 0.22;
    ctx.fillStyle = `rgba(255, 186, 78, ${(0.22 + nightStrength * 0.24) * firePulse})`;
    ctx.beginPath();
    ctx.arc(x + 30, y + 8, 9 + firePulse * 3, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Fallback Canvas 2D artesanal enquanto o WebP lazy carrega
    ctx.fillStyle = isWinter ? '#DFDACB' : '#E7D4AE';
    ctx.strokeStyle = INK_OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 42, y + 12);
    ctx.lineTo(x - 14, y - 34);
    ctx.lineTo(x + 14, y + 12);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Abertura escura da barraca
    ctx.fillStyle = '#4B3726';
    ctx.beginPath();
    ctx.moveTo(x - 24, y + 12);
    ctx.lineTo(x - 14, y - 14);
    ctx.lineTo(x - 4, y + 12);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Fogueirinha de pedras ao lado direito
    ctx.fillStyle = '#7D746A';
    ctx.beginPath();
    ctx.ellipse(x + 28, y + 10, 12, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const flameH = 9 + Math.sin(animTime * 10 + x) * 2;
    ctx.fillStyle = '#F28A30';
    ctx.beginPath();
    ctx.moveTo(x + 23, y + 9);
    ctx.quadraticCurveTo(x + 28, y + 9 - flameH * 1.4, x + 33, y + 9);
    ctx.closePath();
    ctx.fill();
  }

  // Indicador discreto de Descanso Longo (zZ) flutuando sobre a barraca
  const zPhase = (animTime * 0.9 + x * 0.03) % 1;
  const zAlpha = Math.sin(zPhase * Math.PI) * 0.85;
  if (zAlpha > 0.08) {
    ctx.save();
    ctx.globalAlpha = zAlpha;
    ctx.font = '700 11px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = INK_OUTLINE;
    ctx.fillStyle = '#FFF5D6';
    const zx = x - 14 + Math.sin(zPhase * Math.PI * 2) * 3;
    const zy = y - 42 - zPhase * 14;
    ctx.strokeText('zZ', zx, zy);
    ctx.fillText('zZ', zx, zy);
    ctx.restore();
  }

  ctx.restore();
}

/**
 * Desenha props pintados de bioma periférico em Y-sorting (`frost_shrub`, `swamp_reeds`,
 * `swamp_mushrooms`, `ruins_pillar`) usando carregamento estritamente lazy com fallback Canvas 2D.
 */
export function drawBiomeDecorProp(
  ctx: CanvasRenderingContext2D,
  prop: DecorProp,
  animTime: number,
  season: Season
): void {
  const { x, y, kind, scale } = prop;
  const flip = prop.flipX ?? 1;
  const isWinter = season === 'Inverno';

  ctx.save();
  ctx.translate(x, y);

  if (kind === 'frost_shrub') {
    drawSoftGroundShadow(ctx, 2 * scale, 4 * scale, 24 * scale, 10 * scale, 0.22);
    const sprite = getLoadedSprite('highland_frost_shrub');
    if (sprite) {
      ctx.save();
      ctx.scale(flip, 1);
      const drawn = drawAnchoredSprite(ctx, sprite, 0, 10 * scale, 64 * scale);
      if (isWinter) {
        ctx.fillStyle = 'rgba(242, 248, 252, 0.2)';
        ctx.beginPath();
        ctx.ellipse(
          0,
          drawn.top + drawn.drawH * 0.28,
          drawn.drawW * 0.3,
          drawn.drawH * 0.16,
          0,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      ctx.restore();
    } else {
      ctx.scale(scale * flip, scale);
      ctx.fillStyle = '#8F8D84';
      ctx.strokeStyle = INK_OUTLINE;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(-9, 1, 9, 6, -0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#738C85';
      ctx.beginPath();
      ctx.arc(3, -5, 11, 0, Math.PI * 2);
      ctx.arc(-5, -3, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (kind === 'swamp_reeds') {
    drawSoftGroundShadow(ctx, 1 * scale, 4 * scale, 22 * scale, 9 * scale, 0.2);
    const swayShear = Math.sin(animTime * 1.7 + x * 0.025) * 0.032;
    const sprite = getLoadedSprite('swamp_reeds');
    if (sprite) {
      ctx.save();
      ctx.transform(1, 0, swayShear, 1, 0, 0);
      ctx.scale(flip, 1);
      drawAnchoredSprite(ctx, sprite, 0, 10 * scale, 58 * scale);
      ctx.restore();
    } else {
      const sway = Math.sin(animTime * 1.8 + x * 0.03) * 2.2;
      ctx.scale(scale * flip, scale);
      ctx.strokeStyle = isWinter ? '#6E7F6B' : '#53783A';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      for (const bx of [-7, -2, 3, 8]) {
        ctx.beginPath();
        ctx.moveTo(bx, 3);
        ctx.quadraticCurveTo(bx + sway * 0.6, -12, bx + sway, -24);
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  if (kind === 'swamp_mushrooms') {
    drawSoftGroundShadow(ctx, 1 * scale, 3 * scale, 16 * scale, 7 * scale, 0.21);
    const sprite = getLoadedSprite('swamp_mushrooms');
    if (sprite) {
      ctx.save();
      ctx.scale(flip, 1);
      const drawn = drawAnchoredSprite(ctx, sprite, 0, 7 * scale, 38 * scale);
      if (isWinter) {
        ctx.fillStyle = 'rgba(240, 248, 252, 0.22)';
        ctx.beginPath();
        ctx.ellipse(
          0,
          drawn.top + drawn.drawH * 0.25,
          drawn.drawW * 0.26,
          drawn.drawH * 0.14,
          0,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      ctx.restore();
    } else {
      ctx.scale(scale * flip, scale);
      ctx.fillStyle = '#DED3B6';
      ctx.strokeStyle = INK_OUTLINE;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(-3, -6, 6, 8, 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#758246';
      ctx.beginPath();
      ctx.ellipse(0, -7, 9, 4.5, 0, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (kind === 'ruins_pillar') {
    drawSoftGroundShadow(ctx, 4 * scale, 5 * scale, 24 * scale, 11 * scale, 0.27);
    const sprite = getLoadedSprite('ruins_pillar_arch');
    if (sprite) {
      ctx.save();
      ctx.scale(flip, 1);
      const drawn = drawAnchoredSprite(ctx, sprite, 0, 10 * scale, 48 * scale);
      if (isWinter) {
        ctx.fillStyle = 'rgba(242, 248, 252, 0.22)';
        ctx.beginPath();
        ctx.ellipse(
          0,
          drawn.top + drawn.drawH * 0.12,
          drawn.drawW * 0.26,
          drawn.drawH * 0.08,
          0,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      ctx.restore();
    } else {
      ctx.scale(scale * flip, scale);
      ctx.fillStyle = '#8F8A7C';
      ctx.strokeStyle = INK_OUTLINE;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(-11, -3, 22, 8, 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#9F9A8A';
      ctx.beginPath();
      ctx.moveTo(-7, -3);
      ctx.lineTo(-7, -42);
      ctx.lineTo(1, -48);
      ctx.lineTo(7, -38);
      ctx.lineTo(7, -3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = 'rgba(98, 128, 66, 0.65)';
      ctx.beginPath();
      ctx.ellipse(-3, -24, 5, 3, 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (kind === 'alpine_boulder') {
    drawSoftGroundShadow(ctx, 3 * scale, 5 * scale, 32 * scale, 13 * scale, 0.25);
    const sprite = getLoadedSprite('alpine_boulder_cluster');
    if (sprite) {
      ctx.save();
      ctx.scale(flip, 1);
      const drawn = drawAnchoredSprite(ctx, sprite, 0, 12 * scale, 74 * scale);
      if (isWinter) {
        ctx.fillStyle = 'rgba(242, 248, 252, 0.24)';
        ctx.beginPath();
        ctx.ellipse(
          0,
          drawn.top + drawn.drawH * 0.24,
          drawn.drawW * 0.34,
          drawn.drawH * 0.14,
          0,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      ctx.restore();
    } else {
      ctx.scale(scale * flip, scale);
      ctx.fillStyle = '#7E807B';
      ctx.strokeStyle = INK_OUTLINE;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-24, 5);
      ctx.quadraticCurveTo(-22, -16, -4, -20);
      ctx.quadraticCurveTo(18, -17, 24, 4);
      ctx.quadraticCurveTo(6, 10, -24, 5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#9EA19B';
      ctx.beginPath();
      ctx.ellipse(12, 2, 11, 7, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (kind === 'wildflower_patch') {
    drawSoftGroundShadow(ctx, 1 * scale, 3 * scale, 18 * scale, 8 * scale, 0.2);
    const sprite = getLoadedSprite('wildflower_patch');
    if (sprite) {
      ctx.save();
      ctx.scale(flip, 1);
      drawAnchoredSprite(ctx, sprite, 0, 6 * scale, 42 * scale);
      ctx.restore();
    } else {
      ctx.scale(scale * flip, scale);
      ctx.fillStyle = '#689842';
      ctx.beginPath();
      ctx.ellipse(0, 0, 12, 6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (kind === 'fallen_log_moss') {
    drawSoftGroundShadow(ctx, 2 * scale, 4 * scale, 24 * scale, 10 * scale, 0.24);
    const sprite = getLoadedSprite('fallen_log_moss');
    if (sprite) {
      ctx.save();
      ctx.scale(flip, 1);
      drawAnchoredSprite(ctx, sprite, 0, 8 * scale, 52 * scale);
      ctx.restore();
    } else {
      ctx.scale(scale * flip, scale);
      ctx.fillStyle = '#7A5434';
      ctx.beginPath();
      ctx.roundRect(-16, -6, 32, 12, 4);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (kind === 'ancient_waystone') {
    drawSoftGroundShadow(ctx, 3 * scale, 5 * scale, 20 * scale, 9 * scale, 0.26);
    const sprite = getLoadedSprite('ancient_waystone');
    if (sprite) {
      ctx.save();
      ctx.scale(flip, 1);
      drawAnchoredSprite(ctx, sprite, 0, 10 * scale, 58 * scale);
      ctx.restore();
    } else {
      ctx.scale(scale * flip, scale);
      ctx.fillStyle = '#8F8A7C';
      ctx.beginPath();
      ctx.roundRect(-8, -28, 16, 32, 4);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (kind === 'broken_statue') {
    drawSoftGroundShadow(ctx, 4 * scale, 6 * scale, 26 * scale, 12 * scale, 0.28);
    const sprite = getLoadedSprite('broken_statue');
    if (sprite) {
      ctx.save();
      ctx.scale(flip, 1);
      drawAnchoredSprite(ctx, sprite, 0, 10 * scale, 54 * scale);
      ctx.restore();
    } else {
      ctx.scale(scale * flip, scale);
      ctx.fillStyle = '#9B988E';
      ctx.beginPath();
      ctx.ellipse(0, 0, 14, 8, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (kind === 'bone_pile_camp') {
    drawSoftGroundShadow(ctx, 2 * scale, 4 * scale, 20 * scale, 9 * scale, 0.22);
    const sprite = getLoadedSprite('bone_pile_camp');
    if (sprite) {
      ctx.save();
      ctx.scale(flip, 1);
      drawAnchoredSprite(ctx, sprite, 0, 7 * scale, 44 * scale);
      ctx.restore();
    } else {
      ctx.scale(scale * flip, scale);
      ctx.fillStyle = '#DDD6C4';
      ctx.beginPath();
      ctx.ellipse(0, 0, 10, 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  ctx.restore();
}

/**
 * Desenha decals planos no chão periférico (abaixo dos pés de personagens e estruturas),
 * usando sprites lazy (`swamp_mud_pool`, `ruins_flagstone`) com fallback Canvas 2D suave.
 */
export function drawGroundBiomeDecal(
  ctx: CanvasRenderingContext2D,
  prop: DecorProp,
  season: Season
): void {
  const { x, y, kind, scale } = prop;
  const flip = prop.flipX ?? 1;
  const isWinter = season === 'Inverno';

  ctx.save();
  ctx.translate(x, y);

  if (kind === 'swamp_mud') {
    const sprite = getLoadedSprite('swamp_mud_pool');
    if (sprite) {
      ctx.save();
      ctx.scale(flip, 1);
      ctx.globalAlpha = isWinter ? 0.78 : 0.92;
      drawAnchoredSprite(ctx, sprite, 0, 22 * scale, 92 * scale);
      ctx.restore();
    } else {
      ctx.scale(scale * flip, scale);
      ctx.fillStyle = isWinter ? 'rgba(96, 118, 116, 0.55)' : 'rgba(66, 78, 52, 0.62)';
      ctx.beginPath();
      ctx.ellipse(0, 0, 34, 15, 0.1, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isWinter ? 'rgba(136, 162, 166, 0.42)' : 'rgba(84, 108, 72, 0.46)';
      ctx.beginPath();
      ctx.ellipse(-4, -2, 20, 8, 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (kind === 'ruins_flagstone') {
    const sprite = getLoadedSprite('ruins_flagstone');
    if (sprite) {
      ctx.save();
      ctx.scale(flip, 1);
      ctx.globalAlpha = isWinter ? 0.85 : 0.95;
      drawAnchoredSprite(ctx, sprite, 0, 20 * scale, 86 * scale);
      ctx.restore();
    } else {
      ctx.scale(scale * flip, scale);
      ctx.fillStyle = '#8F8A7B';
      ctx.strokeStyle = INK_OUTLINE;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(-22, -9, 20, 12, 3);
      ctx.roundRect(1, -6, 19, 11, 3);
      ctx.roundRect(-10, 4, 21, 10, 3);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  ctx.restore();
}

/**
 * Renderiza a Caravana do Mercador Itinerante (`merchant_wagon.webp`) e o mercador
 * visitante trajando mochila, túnica e chapéu de mercador ao lado da carroça.
 * Zero `shadowBlur` e zero `ctx.filter` para manter 60 FPS no mobile.
 */
export function drawMerchantCaravan(
  ctx: CanvasRenderingContext2D,
  caravan: MerchantCaravanState,
  animTime: number,
  season: Season,
  isSelected: boolean,
  nightStrength: number
): void {
  const { x, y, phase, facing } = caravan;
  const isMoving = phase === 'arriving' || phase === 'departing';
  const bounce = isMoving ? Math.abs(Math.sin(animTime * 7.2)) * 2.1 : 0;
  const axleRock = isMoving ? Math.sin(animTime * 3.6) * 0.018 : 0;

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 12, 74, 34, animTime);
  }
  drawSoftGroundShadow(ctx, x + 2, y + 14, 62, 24, 0.27);

  if (nightStrength > 0.14) {
    drawWarmRadialGlow(ctx, x + facing * 28, y - 14, 72, 48, nightStrength * 0.42);
  }

  const wagonSprite = getLoadedSprite('merchant_wagon');
  ctx.save();
  ctx.translate(x, y + 16 - bounce);
  ctx.scale(facing, 1);
  if (axleRock !== 0) ctx.rotate(axleRock);
  ctx.translate(0, -16);
  if (wagonSprite) {
    drawAnchoredSprite(ctx, wagonSprite, 0, 22, 134);
  } else {
    // Fallback Canvas 2D da carroça coberta
    ctx.fillStyle = '#E8DBC2';
    ctx.strokeStyle = INK_OUTLINE;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, -18, 36, Math.PI, 0);
    ctx.lineTo(36, 4);
    ctx.lineTo(-36, 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#7E5332';
    ctx.beginPath();
    ctx.roundRect(-42, 0, 84, 14, 3);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#4B3321';
    for (const wx of [-24, 24]) {
      ctx.beginPath();
      ctx.arc(wx, 14, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  if (season === 'Inverno') {
    ctx.fillStyle = 'rgba(242, 248, 255, 0.24)';
    ctx.beginPath();
    ctx.ellipse(0, -34, 30, 8, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Viajante da Caravana renderizado em TODAS as fases (`arriving`, `parked`, `departing`)
  // enquanto `travelerAlive !== false`, usando o traje exclusivo (`isCaravanTraveler: true`).
  if (caravan.travelerAlive !== false) {
    const travelerFacing = caravan.travelerFacing ?? facing;
    const mx = phase === 'parked' ? x + 50 : x + facing * 52;
    const my = y + 14;
    const walkPhase = caravan.travelerWalkPhase ?? animTime * 4.2;
    const stepBob = isMoving && !caravan.ambushActive
      ? Math.abs(Math.sin(walkPhase)) * 2.1
      : Math.sin(animTime * 2.4 + x * 0.03) * 0.7;

    drawSoftGroundShadow(ctx, mx, my + 2, 11, 5, 0.24);
    ctx.save();
    ctx.translate(mx, my - stepBob);

    const syntheticTraveler = getCaravanTravelerPaperDollProxy(caravan, isMoving);
    const merchantMotion = {
      hopY: 0,
      swayX: 0,
      bodyTilt: isMoving && !caravan.ambushActive ? Math.sin(walkPhase) * 0.04 : 0,
      stretchX: 1,
      stretchY: 1,
      toolSwing: isMoving && !caravan.ambushActive ? Math.sin(walkPhase) * 0.45 : 0,
      toolThrust: 0,
      shadowScale: 1,
    };
    const drawnRig = drawVillagerRig(ctx, {
      bodyH: 48,
      stridePhase: walkPhase,
      speedRatio: isMoving && !caravan.ambushActive ? 0.65 : 0,
      animTime,
      tunicColor: syntheticTraveler.appearance.tunicColor,
      facing: travelerFacing,
      agent: syntheticTraveler,
      season,
      effectiveItem: syntheticTraveler.heldItem,
      motion: merchantMotion,
      expression: caravan.ambushActive ? 'focused' : 'happy',
      isMerchantCaravan: true,
    });

    if (!drawnRig) {
      ctx.scale(travelerFacing, 1);
      // Fallback simples enquanto rigsheet carrega
      ctx.fillStyle = '#3A6B5C';
      ctx.strokeStyle = INK_OUTLINE;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(-7, -20, 14, 18, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#EBC8A4';
      ctx.beginPath();
      ctx.arc(0, -25, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#6E4526';
      ctx.beginPath();
      ctx.ellipse(0, -29, 9, 3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  ctx.restore();
}

let cachedCaravanTravelerProxy: Agent | null = null;

function getCaravanTravelerPaperDollProxy(
  caravan: MerchantCaravanState,
  isMoving: boolean
): Agent {
  let proxy = cachedCaravanTravelerProxy;
  if (!proxy) {
    proxy = {
      id: 'caravan_traveler_proxy',
      name: caravan.merchantName,
      species: 'human',
      villageId: 'caravan',
      gender: 'male',
      lifeStage: 'adult',
      age: 34,
      maxAge: 75,
      alive: true,
      x: caravan.x,
      y: caravan.y,
      vx: 0,
      vy: 0,
      facing: 1,
      walkPhase: 0,
      action: 'trading',
      actionLabel: 'Viajando na caravana',
      thought: '',
      thoughtCooldown: 0,
      targetId: null,
      targetPos: null,
      actionTimer: 0,
      actionProgress: 0,
      heldItem: 'none',
      carryingFood: 0,
      carryingWood: 0,
      carryingMeat: false,
      carryingPelts: 0,
      coins: 50,
      homeId: null,
      isInsideHouse: false,
      clanId: null,
      needs: { hunger: 15, energy: 85, health: 100 },
      stats: { vig: 6, agi: 6, ast: 6, cor: 6 },
      level: 3,
      xp: 0,
      hp: 36,
      maxHp: 36,
      traits: [],
      personality: 'Sociável',
      profession: 'Mercador',
      mastery: 'Experiente',
      masteryXp: 40,
      careerHistory: ['Mercador'],
      tasksCompleted: 12,
      innateTraits: [],
      acquiredTraits: [],
      diary: [],
      isProtagonist: false,
      partnerId: null,
      parents: null,
      childrenIds: [],
      relationships: {},
      fertilityCooldown: 0,
      appearance: {
        skinTone: '#E8C29E',
        hairColor: '#5B3E2A',
        originalHairColor: '#5B3E2A',
        hairStyle: 'short',
        beardStyle: 'short',
        tunicColor: '#3A6B5C',
        tunicAccent: '#C69749',
        outfitDetail: 'belt',
      },
      speech: null,
      speechCooldown: 0,
    };
    cachedCaravanTravelerProxy = proxy;
  }
  proxy.name = caravan.merchantName;
  proxy.x = caravan.x;
  proxy.y = caravan.y;
  proxy.vx = isMoving ? 30 * caravan.facing : 0;
  proxy.facing = caravan.travelerFacing ?? caravan.facing;
  proxy.walkPhase = caravan.travelerWalkPhase ?? 0;
  return proxy;
}

export function drawInterVillageCaravan(
  ctx: CanvasRenderingContext2D,
  caravan: InterVillageCaravan,
  animTime: number,
  facing: 1 | -1 = 1
): void {
  const { x, y, cargoKind, returning } = caravan;
  const bounce = Math.abs(Math.sin(animTime * 7.0)) * 1.8;
  const axleRock = Math.sin(animTime * 3.5) * 0.026;
  const cartSprite = getLoadedSprite('trade_cart');

  ctx.save();
  if (cartSprite) {
    // Sombra offscreen pré-assada (zero createRadialGradient / shadowBlur)
    drawSoftGroundShadow(ctx, x, y + 8, 34, 14, 0.25);

    ctx.translate(x, y + 6 - bounce);
    // Arte original de trade_cart aponta os varais para a esquerda (-X):
    // espelha em X quando o comboio segue para a direita (+1).
    ctx.scale(facing === 1 ? -1 : 1, 1);
    ctx.rotate(axleRock);
    ctx.translate(0, -6);
    drawAnchoredSprite(ctx, cartSprite, 0, 12, 74);
  } else {
    // Fallback Canvas 2D leve enquanto o WebP decodifica
    ctx.fillStyle = 'rgba(38, 30, 20, 0.28)';
    ctx.beginPath();
    ctx.ellipse(x, y + 2, 16, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(x, y + 3 - bounce);
    ctx.rotate(axleRock);
    ctx.translate(0, -3);

    // Carroça compacta / Mula de carga (Canvas 2D leve, sem filtros)
    ctx.fillStyle = '#6E492B';
    ctx.strokeStyle = '#2D1B10';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(-12, -10, 24, 12, 2.5);
    ctx.fill();
    ctx.stroke();

    // Rodas
    ctx.fillStyle = '#3A2616';
    ctx.beginPath();
    ctx.arc(-8, 3, 4, 0, Math.PI * 2);
    ctx.arc(8, 3, 4, 0, Math.PI * 2);
    ctx.fill();

    // Fardo de carga com cor representativa
    const cargoColors: Record<string, string> = {
      wood: '#966336',
      stone: '#808B96',
      iron: '#5D6D7E',
      herbs: '#52BE80',
      food: '#F39C12',
    };
    ctx.fillStyle = cargoColors[cargoKind] ?? '#A08060';
    ctx.beginPath();
    ctx.roundRect(-8, -17, 16, 8, 2);
    ctx.fill();
    ctx.stroke();

    // Pequena flâmula
    ctx.fillStyle = returning ? '#5DADE2' : '#58D68D';
    ctx.beginPath();
    ctx.moveTo(9, -17);
    ctx.lineTo(15, -14);
    ctx.lineTo(9, -11);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

export type VillagePropKind =
  | 'village_well'
  | 'fishing_boat'
  | 'firewood_pile'
  | 'market_crates_barrels';

export function drawWaterWheelProp(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  animTime: number,
  flipX = false
): void {
  const wheelStrip = getLoadedSprite('water_wheel_strip');
  if (!wheelStrip) return;
  const frameIdx = Math.floor(animTime * 5.2 + x * 0.02) & 3;
  ctx.save();
  drawSoftGroundShadow(ctx, x + 2, y + 8, 36, 15, 0.2);
  ctx.translate(x, y);
  if (flipX) ctx.scale(-1, 1);
  drawStripFrameBottomAnchored(ctx, wheelStrip, 4, frameIdx, 0, 8, 86, 0.85);
  ctx.restore();
}

export function drawVillageProp(
  ctx: CanvasRenderingContext2D,
  kind: VillagePropKind,
  x: number,
  y: number,
  animTime: number,
  _nightStrength: number,
  flipX = false
): void {
  const sprite =
    getLoadedSprite(kind) ?? (kind === 'village_well' ? getLoadedSprite('water_well') : null);
  if (!sprite) return;

  const targetWidth =
    kind === 'village_well'
      ? 84
      : kind === 'fishing_boat'
        ? 86
        : kind === 'market_crates_barrels'
          ? 70
          : 58;

  ctx.save();
  if (kind === 'fishing_boat') {
    const bobY = Math.sin(animTime * 1.9 + x * 0.04) * 2.1;
    const tilt = Math.sin(animTime * 1.35 + y * 0.03) * 0.035;
    ctx.translate(x, y + bobY);
    if (flipX) ctx.scale(-1, 1);
    ctx.rotate(tilt);
    drawBottomAnchoredSprite(ctx, sprite, 0, 8, targetWidth, 0.82);
  } else {
    drawSoftGroundShadow(
      ctx,
      x + 1,
      y + 5,
      targetWidth * 0.36,
      targetWidth * 0.16,
      0.22
    );
    ctx.translate(x, y);
    if (flipX) ctx.scale(-1, 1);
    drawBottomAnchoredSprite(ctx, sprite, 0, 8, targetWidth, 0.85);
  }
  ctx.restore();
}

export function drawLostGodStatue(
  ctx: CanvasRenderingContext2D,
  statue: LostGodStatue,
  animTime: number,
  _season: Season,
  isSelected: boolean
): void {
  const { x, y, aspect } = statue;
  const meta = LOST_GOD_STATUE_CATALOG[aspect];
  const scale = 1;

  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 6, 36, 18, animTime);
  }

  ctx.save();
  ctx.translate(x, y);
  drawSoftGroundShadow(ctx, 2 * scale, 6 * scale, 24 * scale, 11 * scale, 0.28);

  const isDesecrated = Boolean(statue.desecratedByVillageId);

  if (isDesecrated) {
    const pulse = 0.28 + 0.1 * Math.sin(animTime * 2.8 + x * 0.02);
    ctx.save();
    ctx.globalAlpha *= pulse;
    ctx.fillStyle = '#5C2228';
    ctx.beginPath();
    ctx.ellipse(0, 4, 28, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (statue.discoveredByVillageIds.length > 0) {
    const pulse = 0.14 + 0.06 * Math.sin(animTime * 2.2 + x * 0.01);
    ctx.save();
    ctx.globalAlpha *= pulse;
    ctx.fillStyle = meta.accentHex;
    ctx.beginPath();
    ctx.ellipse(0, 4, 24, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const spriteKey = `statue_lost_god_${aspect}` as SpriteKey;
  const sprite = getLoadedSprite(spriteKey);
  if (sprite) {
    drawAnchoredSprite(ctx, sprite, 0, 12 * scale, 92 * scale);
  } else {
    // Fallback vetorial discreto enquanto o sprite lazy carrega
    ctx.fillStyle = '#8C8980';
    ctx.strokeStyle = INK_OUTLINE;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(-18, -4, 36, 14, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#B7B2A6';
    ctx.beginPath();
    ctx.roundRect(-11, -56, 22, 54, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isDesecrated ? '#5C2228' : meta.accentHex;
    ctx.beginPath();
    ctx.arc(0, -64, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  if (isDesecrated) {
    // Faixa de fuligem no pedestal + 3 rachaduras escuras (sem shadowBlur/ctx.filter)
    ctx.save();
    ctx.globalAlpha *= 0.62;
    ctx.fillStyle = '#2B211A';
    ctx.beginPath();
    ctx.ellipse(0, 1, 17, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = '#2B211A';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-7, -2);
    ctx.lineTo(-2, -16);
    ctx.lineTo(-5, -28);
    ctx.moveTo(6, -1);
    ctx.lineTo(3, -14);
    ctx.lineTo(8, -24);
    ctx.moveTo(-1, -4);
    ctx.lineTo(2, -9);
    ctx.stroke();

    // 3 fios sutis de fumaça subindo por Math.sin/cos(animTime)
    ctx.fillStyle = '#4A3F3D';
    for (let i = 0; i < 3; i++) {
      const phase = animTime * 1.4 + i * 2.1 + x * 0.01;
      const lift = (phase * 14) % 34;
      const wx = Math.sin(phase * 1.7 + i) * 7 + (i - 1) * 8;
      const wy = -18 - lift;
      const r = 3.2 + (lift / 34) * 2.6;
      const alpha = 0.34 * (1 - lift / 34);
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.beginPath();
      ctx.arc(wx, wy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
}

const SHRINE_ORB_ANCHOR = { nx: 0.503, ny: 0.495, nr: 0.042 } as const;

function drawFaithShrine(
  ctx: CanvasRenderingContext2D,
  structure: Structure,
  animTime: number,
  season: Season,
  isSelected: boolean,
  nightStrength = 0
): void {
  const { x, y, buildProgress, complete, shrineAspect } = structure;
  const meta = shrineAspect ? LOST_GOD_STATUE_CATALOG[shrineAspect] : null;
  const accentHex = meta?.accentHex ?? '#E6B84D';
  const isWinter = season === 'Inverno';

  ctx.save();
  if (isSelected) {
    drawSelectionGlow(ctx, x, y + 12, 60, 32, animTime);
  }
  drawSoftGroundShadow(ctx, x + 1, y + 18, 48, 22, 0.25);

  if (!complete) {
    drawHouseUnderConstruction(ctx, x, y - 4, buildProgress, structure.woodTone || '#8E887E');
    ctx.restore();
    return;
  }

  // Pulso sutil no solo colorido pelo aspecto sagrado (zero shadowBlur / ctx.filter)
  const pulseWave = Math.sin(animTime * 2.1 + x * 0.02);
  const groundAlpha = (shrineAspect ? 0.14 : 0.08) + 0.05 * pulseWave + nightStrength * 0.08;
  ctx.save();
  ctx.globalAlpha *= groundAlpha;
  ctx.fillStyle = accentHex;
  ctx.beginPath();
  ctx.ellipse(x, y + 18, 46, 20, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const sprite = getLoadedSprite('shrine_sanctuary');
  if (sprite) {
    const drawn = drawAnchoredSprite(ctx, sprite, x, y + 26, 108);
    // Destaque luminoso discreto ancorado exatamente sobre a esfera de cristal do altar
    const orbX = drawn.left + drawn.drawW * SHRINE_ORB_ANCHOR.nx;
    const orbY = drawn.top + drawn.drawH * SHRINE_ORB_ANCHOR.ny;
    const orbR = Math.max(4, drawn.drawW * SHRINE_ORB_ANCHOR.nr);
    const haloBoost = 1 + nightStrength * 0.7;

    ctx.save();
    const baseAlpha = ctx.globalAlpha;
    ctx.fillStyle = accentHex;
    // Halo externo amplo e suave
    ctx.globalAlpha = baseAlpha * (0.14 + 0.06 * pulseWave) * haloBoost;
    ctx.beginPath();
    ctx.arc(orbX, orbY, orbR * (2.6 + 0.2 * pulseWave), 0, Math.PI * 2);
    ctx.fill();
    // Halo intermediário
    ctx.globalAlpha = baseAlpha * (0.24 + 0.08 * pulseWave) * haloBoost;
    ctx.beginPath();
    ctx.arc(orbX, orbY, orbR * 1.55, 0, Math.PI * 2);
    ctx.fill();
    // Véu cromático translúcido sobre a esfera pintada (preservando o sombreado original)
    ctx.globalAlpha = baseAlpha * (shrineAspect ? 0.42 + 0.08 * pulseWave : 0.18 + 0.05 * pulseWave);
    ctx.beginPath();
    ctx.arc(orbX, orbY, orbR * 0.96, 0, Math.PI * 2);
    ctx.fill();
    // Ponto especular suave no quadrante superior direito
    ctx.fillStyle = '#FFF9E8';
    ctx.globalAlpha = baseAlpha * (0.58 + 0.12 * pulseWave);
    ctx.beginPath();
    ctx.arc(orbX + orbR * 0.28, orbY - orbR * 0.28, Math.max(1.2, orbR * 0.26), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.restore();
    return;
  }

  // Fallback vetorial leve enquanto o sprite lazy carrega
  ctx.fillStyle = '#CFC8B8';
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.roundRect(x - 36, y + 2, 72, 18, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#E0DACB';
  for (const px of [-24, -10, 10, 24]) {
    ctx.beginPath();
    ctx.roundRect(x + px - 3, y - 40, 6, 44, 2);
    ctx.fill();
    ctx.stroke();
  }

  // Altar central + esfera brilhante
  ctx.fillStyle = '#C9C0AD';
  ctx.beginPath();
  ctx.roundRect(x - 9, y - 16, 18, 22, 3);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = accentHex;
  ctx.beginPath();
  ctx.arc(x, y - 23, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Telhado de ardósia em duas águas
  ctx.fillStyle = isWinter ? '#CFD9DD' : '#7D8A91';
  ctx.beginPath();
  ctx.moveTo(x - 38, y - 36);
  ctx.lineTo(x, y - 64);
  ctx.lineTo(x + 38, y - 36);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

