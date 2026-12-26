import type { CivilizedRace, ClanCrest } from '../types/world';
import { getLoadedSprite, type ProcessedSprite, type SpriteKey } from './spriteAssets';

export type TintMode =
  | 'hair'
  | 'skin'
  | 'tunic_soft'
  | 'blade_material'
  | 'shield_crest'
  | 'realm_crest'
  | 'cape_clan'
  | 'outfit_clan'
  | 'puddle_tint'
  | 'monster_tint'
  | 'slime_elemental'
  | 'rig_skin'
  | 'chicken_plumage'
  | 'pet_coat'
  | 'nemesis_headgear';

interface Rgb {
  r: number;
  g: number;
  b: number;
}

/**
 * Cache global de paleta em O(1) indexado por `(spriteKey, mode, hexColor)` — NUNCA por habitante.
 * Com 5 tons de pele, ~9 cores de cabelo (incl. grisalhos) e 8 cores de túnica, o total de
 * mini-canvases fica na casa de ~45–60 entradas mesmo com 200+ habitantes simultâneos no celular.
 */
const tintedCache = new Map<string, ProcessedSprite>();
const emptyTintNegativeCache = new Map<string, number>();
const MAX_CACHE_ENTRIES = 300;
const NEGATIVE_CACHE_TTL_MS = 8000;

let tintScratchCanvas: HTMLCanvasElement | null = null;
let tintScratchCtx: CanvasRenderingContext2D | null = null;

function getTintScratch(w: number, h: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} | null {
  if (typeof document === 'undefined') return null;
  if (!tintScratchCanvas) {
    tintScratchCanvas = document.createElement('canvas');
  }
  if (tintScratchCanvas.width < w || tintScratchCanvas.height < h) {
    tintScratchCanvas.width = Math.max(tintScratchCanvas.width, w);
    tintScratchCanvas.height = Math.max(tintScratchCanvas.height, h);
    tintScratchCtx = null;
  }
  if (!tintScratchCtx) {
    tintScratchCtx = tintScratchCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!tintScratchCtx) return null;
  tintScratchCtx.clearRect(0, 0, w, h);
  return { canvas: tintScratchCanvas, ctx: tintScratchCtx };
}

function finalizeGpuTintCanvas(
  scratch: HTMLCanvasElement,
  w: number,
  h: number,
  drawOverlay?: (ctx: CanvasRenderingContext2D) => void
): HTMLCanvasElement | null {
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d');
  if (!octx) return null;
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(scratch, 0, 0, w, h, 0, 0, w, h);
  if (drawOverlay) drawOverlay(octx);
  return out;
}

function isNegativelyCached(cacheKey: string): boolean {
  const until = emptyTintNegativeCache.get(cacheKey);
  if (!until) return false;
  if (Date.now() >= until) {
    emptyTintNegativeCache.delete(cacheKey);
    return false;
  }
  return true;
}

function markNegativelyCached(cacheKey: string): void {
  if (emptyTintNegativeCache.size >= 120) {
    const oldest = emptyTintNegativeCache.keys().next().value;
    if (oldest) emptyTintNegativeCache.delete(oldest);
  }
  emptyTintNegativeCache.set(cacheKey, Date.now() + NEGATIVE_CACHE_TTL_MS);
}

function getFromTintCache(key: string): ProcessedSprite | undefined {
  const cached = tintedCache.get(key);
  if (cached) {
    tintedCache.delete(key);
    tintedCache.set(key, cached);
  }
  return cached;
}

function setTintCacheEntry(key: string, entry: ProcessedSprite): void {
  if (tintedCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = tintedCache.keys().next().value;
    if (oldestKey) {
      const oldest = tintedCache.get(oldestKey);
      if (oldest && oldest.source instanceof HTMLCanvasElement) {
        oldest.source.width = 0;
        oldest.source.height = 0;
      }
      tintedCache.delete(oldestKey);
    }
  }
  tintedCache.set(key, entry);
}

/**
 * Libera explicitamente todos os buffers offscreen do cache de tintagem (ex.: troca de mundo).
 */
export function clearTintCache(): void {
  for (const entry of tintedCache.values()) {
    if (entry.source instanceof HTMLCanvasElement) {
      entry.source.width = 0;
      entry.source.height = 0;
    }
  }
  tintedCache.clear();
  emptyTintNegativeCache.clear();
}

// Tom de pele de referência presente no `body_base.webp` original
const REF_SKIN: Rgb = { r: 230, g: 178, b: 140 };

function parseHexColor(hex: string): Rgb {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16) || 180,
      g: parseInt(clean[1] + clean[1], 16) || 140,
      b: parseInt(clean[2] + clean[2], 16) || 110,
    };
  }
  const num = parseInt(clean.slice(0, 6), 16);
  if (Number.isNaN(num)) {
    return { r: 180, g: 140, b: 110 };
  }
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/**
 * Aplica tintagem de cabelo/barba sobre sprites previamente normalizados em neutro claro,
 * preservando integralmente os traços de contorno escuro `#3b2f24` e mantendo brilho nas mechas.
 */
function tintHairPixels(data: Uint8ClampedArray, target: Rgb): void {
  for (let p = 0; p < data.length; p += 4) {
    const a = data[p + 3];
    if (a === 0) continue;

    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    // Contorno nanquim `#3b2f24` intacto
    if (lum <= 60) continue;

    const inkWeight = lum >= 88 ? 0 : (88 - lum) / 28;
    const shade = lum / 194; // ~0.72 nas sombras, ~1.0 nos médios, ~1.25 nos brilhos
    const specLift = Math.max(0, shade - 1.04) * 44;

    const tr = clampByte(target.r * shade + specLift * 1.02);
    const tg = clampByte(target.g * shade + specLift * 0.94);
    const tb = clampByte(target.b * shade + specLift * 0.80);

    data[p] = clampByte(r * inkWeight + tr * (1 - inkWeight));
    data[p + 1] = clampByte(g * inkWeight + tg * (1 - inkWeight));
    data[p + 2] = clampByte(b * inkWeight + tb * (1 - inkWeight));
  }
}

