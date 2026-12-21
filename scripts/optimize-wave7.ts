import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

sharp.cache(false);

const ROOT_DIR = process.cwd();
const ASSETS_DIR = path.join(ROOT_DIR, 'public/assets');
const ASSETS_MANIFEST_PATH = path.join(ASSETS_DIR, 'manifest.json');
const SPRITES_MANIFEST_PATH = path.join(ROOT_DIR, 'public/sprites/manifest.json');

interface WhiteCutoutOptions {
  removeInteriorHoles?: boolean;
  interiorLumMin?: number;
  interiorMaxChroma?: number;
  interiorMinRMinusB?: number;
  excludeInteriorRegion?: (x: number, y: number, w: number, h: number) => boolean;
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
    if (r > 236 && g > 236 && b > 236) return true;
    const minC = Math.min(r, g, b);
    const maxC = Math.max(r, g, b);
    return minC > 224 && maxC - minC < 20;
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
    const minCThresh = opts.interiorLumMin ?? 232;
    const maxChroma = opts.interiorMaxChroma ?? 16;
    const maxWarmShift = opts.interiorMinRMinusB ?? 14;
    for (let idx = 0; idx < total; idx++) {
      if (removed[idx]) continue;
      const x = idx % w;
      const y = (idx - x) / w;
      if (opts.excludeInteriorRegion && opts.excludeInteriorRegion(x, y, w, h)) continue;
      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      if (minC >= minCThresh && maxC - minC <= maxChroma && Math.abs(r - b) <= maxWarmShift) {
        removed[idx] = 1;
      }
    }
  }

  for (let idx = 0; idx < total; idx++) {
    if (removed[idx]) {
      data[idx * 4 + 3] = 0;
    }
  }

  // Suavização anti-aliasing em bordas adjacentes ao fundo removido (tinta quente #3b2f24)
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

      if (lum > 195 && chroma < 34) {
        const fade = Math.max(0, Math.min(1, (244 - lum) / 52));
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

/**
 * Flood-fill BFS por célula 4×1 removendo fundo preto externo de tiras com objetos sólidos
 * (roda d'água e fogueira), além de vãos internos fechados na roda d'água e cone de fuligem
 * escura atrás das chamas da fogueira.
 */
function applyBlackCutoutStrip(
  data: Buffer,
  w: number,
  h: number,
  kind: 'water_wheel' | 'campfire'
): void {
  const frameW = Math.floor(w / 4);
  const maxBlackVal = kind === 'water_wheel' ? 28 : 26;

  for (let f = 0; f < 4; f++) {
    const startX = f * frameW;
    const total = frameW * h;
    const visited = new Uint8Array(total);
    const removed = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    const isBlack = (lx: number, y: number): boolean => {
      const p = (y * w + startX + lx) * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      return Math.max(r, g, b) <= maxBlackVal;
    };

    const enqueue = (lx: number, y: number) => {
      const li = y * frameW + lx;
      if (visited[li] || !isBlack(lx, y)) return;
      visited[li] = 1;
      removed[li] = 1;
      queue[tail++] = li;
    };

    for (let lx = 0; lx < frameW; lx++) {
      enqueue(lx, 0);
      enqueue(lx, h - 1);
    }
    for (let y = 1; y < h - 1; y++) {
      enqueue(0, y);
      enqueue(frameW - 1, y);
    }

    while (head < tail) {
      const li = queue[head++];
      const lx = li % frameW;
      const y = (li - lx) / frameW;
      if (lx > 0) enqueue(lx - 1, y);
      if (lx < frameW - 1) enqueue(lx + 1, y);
      if (y > 0) enqueue(lx, y - 1);
      if (y < h - 1) enqueue(lx, y + 1);
    }

    if (kind === 'water_wheel') {
      // Limpa os triângulos pretos fechados entre os raios da roda d'água (preservando contornos)
      for (let y = 0; y < h; y++) {
        for (let lx = 0; lx < frameW; lx++) {
          const li = y * frameW + lx;
          if (removed[li]) continue;
          const p = (y * w + startX + lx) * 4;
          const maxC = Math.max(data[p], data[p + 1], data[p + 2]);
          if (maxC <= 22) {
            removed[li] = 1;
          }
        }
      }
    } else if (kind === 'campfire') {
      // Converte o halo escuro de fumaça/luz atrás das chamas (y < 58% da célula) em brilho âmbar translúcido,
      // mantendo 100% opacos o anel de pedras, as toras e o núcleo vivo do fogo.
      for (let y = 0; y < h; y++) {
        for (let lx = 0; lx < frameW; lx++) {
          const li = y * frameW + lx;
          if (removed[li]) continue;
          const p = (y * w + startX + lx) * 4;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];
          const maxC = Math.max(r, g, b);
          if (y < h * 0.50 && lx > frameW * 0.26 && lx < frameW * 0.74 && maxC < 138) {
            if (maxC <= 34) {
              removed[li] = 1;
            } else {
              const t = (maxC - 34) / (138 - 34);
              // Em pixels de fuligem escura sem cor de fogo, reduz alpha mais forte;
              // em brilho âmbar, mantém cor luminosa quente com transparência suave.
              const isWarmGlow = r > g * 1.3 && r > b * 1.8;
              const alpha = isWarmGlow ? Math.round(t * t * 235) : Math.round(t * t * 140);
              data[p + 3] = Math.min(data[p + 3], alpha);
              if (isWarmGlow && alpha > 8) {
                data[p] = Math.min(255, Math.round(r / Math.max(0.28, t)));
                data[p + 1] = Math.min(255, Math.round(g / Math.max(0.28, t)));
                data[p + 2] = Math.min(255, Math.round(b / Math.max(0.28, t)));
              }
            }
          }
        }
      }
    }

    for (let y = 0; y < h; y++) {
      for (let lx = 0; lx < frameW; lx++) {
        const li = y * frameW + lx;
        const p = (y * w + startX + lx) * 4;
        if (removed[li]) {
          data[p + 3] = 0;
          continue;
        }
        const nearRemoved =
          (lx > 0 && removed[li - 1]) ||
          (lx < frameW - 1 && removed[li + 1]) ||
          (y > 0 && removed[li - frameW]) ||
          (y < h - 1 && removed[li + frameW]);
        if (nearRemoved) {
          const maxC = Math.max(data[p], data[p + 1], data[p + 2]);
          if (maxC < 58) {
            data[p + 3] = Math.min(
              data[p + 3],
              Math.round(((maxC - maxBlackVal) / Math.max(1, 58 - maxBlackVal)) * 210)
            );
          }
        }
      }
    }
  }
}

