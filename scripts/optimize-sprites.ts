import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

sharp.cache(false);

const SPRITES_ROOT = path.resolve(process.cwd(), 'public/sprites');
const MANIFEST_PATH = path.join(SPRITES_ROOT, 'manifest.json');

const RASTER_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg']);

/**
 * Sprites vazados onde ilhas brancas internas (sem janelas/chamas) também devem ser removidas.
 * Mapeamos tanto pelo nome semântico quanto pelos IDs originais do Pack 1.
 */
const INTERIOR_HOLE_BASENAMES = new Set([
  'construction_site',
  'bush_full',
  'bush_half',
  'bush_empty',
  'tree_fruit_full',
  'tree_fruit_half',
  'tree_fruit_empty',
  '1797337429612', // bush_half
  '1797337441268', // bush_empty
  '1797337890503', // tree_fruit_full
  '1797337448773', // tree_fruit_half
  '1797337460919', // tree_fruit_empty
  // Pack 2 (Paper Doll) — peças com vãos internos fechados (rosto, boca, orelha, alça, linha, gancho)
  'hood_healer',
  'hat_hood',
  'hat_elf_hood',
  'beard_short',
  'hair_bun',
  'back_quiver',
  'tool_fishing_rod',
  'tool_staff',
  // Fase 4 (Equipamentos & Bestiário) — vãos internos fechados (corda do arco, arcos das patas da aranha, axilas do golem)
  'weapon_bow',
  'monster_spider',
  'boss_golem',
  'boss_golem_attack',
  'boss_golem_hit',
  // Lote D (Estruturas civis) — vão sob o telhado/roldana do poço e vão sob o toldo da barraquinha
  'water_well',
  'market_stall',
  'dungeon_ruins',
  'tree_swamp',
  'goblin_tent',
  'hat_crown',
  'hat_shaman',
  'clan_banner',
  // v0.19.6 — Lich (vãos fechados entre raios necróticos, chifres, braços, manto e cajado; Zumbis ficam fora para preservar dentes, olhos e faíscas)
  'boss_lich',
  'boss_lich_attack',
  'boss_lich_hit',
  'goblin_cage',
  'goblin_cage_occupied',
  'tree_amber_grove',
  // Passos 5A, 5B, 6A, 6B, Fase 5 (Vãos fechados em estruturas, mochilas, barracas e monstros armadurados)
  'watchtower_wood',
  'back_merchant_pack',
  'bandit_tent',
  'monster_spider_matriarch',
  'monster_skeleton_knight',
  'house_orc',
  // Cabelos femininos com ilha fechada junto à orelha
  'hair_female_bob',
  'hair_female_ponytail',
  'hair_female_sidebraid',
  // Besta (vãos da corda e do estribo frontal; staff, spear, buckler e greataxe ficam fora)
  'weapon_crossbow',
  // Bestiário das 4 masmorras (apenas os com vãos fechados seguros; demais ficam fora)
  'monster_drider',
  'monster_ettercap',
  'monster_green_hag',
  // v0.29.0b — Vegetação/lavoura com vãos fechados entre talos e folhas
  'swamp_reeds',
  'crop_wheat',
  // v0.35.1 — Cercas horizontais retas das hortas (vãos entre travessas/ripas)
  'fence_horizontal',
  'fence_gate_horizontal',
  // v0.35.2 — Barraca, galinheiro e cabana de herbalista com vãos fechados limpos
  'camp_tent',
  'backyard_coop',
  'herbalist_hut',
  // v0.38.0 — Santuário da Fé (vãos fechados entre pilares/arcos; esfera de cristal preservada por área mínima)
  'shrine_sanctuary',
]);

/**
 * Peças do Pack 2 / Fase 4 / Bestiário que vieram em 3/4 viradas para a esquerda (ou capa esvoaçando para a direita)
 * e devem ser espelhadas horizontalmente para alinhar 100% em 3/4 à direita com `body_base` / `facing = 1`.
 */
const FLIP_HORIZONTAL_BASENAMES = new Set(['hair_bun', 'hat_winter', 'back_cape', 'monster_zombie']);

/**
 * Sprites fora de `agents/` que usam teto `maxDim = 256` (adereços de masmorra, pets comunitários e lápides).
 */