/**
 * Aplica tingimento de tecido por Rank de Nêmesis em chapéus/capuzes (`hat_bandit_hood`,
 * `hat_hobgoblin_helm`, `hat_shaman`), preservando contornos `#3b2f24`, ossos/crânio claro
 * e destaques metálicos frios. Zero `ctx.filter` por frame; cache offscreen isolado.
 */
function tintNemesisHeadgearPixels(data: Uint8ClampedArray, target: Rgb): void {
  for (let p = 0; p < data.length; p += 4) {
    const a = data[p + 3];
    if (a < 24) continue;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);

    // Preserva contorno nanquim escuro
    if (lum < 0.20) continue;
    // Preserva ossos/crânio/dentes brancos do xamã e reflexos claros de metal frio
    if (lum >= 0.76 && chroma < 26) continue;
    if (lum >= 0.56 && chroma < 14 && b >= r - 2) continue;

    const shade = Math.max(0.45, Math.min(1.18, 0.42 + lum * 0.78));
    const mix = 0.46;
    const tr = clampByte(target.r * shade);
    const tg = clampByte(target.g * shade);
    const tb = clampByte(target.b * shade);
    data[p] = clampByte(r * (1 - mix) + tr * mix);
    data[p + 1] = clampByte(g * (1 - mix) + tg * mix);
    data[p + 2] = clampByte(b * (1 - mix) + tb * mix);
  }
}

/**
 * Aplica variação genética de tom de pele seletivamente sobre `body_base.webp`,
 * preservando olhos (esclera branca e íris escura), contornos `#3b2f24`, tanga neutra e botinhas.
 */
function tintSkinPixels(data: Uint8ClampedArray, w: number, h: number, target: Rgb): void {
  const ratioR = target.r / REF_SKIN.r;
  const ratioG = target.g / REF_SKIN.g;
  const ratioB = target.b / REF_SKIN.b;

  for (let y = 0; y < h; y++) {
    const yn = y / Math.max(1, h - 1);
    const isUnderwearBand = yn >= 0.53 && yn <= 0.675;
    const isBootBand = yn >= 0.865;

    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const a = data[p + 3];
      if (a === 0) continue;

      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);

      // Preserva contorno escuro, olhos e sobrancelhas
      if (lum <= 88) continue;
      // Preserva brilho branco dos olhos
      if (lum >= 218 && chroma < 24) continue;
      // Preserva tanga bege-acinzentada na região da cintura
      if (isUnderwearBand && r - b < 42) continue;
      // Preserva botinhas marrons nos pés
      if (isBootBand && lum < 176 && r - b < 56) continue;

      // Garante atuação suave apenas em pixels com matiz quente de pele
      if (r < g || g < b - 4 || r - b < 14) continue;

      const skinWeight = lum >= 114 ? 1 : (lum - 88) / 26;
      const tr = clampByte(r * ratioR);
      const tg = clampByte(g * ratioG);
      const tb = clampByte(b * ratioB);

      data[p] = clampByte(r * (1 - skinWeight) + tr * skinWeight);
      data[p + 1] = clampByte(g * (1 - skinWeight) + tg * skinWeight);
      data[p + 2] = clampByte(b * (1 - skinWeight) + tb * skinWeight);
    }
  }
}

// Tom de pele de referência presente nas cabeças e antebraços humanos/élficos/anões do RIG_TEMPLATE_HUMANOID
const REF_RIG_SKIN: Rgb = { r: 240, g: 198, b: 162 };

/**
 * Tinge seletivamente pixels de pele exposta nas peças do `RIG_TEMPLATE_HUMANOID` (`head`,
 * `head_*_female_bald`, `forearmBack`, `forearmFront`), preservando contornos `#3b2f24`,
 * esclera branca dos olhos, íris escuras, roupas e pele verde de Orc/Goblin.
 */
export function tintRigSkinBuffer(
  data: Uint8ClampedArray,
  hexColor: string,
  isGreenRace = false
): void {
  if (isGreenRace || !hexColor) return;
  const target = parseHexColor(hexColor);
  const ratioR = target.r / REF_RIG_SKIN.r;
  const ratioG = target.g / REF_RIG_SKIN.g;
  const ratioB = target.b / REF_RIG_SKIN.b;

  for (let p = 0; p < data.length; p += 4) {
    const a = data[p + 3];
    if (a < 24) continue;

    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);

    // Preserva contorno nanquim #3b2f24, pupilas e sobrancelhas
    if (lum <= 88) continue;
    // Preserva esclera branca dos olhos e brilhos neutros
    if (lum >= 218 && chroma < 24) continue;
    // Protege pele verde-oliva/musgo (Orc/Goblin) e tons frios de mangas/metais
    if (g > r + 2) continue;
    if (r < g || g < b - 4 || r - b < 14) continue;

    const skinWeight = lum >= 114 ? 1 : (lum - 88) / 26;
    const tr = clampByte(r * ratioR);
    const tg = clampByte(g * ratioG);
    const tb = clampByte(b * ratioB);

    data[p] = clampByte(r * (1 - skinWeight) + tr * skinWeight);
    data[p + 1] = clampByte(g * (1 - skinWeight) + tg * skinWeight);
    data[p + 2] = clampByte(b * (1 - skinWeight) + tb * skinWeight);
  }
}

/**
 * Tintagem suave (~50%) da cor individual de túnica apenas sobre o tecido claro do `outfit_summer`,
 * preservando intactos o cinto de corda, a bolsinha de couro, os cadarços e os contornos `#3b2f24`.
 */
function tintSummerTunicSoft(data: Uint8ClampedArray, target: Rgb): void {
  const strength = 0.5;
  for (let p = 0; p < data.length; p += 4) {
    const a = data[p + 3];
    if (a === 0) continue;

    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);

    // Mantém contorno, corda escura e bolsa de couro intactos
    if (lum <= 136 || chroma > 76) continue;

    const fabricWeight = Math.max(0, Math.min(1, (lum - 136) / 52));
    const mix = strength * fabricWeight;

    // Multiplica levemente para manter todas as dobras pintadas da túnica
    const multR = (r * (target.r + 52)) / 255;
    const multG = (g * (target.g + 52)) / 255;
    const multB = (b * (target.b + 52)) / 255;

    data[p] = clampByte(r * (1 - mix) + multR * mix);
    data[p + 1] = clampByte(g * (1 - mix) + multG * mix);
    data[p + 2] = clampByte(b * (1 - mix) + multB * mix);
  }
}

