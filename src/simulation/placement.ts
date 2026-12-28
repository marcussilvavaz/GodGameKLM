import type {
  DecorProp,
  FarmPlot,
  HillOutcrop,
  ResourceNode,
  Structure,
  Village,
  WorldState,
} from '../types/world';
import { pushVisualEffectCue } from './combat';
import { recordLedgerFlow } from './backstageHistory';

export type BuiltFootprintKind =
  | 'campfire'
  | 'house'
  | 'water_well'
  | 'market_stall'
  | 'blacksmith_forge'
  | 'adventurer_guild'
  | 'herbalist_hut'
  | 'watchtower_wood'
  | 'outpost_shelter'
  | 'memorial_gravestone'
  | 'memorial_family_tomb'
  | 'clan_banner'
  | 'farm_plot'
  | 'goblin_tent'
  | 'goblin_banner'
  | 'goblin_totem'
  | 'goblin_cage'
  | 'bandit_tent'
  | 'faith_shrine';

export interface FootprintRadii {
  rx: number;
  ry: number;
}

/**
 * Regra permanente de ocupação (footprint) para objetos construídos no ProjetoGod.
 * Nenhum objeto construído pode se sobrepor a outro; novas estruturas (Poço, Mercador, Forja, Guilda etc.)
 * devem registrar aqui seu footprint para herdar automaticamente não-sobreposição e limpeza de terreno.
 */
export const BUILT_FOOTPRINTS: Record<BuiltFootprintKind, FootprintRadii> = {
  campfire: { rx: 64, ry: 46 },
  house: { rx: 78, ry: 56 },
  water_well: { rx: 38, ry: 28 },
  market_stall: { rx: 56, ry: 40 },
  blacksmith_forge: { rx: 64, ry: 46 },
  adventurer_guild: { rx: 74, ry: 52 },
  herbalist_hut: { rx: 56, ry: 40 },
  watchtower_wood: { rx: 44, ry: 34 },
  outpost_shelter: { rx: 52, ry: 38 },
  memorial_gravestone: { rx: 22, ry: 18 },
  memorial_family_tomb: { rx: 28, ry: 22 },
  clan_banner: { rx: 28, ry: 22 },
  farm_plot: { rx: 56, ry: 34 },
  goblin_tent: { rx: 52, ry: 36 },
  goblin_banner: { rx: 34, ry: 26 },
  goblin_totem: { rx: 36, ry: 26 },
  goblin_cage: { rx: 40, ry: 30 },
  bandit_tent: { rx: 52, ry: 36 },
  faith_shrine: { rx: 56, ry: 42 },
};

const WALKWAY_MARGIN_X = 18;
const WALKWAY_MARGIN_Y = 14;

/**
 * Semi-eixos losangulares (distância de Manhattan / L1) para colisão `farm_plot × farm_plot`.
 * Os 5 sprites pintados em `116px` têm base losangular de `~57×28px`; `60×31` adiciona
 * uma borda sutil de passagem sem bloquear canteiros adjacentes na grade isométrica `(±64, ±34)`.
 */
const FARM_DIAMOND_COLLISION_RX = 60;
const FARM_DIAMOND_COLLISION_RY = 31;

function ellipsesOverlap(
  ax: number,
  ay: number,
  aRx: number,
  aRy: number,
  bx: number,
  by: number,
  bRx: number,
  bRy: number
): boolean {
  const sumRx = Math.max(1, aRx + bRx);
  const sumRy = Math.max(1, aRy + bRy);
  const nx = (ax - bx) / sumRx;
  const ny = (ay - by) / sumRy;
  return nx * nx + ny * ny < 1;
}

/**
 * Colisão exata entre dois losangos alinhados aos eixos (soma de Minkowski L1).
 * Dois losangos de semi-eixos `(aRx, aRy)` e `(bRx, bRy)` se sobrepõem sse
 * `|dx| / (aRx + bRx) + |dy| / (aRy + bRy) < 1`.
 */