const MAX_DIM_256_BASENAMES = new Set([
  'dungeon_torch',
  'dungeon_door_closed',
  'dungeon_door_open',
  'dungeon_web_cluster',
  'dungeon_altar',
  'dungeon_spike_trap',
  'pet_dog',
  'pet_cat',
  'pet_fox',
  'trade_cart',
  'statue_lost_god_light',
  'statue_lost_god_flame',
  'statue_lost_god_nature',
  'statue_lost_god_shadow',
  'shrine_sanctuary',
]);

/**
 * Sprites compactos que usam teto `maxDim = 128` (escudos raciais de reinos).
 */
const MAX_DIM_128_BASENAMES = new Set([
  'realm_crest_human',
  'realm_crest_elf',
  'realm_crest_dwarf',
  'realm_crest_orc',
]);

/**
 * Cabelos e barba que passam por normalização offline para base neutra clara padronizada,
 * preservando intactos os contornos escuros `#3b2f24` para tintagem genética uniforme em runtime.
 */
function shouldNormalizeHairTone(baseName: string, isAgentPaperDoll: boolean): boolean {
  if (!isAgentPaperDoll) return false;
  return baseName.startsWith('hair_') || baseName.startsWith('beard_');
}

interface OptimizeResult {
  relFromSprites: string;
  outRelFromSprites: string;
  baseName: string;
  isAgentPaperDoll: boolean;
  beforeBytes: number;
  afterBytes: number;
  width: number;
  height: number;
  trimmed: boolean;
  hadAlpha: boolean;
  flipped: boolean;
  normalizedHair: boolean;
}

async function collectFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectFiles(full)));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function hasTransparentCorners(data: Buffer, w: number, h: number): boolean {
  const corners = [
    0,
    (w - 1) * 4,
    (h - 1) * w * 4,
    ((h - 1) * w + (w - 1)) * 4,
  ];
  return corners.every((offset) => data[offset + 3] < 20);
}

/**
 * Flood-fill BFS a partir das 4 bordas removendo fundo branco/quase branco
 * (incluindo tolerância leve para artefatos de JPEG do Flow), preservando brilhos internos,
 * com suavização de bordas em tinta quente `#3b2f24` para zero halo branco no terreno.
 */