/**
 * Tinge seletivamente lâminas/pontas metálicas neutras para representar materiais
 * (`wood` / `stone`), preservando cabos marrons quentes e contornos `#3b2f24`.
 */
function tintBladeMaterialPixels(data: Uint8ClampedArray, target: Rgb): void {
  for (let p = 0; p < data.length; p += 4) {
    const a = data[p + 3];
    if (a === 0) continue;

    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);

    // Preserva contorno escuro #3b2f24 e cabos de madeira quentes
    if (lum <= 72) continue;
    if (r - b > 26 && lum < 190) continue;
    if (chroma > 42) continue;

    const shade = lum / 172;
    const tr = clampByte(target.r * shade);
    const tg = clampByte(target.g * shade);
    const tb = clampByte(target.b * shade);

    data[p] = clampByte(r * 0.22 + tr * 0.78);
    data[p + 1] = clampByte(g * 0.22 + tg * 0.78);
    data[p + 2] = clampByte(b * 0.22 + tb * 0.78);
  }
}

/**
 * Tinge o campo central do escudo (`offhand_shield`) com a cor primária do clã/tribo
 * mantendo a borda metálica e o contorno `#3b2f24`.
 */
function tintShieldCrestPixels(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  target: Rgb
): void {
  const cx = w * 0.5;
  const cy = h * 0.46;
  const rx = Math.max(1, w * 0.5);
  const ry = Math.max(1, h * 0.46);

  for (let y = 0; y < h; y++) {
    const dy = (y - cy) / ry;
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const a = data[p + 3];
      if (a === 0) continue;

      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);

      // Preserva contorno escuro `#3b2f24`
      if (lum <= 74) continue;

      const dx = (x - cx) / rx;
      const radial = Math.hypot(dx, dy);

      // Preserva a borda metálica cinza-prateada externa (luminância intermediária fria/neutra na periferia)
      if (radial > 0.72 && lum < 222 && chroma < 24) continue;

      const shade = Math.max(0.65, Math.min(1.12, lum / 226));
      const mix = lum >= 220 ? 0.84 : 0.68;
      const tr = clampByte(target.r * shade);
      const tg = clampByte(target.g * shade);
      const tb = clampByte(target.b * shade);

      data[p] = clampByte(r * (1 - mix) + tr * mix);
      data[p + 1] = clampByte(g * (1 - mix) + tg * mix);
      data[p + 2] = clampByte(b * (1 - mix) + tb * mix);
    }
  }
}

/**
 * Tinge em cache O(1) o tecido da capa (`back_cape`) com a cor primária do clã/família,
 * preservando o sombreado das dobras e o contorno `#3b2f24`.
 */
function tintCapeClanPixels(data: Uint8ClampedArray, target: Rgb): void {
  for (let p = 0; p < data.length; p += 4) {
    const a = data[p + 3];
    if (a === 0) continue;

    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    // Contorno nanquim `#3b2f24` intacto
    if (lum <= 74) continue;

    const inkFade = lum >= 128 ? 1 : (lum - 74) / 54;
    const shade = Math.max(0.54, Math.min(1.14, lum / 224));
    const clothWeight = (lum >= 170 ? 0.86 : 0.72) * inkFade;

    const tr = clampByte(target.r * shade);
    const tg = clampByte(target.g * shade);
    const tb = clampByte(target.b * shade);

    data[p] = clampByte(r * (1 - clothWeight) + tr * clothWeight);
    data[p + 1] = clampByte(g * (1 - clothWeight) + tg * clothWeight);
    data[p + 2] = clampByte(b * (1 - clothWeight) + tb * clothWeight);
  }
}

/**
 * Tinge com a cor primária do clã/família as roupas base (outfit_summer, outfit_autumn, outfit_winter, robe_mage, robe_cleric),
 * preservando contorno nanquim #3b2f24 (lum <= 74), couro/cintos/bolsas (lum < 115 && chroma < 28),
 * e a gola de pelos brancos no inverno (lum >= 195 && chroma < 28).
 */
function tintOutfitClanPixels(data: Uint8ClampedArray, target: Rgb): void {
  for (let p = 0; p < data.length; p += 4) {
    const a = data[p + 3];
    if (a === 0) continue;

    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);

    // Contorno nanquim #3b2f24 intacto
    if (lum <= 74) continue;

    // Preserva pelos brancos/claros de gola no outfit de inverno
    if (lum >= 195 && chroma < 28) continue;

    // Preserva cintos de couro, correias e bolsinhas escuras
    if (lum < 115 && chroma < 28) continue;

    const inkFade = lum >= 118 ? 1 : (lum - 74) / 44;
    const shade = Math.max(0.52, Math.min(1.15, lum / 205));
    const clothWeight = (lum >= 160 ? 0.82 : 0.70) * inkFade;

    const tr = clampByte(target.r * shade);
    const tg = clampByte(target.g * shade);
    const tb = clampByte(target.b * shade);

    data[p] = clampByte(r * (1 - clothWeight) + tr * clothWeight);
    data[p + 1] = clampByte(g * (1 - clothWeight) + tg * clothWeight);
    data[p + 2] = clampByte(b * (1 - clothWeight) + tb * clothWeight);
  }
}

/**
 * Tinge a poça de sangue/fluido corporal de acordo com a espécie da vítima.
 * Preserva as bordas translúcidas e destaques de brilho líquido.
 */
function tintPuddlePixels(data: Uint8ClampedArray, target: Rgb): void {
  for (let p = 0; p < data.length; p += 4) {
    const a = data[p + 3];
    if (a === 0) continue;

    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    // Preserva nanquim escuro de contorno
    if (lum <= 40) continue;

    const shade = Math.max(0.45, Math.min(1.28, lum / 170));
    const mix = lum >= 100 ? 0.88 : 0.72;

    const tr = clampByte(target.r * shade);
    const tg = clampByte(target.g * shade);
    const tb = clampByte(target.b * shade);

    data[p] = clampByte(r * (1 - mix) + tr * mix);
    data[p + 1] = clampByte(g * (1 - mix) + tg * mix);
    data[p + 2] = clampByte(b * (1 - mix) + tb * mix);
  }
}