function diamondsOverlap(
  ax: number,
  ay: number,
  aRx: number,
  aRy: number,
  bx: number,
  by: number,
  bRx: number,
  bRy: number
): boolean {
  const sumRx = Math.max(1, aRx + bRx);
  const sumRy = Math.max(1, aRy + bRy);
  return Math.abs(ax - bx) / sumRx + Math.abs(ay - by) / sumRy < 1;
}

function getResourceRadii(r: ResourceNode): FootprintRadii {
  if (r.kind === 'ore_vein_iron' || r.kind === 'ore_vein_arcane') {
    return { rx: 26, ry: 20 };
  }
  if (r.kind === 'herb_patch_wild') {
    return { rx: 18, ry: 14 };
  }
  if (r.kind === 'tree' || r.kind === 'fruit_tree') {
    return { rx: 24, ry: 20 };
  }
  return { rx: 16, ry: 14 };
}

function getDecorObstacleRadii(prop: DecorProp): { radii: FootprintRadii; cost: number } | null {
  const s = prop.scale || 1;
  switch (prop.kind) {
    case 'rock':
    case 'coastal_rock':
      return { radii: { rx: 16 * s, ry: 13 * s }, cost: 1.5 };
    case 'alpine_boulder':
      return { radii: { rx: 22 * s, ry: 16 * s }, cost: 2.0 };
    case 'ruins_pillar':
      return { radii: { rx: 18 * s, ry: 13 * s }, cost: 2.2 };
    case 'frost_shrub':
      return { radii: { rx: 16 * s, ry: 12 * s }, cost: 1.4 };
    case 'swamp_reeds':
    case 'swamp_mushrooms':
      return { radii: { rx: 14 * s, ry: 10 * s }, cost: 1.0 };
    case 'swamp_mud':
    case 'ruins_flagstone':
      return { radii: { rx: 22 * s, ry: 14 * s }, cost: 0.5 };
    default:
      return null;
  }
}

/**
 * Verifica se a posição `(x, y)` com footprint `kind` sobrepõe qualquer objeto construído
 * já existente (fogueira, casas, canteiros de obra ou hortas), respeitando corredor mínimo de passagem.
 */
export function overlapsBuiltObjects(
  x: number,
  y: number,
  kind: BuiltFootprintKind,
  structures: Structure[],
  farmPlots: FarmPlot[]
): boolean {
  const fp = BUILT_FOOTPRINTS[kind];

  for (let i = 0; i < structures.length; i++) {
    const s = structures[i];
    const otherFp = BUILT_FOOTPRINTS[s.kind];
    if (
      ellipsesOverlap(
        x,
        y,
        fp.rx + WALKWAY_MARGIN_X,
        fp.ry + WALKWAY_MARGIN_Y,
        s.x,
        s.y,
        otherFp.rx,
        otherFp.ry
      )
    ) {
      return true;
    }
  }

  for (let i = 0; i < farmPlots.length; i++) {
    const plot = farmPlots[i];
    if (kind === 'farm_plot') {
      if (
        diamondsOverlap(
          x,
          y,
          FARM_DIAMOND_COLLISION_RX,
          FARM_DIAMOND_COLLISION_RY,
          plot.x,
          plot.y,
          FARM_DIAMOND_COLLISION_RX,
          FARM_DIAMOND_COLLISION_RY
        )
      ) {
        return true;
      }
    } else {
      const plotFp = BUILT_FOOTPRINTS.farm_plot;
      if (
        ellipsesOverlap(
          x,
          y,
          fp.rx + WALKWAY_MARGIN_X * 0.75,
          fp.ry + WALKWAY_MARGIN_Y * 0.75,
          plot.x,
          plot.y,
          plotFp.rx,
          plotFp.ry
        )
      ) {
        return true;
      }
    }
  }

  return false;
}

export interface NaturalObstacleReport {
  count: number;
  /** Pontuação de custo de limpeza (menor = mais barato de limpar, ex.: toco/pedra antes de frutífera) */
  costScore: number;
}