function findOpaqueBounds(
  data: Buffer,
  w: number,
  h: number
): { left: number; top: number; width: number; height: number } | null {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const pad = 4;
  const left = Math.max(0, minX - pad);
  const top = Math.max(0, minY - pad);
  const right = Math.min(w - 1, maxX + pad);
  const bottom = Math.min(h - 1, maxY + pad);
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

async function ensureDir(filePath: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
}

async function processPropWhiteCutout(
  srcName: string,
  outRel: string,
  opts: WhiteCutoutOptions,
  maxDim = 320
): Promise<void> {
  const srcPath = path.join(ROOT_DIR, srcName);
  const outPath = path.join(ASSETS_DIR, outRel);
  await ensureDir(outPath);

  const { data, info } = await sharp(srcPath)
    .rotate()
    .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  applyWhiteCutout(data, info.width, info.height, opts);
  let pipe = sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } });
  const bounds = findOpaqueBounds(data, info.width, info.height);
  if (bounds) pipe = pipe.extract(bounds);

  const buf = await pipe
    .resize(maxDim, maxDim, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 92, alphaQuality: 100, effort: 6 })
    .toBuffer();
  await fs.writeFile(outPath, buf);
  const meta = await sharp(buf).metadata();
  console.log(`✓ ${srcName} -> public/assets/${outRel} (${meta.width}x${meta.height}, ${(buf.length / 1024).toFixed(1)} KB)`);
}