/**
 * Tinge variantes de monstros (Slimes Elementais, Carniçal, Troll Ancião) em cache O(1),
 * preservando contornos nanquim `#3b2f24` e destaques especulares.
 */
function tintMonsterPixels(data: Uint8ClampedArray, target: Rgb): void {
  for (let p = 0; p < data.length; p += 4) {
    const a = data[p + 3];
    if (a === 0) continue;

    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    // Preserva contorno escuro nanquim `#3b2f24`
    if (lum <= 58) continue;

    const inkFade = lum >= 92 ? 1 : (lum - 58) / 34;
    const shade = Math.max(0.42, Math.min(1.26, lum / 176));
    const mix = (lum >= 210 ? 0.42 : 0.78) * inkFade;

    const tr = clampByte(target.r * shade);
    const tg = clampByte(target.g * shade);
    const tb = clampByte(target.b * shade);

    data[p] = clampByte(r * (1 - mix) + tr * mix);
    data[p + 1] = clampByte(g * (1 - mix) + tg * mix);
    data[p + 2] = clampByte(b * (1 - mix) + tb * mix);
  }
}

/**
 * Tinge os 4 quadros do Slime base (`slime_idle`, `slime_jump_prep`, `slime_jump_up`, `slime_fall_land`)
 * em variantes elementais (Fogo, Gelo/Água, Veneno/Ácido, Elétrico) em cache O(1),
 * preservando rigorosamente brilhos especulares brancos, olhos escuros com reflexo branco e contornos `#3b2f24`.
 */
function tintSlimeElementalPixels(data: Uint8ClampedArray, target: Rgb): void {
  for (let p = 0; p < data.length; p += 4) {
    const a = data[p + 3];
    if (a === 0) continue;

    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);

    // Preserva contornos `#3b2f24` e pupilas/sobrancelhas escuras
    if (lum <= 72) continue;

    // Preserva brilhos especulares brancos e reflexos dos olhos
    if (lum >= 226 && chroma < 34) continue;

    const inkFade = lum >= 104 ? 1 : (lum - 72) / 32;
    const specFade =
      lum >= 202 && chroma < 48 ? Math.max(0, (226 - lum) / 24) : 1;
    const weight = inkFade * specFade;
    if (weight <= 0.01) continue;

    // Modula a luminosidade gelatinosa preservando volume translúcido e borda luminosa
    const shade = Math.max(0.46, Math.min(1.24, lum / 172));
    const glossLift = Math.max(0, lum - 178) * 0.45;
    const tr = clampByte(target.r * shade + glossLift);
    const tg = clampByte(target.g * shade + glossLift);
    const tb = clampByte(target.b * shade + glossLift);

    const mix = 0.90 * weight;
    data[p] = clampByte(r * (1 - mix) + tr * mix);
    data[p + 1] = clampByte(g * (1 - mix) + tg * mix);
    data[p + 2] = clampByte(b * (1 - mix) + tb * mix);
  }
}

/**
 * Tinge penas de galinha (`animal_chicken_idle` / `animal_chicken_peck`) em O(1),
 * preservando crista/barbela vermelhas, bico/patas amarelos, olhos escuros e contorno `#3b2f24`.
 */
function tintChickenPlumagePixels(data: Uint8ClampedArray, target: Rgb): void {
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3] < 24) continue;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    // Contorno #3b2f24 e olho escuro
    if (lum <= 70) continue;
    // Crista e barbela vermelhas
    if (r > g * 1.42 && r > b * 1.45 && r > 110) continue;
    // Bico e patinhas amarelo-alaranjados
    if (r > 155 && g > 105 && b < 95 && r - b > 75) continue;

    const shade = Math.max(0.55, Math.min(1.18, lum / 215));
    const mix = lum > 110 ? 0.80 : 0.58;
    const tr = clampByte(target.r * shade);
    const tg = clampByte(target.g * shade);
    const tb = clampByte(target.b * shade);
    data[p] = clampByte(r * (1 - mix) + tr * mix);
    data[p + 1] = clampByte(g * (1 - mix) + tg * mix);
    data[p + 2] = clampByte(b * (1 - mix) + tb * mix);
  }
}

/**
 * Tinge pelagem dos pets comunitários (`pet_dog_rigsheet`, `pet_cat_rigsheet`, `pet_fox_rigsheet`)
 * preservando olhos, focinho, coleira vermelha (cão), coleira azul-petróleo+guizo (gato), lenço verde (raposa)
 * e contornos `#3b2f24`.
 */
function tintPetCoatPixels(data: Uint8ClampedArray, target: Rgb): void {
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3] < 24) continue;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);

    // Contorno #3b2f24, pupilas e focinho escuro
    if (lum <= 72) continue;
    // Coleira vermelha do cão
    if (r > g * 1.6 && r > b * 1.6 && r > 110) continue;
    // Coleira azul-petróleo do gato
    if (b > r * 1.18 && g > r * 1.12 && chroma > 28) continue;
    // Lenço verde da raposa
    if (g > r * 1.14 && g > b * 1.14 && chroma > 22) continue;
    // Barriga/focinho muito branco neutro preservado levemente para manter leitura fofa
    const creamPreserve = lum >= 232 && chroma < 24 ? 0.35 : 1.0;

    const shade = Math.max(0.45, Math.min(1.22, lum / 200));
    const mix = 0.78 * creamPreserve;
    const tr = clampByte(target.r * shade);
    const tg = clampByte(target.g * shade);
    const tb = clampByte(target.b * shade);
    data[p] = clampByte(r * (1 - mix) + tr * mix);
    data[p + 1] = clampByte(g * (1 - mix) + tg * mix);
    data[p + 2] = clampByte(b * (1 - mix) + tb * mix);
  }
}

/**
 * Tinge em cache O(1) exclusivamente o campo cinzento neutro (baixa saturação/croma)
 * dos escudos raciais de reinos (`realm_crest_human` / `elf` / `dwarf` / `orc`),
 * preservando intactos o contorno `#3b2f24` e todos os detalhes quentes de ouro,
 * champanhe, bronze, couro e marfim.
 */