/**
 * Avalia todos os obstáculos naturais dentro do footprint pretendido:
 * árvores (adultas, caindo, tocos e mudas), árvores frutíferas, arbustos (cheios ou vazios)
 * e rochas pintadas (`rock` / `coastal_rock`).
 */
export function evaluateNaturalObstacles(
  x: number,
  y: number,
  kind: BuiltFootprintKind,
  resources: ResourceNode[],
  decor: DecorProp[]
): NaturalObstacleReport {
  const fp = BUILT_FOOTPRINTS[kind];
  let count = 0;
  let costScore = 0;

  for (let i = 0; i < resources.length; i++) {
    const r = resources[i];
    const rr = getResourceRadii(r);
    if (ellipsesOverlap(x, y, fp.rx, fp.ry, r.x, r.y, rr.rx, rr.ry)) {
      count++;
      if (r.kind === 'ore_vein_iron' || r.kind === 'ore_vein_arcane') {
        costScore += 20;
      } else if (r.kind === 'herb_patch_wild') {
        costScore += 3;
      } else if (r.kind === 'tree' && (r.treeStage === 'stump' || r.treeStage === 'sapling')) {
        costScore += 1;
      } else if (r.kind === 'berry_bush') {
        costScore += 2;
      } else if (r.kind === 'tree') {
        costScore += 3;
      } else {
        // Preserva frutíferas sempre que houver opção melhor
        costScore += 5;
      }
    }
  }

  for (let i = 0; i < decor.length; i++) {
    const prop = decor[i];
    const info = getDecorObstacleRadii(prop);
    if (!info) continue;
    if (ellipsesOverlap(x, y, fp.rx, fp.ry, prop.x, prop.y, info.radii.rx, info.radii.ry)) {
      count++;
      costScore += info.cost;
    }
  }

  return { count, costScore };
}

/**
 * Limpa obstáculos naturais (tocos, mudas, árvores, arbustos, frutíferas e rochas pintadas)
 * dentro da área de um lote recém-demarcado, soltando efeitos visuais e aproveitando madeira útil.
 */
export function clearNaturalObstaclesInFootprint(
  world: WorldState,
  x: number,
  y: number,
  kind: BuiltFootprintKind,
  village?: Village
): { removedResources: number; removedRocks: number; reclaimedWood: number } {
  const fp = BUILT_FOOTPRINTS[kind];
  const removedIds = new Set<string>();
  let removedResources = 0;
  let reclaimedWood = 0;

  for (let i = world.resources.length - 1; i >= 0; i--) {
    const r = world.resources[i];
    if (r.kind === 'ore_vein_iron' || r.kind === 'ore_vein_arcane') continue;
    const rr = getResourceRadii(r);
    if (!ellipsesOverlap(x, y, fp.rx, fp.ry, r.x, r.y, rr.rx, rr.ry)) continue;

    removedIds.add(r.id);
    world.resources.splice(i, 1);
    markResourceSpatialIndexDirty(world.resources);
    removedResources++;

    if (r.kind === 'tree') {
      const bonus = r.treeStage === 'adult' ? 2 : 1;
      reclaimedWood += bonus;
      pushVisualEffectCue(world, {
        kind: 'chop_chips',
        x: r.x,
        y: r.y - 12,
        color: '#8E623E',
      });
    } else if (r.kind === 'fruit_tree') {
      reclaimedWood += 1;
      pushVisualEffectCue(world, {
        kind: 'forage_leaves',
        x: r.x,
        y: r.y - 16,
        color: '#6C9444',
      });
    } else {
      pushVisualEffectCue(world, {
        kind: 'forage_leaves',
        x: r.x,
        y: r.y - 8,
        color: '#5C8742',
      });
    }
  }

  if (removedIds.size > 0) {
    // Libera qualquer habitante que estivesse indo coletar/cortar um obstáculo recém-limpo
    for (let i = 0; i < world.agents.length; i++) {
      const ag = world.agents[i];
      if (ag.targetId && removedIds.has(ag.targetId)) {
        ag.targetId = null;
        ag.targetPos = null;
      }
    }
  }

  let removedRocks = 0;
  for (let i = world.map.decor.length - 1; i >= 0; i--) {
    const prop = world.map.decor[i];
    const info = getDecorObstacleRadii(prop);
    if (!info) continue;
    if (!ellipsesOverlap(x, y, fp.rx, fp.ry, prop.x, prop.y, info.radii.rx, info.radii.ry)) {
      continue;
    }

    world.map.decor.splice(i, 1);
    removedRocks++;
    pushVisualEffectCue(world, {
      kind:
        prop.kind === 'rock' ||
        prop.kind === 'coastal_rock' ||
        prop.kind === 'ruins_pillar' ||
        prop.kind === 'alpine_boulder' ||
        prop.kind === 'ruins_flagstone'
          ? 'build_dust'
          : 'forage_leaves',
      x: prop.x,
      y: prop.y - 4,
    });
  }

  if (reclaimedWood > 0 && village) {
    village.wood += reclaimedWood;
    recordLedgerFlow('wood', 'created', 'external', 'village_stock', reclaimedWood, 'clear_obstacle_reclaim', {
      villageId: village.id,
    });
  }

  return { removedResources, removedRocks, reclaimedWood };
}

