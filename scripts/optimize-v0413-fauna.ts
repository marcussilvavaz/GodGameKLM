import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

sharp.cache(false);

const ROOT_DIR = process.cwd();
const ASSETS_DIR = path.join(ROOT_DIR, 'public/assets');
const CHARACTERS_DIR = path.join(ASSETS_DIR, 'characters');
const SPRITES_DIR = path.join(ROOT_DIR, 'public/sprites');
const ASSETS_MANIFEST_PATH = path.join(ASSETS_DIR, 'manifest.json');
const SPRITES_MANIFEST_PATH = path.join(SPRITES_DIR, 'manifest.json');

interface CompMask {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  area: number;
  pixels: number[];
}

/**
 * Flood-fill BFS estritamente externo (removeInteriorHoles = false) para preservar
 * 100% de pelos claros (cabra, garupa do alce), penas claras (pato/faisão) e brilhos de olhos/bicos.
 */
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
    return minC > 228 && maxC - minC < 18;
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

  // Suavização anti-aliasing nas bordas adjacentes ao fundo removido (tinta quente #3b2f24)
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

function buildCompMaskFromPixels(pixels: number[], w: number, h: number): CompMask {
  let x0 = w;
  let y0 = h;
  let x1 = 0;
  let y1 = 0;
  let sumX = 0;
  let sumY = 0;
  for (const idx of pixels) {
    const x = idx % w;
    const y = (idx - x) / w;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    sumX += x;
    sumY += y;
  }
  return {
    x0,
    y0,
    x1,
    y1,
    cx: sumX / Math.max(1, pixels.length),
    cy: sumY / Math.max(1, pixels.length),
    area: pixels.length,
    pixels,
  };
}