function tintRealmCrestPixels(data: Uint8ClampedArray, target: Rgb): void {
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3] < 20) continue;

    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC - minC;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    if (chroma > 18 || lum < 75 || lum > 220) continue;

    const chromaFade = chroma <= 12 ? 1 : (18 - chroma) / 6;
    const lumFade = lum >= 92 ? 1 : (lum - 75) / 17;
    const shade = Math.max(0.54, Math.min(1.18, lum / 172));
    const mix = 0.90 * chromaFade * lumFade;

    const tr = clampByte(target.r * shade);
    const tg = clampByte(target.g * shade);
    const tb = clampByte(target.b * shade);

    data[p] = clampByte(r * (1 - mix) + tr * mix);
    data[p + 1] = clampByte(g * (1 - mix) + tg * mix);
    data[p + 2] = clampByte(b * (1 - mix) + tb * mix);
  }
}

/**
 * Retorna a versão tintada em cache O(1) para um sprite do Paper Doll.
 * Caso o sprite ainda não tenha carregado ou o ambiente não tenha Canvas DOM, retorna null.
 */
export function getTintedAgentSprite(
  key: SpriteKey,
  mode: TintMode,
  hexColor: string
): ProcessedSprite | null {
  const base = getLoadedSprite(key);
  if (!base) return null;

  const normalizedHex = hexColor.toUpperCase();
  const cacheKey = `${key}|${mode}|${normalizedHex}`;
  const cached = getFromTintCache(cacheKey);
  if (cached) return cached;

  if (isNegativelyCached(cacheKey)) return null;
  if (typeof document === 'undefined') return base;

  const scratch = getTintScratch(base.width, base.height);
  if (!scratch) return base;
  const { canvas: sCanvas, ctx } = scratch;

  ctx.drawImage(base.source, 0, 0, base.width, base.height);

  try {
    const imgData = ctx.getImageData(0, 0, base.width, base.height);
    // Trava de segurança: nunca gravar no cache um canvas vazio/transparente (ex.: decodificação incompleta no mobile)
    let opaquePixels = 0;
    const raw = imgData.data;
    for (let p = 3; p < raw.length; p += 4) {
      if (raw[p] > 20) {
        opaquePixels++;
        if (opaquePixels >= 12) break;
      }
    }
    if (opaquePixels === 0) {
      markNegativelyCached(cacheKey);
      return null;
    }

    const target = parseHexColor(normalizedHex);

    if (mode === 'hair') {
      tintHairPixels(raw, target);
    } else if (mode === 'skin') {
      tintSkinPixels(raw, base.width, base.height, target);
    } else if (mode === 'tunic_soft') {
      tintSummerTunicSoft(raw, target);
    } else if (mode === 'blade_material') {
      tintBladeMaterialPixels(raw, target);
    } else if (mode === 'shield_crest') {
      tintShieldCrestPixels(raw, base.width, base.height, target);
    } else if (mode === 'realm_crest') {
      tintRealmCrestPixels(raw, target);
    } else if (mode === 'cape_clan') {
      tintCapeClanPixels(raw, target);
    } else if (mode === 'outfit_clan') {
      tintOutfitClanPixels(raw, target);
    } else if (mode === 'puddle_tint') {
      tintPuddlePixels(raw, target);
    } else if (mode === 'monster_tint') {
      tintMonsterPixels(raw, target);
    } else if (mode === 'slime_elemental') {
      tintSlimeElementalPixels(raw, target);
    } else if (mode === 'rig_skin') {
      tintRigSkinBuffer(raw, normalizedHex, false);
    } else if (mode === 'chicken_plumage') {
      tintChickenPlumagePixels(raw, target);
    } else if (mode === 'pet_coat') {
      tintPetCoatPixels(raw, target);
    } else if (mode === 'nemesis_headgear') {
      tintNemesisHeadgearPixels(raw, target);
    }

    ctx.putImageData(imgData, 0, 0);
  } catch {
    return base;
  }

  const gpuCanvas = finalizeGpuTintCanvas(sCanvas, base.width, base.height);
  if (!gpuCanvas) return base;

  const processed: ProcessedSprite = {
    source: gpuCanvas,
    width: base.width,
    height: base.height,
    contentBottomRatio: base.contentBottomRatio,
  };

  setTintCacheEntry(cacheKey, processed);
  return processed;
}

const REALM_CREST_SPRITE_BY_RACE: Readonly<Record<CivilizedRace, SpriteKey>> = {
  human: 'realm_crest_human',
  elf: 'realm_crest_elf',
  dwarf: 'realm_crest_dwarf',
  orc: 'realm_crest_orc',
};

/**
 * Retorna em cache O(1) o escudo pintado do reino já tingido na cor primária do reino,
 * ou `null` enquanto o sprite lazy ainda carrega/decodifica.
 */
export function getRealmCrestSprite(
  race: CivilizedRace,
  primaryHex: string
): ProcessedSprite | null {
  const key = REALM_CREST_SPRITE_BY_RACE[race] ?? 'realm_crest_human';
  return getTintedAgentSprite(key, 'realm_crest', primaryHex);
}

function buildClanShieldPath(ctx: CanvasRenderingContext2D, shield: ClanCrest['shield']): void {
  ctx.beginPath();
  switch (shield) {
    case 'round':
      ctx.arc(18, 18, 14.5, 0, Math.PI * 2);
      break;
    case 'kite':
      ctx.moveTo(18, 3);
      ctx.bezierCurveTo(26, 3, 31, 7.2, 31, 13.5);
      ctx.bezierCurveTo(31, 23, 24.5, 31.8, 18, 37.2);
      ctx.bezierCurveTo(11.5, 31.8, 5, 23, 5, 13.5);
      ctx.bezierCurveTo(5, 7.2, 10, 3, 18, 3);
      ctx.closePath();
      break;
    case 'banner':
      ctx.moveTo(5.5, 3.5);
      ctx.lineTo(30.5, 3.5);
      ctx.lineTo(30.5, 35.8);
      ctx.lineTo(18, 28.8);
      ctx.lineTo(5.5, 35.8);
      ctx.closePath();
      break;
    case 'heater':
    default:
      ctx.moveTo(5.5, 4.2);
      ctx.lineTo(30.5, 4.2);
      ctx.lineTo(30.5, 19.2);
      ctx.bezierCurveTo(30.5, 27.8, 24.6, 33.4, 18, 36.8);
      ctx.bezierCurveTo(11.4, 33.4, 5.5, 27.8, 5.5, 19.2);
      ctx.closePath();
      break;
  }
}