/**
 * Impede que um toco ou muda volte a crescer dentro de qualquer estrutura ou horta já construída.
 */
export function isBlockedForTreeRegrowth(
  x: number,
  y: number,
  structures: Structure[],
  farmPlots: FarmPlot[]
): boolean {
  const treeRx = 24;
  const treeRy = 20;

  for (let i = 0; i < structures.length; i++) {
    const s = structures[i];
    const fp = BUILT_FOOTPRINTS[s.kind];
    if (ellipsesOverlap(x, y, treeRx, treeRy, s.x, s.y, fp.rx, fp.ry)) {
      return true;
    }
  }

  const plotFp = BUILT_FOOTPRINTS.farm_plot;
  for (let i = 0; i < farmPlots.length; i++) {
    const plot = farmPlots[i];
    if (ellipsesOverlap(x, y, treeRx, treeRy, plot.x, plot.y, plotFp.rx, plotFp.ry)) {
      return true;
    }
  }

  return false;
}

/**
 * Raios circulares canônicos de ocupação (footprint) usados para evitar sobreposição
 * visual entre estruturas, recursos e adereços na geração e validação do mapa.
 */
export const STRUCTURE_FOOTPRINT_RADIUS: Record<BuiltFootprintKind, number> = {
  campfire: 46,
  house: 58,
  water_well: 30,
  market_stall: 42,
  blacksmith_forge: 48,
  adventurer_guild: 56,
  herbalist_hut: 42,
  watchtower_wood: 34,
  outpost_shelter: 40,
  memorial_gravestone: 16,
  memorial_family_tomb: 22,
  clan_banner: 18,
  farm_plot: 38,
  goblin_tent: 40,
  goblin_banner: 24,
  goblin_totem: 26,
  goblin_cage: 30,
  bandit_tent: 40,
  faith_shrine: 42,
};

export function getStructureFootprintRadius(kind: BuiltFootprintKind): number {
  return STRUCTURE_FOOTPRINT_RADIUS[kind] ?? 32;
}

export function getResourceFootprintRadius(
  r: Pick<ResourceNode, 'kind' | 'treeStage' | 'scale'>
): number {
  const s = r.scale || 1;
  if (r.kind === 'ore_vein_iron' || r.kind === 'ore_vein_arcane') return 22 * s;
  if (r.kind === 'herb_patch_wild') return 12 * s;
  if (r.kind === 'berry_bush') return 14 * s;
  if (r.kind === 'tree' || r.kind === 'fruit_tree') {
    if (r.treeStage === 'stump') return 10 * s;
    if (r.treeStage === 'sapling') return 10 * s;
    return 18 * s;
  }
  return 12 * s;
}