function applyWhiteCutoutInPlace(
  data: Buffer,
  w: number,
  h: number,
  removeInteriorHoles: boolean,
  baseName?: string
): void {
  const total = w * h;
  const visited = new Uint8Array(total);
  const removed = new Uint8Array(total);

  const isExteriorWhite = (idx: number): boolean => {
    const p = idx * 4;
    const a = data[p + 3];
    if (a < 20) return true;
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
    if (visited[idx]) return;
    if (!isExteriorWhite(idx)) return;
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

  if (removeInteriorHoles) {
    if (baseName === 'shrine_sanctuary') {
      // Remove apenas vãos brancos fechados entre os 4 pilares/arcos (>= 0,06% da área, mín. 40px),
      // preservando intacto o brilho especular claro da esfera de cristal sobre o altar.
      const minHoleArea = Math.max(40, Math.round(total * 0.0006));
      const isHole = (idx: number): boolean => {
        if (removed[idx]) return false;
        const p = idx * 4;
        const minC = Math.min(data[p], data[p + 1], data[p + 2]);
        const maxC = Math.max(data[p], data[p + 1], data[p + 2]);
        return minC > 232 && maxC - minC < 18;
      };
      const seen = new Uint8Array(total);
      const compQueue = new Int32Array(total);
      for (let idx = 0; idx < total; idx++) {
        if (seen[idx] || !isHole(idx)) continue;
        let qh = 0;
        let qt = 0;
        seen[idx] = 1;
        compQueue[qt++] = idx;
        while (qh < qt) {
          const curr = compQueue[qh++];
          const cx = curr % w;
          const cy = (curr - cx) / w;
          if (cx > 0 && !seen[curr - 1] && isHole(curr - 1)) {
            seen[curr - 1] = 1;
            compQueue[qt++] = curr - 1;
          }
          if (cx < w - 1 && !seen[curr + 1] && isHole(curr + 1)) {
            seen[curr + 1] = 1;
            compQueue[qt++] = curr + 1;
          }
          if (cy > 0 && !seen[curr - w] && isHole(curr - w)) {
            seen[curr - w] = 1;
            compQueue[qt++] = curr - w;
          }
          if (cy < h - 1 && !seen[curr + w] && isHole(curr + w)) {
            seen[curr + w] = 1;
            compQueue[qt++] = curr + w;
          }
        }
        if (qt >= minHoleArea) {
          for (let k = 0; k < qt; k++) {
            removed[compQueue[k]] = 1;
          }
        }
      }
    } else {
      const isWheat = baseName === 'crop_wheat';
      const isSwampReeds = baseName === 'swamp_reeds';
      for (let idx = 0; idx < total; idx++) {
        if (removed[idx]) continue;
        if (isWheat) {
          const x = idx % w;
          const y = (idx - x) / w;
          if (y >= h * 0.72) continue;
        }
        const p = idx * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if ((isWheat || isSwampReeds) ? (minC > 224 && maxC - minC < 26 && lum > 234) : (minC > 232 && maxC - minC < 18)) {
          removed[idx] = 1;
        }
      }
    }
  } else if (baseName === 'crop_roots') {
    // Limpeza seletiva de vãos brancos apenas na folhagem superior, protegendo 100% os bulbos claros dos nabos embaixo
    for (let idx = 0; idx < total; idx++) {
      if (removed[idx]) continue;
      const x = idx % w;
      const y = (idx - x) / w;
      if (y >= h * 0.46) continue;
      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      if (minC > 224 && maxC - minC < 26) {
        removed[idx] = 1;
      }
    }
  } else if (baseName === 'herb_patch_wild') {
    // Limpeza seletiva dos vãos brancos puros entre folhas/caules, preservando pétalas azul-claras
    for (let idx = 0; idx < total; idx++) {
      if (removed[idx]) continue;
      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      if (minC >= 228 && maxC - minC <= 20 && r >= 232 && g >= 235) {
        removed[idx] = 1;
      }
    }
  } else if (baseName === 'blacksmith_forge_lv1') {
    // Limpeza seletiva sob o alpendre da forja (ao lado das ferraduras), preservando a parede de estuque/argamassa clara à direita
    for (let idx = 0; idx < total; idx++) {
      if (removed[idx]) continue;
      const x = idx % w;
      const y = (idx - x) / w;
      if (x < w * 0.42 && y > h * 0.22 && y < h * 0.65) {
        const p = idx * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        if (minC > 232 && maxC - minC < 18) {
          removed[idx] = 1;
        }
      }
    }
  } else if (baseName === 'merchant_wagon') {
    // Limpeza seletiva sob a carroça: raios das rodas e degraus da escadinha lateral, preservando a lona clara da cobertura
    for (let idx = 0; idx < total; idx++) {
      if (removed[idx]) continue;
      const x = idx % w;
      const y = (idx - x) / w;
      if (y > h * 0.54 || (x > w * 0.58 && y > h * 0.48)) {
        const p = idx * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        if (minC > 232 && maxC - minC < 18) {
          removed[idx] = 1;
        }
      }
    }
  } else if (
    baseName === 'armor_leather' ||
    baseName === 'armor_plate' ||
    baseName === 'armor_orc_hide' ||
    baseName === 'armor_elven_cloak' ||
    baseName === 'armor_chainmail'
  ) {
    // Limpeza seletiva estrita apenas dos vãos de branco puro fechados do decote e da cava/manga esquerda,
    // relativos ao bounding box real da arte — preservando brilhos metálicos, elos claros e ossos.
    let artMinX = w;
    let artMaxX = 0;
    let artMinY = h;
    let artMaxY = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (removed[y * w + x]) continue;
        const p = (y * w + x) * 4;
        if (Math.min(data[p], data[p + 1], data[p + 2]) < 230) {
          if (x < artMinX) artMinX = x;
          if (x > artMaxX) artMaxX = x;
          if (y < artMinY) artMinY = y;
          if (y > artMaxY) artMaxY = y;
        }
      }
    }
    const artW = Math.max(1, artMaxX - artMinX + 1);
    const artH = Math.max(1, artMaxY - artMinY + 1);

    const holeCandidate = new Uint8Array(total);
    for (let idx = 0; idx < total; idx++) {
      if (removed[idx]) continue;
      const x = idx % w;
      const y = (idx - x) / w;
      const rx = (x - artMinX) / artW;
      const ry = (y - artMinY) / artH;
      const inCollar = rx >= 0.3 && rx <= 0.72 && ry >= 0 && ry <= 0.24;
      const inLeftArmhole = rx >= 0 && rx <= 0.34 && ry >= 0.08 && ry <= 0.56;
      if (!inCollar && !inLeftArmhole) continue;
      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      if (minC >= 240 && maxC - minC <= 12) {
        holeCandidate[idx] = 1;
      }
    }

    const seen = new Uint8Array(total);
    const compQueue = new Int32Array(total);
    for (let idx = 0; idx < total; idx++) {
      if (!holeCandidate[idx] || seen[idx]) continue;
      let qh = 0;
      let qt = 0;
      seen[idx] = 1;
      compQueue[qt++] = idx;
      while (qh < qt) {
        const curr = compQueue[qh++];
        const cx = curr % w;
        const cy = (curr - cx) / w;
        if (cx > 0 && holeCandidate[curr - 1] && !seen[curr - 1]) {
          seen[curr - 1] = 1;
          compQueue[qt++] = curr - 1;
        }
        if (cx < w - 1 && holeCandidate[curr + 1] && !seen[curr + 1]) {
          seen[curr + 1] = 1;
          compQueue[qt++] = curr + 1;
        }
        if (cy > 0 && holeCandidate[curr - w] && !seen[curr - w]) {
          seen[curr - w] = 1;
          compQueue[qt++] = curr - w;
        }
        if (cy < h - 1 && holeCandidate[curr + w] && !seen[curr + w]) {
          seen[curr + w] = 1;
          compQueue[qt++] = curr + w;
        }
      }
      if (qt >= 200) {
        for (let k = 0; k < qt; k++) {
          removed[compQueue[k]] = 1;
        }
      }
    }
  } else if (baseName === 'dungeon_torch') {
    // Limpa os vãos brancos fechados na ferragem lateral e na cesta de ferro (abaixo da chama)
    let artMinY = h;
    let artMaxY = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (removed[y * w + x]) continue;
        const p = (y * w + x) * 4;
        if (Math.min(data[p], data[p + 1], data[p + 2]) < 230) {
          if (y < artMinY) artMinY = y;
          if (y > artMaxY) artMaxY = y;
        }
      }
    }
    const artH = Math.max(1, artMaxY - artMinY + 1);
    const bracketTopY = artMinY + artH * 0.42;
    for (let idx = 0; idx < total; idx++) {
      if (removed[idx]) continue;
      const x = idx % w;
      const y = (idx - x) / w;
      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      if (y >= bracketTopY && minC >= 232 && maxC - minC <= 22) {
        removed[idx] = 1;
      } else if (y < bracketTopY + artH * 0.08 && r >= 246 && g >= 236 && b >= 218 && maxC - minC <= 34) {
        // Desfranjamento suave do halo branco/creme muito pálido em volta da chama
        removed[idx] = 1;
      }
    }
  } else if (baseName === 'dungeon_web_cluster') {
    // Limiar estrito de branco neutro puro para limpar apenas os vãos entre os fios da teia,
    // preservando 100% os casulos de seda creme (que têm r - b >= 7).
    for (let idx = 0; idx < total; idx++) {
      if (removed[idx]) continue;
      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      if (minC >= 242 && maxC - minC <= 6 && r - b <= 4) {
        removed[idx] = 1;
      }
    }
  }

  for (let idx = 0; idx < total; idx++) {
    if (removed[idx]) {
      data[idx * 4 + 3] = 0;
    }
  }

  // Suavização anti-aliasing nas bordas adjacentes ao fundo removido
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
 * Normaliza cabelos e barba para uma base neutra clara padronizada (preservando todo o sombreado
 * pictórico e mantendo intactos os contornos escuros `#3b2f24`). Assim `hair_short` e `hair_braids`
 * (que vieram castanho médio) respondem de forma 100% idêntica aos cabelos claros na tintagem genética.
 */
