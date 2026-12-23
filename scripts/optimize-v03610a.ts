import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { RIG_TEMPLATE_HUMANOID, type VillagerRigPartId } from '../src/render/villagerRig';

sharp.cache(false);

const ROOT = process.cwd();
const SPRITES_DIR = path.join(ROOT, 'public/sprites');
const CHARS_DIR = path.join(ROOT, 'public/assets/characters');

interface StatueJob {
  src: string;
  key: string;
}

interface PriestRigJob {
  src: string;
  key: string;
}

const STATUE_JOBS: StatueJob[] = [
  { src: '1797974423803.jpg', key: 'statue_lost_god_light' },
  { src: '1797974419974.jpg', key: 'statue_lost_god_flame' },
  { src: '1797974417407.jpg', key: 'statue_lost_god_nature' },
  { src: '1797974416107.jpg', key: 'statue_lost_god_shadow' },
];

const PRIEST_RIG_JOBS: PriestRigJob[] = [
  { src: '1797975462972.jpg', key: 'robe_priest_light_rigsheet' },
  { src: '1797975467397.jpg', key: 'robe_priest_flame_rigsheet' },
  { src: '1797975469448.jpg', key: 'robe_priest_nature_rigsheet' },
  { src: '1797975472852.jpg', key: 'robe_priest_shadow_rigsheet' },
];

function applyExteriorWhiteCutout(data: Buffer, w: number, h: number): void {
  const total = w * h;
  const visited = new Uint8Array(total);
  const removed = new Uint8Array(total);

  const isExteriorWhite = (idx: number): boolean => {
    const p = idx * 4;
    if (data[p + 3] < 20) return true;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    if (r > 238 && g > 238 && b > 238) return true;
    const minC = Math.min(r, g, b);
    const maxC = Math.max(r, g, b);
    return minC > 226 && maxC - minC < 18;
  };

  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const enqueue = (idx: number) => {
    if (visited[idx] || !isExteriorWhite(idx)) return;
    visited[idx] = 1;
    removed[idx] = 1;
    queue[tail++] = idx;
  };

  for (let x = 0; x < w; x++) {
    enqueue(x);
    enqueue((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    enqueue(y * w);
    enqueue(y * w + (w - 1));
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) enqueue(idx - 1);
    if (x < w - 1) enqueue(idx + 1);
    if (y > 0) enqueue(idx - w);
    if (y < h - 1) enqueue(idx + w);
  }

  for (let idx = 0; idx < total; idx++) {
    if (removed[idx]) {
      data[idx * 4 + 3] = 0;
    }
  }

  // Suavização anti-aliasing e descontaminação em tinta escura #3b2f24 nas bordas externas
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (removed[idx]) continue;

      let emptyNeighbors = 0;
      if (removed[idx - 1]) emptyNeighbors++;
      if (removed[idx + 1]) emptyNeighbors++;
      if (removed[idx - w]) emptyNeighbors++;
      if (removed[idx + w]) emptyNeighbors++;
      if (emptyNeighbors === 0) continue;

      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);

      if (lum > 198 && chroma < 32) {
        const fade = Math.max(0, Math.min(1, (244 - lum) / 50));
        data[p + 3] = Math.round(data[p + 3] * fade);
        if (fade > 0.08 && lum > 212) {
          data[p] = Math.round(r * 0.78 + 59 * 0.22);
          data[p + 1] = Math.round(g * 0.78 + 47 * 0.22);
          data[p + 2] = Math.round(b * 0.78 + 36 * 0.22);
        }
      } else if (lum > 224 && emptyNeighbors >= 2) {
        data[p + 3] = Math.round(data[p + 3] * 0.45);
      }
    }
  }
}

function findOpaqueBounds(
  data: Buffer,
  w: number,
  h: number,
  pad = 4
): { left: number; top: number; width: number; height: number } | null {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 20) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const left = Math.max(0, minX - pad);
  const top = Math.max(0, minY - pad);
  const right = Math.min(w - 1, maxX + pad);
  const bottom = Math.min(h - 1, maxY + pad);
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

