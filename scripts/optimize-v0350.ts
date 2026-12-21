import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

sharp.cache(false);

const ROOT_DIR = process.cwd();
const ASSETS_DIR = path.join(ROOT_DIR, 'public/assets');
const SPRITES_DIR = path.join(ROOT_DIR, 'public/sprites');
const ASSETS_MANIFEST_PATH = path.join(ASSETS_DIR, 'manifest.json');
const SPRITES_MANIFEST_PATH = path.join(SPRITES_DIR, 'manifest.json');

interface WhiteCutoutOptions {
  removeInteriorHoles?: boolean;
  preserveWarmGlow?: boolean;
  interiorLumMin?: number;
  interiorMaxChroma?: number;
}

function applyWhiteCutout(
  data: Buffer,
  w: number,
  h: number,
  opts: WhiteCutoutOptions = {}
): void {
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
    if (opts.preserveWarmGlow && r > b + 20 && r > g + 8) {
      return false;
    }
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

  if (opts.removeInteriorHoles) {
    const minCThresh = opts.interiorLumMin ?? 234;
    const maxChroma = opts.interiorMaxChroma ?? 14;
    for (let idx = 0; idx < total; idx++) {
      if (removed[idx]) continue;
      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      if (minC >= minCThresh && maxC - minC <= maxChroma) {
        removed[idx] = 1;
      }
    }
  }

  for (let idx = 0; idx < total; idx++) {
    if (removed[idx]) {
      data[idx * 4 + 3] = 0;
    }
  }

  // Suavização anti-aliasing em bordas adjacentes ao fundo removido
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (removed[idx]) continue;
      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];

      // Para halos quentes (ex.: chama da tocha), preserva a cor alaranjada com alpha suave
      if (opts.preserveWarmGlow) {
        const warmth = r - b;
        const maxC = Math.max(r, g, b);
        if (warmth > 10 && r >= g && maxC > 215) {
          const glowFade = Math.max(0.06, Math.min(1, warmth / 115));
          const lumNearWhite = Math.max(0, Math.min(1, (254 - b) / 90));
          data[p + 3] = Math.round(data[p + 3] * Math.min(1, Math.max(glowFade, lumNearWhite)));
          continue;
        }
      }

      let emptyNeighbors = 0;
      if (removed[idx - 1]) emptyNeighbors++;
      if (removed[idx + 1]) emptyNeighbors++;
      if (removed[idx - w]) emptyNeighbors++;
      if (removed[idx + w]) emptyNeighbors++;
      if (emptyNeighbors === 0) continue;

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
  pad = 4,
  alphaThresh = 20
): { left: number; top: number; width: number; height: number } | null {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > alphaThresh) {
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

async function ensureDir(filePath: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
}

async function processSprite(
  srcName: string,
  outAbs: string,
  maxDim: number,
  opts: WhiteCutoutOptions & { autoTrim?: boolean } = {}
): Promise<void> {
  const srcPath = path.join(ROOT_DIR, srcName);
  await ensureDir(outAbs);
  const { data, info } = await sharp(srcPath)
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  applyWhiteCutout(data, info.width, info.height, opts);
  let pipe = sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } });

  if (opts.autoTrim !== false) {
    const bounds = findOpaqueBounds(data, info.width, info.height, opts.preserveWarmGlow ? 8 : 3, opts.preserveWarmGlow ? 10 : 20);
    if (bounds) pipe = pipe.extract(bounds);
  }

  const buf = await pipe
    .resize(maxDim, maxDim, { fit: 'inside', withoutEnlargement: opts.autoTrim !== false })
    .webp({ quality: 92, alphaQuality: 100, effort: 5 })
    .toBuffer();
  await fs.writeFile(outAbs, buf);
  const meta = await sharp(buf).metadata();
  console.log(`✓ ${srcName} -> ${path.relative(ROOT_DIR, outAbs)} (${meta.width}x${meta.height}, ${(buf.length / 1024).toFixed(1)} KB)`);
}