function normalizeHairToNeutralInPlace(data: Buffer, w: number, h: number): void {
  const total = w * h;
  const interiorLums: number[] = [];

  for (let idx = 0; idx < total; idx++) {
    const p = idx * 4;
    if (data[p + 3] < 180) continue;
    const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    if (lum > 68) {
      interiorLums.push(lum);
    }
  }

  if (interiorLums.length < 32) return;
  interiorLums.sort((a, b) => a - b);
  const p20 = interiorLums[Math.floor(interiorLums.length * 0.2)];
  const p92 = interiorLums[Math.floor(interiorLums.length * 0.92)];
  const lowRef = Math.max(66, p20 * 0.78);
  const highRef = Math.max(lowRef + 28, p92 * 1.04);

  for (let idx = 0; idx < total; idx++) {
    const p = idx * 4;
    if (data[p + 3] === 0) continue;

    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    // Preserva integralmente os traços de contorno escuro `#3b2f24`
    if (lum <= 58) continue;

    const inkWeight = lum >= 86 ? 0 : (86 - lum) / (86 - 58);
    const t = Math.max(0, Math.min(1, (lum - lowRef) / (highRef - lowRef)));
    // Curva suave mantendo profundidade nas mechas sombreadas e brilho nas luzes
    const curved = Math.pow(t, 0.9);
    const targetNeutral = 148 + curved * 96; // faixa padronizada ~[148..244]

    const nr = Math.min(255, targetNeutral);
    const ng = Math.min(255, targetNeutral * 0.992);
    const nb = Math.min(255, targetNeutral * 0.978);

    data[p] = Math.round(r * inkWeight + nr * (1 - inkWeight));
    data[p + 1] = Math.round(g * inkWeight + ng * (1 - inkWeight));
    data[p + 2] = Math.round(b * inkWeight + nb * (1 - inkWeight));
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
  return {
    left,
    top,
    width: right - left + 1,
    height: bottom - top + 1,
  };
}

async function optimizeSingleSprite(filePath: string): Promise<OptimizeResult> {
  const relPosix = path.relative(SPRITES_ROOT, filePath).split(path.sep).join('/');
  const isAgentPaperDoll = relPosix.startsWith('agents/');
  const baseName = path.basename(filePath, path.extname(filePath));
  const maxDim = MAX_DIM_128_BASENAMES.has(baseName)
    ? 128
    : isAgentPaperDoll || MAX_DIM_256_BASENAMES.has(baseName)
      ? 256
      : 512;
  // Auto-Trim LIGADO também em agents/ para maximizar nitidez dentro de 256px + tabela de âncoras
  const autoTrim = true;

  const outPath = path.join(path.dirname(filePath), `${baseName}.webp`);
  const outRelPosix = path.relative(SPRITES_ROOT, outPath).split(path.sep).join('/');

  const beforeStat = await fs.stat(filePath);
  const shouldFlip = FLIP_HORIZONTAL_BASENAMES.has(baseName);
  const shouldNormalizeHair = shouldNormalizeHairTone(baseName, isAgentPaperDoll);

  // Redimensiona primeiro para um teto intermediário de alta fidelidade antes do flood-fill
  // (1024px também nos sprites 16:9 de agents/ para recortar com precisão antes do auto-trim)
  const preDim = 1024;
  let prePipe = sharp(filePath)
    .rotate()
    .resize(preDim, preDim, { fit: 'inside', withoutEnlargement: true });
  if (shouldFlip) {
    prePipe = prePipe.flop();
  }

  const { data, info } = await prePipe
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const alreadyAlpha = hasTransparentCorners(data, w, h);

  if (!alreadyAlpha) {
    const removeInterior = INTERIOR_HOLE_BASENAMES.has(baseName);
    applyWhiteCutoutInPlace(data, w, h, removeInterior, baseName);
  }

  if (shouldNormalizeHair) {
    normalizeHairToNeutralInPlace(data, w, h);
  }

  let pipeline = sharp(data, { raw: { width: w, height: h, channels: 4 } });

  let trimmed = false;
  if (autoTrim) {
    const bounds = findOpaqueBounds(data, w, h);
    if (bounds) {
      pipeline = pipeline.extract(bounds);
      trimmed = true;
    }
  }

  const outBuffer = await pipeline
    .resize(maxDim, maxDim, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 92, alphaQuality: 100, effort: 6 })
    .toBuffer();

  const outMeta = await sharp(outBuffer).metadata();
  await fs.writeFile(outPath, outBuffer);

  // Remove o arquivo bruto pesado (.png/.jpg/.jpeg) após confirmar escrita do .webp
  if (path.resolve(filePath) !== path.resolve(outPath)) {
    await fs.unlink(filePath);
  }

  return {
    relFromSprites: relPosix,
    outRelFromSprites: outRelPosix,
    baseName,
    isAgentPaperDoll,
    beforeBytes: beforeStat.size,
    afterBytes: outBuffer.length,
    width: outMeta.width ?? 0,
    height: outMeta.height ?? 0,
    trimmed,
    hadAlpha: alreadyAlpha,
    flipped: shouldFlip,
    normalizedHair: shouldNormalizeHair,
  };
}