function drawCrestSymbolIn36x40(
  ctx: CanvasRenderingContext2D,
  symbol: ClanCrest['symbol']
): void {
  ctx.strokeStyle = '#3b2f24';
  ctx.fillStyle = '#FAF4E4';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  switch (symbol) {
    case 'oak':
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.arc(18, 14.5, 5.4, 0, Math.PI * 2);
      ctx.arc(13.8, 17.4, 3.6, 0, Math.PI * 2);
      ctx.arc(22.2, 17.4, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(18, 19.5);
      ctx.lineTo(18, 27.6);
      ctx.moveTo(15.2, 27.6);
      ctx.lineTo(20.8, 27.6);
      ctx.lineWidth = 2.4;
      ctx.stroke();
      break;

    case 'flame':
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.moveTo(18, 9);
      ctx.bezierCurveTo(22.2, 13.8, 24.4, 17.2, 24.4, 21.2);
      ctx.bezierCurveTo(24.4, 24.9, 21.6, 27.6, 18, 27.6);
      ctx.bezierCurveTo(14.4, 27.6, 11.6, 24.9, 11.6, 21.2);
      ctx.bezierCurveTo(11.6, 18.0, 13.4, 15.2, 15.0, 13.4);
      ctx.quadraticCurveTo(16.2, 16.2, 17.0, 14.8);
      ctx.quadraticCurveTo(17.5, 11.8, 18, 9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;

    case 'antler': {
      const drawBranches = () => {
        ctx.beginPath();
        ctx.moveTo(18, 25.5);
        ctx.quadraticCurveTo(14.8, 20.5, 11.5, 14);
        ctx.moveTo(13.6, 18.2);
        ctx.lineTo(10.2, 16.6);
        ctx.moveTo(12.2, 15.4);
        ctx.lineTo(14.8, 12.4);
        ctx.moveTo(18, 25.5);
        ctx.quadraticCurveTo(21.2, 20.5, 24.5, 14);
        ctx.moveTo(22.4, 18.2);
        ctx.lineTo(25.8, 16.6);
        ctx.moveTo(23.8, 15.4);
        ctx.lineTo(21.2, 12.4);
        ctx.stroke();
      };
      ctx.strokeStyle = '#3b2f24';
      ctx.lineWidth = 4.4;
      drawBranches();
      ctx.strokeStyle = '#FAF4E4';
      ctx.lineWidth = 2.1;
      drawBranches();
      break;
    }

    case 'wheat': {
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(18, 27.6);
      ctx.lineTo(18, 11.2);
      ctx.stroke();
      ctx.lineWidth = 1.5;
      const grains: Array<[number, number, number]> = [
        [15, 14.2, -0.48],
        [21, 14.2, 0.48],
        [14.6, 19.4, -0.48],
        [21.4, 19.4, 0.48],
        [18, 10.8, 0],
      ];
      for (const [gx, gy, rot] of grains) {
        ctx.beginPath();
        ctx.ellipse(gx, gy, 2.2, 3.2, rot, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      break;
    }

    case 'star':
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(18, 8.8);
      ctx.lineTo(20.5, 15.5);
      ctx.lineTo(27.2, 18);
      ctx.lineTo(20.5, 20.5);
      ctx.lineTo(18, 27.2);
      ctx.lineTo(15.5, 20.5);
      ctx.lineTo(8.8, 18);
      ctx.lineTo(15.5, 15.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;

    case 'wave': {
      const drawWaves = () => {
        ctx.beginPath();
        ctx.moveTo(9.5, 15.8);
        ctx.quadraticCurveTo(13.8, 11.8, 18, 15.8);
        ctx.quadraticCurveTo(22.2, 19.8, 26.5, 15.8);
        ctx.moveTo(9.5, 22.4);
        ctx.quadraticCurveTo(13.8, 18.4, 18, 22.4);
        ctx.quadraticCurveTo(22.2, 26.4, 26.5, 22.4);
        ctx.stroke();
      };
      ctx.strokeStyle = '#3b2f24';
      ctx.lineWidth = 4.4;
      drawWaves();
      ctx.strokeStyle = '#FAF4E4';
      ctx.lineWidth = 2.2;
      drawWaves();
      break;
    }

    case 'axe':
      ctx.strokeStyle = '#3b2f24';
      ctx.lineWidth = 4.0;
      ctx.beginPath();
      ctx.moveTo(12.2, 26.8);
      ctx.lineTo(23.5, 11.6);
      ctx.stroke();
      ctx.strokeStyle = '#FAF4E4';
      ctx.lineWidth = 1.9;
      ctx.stroke();
      ctx.strokeStyle = '#3b2f24';
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(19.5, 12.2);
      ctx.bezierCurveTo(23, 11.5, 25.8, 13.6, 26.2, 17.2);
      ctx.bezierCurveTo(23.4, 17.8, 20.8, 17, 18.6, 15.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;

    case 'bird':
    default:
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(9, 17.5);
      ctx.bezierCurveTo(12.4, 12.6, 16, 14, 18, 17.8);
      ctx.bezierCurveTo(20, 14, 23.6, 12.6, 27, 17.5);
      ctx.bezierCurveTo(23.8, 17.4, 20.8, 19.4, 18, 23.4);
      ctx.bezierCurveTo(15.2, 19.4, 12.2, 17.4, 9, 17.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
  }
}

/**
 * Desenha o brasão procedural completo (`shield` + `pattern` + `symbol` + contorno `#3b2f24`)
 * em Canvas 2D, espelhando `ClanCrestSvg.tsx` com custo zero por frame quando pré-assado em cache.
 */
export function drawClanCrestCanvas(
  ctx: CanvasRenderingContext2D,
  crest: ClanCrest,
  centerX: number,
  centerY: number,
  widthPx: number
): void {
  const s = widthPx / 36;
  ctx.save();
  ctx.translate(centerX - 18 * s, centerY - 20 * s);
  ctx.scale(s, s);

  ctx.save();
  buildClanShieldPath(ctx, crest.shield);
  ctx.clip();

  ctx.fillStyle = crest.primaryColor;
  ctx.fillRect(0, 0, 36, 40);

  ctx.fillStyle = crest.secondaryColor;
  switch (crest.pattern) {
    case 'split':
      ctx.globalAlpha = 0.82;
      ctx.fillRect(18, 0, 18, 40);
      break;
    case 'chevron':
      ctx.globalAlpha = 0.86;
      ctx.beginPath();
      ctx.moveTo(2, 27);
      ctx.lineTo(18, 15);
      ctx.lineTo(34, 27);
      ctx.lineTo(34, 34);
      ctx.lineTo(18, 22);
      ctx.lineTo(2, 34);
      ctx.closePath();
      ctx.fill();
      break;
    case 'cross':
      ctx.globalAlpha = 0.84;
      ctx.fillRect(14.5, 0, 7, 40);
      ctx.fillRect(0, 15.5, 36, 7);
      break;
    case 'band':
      ctx.globalAlpha = 0.84;
      ctx.beginPath();
      ctx.moveTo(-2, 30);
      ctx.lineTo(28, 0);
      ctx.lineTo(38, 6);
      ctx.lineTo(8, 36);
      ctx.closePath();
      ctx.fill();
      break;
    case 'solid':
    default:
      ctx.globalAlpha = 0.28;
      ctx.beginPath();
      ctx.moveTo(4, 4);
      ctx.lineTo(32, 4);
      ctx.lineTo(32, 13);
      ctx.bezierCurveTo(24, 10, 12, 10, 4, 13);
      ctx.closePath();
      ctx.fill();
      break;
  }
  ctx.globalAlpha = 1;

  drawCrestSymbolIn36x40(ctx, crest.symbol);
  ctx.restore();

  buildClanShieldPath(ctx, crest.shield);
  ctx.strokeStyle = '#3b2f24';
  ctx.lineWidth = 2.4;
  ctx.lineJoin = 'round';
  ctx.stroke();

  ctx.restore();
}

/**
 * Desenha o símbolo central do brasão do clã no miolo do escudo (`offhand_shield`)
 * uma única vez ao montar o canvas em cache (custo zero por frame).
 */
function drawShieldEmblemCanvas(
  ctx: CanvasRenderingContext2D,
  symbol: ClanCrest['symbol'],
  w: number,
  h: number
): void {
  const cx = w * 0.5;
  const cy = h * 0.45;
  const s = Math.min(w, h) * 0.0255; // converte espaço 36x40 de ClanCrestSvg para o miolo do escudo

  ctx.save();
  ctx.translate(cx - 18 * s, cy - 18.5 * s);
  ctx.scale(s, s);
  drawCrestSymbolIn36x40(ctx, symbol);
  ctx.restore();
}

/**
 * Retorna em cache O(1) o escudo (`offhand_shield`) já tingido com a cor primária do clã
 * e com o símbolo heráldico central gravado uma única vez no canvas em cache.
 */
export function getClanShieldSprite(crest: ClanCrest): ProcessedSprite | null {
  const base = getLoadedSprite('offhand_shield');
  if (!base) return null;

  const primaryHex = crest.primaryColor.toUpperCase();
  const secondaryHex = crest.secondaryColor.toUpperCase();
  const cacheKey = `offhand_shield|crest|${primaryHex}|${secondaryHex}|${crest.symbol}`;
  const cached = getFromTintCache(cacheKey);
  if (cached) return cached;

  if (isNegativelyCached(cacheKey)) return null;
  if (typeof document === 'undefined') return base;

  const scratch = getTintScratch(base.width, base.height);
  if (!scratch) return base;
  const { canvas: sCanvas, ctx } = scratch;

  ctx.drawImage(base.source, 0, 0, base.width, base.height);

  try {
    const imgData = ctx.getImageData(0, 0, base.width, base.height);
    let opaquePixels = 0;
    const raw = imgData.data;
    for (let p = 3; p < raw.length; p += 4) {
      if (raw[p] > 20) {
        opaquePixels++;
        if (opaquePixels >= 12) break;
      }
    }
    if (opaquePixels === 0) {
      markNegativelyCached(cacheKey);
      return null;
    }

    tintShieldCrestPixels(raw, base.width, base.height, parseHexColor(primaryHex));
    ctx.putImageData(imgData, 0, 0);
  } catch {
    return base;
  }

  const gpuCanvas = finalizeGpuTintCanvas(sCanvas, base.width, base.height, (octx) => {
    drawShieldEmblemCanvas(octx, crest.symbol, base.width, base.height);
  });
  if (!gpuCanvas) return base;

  const processed: ProcessedSprite = {
    source: gpuCanvas,
    width: base.width,
    height: base.height,
    contentBottomRatio: base.contentBottomRatio,
  };

  setTintCacheEntry(cacheKey, processed);
  return processed;
}

/**
 * Tinge em cache O(1) o tecido claro de estandartes (`goblin_banner` / `clan_banner`)
 * mantendo mastro de madeira, ponta de lança e contornos `#3b2f24` intactos.
 */
export function getTintedBannerSprite(
  key: 'goblin_banner' | 'clan_banner',
  hexColor: string
): ProcessedSprite | null {
  const base = getLoadedSprite(key);
  if (!base) return null;

  const normalizedHex = hexColor.toUpperCase();
  const cacheKey = `${key}|banner_cloth|${normalizedHex}`;
  const cached = getFromTintCache(cacheKey);
  if (cached) return cached;

  if (isNegativelyCached(cacheKey)) return null;
  if (typeof document === 'undefined') return base;

  const scratch = getTintScratch(base.width, base.height);
  if (!scratch) return base;
  const { canvas: sCanvas, ctx } = scratch;

  ctx.drawImage(base.source, 0, 0, base.width, base.height);

  try {
    const imgData = ctx.getImageData(0, 0, base.width, base.height);
    const raw = imgData.data;
    let opaquePixels = 0;
    for (let p = 3; p < raw.length; p += 4) {
      if (raw[p] > 20) {
        opaquePixels++;
        if (opaquePixels >= 12) break;
      }
    }
    if (opaquePixels === 0) {
      markNegativelyCached(cacheKey);
      return null;
    }

    const target = parseHexColor(normalizedHex);
    const yMin = Math.floor(base.height * 0.16);
    const yMax = Math.ceil(base.height * 0.80);

    for (let y = yMin; y < yMax; y++) {
      for (let x = 0; x < base.width; x++) {
        const p = (y * base.width + x) * 4;
        const a = raw[p + 3];
        if (a === 0) continue;

        const r = raw[p];
        const g = raw[p + 1];
        const b = raw[p + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);

        // Preserva contornos `#3b2f24` e mastro de madeira escuro
        if (lum <= 84) continue;
        if (r - b > 34 && lum < 168) continue;
        if (lum < 138 && chroma < 24) continue;

        const shade = Math.max(0.56, Math.min(1.12, lum / 224));
        const clothWeight = lum >= 175 ? 0.86 : 0.65;
        const tr = clampByte(target.r * shade);
        const tg = clampByte(target.g * shade);
        const tb = clampByte(target.b * shade);

        raw[p] = clampByte(r * (1 - clothWeight) + tr * clothWeight);
        raw[p + 1] = clampByte(g * (1 - clothWeight) + tg * clothWeight);
        raw[p + 2] = clampByte(b * (1 - clothWeight) + tb * clothWeight);
      }
    }
    ctx.putImageData(imgData, 0, 0);
  } catch {
    return base;
  }

  const gpuCanvas = finalizeGpuTintCanvas(sCanvas, base.width, base.height);
  if (!gpuCanvas) return base;

  const processed: ProcessedSprite = {
    source: gpuCanvas,
    width: base.width,
    height: base.height,
    contentBottomRatio: base.contentBottomRatio,
  };

  setTintCacheEntry(cacheKey, processed);
  return processed;
}

/**
 * Retorna em cache O(1) o estandarte humano (`clan_banner`) já tingido com a cor primária
 * do clã fundador/dominante e com o brasão heráldico real (`shield` + `pattern` + `symbol`)
 * pré-assado no centro do tecido; quando não há clã ativo, usa bege quente com borda marrom.
 */
export function getClanBannerSprite(crest: ClanCrest | null): ProcessedSprite | null {
  const base = getLoadedSprite('clan_banner');
  if (!base) return null;

  const cacheKey = crest
    ? `clan_banner|crest|${crest.primaryColor.toUpperCase()}|${crest.secondaryColor.toUpperCase()}|${crest.shield}|${crest.pattern}|${crest.symbol}`
    : 'clan_banner|fallback';
  const cached = getFromTintCache(cacheKey);
  if (cached) return cached;

  if (isNegativelyCached(cacheKey)) return null;
  if (typeof document === 'undefined') return base;

  const scratch = getTintScratch(base.width, base.height);
  if (!scratch) return base;
  const { canvas: sCanvas, ctx } = scratch;

  ctx.drawImage(base.source, 0, 0, base.width, base.height);

  try {
    const imgData = ctx.getImageData(0, 0, base.width, base.height);
    const raw = imgData.data;
    let opaquePixels = 0;
    for (let p = 3; p < raw.length; p += 4) {
      if (raw[p] > 20) {
        opaquePixels++;
        if (opaquePixels >= 12) break;
      }
    }
    if (opaquePixels === 0) {
      markNegativelyCached(cacheKey);
      return null;
    }

    const target = parseHexColor(crest ? crest.primaryColor : '#DEC9A4');
    const yMin = Math.floor(base.height * 0.175);
    const yMax = Math.ceil(base.height * 0.785);
    const crossbarMaxY = base.height * 0.275;
    const notchMinY = base.height * 0.61;
    const poleCenterX = base.width * 0.47;
    const poleHalfW = base.width * 0.095;

    for (let y = yMin; y < yMax; y++) {
      for (let x = 0; x < base.width; x++) {
        const p = (y * base.width + x) * 4;
        if (raw[p + 3] === 0) continue;

        const r = raw[p];
        const g = raw[p + 1];
        const b = raw[p + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);

        // Preserva contornos `#3b2f24` e rebites metálicos
        if (lum <= 84) continue;
        if (lum < 138 && chroma < 24) continue;

        // Preserva travessão superior e mastro de madeira visível na fenda inferior
        const isWoodBar = y < crossbarMaxY && r - b > 26 && lum < 176;
        const isNotchPole =
          y > notchMinY && Math.abs(x - poleCenterX) < poleHalfW && r - b > 24 && lum < 172;
        if (isWoodBar || isNotchPole) continue;

        // No miolo do tecido (y = 0.28..0.61), dobras sombreadas beges também são tingidas
        const shade = Math.max(0.56, Math.min(1.12, lum / 224));
        const clothWeight = crest ? (lum >= 170 ? 0.86 : 0.72) : lum >= 170 ? 0.42 : 0.3;
        const tr = clampByte(target.r * shade);
        const tg = clampByte(target.g * shade);
        const tb = clampByte(target.b * shade);

        raw[p] = clampByte(r * (1 - clothWeight) + tr * clothWeight);
        raw[p + 1] = clampByte(g * (1 - clothWeight) + tg * clothWeight);
        raw[p + 2] = clampByte(b * (1 - clothWeight) + tb * clothWeight);
      }
    }
    ctx.putImageData(imgData, 0, 0);
  } catch {
    return base;
  }

  const gpuCanvas = finalizeGpuTintCanvas(sCanvas, base.width, base.height, (octx) => {
    const crestX = base.width * 0.535;
    const crestY = base.height * 0.44;
    if (crest) {
      drawClanCrestCanvas(octx, crest, crestX, crestY, base.width * 0.44);
    } else {
      // Fallback sem clã ativo: borda marrom discreta em moldura sobre tecido bege quente
      octx.save();
      octx.strokeStyle = '#6B482B';
      octx.lineWidth = Math.max(2, base.width * 0.022);
      octx.beginPath();
      octx.roundRect(
        base.width * 0.27,
        base.height * 0.295,
        base.width * 0.53,
        base.height * 0.295,
        4
      );
      octx.stroke();
      octx.restore();
    }
  });
  if (!gpuCanvas) return base;

  const processed: ProcessedSprite = {
    source: gpuCanvas,
    width: base.width,
    height: base.height,
    contentBottomRatio: base.contentBottomRatio,
  };

  setTintCacheEntry(cacheKey, processed);
  return processed;
}