export function getDecorFootprintRadius(
  prop: Pick<DecorProp, 'kind' | 'scale'>
): number {
  const s = prop.scale || 1;
  switch (prop.kind) {
    case 'rock':
    case 'coastal_rock':
      return 18 * s;
    case 'alpine_boulder':
      return 24 * s;
    case 'ruins_pillar':
      return 18 * s;
    case 'frost_shrub':
      return 14 * s;
    case 'swamp_reeds':
    case 'swamp_mushrooms':
      return 12 * s;
    case 'swamp_mud':
    case 'ruins_flagstone':
      return 20 * s;
    case 'reed':
      return 8 * s;
    case 'mushroom':
      return 6 * s;
    case 'flower':
    case 'tuft':
    default:
      return 7 * s;
  }
}

export function circlesOverlap(
  ax: number,
  ay: number,
  ar: number,
  bx: number,
  by: number,
  br: number
): boolean {
  const sum = ar + br;
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy < sum * sum;
}

export function isPointInsideHill(
  x: number,
  y: number,
  hills: HillOutcrop[] | undefined,
  margin = 0
): boolean {
  if (!hills || hills.length === 0) return false;
  for (let i = 0; i < hills.length; i++) {
    const h = hills[i];
    const rx = Math.max(1, h.rx + margin);
    const ry = Math.max(1, h.ry + margin);
    const dx = x - h.x;
    const dy = y - h.y;
    if ((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1) {
      return true;
    }
  }
  return false;
}

export function getSolidCollisionRadiusForStructure(
  s: Pick<Structure, 'kind' | 'complete'>
): number {
  let base = 0;
  switch (s.kind) {
    case 'campfire':
      return 0; // Fogueira usa CAMPFIRE_EXCLUSION_RX/RY elíptico dedicado
    case 'house':
      base = 22;
      break;
    case 'adventurer_guild':
      base = 24;
      break;
    case 'blacksmith_forge':
      base = 20;
      break;
    case 'market_stall':
    case 'herbalist_hut':
    case 'outpost_shelter':
    case 'goblin_tent':
    case 'bandit_tent':
      base = 19;
      break;
    case 'watchtower_wood':
    case 'goblin_cage':
      base = 17;
      break;
    case 'water_well':
      base = 15;
      break;
    case 'memorial_family_tomb':
      base = 12;
      break;
    case 'memorial_gravestone':
    case 'clan_banner':
    case 'goblin_banner':
    case 'goblin_totem':
      base = 8;
      break;
    default:
      base = 0;
      break;
  }
  return s.complete ? base : Math.round(base * 0.65);
}

export function getSolidCollisionRadiusForResource(
  r: Pick<ResourceNode, 'kind' | 'treeStage' | 'scale'>
): number {
  const s = r.scale || 1;
  if (r.kind === 'ore_vein_iron' || r.kind === 'ore_vein_arcane') {
    return 13 * s;
  }
  if (
    (r.kind === 'tree' || r.kind === 'fruit_tree') &&
    r.treeStage !== 'stump' &&
    r.treeStage !== 'sapling'
  ) {
    return 8 * s;
  }
  return 0;
}

export const RESOURCE_SPATIAL_CELL_SIZE = 128;

export interface ResourceSpatialIndex {
  length: number;
  dirty: boolean;
  maxSolidRadius: number;
  solidIndices: number[];
  solidRadii: number[];
  buckets: Map<number, number[]>;
}

const resourceSpatialIndexMap = new WeakMap<ResourceNode[], ResourceSpatialIndex>();
// Buffers reutilizáveis para zero alocações no loop quente de movimento/colisão
const candidatePosBuf: number[] = [];

function getResourceCellKey(cx: number, cy: number): number {
  return (cx + 512) * 2048 + (cy + 512);
}

/**
 * v0.41.2d: Marca o índice espacial de recursos como sujo (O(1)).
 * Deve ser chamado em mutações de `world.resources` (push/splice/treeStage).
 */
export function markResourceSpatialIndexDirty(resources: ResourceNode[]): void {
  const existing = resourceSpatialIndexMap.get(resources);
  if (existing) {
    existing.dirty = true;
  }
}

function rebuildResourceSpatialIndex(
  resources: ResourceNode[],
  target?: ResourceSpatialIndex
): ResourceSpatialIndex {
  const idx: ResourceSpatialIndex = target ?? {
    length: 0,
    dirty: false,
    maxSolidRadius: 0,
    solidIndices: [],
    solidRadii: [],
    buckets: new Map<number, number[]>(),
  };

  idx.solidIndices.length = 0;
  idx.solidRadii.length = 0;
  idx.buckets.clear();
  idx.maxSolidRadius = 0;
  idx.length = resources.length;
  idx.dirty = false;

  for (let i = 0; i < resources.length; i++) {
    const r = resources[i];
    const solidR = getSolidCollisionRadiusForResource(r);
    if (solidR <= 0) continue;

    const solidPos = idx.solidIndices.length;
    idx.solidIndices.push(i);
    idx.solidRadii.push(solidR);
    if (solidR > idx.maxSolidRadius) {
      idx.maxSolidRadius = solidR;
    }

    const cx = Math.floor(r.x / RESOURCE_SPATIAL_CELL_SIZE);
    const cy = Math.floor(r.y / RESOURCE_SPATIAL_CELL_SIZE);
    const key = getResourceCellKey(cx, cy);
    let bucket = idx.buckets.get(key);
    if (!bucket) {
      bucket = [];
      idx.buckets.set(key, bucket);
    }
    bucket.push(solidPos);
  }

  resourceSpatialIndexMap.set(resources, idx);
  return idx;
}

/**
 * Obtém o índice espacial e cache de raios de recursos sólidos para `resources`.
 * Reconstrói automaticamente se a referência mudar, se `length` divergir ou se `dirty` for true.
 */
export function getResourceSpatialIndex(resources: ResourceNode[]): ResourceSpatialIndex {
  const existing = resourceSpatialIndexMap.get(resources);
  if (!existing) {
    return rebuildResourceSpatialIndex(resources);
  }
  if (existing.dirty || existing.length !== resources.length) {
    return rebuildResourceSpatialIndex(resources, existing);
  }
  return existing;
}

function fillCandidatePositions(
  index: ResourceSpatialIndex,
  minCx: number,
  maxCx: number,
  minCy: number,
  maxCy: number,
  outBuf: number[]
): void {
  outBuf.length = 0;
  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cy = minCy; cy <= maxCy; cy++) {
      const bucket = index.buckets.get(getResourceCellKey(cx, cy));
      if (!bucket) continue;
      for (let b = 0; b < bucket.length; b++) {
        outBuf.push(bucket[b]);
      }
    }
  }
  // Insertion sort in-place para manter a ordem estrita crescente de índice original
  const n = outBuf.length;
  for (let i = 1; i < n; i++) {
    const val = outBuf[i];
    let j = i - 1;
    while (j >= 0 && outBuf[j] > val) {
      outBuf[j + 1] = outBuf[j];
      j--;
    }
    outBuf[j + 1] = val;
  }
}