async function syncManifest(
  convertedMap: Map<string, string>,
  results: OptimizeResult[]
): Promise<void> {
  let manifest: { sprites?: Record<string, string> } = { sprites: {} };
  try {
    const raw = await fs.readFile(MANIFEST_PATH, 'utf8');
    manifest = JSON.parse(raw) as { sprites?: Record<string, string> };
  } catch {
    manifest = { sprites: {} };
  }

  if (!manifest.sprites) {
    manifest.sprites = {};
  }

  let updated = false;
  for (const [key, url] of Object.entries(manifest.sprites)) {
    const normalized = url.replace(/^\/sprites\//, '');
    const replaced = convertedMap.get(normalized);
    if (replaced) {
      manifest.sprites[key] = `/sprites/${replaced}`;
      updated = true;
      continue;
    }
    const ext = path.extname(normalized).toLowerCase();
    if (RASTER_EXTENSIONS.has(ext)) {
      const webpRel = `${normalized.slice(0, -ext.length)}.webp`;
      try {
        await fs.access(path.join(SPRITES_ROOT, webpRel));
        manifest.sprites[key] = `/sprites/${webpRel}`;
        updated = true;
      } catch {
        // Mantém entrada se o arquivo ainda não foi convertido
      }
    }
  }

  const existingUrls = new Set(Object.values(manifest.sprites));

  // Registra automaticamente todas as peças de Paper Doll (agents/) e novos sprites de bestiário/mundo convertidos
  for (const res of results) {
    const expectedUrl = `/sprites/${res.outRelFromSprites}`;
    if (res.isAgentPaperDoll) {
      if (manifest.sprites[res.baseName] !== expectedUrl) {
        manifest.sprites[res.baseName] = expectedUrl;
        updated = true;
      }
    } else if (!existingUrls.has(expectedUrl) && !(res.baseName in manifest.sprites)) {
      manifest.sprites[res.baseName] = expectedUrl;
      existingUrls.add(expectedUrl);
      updated = true;
    }
  }

  if (updated) {
    await fs.writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  }
}

async function cleanExistingWebpSprites(): Promise<void> {
  interface HoleSpec {
    file: string;
    match: (r: number, g: number, b: number, x: number, y: number, w: number, h: number) => boolean;
    fadeLowAlphaBase?: boolean;
  }

  const holeSpecs: HoleSpec[] = [
    {
      file: 'goblin_cage.webp',
      match: (r, g, b) => {
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        return minC > 232 && maxC - minC < 18;
      },
    },
    {
      file: 'goblin_cage_occupied.webp',
      match: (r, g, b) => {
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        return minC > 232 && maxC - minC < 18;
      },
    },
    {
      file: 'tree_amber_grove.webp',
      match: (r, g, b) => {
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        return minC > 228 && maxC - minC < 22;
      },
    },
    {
      file: 'swamp_reeds.webp',
      match: (r, g, b) => {
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        return minC > 222 && maxC - minC < 28 && lum > 232;
      },
      fadeLowAlphaBase: true,
    },
    {
      file: 'crop_wheat.webp',
      match: (r, g, b, _x, y, _w, h) => {
        if (y >= h * 0.72) return false;
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        return minC > 220 && maxC - minC < 28 && lum > 232;
      },
    },
    {
      file: 'crop_roots.webp',
      match: (r, g, b, _x, y, _w, h) => {
        // Protege integralmente os bulbos brancos/creme dos nabos na metade inferior direita
        if (y >= h * 0.46) return false;
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        return minC > 222 && maxC - minC < 26;
      },
    },
    {
      file: 'herb_patch_wild.webp',
      match: (r, g, b) => {
        // Remove ilhas brancas presas entre folhas, preservando pétalas azul-claras (r ~ 208-218)
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        return minC >= 228 && maxC - minC <= 20 && r >= 232 && g >= 235;
      },
    },
  ];

  for (const spec of holeSpecs) {
    const full = path.join(SPRITES_ROOT, spec.file);
    try {
      const { data, info } = await sharp(full).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const w = info.width;
      const h = info.height;
      const total = w * h;
      let count = 0;

      for (let idx = 0; idx < total; idx++) {
        const p = idx * 4;
        const a = data[p + 3];
        if (a < 20) continue;
        const x = idx % w;
        const y = (idx - x) / w;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        if (spec.match(r, g, b, x, y, w, h)) {
          data[p + 3] = 0;
          count++;
        } else if (spec.fadeLowAlphaBase && a < 145) {
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          if (lum > 175 && chroma < 32) {
            data[p + 3] = 0;
            count++;
          }
        }
      }

      if (count > 0) {
        // 2 passes suaves de desfranjamento anti-aliasing junto às aberturas removidas
        for (let pass = 0; pass < 2; pass++) {
          const snap = Buffer.from(data);
          for (let y = 1; y < h - 1; y++) {
            for (let x = 1; x < w - 1; x++) {
              const idx = y * w + x;
              const p = idx * 4;
              if (snap[p + 3] < 16) continue;
              let emptyNeighbors = 0;
              if (snap[(idx - 1) * 4 + 3] < 24) emptyNeighbors++;
              if (snap[(idx + 1) * 4 + 3] < 24) emptyNeighbors++;
              if (snap[(idx - w) * 4 + 3] < 24) emptyNeighbors++;
              if (snap[(idx + w) * 4 + 3] < 24) emptyNeighbors++;
              if (emptyNeighbors === 0) continue;

              const r = snap[p];
              const g = snap[p + 1];
              const b = snap[p + 2];
              const a = snap[p + 3];
              const lum = 0.299 * r + 0.587 * g + 0.114 * b;
              const chroma = Math.max(r, g, b) - Math.min(r, g, b);

              if (lum > 192 && chroma < 38) {
                const fade = Math.max(0, Math.min(1, (242 - lum) / 54));
                data[p + 3] = Math.round(a * fade);
                if (fade > 0.08 && lum > 205) {
                  data[p] = Math.round(r * 0.72 + 59 * 0.28);
                  data[p + 1] = Math.round(g * 0.72 + 47 * 0.28);
                  data[p + 2] = Math.round(b * 0.72 + 36 * 0.28);
                }
              } else if (pass === 0 && lum > 218 && emptyNeighbors >= 2 && chroma < 42) {
                data[p + 3] = Math.round(a * 0.4);
              }
            }
          }
        }

        const out = await sharp(data, { raw: { width: w, height: h, channels: 4 } })
          .webp({ quality: 92, alphaQuality: 100, effort: 6 })
          .toBuffer();
        await fs.writeFile(full, out);
        console.log(`  ✓ Limpeza direta de vãos internos em ${spec.file} (${count} pixels)`);
      }
    } catch {
      // Ignora se o arquivo não existir
    }
  }

  const defringeTargets: Array<{ file: string; strongSoilHalo?: boolean }> = [
    { file: 'farm_plot_seeded.webp', strongSoilHalo: true },
    { file: 'farm_plot_sprouts.webp', strongSoilHalo: true },
    { file: 'crop_greens.webp', strongSoilHalo: true },
    { file: 'crop_roots.webp', strongSoilHalo: true },
    { file: 'crop_wheat.webp', strongSoilHalo: false },
    { file: 'swamp_reeds.webp', strongSoilHalo: false },
    { file: 'herb_patch_wild.webp', strongSoilHalo: false },
    { file: 'tree_amber_grove.webp', strongSoilHalo: false },
  ];
  for (const target of defringeTargets) {
    const full = path.join(SPRITES_ROOT, target.file);
    try {
      const { data, info } = await sharp(full).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const w = info.width;
      const h = info.height;
      let touched = 0;

      // 2 passes suaves de descontaminação de halo claro (1–2px da borda transparente)
      const passes = target.strongSoilHalo ? 2 : 1;
      for (let pass = 0; pass < passes; pass++) {
        const snap = Buffer.from(data);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const idx = (y * w + x) * 4;
            const a = snap[idx + 3];
            if (a < 16) continue;
            const hasEmpty =
              x === 0 ||
              x === w - 1 ||
              y === 0 ||
              y === h - 1 ||
              snap[idx - 4 + 3] < 24 ||
              snap[idx + 4 + 3] < 24 ||
              snap[idx - w * 4 + 3] < 24 ||
              snap[idx + w * 4 + 3] < 24;
            if (!hasEmpty) continue;

            const r = snap[idx];
            const g = snap[idx + 1];
            const b = snap[idx + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            const chroma = Math.max(r, g, b) - Math.min(r, g, b);
            const minC = Math.min(r, g, b);

            const isSoilHalo =
              target.strongSoilHalo &&
              y > h * 0.35 &&
              ((lum > 168 && chroma < 40 && r >= b) || (a < 195 && lum > 148 && chroma < 42));
            const isLightFringe = lum > 188 && minC > 176 && chroma < 34;

            if (isSoilHalo || isLightFringe) {
              if (lum > 202 || a < 175) {
                data[idx + 3] = 0;
                touched++;
              } else {
                data[idx] = Math.round(r * 0.52 + 59 * 0.48);
                data[idx + 1] = Math.round(g * 0.52 + 47 * 0.48);
                data[idx + 2] = Math.round(b * 0.52 + 36 * 0.48);
                data[idx + 3] = Math.round(a * 0.65);
                touched++;
              }
            }
          }
        }
      }

      if (touched > 0) {
        const out = await sharp(data, { raw: { width: w, height: h, channels: 4 } })
          .webp({ quality: 92, alphaQuality: 100, effort: 6 })
          .toBuffer();
        await fs.writeFile(full, out);
        console.log(`  ✓ Desfranjamento suave em ${target.file} (${touched} pixels)`);
      }
    } catch {
      // Ignora se o arquivo não existir
    }
  }
}