async function processStatue(job: StatueJob): Promise<void> {
  const srcPath = path.join(ROOT, job.src);
  const outPath = path.join(SPRITES_DIR, `${job.key}.webp`);

  const { data, info } = await sharp(srcPath)
    .rotate()
    .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  applyExteriorWhiteCutout(data, info.width, info.height);
  let pipe = sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } });
  const bounds = findOpaqueBounds(data, info.width, info.height, 4);
  if (bounds) {
    pipe = pipe.extract(bounds);
  }

  const outBuf = await pipe
    .resize(256, 256, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 92, alphaQuality: 100, effort: 6 })
    .toBuffer();

  await fs.writeFile(outPath, outBuf);
  const meta = await sharp(outBuf).metadata();
  console.log(
    `✓ ${job.src} -> public/sprites/${job.key}.webp (${meta.width}x${meta.height}, ${(outBuf.length / 1024).toFixed(1)} KB)`
  );
}

interface Comp {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  area: number;
  pixels: number[];
}

function extractComponents(data: Buffer, w: number, h: number): Comp[] {
  const total = w * h;
  const seen = new Uint8Array(total);
  const q = new Int32Array(total);
  const comps: Comp[] = [];

  for (let i = 0; i < total; i++) {
    if (seen[i] || data[i * 4 + 3] < 20) continue;
    let hd = 0;
    let tl = 0;
    let x0 = w;
    let y0 = h;
    let x1 = 0;
    let y1 = 0;
    let sx = 0;
    let sy = 0;
    const pixels: number[] = [];
    seen[i] = 1;
    q[tl++] = i;

    while (hd < tl) {
      const idx = q[hd++];
      const x = idx % w;
      const y = (idx - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      sx += x;
      sy += y;
      pixels.push(idx);

      if (x > 0 && !seen[idx - 1] && data[(idx - 1) * 4 + 3] >= 20) {
        seen[idx - 1] = 1;
        q[tl++] = idx - 1;
      }
      if (x < w - 1 && !seen[idx + 1] && data[(idx + 1) * 4 + 3] >= 20) {
        seen[idx + 1] = 1;
        q[tl++] = idx + 1;
      }
      if (y > 0 && !seen[idx - w] && data[(idx - w) * 4 + 3] >= 20) {
        seen[idx - w] = 1;
        q[tl++] = idx - w;
      }
      if (y < h - 1 && !seen[idx + w] && data[(idx + w) * 4 + 3] >= 20) {
        seen[idx + w] = 1;
        q[tl++] = idx + w;
      }
    }

    if (pixels.length > 600) {
      comps.push({
        x0,
        y0,
        x1,
        y1,
        cx: sx / pixels.length,
        cy: sy / pixels.length,
        area: pixels.length,
        pixels,
      });
    }
  }
  return comps;
}

function cropComponentBuffer(
  data: Buffer,
  w: number,
  comp: Comp
): { buf: Buffer; cw: number; ch: number } {
  const cw = comp.x1 - comp.x0 + 1;
  const ch = comp.y1 - comp.y0 + 1;
  const buf = Buffer.alloc(cw * ch * 4, 0);
  for (const idx of comp.pixels) {
    const x = idx % w;
    const y = (idx - x) / w;
    const dst = ((y - comp.y0) * cw + (x - comp.x0)) * 4;
    const src = idx * 4;
    buf[dst] = data[src];
    buf[dst + 1] = data[src + 1];
    buf[dst + 2] = data[src + 2];
    buf[dst + 3] = data[src + 3];
  }
  return { buf, cw, ch };
}

/**
 * Curva de corte (em coordenadas 512×512) ao longo da bainha do manto sacerdotal
 * separando `torso` dos joelhos da calça que se projetam por baixo (`y ~ 338..356`).
 */
function expectedLeftHemY512(x512: number): number {
  if (x512 <= 218) {
    // Rampa esquerda: (196, 341) -> (218, 352)
    const t = Math.max(0, Math.min(1, (x512 - 196) / 22));
    return 341 + t * 11;
  }
  // Borda da túnica interna: (218, 338) -> (238, 345)
  const t = Math.max(0, Math.min(1, (x512 - 218) / 20));
  return 338 + t * 7;
}

function expectedRightHemY512(x512: number): number {
  if (x512 < 277) {
    // Ponta esquerda: (272, 355) -> (277, 352)
    const t = Math.max(0, Math.min(1, (x512 - 272) / 5));
    return 355 - t * 3;
  }
  if (x512 <= 296) {
    return 352;
  }
  // Rampa direita: (296, 351) -> (316, 341)
  const t = Math.max(0, Math.min(1, (x512 - 296) / 20));
  return 351 - t * 10;
}

function snapSeamY1024(
  data: Buffer,
  w: number,
  x: number,
  expectedY1024: number
): number {
  let bestY = Math.round(expectedY1024);
  let bestScore = Infinity;
  const minY = Math.max(0, bestY - 6);
  const maxY = Math.min(w - 1, bestY + 6);
  for (let y = minY; y <= maxY; y++) {
    const p = (y * w + x) * 4;
    if (data[p + 3] < 100) continue;
    const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    const distPenalty = Math.abs(y - expectedY1024) * 4;
    const score = lum + distPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestY = y;
    }
  }
  return bestY;
}

