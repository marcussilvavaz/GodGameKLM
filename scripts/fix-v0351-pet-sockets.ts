import path from 'node:path';
import sharp from 'sharp';

sharp.cache(false);

const CHARS_DIR = path.resolve(process.cwd(), 'public/assets/characters');

interface SocketPatch {
  /** Posição do slot no rigsheet 512×512 */
  sx: number;
  sy: number;
  /** Centro do oval oco em coords locais do slot */
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  /** Ângulo em graus */
  deg: number;
  /** Zona local (relativa ao slot) de onde amostrar o pelo natural adjacente */
  sampleDx: number;
  sampleDy: number;
  sampleRx: number;
  sampleRy: number;
  /** Se verdadeiro, pinta levemente mais claro/escuro na borda superior para simular volume 3D */
  shadeTop?: boolean;
  /** Limiar de remoção do contorno interno marrom da cavidade (sem afetar a silhueta externa) */
  feather?: number;
}

const TORSO_POS = { sx: 118, sy: 4 };
const LBN_POS = { sx: 10, sy: 268 };
const LBF_POS = { sx: 136, sy: 268 };
const LFN_POS = { sx: 262, sy: 268 };
const LFF_POS = { sx: 388, sy: 268 };

// As 3 folhas pet (dog, cat, fox) compartilham exatamente o mesmo layout/geometria 7-peças
const PET_SOCKET_PATCHES: SocketPatch[] = [
  // Torso — quadril traseiro
  {
    ...TORSO_POS,
    cx: 35,
    cy: 154,
    rx: 26,
    ry: 25,
    deg: -20,
    sampleDx: 42,
    sampleDy: -34,
    sampleRx: 28,
    sampleRy: 14,
    shadeTop: false,
    feather: 0.24,
  },
  // Torso — ombro dianteiro
  {
    ...TORSO_POS,
    cx: 143,
    cy: 170,
    rx: 24,
    ry: 23,
    deg: -14,
    sampleDx: 6,
    sampleDy: -36,
    sampleRx: 28,
    sampleRy: 14,
    shadeTop: false,
    feather: 0.24,
  },
  // Perna traseira próxima
  {
    ...LBN_POS,
    cx: 72,
    cy: 56,
    rx: 31,
    ry: 36,
    deg: -18,
    sampleDx: -18,
    sampleDy: 46,
    sampleRx: 18,
    sampleRy: 14,
    shadeTop: true,
    feather: 0.22,
  },
  // Perna traseira distante
  {
    ...LBF_POS,
    cx: 48,
    cy: 52,
    rx: 43,
    ry: 38,
    deg: 12,
    sampleDx: 4,
    sampleDy: 52,
    sampleRx: 22,
    sampleRy: 14,
    shadeTop: true,
    feather: 0.22,
  },
  // Perna dianteira próxima
  {
    ...LFN_POS,
    cx: 62,
    cy: 50,
    rx: 31,
    ry: 39,
    deg: -18,
    sampleDx: -8,
    sampleDy: 48,
    sampleRx: 18,
    sampleRy: 14,
    shadeTop: true,
    feather: 0.22,
  },
  // Perna dianteira distante
  {
    ...LFF_POS,
    cx: 44,
    cy: 48,
    rx: 37,
    ry: 42,
    deg: 12,
    sampleDx: 2,
    sampleDy: 54,
    sampleRx: 18,
    sampleRy: 14,
    shadeTop: true,
    feather: 0.22,
  },
];

function hash2d(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Amostra a cor média e variação de pelo natural em uma pequena região adjacente já pintada,
 * ignorando transparência e contornos escuros (`lum < 85`).
 */
function sampleFurPalette(
  data: Buffer,
  width: number,
  height: number,
  patch: SocketPatch
): { r: number; g: number; b: number; spread: number } {
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;
  const cx = patch.sx + patch.cx + patch.sampleDx;
  const cy = patch.sy + patch.cy + patch.sampleDy;
  const minX = Math.max(0, Math.floor(cx - patch.sampleRx));
  const maxX = Math.min(width - 1, Math.ceil(cx + patch.sampleRx));
  const minY = Math.max(0, Math.floor(cy - patch.sampleRy));
  const maxY = Math.min(height - 1, Math.ceil(cy + patch.sampleRy));

  const samples: Array<[number, number, number]> = [];
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 200) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < 95) continue;
      sumR += r;
      sumG += g;
      sumB += b;
      count++;
      samples.push([r, g, b]);
    }
  }
  if (count === 0) return { r: 210, g: 165, b: 115, spread: 10 };
  const mr = sumR / count;
  const mg = sumG / count;
  const mb = sumB / count;
  let varSum = 0;
  for (const [r, g, b] of samples) {
    varSum += Math.abs(r - mr) + Math.abs(g - mg) + Math.abs(b - mb);
  }
  const spread = Math.min(18, Math.max(4, varSum / (count * 3)));
  return { r: mr, g: mg, b: mb, spread };
}