async function main(): Promise<void> {
  await cleanExistingWebpSprites();

  const allFiles = await collectFiles(SPRITES_ROOT);
  const targets = allFiles.filter((file) => {
    const rel = path.relative(SPRITES_ROOT, file).split(path.sep).join('/');
    if (rel.startsWith('terrain/')) return false;
    return RASTER_EXTENSIONS.has(path.extname(file).toLowerCase());
  });

  const convertedMap = new Map<string, string>();
  const results: OptimizeResult[] = [];
  let totalBefore = 0;
  let totalAfter = 0;

  if (targets.length === 0) {
    await syncManifest(convertedMap, results);
    console.log('[optimize-sprites] Nenhum PNG/JPEG pendente em public/sprites/. Tudo já otimizado.');
    return;
  }

  console.log(`[optimize-sprites] Otimizando ${targets.length} sprite(s)...`);

  for (const file of targets) {
    const res = await optimizeSingleSprite(file);
    results.push(res);
    convertedMap.set(res.relFromSprites, res.outRelFromSprites);
    totalBefore += res.beforeBytes;
    totalAfter += res.afterBytes;
    const beforeKB = (res.beforeBytes / 1024).toFixed(0);
    const afterKB = (res.afterBytes / 1024).toFixed(1);
    const tags = [
      res.trimmed ? 'auto-trim' : 'frame-fixo',
      res.flipped ? 'flipX' : null,
      res.normalizedHair ? 'hair-neutral' : null,
    ]
      .filter(Boolean)
      .join(', ');
    console.log(
      `  ✓ ${res.relFromSprites} -> ${res.outRelFromSprites} (${res.width}x${res.height}, ${tags}) | ${beforeKB} KB -> ${afterKB} KB`
    );
  }

  await syncManifest(convertedMap, results);

  const beforeMB = (totalBefore / (1024 * 1024)).toFixed(2);
  const afterMB = (totalAfter / (1024 * 1024)).toFixed(2);
  const savings = totalBefore > 0 ? ((1 - totalAfter / totalBefore) * 100).toFixed(1) : '0.0';
  console.log(
    `[optimize-sprites] Concluído! ${beforeMB} MB -> ${afterMB} MB (-${savings}%) e manifest.json sincronizado.`
  );
}

main().catch((err) => {
  console.error('[optimize-sprites] Erro ao otimizar sprites:', err);
  process.exit(1);
});