/**
 * Checa se `(x, y)` colide com algum recurso sólido usando o índice espacial (zero alocações).
 */
export function hasBlockingSolidResourceAt(
  resources: ResourceNode[],
  x: number,
  y: number,
  entityRadius: number
): boolean {
  if (resources.length === 0) return false;
  const index = getResourceSpatialIndex(resources);
  if (index.solidIndices.length === 0) return false;
  const reach = index.maxSolidRadius + entityRadius;
  const minCx = Math.floor((x - reach) / RESOURCE_SPATIAL_CELL_SIZE);
  const maxCx = Math.floor((x + reach) / RESOURCE_SPATIAL_CELL_SIZE);
  const minCy = Math.floor((y - reach) / RESOURCE_SPATIAL_CELL_SIZE);
  const maxCy = Math.floor((y + reach) / RESOURCE_SPATIAL_CELL_SIZE);
  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cy = minCy; cy <= maxCy; cy++) {
      const bucket = index.buckets.get(getResourceCellKey(cx, cy));
      if (!bucket) continue;
      for (let b = 0; b < bucket.length; b++) {
        const solidPos = bucket[b];
        const res = resources[index.solidIndices[solidPos]];
        const minDist = index.solidRadii[solidPos] + entityRadius;
        const dx = x - res.x;
        const dy = y - res.y;
        if (dx * dx + dy * dy < minDist * minDist) return true;
      }
    }
  }
  return false;
}

