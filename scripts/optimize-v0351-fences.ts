import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

sharp.cache(false);

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public/sprites');
const MANIFEST_PATH = path.join(OUT_DIR, 'manifest.json');

interface CutoutResult {
  data: Buffer;
  width: number;
  height: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Remove fundo branco externo via flood-fill BFS a partir das 4 bordas e também
 * vãos brancos internos fechados entre travessas/ripas (INTERIOR_HOLE_BASENAMES),
 * preservando a madeira clara/quente e o contorno #3b2f24.
 */
async function cutoutWhiteWithInteriorHoles(inputPath: string): Promise<CutoutResult> {
  const { data, info } = await sharp(inputPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const total = w * h;
  const visited = new Uint8Array(total);
  const removed = new Uint8Array(total);

  const isBackgroundWhite = (idx: number): boolean => {
    const p = idx * 4;
    const a = data[p + 3];
    if (a < 20) return true;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const minC = Math.min(r, g, b);
    const maxC = Math.max(r, g, b);
    // Madeira mais clara em ambos JPGs tem chroma > 30 e b < 190
    if (r > 236 && g > 236 && b > 236) return true;
    return minC > 224 && maxC - minC < 18;
  };

  // Flood-fill externo (BFS a partir das 4 bordas)
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const enqueue = (idx: number) => {
    if (visited[idx]) return;
    if (!isBackgroundWhite(idx)) return;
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

  // Limpeza de vãos brancos fechados (entre travessas, ripas e diagonal do portão)
  for (let idx = 0; idx < total; idx++) {
    if (removed[idx]) continue;
    const p = idx * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const minC = Math.min(r, g, b);
    const maxC = Math.max(r, g, b);
    if (minC > 220 && maxC - minC < 20) {
      removed[idx] = 1;
    }
  }

  for (let idx = 0; idx < total; idx++) {
    if (removed[idx]) {
      data[idx * 4 + 3] = 0;
    }
  }

  // Anti-aliasing suave nas bordas adjacentes aos pixels removidos (preserva contorno #3b2f24)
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

      if (lum > 188 && chroma < 38) {
        const fade = Math.max(0, Math.min(1, (238 - lum) / 52));
        data[p + 3] = Math.round(data[p + 3] * fade);
        if (fade > 0.08 && lum > 205) {
          // Aproxima suavemente o halo branco do contorno #3b2f24 (59, 47, 36)
          data[p] = Math.round(r * 0.72 + 59 * 0.28);
          data[p + 1] = Math.round(g * 0.72 + 47 * 0.28);
          data[p + 2] = Math.round(b * 0.72 + 36 * 0.28);
        }
      } else if (lum > 218 && emptyNeighbors >= 2) {
        data[p + 3] = Math.round(data[p + 3] * 0.4);
      }
    }
  }

  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = data[(y * w + x) * 4 + 3];
      if (a > 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  return { data, width: w, height: h, minX, maxX, minY, maxY };
}

/**
 * Normaliza ambos os sprites em um canvas transparente 256×256 com:
 * - MESMA altura exata de postes (TARGET_POST_HEIGHT)
 * - MESMA linha de base inferior (TARGET_BASELINE_Y)
 * Isso garante alinhamento horizontal perfeito quando desenhados lado a lado em `drawFarmBlockFenceLayer`.
 */
async function packNormalizedFence(
  cut: CutoutResult,
  targetW: number,
  targetPostH: number,
  baselineY: number,
  outPath: string
): Promise<void> {
  const cropW = cut.maxX - cut.minX + 1;
  const cropH = cut.maxY - cut.minY + 1;

  const cropped = await sharp(cut.data, {
    raw: { width: cut.width, height: cut.height, channels: 4 },
  })
    .extract({ left: cut.minX, top: cut.minY, width: cropW, height: cropH })
    .png()
    .toBuffer();

  // Escala horizontal cheia para encaixar em targetW e altura exata igual a targetPostH
  const resized = await sharp(cropped)
    .resize(targetW, targetPostH, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
    .png()
    .toBuffer();

  const left = Math.round((256 - targetW) / 2);
  const top = Math.round(baselineY - targetPostH);

  await sharp({
    create: {
      width: 256,
      height: 256,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: resized, left, top }])
    .webp({ quality: 92, alphaQuality: 100 })
    .toFile(outPath);
}

async function main() {
  const fenceSrc = path.join(ROOT, 'IMG-20261221-WA0003.jpg');
  const gateSrc = path.join(ROOT, 'IMG-20261221-WA0002.jpg');

  const fenceCut = await cutoutWhiteWithInteriorHoles(fenceSrc);
  const gateCut = await cutoutWhiteWithInteriorHoles(gateSrc);

  console.log(
    `fence_horizontal bbox: [${fenceCut.minX}..${fenceCut.maxX}, ${fenceCut.minY}..${fenceCut.maxY}] (${fenceCut.maxX - fenceCut.minX + 1}×${fenceCut.maxY - fenceCut.minY + 1})`
  );
  console.log(
    `fence_gate_horizontal bbox: [${gateCut.minX}..${gateCut.maxX}, ${gateCut.minY}..${gateCut.maxY}] (${gateCut.maxX - gateCut.minX + 1}×${gateCut.maxY - gateCut.minY + 1})`
  );

  // Altura e base normalizadas idênticas em 256×256:
  // Postes ocupam exatamente y=[124..232] (108px de altura, base em y=232).
  // `fence_horizontal` usa largura cheia (252px, margem lateral 2px para encaixe contínuo)
  // `fence_gate_horizontal` usa largura proporcional preservando robustez dos postes (236px, margem 10px)
  const TARGET_POST_H = 108;
  const TARGET_BASELINE_Y = 232;

  const fenceOut = path.join(OUT_DIR, 'fence_horizontal.webp');
  const gateOut = path.join(OUT_DIR, 'fence_gate_horizontal.webp');

  await packNormalizedFence(fenceCut, 252, TARGET_POST_H, TARGET_BASELINE_Y, fenceOut);
  await packNormalizedFence(gateCut, 236, TARGET_POST_H, TARGET_BASELINE_Y, gateOut);

  // Atualiza manifest.json
  const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8')) as {
    sprites: Record<string, string>;
  };
  manifest.sprites.fence_horizontal = '/sprites/fence_horizontal.webp';
  manifest.sprites.fence_gate_horizontal = '/sprites/fence_gate_horizontal.webp';
  await fs.writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  // Preview lado a lado em fundo de grama para conferência visual dos vãos e alinhamento
  const fenceBuf = await sharp(fenceOut).toBuffer();
  const gateBuf = await sharp(gateOut).toBuffer();
  await sharp({
    create: { width: 780, height: 280, channels: 4, background: { r: 138, g: 174, b: 104, alpha: 1 } },
  })
    .composite([
      { input: fenceBuf, left: 6, top: 12 },
      { input: gateBuf, left: 262, top: 12 },
      { input: fenceBuf, left: 518, top: 12 },
    ])
    .png()
    .toFile(path.join(ROOT, '_tmp_v0351_fences.png'));

  console.log('Saved fence_horizontal.webp, fence_gate_horizontal.webp, manifest.json and _tmp_v0351_fences.png');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