function applySocketPatches(data: Buffer, width: number, height: number, isTabby: boolean): void {
  // Faz uma cópia limpa para amostragem sem interferência de patches vizinhos
  const orig = Buffer.from(data);

  for (const patch of PET_SOCKET_PATCHES) {
    const fur = sampleFurPalette(orig, width, height, patch);
    const rad = (-patch.deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const feather = patch.feather ?? 0.22;

    const boundR = Math.ceil(Math.max(patch.rx, patch.ry) * (1 + feather) + 4);
    const minX = Math.max(0, Math.floor(patch.sx + patch.cx - boundR));
    const maxX = Math.min(width - 1, Math.ceil(patch.sx + patch.cx + boundR));
    const minY = Math.max(0, Math.floor(patch.sy + patch.cy - boundR));
    const maxY = Math.min(height - 1, Math.ceil(patch.sy + patch.cy + boundR));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const i = (y * width + x) * 4;
        // Preserva rigorosamente a silhueta transparente externa
        if (orig[i + 3] < 40) continue;

        const dx = x - (patch.sx + patch.cx);
        const dy = y - (patch.sy + patch.cy);
        const lx = dx * cos - dy * sin;
        const ly = dx * sin + dy * cos;
        const nx = lx / patch.rx;
        const ny = ly / patch.ry;
        const d = Math.hypot(nx, ny);
        if (d > 1 + feather * 0.45) continue;

        // Mantém a borda escura externa (#3b2f24) bem na silhueta (se há pixel transparente a <= 2px)
        let nearOuterEdge = false;
        for (let ey = -2; ey <= 2 && !nearOuterEdge; ey++) {
          for (let ex = -2; ex <= 2; ex++) {
            const tx = x + ex;
            const ty = y + ey;
            if (tx < 0 || tx >= width || ty < 0 || ty >= height) {
              nearOuterEdge = true;
              break;
            }
            if (orig[(ty * width + tx) * 4 + 3] < 40) {
              nearOuterEdge = true;
              break;
            }
          }
        }
        if (nearOuterEdge) continue;

        // Peso suave de mistura: 1.0 no centro, cai suavemente na borda do anel
        const t = d <= 1 - feather ? 1 : Math.max(0, Math.min(1, (1 + feather * 0.45 - d) / (feather * 1.45)));
        const w = t * t * (3 - 2 * t);

        // Textura suave de pinceladas de pelo (direcional diagonal)
        const strokeCoord = (lx * 0.45 + ly * 0.14);
        const brush = (hash2d(Math.floor(strokeCoord), Math.floor(ly * 0.25)) - 0.5) * 2;
        const fine = (hash2d(x * 0.7, y * 0.7) - 0.5) * 0.6;
        // Listrinhas suaves de gato malhado para combinar perfeitamente com `pet_cat`
        const stripe = isTabby ? Math.sin(ly * 0.26 + lx * 0.08) * 14 : 0;

        // Sombreado sutil de volume arredondado (mais claro no meio-cima, leve sombra abaixo)
        const volumeShade = patch.shadeTop
          ? 1.04 - Math.max(-0.1, Math.min(0.14, ny * 0.10))
          : 0.99 - Math.max(-0.08, Math.min(0.10, ny * 0.08));

        const nr = Math.max(0, Math.min(255, Math.round((fur.r + brush * fur.spread + fine * 6 + stripe) * volumeShade)));
        const ng = Math.max(0, Math.min(255, Math.round((fur.g + brush * fur.spread * 0.9 + fine * 5 + stripe * 0.78) * volumeShade)));
        const nb = Math.max(0, Math.min(255, Math.round((fur.b + brush * fur.spread * 0.75 + fine * 4 + stripe * 0.58) * volumeShade)));

        data[i] = Math.round(orig[i] * (1 - w) + nr * w);
        data[i + 1] = Math.round(orig[i + 1] * (1 - w) + ng * w);
        data[i + 2] = Math.round(orig[i + 2] * (1 - w) + nb * w);
      }
    }
  }
}

async function processPet(fileName: string, isTabby: boolean): Promise<void> {
  const filePath = path.join(CHARS_DIR, fileName);
  const { data, info } = await sharp(filePath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const patched = Buffer.from(data);
  applySocketPatches(patched, info.width, info.height, isTabby);

  await sharp(patched, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .webp({ quality: 92, alphaQuality: 100 })
    .toFile(filePath);

  console.log(`Patched hollow sockets in ${fileName}`);
}

async function main() {
  await processPet('pet_dog_rigsheet.webp', false);
  await processPet('pet_cat_rigsheet.webp', true);
  await processPet('pet_fox_rigsheet.webp', false);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