/**
 * Estende verticalmente para cima um punho de calça extraído (~84×64 em 1024px) até ~92×164 em 1024px,
 * preservando textura/dobras/contorno escuro `#3b2f24` originais e arredondando a borda superior
 * como uma coxa completa no molde `RIG_TEMPLATE_HUMANOID`.
 */
function buildExtendedThighBuffer(
  srcBuf: Buffer,
  srcW: number,
  srcH: number
): { buf: Buffer; w: number; h: number } {
  const targetH = Math.max(srcH, Math.round(srcW * 1.72));
  const extraTop = targetH - srcH;
  const out = Buffer.alloc(srcW * targetH * 4, 0);

  // Copia o joelho extraído para a base do canvas da coxa
  for (let y = 0; y < srcH; y++) {
    for (let x = 0; x < srcW; x++) {
      const s = (y * srcW + x) * 4;
      const d = ((y + extraTop) * srcW + x) * 4;
      out[d] = srcBuf[s];
      out[d + 1] = srcBuf[s + 1];
      out[d + 2] = srcBuf[s + 2];
      out[d + 3] = srcBuf[s + 3];
    }
  }

  // Escolhe a faixa sólida com cor representativa do tecido da calça (evita dobra escura)
  let bestRowY = Math.round(srcH * 0.62);
  let bestScore = -1;
  let bestLeft = 2;
  let bestRight = srcW - 3;
  for (let y = Math.round(srcH * 0.32); y < Math.round(srcH * 0.78); y++) {
    let left = -1;
    let right = -1;
    let gaps = 0;
    let inRun = false;
    let lumSum = 0;
    let lumCnt = 0;
    for (let x = 0; x < srcW; x++) {
      const p = (y * srcW + x) * 4;
      if (srcBuf[p + 3] > 120) {
        if (left === -1) left = x;
        right = x;
        inRun = true;
        lumSum += 0.299 * srcBuf[p] + 0.587 * srcBuf[p + 1] + 0.114 * srcBuf[p + 2];
        lumCnt++;
      } else if (inRun) {
        let more = false;
        for (let x2 = x + 1; x2 < srcW; x2++) {
          if (srcBuf[(y * srcW + x2) * 4 + 3] > 120) {
            more = true;
            break;
          }
        }
        if (more) gaps++;
        inRun = false;
      }
    }
    if (left !== -1 && gaps === 0 && lumCnt > 0) {
      const avgLum = lumSum / lumCnt;
      const span = right - left;
      const score = span * 2 + avgLum * 0.25;
      if (score > bestScore) {
        bestScore = score;
        bestRowY = y;
        bestLeft = left;
        bestRight = right;
      }
    }
  }

  // Limpa qualquer fiapo fora de [bestLeft..bestRight] na metade superior do joelho antes do blend
  const blendStartY = extraTop + Math.max(0, bestRowY - 12);
  const firstFillLimitY = extraTop + bestRowY;
  for (let y = extraTop; y < firstFillLimitY; y++) {
    for (let x = 0; x < srcW; x++) {
      if (x < bestLeft || x > bestRight) {
        out[(y * srcW + x) * 4 + 3] = 0;
      }
    }
  }

  // Preenche o fuste sólido de `y = 0` até `firstFillLimitY` com mistura suave sobre a dobra do joelho
  for (let y = 0; y < firstFillLimitY; y++) {
    const shade = 0.96 + 0.04 * (1 - y / Math.max(1, firstFillLimitY));
    for (let x = bestLeft; x <= bestRight; x++) {
      const d = (y * srcW + x) * 4;
      let rs = 0;
      let gs = 0;
      let bs = 0;
      let as = 0;
      let cnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const sy = Math.max(0, Math.min(srcH - 1, bestRowY + dy));
        const s = (sy * srcW + x) * 4;
        if (srcBuf[s + 3] > 20) {
          rs += srcBuf[s];
          gs += srcBuf[s + 1];
          bs += srcBuf[s + 2];
          as += srcBuf[s + 3];
          cnt++;
        }
      }
      if (cnt === 0) continue;
      const extR = Math.min(255, Math.round((rs / cnt) * shade));
      const extG = Math.min(255, Math.round((gs / cnt) * shade));
      const extB = Math.min(255, Math.round((bs / cnt) * shade));
      const extA = Math.round(as / cnt);

      if (y >= blendStartY && out[d + 3] > 120) {
        // Mistura gradual de cima para baixo preservando as dobras originais do joelho
        const t = (y - blendStartY) / Math.max(1, firstFillLimitY - blendStartY);
        const origLum = 0.299 * out[d] + 0.587 * out[d + 1] + 0.114 * out[d + 2];
        // Se for traço escuro residual do corte diagonal na borda superior, substitui pelo tecido
        const keepOrig = origLum < 72 && t < 0.7 ? 0 : t;
        out[d] = Math.round(extR * (1 - keepOrig) + out[d] * keepOrig);
        out[d + 1] = Math.round(extG * (1 - keepOrig) + out[d + 1] * keepOrig);
        out[d + 2] = Math.round(extB * (1 - keepOrig) + out[d + 2] * keepOrig);
        out[d + 3] = Math.max(extA, out[d + 3]);
      } else {
        out[d] = extR;
        out[d + 1] = extG;
        out[d + 2] = extB;
        out[d + 3] = extA;
      }
    }
  }

  // Arredonda o topo da coxa (elipse suave) e aplica contorno escuro `#3b2f24` no topo para encaixe limpo no quadril
  const cx = (bestLeft + bestRight) * 0.5;
  const rx = Math.max(6, (bestRight - bestLeft) * 0.5 + 1);
  const ry = Math.max(10, Math.round(srcW * 0.22));

  for (let y = 0; y < ry + 4; y++) {
    for (let x = 0; x < srcW; x++) {
      const nx = (x - cx) / rx;
      const ny = (ry - y) / ry;
      const dist = nx * nx + (ny > 0 ? ny * ny : 0);
      const d = (y * srcW + x) * 4;
      if (dist > 1.0) {
        out[d + 3] = 0;
      } else if (dist > 0.72 && out[d + 3] > 40) {
        out[d] = Math.round(out[d] * 0.35 + 59 * 0.65);
        out[d + 1] = Math.round(out[d + 1] * 0.35 + 47 * 0.65);
        out[d + 2] = Math.round(out[d + 2] * 0.35 + 36 * 0.65);
      }
    }
  }

  return { buf: out, w: srcW, h: targetH };
}