async function main(): Promise<void> {
  await fs.mkdir(ASSETS_DIR, { recursive: true });

  // 1. Água base seamless 512x512 (full-bleed)
  {
    const src = path.join(ROOT_DIR, 'cenario_textura_de_agua_base_vista_de_cima_top_dow.png');
    const out = path.join(ASSETS_DIR, 'env/water_base_tile.webp');
    await ensureDir(out);
    const buf = await sharp(src).resize(512, 512).webp({ quality: 90, effort: 6 }).toBuffer();
    await fs.writeFile(out, buf);
    console.log(`✓ water_base_tile.webp (512x512, ${(buf.length / 1024).toFixed(1)} KB)`);
  }

  // 2. Strips 'screen' (water_foam_strip, water_ripple_strip) -> 1024x256 (256x256 por quadro)
  for (const [srcName, outRel] of [
    ['env_espuma_branca_de_margem_de_agua_strip.png', 'env/water_foam_strip.webp'],
    ['env_anel_de_ondulacao_na_agua_strip.png', 'env/water_ripple_strip.webp'],
  ] as const) {
    const out = path.join(ASSETS_DIR, outRel);
    await ensureDir(out);
    const buf = await sharp(path.join(ROOT_DIR, srcName))
      .resize(1024, 256, { fit: 'fill' })
      .webp({ quality: 90, effort: 6 })
      .toBuffer();
    await fs.writeFile(out, buf);
    console.log(`✓ ${outRel} (1024x256, ${(buf.length / 1024).toFixed(1)} KB)`);
  }

  // 3. chimney_smoke_strip: remove toda a chaminé de tijolos abaixo de y=342 mantendo fumaça pura sobre fundo preto para 'screen'
  {
    const src = path.join(ROOT_DIR, 'env_fumaca_suave_de_chamine_strip.png');
    const out = path.join(ASSETS_DIR, 'env/chimney_smoke_strip.webp');
    await ensureDir(out);
    const { data, info } = await sharp(src).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const cropH = 342;
    const fadeStart = 306;
    for (let y = fadeStart; y < cropH; y++) {
      const keep = Math.max(0, 1 - (y - fadeStart) / (cropH - fadeStart));
      for (let x = 0; x < info.width; x++) {
        const p = (y * info.width + x) * 4;
        data[p] = Math.round(data[p] * keep);
        data[p + 1] = Math.round(data[p + 1] * keep);
        data[p + 2] = Math.round(data[p + 2] * keep);
      }
    }
    const buf = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
      .extract({ left: 0, top: 0, width: info.width, height: cropH })
      .resize(1024, 171, { fit: 'fill' })
      .webp({ quality: 90, effort: 6 })
      .toBuffer();
    await fs.writeFile(out, buf);
    console.log(`✓ env/chimney_smoke_strip.webp (1024x171, ${(buf.length / 1024).toFixed(1)} KB)`);
  }

  // 4. water_wheel_strip & campfire_strip: recorte do fundo preto externo mantendo pedras/madeira sólidas
  for (const [srcName, outRel, kind] of [
    ['env_roda_dagua_antiga_strip.png', 'env/water_wheel_strip.webp', 'water_wheel'],
    ['env_chama_de_fogueira_aconchegante_strip.png', 'env/campfire_strip.webp', 'campfire'],
  ] as const) {
    const out = path.join(ASSETS_DIR, outRel);
    await ensureDir(out);
    const { data, info } = await sharp(path.join(ROOT_DIR, srcName))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    applyBlackCutoutStrip(data, info.width, info.height, kind);
    const buf = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
      .resize(1024, 256, { fit: 'fill' })
      .webp({ quality: 92, alphaQuality: 100, effort: 6 })
      .toBuffer();
    await fs.writeFile(out, buf);
    console.log(`✓ ${outRel} (1024x256, ${(buf.length / 1024).toFixed(1)} KB)`);
  }

  // 5. Props da Vila (recorte de fundo branco puro para transparente)
  await processPropWhiteCutout('Stone_well_game_sprite_illustration_1ee497d7.jpg', 'props/village_well.webp', {
    removeInteriorHoles: true,
    interiorLumMin: 235,
    interiorMaxChroma: 14,
    // Protege pedra cinza/clara da base e balde; limpa apenas vãos brancos sob o telhado/roldana
    excludeInteriorRegion: (_x, y, _w, h) => y > h * 0.56,
  });

  await processPropWhiteCutout('Wooden_fishing_boat_sprite_illus…_33fc10e3.jpg', 'props/fishing_boat.webp', {
    removeInteriorHoles: true,
    interiorLumMin: 242,
    interiorMaxChroma: 8,
    interiorMinRMinusB: 6,
    // Limpa apenas vãos triangulares puros entre cordas na parte superior, protegendo a vela creme
    excludeInteriorRegion: (_x, y, _w, h) => y > h * 0.44,
  });

  await processPropWhiteCutout('Pilha_de_lenha_cortada_sprite_f92d57ca.jpg', 'props/firewood_pile.webp', {
    removeInteriorHoles: true,
    interiorLumMin: 242,
    interiorMaxChroma: 10,
    interiorMinRMinusB: 8,
  });

  await processPropWhiteCutout('Medieval_fantasy_market_barrels_…_8f6c59bd.jpg', 'props/market_crates_barrels.webp', {
    removeInteriorHoles: false,
  });

  // Nota semântica: cenario_cerca...png é a cerca fechada contínua + lampião;
  // Cozy_medieval_wooden_fence...jpg é a cerca com portão + lampião.
  await processPropWhiteCutout('cenario_cerca_de_madeira_rustica_complementary_sem.png', 'props/fence_segment.webp', {
    removeInteriorHoles: true,
    interiorLumMin: 230,
    interiorMaxChroma: 18,
    interiorMinRMinusB: 14,
  });

  await processPropWhiteCutout('Cozy_medieval_wooden_fence_sprite_f28a91a5.jpg', 'props/fence_gate.webp', {
    removeInteriorHoles: true,
    interiorLumMin: 230,
    interiorMaxChroma: 18,
    interiorMinRMinusB: 14,
  });

  // 6. Aldeão Humano Rig Sheet (512x512 sem trim para preservar coordenadas dos pivôs)
  {
    const baldSrc = path.join(ROOT_DIR, 'rigsheet_cabeca_humana_neutra_careca_sem_nenhum_fio_neutral.png');
    const legacySrc = path.join(ROOT_DIR, 'rigsheet_humanos_aldeao_neutral.png');
    const src = await fs.access(baldSrc).then(() => baldSrc).catch(() => legacySrc);
    const out = path.join(ASSETS_DIR, 'characters/villager_human_rigsheet.webp');
    await ensureDir(out);
    const { data, info } = await sharp(src)
      .resize(512, 512, { fit: 'fill' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    applyWhiteCutout(data, info.width, info.height, { removeInteriorHoles: false });
    const buf = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
      .webp({ quality: 94, alphaQuality: 100, effort: 6 })
      .toBuffer();
    await fs.writeFile(out, buf);
    console.log(`✓ characters/villager_human_rigsheet.webp (${info.width}x${info.height}, ${(buf.length / 1024).toFixed(1)} KB)`);
  }

  // 7. Sincronizar manifests (public/assets/manifest.json e public/sprites/manifest.json)
  const wave7Manifest: Record<string, string> = {
    water_base_tile: '/assets/env/water_base_tile.webp',
    water_foam_strip: '/assets/env/water_foam_strip.webp',
    water_ripple_strip: '/assets/env/water_ripple_strip.webp',
    water_wheel_strip: '/assets/env/water_wheel_strip.webp',
    campfire_strip: '/assets/env/campfire_strip.webp',
    chimney_smoke_strip: '/assets/env/chimney_smoke_strip.webp',
    village_well: '/assets/props/village_well.webp',
    fishing_boat: '/assets/props/fishing_boat.webp',
    firewood_pile: '/assets/props/firewood_pile.webp',
    market_crates_barrels: '/assets/props/market_crates_barrels.webp',
    fence_segment: '/assets/props/fence_segment.webp',
    fence_gate: '/assets/props/fence_gate.webp',
    villager_human_rigsheet: '/assets/characters/villager_human_rigsheet.webp',
  };

  await fs.writeFile(
    ASSETS_MANIFEST_PATH,
    `${JSON.stringify({ assets: wave7Manifest }, null, 2)}\n`,
    'utf8'
  );

  const spritesRaw = await fs.readFile(SPRITES_MANIFEST_PATH, 'utf8');
  const spritesJson = JSON.parse(spritesRaw) as { sprites?: Record<string, string> };
  spritesJson.sprites = { ...(spritesJson.sprites ?? {}), ...wave7Manifest };
  await fs.writeFile(SPRITES_MANIFEST_PATH, `${JSON.stringify(spritesJson, null, 2)}\n`, 'utf8');

  console.log('✓ Manifests sincronizados em public/assets/manifest.json e public/sprites/manifest.json');
}

main().catch((err) => {
  console.error('[optimize-wave7] Erro:', err);
  process.exit(1);
});