async function processRigSheet512(
  srcName: string,
  outAbs: string,
  opts: WhiteCutoutOptions = {}
): Promise<void> {
  const srcPath = path.join(ROOT_DIR, srcName);
  await ensureDir(outAbs);
  const { data, info } = await sharp(srcPath)
    .resize(512, 512, { fit: 'fill' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  applyWhiteCutout(data, info.width, info.height, opts);
  const buf = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .webp({ quality: 94, alphaQuality: 100, effort: 5 })
    .toBuffer();
  await fs.writeFile(outAbs, buf);
  console.log(`✓ ${srcName} -> ${path.relative(ROOT_DIR, outAbs)} (512x512, ${(buf.length / 1024).toFixed(1)} KB)`);
}

async function processSeamlessSoilTile(srcName: string, outAbs: string): Promise<void> {
  const srcPath = path.join(ROOT_DIR, srcName);
  await ensureDir(outAbs);
  const { data, info } = await sharp(srcPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  // Detecta o retângulo interno de solo aparando toda a margem branca externa + 2px de segurança
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      if (!(r > 232 && g > 232 && b > 232)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const inset = 2;
  const left = Math.min(w - 2, minX + inset);
  const top = Math.min(h - 2, minY + inset);
  const width = Math.max(2, maxX - minX + 1 - inset * 2);
  const height = Math.max(2, maxY - minY + 1 - inset * 2);

  const buf = await sharp(data, { raw: { width: w, height: h, channels: 4 } })
    .extract({ left, top, width, height })
    .resize(256, 256, { fit: 'fill' })
    .removeAlpha()
    .webp({ quality: 92, effort: 5 })
    .toBuffer();
  await fs.writeFile(outAbs, buf);
  console.log(`✓ ${srcName} -> ${path.relative(ROOT_DIR, outAbs)} (256x256 seamless trim ${width}x${height}, ${(buf.length / 1024).toFixed(1)} KB)`);
}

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

function extractConnectedComponents(data: Buffer, w: number, h: number): CompMask[] {
  const total = w * h;
  const seen = new Uint8Array(total);
  const q = new Int32Array(total);
  const comps: CompMask[] = [];

  for (let i = 0; i < total; i++) {
    if (seen[i] || data[i * 4 + 3] < 20) continue;
    let hd = 0, tl = 0;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, sumX = 0, sumY = 0;
    const pixels: number[] = [];
    q[tl++] = i;
    seen[i] = 1;
    while (hd < tl) {
      const idx = q[hd++];
      const x = idx % w;
      const y = (idx - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      sumX += x;
      sumY += y;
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
    if (pixels.length > 350) {
      comps.push({
        x0,
        y0,
        x1,
        y1,
        cx: sumX / pixels.length,
        cy: sumY / pixels.length,
        area: pixels.length,
        pixels,
      });
    }
  }
  return comps;
}

/**
 * Converte um rigsheet de pet (dog/cat/fox) para o layout canônico de 7 peças em `512×512`
 * compatível com `RIG_TEMPLATE_QUADRUPED`, preservando pelos brancos/cremes internos e
 * espelhando horizontalmente a **cabeça** e as **4 patas** para todas apontarem para a direita.
 */
async function processPetRigSheet(srcName: string, outAbs: string): Promise<void> {
  const srcPath = path.join(ROOT_DIR, srcName);
  await ensureDir(outAbs);
  const { data, info } = await sharp(srcPath)
    .resize(512, 512, { fit: 'fill' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  // Protege áreas brancas/cremes internas (removeInteriorHoles: false)
  applyWhiteCutout(data, w, h, { removeInteriorHoles: false });

  const comps = extractConnectedComponents(data, w, h);
  if (comps.length !== 7) {
    throw new Error(`${srcName}: esperava 7 componentes conectados, encontrei ${comps.length}`);
  }

  // Identifica semanticamente cada peça pela posição e área
  const byAreaDesc = [...comps].sort((a, b) => b.area - a.area);
  const torso = byAreaDesc[0];
  const remaining = byAreaDesc.slice(1);
  // Cabeça: componente superior-direito (maior cx entre os acima de y=220)
  const upper = remaining.filter((c) => c.cy < 220).sort((a, b) => a.cx - b.cx);
  const tail = upper[0];
  const head = upper[upper.length - 1];
  // 4 patas: linha inferior (y > 280), ordenadas da esquerda para a direita
  const legs = remaining
    .filter((c) => c !== tail && c !== head)
    .sort((a, b) => a.cx - b.cx);
  if (legs.length !== 4) {
    throw new Error(`${srcName}: esperava 4 patas, encontrei ${legs.length}`);
  }

  // Slots canônicos de `RIG_TEMPLATE_QUADRUPED` (estritamente disjuntos em 512×512):
  const slots: Array<{
    comp: CompMask;
    destX: number;
    destY: number;
    destW: number;
    destH: number;
    mirrorX: boolean;
  }> = [
    { comp: tail, destX: 4, destY: 4, destW: 108, destH: 256, mirrorX: false },
    { comp: torso, destX: 118, destY: 4, destW: 228, destH: 256, mirrorX: false },
    { comp: head, destX: 352, destY: 4, destW: 156, destH: 256, mirrorX: true },
    // legBackNear (mais à direita no PNG original), legBackFar (3ª), legFrontNear (2ª), legFrontFar (1ª)
    { comp: legs[3], destX: 10, destY: 268, destW: 114, destH: 240, mirrorX: true },
    { comp: legs[2], destX: 136, destY: 268, destW: 114, destH: 240, mirrorX: true },
    { comp: legs[1], destX: 262, destY: 268, destW: 114, destH: 240, mirrorX: true },
    { comp: legs[0], destX: 388, destY: 268, destW: 114, destH: 240, mirrorX: true },
  ];

  const outComposites: Array<Parameters<ReturnType<typeof sharp>['composite']>[0][number]> = [];

  for (const slot of slots) {
    const { comp, destX, destY, destW, destH, mirrorX } = slot;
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

    let pipe = sharp(pieceBuf, { raw: { width: cw, height: ch, channels: 4 } });
    if (mirrorX) pipe = pipe.flop();

    // Redimensiona preservando proporção para caber dentro do slot com folga de 4px
    const maxW = destW - 8;
    const maxH = destH - 8;
    const scale = Math.min(maxW / cw, maxH / ch);
    const rw = Math.max(1, Math.round(cw * scale));
    const rh = Math.max(1, Math.round(ch * scale));
    const resized = await pipe.resize(rw, rh, { fit: 'fill' }).png().toBuffer();

    outComposites.push({
      input: resized,
      left: destX + Math.round((destW - rw) * 0.5),
      top: destY + Math.round((destH - rh) * 0.5),
    });
  }

  const finalBuf = await sharp({
    create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite(outComposites)
    .webp({ quality: 94, alphaQuality: 100, effort: 5 })
    .toBuffer();

  await fs.writeFile(outAbs, finalBuf);
  console.log(`✓ ${srcName} -> ${path.relative(ROOT_DIR, outAbs)} (512x512 packed + head/4 legs mirrored, ${(finalBuf.length / 1024).toFixed(1)} KB)`);
}

async function main(): Promise<void> {
  const newManifestEntries: Record<string, string> = {};
  const newAssetsEntries: Record<string, string> = {};

  const registerSprite = (key: string, relUrl: string, alsoInAssets = false) => {
    newManifestEntries[key] = relUrl;
    if (alsoInAssets) newAssetsEntries[key] = relUrl;
  };

  const rawToDelete: string[] = [];

  // Lote 1 — Itens de mão no HAND_SOCKET (256x256)
  const lote1: Array<[string, string, WhiteCutoutOptions]> = [
    ['tool_hammer.png', 'tool_hammer', { removeInteriorHoles: false }],
    ['tool_torch.png', 'tool_torch', { removeInteriorHoles: false, preserveWarmGlow: true }],
    ['item_wood_bundle.png', 'item_wood_bundle', { removeInteriorHoles: false }],
    ['item_basket_berries.png', 'item_basket_berries', { removeInteriorHoles: false }],
    ['item_apple.png', 'item_apple', { removeInteriorHoles: false }],
    ['item_meat_cut.png', 'item_meat_cut', { removeInteriorHoles: false }],
  ];
  for (const [src, key, opts] of lote1) {
    await processSprite(src, path.join(SPRITES_DIR, 'agents', `${key}.webp`), 256, opts);
    registerSprite(key, `/sprites/agents/${key}.webp`);
    rawToDelete.push(src);
  }

  // Lote 2 — Roupas RIG_TEMPLATE_HUMANOID (512x512) + Capuz isolado (256x256)
  const lote2Rigs: Array<[string, string, WhiteCutoutOptions]> = [
    ['outfit_winter_rigsheet.png', 'outfit_winter_rigsheet', { removeInteriorHoles: false }],
    ['robe_caster_rigsheet.png', 'robe_caster_rigsheet', { removeInteriorHoles: false }],
    ['armor_hobgoblin_rigsheet.png', 'armor_hobgoblin_rigsheet', { removeInteriorHoles: false }],
  ];
  for (const [src, key, opts] of lote2Rigs) {
    await processRigSheet512(src, path.join(ASSETS_DIR, 'characters', `${key}.webp`), opts);
    registerSprite(key, `/assets/characters/${key}.webp`, true);
    rawToDelete.push(src);
  }
  await processSprite(
    'sprite_unico_de_acessorio_medieval.png',
    path.join(SPRITES_DIR, 'agents', 'hat_hood.webp'),
    256,
    { removeInteriorHoles: false }
  );
  registerSprite('hat_hood', '/sprites/agents/hat_hood.webp');
  rawToDelete.push('sprite_unico_de_acessorio_medieval.png');

  // Lote 3 — Aranha RIG_TEMPLATE_SPIDER (512x512)
  await processRigSheet512(
    'exploded_rig_sheet_de_aranha.png',
    path.join(ASSETS_DIR, 'characters', 'spider_rigsheet.webp'),
    { removeInteriorHoles: false }
  );
  registerSprite('spider_rigsheet', '/assets/characters/spider_rigsheet.webp', true);
  rawToDelete.push('exploded_rig_sheet_de_aranha.png');

  // Lote 4 — Props de interior de masmorra (256x256)
  const lote4: Array<[string, string, WhiteCutoutOptions]> = [
    ['dungeon_fountain.png', 'dungeon_fountain', { removeInteriorHoles: false }],
    ['dungeon_stairs_down.png', 'dungeon_stairs_down', { removeInteriorHoles: false }],
    ['dungeon_lava_crack.png', 'dungeon_lava_crack', { removeInteriorHoles: false, preserveWarmGlow: true }],
    ['dungeon_sarcophagus.png', 'dungeon_sarcophagus', { removeInteriorHoles: false }],
  ];
  for (const [src, key, opts] of lote4) {
    await processSprite(src, path.join(SPRITES_DIR, `${key}.webp`), 256, opts);
    registerSprite(key, `/sprites/${key}.webp`);
    rawToDelete.push(src);
  }

  // Lote 5 — Fazendas retas estilo Stardew Valley (12 sprites, 256x256)
  const soils: Array<[string, string]> = [
    ['soil_tilled_dry.png', 'soil_tilled_dry'],
    ['soil_tilled_watered.png', 'soil_tilled_watered'],
    ['soil_seeded.png', 'soil_seeded'],
  ];
  for (const [src, key] of soils) {
    await processSeamlessSoilTile(src, path.join(SPRITES_DIR, `${key}.webp`));
    registerSprite(key, `/sprites/${key}.webp`);
    rawToDelete.push(src);
  }
  const farmExtras: Array<[string, string]> = [
    ['fence_corner.png', 'fence_corner'],
    ['fence_vertical.png', 'fence_vertical'],
    ['crop_spring_growing.png', 'crop_spring_growing'],
    ['crop_spring_ready.png', 'crop_spring_ready'],
    ['crop_summer_growing.png', 'crop_summer_growing'],
    ['crop_summer_ready.png', 'crop_summer_ready'],
    ['crop_autumn_growing.png', 'crop_autumn_growing'],
    ['crop_autumn_ready.png', 'crop_autumn_ready'],
    ['crop_winter_dormant.png', 'crop_winter_dormant'],
  ];
  for (const [src, key] of farmExtras) {
    await processSprite(src, path.join(SPRITES_DIR, `${key}.webp`), 256, { removeInteriorHoles: false });
    registerSprite(key, `/sprites/${key}.webp`);
    rawToDelete.push(src);
  }

  // Lote Extra — Quintais produtivos, galinhas e bengala (6 sprites, 256x256)
  const loteExtra: Array<[string, string, string]> = [
    ['backyard_coop.png', 'backyard_coop', SPRITES_DIR],
    ['backyard_apiary.png', 'backyard_apiary', SPRITES_DIR],
    ['backyard_garden.png', 'backyard_garden', SPRITES_DIR],
    ['animal_chicken_idle.png', 'animal_chicken_idle', SPRITES_DIR],
    ['animal_chicken_peck.png', 'animal_chicken_peck', SPRITES_DIR],
    ['item_walking_cane.png', 'item_walking_cane', path.join(SPRITES_DIR, 'agents')],
  ];
  for (const [src, key, dir] of loteExtra) {
    await processSprite(src, path.join(dir, `${key}.webp`), 256, { removeInteriorHoles: false });
    const url = dir === SPRITES_DIR ? `/sprites/${key}.webp` : `/sprites/agents/${key}.webp`;
    registerSprite(key, url);
    rawToDelete.push(src);
  }

  // Lote 6 — Pets comunitários RIG_TEMPLATE_QUADRUPED (512x512, espelhando cabeça + 4 patas)
  const lote6: Array<[string, string]> = [
    ['pet_dog_rigsheet.png', 'pet_dog_rigsheet'],
    ['pet_cat_rigsheet.png', 'pet_cat_rigsheet'],
    ['pet_fox_rigsheet.png', 'pet_fox_rigsheet'],
  ];
  for (const [src, key] of lote6) {
    await processPetRigSheet(src, path.join(ASSETS_DIR, 'characters', `${key}.webp`));
    registerSprite(key, `/assets/characters/${key}.webp`, true);
    rawToDelete.push(src);
  }

  // Remove PNGs brutos da raiz
  for (const f of rawToDelete) {
    await fs.unlink(path.join(ROOT_DIR, f));
  }
  console.log(`✓ Removidos ${rawToDelete.length} PNGs brutos da raiz.`);

  // Sincronizar manifests
  const assetsJson = JSON.parse(await fs.readFile(ASSETS_MANIFEST_PATH, 'utf8')) as {
    assets?: Record<string, string>;
  };
  assetsJson.assets = { ...(assetsJson.assets ?? {}), ...newAssetsEntries };
  await fs.writeFile(ASSETS_MANIFEST_PATH, `${JSON.stringify(assetsJson, null, 2)}\n`, 'utf8');

  const spritesJson = JSON.parse(await fs.readFile(SPRITES_MANIFEST_PATH, 'utf8')) as {
    sprites?: Record<string, string>;
  };
  spritesJson.sprites = { ...(spritesJson.sprites ?? {}), ...newManifestEntries };
  await fs.writeFile(SPRITES_MANIFEST_PATH, `${JSON.stringify(spritesJson, null, 2)}\n`, 'utf8');

  console.log(`✓ Manifests sincronizados (${Object.keys(newManifestEntries).length} novas chaves).`);
}

main().catch((err) => {
  console.error('[optimize-v0350] Erro:', err);
  process.exit(1);
});