async function fitIntoBox(
  buf: Buffer,
  cw: number,
  ch: number,
  box: { sx: number; sy: number; sw: number; sh: number },
  opts: {
    padX?: number;
    padY?: number;
    alignX?: 'center' | 'left' | 'right';
    alignY?: 'center' | 'top' | 'bottom';
    flop?: boolean;
  } = {}
): Promise<{ input: Buffer; left: number; top: number }> {
  const padX = opts.padX ?? 3;
  const padY = opts.padY ?? 3;
  const availW = Math.max(4, box.sw - padX * 2);
  const availH = Math.max(4, box.sh - padY * 2);
  const scale = Math.min(availW / cw, availH / ch);
  const rw = Math.max(1, Math.round(cw * scale));
  const rh = Math.max(1, Math.round(ch * scale));

  let pipe = sharp(buf, { raw: { width: cw, height: ch, channels: 4 } });
  if (opts.flop) {
    pipe = pipe.flop();
  }
  const pngBuf = await pipe.resize(rw, rh, { fit: 'fill' }).png().toBuffer();

  const left =
    opts.alignX === 'left'
      ? box.sx + padX
      : opts.alignX === 'right'
        ? box.sx + box.sw - padX - rw
        : box.sx + Math.round((box.sw - rw) * 0.5);
  const top =
    opts.alignY === 'top'
      ? box.sy + padY
      : opts.alignY === 'bottom'
        ? box.sy + box.sh - padY - rh
        : box.sy + Math.round((box.sh - rh) * 0.5);

  return { input: pngBuf, left, top };
}