export function getSolidCollisionRadiusForDecor(
  d: Pick<DecorProp, 'kind' | 'scale'>
): number {
  const s = d.scale || 1;
  switch (d.kind) {
    case 'rock':
    case 'coastal_rock':
      return 11 * s;
    case 'alpine_boulder':
      return 15 * s;
    case 'ruins_pillar':
      return 11 * s;
    default:
      return 0;
  }
}

export function resolveSolidObstacleSlide(
  curX: number,
  curY: number,
  nextX: number,
  nextY: number,
  targetX: number,
  targetY: number,
  step: number,
  entityRadius: number,
  world: Pick<WorldState, 'structures' | 'resources' | 'map'> & {
    lostGodStatues?: WorldState['lostGodStatues'];
  },
  exemptStructureId?: string | null
): { x: number; y: number; slid: boolean } {
  let outX = nextX;
  let outY = nextY;
  let slid = false;

  const moveDx = nextX - curX;
  const moveDy = nextY - curY;
  const moveLen = Math.hypot(moveDx, moveDy) || 1;
  const dirX = moveDx / moveLen;
  const dirY = moveDy / moveLen;

  const testObstacle = (ox: number, oy: number, solidR: number, exemptR: number) => {
    if (solidR <= 0) return;
    if (Math.hypot(targetX - ox, targetY - oy) <= exemptR) return;

    const minDist = solidR + entityRadius;
    const dx = outX - ox;
    const dy = outY - oy;
    const dist = Math.hypot(dx, dy);
    if (dist >= minDist) return;

    slid = true;
    const curDx = curX - ox;
    const curDy = curY - oy;
    const curDist = Math.hypot(curDx, curDy);
    const nx = dist > 0.001 ? dx / dist : curDist > 0.001 ? curDx / curDist : -dirX;
    const ny = dist > 0.001 ? dy / dist : curDist > 0.001 ? curDy / curDist : -dirY;

    // Deslizamento tangencial ao redor do círculo sólido escolhendo o lado mais alinhado ao movimento
    const t1x = -ny;
    const t1y = nx;
    const t2x = ny;
    const t2y = -nx;
    const useT1 = t1x * dirX + t1y * dirY >= t2x * dirX + t2y * dirY;
    const tx = useT1 ? t1x : t2x;
    const ty = useT1 ? t1y : t2y;

    const candX = curX + tx * Math.max(step, minDist - curDist + 1);
    const candY = curY + ty * Math.max(step, minDist - curDist + 1);
    const candDx = candX - ox;
    const candDy = candY - oy;
    const candDist = Math.hypot(candDx, candDy);

    if (candDist >= minDist) {
      outX = candX;
      outY = candY;
    } else if (candDist > 0.001) {
      outX = ox + (candDx / candDist) * (minDist + 0.5);
      outY = oy + (candDy / candDist) * (minDist + 0.5);
    } else {
      outX = ox + nx * (minDist + 0.5);
      outY = oy + ny * (minDist + 0.5);
    }
  };

  const { structures, resources, map } = world;
  for (let i = 0; i < structures.length; i++) {
    const s = structures[i];
    if (exemptStructureId && s.id === exemptStructureId) continue;
    const solidR = getSolidCollisionRadiusForStructure(s);
    if (solidR <= 0) continue;
    // Rápida rejeição por distância antes do cálculo completo
    const coreY = s.y - 4;
    if (Math.abs(outX - s.x) > solidR + entityRadius + 48 || Math.abs(outY - coreY) > solidR + entityRadius + 48) {
      continue;
    }
    testObstacle(s.x, coreY, solidR, solidR + 42);
  }

  if (resources.length > 0) {
    const resIndex = getResourceSpatialIndex(resources);
    if (resIndex.solidIndices.length > 0) {
      const baseReach = resIndex.maxSolidRadius + entityRadius + 32;
      const initialPad = baseReach + Math.max(step, 32);
      let minCx = Math.floor((outX - initialPad) / RESOURCE_SPATIAL_CELL_SIZE);
      let maxCx = Math.floor((outX + initialPad) / RESOURCE_SPATIAL_CELL_SIZE);
      let minCy = Math.floor((outY - initialPad) / RESOURCE_SPATIAL_CELL_SIZE);
      let maxCy = Math.floor((outY + initialPad) / RESOURCE_SPATIAL_CELL_SIZE);

      fillCandidatePositions(resIndex, minCx, maxCx, minCy, maxCy, candidatePosBuf);

      let k = 0;
      while (k < candidatePosBuf.length) {
        const solidPos = candidatePosBuf[k];
        const r = resources[resIndex.solidIndices[solidPos]];
        const solidR = resIndex.solidRadii[solidPos];
        k++;

        if (
          Math.abs(outX - r.x) > solidR + entityRadius + 32 ||
          Math.abs(outY - r.y) > solidR + entityRadius + 32
        ) {
          continue;
        }
        const prevSlid = slid;
        const prevX = outX;
        const prevY = outY;
        testObstacle(r.x, r.y, solidR, solidR + 28);

        // Em deslizamento em cadeia dentro de agrupamentos densos, reconsulta apenas se
        // o novo (outX, outY) +/- baseReach ultrapassar a janela de células já coletada.
        if (slid && (!prevSlid || outX !== prevX || outY !== prevY)) {
          const reqMinCx = Math.floor((outX - baseReach) / RESOURCE_SPATIAL_CELL_SIZE);
          const reqMaxCx = Math.floor((outX + baseReach) / RESOURCE_SPATIAL_CELL_SIZE);
          const reqMinCy = Math.floor((outY - baseReach) / RESOURCE_SPATIAL_CELL_SIZE);
          const reqMaxCy = Math.floor((outY + baseReach) / RESOURCE_SPATIAL_CELL_SIZE);
          if (
            reqMinCx < minCx ||
            reqMaxCx > maxCx ||
            reqMinCy < minCy ||
            reqMaxCy > maxCy
          ) {
            minCx = Math.min(minCx, Math.floor((outX - initialPad) / RESOURCE_SPATIAL_CELL_SIZE));
            maxCx = Math.max(maxCx, Math.floor((outX + initialPad) / RESOURCE_SPATIAL_CELL_SIZE));
            minCy = Math.min(minCy, Math.floor((outY - initialPad) / RESOURCE_SPATIAL_CELL_SIZE));
            maxCy = Math.max(maxCy, Math.floor((outY + initialPad) / RESOURCE_SPATIAL_CELL_SIZE));
            fillCandidatePositions(resIndex, minCx, maxCx, minCy, maxCy, candidatePosBuf);
            let nextK = 0;
            while (nextK < candidatePosBuf.length && candidatePosBuf[nextK] <= solidPos) {
              nextK++;
            }
            k = nextK;
          }
        }
      }
    }
  }

  const decor = map.decor;
  for (let i = 0; i < decor.length; i++) {
    const d = decor[i];
    const solidR = getSolidCollisionRadiusForDecor(d);
    if (solidR <= 0) continue;
    if (Math.abs(outX - d.x) > solidR + entityRadius + 32 || Math.abs(outY - d.y) > solidR + entityRadius + 32) {
      continue;
    }
    testObstacle(d.x, d.y, solidR, solidR + 22);
  }

  const statues = world.lostGodStatues ?? [];
  for (let i = 0; i < statues.length; i++) {
    const st = statues[i];
    const solidR = 20;
    if (
      Math.abs(outX - st.x) > solidR + entityRadius + 44 ||
      Math.abs(outY - st.y) > solidR + entityRadius + 44
    ) {
      continue;
    }
    testObstacle(st.x, st.y, solidR, 44);
  }

  return { x: outX, y: outY, slid };
}