function extractConnectedComponents(
  data: Buffer,
  w: number,
  h: number,
  minArea = 180
): CompMask[] {
  const total = w * h;
  const seen = new Uint8Array(total);
  const q = new Int32Array(total);
  const comps: CompMask[] = [];

  for (let i = 0; i < total; i++) {
    if (seen[i] || data[i * 4 + 3] < 20) continue;
    let hd = 0;
    let tl = 0;
    const pixels: number[] = [];
    q[tl++] = i;
    seen[i] = 1;
    while (hd < tl) {
      const idx = q[hd++];
      const x = idx % w;
      const y = (idx - x) / w;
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
    if (pixels.length > minArea) {
      comps.push(buildCompMaskFromPixels(pixels, w, h));
    }
  }
  return comps;
}

interface PackPlacement {
  comp: CompMask;
  destX: number;
  destY: number;
  destW: number;
  destH: number;
  alignX: 'center' | 'left' | 'right';
  alignY: 'center' | 'top' | 'bottom' | 'fixedTop' | 'fixedBottom';
  padX?: number;
  padY?: number;
}

async function renderPackedSheet512(
  data: Buffer,
  w: number,
  h: number,
  placements: PackPlacement[],
  uniformScale: number,
  outAbs: string
): Promise<{ bytes: number; scaleUsed: number }> {
  await fs.mkdir(path.dirname(outAbs), { recursive: true });

  // Garante que nenhuma peça exceda seu slot mantendo proporção uniforme entre todas as peças
  let effScale = uniformScale;
  for (const pl of placements) {
    const cw = pl.comp.x1 - pl.comp.x0 + 1;
    const ch = pl.comp.y1 - pl.comp.y0 + 1;
    const maxW = pl.destW - 8;
    const maxH = pl.destH - 8;
    effScale = Math.min(effScale, maxW / cw, maxH / ch);
  }

  const composites: Array<Parameters<ReturnType<typeof sharp>['composite']>[0][number]> = [];

  for (const pl of placements) {
    const { comp, destX, destY, destW, destH } = pl;
    const cw = comp.x1 - comp.x0 + 1;
    const ch = comp.y1 - comp.y0 + 1;
    const pieceBuf = Buffer.alloc(cw * ch * 4, 0);
    for (const idx of comp.pixels) {
      const px = idx % w;
      const py = (idx - px) / w;
      const lx = px - comp.x0;
      const ly = py - comp.y0;
      const dst = (ly * cw + lx) * 4;
      const src = idx * 4;
      pieceBuf[dst] = data[src];
      pieceBuf[dst + 1] = data[src + 1];
      pieceBuf[dst + 2] = data[src + 2];
      pieceBuf[dst + 3] = data[src + 3];
    }

    const rw = Math.max(1, Math.round(cw * effScale));
    const rh = Math.max(1, Math.round(ch * effScale));
    const resized = await sharp(pieceBuf, { raw: { width: cw, height: ch, channels: 4 } })
      .resize(rw, rh, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
      .png()
      .toBuffer();

    let left = destX + Math.round((destW - rw) * 0.5);
    if (pl.alignX === 'left') left = destX + (pl.padX ?? 12);
    else if (pl.alignX === 'right') left = destX + destW - rw - (pl.padX ?? 10);
    left = Math.max(destX + 2, Math.min(destX + destW - rw - 2, left));

    let top = destY + Math.round((destH - rh) * 0.5);
    if (pl.alignY === 'top' || pl.alignY === 'fixedTop') top = destY + (pl.padY ?? 20);
    else if (pl.alignY === 'bottom' || pl.alignY === 'fixedBottom') {
      top = destY + destH - rh - (pl.padY ?? 12);
    }
    top = Math.max(destY + 2, Math.min(destY + destH - rh - 2, top));

    composites.push({ input: resized, left, top });
  }

  const finalBuf = await sharp({
    create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite(composites)
    .webp({ quality: 94, alphaQuality: 100, effort: 6 })
    .toBuffer();

  await fs.writeFile(outAbs, finalBuf);
  const meta = await sharp(finalBuf).metadata();
  if (meta.width !== 512 || meta.height !== 512) {
    throw new Error(`Saída inválida para ${outAbs}: ${meta.width}x${meta.height}`);
  }
  return { bytes: finalBuf.length, scaleUsed: effScale };
}

/**
 * Empacota os 3 quadrúpedes novos (`bear`, `goat`, `elk`) nos 7 slots canônicos
 * de `RIG_TEMPLATE_QUADRUPED` (512×512), preservando orientação à direita e proporção uniforme.
 * No `bear_rigsheet.png`, aplica corte vertical cirúrgico em `x = 89` no bloco das patas traseiras.
 */
async function processQuadrupedFaunaRig(
  srcName: string,
  outAbs: string,
  splitBearHindLegsAtX?: number
): Promise<void> {
  const srcPath = path.join(ROOT_DIR, srcName);
  const { data, info } = await sharp(srcPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  applyExteriorWhiteCutout(data, w, h);

  let comps = extractConnectedComponents(data, w, h, 180);

  if (splitBearHindLegsAtX !== undefined && comps.length === 6) {
    // Separa o componente das 2 patas traseiras fundidas em x=88..89
    const mergedIdx = comps.findIndex(
      (c) => c.cy > 145 && c.x0 < splitBearHindLegsAtX && c.x1 > splitBearHindLegsAtX
    );
    if (mergedIdx < 0) {
      throw new Error(`${srcName}: não encontrei bloco fundido cruzando x=${splitBearHindLegsAtX}`);
    }
    const merged = comps[mergedIdx];
    const leftPixels: number[] = [];
    const rightPixels: number[] = [];
    for (const idx of merged.pixels) {
      const px = idx % w;
      if (px < splitBearHindLegsAtX) {
        leftPixels.push(idx);
      } else if (px > splitBearHindLegsAtX) {
        rightPixels.push(idx);
      }
      // px === splitBearHindLegsAtX atua como fenda limpa de 1px entre as duas patas
    }
    if (leftPixels.length < 180 || rightPixels.length < 180) {
      throw new Error(`${srcName}: corte em x=${splitBearHindLegsAtX} gerou pata inválida`);
    }
    comps.splice(
      mergedIdx,
      1,
      buildCompMaskFromPixels(leftPixels, w, h),
      buildCompMaskFromPixels(rightPixels, w, h)
    );
  }

  if (comps.length !== 7) {
    throw new Error(`${srcName}: esperava 7 componentes conectados, encontrei ${comps.length}`);
  }

  // Identificação semântica idêntica ao layout dos quadrúpedes voltados à direita
  const byAreaDesc = [...comps].sort((a, b) => b.area - a.area);
  const torso = byAreaDesc[0];
  const rest = byAreaDesc.slice(1);
  const upper = rest.filter((c) => c.cy < 145).sort((a, b) => a.cx - b.cx);
  if (upper.length !== 2) {
    throw new Error(`${srcName}: esperava 2 peças superiores (tail, head), encontrei ${upper.length}`);
  }
  const tail = upper[0];
  const head = upper[1];
  const legs = rest.filter((c) => c !== tail && c !== head).sort((a, b) => a.cx - b.cx);
  if (legs.length !== 4) {
    throw new Error(`${srcName}: esperava 4 patas, encontrei ${legs.length}`);
  }

  // Slots idênticos a `RIG_TEMPLATE_QUADRUPED` (`deer_rigsheet` / `boar_rigsheet`)
  const placements: PackPlacement[] = [
    { comp: tail, destX: 4, destY: 4, destW: 108, destH: 256, alignX: 'right', alignY: 'center', padX: 10 },
    { comp: torso, destX: 118, destY: 4, destW: 228, destH: 256, alignX: 'center', alignY: 'center' },
    { comp: head, destX: 352, destY: 4, destW: 156, destH: 256, alignX: 'left', alignY: 'fixedBottom', padX: 14, padY: 40 },
    { comp: legs[0], destX: 10, destY: 268, destW: 114, destH: 240, alignX: 'center', alignY: 'fixedTop', padY: 20 },
    { comp: legs[1], destX: 136, destY: 268, destW: 114, destH: 240, alignX: 'center', alignY: 'fixedTop', padY: 22 },
    { comp: legs[2], destX: 262, destY: 268, destW: 114, destH: 240, alignX: 'center', alignY: 'fixedTop', padY: 21 },
    { comp: legs[3], destX: 388, destY: 268, destW: 114, destH: 240, alignX: 'center', alignY: 'fixedTop', padY: 22 },
  ];

  const res = await renderPackedSheet512(data, w, h, placements, 1.62, outAbs);
  console.log(
    `✓ ${srcName} -> ${path.relative(ROOT_DIR, outAbs)} (512x512 quadruped, scale=${res.scaleUsed.toFixed(2)}, ${(res.bytes / 1024).toFixed(1)} KB)`
  );
}

/**
 * Empacota as 3 aves ambientais de 5 peças (`bird_woodland`, `bird_eagle`, `bird_crow`)
 * no molde canônico `RIG_TEMPLATE_BIRD_AMBIENT` (512×512, 5 slots estritamente disjuntos).
 */
async function processAmbientBirdRig(srcName: string, outAbs: string): Promise<void> {
  const srcPath = path.join(ROOT_DIR, srcName);
  const { data, info } = await sharp(srcPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  applyExteriorWhiteCutout(data, w, h);

  const comps = extractConnectedComponents(data, w, h, 180);
  if (comps.length !== 5) {
    throw new Error(`${srcName}: esperava 5 componentes conectados, encontrei ${comps.length}`);
  }

  // Classificação determinística pelas coordenadas das 5 peças:
  // wingFar = menor cy (topo), wingNear = maior cy (base), tail = menor cx, head = maior cx, torso = centro
  const byCy = [...comps].sort((a, b) => a.cy - b.cy);
  const wingFar = byCy[0];
  const wingNear = byCy[byCy.length - 1];
  const mid = byCy.slice(1, 4).sort((a, b) => a.cx - b.cx);
  const tail = mid[0];
  const torso = mid[1];
  const head = mid[2];

  const placements: PackPlacement[] = [
    { comp: tail, destX: 4, destY: 4, destW: 146, destH: 228, alignX: 'right', alignY: 'center', padX: 12 },
    { comp: torso, destX: 156, destY: 4, destW: 210, destH: 228, alignX: 'center', alignY: 'center' },
    { comp: head, destX: 372, destY: 4, destW: 136, destH: 228, alignX: 'left', alignY: 'center', padX: 10 },
    { comp: wingFar, destX: 16, destY: 244, destW: 220, destH: 264, alignX: 'center', alignY: 'fixedBottom', padY: 24 },
    { comp: wingNear, destX: 264, destY: 244, destW: 232, destH: 264, alignX: 'center', alignY: 'fixedTop', padY: 24 },
  ];

  const res = await renderPackedSheet512(data, w, h, placements, 2.0, outAbs);
  console.log(
    `✓ ${srcName} -> ${path.relative(ROOT_DIR, outAbs)} (512x512 bird_ambient, scale=${res.scaleUsed.toFixed(2)}, ${(res.bytes / 1024).toFixed(1)} KB)`
  );
}

/**
 * Empacota as 2 aves caçáveis de 7 peças (`duck`, `pheasant`)
 * no molde canônico `RIG_TEMPLATE_BIRD_GROUND` (512×512, 7 slots estritamente disjuntos).
 */
async function processGroundBirdRig(srcName: string, outAbs: string): Promise<void> {
  const srcPath = path.join(ROOT_DIR, srcName);
  const { data, info } = await sharp(srcPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  applyExteriorWhiteCutout(data, w, h);

  const comps = extractConnectedComponents(data, w, h, 180);
  if (comps.length !== 7) {
    throw new Error(`${srcName}: esperava 7 componentes conectados, encontrei ${comps.length}`);
  }

  // Identifica torso (maior área), 2 patas (menores áreas na base y > 170),
  // wingFar (topo-esq, menor cy entre as restantes), head (maior cx no topo),
  // tail (menor cx), wingNear (inferior-dir)
  const byAreaDesc = [...comps].sort((a, b) => b.area - a.area);
  const torso = byAreaDesc[0];
  const rest = byAreaDesc.slice(1);

  const bottomLegs = rest.filter((c) => c.cy > 185 && c.cx < 140).sort((a, b) => a.cx - b.cx);
  if (bottomLegs.length !== 2) {
    throw new Error(`${srcName}: esperava 2 patas inferiores, encontrei ${bottomLegs.length}`);
  }
  const legNear = bottomLegs[0];
  const legFar = bottomLegs[1];

  const nonLeg = rest.filter((c) => c !== legNear && c !== legFar);
  const tail = [...nonLeg].sort((a, b) => a.cx - b.cx)[0];
  const remaining3 = nonLeg.filter((c) => c !== tail);
  const wingNear = [...remaining3].sort((a, b) => b.cy - a.cy)[0];
  const top2 = remaining3.filter((c) => c !== wingNear).sort((a, b) => a.cx - b.cx);
  const wingFar = top2[0];
  const head = top2[1];

  // Alinhamento consistente de `tail` pela base direita para acomodar cauda curta (duck) e longa arqueada (pheasant)
  const placements: PackPlacement[] = [
    { comp: tail, destX: 4, destY: 4, destW: 124, destH: 240, alignX: 'right', alignY: 'fixedBottom', padX: 10, padY: 36 },
    { comp: torso, destX: 134, destY: 4, destW: 224, destH: 240, alignX: 'center', alignY: 'center' },
    { comp: head, destX: 364, destY: 4, destW: 144, destH: 240, alignX: 'left', alignY: 'fixedBottom', padX: 12, padY: 64 },
    { comp: wingFar, destX: 4, destY: 256, destW: 142, destH: 252, alignX: 'center', alignY: 'fixedBottom', padY: 28 },
    { comp: wingNear, destX: 152, destY: 256, destW: 196, destH: 252, alignX: 'center', alignY: 'fixedTop', padY: 28 },
    { comp: legNear, destX: 354, destY: 256, destW: 74, destH: 252, alignX: 'center', alignY: 'fixedTop', padY: 26 },
    { comp: legFar, destX: 434, destY: 256, destW: 74, destH: 252, alignX: 'center', alignY: 'fixedTop', padY: 26 },
  ];

  const res = await renderPackedSheet512(data, w, h, placements, 1.75, outAbs);
  console.log(
    `✓ ${srcName} -> ${path.relative(ROOT_DIR, outAbs)} (512x512 bird_ground, scale=${res.scaleUsed.toFixed(2)}, ${(res.bytes / 1024).toFixed(1)} KB)`
  );
}

async function main(): Promise<void> {
  const ambientBirds: Array<[string, string]> = [
    ['bird_woodland_rigsheet.png', 'bird_woodland_rigsheet'],
    ['bird_eagle_rigsheet.png', 'bird_eagle_rigsheet'],
    ['bird_crow_rigsheet.png', 'bird_crow_rigsheet'],
  ];
  const groundBirds: Array<[string, string]> = [
    ['duck_rigsheet.png', 'duck_rigsheet'],
    ['pheasant_rigsheet.png', 'pheasant_rigsheet'],
  ];
  const quadrupeds: Array<[string, string, number | undefined]> = [
    ['bear_rigsheet.png', 'bear_rigsheet', 89],
    ['goat_rigsheet.png', 'goat_rigsheet', undefined],
    ['elk_rigsheet.png', 'elk_rigsheet', undefined],
  ];

  const newEntries: Record<string, string> = {};
  const processedRawPngs: string[] = [];

  for (const [src, key] of ambientBirds) {
    const outAbs = path.join(CHARACTERS_DIR, `${key}.webp`);
    await processAmbientBirdRig(src, outAbs);
    newEntries[key] = `/assets/characters/${key}.webp`;
    processedRawPngs.push(src);
  }

  for (const [src, key] of groundBirds) {
    const outAbs = path.join(CHARACTERS_DIR, `${key}.webp`);
    await processGroundBirdRig(src, outAbs);
    newEntries[key] = `/assets/characters/${key}.webp`;
    processedRawPngs.push(src);
  }

  for (const [src, key, splitX] of quadrupeds) {
    const outAbs = path.join(CHARACTERS_DIR, `${key}.webp`);
    await processQuadrupedFaunaRig(src, outAbs, splitX);
    newEntries[key] = `/assets/characters/${key}.webp`;
    processedRawPngs.push(src);
  }

  // Confirma existência e dimensões 512×512 de todos os 8 WebPs antes de remover os PNGs brutos
  for (const key of Object.keys(newEntries)) {
    const outAbs = path.join(CHARACTERS_DIR, `${key}.webp`);
    const meta = await sharp(outAbs).metadata();
    if (meta.width !== 512 || meta.height !== 512) {
      throw new Error(`Validação final falhou para ${key}.webp (${meta.width}x${meta.height})`);
    }
  }

  // Sincroniza public/assets/manifest.json e public/sprites/manifest.json
  const assetsJson = JSON.parse(await fs.readFile(ASSETS_MANIFEST_PATH, 'utf8')) as {
    assets?: Record<string, string>;
  };
  assetsJson.assets = { ...(assetsJson.assets ?? {}), ...newEntries };
  await fs.writeFile(ASSETS_MANIFEST_PATH, `${JSON.stringify(assetsJson, null, 2)}\n`, 'utf8');

  const spritesJson = JSON.parse(await fs.readFile(SPRITES_MANIFEST_PATH, 'utf8')) as {
    sprites?: Record<string, string>;
  };
  spritesJson.sprites = { ...(spritesJson.sprites ?? {}), ...newEntries };
  await fs.writeFile(SPRITES_MANIFEST_PATH, `${JSON.stringify(spritesJson, null, 2)}\n`, 'utf8');

  // Remove apenas os 8 PNGs brutos processados (mantendo mount_warg_rigsheet.png e mount_warhorse_rigsheet.png)
  for (const raw of processedRawPngs) {
    await fs.unlink(path.join(ROOT_DIR, raw));
  }

  console.log(
    `✓ Manifests sincronizados (assets=${Object.keys(assetsJson.assets).length}, sprites=${Object.keys(spritesJson.sprites).length}) e ${processedRawPngs.length} PNGs brutos removidos da raiz.`
  );
}

main().catch((err) => {
  console.error('[optimize-v0413-fauna] Erro:', err);
  process.exit(1);
});