async function processPriestRig(job: PriestRigJob): Promise<void> {
  const srcPath = path.join(ROOT, job.src);
  const outPath = path.join(CHARS_DIR, `${job.key}.webp`);

  const S = 1024;
  const { data } = await sharp(srcPath)
    .rotate()
    .resize(S, S, { fit: 'fill' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  applyExteriorWhiteCutout(data, S, S);
  const comps = extractComponents(data, S, S);
  if (comps.length !== 8) {
    throw new Error(`${job.src}: esperava 8 componentes iniciais, encontrei ${comps.length}`);
  }

  const byAreaDesc = [...comps].sort((a, b) => b.area - a.area);
  const torsoWithThighs = byAreaDesc[0];
  const others = byAreaDesc.slice(1);

  const head = others.find((c) => c.cy < 200);
  const upperArmBack = others.find((c) => c.cy >= 200 && c.cy < 420 && c.cx < 450);
  const upperArmFront = others.find((c) => c.cy >= 200 && c.cy < 460 && c.cx > 580);
  const forearmBack = others.find((c) => c.cy >= 420 && c.cy < 680 && c.cx < 420);
  const forearmFront = others.find((c) => c.cy >= 420 && c.cy < 720 && c.cx > 640);
  const leftBoot = others.find((c) => c.cy > 700 && c.cx < 512);
  const rightBoot = others.find((c) => c.cy > 700 && c.cx >= 512);

  if (
    !head ||
    !upperArmBack ||
    !upperArmFront ||
    !forearmBack ||
    !forearmFront ||
    !leftBoot ||
    !rightBoot
  ) {
    throw new Error(`${job.src}: falha ao identificar os 8 componentes`);
  }

  // Separa torso puro das duas coxas/joelhos em 1024x1024 ao longo da linha de costura escura
  const torsoOnlyBuf = Buffer.alloc(S * S * 4, 0);
  const leftThighFull = Buffer.alloc(S * S * 4, 0);
  const rightThighFull = Buffer.alloc(S * S * 4, 0);

  const leftSeamByX = new Map<number, number>();
  const rightSeamByX = new Map<number, number>();
  for (let x = 376; x <= 490; x++) {
    leftSeamByX.set(x, snapSeamY1024(data, S, x, expectedLeftHemY512(x / 2) * 2));
  }
  for (let x = 534; x <= 648; x++) {
    rightSeamByX.set(x, snapSeamY1024(data, S, x, expectedRightHemY512(x / 2) * 2));
  }

  for (const idx of torsoWithThighs.pixels) {
    const x = idx % S;
    const y = (idx - x) / S;
    const p = idx * 4;

    const lSeam = leftSeamByX.get(x);
    const rSeam = rightSeamByX.get(x);

    if (lSeam !== undefined && y > lSeam) {
      leftThighFull[p] = data[p];
      leftThighFull[p + 1] = data[p + 1];
      leftThighFull[p + 2] = data[p + 2];
      leftThighFull[p + 3] = data[p + 3];
    } else if (rSeam !== undefined && y > rSeam) {
      rightThighFull[p] = data[p];
      rightThighFull[p + 1] = data[p + 1];
      rightThighFull[p + 2] = data[p + 2];
      rightThighFull[p + 3] = data[p + 3];
    } else {
      torsoOnlyBuf[p] = data[p];
      torsoOnlyBuf[p + 1] = data[p + 1];
      torsoOnlyBuf[p + 2] = data[p + 2];
      torsoOnlyBuf[p + 3] = data[p + 3];
    }
  }

  const trimBuf = (buf: Buffer) => {
    const b = findOpaqueBounds(buf, S, S, 0);
    if (!b) throw new Error(`${job.src}: buffer vazio após recorte`);
    const out = Buffer.alloc(b.width * b.height * 4, 0);
    for (let y = 0; y < b.height; y++) {
      for (let x = 0; x < b.width; x++) {
        const s = ((b.top + y) * S + (b.left + x)) * 4;
        const d = (y * b.width + x) * 4;
        out[d] = buf[s];
        out[d + 1] = buf[s + 1];
        out[d + 2] = buf[s + 2];
        out[d + 3] = buf[s + 3];
      }
    }
    return { buf: out, cw: b.width, ch: b.height };
  };

  const torsoTrim = trimBuf(torsoOnlyBuf);
  const leftKneeTrim = trimBuf(leftThighFull);
  const rightKneeTrim = trimBuf(rightThighFull);

  const thighBackExt = buildExtendedThighBuffer(leftKneeTrim.buf, leftKneeTrim.cw, leftKneeTrim.ch);
  const thighFrontExt = buildExtendedThighBuffer(
    rightKneeTrim.buf,
    rightKneeTrim.cw,
    rightKneeTrim.ch
  );

  const headCrop = cropComponentBuffer(data, S, head);
  const uArmBackCrop = cropComponentBuffer(data, S, upperArmBack);
  const uArmFrontCrop = cropComponentBuffer(data, S, upperArmFront);
  const fArmBackCrop = cropComponentBuffer(data, S, forearmBack);
  const fArmFrontCrop = cropComponentBuffer(data, S, forearmFront);
  const bootBackCrop = cropComponentBuffer(data, S, rightBoot);
  const bootFrontCrop = cropComponentBuffer(data, S, leftBoot);

  const P = RIG_TEMPLATE_HUMANOID.parts;
  const composites = await Promise.all([
    fitIntoBox(headCrop.buf, headCrop.cw, headCrop.ch, P.head, {
      padX: 18,
      padY: 6,
      alignX: 'center',
      alignY: 'bottom',
    }),
    fitIntoBox(torsoTrim.buf, torsoTrim.cw, torsoTrim.ch, P.torso, {
      padX: 4,
      padY: 2,
      alignX: 'center',
      alignY: 'center',
    }),
    fitIntoBox(uArmBackCrop.buf, uArmBackCrop.cw, uArmBackCrop.ch, P.upperArmBack, {
      padX: 5,
      padY: 5,
      alignX: 'right',
      alignY: 'center',
    }),
    fitIntoBox(uArmFrontCrop.buf, uArmFrontCrop.cw, uArmFrontCrop.ch, P.upperArmFront, {
      padX: 3,
      padY: 5,
      alignX: 'left',
      alignY: 'center',
    }),
    fitIntoBox(fArmBackCrop.buf, fArmBackCrop.cw, fArmBackCrop.ch, P.forearmBack, {
      padX: 2,
      padY: 6,
      alignX: 'center',
      alignY: 'top',
    }),
    fitIntoBox(fArmFrontCrop.buf, fArmFrontCrop.cw, fArmFrontCrop.ch, P.forearmFront, {
      padX: 4,
      padY: 5,
      alignX: 'center',
      alignY: 'top',
    }),
    fitIntoBox(thighBackExt.buf, thighBackExt.w, thighBackExt.h, P.thighBack, {
      padX: 3,
      padY: 9,
      alignX: 'center',
      alignY: 'center',
    }),
    fitIntoBox(thighFrontExt.buf, thighFrontExt.w, thighFrontExt.h, P.thighFront, {
      padX: 3,
      padY: 11,
      alignX: 'center',
      alignY: 'center',
    }),
    fitIntoBox(bootBackCrop.buf, bootBackCrop.cw, bootBackCrop.ch, P.bootBack, {
      padX: 2,
      padY: 3,
      alignX: 'center',
      alignY: 'center',
    }),
    fitIntoBox(bootFrontCrop.buf, bootFrontCrop.cw, bootFrontCrop.ch, P.bootFront, {
      padX: 2,
      padY: 3,
      alignX: 'center',
      alignY: 'center',
      flop: true,
    }),
  ]);

  const outBuf = await sharp({
    create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite(composites)
    .webp({ quality: 94, alphaQuality: 100, effort: 6 })
    .toBuffer();

  await fs.writeFile(outPath, outBuf);

  // Verificação imediata de contenção estrita dentro das 10 caixas do molde
  const verify = await sharp(outPath).ensureAlpha().raw().toBuffer();
  const inAnyBox = (x: number, y: number): boolean => {
    for (const partId of Object.keys(P) as VillagerRigPartId[]) {
      const b = P[partId];
      if (x >= b.sx && x < b.sx + b.sw && y >= b.sy && y < b.sy + b.sh) return true;
    }
    return false;
  };
  let outsidePx = 0;
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      if (verify[(y * 512 + x) * 4 + 3] > 20 && !inAnyBox(x, y)) {
        outsidePx++;
      }
    }
  }

  console.log(
    `✓ ${job.src} -> public/assets/characters/${job.key}.webp (512x512, outside=${outsidePx} px, ${(outBuf.length / 1024).toFixed(1)} KB)`
  );
}

async function main(): Promise<void> {
  await fs.mkdir(SPRITES_DIR, { recursive: true });
  await fs.mkdir(CHARS_DIR, { recursive: true });

  for (const job of STATUE_JOBS) {
    await processStatue(job);
  }
  for (const job of PRIEST_RIG_JOBS) {
    await processPriestRig(job);
  }
}

main().catch((err) => {
  console.error('[optimize-v03610a] Erro:', err);
  process.exit(1);
});
