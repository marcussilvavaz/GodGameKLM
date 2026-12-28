import {
  CHUNK_HEIGHT,
  CHUNK_WIDTH,
  getMapGridDims,
  type Agent,
  type AgentAppearance,
  type AgentGender,
  type Animal,
  type CameraState,
  type Clan,
  type CombatOutcomeKind,
  type CombatTextCue,
  type DecorProp,
  type DungeonSite,
  type InterVillageCaravan,
  type LootPouch,
  type LostGodStatue,
  type MerchantCaravanState,
  type Monster,
  type ResourceNode,
  type Season,
  type SelectionTarget,
  type Structure,
  type VillagePet,
  type VisualEffectCue,
  type WorldState,
} from '../types/world';
import { isNemesisHidden } from '../simulation/nemesis';
import { drawNemesisWorldOverlays } from './nemesisVisuals';
import {
  clearCorpses,
  getBloodColorForEntity,
  registerCorpse,
  removeCorpse,
  renderCorpses,
  updateCorpses,
} from './corpseManager';
import {
  clearTerritorialBorderCache,
  createTerrainCache,
  drawTerrain,
  type TerrainCache,
  type WaterRippleAnchor,
} from './drawTerrain';
import {
  computeFarmBlockLayouts,
  drawBiomeDecorProp,
  drawCampTent,
  drawFarmBlockFenceLayer,
  drawFarmBlockSoilAndCrops,
  drawGroundBiomeDecal,
  drawHouseBackyardProp,
  drawInterVillageCaravan,
  drawLootPouch,
  drawLostGodStatue,
  drawMerchantCaravan,
  drawPaintedRock,
  drawResourceNode,
  drawStructure,
  drawVillageProp,
  drawWarmRadialGlow,
  drawWaterWheelProp,
  isFarmBlockInView,
  resolveHouseBackyardPosition,
  type FarmBlockLayout,
  type VillagePropKind,
} from './drawStructures';
import { clearTintCache } from './spriteTintCache';
import { getVillageRealmIdentity } from './realmIdentity';
import { drawAgent, drawAgentSpeechOverlays, drawAnimal } from './drawAgents';
import { drawDungeonSite, drawMonster } from './drawMonsters';
import { isSacredProphet } from '../simulation/lostGod';
import { drawPetQuadrupedRig } from './quadrupedRig';
import { drawVillagerRig } from './villagerRig';
import { base64ToUint8Array, isWorldPointExplored } from '../simulation/fogOfWar';
import { getActiveVillageRite } from '../simulation/lifeMilestones';
import {
  getActiveInterVillageVisit,
  getActivePeacefulVisitor,
  getPetRuntimeState,
  type InterVillageVisitState,
  type PeacefulVisitorState,
} from '../simulation/valleyLife';
import { isPointInWater, sampleRiverAtT } from '../simulation/mapGenerator';
import { resetPaperDollVisualCaches, type AgentBodyLanguageContext } from './paperDoll';
import {
  createAmbientLifeState,
  drawAmbientLife,
  updateAmbientLife,
  type AmbientLifeState,
} from './ambientLife';
import {
  createFootstepDustPool,
  createSurfaceVfxPool,
  drawSurfaceSkillTag,
  drawSurfaceVfxPool,
  emitFootstepDustOrSplash,
  getEntityVisualRecoil,
  resetFootstepDustPool,
  resetSurfaceVfxPool,
  spawnSurfaceVfx,
  stepAndDrawFootstepDust,
  stepSurfaceVfxPool,
  type FootstepDustPoolState,
  type SurfaceSkillTagSlot,
  type SurfaceVfxPoolState,
} from './surfaceCombatVfx';

export const MIN_ZOOM = 0.44;
export const MAX_ZOOM = 3.4;
export const DEFAULT_DESKTOP_ZOOM = 2.15;
export const DEFAULT_MOBILE_ZOOM = 1.78;
export const FOLLOW_CLOSEUP_ZOOM = 2.55;
export const SPEECH_TEXT_MIN_ZOOM = 1.25;

/**
 * Seleciona até 2 habitantes simultâneos para exibir balões de fala em texto:
 * - Ordenação estrita por categoria (faixa), depois pontuação dentro da mesma faixa:
 *   - Faixa 3 (máxima): falas urgentes/de crise (`priority >= 6`) e gritos de cativo.
 *   - Faixa 1: falas comuns (incluindo o habitante selecionado, mesmo perto da fogueira).
 * - Com zoom >= 1.25 (ou >= 0.72 para selecionado, cativos e falas urgentes priority >= 6),
 *   preenche até 2 balões respeitando o teto global.
 */
export function selectActiveTextSpeechIds(
  world: WorldState,
  camera: Pick<CameraState, 'x' | 'y' | 'zoom'>,
  selection: SelectionTarget,
  bounds?: { left: number; right: number; top: number; bottom: number },
  outSet?: Set<string>,
  candidatesScratch?: Array<{ id: string; score: number }>
): Set<string> {
  const result = outSet ?? new Set<string>();
  result.clear();
  let campfire: Structure | undefined;
  for (let i = 0; i < world.structures.length; i++) {
    if (world.structures[i].kind === 'campfire') {
      campfire = world.structures[i];
      break;
    }
  }

  const isInBounds = (ag: Agent) =>
    !bounds ||
    (ag.x >= bounds.left && ag.x <= bounds.right && ag.y >= bounds.top && ag.y <= bounds.bottom);
  const selectedId = selection?.type === 'agent' ? selection.id : null;

  const candidates = candidatesScratch ?? [];
  candidates.length = 0;
  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    if (
      !ag.alive ||
      ag.isInsideHouse ||
      ag.activeCamp ||
      ag.inDungeonId ||
      !ag.speech ||
      ag.speech.timer <= 0
    ) {
      continue;
    }
    const isSelected = ag.id === selectedId;
    const isUrgent = ag.speech.priority >= 6;
    const isCaptive = ag.action === 'captive';
    if (!isSelected && camera.zoom < 0.72) continue;
    if (!isSelected && camera.zoom < SPEECH_TEXT_MIN_ZOOM && !isCaptive && !isUrgent) {
      continue;
    }
    if (!isInBounds(ag)) continue;

    let nearFire = 0;
    if (campfire) {
      const fdx = ag.x - campfire.x;
      const fdy = ag.y - campfire.y;
      if (fdx * fdx + fdy * fdy < 140 * 140) nearFire = 180;
    }
    const tier = isCaptive || isUrgent ? 3 : 1;
    const isCaptiveCry = isCaptive ? 260 : 0;
    const selectedBonus = isSelected ? 120 : 0;
    const isSocializing = ag.action === 'socializing' ? 95 : 0;
    const cdx = ag.x - camera.x;
    const cdy = ag.y - camera.y;
    const distPenalty = Math.min(200, Math.sqrt(cdx * cdx + cdy * cdy) * 0.08);
    // Faixa estrita via deslocamento amplo para manter compatibilidade com candidatesScratch existente
    const intraScore =
      isCaptiveCry +
      nearFire +
      selectedBonus +
      isSocializing +
      ag.speech.priority * 20 -
      distPenalty;
    candidates.push({ id: ag.id, score: tier * 10000 + intraScore });
  }

  if (candidates.length > 1) {
    candidates.sort((a, b) => b.score - a.score);
  }
  for (let i = 0; i < candidates.length && result.size < 2; i++) {
    result.add(candidates[i].id);
  }

  return result;
}

/**
 * Seletor unificado (v0.40.5 / v0.40.5b) que faz falas (`agent.speech`) e etiquetas de habilidade
 * da superfície (`skillTags`) competirem dentro do MESMO teto global de 2 elementos simultâneos,
 * com **ordenação estrita por categoria** antes da pontuação interna:
 * - Faixa 3 (máxima): falas urgentes/de crise (`priority >= 6`) e gritos de cativo.
 * - Faixa 2 (intermediária): etiquetas curtas de habilidade (`skillTags`).
 * - Faixa 1 (base): falas comuns (incluindo agente selecionado, mesmo perto da fogueira).
 * Se 2 falas urgentes ocuparem os 2 slots, a etiqueta excedente é omitida mantendo o VFX.
 */
export function selectActiveSurfaceBubbles(
  world: WorldState,
  camera: Pick<CameraState, 'x' | 'y' | 'zoom'>,
  selection: SelectionTarget,
  skillTags: readonly SurfaceSkillTagSlot[],
  bounds?: { left: number; right: number; top: number; bottom: number },
  outSpeechIds?: Set<string>,
  outSkillTagIndices?: number[]
): { speechIds: Set<string>; skillTagIndices: number[] } {
  const speechIds = outSpeechIds ?? new Set<string>();
  speechIds.clear();
  const skillTagIndices = outSkillTagIndices ?? [];
  skillTagIndices.length = 0;

  let campfire: Structure | undefined;
  for (let i = 0; i < world.structures.length; i++) {
    if (world.structures[i].kind === 'campfire') {
      campfire = world.structures[i];
      break;
    }
  }

  const isInBounds = (x: number, y: number) =>
    !bounds || (x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom);
  const selectedId = selection?.type === 'agent' ? selection.id : null;

  const combined: Array<{
    kind: 'speech' | 'skill';
    id: string;
    tagIdx: number;
    tier: 1 | 2 | 3;
    score: number;
  }> = [];

  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    if (
      !ag.alive ||
      ag.isInsideHouse ||
      ag.activeCamp ||
      ag.inDungeonId ||
      !ag.speech ||
      ag.speech.timer <= 0
    ) {
      continue;
    }
    const isSelected = ag.id === selectedId;
    const isUrgent = ag.speech.priority >= 6;
    const isCaptive = ag.action === 'captive';
    if (!isSelected && camera.zoom < 0.72) continue;
    if (!isSelected && camera.zoom < SPEECH_TEXT_MIN_ZOOM && !isCaptive && !isUrgent) {
      continue;
    }
    if (!isInBounds(ag.x, ag.y)) continue;

    let nearFire = 0;
    if (campfire) {
      const fdx = ag.x - campfire.x;
      const fdy = ag.y - campfire.y;
      if (fdx * fdx + fdy * fdy < 140 * 140) nearFire = 180;
    }
    const tier: 1 | 3 = isCaptive || isUrgent ? 3 : 1;
    const isCaptiveCry = isCaptive ? 260 : 0;
    const selectedBonus = isSelected ? 120 : 0;
    const isSocializing = ag.action === 'socializing' ? 95 : 0;
    const cdx = ag.x - camera.x;
    const cdy = ag.y - camera.y;
    const distPenalty = Math.min(200, Math.sqrt(cdx * cdx + cdy * cdy) * 0.08);
    const score =
      isCaptiveCry +
      nearFire +
      selectedBonus +
      isSocializing +
      ag.speech.priority * 20 -
      distPenalty;
    combined.push({ kind: 'speech', id: ag.id, tagIdx: -1, tier, score });
  }

  for (let i = 0; i < skillTags.length; i++) {
    const tag = skillTags[i];
    if (!tag.active || !tag.label) continue;
    if (camera.zoom < 0.65) continue;
    if (!isInBounds(tag.x, tag.y)) continue;
    const cdx = tag.x - camera.x;
    const cdy = tag.y - camera.y;
    const distPenalty = Math.min(200, Math.sqrt(cdx * cdx + cdy * cdy) * 0.08);
    const score = -distPenalty - tag.age * 4;
    combined.push({ kind: 'skill', id: '', tagIdx: i, tier: 2, score });
  }

  if (combined.length > 1) {
    combined.sort((a, b) => (b.tier !== a.tier ? b.tier - a.tier : b.score - a.score));
  }
  const maxTotal = 2;
  let count = 0;
  for (let i = 0; i < combined.length && count < maxTotal; i++) {
    const item = combined[i];
    if (item.kind === 'speech') {
      speechIds.add(item.id);
    } else {
      skillTagIndices.push(item.tagIdx);
    }
    count++;
  }

  return { speechIds, skillTagIndices };
}

let cachedSoftwareRenderer: boolean | null = null;

export function isSoftwareRenderer(): boolean {
  if (cachedSoftwareRenderer !== null) return cachedSoftwareRenderer;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl') || probe.getContext('experimental-webgl');
    if (!gl) {
      cachedSoftwareRenderer = true;
      return true;
    }
    const ext = (gl as WebGLRenderingContext).getExtension('WEBGL_debug_renderer_info');
    const renderer = ext
      ? String((gl as WebGLRenderingContext).getParameter(ext.UNMASKED_RENDERER_WEBGL))
      : '';
    cachedSoftwareRenderer = /swiftshader|llvmpipe|software|mesa/i.test(renderer);
  } catch {
    cachedSoftwareRenderer = false;
  }
  return cachedSoftwareRenderer;
}

interface AmbientParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
}

interface WorldEffectParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  life: number;
  maxLife: number;
  size: number;
  rot: number;
  vrot: number;
  color: string;
  shape: 'leaf' | 'chip' | 'dust' | 'sparkle' | 'ripple' | 'heart';
}

interface FlyingArrowProjectile {
  kind: 'arrow' | 'magic_bolt';
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  life: number;
  maxLife: number;
  color?: string;
}

interface FloatingCombatText {
  id: number;
  x: number;
  y: number;
  text: string;
  outcome: CombatOutcomeKind;
  life: number;
  maxLife: number;
}

type RenderEntry =
  | { sortY: number; kind: 'structure'; item: Structure }
  | { sortY: number; kind: 'lost_god_statue'; item: LostGodStatue }
  | { sortY: number; kind: 'dungeon'; item: DungeonSite }
  | { sortY: number; kind: 'resource'; item: ResourceNode }
  | { sortY: number; kind: 'rock'; item: DecorProp }
  | { sortY: number; kind: 'biome_prop'; item: DecorProp }
  | { sortY: number; kind: 'animal'; item: Animal }
  | { sortY: number; kind: 'monster'; item: Monster }
  | { sortY: number; kind: 'loot_pouch'; item: LootPouch }
  | { sortY: number; kind: 'caravan'; item: MerchantCaravanState }
  | { sortY: number; kind: 'inter_village_caravan'; item: InterVillageCaravan }
  | { sortY: number; kind: 'peaceful_visitor'; item: PeacefulVisitorState }
  | { sortY: number; kind: 'inter_village_visit'; item: InterVillageVisitState }
  | { sortY: number; kind: 'village_pet'; item: VillagePet }
  | { sortY: number; kind: 'village_prop'; item: CachedVillageProp }
  | { sortY: number; kind: 'farm_fence_front'; item: FarmBlockLayout }
  | {
      sortY: number;
      kind: 'house_backyard';
      item: { x: number; y: number; kind: 'coop' | 'garden' | 'apiary' };
    }
  | { sortY: number; kind: 'camp_tent'; item: Agent }
  | { sortY: number; kind: 'agent'; item: Agent };

export interface CachedVillageProp {
  kind: 'water_wheel' | VillagePropKind;
  x: number;
  y: number;
  sortY: number;
  flipX: boolean;
  rippleScale?: number;
}

export interface WorldRenderer {
  terrainCache: TerrainCache;
  particles: AmbientParticle[];
  effectParticles: WorldEffectParticle[];
  projectiles: FlyingArrowProjectile[];
  floatingCombatTexts: FloatingCombatText[];
  renderList: RenderEntry[];
  sleepingByHouse: Map<string, number>;
  clanById: Map<string, Clan>;
  speechAgents: Agent[];
  visibleFarmPlots: WorldState['farmPlots'];
  activeSpeechIds: Set<string>;
  protagonistSet: Set<string>;
  decorCacheSource?: DecorProp[];
  decorCacheMapRef?: WorldState['map'];
  decorCacheSeed?: number;
  decorCacheLength?: number;
  decorCacheCols: number;
  decorCacheRows: number;
  decorGroundDecals: DecorProp[];
  decorSortedProps: DecorProp[];
  decorReeds: DecorProp[];
  decorGroundDecalsByChunk: DecorProp[][];
  decorSortedPropsByChunk: DecorProp[][];
  decorReedsByChunk: DecorProp[][];
  visibleReedsScratch: DecorProp[];
  resourcesCacheSource?: ResourceNode[];
  resourcesCacheMapRef?: WorldState['map'];
  resourcesCacheSeed?: number;
  resourcesCacheLength?: number;
  resourcesCacheCols: number;
  resourcesCacheRows: number;
  resourcesByChunk: ResourceNode[][];
  animTime: number;
  ambientLife: AmbientLifeState;
  surfaceVfxPool: SurfaceVfxPoolState;
  footstepDustPool: FootstepDustPoolState;
  bodyLanguageScratch: AgentBodyLanguageContext;
  fogCanvas?: HTMLCanvasElement;
  fogImageData?: ImageData;
  fogPixels32?: Uint32Array;
  fogExploredKey?: string;
  fogBytesCacheKey?: string;
  fogBytesCache?: Uint8Array;
  lastWorldSeed?: number;
  warmthAnchorsScratch: Array<{ x: number; y: number }>;
  threatAnchorsScratch: Array<{ x: number; y: number }>;
  speechCandidatesScratch: Array<{ id: string; score: number }>;
  renderedCageIds: Set<string>;
  captiveByCageId: Map<string, Agent>;
  villageById: Map<string, WorldState['villages'][number]>;
  villagePropsCacheSig: string;
  villagePropsCached: CachedVillageProp[];
  farmBlocksCacheSource?: WorldState['farmPlots'];
  farmBlocksCacheSnapshot: Array<{ id: string; villageId: string; x: number; y: number }>;
  farmBlocksCached: FarmBlockLayout[];
  visibleFarmBlocksScratch: FarmBlockLayout[];
  waterRippleAnchorsScratch: WaterRippleAnchor[];
  viewBoundsScratch: { left: number; right: number; top: number; bottom: number };
  livingEntitySnapshot: Map<
    string,
    {
      x: number;
      y: number;
      kind: 'human' | 'goblin' | 'monster' | 'animal';
      subKind?: string;
      race?: Agent['race'];
      gender?: AgentGender;
      appearance?: AgentAppearance;
      clanColor?: string;
      inDungeonId?: string | null;
      facing: 1 | -1;
    }
  >;
  livingEntityNext: WorldRenderer['livingEntitySnapshot'];
}

export function createWorldRenderer(): WorldRenderer {
  const particles: AmbientParticle[] = Array.from({ length: 42 }, (_, i) => ({
    x: (i * 197) % 2400,
    y: (i * 131) % 1600,
    vx: 10 + (i % 5) * 4,
    vy: 6 + (i % 4) * 3,
    size: 2.2 + (i % 3) * 1.1,
    phase: i * 0.7,
  }));

  return {
    terrainCache: createTerrainCache(),
    particles,
    effectParticles: [],
    projectiles: [],
    floatingCombatTexts: [],
    renderList: [],
    sleepingByHouse: new Map(),
    clanById: new Map(),
    speechAgents: [],
    visibleFarmPlots: [],
    activeSpeechIds: new Set(),
    protagonistSet: new Set(),
    decorCacheSource: undefined,
    decorCacheMapRef: undefined,
    decorCacheSeed: undefined,
    decorCacheLength: 0,
    decorCacheCols: 0,
    decorCacheRows: 0,
    decorGroundDecals: [],
    decorSortedProps: [],
    decorReeds: [],
    decorGroundDecalsByChunk: [],
    decorSortedPropsByChunk: [],
    decorReedsByChunk: [],
    visibleReedsScratch: [],
    resourcesCacheSource: undefined,
    resourcesCacheMapRef: undefined,
    resourcesCacheSeed: undefined,
    resourcesCacheLength: 0,
    resourcesCacheCols: 0,
    resourcesCacheRows: 0,
    resourcesByChunk: [],
    animTime: 0,
    ambientLife: createAmbientLifeState(),
    surfaceVfxPool: createSurfaceVfxPool(),
    footstepDustPool: createFootstepDustPool(),
    bodyLanguageScratch: {},
    fogCanvas: undefined,
    fogImageData: undefined,
    fogPixels32: undefined,
    fogExploredKey: '',
    fogBytesCacheKey: undefined,
    fogBytesCache: undefined,
    lastWorldSeed: undefined,
    warmthAnchorsScratch: [],
    threatAnchorsScratch: [],
    speechCandidatesScratch: [],
    renderedCageIds: new Set(),
    captiveByCageId: new Map(),
    villageById: new Map(),
    villagePropsCacheSig: '',
    villagePropsCached: [],
    farmBlocksCacheSource: undefined,
    farmBlocksCacheSnapshot: [],
    farmBlocksCached: [],
    visibleFarmBlocksScratch: [],
    waterRippleAnchorsScratch: [],
    viewBoundsScratch: { left: 0, right: 0, top: 0, bottom: 0 },
    livingEntitySnapshot: new Map(),
    livingEntityNext: new Map(),
  };
}

function isDryClearSpotForProp(
  x: number,
  y: number,
  world: WorldState,
  existingProps: readonly CachedVillageProp[],
  minStructureDist = 54,
  minPropDist = 42
): boolean {
  const { map, structures } = world;
  if (x < 60 || x > map.width - 60 || y < 60 || y > map.height - 60) return false;
  if (isPointInWater(x, y, map, 14)) return false;
  const minStrSq = minStructureDist * minStructureDist;
  for (let i = 0; i < structures.length; i++) {
    const s = structures[i];
    const dx = s.x - x;
    const dy = s.y - y;
    if (dx * dx + dy * dy < minStrSq) return false;
  }
  const minPropSq = minPropDist * minPropDist;
  for (let i = 0; i < existingProps.length; i++) {
    const p = existingProps[i];
    const dx = p.x - x;
    const dy = p.y - y;
    if (dx * dx + dy * dy < minPropSq) return false;
  }
  return true;
}

function findDryPropSpotAround(
  cx: number,
  cy: number,
  world: WorldState,
  existingProps: readonly CachedVillageProp[],
  minRadius: number,
  maxRadius: number,
  seedAngle: number,
  minStructureDist = 54
): { x: number; y: number } | null {
  for (let ring = 0; ring < 4; ring++) {
    const r = minRadius + ((maxRadius - minRadius) * ring) / 3;
    for (let step = 0; step < 12; step++) {
      const a = seedAngle + (step / 12) * Math.PI * 2;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r * 0.78;
      if (isDryClearSpotForProp(px, py, world, existingProps, minStructureDist)) {
        return { x: px, y: py };
      }
    }
  }
  return null;
}

/**
 * Cache determinístico (0 bytes no save, sub-RNG isolado) dos adereços ambientais da Onda 7,
 * estritamente condicionados à progressão natural da vila (zero amostra forçada no Dia 1):
 * - `village_well.webp`: apenas quando a estrutura `water_well` é construída (renderizado em `drawWaterWell`).
 * - `firewood_pile.webp`: apenas junto a casas/cabanas concluídas.
 * - `market_crates_barrels.webp`: apenas com `market_stall` concluída ou > 2 construções concluídas.
 * - `fence_horizontal.webp` + `fence_gate_horizontal.webp`: perímetro reto modular em `drawFarmBlockFenceLayer` (`farmPlots`).
 * - `fishing_boat.webp`: apenas na margem quando houver atividade pesqueira (`Pescador`) e vila estabelecida.
 * - `water_wheel_strip.webp`: apenas na margem quando houver infraestrutura produtiva (plantações ou forja).
 */
function ensureVillagePropsCache(renderer: WorldRenderer, world: WorldState): void {
  const structures = world.structures;
  const farmPlots = world.farmPlots;
  const villages = world.villages;
  const agents = world.agents;
  let completedHouses = 0;
  let completedMarkets = 0;
  let completedForges = 0;
  let completedBuildings = 0;
  for (let i = 0; i < structures.length; i++) {
    const s = structures[i];
    if (!s.complete || s.kind === 'campfire') continue;
    completedBuildings += 1;
    if (s.kind === 'house') completedHouses += 1;
    else if (s.kind === 'market_stall') completedMarkets += 1;
    else if (s.kind === 'blacksmith_forge') completedForges += 1;
  }
  let fisherCount = 0;
  for (let i = 0; i < agents.length; i++) {
    const a = agents[i];
    if (a.alive && a.species === 'human' && a.profession === 'Pescador') {
      fisherCount += 1;
    }
  }
  const sig = `${world.seed}|v${villages.length}|b${completedBuildings}|h${completedHouses}|m${completedMarkets}|fg${completedForges}|fp${farmPlots.length}|fi${fisherCount}`;
  if (renderer.villagePropsCacheSig === sig) return;
  renderer.villagePropsCacheSig = sig;

  const props = renderer.villagePropsCached;
  props.length = 0;

  if (completedBuildings === 0 && farmPlots.length === 0) {
    return;
  }

  let rng = ((world.seed ^ 0x4f91a3) >>> 0) || 1;
  const nextRand = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 4294967296;
  };

  const { map } = world;
  const hasRiver = map.river.length >= 2;

  for (let vIdx = 0; vIdx < villages.length; vIdx++) {
    const village = villages[vIdx];
    const cx = village.centerX;
    const cy = village.centerY;

    let villageCompletedBuildings = 0;
    let completedHouse: Structure | null = null;
    let completedMarket: Structure | null = null;
    let hasCompletedForge = false;
    for (let i = 0; i < structures.length; i++) {
      const s = structures[i];
      if (!s.complete || s.kind === 'campfire') continue;
      if (s.villageId && s.villageId !== village.id) continue;
      if (!s.villageId && Math.hypot(s.x - cx, s.y - cy) > 420) continue;
      villageCompletedBuildings += 1;
      if (s.kind === 'house' && !completedHouse) completedHouse = s;
      else if (s.kind === 'market_stall' && !completedMarket) completedMarket = s;
      else if (s.kind === 'blacksmith_forge') hasCompletedForge = true;
    }

    let villageHasFisher = false;
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      if (
        a.alive &&
        a.species === 'human' &&
        a.profession === 'Pescador' &&
        (a.villageId === village.id || (!a.villageId && vIdx === 0))
      ) {
        villageHasFisher = true;
        break;
      }
    }

    let villageFarm: (typeof farmPlots)[number] | null = null;
    let farmMinX = Infinity;
    let farmMaxX = -Infinity;
    let farmMaxY = -Infinity;
    for (let f = 0; f < farmPlots.length; f++) {
      const fp = farmPlots[f];
      if (Math.hypot(fp.x - cx, fp.y - cy) < 460) {
        if (!villageFarm) villageFarm = fp;
        if (fp.x < farmMinX) farmMinX = fp.x;
        if (fp.x > farmMaxX) farmMaxX = fp.x;
        if (fp.y > farmMaxY) farmMaxY = fp.y;
      }
    }

    // 1. Pilha de Lenha: apenas junto a casas/cabanas concluídas
    if (completedHouse) {
      const firewoodSpot = findDryPropSpotAround(
        completedHouse.x,
        completedHouse.y,
        world,
        props,
        62,
        118,
        2.35 + nextRand() * 0.7,
        48
      );
      if (firewoodSpot) {
        props.push({
          kind: 'firewood_pile',
          x: firewoodSpot.x,
          y: firewoodSpot.y,
          sortY: firewoodSpot.y + 6,
          flipX: nextRand() > 0.5,
        });
      }
    }

    // 2. Barris e Caixotes: apenas com mercado concluído ou > 2 construções concluídas
    if (completedMarket || villageCompletedBuildings > 2) {
      const cratesAnchorX = completedMarket ? completedMarket.x : cx;
      const cratesAnchorY = completedMarket ? completedMarket.y : cy;
      const cratesSpot = findDryPropSpotAround(
        cratesAnchorX,
        cratesAnchorY,
        world,
        props,
        completedMarket ? 56 : 74,
        completedMarket ? 105 : 142,
        -0.85 + nextRand() * 0.6,
        46
      );
      if (cratesSpot) {
        props.push({
          kind: 'market_crates_barrels',
          x: cratesSpot.x,
          y: cratesSpot.y,
          sortY: cratesSpot.y + 6,
          flipX: nextRand() > 0.5,
        });
      }
    }

    // 3. Barco de Pesca (pesca ativa + vila com construções) e Roda d'Água (plantações ou forja concluída)
    const shouldPlaceBoat = villageHasFisher && villageCompletedBuildings >= 1;
    const shouldPlaceWheel = Boolean(villageFarm) || hasCompletedForge;
    if (!shouldPlaceBoat && !shouldPlaceWheel) continue;

    if (hasRiver) {
      let bestSample = sampleRiverAtT(0.5, map.river);
      let bestDistSq = Infinity;
      const samples = 48;
      for (let i = 2; i <= samples - 2; i++) {
        const s = sampleRiverAtT(i / samples, map.river);
        const dSq = (s.x - cx) * (s.x - cx) + (s.y - cy) * (s.y - cy);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestSample = s;
        }
      }
      if (bestDistSq < 1800 * 1800) {
        const sideToVillage =
          (cx - bestSample.x) * bestSample.nx + (cy - bestSample.y) * bestSample.ny >= 0 ? 1 : -1;
        if (shouldPlaceWheel) {
          const wx = bestSample.x + bestSample.nx * (bestSample.width * 0.5 + 4) * sideToVillage;
          const wy = bestSample.y + bestSample.ny * (bestSample.width * 0.5 + 4) * sideToVillage;
          props.push({
            kind: 'water_wheel',
            x: wx,
            y: wy,
            sortY: wy + 8,
            flipX: sideToVillage < 0,
            rippleScale: 1.15,
          });
        }
        if (shouldPlaceBoat) {
          const bx =
            bestSample.x +
            bestSample.tx * 74 +
            bestSample.nx * (bestSample.width * 0.22) * sideToVillage;
          const by =
            bestSample.y +
            bestSample.ty * 74 +
            bestSample.ny * (bestSample.width * 0.22) * sideToVillage;
          props.push({
            kind: 'fishing_boat',
            x: bx,
            y: by,
            sortY: by + 4,
            flipX: sideToVillage < 0,
            rippleScale: 1.05,
          });
        }
      }
    } else if (map.lakes.length > 0) {
      let bestLake = map.lakes[0];
      let bestLakeDistSq = Infinity;
      for (let l = 0; l < map.lakes.length; l++) {
        const lk = map.lakes[l];
        const dSq = (lk.x - cx) * (lk.x - cx) + (lk.y - cy) * (lk.y - cy);
        if (dSq < bestLakeDistSq) {
          bestLakeDistSq = dSq;
          bestLake = lk;
        }
      }
      if (bestLakeDistSq < 1800 * 1800) {
        const angleToVillage = Math.atan2(cy - bestLake.y, cx - bestLake.x) - bestLake.rotation;
        const cosR = Math.cos(bestLake.rotation);
        const sinR = Math.sin(bestLake.rotation);

        if (shouldPlaceBoat) {
          const boatA = angleToVillage - 0.38;
          const blx = Math.cos(boatA) * Math.max(18, bestLake.rx * 0.72);
          const bly = Math.sin(boatA) * Math.max(14, bestLake.ry * 0.72);
          const bx = bestLake.x + blx * cosR - bly * sinR;
          const by = bestLake.y + blx * sinR + bly * cosR;
          props.push({
            kind: 'fishing_boat',
            x: bx,
            y: by,
            sortY: by + 4,
            flipX: cx < bestLake.x,
            rippleScale: 1.1,
          });
        }

        if (shouldPlaceWheel) {
          const wheelA = angleToVillage + 0.45;
          const wlx = Math.cos(wheelA) * (bestLake.rx + 4);
          const wly = Math.sin(wheelA) * (bestLake.ry + 4);
          const wx = bestLake.x + wlx * cosR - wly * sinR;
          const wy = bestLake.y + wlx * sinR + wly * cosR;
          props.push({
            kind: 'water_wheel',
            x: wx,
            y: wy,
            sortY: wy + 8,
            flipX: wx > bestLake.x,
            rippleScale: 1.15,
          });
        }
      }
    }
  }
}

export function getCachedFogBytes(
  renderer: WorldRenderer,
  world: WorldState
): Uint8Array | undefined {
  if (world.divineEyeActive || !world.fogOfWar) return undefined;
  const data = world.fogOfWar.exploredData;
  if (renderer.fogBytesCacheKey === data && renderer.fogBytesCache) {
    return renderer.fogBytesCache;
  }
  const decoded = base64ToUint8Array(data);
  renderer.fogBytesCacheKey = data;
  renderer.fogBytesCache = decoded;
  return decoded;
}

function ensureChunkBucketPool<T>(buckets: T[][], totalChunks: number): void {
  while (buckets.length < totalChunks) {
    buckets.push([]);
  }
  for (let i = 0; i < buckets.length; i++) {
    buckets[i].length = 0;
  }
}

function getSpatialChunkIndex(x: number, y: number, cols: number, rows: number): number {
  const col = Math.max(0, Math.min(cols - 1, Math.floor(x / CHUNK_WIDTH)));
  const row = Math.max(0, Math.min(rows - 1, Math.floor(y / CHUNK_HEIGHT)));
  return row * cols + col;
}

function ensureDecorPartitionCache(renderer: WorldRenderer, world: WorldState): void {
  const source = world.map.decor;
  const { cols, rows, totalChunks } = getMapGridDims(world.map);
  if (
    renderer.decorCacheSource === source &&
    renderer.decorCacheMapRef === world.map &&
    renderer.decorCacheSeed === world.seed &&
    renderer.decorCacheLength === source.length &&
    renderer.decorCacheCols === cols &&
    renderer.decorCacheRows === rows
  ) {
    return;
  }

  renderer.decorCacheSource = source;
  renderer.decorCacheMapRef = world.map;
  renderer.decorCacheSeed = world.seed;
  renderer.decorCacheLength = source.length;
  renderer.decorCacheCols = cols;
  renderer.decorCacheRows = rows;
  renderer.decorGroundDecals.length = 0;
  renderer.decorSortedProps.length = 0;
  renderer.decorReeds.length = 0;
  ensureChunkBucketPool(renderer.decorGroundDecalsByChunk, totalChunks);
  ensureChunkBucketPool(renderer.decorSortedPropsByChunk, totalChunks);
  ensureChunkBucketPool(renderer.decorReedsByChunk, totalChunks);

  for (let i = 0; i < source.length; i++) {
    const p = source[i];
    const chunkIdx = getSpatialChunkIndex(p.x, p.y, cols, rows);
    if (p.kind === 'swamp_mud' || p.kind === 'ruins_flagstone') {
      renderer.decorGroundDecals.push(p);
      renderer.decorGroundDecalsByChunk[chunkIdx].push(p);
    } else if (p.kind === 'reed') {
      renderer.decorReeds.push(p);
      renderer.decorReedsByChunk[chunkIdx].push(p);
    } else if (
      p.kind === 'rock' ||
      p.kind === 'coastal_rock' ||
      p.kind === 'frost_shrub' ||
      p.kind === 'swamp_reeds' ||
      p.kind === 'swamp_mushrooms' ||
      p.kind === 'ruins_pillar' ||
      p.kind === 'alpine_boulder' ||
      p.kind === 'wildflower_patch' ||
      p.kind === 'fallen_log_moss' ||
      p.kind === 'ancient_waystone' ||
      p.kind === 'broken_statue' ||
      p.kind === 'bone_pile_camp'
    ) {
      renderer.decorSortedProps.push(p);
      renderer.decorSortedPropsByChunk[chunkIdx].push(p);
    }
  }
}

function ensureResourcePartitionCache(renderer: WorldRenderer, world: WorldState): void {
  const source = world.resources;
  const { cols, rows, totalChunks } = getMapGridDims(world.map);
  if (
    renderer.resourcesCacheSource === source &&
    renderer.resourcesCacheMapRef === world.map &&
    renderer.resourcesCacheSeed === world.seed &&
    renderer.resourcesCacheLength === source.length &&
    renderer.resourcesCacheCols === cols &&
    renderer.resourcesCacheRows === rows
  ) {
    return;
  }

  renderer.resourcesCacheSource = source;
  renderer.resourcesCacheMapRef = world.map;
  renderer.resourcesCacheSeed = world.seed;
  renderer.resourcesCacheLength = source.length;
  renderer.resourcesCacheCols = cols;
  renderer.resourcesCacheRows = rows;
  ensureChunkBucketPool(renderer.resourcesByChunk, totalChunks);

  for (let i = 0; i < source.length; i++) {
    const r = source[i];
    const chunkIdx = getSpatialChunkIndex(r.x, r.y, cols, rows);
    renderer.resourcesByChunk[chunkIdx].push(r);
  }
}

export function createInitialCamera(
  centerX: number,
  centerY: number,
  viewportWidth = 1280
): CameraState {
  const initialZoom = viewportWidth < 640 ? DEFAULT_MOBILE_ZOOM : DEFAULT_DESKTOP_ZOOM;
  return {
    x: centerX,
    y: centerY - 6,
    zoom: initialZoom,
    targetX: centerX,
    targetY: centerY - 6,
    targetZoom: initialZoom,
  };
}

export function clampCamera(
  camera: CameraState,
  worldWidth: number,
  worldHeight: number,
  viewportW: number,
  viewportH: number
): void {
  const coverZoom = Math.max(viewportW / worldWidth, viewportH / worldHeight);
  const effectiveMinZoom = Math.max(MIN_ZOOM, coverZoom);
  camera.targetZoom = Math.max(effectiveMinZoom, Math.min(MAX_ZOOM, camera.targetZoom));

  const halfW = viewportW / (2 * camera.targetZoom);
  const halfH = viewportH / (2 * camera.targetZoom);

  if (halfW * 2 >= worldWidth) {
    camera.targetX = worldWidth * 0.5;
  } else {
    camera.targetX = Math.max(halfW, Math.min(worldWidth - halfW, camera.targetX));
  }

  if (halfH * 2 >= worldHeight) {
    camera.targetY = worldHeight * 0.5;
  } else {
    camera.targetY = Math.max(halfH, Math.min(worldHeight - halfH, camera.targetY));
  }
}

export function updateCameraSmoothing(
  camera: CameraState,
  rawDt: number,
  worldWidth: number,
  worldHeight: number,
  viewportW: number,
  viewportH: number
): void {
  clampCamera(camera, worldWidth, worldHeight, viewportW, viewportH);
  const smooth = 1 - Math.exp(-Math.min(rawDt, 0.05) * 10.5);
  camera.x += (camera.targetX - camera.x) * smooth;
  camera.y += (camera.targetY - camera.y) * smooth;
  camera.zoom += (camera.targetZoom - camera.zoom) * smooth;
}

export function screenToWorld(
  screenX: number,
  screenY: number,
  viewportW: number,
  viewportH: number,
  camera: CameraState
): { x: number; y: number } {
  return {
    x: (screenX - viewportW * 0.5) / camera.zoom + camera.x,
    y: (screenY - viewportH * 0.5) / camera.zoom + camera.y,
  };
}

/**
 * v0.34.0: Âncoras canônicas de base no solo (`footY`) para Y-sort unificado entre
 * renderização e picking, alinhadas aos offsets de `drawStructures.ts`.
 */
export function getStructureFootY(
  s: Pick<Structure, 'kind' | 'y' | 'level' | 'complete'>
): number {
  switch (s.kind) {
    case 'house':
    case 'adventurer_guild':
      return s.y + 24;
    case 'blacksmith_forge':
    case 'watchtower_wood':
    case 'goblin_tent':
    case 'bandit_tent':
      return s.y + 22;
    case 'herbalist_hut':
    case 'faith_shrine':
    case 'outpost_shelter':
    case 'market_stall':
    case 'goblin_cage':
      return s.y + 18;
    case 'goblin_totem':
      return s.y + 16;
    case 'goblin_banner':
    case 'clan_banner':
      return s.y + 14;
    case 'water_well':
      return s.y + 12;
    case 'memorial_gravestone':
    case 'memorial_family_tomb':
      return s.y + 10;
    default:
      return s.y + 6;
  }
}

export function getResourceFootY(
  r: Pick<ResourceNode, 'kind' | 'y' | 'treeStage' | 'scale'>
): number {
  if (r.kind === 'tree' && r.treeStage === 'stump') return r.y - 2;
  if (r.kind === 'berry_bush' || r.kind === 'herb_patch_wild') return r.y + 1;
  if (r.kind === 'ore_vein_iron' || r.kind === 'ore_vein_arcane') return r.y + 6;
  return r.y + 2;
}

export function getDecorFootY(p: Pick<DecorProp, 'kind' | 'y' | 'scale'>): number {
  switch (p.kind) {
    case 'ruins_pillar':
    case 'broken_statue':
    case 'ancient_waystone':
      return p.y + 8;
    case 'alpine_boulder':
    case 'fallen_log_moss':
      return p.y + 6;
    case 'rock':
    case 'coastal_rock':
      return p.y + 4;
    default:
      return p.y + 2;
  }
}

export function pickEntityAtWorldPos(
  world: WorldState,
  wx: number,
  wy: number,
  extraHitRadius = 0,
  renderer?: WorldRenderer
): SelectionTarget {
  const fogBytes = renderer
    ? getCachedFogBytes(renderer, world)
    : !world.divineEyeActive && world.fogOfWar
      ? base64ToUint8Array(world.fogOfWar.exploredData)
      : undefined;
  const isVisiblePos = (px: number, py: number) =>
    world.divineEyeActive ||
    !world.fogOfWar ||
    isWorldPointExplored(world.fogOfWar, px, py, fogBytes);

  // 1. Prioriza agentes visíveis fora de casa e fora de barraca (respeitando Névoa de Guerra e sortY em sobreposição)
  let bestAgent: Agent | null = null;
  let bestAgentDistSq = (30 + extraHitRadius) * (30 + extraHitRadius);
  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (!a.alive || a.isInsideHouse || a.activeCamp || a.inDungeonId || isNemesisHidden(a, world)) continue;
    if (
      (a.species === 'goblin' || a.species === 'bandit' || Boolean(a.captiveInStructureId)) &&
      !isVisiblePos(a.x, a.y)
    ) {
      continue;
    }
    const hitCenterY = a.species === 'goblin' ? a.y - 14 : a.y - 18;
    const dx = a.x - wx;
    const dy = hitCenterY - wy;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestAgentDistSq) {
      bestAgentDistSq = dSq;
      bestAgent = a;
    } else if (bestAgent && Math.abs(dSq - bestAgentDistSq) <= 16 && a.y > bestAgent.y) {
      bestAgent = a;
    }
  }
  if (bestAgent) {
    return { type: 'agent', id: bestAgent.id };
  }

  // 1b. Barracas de acampamento armadas: clicar na barraca seleciona o habitante dentro dela
  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (!a.alive || !a.activeCamp) continue;
    const rx = 58 + extraHitRadius * 0.5;
    const ry = 38 + extraHitRadius * 0.5;
    const nx = (wx - a.activeCamp.x) / rx;
    const ny = (wy - (a.activeCamp.y - 14)) / ry;
    if (nx * nx + ny * ny <= 1) {
      return { type: 'agent', id: a.id };
    }
  }

  // 1c. Caravana do Mercador Itinerante (Passo 6B.1)
  const caravan = world.merchantCaravan;
  if (caravan && isVisiblePos(caravan.x, caravan.y)) {
    const rx = 74 + extraHitRadius * 0.5;
    const ry = 42 + extraHitRadius * 0.5;
    const nx = (wx - (caravan.x + 12)) / rx;
    const ny = (wy - (caravan.y - 12)) / ry;
    if (nx * nx + ny * ny <= 1) {
      return { type: 'caravan', id: caravan.id };
    }
  }

  // 2. Estruturas (casas em escala natural ~2.8x, barraquinha, poço, fogueira, marcos de clã e estruturas periféricas visíveis)
  let bestStructure: Structure | null = null;
  for (let i = 0; i < world.structures.length; i++) {
    const s = world.structures[i];
    if (
      (s.kind === 'goblin_tent' ||
        s.kind === 'goblin_banner' ||
        s.kind === 'goblin_totem' ||
        s.kind === 'goblin_cage' ||
        s.kind === 'bandit_tent' ||
        s.kind === 'outpost_shelter') &&
      !isVisiblePos(s.x, s.y)
    ) {
      continue;
    }
    const rx =
      (s.kind === 'house' || s.kind === 'adventurer_guild'
        ? 66
        : s.kind === 'blacksmith_forge'
          ? 62
          : s.kind === 'herbalist_hut' || s.kind === 'outpost_shelter' || s.kind === 'faith_shrine'
            ? 56
            : s.kind === 'market_stall'
              ? 56
              : s.kind === 'watchtower_wood'
                ? 46
                : s.kind === 'goblin_tent' || s.kind === 'bandit_tent'
                  ? 54
                  : s.kind === 'goblin_cage'
                    ? 42
                    : s.kind === 'memorial_gravestone' || s.kind === 'memorial_family_tomb'
                      ? 32
                      : s.kind === 'goblin_banner' || s.kind === 'goblin_totem' || s.kind === 'clan_banner'
                        ? 28
                        : s.kind === 'water_well'
                          ? 42
                          : 48) +
      extraHitRadius * 0.5;
    const ry =
      (s.kind === 'house' || s.kind === 'adventurer_guild'
        ? 54
        : s.kind === 'blacksmith_forge'
          ? 48
          : s.kind === 'watchtower_wood'
            ? 52
            : s.kind === 'faith_shrine'
              ? 52
              : s.kind === 'herbalist_hut' || s.kind === 'outpost_shelter'
                ? 42
              : s.kind === 'market_stall'
                ? 42
                : s.kind === 'goblin_tent' || s.kind === 'bandit_tent'
                  ? 40
                  : s.kind === 'goblin_cage'
                    ? 34
                    : s.kind === 'memorial_gravestone' || s.kind === 'memorial_family_tomb'
                      ? 28
                      : s.kind === 'goblin_banner' || s.kind === 'goblin_totem' || s.kind === 'clan_banner'
                        ? 46
                        : s.kind === 'water_well'
                          ? 34
                          : 32) +
      extraHitRadius * 0.5;
    const cy =
      s.kind === 'house' || s.kind === 'adventurer_guild'
        ? s.y - 24
        : s.kind === 'watchtower_wood' || s.kind === 'faith_shrine'
          ? s.y - 28
          : s.kind === 'blacksmith_forge'
            ? s.y - 18
            : s.kind === 'herbalist_hut' ||
                s.kind === 'outpost_shelter' ||
                s.kind === 'market_stall' ||
                s.kind === 'goblin_tent' ||
                s.kind === 'bandit_tent'
              ? s.y - 14
              : s.kind === 'goblin_cage'
                ? s.y - 12
                : s.kind === 'memorial_gravestone' || s.kind === 'memorial_family_tomb'
                  ? s.y - 8
                  : s.kind === 'goblin_banner' || s.kind === 'goblin_totem' || s.kind === 'clan_banner'
                    ? s.y - 26
                    : s.kind === 'water_well'
                      ? s.y - 10
                      : s.y;
    const nx = (wx - s.x) / rx;
    const ny = (wy - cy) / ry;
    if (nx * nx + ny * ny <= 1) {
      if (!bestStructure || getStructureFootY(s) > getStructureFootY(bestStructure)) {
        bestStructure = s;
      }
    }
  }
  if (bestStructure) {
    return { type: 'structure', id: bestStructure.id };
  }

  // 2b. Estátuas do Deus Perdido visíveis (fora de névoa ou sob Olho Divino)
  const statues = world.lostGodStatues ?? [];
  for (let i = 0; i < statues.length; i++) {
    const st = statues[i];
    if (!isVisiblePos(st.x, st.y)) continue;
    const rx = 40 + extraHitRadius * 0.5;
    const ry = 48 + extraHitRadius * 0.5;
    const nx = (wx - st.x) / rx;
    const ny = (wy - (st.y - 26)) / ry;
    if (nx * nx + ny * ny <= 1) {
      return { type: 'lost_god_statue', id: st.id };
    }
  }

  // 3. Monstros vivos e visíveis (respeitando Névoa de Guerra / Olho Divino e sortY)
  const monsters = world.monsters ?? [];
  let bestMonster: Monster | null = null;
  let bestMonsterScore = 42 + extraHitRadius;
  for (let i = 0; i < monsters.length; i++) {
    const m = monsters[i];
    if (m.state === 'dead' || m.hp <= 0) continue;
    if (!isVisiblePos(m.x, m.y)) continue;
    const hitCenterY = m.y - (m.species === 'lich' ? 72 : m.isBoss ? 44 : 24);
    const radiusBoost = m.isBoss ? 22 : 0;
    const dx = m.x - wx;
    const dy = hitCenterY - wy;
    const d = Math.sqrt(dx * dx + dy * dy) - radiusBoost;
    if (d < bestMonsterScore) {
      bestMonsterScore = d;
      bestMonster = m;
    } else if (bestMonster && Math.abs(d - bestMonsterScore) <= 4 && m.y > bestMonster.y) {
      bestMonster = m;
    }
  }
  if (bestMonster) {
    return { type: 'monster', id: bestMonster.id };
  }

  // 4. Dungeons periféricas exploradas (ou sob Olho Divino)
  const dungeons = world.dungeons ?? [];
  for (let i = 0; i < dungeons.length; i++) {
    const d = dungeons[i];
    if (!isVisiblePos(d.x, d.y)) continue;
    const nx = (wx - d.x) / (76 + extraHitRadius * 0.5);
    const ny = (wy - (d.y - 26)) / (54 + extraHitRadius * 0.5);
    if (nx * nx + ny * ny <= 1) {
      return { type: 'dungeon', id: d.id };
    }
  }

  return null;
}

/**
 * Calcula a atmosfera contínua do ciclo Dia/Noite:
 * manhã dourada -> meio-dia vivo -> pôr do sol alaranjado -> noite azulada aconchegante.
 */
export function computeDaylightAtmosphere(dayProgress: number): {
  tintColor: string;
  tintAlpha: number;
  nightStrength: number;
} {
  const p = ((dayProgress % 1) + 1) % 1;

  if (p < 0.17) {
    return { tintColor: 'rgba(20, 32, 64, 0.44)', tintAlpha: 0.44, nightStrength: 1 };
  }
  if (p < 0.25) {
    const t = (p - 0.17) / 0.08;
    const r = Math.round(20 + (244 - 20) * t);
    const g = Math.round(32 + (174 - 32) * t);
    const b = Math.round(64 + (82 - 64) * t);
    const a = 0.44 * (1 - t) + 0.09 * t;
    return { tintColor: `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`, tintAlpha: a, nightStrength: 1 - t };
  }
  if (p < 0.34) {
    const t = (p - 0.25) / 0.09;
    const a = 0.09 * (1 - t);
    return {
      tintColor: a > 0.001 ? `rgba(248, 192, 98, ${a.toFixed(3)})` : 'rgba(0, 0, 0, 0)',
      tintAlpha: a,
      nightStrength: 0,
    };
  }
  if (p < 0.68) {
    return { tintColor: 'rgba(0, 0, 0, 0)', tintAlpha: 0, nightStrength: 0 };
  }
  if (p < 0.76) {
    const t = (p - 0.68) / 0.08;
    const a = t * 0.22;
    return {
      tintColor: a > 0.001 ? `rgba(238, 126, 56, ${a.toFixed(3)})` : 'rgba(0, 0, 0, 0)',
      tintAlpha: a,
      nightStrength: t * 0.25,
    };
  }
  if (p < 0.86) {
    const t = (p - 0.76) / 0.1;
    const r = Math.round(238 + (20 - 238) * t);
    const g = Math.round(126 + (32 - 126) * t);
    const b = Math.round(56 + (64 - 56) * t);
    const a = 0.22 + t * 0.22;
    return {
      tintColor: `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`,
      tintAlpha: a,
      nightStrength: 0.25 + t * 0.75,
    };
  }
  return { tintColor: 'rgba(20, 32, 64, 0.44)', tintAlpha: 0.44, nightStrength: 1 };
}

const GOLDEN_BURST_COOLDOWN_SEC = 0.45;
const GOLDEN_BURST_RADIUS_PX = 48;
const GOLDEN_BURST_SLOTS = 8;

interface GoldenBurstSlot {
  x: number;
  y: number;
  atSec: number;
}

const goldenBurstHistoryByRenderer = new WeakMap<WorldRenderer, { cursor: number; slots: GoldenBurstSlot[] }>();

function allowGoldenBurstNear(renderer: WorldRenderer, x: number, y: number): boolean {
  let ring = goldenBurstHistoryByRenderer.get(renderer);
  if (!ring) {
    const slots: GoldenBurstSlot[] = new Array(GOLDEN_BURST_SLOTS);
    for (let i = 0; i < GOLDEN_BURST_SLOTS; i++) {
      slots[i] = { x: -99999, y: -99999, atSec: -99999 };
    }
    ring = { cursor: 0, slots };
    goldenBurstHistoryByRenderer.set(renderer, ring);
  }
  const now = renderer.animTime;
  for (let i = 0; i < GOLDEN_BURST_SLOTS; i++) {
    const s = ring.slots[i];
    if (
      now - s.atSec < GOLDEN_BURST_COOLDOWN_SEC &&
      Math.hypot(s.x - x, s.y - y) <= GOLDEN_BURST_RADIUS_PX
    ) {
      return false;
    }
  }
  const slot = ring.slots[ring.cursor];
  slot.x = x;
  slot.y = y;
  slot.atSec = now;
  ring.cursor = (ring.cursor + 1) % GOLDEN_BURST_SLOTS;
  return true;
}

function spawnParticlesFromCue(
  renderer: WorldRenderer,
  cue: VisualEffectCue,
  season: Season
): void {
  const pool = renderer.effectParticles;
  if (pool.length > 220) return;

  const leafColors =
    season === 'Outono'
      ? ['#C86B32', '#E2A442', '#9C4D28']
      : season === 'Inverno'
        ? ['#B8C8C4', '#8FA49A', '#E8F0F2']
        : ['#557A38', '#789A48', '#42642D'];

  if (cue.kind === 'chop_chips') {
    for (let i = 0; i < 6; i++) {
      const isLeaf = i >= 3;
      const spread = (Math.random() - 0.5) * 90;
      pool.push({
        x: cue.x + (Math.random() - 0.5) * 10,
        y: isLeaf ? cue.y - 44 - Math.random() * 24 : cue.y - 12 - Math.random() * 12,
        vx: spread + (cue.direction ?? 1) * 20,
        vy: isLeaf ? -16 - Math.random() * 22 : -44 - Math.random() * 38,
        gravity: isLeaf ? 38 : 165,
        life: 0,
        maxLife: isLeaf ? 0.95 + Math.random() * 0.45 : 0.48 + Math.random() * 0.22,
        size: isLeaf ? 3.2 + Math.random() * 1.8 : 2.6 + Math.random() * 1.6,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 9,
        color: isLeaf ? leafColors[i % leafColors.length] : i % 2 === 0 ? '#DFC08E' : '#9B6B40',
        shape: isLeaf ? 'leaf' : 'chip',
      });
    }
  } else if (cue.kind === 'tree_fall') {
    const dir = cue.direction ?? 1;
    for (let i = 0; i < 14; i++) {
      const along = 18 + Math.random() * 68;
      pool.push({
        x: cue.x + dir * along * 0.55 + (Math.random() - 0.5) * 24,
        y: cue.y - 34 - Math.random() * 44,
        vx: dir * (28 + Math.random() * 48) + (Math.random() - 0.5) * 36,
        vy: -26 - Math.random() * 32,
        gravity: 46,
        life: 0,
        maxLife: 1.05 + Math.random() * 0.55,
        size: 3.4 + Math.random() * 2.2,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 7,
        color: leafColors[i % leafColors.length],
        shape: i < 11 ? 'leaf' : 'dust',
      });
    }
  } else if (cue.kind === 'forage_leaves') {
    for (let i = 0; i < 5; i++) {
      pool.push({
        x: cue.x + (Math.random() - 0.5) * 28,
        y: cue.y + (Math.random() - 0.5) * 14,
        vx: (Math.random() - 0.5) * 44,
        vy: -14 - Math.random() * 20,
        gravity: 34,
        life: 0,
        maxLife: 0.78 + Math.random() * 0.42,
        size: 2.8 + Math.random() * 1.5,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 8,
        color: leafColors[i % leafColors.length],
        shape: 'leaf',
      });
    }
  } else if (cue.kind === 'build_dust') {
    for (let i = 0; i < 6; i++) {
      const isDust = i < 3;
      pool.push({
        x: cue.x + (Math.random() - 0.5) * 34,
        y: cue.y - 8 - Math.random() * 20,
        vx: (Math.random() - 0.5) * 44,
        vy: isDust ? -20 - Math.random() * 18 : -46 - Math.random() * 30,
        gravity: isDust ? -8 : 140,
        life: 0,
        maxLife: isDust ? 0.72 + Math.random() * 0.3 : 0.45 + Math.random() * 0.2,
        size: isDust ? 4.8 + Math.random() * 3.4 : 2.2 + Math.random() * 1.4,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 8,
        color: isDust ? 'rgba(232, 214, 178, 0.72)' : '#DFBC82',
        shape: isDust ? 'dust' : 'chip',
      });
    }
  } else if (cue.kind === 'heal_sparkle') {
    if (!allowGoldenBurstNear(renderer, cue.x, cue.y)) return;
    for (let i = 0; i < 5; i++) {
      pool.push({
        x: cue.x + (Math.random() - 0.5) * 20,
        y: cue.y + (Math.random() - 0.5) * 14,
        vx: (Math.random() - 0.5) * 16,
        vy: -20 - Math.random() * 18,
        gravity: -6,
        life: 0,
        maxLife: 0.72 + Math.random() * 0.3,
        size: 2.3 + Math.random() * 1.2,
        rot: Math.random() * Math.PI,
        vrot: 2.2,
        color: i % 2 === 0 ? '#E8CF78' : '#7FD4A8',
        shape: 'sparkle',
      });
    }
  } else if (cue.kind === 'water_ripple') {
    pool.push({
      x: cue.x,
      y: cue.y,
      vx: 0,
      vy: 0,
      gravity: 0,
      life: 0,
      maxLife: 0.9,
      size: 4,
      rot: 0,
      vrot: 0,
      color: 'rgba(232, 246, 252, 0.72)',
      shape: 'ripple',
    });
  } else if (cue.kind === 'love_heart') {
    const heartColors = ['#E05A68', '#F07D86', '#D4485A', '#F4999E'];
    for (let i = 0; i < 4; i++) {
      pool.push({
        x: cue.x + (i - 1.5) * 8 + (Math.random() - 0.5) * 6,
        y: cue.y - i * 4 + (Math.random() - 0.5) * 6,
        vx: (Math.random() - 0.5) * 14,
        vy: -22 - Math.random() * 14,
        gravity: -4,
        life: 0,
        maxLife: 1.35 + Math.random() * 0.4,
        size: 3.8 + (i === 1 ? 1.2 : Math.random() * 1.1),
        rot: (Math.random() - 0.5) * 0.28,
        vrot: (Math.random() - 0.5) * 0.5,
        color: heartColors[i % heartColors.length],
        shape: 'heart',
      });
    }
  } else if (cue.kind === 'mastery_glow') {
    if (!allowGoldenBurstNear(renderer, cue.x, cue.y)) return;
    const goldColors = ['#E8C258', '#F5DF90', '#D69630'];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.random() * 0.25;
      const speed = 14 + Math.random() * 18;
      pool.push({
        x: cue.x + Math.cos(a) * 8,
        y: cue.y + Math.sin(a) * 5,
        vx: Math.cos(a) * speed,
        vy: -20 - Math.random() * 18,
        gravity: -5,
        life: 0,
        maxLife: 0.92 + Math.random() * 0.35,
        size: 2.6 + Math.random() * 1.5,
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 3.0,
        color: goldColors[i % goldColors.length],
        shape: 'sparkle',
      });
    }
  } else if (cue.kind === 'divine_blessing') {
    if (!allowGoldenBurstNear(renderer, cue.x, cue.y)) return;
    const colors = ['#98D68F', '#E9CD78', '#6FC8A2', '#F5EAB2'];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + Math.random() * 0.2;
      const speed = 16 + Math.random() * 24;
      pool.push({
        x: cue.x + Math.cos(a) * 12,
        y: cue.y + Math.sin(a) * 7,
        vx: Math.cos(a) * speed,
        vy: -24 - Math.random() * 18,
        gravity: -8,
        life: 0,
        maxLife: 0.92 + Math.random() * 0.32,
        size: 2.5 + Math.random() * 1.4,
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 3,
        color: colors[i % colors.length],
        shape: 'sparkle',
      });
    }
    pool.push({
      x: cue.x,
      y: cue.y,
      vx: 0,
      vy: 0,
      gravity: 0,
      life: 0,
      maxLife: 0.95,
      size: 12,
      rot: 0,
      vrot: 0,
      color: 'rgba(182, 236, 168, 0.78)',
      shape: 'ripple',
    });
  } else if (cue.kind === 'storm_bolt') {
    const stormColors = ['#FBE69A', '#9BC2DC', '#E2F0FA', '#D8A84E'];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const speed = 26 + Math.random() * 38;
      pool.push({
        x: cue.x + (Math.random() - 0.5) * 12,
        y: cue.y - 10 + (Math.random() - 0.5) * 10,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed * 0.65 - 12,
        gravity: 60,
        life: 0,
        maxLife: 0.65 + Math.random() * 0.3,
        size: 2.8 + Math.random() * 1.8,
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 6,
        color: stormColors[i % stormColors.length],
        shape: i % 2 === 0 ? 'sparkle' : 'dust',
      });
    }
    pool.push({
      x: cue.x,
      y: cue.y,
      vx: 0,
      vy: 0,
      gravity: 0,
      life: 0,
      maxLife: 0.75,
      size: 16,
      rot: 0,
      vrot: 0,
      color: 'rgba(246, 224, 150, 0.85)',
      shape: 'ripple',
    });
  } else if (cue.kind === 'arrow_shot' && cue.toX !== undefined && cue.toY !== undefined) {
    if (renderer.projectiles.length < 24) {
      renderer.projectiles.push({
        kind: 'arrow',
        fromX: cue.x,
        fromY: cue.y,
        toX: cue.toX,
        toY: cue.toY,
        life: 0,
        maxLife: 0.22,
        color: cue.color,
      });
    }
  } else if (cue.kind === 'magic_bolt' && cue.toX !== undefined && cue.toY !== undefined) {
    const isArcane = cue.color === '#A855F7';
    if (renderer.projectiles.length < 24) {
      renderer.projectiles.push({
        kind: 'magic_bolt',
        fromX: cue.x,
        fromY: cue.y,
        toX: cue.toX,
        toY: cue.toY,
        life: 0,
        maxLife: 0.28,
        color: cue.color,
      });
    }
    for (let i = 0; i < 4; i++) {
      pool.push({
        x: cue.x + (Math.random() - 0.5) * 10,
        y: cue.y + (Math.random() - 0.5) * 10,
        vx: (Math.random() - 0.5) * 28,
        vy: -14 - Math.random() * 18,
        gravity: -4,
        life: 0,
        maxLife: 0.42 + Math.random() * 0.22,
        size: 2.6 + Math.random() * 1.4,
        rot: Math.random() * Math.PI,
        vrot: 4,
        color: isArcane
          ? i % 2 === 0
            ? '#A855F7'
            : '#22D3EE'
          : i % 2 === 0
            ? '#4ADE80'
            : '#BBF7D0',
        shape: 'sparkle',
      });
    }
  } else if (cue.kind === 'fire_breath') {
    const dx = (cue.toX ?? cue.x + (cue.direction ?? 1) * 70) - cue.x;
    const dy = (cue.toY ?? cue.y) - cue.y;
    const flameColors = ['#FF7B29', '#FFB636', '#E63B24', '#FFE588'];
    for (let i = 0; i < 16; i++) {
      const t = i / 16;
      const spread = (Math.random() - 0.5) * 26;
      pool.push({
        x: cue.x + dx * t * 0.35 + (Math.random() - 0.5) * 8,
        y: cue.y + dy * t * 0.35 + (Math.random() - 0.5) * 8,
        vx: dx * (1.2 + Math.random() * 0.7) + spread,
        vy: dy * (1.2 + Math.random() * 0.7) + spread - 8,
        gravity: -18,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.3,
        size: 3.4 + Math.random() * 2.8,
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 6,
        color: flameColors[i % flameColors.length],
        shape: i % 3 === 0 ? 'sparkle' : 'dust',
      });
    }
  }
}

function spawnCombatImpactParticles(
  renderer: WorldRenderer,
  x: number,
  y: number,
  outcome: CombatOutcomeKind,
  targetKind: string,
  targetSubKind?: string
): void {
  const pool = renderer.effectParticles;
  if (pool.length > 220) return;

  const { particleColors } = getBloodColorForEntity(targetKind, targetSubKind);
  const isCrit = outcome === 'crit';
  const count = isCrit ? 8 : 4;

  for (let i = 0; i < count; i++) {
    const angle = (Math.random() - 0.5) * Math.PI * 1.5 - Math.PI * 0.5;
    const speed = isCrit ? 22 + Math.random() * 38 : 12 + Math.random() * 24;
    pool.push({
      x: x + (Math.random() - 0.5) * 8,
      y: y - 10 + (Math.random() - 0.5) * 8,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      gravity: 95,
      life: 0,
      maxLife: isCrit ? 0.42 + Math.random() * 0.28 : 0.32 + Math.random() * 0.2,
      size: isCrit ? 2.4 + Math.random() * 1.6 : 1.8 + Math.random() * 1.2,
      rot: Math.random() * Math.PI,
      vrot: (Math.random() - 0.5) * 6,
      color: particleColors[i % particleColors.length],
      shape: 'chip',
    });
  }
}

function drainCombatTextCues(
  renderer: WorldRenderer,
  world: WorldState,
  camera: CameraState,
  selection: SelectionTarget,
  bounds: { left: number; right: number; top: number; bottom: number }
): void {
  const cues: CombatTextCue[] = world.pendingCombatTexts;
  if (cues.length === 0) return;

  const canRenderZoom = camera.zoom >= 1.1;
  const selectedId = selection?.type === 'agent' ? selection.id : null;
  const protagonistSet = renderer.protagonistSet;
  protagonistSet.clear();
  for (let i = 0; i < world.protagonistIds.length; i++) {
    protagonistSet.add(world.protagonistIds[i]);
  }

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if (
      cue.x < bounds.left ||
      cue.x > bounds.right ||
      cue.y < bounds.top ||
      cue.y > bounds.bottom
    ) {
      continue;
    }

    if (cue.outcome === 'hit' || cue.outcome === 'crit') {
      let targetKind = 'human';
      let targetSubKind: string | undefined = undefined;
      if (cue.targetAgentId) {
        const ag = world.agents.find((a) => a.id === cue.targetAgentId);
        if (ag) targetKind = ag.species === 'goblin' ? 'goblin' : 'human';
      } else {
        const mon = world.monsters?.find((m) => Math.hypot(m.x - cue.x, m.y - cue.y) < 36);
        if (mon) {
          targetKind = 'monster';
          targetSubKind = mon.species;
        } else {
          const ani = world.animals?.find((a) => Math.hypot(a.x - cue.x, a.y - cue.y) < 36);
          if (ani) {
            targetKind = 'animal';
            targetSubKind = ani.species;
          }
        }
      }
      spawnCombatImpactParticles(renderer, cue.x, cue.y, cue.outcome, targetKind, targetSubKind);
    }

    if (canRenderZoom) {
      const isFocused =
        (cue.targetAgentId &&
          (cue.targetAgentId === selectedId || protagonistSet.has(cue.targetAgentId))) ||
        Math.hypot(cue.x - camera.x, cue.y - camera.y) <= 260;

      if (!isFocused) continue;

      renderer.floatingCombatTexts.push({
        id: cue.id,
        x: cue.x + ((cue.id % 5) - 2) * 3,
        y: cue.y,
        text: cue.text,
        outcome: cue.outcome,
        life: 0,
        maxLife: 0.9,
      });
      if (renderer.floatingCombatTexts.length > 6) {
        renderer.floatingCombatTexts.shift();
      }
    }
  }

  world.pendingCombatTexts.length = 0;
}

function trackLivingEntitiesAndRegisterDeaths(
  renderer: WorldRenderer,
  world: WorldState
): void {
  const clanById = renderer.clanById;
  clanById.clear();
  for (let i = 0; i < world.clans.length; i++) {
    const c = world.clans[i];
    clanById.set(c.id, c);
  }

  const currentLiving = renderer.livingEntityNext;
  currentLiving.clear();

  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (a.alive && a.needs.health > 0) {
      const clan = a.clanId ? clanById.get(a.clanId) : undefined;
      currentLiving.set(a.id, {
        x: a.x,
        y: a.y,
        kind: a.species === 'goblin' ? 'goblin' : 'human',
        race: a.race,
        gender: a.gender,
        appearance: a.appearance,
        clanColor: clan?.crest?.primaryColor,
        inDungeonId: a.inDungeonId ?? null,
        facing: a.vx < 0 ? -1 : 1,
      });
    }
  }

  const monsters = world.monsters ?? [];
  for (let i = 0; i < monsters.length; i++) {
    const m = monsters[i];
    if (m.hp > 0 && m.state !== 'dead') {
      currentLiving.set(m.id, {
        x: m.x,
        y: m.y,
        kind: 'monster',
        subKind: m.species,
        facing: m.facing ?? 1,
      });
    }
  }

  const animals = world.animals ?? [];
  for (let i = 0; i < animals.length; i++) {
    const an = animals[i];
    if (an.health > 0) {
      currentLiving.set(an.id, {
        x: an.x,
        y: an.y,
        kind: 'animal',
        subKind: an.species,
        facing: an.facing ?? (an.vx < 0 ? -1 : 1),
      });
    }
  }

  if (renderer.livingEntitySnapshot && renderer.livingEntitySnapshot.size > 0) {
    renderer.livingEntitySnapshot.forEach((prev, id) => {
      if (!currentLiving.has(id)) {
        // Não registra cadáver de superfície se o agente morreu dentro de uma masmorra
        if (prev.inDungeonId) return;
        const { bloodColor, particleColors } = getBloodColorForEntity(prev.kind, prev.subKind);
        registerCorpse({
          entityId: id,
          x: prev.x,
          y: prev.y,
          kind: prev.kind,
          subKind: prev.subKind,
          race: prev.race,
          gender: prev.gender,
          appearance: prev.appearance,
          clanColor: prev.clanColor,
          facing: prev.facing,
          rotation: prev.facing < 0 ? -Math.PI * 0.48 : Math.PI * 0.48,
          scale: 0.95 + Math.random() * 0.2,
          bloodColor,
          duration: 18 + Math.random() * 7,
        });

        const pool = renderer.effectParticles;
        if (pool.length <= 220) {
          for (let p = 0; p < 8; p++) {
            const angle = (Math.random() - 0.5) * Math.PI * 2;
            const speed = 18 + Math.random() * 34;
            pool.push({
              x: prev.x + (Math.random() - 0.5) * 8,
              y: prev.y - 8 + (Math.random() - 0.5) * 8,
              vx: Math.cos(angle) * speed,
              vy: Math.sin(angle) * speed * 0.65 - 8,
              gravity: 80,
              life: 0,
              maxLife: 0.45 + Math.random() * 0.25,
              size: 2.2 + Math.random() * 1.5,
              rot: Math.random() * Math.PI,
              vrot: (Math.random() - 0.5) * 6,
              color: particleColors[p % particleColors.length],
              shape: 'chip',
            });
          }
        }
      }
    });
  }

  renderer.livingEntityNext = renderer.livingEntitySnapshot;
  renderer.livingEntitySnapshot = currentLiving;
}

function updateAndDrawProjectiles(
  ctx: CanvasRenderingContext2D,
  renderer: WorldRenderer,
  dt: number,
  isPointRevealed?: (x: number, y: number) => boolean
): void {
  const list = renderer.projectiles;
  if (list.length === 0) return;

  ctx.save();
  for (let i = list.length - 1; i >= 0; i--) {
    const p = list[i];
    p.life += dt;
    if (p.life >= p.maxLife) {
      list.splice(i, 1);
      continue;
    }

    const t = p.life / p.maxLife;
    const arc = Math.sin(t * Math.PI) * (p.kind === 'magic_bolt' ? 9 : 14);
    const x = p.fromX + (p.toX - p.fromX) * t;
    const y = p.fromY + (p.toY - p.fromY) * t - arc;
    if (isPointRevealed && !isPointRevealed(x, y)) continue;
    const angle = Math.atan2(p.toY - p.fromY, p.toX - p.fromX);

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    if (p.kind === 'magic_bolt') {
      const isArcaneBolt = p.color === '#A855F7';
      if (isArcaneBolt) {
        // Dardo Arcano violeta/ciano do Mago (distinto do dardo verde do Xamã Goblin)
        ctx.fillStyle = 'rgba(168, 85, 247, 0.36)';
        ctx.beginPath();
        ctx.ellipse(-2, 0, 12, 5.4, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#A855F7';
        ctx.strokeStyle = '#3B0764';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.ellipse(2, 0, 6.0, 3.0, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#67E8F9';
        ctx.beginPath();
        ctx.arc(3.4, 0, 1.9, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Orbe/dardo esmeralda arcano do Xamã Goblin
        ctx.fillStyle = 'rgba(74, 222, 128, 0.34)';
        ctx.beginPath();
        ctx.ellipse(-2, 0, 11, 5.2, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#4ADE80';
        ctx.strokeStyle = '#1E5B3A';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.ellipse(2, 0, 5.6, 3.1, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#E6FFE9';
        ctx.beginPath();
        ctx.arc(3.2, 0, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      const isGoldenArrow = p.color === '#FBBF24';
      ctx.strokeStyle = isGoldenArrow ? '#F59E0B' : '#6E4528';
      ctx.lineWidth = isGoldenArrow ? 2.0 : 1.6;
      ctx.beginPath();
      ctx.moveTo(-8, 0);
      ctx.lineTo(7, 0);
      ctx.stroke();

      ctx.fillStyle = isGoldenArrow ? '#FEF08A' : '#C6CFD6';
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(5.5, -2.2);
      ctx.lineTo(5.5, 2.2);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = isGoldenArrow ? '#FDE68A' : '#F2E7CF';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-8, 0);
      ctx.lineTo(-10.5, -2);
      ctx.moveTo(-8, 0);
      ctx.lineTo(-10.5, 2);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}

function updateAndDrawFloatingCombatTexts(
  ctx: CanvasRenderingContext2D,
  renderer: WorldRenderer,
  dt: number,
  isPointRevealed?: (x: number, y: number) => boolean
): void {
  const list = renderer.floatingCombatTexts;
  if (list.length === 0) return;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  for (let i = list.length - 1; i >= 0; i--) {
    const item = list[i];
    item.life += dt;
    if (item.life >= item.maxLife) {
      list.splice(i, 1);
      continue;
    }
    if (isPointRevealed && !isPointRevealed(item.x, item.y)) continue;

    const progress = item.life / item.maxLife;
    const alpha = progress < 0.65 ? 1 : Math.max(0, 1 - (progress - 0.65) / 0.35);
    const drawY = item.y - progress * 22;

    const isCrit = item.outcome === 'crit';
    const fontSize = isCrit ? 11.5 : item.outcome === 'hit' || item.outcome === 'heal' ? 9.5 : 8.5;
    ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;

    const color =
      item.outcome === 'crit'
        ? '#F6C94E'
        : item.outcome === 'heal'
          ? '#82E29E'
          : item.outcome === 'hit'
            ? '#FFF5DF'
            : '#D8CFC0';

    ctx.globalAlpha = alpha;
    ctx.strokeStyle = '#3b2f24';
    ctx.lineWidth = isCrit ? 2.8 : 2.3;
    ctx.strokeText(item.text, item.x, drawY);
    ctx.fillStyle = color;
    ctx.fillText(item.text, item.x, drawY);
  }
  ctx.restore();
}

function updateAndDrawEffectParticles(
  ctx: CanvasRenderingContext2D,
  renderer: WorldRenderer,
  dt: number,
  isPointRevealed?: (x: number, y: number) => boolean
): void {
  const pool = renderer.effectParticles;
  if (pool.length === 0) return;

  ctx.save();
  for (let i = pool.length - 1; i >= 0; i--) {
    const p = pool[i];
    p.life += dt;
    if (p.life >= p.maxLife) {
      pool.splice(i, 1);
      continue;
    }

    p.vy += p.gravity * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rot += p.vrot * dt;
    if (isPointRevealed && !isPointRevealed(p.x, p.y)) continue;

    const alpha = Math.max(0, 1 - p.life / p.maxLife);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.globalAlpha = alpha;

    if (p.shape === 'dust') {
      const radius = p.size * (0.8 + (p.life / p.maxLife) * 0.75);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.shape === 'sparkle') {
      ctx.globalAlpha = alpha * 0.72;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.moveTo(0, -p.size);
      ctx.lineTo(p.size * 0.4, 0);
      ctx.lineTo(0, p.size);
      ctx.lineTo(-p.size * 0.4, 0);
      ctx.closePath();
      ctx.fill();
    } else if (p.shape === 'ripple') {
      const progress = p.life / p.maxLife;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size + progress * 11, (p.size + progress * 11) * 0.55, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.shape === 'heart') {
      const s = p.size;
      ctx.fillStyle = p.color;
      ctx.strokeStyle = 'rgba(59, 47, 36, 0.55)';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(0, s * 0.9);
      ctx.bezierCurveTo(-s * 1.25, s * 0.15, -s * 1.15, -s * 0.95, 0, -s * 0.3);
      ctx.bezierCurveTo(s * 1.15, -s * 0.95, s * 1.25, s * 0.15, 0, s * 0.9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (p.shape === 'leaf') {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size * 1.25, p.size * 0.65, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size * 0.7, -p.size * 0.35, p.size * 1.4, p.size * 0.7);
    }

    ctx.restore();
  }
  ctx.restore();
}

const IS_LITTLE_ENDIAN =
  new Uint8Array(new Uint32Array([0x0a0b0c0d]).buffer)[0] === 0x0d;

function packRgba32(r: number, g: number, b: number, a: number): number {
  return IS_LITTLE_ENDIAN
    ? ((a & 0xff) << 24) | ((b & 0xff) << 16) | ((g & 0xff) << 8) | (r & 0xff)
    : ((r & 0xff) << 24) | ((g & 0xff) << 16) | ((b & 0xff) << 8) | (a & 0xff);
}

const FOG_COLOR_BORDER_BASE = packRgba32(0xd6, 0xc4, 0xa2, 0xff);
const FOG_COLOR_BORDER_INK = packRgba32(0x95, 0x85, 0x6d, 0xff);
const FOG_COLOR_INTERIOR_A = packRgba32(0xea, 0xe1, 0xcc, 0xff);
const FOG_COLOR_INTERIOR_B = packRgba32(0xe0, 0xd4, 0xba, 0xff);

function drawParchmentFog(
  ctx: CanvasRenderingContext2D,
  renderer: WorldRenderer,
  world: WorldState
): void {
  const fog = world.fogOfWar;
  if (!fog) return;

  const cols = fog.cols;
  const rows = fog.rows;
  const scale = 3; // 3x3 pixels por célula -> 180x120 / 300x201 canvas
  const canvasW = cols * scale;
  const canvasH = rows * scale;

  if (!renderer.fogCanvas) {
    renderer.fogCanvas = document.createElement('canvas');
  }
  const fCanvas = renderer.fogCanvas;

  if (
    renderer.fogExploredKey !== fog.exploredData ||
    fCanvas.width !== canvasW ||
    fCanvas.height !== canvasH
  ) {
    if (fCanvas.width !== canvasW || fCanvas.height !== canvasH) {
      fCanvas.width = canvasW;
      fCanvas.height = canvasH;
      renderer.fogImageData = undefined;
      renderer.fogPixels32 = undefined;
    }
    const fCtx = fCanvas.getContext('2d');
    if (fCtx) {
      if (!renderer.fogImageData || !renderer.fogPixels32) {
        const imgData = fCtx.createImageData(canvasW, canvasH);
        renderer.fogImageData = imgData;
        renderer.fogPixels32 = new Uint32Array(imgData.data.buffer);
      }
      const pixels = renderer.fogPixels32;
      pixels.fill(0);

      const bytes = getCachedFogBytes(renderer, world) ?? base64ToUint8Array(fog.exploredData);
      const isExplored = (c: number, r: number): boolean => {
        if (c < 0 || c >= cols || r < 0 || r >= rows) return false;
        const idx = r * cols + c;
        return (bytes[idx >> 3] & (1 << (idx & 7))) !== 0;
      };

      for (let r = 0; r < rows; r++) {
        const baseY = r * scale;
        for (let c = 0; c < cols; c++) {
          if (isExplored(c, r)) continue;
          const baseX = c * scale;

          const hasExploredNeighbor =
            isExplored(c - 1, r) ||
            isExplored(c + 1, r) ||
            isExplored(c, r - 1) ||
            isExplored(c, r + 1);

          if (hasExploredNeighbor) {
            for (let dy = 0; dy < scale; dy++) {
              const rowOff = (baseY + dy) * canvasW + baseX;
              for (let dx = 0; dx < scale; dx++) {
                const isCenter = dx === 1 && dy === 1;
                pixels[rowOff + dx] = isCenter ? FOG_COLOR_BORDER_INK : FOG_COLOR_BORDER_BASE;
              }
            }
          } else {
            const col32 = (c * 17 + r * 31) % 5 === 0 ? FOG_COLOR_INTERIOR_B : FOG_COLOR_INTERIOR_A;
            for (let dy = 0; dy < scale; dy++) {
              const rowOff = (baseY + dy) * canvasW + baseX;
              for (let dx = 0; dx < scale; dx++) {
                pixels[rowOff + dx] = col32;
              }
            }
          }
        }
      }
      fCtx.putImageData(renderer.fogImageData, 0, 0);
    }
    renderer.fogExploredKey = fog.exploredData;
  }

  // A interpolação bilinear da GPU suaviza organicamente as bordas para um esfumado contínuo
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(fCanvas, 0, 0, world.map.width, world.map.height);
  ctx.restore();
}

/**
 * Limpa incondicionalmente todos os caches, pools, snapshots de vida e referências
 * visuais ao trocar de mundo/save (inclusive quando a seed for idêntica ao mundo anterior).
 */
export function resetRendererForWorldChange(renderer: WorldRenderer): void {
  renderer.terrainCache.chunks.forEach((tile) => {
    tile.canvas.width = 0;
    tile.canvas.height = 0;
  });
  renderer.terrainCache.chunks.clear();
  renderer.terrainCache.key = '';
  if (renderer.terrainCache.canvas) {
    renderer.terrainCache.canvas.width = 0;
    renderer.terrainCache.canvas.height = 0;
    renderer.terrainCache.canvas = undefined;
  }
  renderer.lastWorldSeed = undefined;
  renderer.effectParticles.length = 0;
  renderer.projectiles.length = 0;
  renderer.floatingCombatTexts.length = 0;
  renderer.renderList.length = 0;
  renderer.sleepingByHouse.clear();
  renderer.clanById.clear();
  renderer.speechAgents.length = 0;
  renderer.visibleFarmPlots.length = 0;
  renderer.activeSpeechIds.clear();
  renderer.protagonistSet.clear();
  renderer.decorCacheSource = undefined;
  renderer.decorCacheMapRef = undefined;
  renderer.decorCacheSeed = undefined;
  renderer.decorCacheLength = 0;
  renderer.decorCacheCols = 0;
  renderer.decorCacheRows = 0;
  renderer.decorGroundDecals.length = 0;
  renderer.decorSortedProps.length = 0;
  renderer.decorReeds.length = 0;
  renderer.decorGroundDecalsByChunk.length = 0;
  renderer.decorSortedPropsByChunk.length = 0;
  renderer.decorReedsByChunk.length = 0;
  renderer.visibleReedsScratch.length = 0;
  renderer.resourcesCacheSource = undefined;
  renderer.resourcesCacheMapRef = undefined;
  renderer.resourcesCacheSeed = undefined;
  renderer.resourcesCacheLength = 0;
  renderer.resourcesCacheCols = 0;
  renderer.resourcesCacheRows = 0;
  renderer.resourcesByChunk.length = 0;
  renderer.livingEntitySnapshot.clear();
  renderer.livingEntityNext.clear();
  renderer.fogExploredKey = '';
  renderer.fogBytesCacheKey = undefined;
  renderer.fogBytesCache = undefined;
  renderer.warmthAnchorsScratch.length = 0;
  renderer.threatAnchorsScratch.length = 0;
  renderer.speechCandidatesScratch.length = 0;
  renderer.renderedCageIds.clear();
  renderer.captiveByCageId.clear();
  renderer.villageById.clear();
  renderer.villagePropsCacheSig = '';
  renderer.villagePropsCached.length = 0;
  renderer.farmBlocksCacheSource = undefined;
  renderer.farmBlocksCacheSnapshot.length = 0;
  renderer.farmBlocksCached.length = 0;
  renderer.visibleFarmBlocksScratch.length = 0;
  renderer.waterRippleAnchorsScratch.length = 0;
  goldenBurstHistoryByRenderer.delete(renderer);
  resetSurfaceVfxPool(renderer.surfaceVfxPool);
  resetFootstepDustPool(renderer.footstepDustPool);
  resetPaperDollVisualCaches();
  clearTerritorialBorderCache();
  clearCorpses();
  clearTintCache();
}

function ensureFarmBlocksCache(renderer: WorldRenderer, world: WorldState): FarmBlockLayout[] {
  const plots = world.farmPlots;
  const snap = renderer.farmBlocksCacheSnapshot;
  if (renderer.farmBlocksCacheSource === plots && snap.length === plots.length) {
    let unchanged = true;
    for (let i = 0; i < plots.length; i++) {
      const p = plots[i];
      const s = snap[i];
      if (p.id !== s.id || p.villageId !== s.villageId || p.x !== s.x || p.y !== s.y) {
        unchanged = false;
        break;
      }
    }
    if (unchanged) {
      return renderer.farmBlocksCached;
    }
  }

  renderer.farmBlocksCacheSource = plots;
  snap.length = plots.length;
  for (let i = 0; i < plots.length; i++) {
    const p = plots[i];
    snap[i] = { id: p.id, villageId: p.villageId, x: p.x, y: p.y };
  }
  renderer.farmBlocksCached = computeFarmBlockLayouts(plots);
  return renderer.farmBlocksCached;
}

export function renderWorld(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  camera: CameraState,
  renderer: WorldRenderer,
  viewportW: number,
  viewportH: number,
  selection: SelectionTarget,
  rawDt: number
): void {
  // Reset limpo ao trocar de mundo/save (evita cadáveres fantasmas, sangue, VFX e fog de outro mundo)
  if (renderer.lastWorldSeed !== world.seed) {
    resetRendererForWorldChange(renderer);
    renderer.lastWorldSeed = world.seed;
  }

  const dt = Math.min(Math.max(rawDt, 0), 0.05);
  if (world.speed > 0) {
    renderer.animTime += dt * (0.75 + Math.min(world.speed, 3) * 0.25);
  } else {
    renderer.animTime += dt * 0.12;
  }

  if (world.consumedCorpseIds && world.consumedCorpseIds.length > 0) {
    for (let i = 0; i < world.consumedCorpseIds.length; i++) {
      removeCorpse(world.consumedCorpseIds[i]);
    }
    world.consumedCorpseIds.length = 0;
  }

  if (world.speed > 0) {
    updateCorpses(dt);
    trackLivingEntitiesAndRegisterDeaths(renderer, world);
  }

  // Drena sinais visuais de corte de árvore, tombamento e serragem de obra
  if (world.pendingEffects.length > 0) {
    for (let i = 0; i < world.pendingEffects.length; i++) {
      spawnParticlesFromCue(renderer, world.pendingEffects[i], world.time.season);
    }
    world.pendingEffects.length = 0;
  }

  const atmosphere = computeDaylightAtmosphere(world.time.dayProgress);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.fillStyle = '#334131';
  ctx.fillRect(0, 0, viewportW, viewportH);

  ctx.save();
  ctx.translate(viewportW * 0.5, viewportH * 0.5);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-camera.x, -camera.y);

  const viewLeft = camera.x - viewportW / (2 * camera.zoom) - 180;
  const viewRight = camera.x + viewportW / (2 * camera.zoom) + 180;
  const viewTop = camera.y - viewportH / (2 * camera.zoom) - 200;
  const viewBottom = camera.y + viewportH / (2 * camera.zoom) + 200;

  const viewBounds = renderer.viewBoundsScratch;
  viewBounds.left = viewLeft;
  viewBounds.right = viewRight;
  viewBounds.top = viewTop;
  viewBounds.bottom = viewBottom;

  drainCombatTextCues(renderer, world, camera, selection, viewBounds);

  if (world.pendingSurfaceVfx && world.pendingSurfaceVfx.length > 0) {
    for (let i = 0; i < world.pendingSurfaceVfx.length; i++) {
      spawnSurfaceVfx(renderer.surfaceVfxPool, world.pendingSurfaceVfx[i], viewBounds);
    }
    world.pendingSurfaceVfx.length = 0;
  }
  if (world.speed > 0) {
    stepSurfaceVfxPool(renderer.surfaceVfxPool, dt);
  }

  ensureDecorPartitionCache(renderer, world);
  ensureResourcePartitionCache(renderer, world);
  ensureVillagePropsCache(renderer, world);

  const gridDims = getMapGridDims(world.map);
  const minChunkCol = Math.max(
    0,
    Math.min(gridDims.cols - 1, Math.floor((viewLeft - 120) / CHUNK_WIDTH))
  );
  const maxChunkCol = Math.max(
    0,
    Math.min(gridDims.cols - 1, Math.floor((viewRight + 120) / CHUNK_WIDTH))
  );
  const minChunkRow = Math.max(
    0,
    Math.min(gridDims.rows - 1, Math.floor((viewTop - 120) / CHUNK_HEIGHT))
  );
  const maxChunkRow = Math.max(
    0,
    Math.min(gridDims.rows - 1, Math.floor((viewBottom + 120) / CHUNK_HEIGHT))
  );

  // Coleta apenas os juncos dos chunks visíveis sem alocar novos arrays por frame
  const visibleReeds = renderer.visibleReedsScratch;
  visibleReeds.length = 0;
  for (let cr = minChunkRow; cr <= maxChunkRow; cr++) {
    for (let cc = minChunkCol; cc <= maxChunkCol; cc++) {
      const bucket = renderer.decorReedsByChunk[cr * gridDims.cols + cc];
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i++) {
        visibleReeds.push(bucket[i]);
      }
    }
  }

  // Coleta âncoras de ondulação (barco e roda d'água) visíveis reutilizando pool (zero alocações por frame)
  const rippleAnchors = renderer.waterRippleAnchorsScratch;
  let rippleCount = 0;
  const cachedVillageProps = renderer.villagePropsCached;
  for (let i = 0; i < cachedVillageProps.length; i++) {
    const vp = cachedVillageProps[i];
    if (!vp.rippleScale) continue;
    if (
      vp.x < viewLeft - 90 ||
      vp.x > viewRight + 90 ||
      vp.y < viewTop - 90 ||
      vp.y > viewBottom + 90
    ) {
      continue;
    }
    let slot = rippleAnchors[rippleCount];
    if (!slot) {
      slot = { x: 0, y: 0, scale: 1 };
      rippleAnchors.push(slot);
    }
    slot.x = vp.x;
    slot.y = vp.y + 4;
    slot.scale = vp.rippleScale;
    rippleCount += 1;
  }

  // 1. Terreno base pictórico + água viva otimizada + ponte de pedra
  drawTerrain(
    ctx,
    world,
    renderer.terrainCache,
    renderer.animTime,
    viewBounds,
    isSoftwareRenderer(),
    visibleReeds,
    rippleAnchors,
    rippleCount
  );

  const frameFogBytes = getCachedFogBytes(renderer, world);
  const isPointRevealed = (px: number, py: number) =>
    world.divineEyeActive ||
    !world.fogOfWar ||
    isWorldPointExplored(world.fogOfWar, px, py, frameFogBytes);

  // 1b. Decals planos de bioma periférico (particionados por chunk visível)
  for (let cr = minChunkRow; cr <= maxChunkRow; cr++) {
    for (let cc = minChunkCol; cc <= maxChunkCol; cc++) {
      const groundDecals = renderer.decorGroundDecalsByChunk[cr * gridDims.cols + cc];
      if (!groundDecals) continue;
      for (let i = 0; i < groundDecals.length; i++) {
        const p = groundDecals[i];
        if (
          p.x < viewLeft - 60 ||
          p.x > viewRight + 60 ||
          p.y < viewTop - 60 ||
          p.y > viewBottom + 60
        ) {
          continue;
        }
        if (!isPointRevealed(p.x, p.y)) continue;
        drawGroundBiomeDecal(ctx, p, world.time.season);
      }
    }
  }

  // 1c. Hortas retangulares estilo Stardew Valley (layout estável sobre o conjunto completo; recorte só no desenho)
  const allFarmBlocks = ensureFarmBlocksCache(renderer, world);
  const visibleFarmBlocks = renderer.visibleFarmBlocksScratch;
  visibleFarmBlocks.length = 0;
  for (let i = 0; i < allFarmBlocks.length; i++) {
    const block = allFarmBlocks[i];
    if (!isFarmBlockInView(block, viewBounds, 90)) continue;
    let hasRevealedPlot = false;
    for (let j = 0; j < block.plots.length; j++) {
      if (isPointRevealed(block.plots[j].x, block.plots[j].y)) {
        hasRevealedPlot = true;
        break;
      }
    }
    if (!hasRevealedPlot) continue;
    visibleFarmBlocks.push(block);
    drawFarmBlockFenceLayer(ctx, block, 'top');
    drawFarmBlockSoilAndCrops(ctx, block, renderer.animTime, world.time.season, (plot) =>
      isPointRevealed(plot.x, plot.y)
    );
  }

  // 1d. Poças de sangue e corpos temporários no chão (15–25s com fade-out nos últimos 3–5s)
  renderCorpses(
    ctx,
    {
      left: viewLeft,
      right: viewRight,
      top: viewTop,
      bottom: viewBottom,
    },
    isPointRevealed,
    world.time.season
  );

  // Seleciona no máximo 2 elementos simultâneos compartilhados entre balões de fala e etiquetas de habilidade:
  // falas urgentes vencem etiquetas de habilidade e falas comuns do agente selecionado.
  const activeBubbleSelection = selectActiveSurfaceBubbles(
    world,
    camera,
    selection,
    renderer.surfaceVfxPool.skillTags,
    {
      left: viewLeft,
      right: viewRight,
      top: viewTop,
      bottom: viewBottom,
    },
    renderer.activeSpeechIds
  );
  const activeTextSpeechIds = activeBubbleSelection.speechIds;
  const activeSkillTagIndices = activeBubbleSelection.skillTagIndices;

  // Conta quantos moradores estão dormindo dentro de cada casa
  const sleepingMap = renderer.sleepingByHouse;
  sleepingMap.clear();
  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    if (ag.alive && ag.isInsideHouse) {
      const houseId = ag.targetId?.startsWith('str_') ? ag.targetId : ag.homeId;
      if (houseId) {
        sleepingMap.set(houseId, (sleepingMap.get(houseId) ?? 0) + 1);
      }
    }
  }

  // 2. Monta lista Y-sorted obrigatória (ancorada na base real de cada sprite)
  const list = renderer.renderList;
  list.length = 0;

  for (let i = 0; i < world.structures.length; i++) {
    const s = world.structures[i];
    if (s.x < viewLeft || s.x > viewRight || s.y < viewTop || s.y > viewBottom) continue;
    if (
      (s.kind === 'goblin_tent' ||
        s.kind === 'goblin_banner' ||
        s.kind === 'goblin_totem' ||
        s.kind === 'goblin_cage' ||
        s.kind === 'bandit_tent' ||
        s.kind === 'outpost_shelter') &&
      !isPointRevealed(s.x, s.y)
    ) {
      continue;
    }
    list.push({
      sortY: getStructureFootY(s),
      kind: 'structure',
      item: s,
    });
    if (s.kind === 'house' && s.complete && s.level >= 2 && s.backyardKind) {
      const byPos = resolveHouseBackyardPosition(s, world.structures, world.resources);
      list.push({
        sortY: byPos.y + 10,
        kind: 'house_backyard',
        item: { x: byPos.x, y: byPos.y, kind: s.backyardKind },
      });
    }
  }

  for (let i = 0; i < visibleFarmBlocks.length; i++) {
    const block = visibleFarmBlocks[i];
    list.push({
      sortY: block.bottomY + 8,
      kind: 'farm_fence_front',
      item: block,
    });
  }

  for (let i = 0; i < cachedVillageProps.length; i++) {
    const vp = cachedVillageProps[i];
    if (
      vp.x < viewLeft - 90 ||
      vp.x > viewRight + 90 ||
      vp.y < viewTop - 90 ||
      vp.y > viewBottom + 90
    ) {
      continue;
    }
    if (!isPointRevealed(vp.x, vp.y)) continue;
    list.push({ sortY: vp.sortY, kind: 'village_prop', item: vp });
  }

  for (let cr = minChunkRow; cr <= maxChunkRow; cr++) {
    for (let cc = minChunkCol; cc <= maxChunkCol; cc++) {
      const chunkResources = renderer.resourcesByChunk[cr * gridDims.cols + cc];
      if (!chunkResources) continue;
      for (let i = 0; i < chunkResources.length; i++) {
        const r = chunkResources[i];
        if (r.x < viewLeft || r.x > viewRight || r.y < viewTop || r.y > viewBottom) continue;
        if (
          (r.variant === 'swamp' ||
            r.variant === 'amber' ||
            r.variant === 'ash' ||
            r.kind === 'ore_vein_iron' ||
            r.kind === 'ore_vein_arcane') &&
          !isPointRevealed(r.x, r.y)
        ) {
          continue;
        }
        list.push({
          sortY: getResourceFootY(r),
          kind: 'resource',
          item: r,
        });
      }
    }
  }

  for (let cr = minChunkRow; cr <= maxChunkRow; cr++) {
    for (let cc = minChunkCol; cc <= maxChunkCol; cc++) {
      const sortedProps = renderer.decorSortedPropsByChunk[cr * gridDims.cols + cc];
      if (!sortedProps) continue;
      for (let i = 0; i < sortedProps.length; i++) {
        const p = sortedProps[i];
        if (p.kind === 'rock' || p.kind === 'coastal_rock') {
          if (p.x < viewLeft || p.x > viewRight || p.y < viewTop || p.y > viewBottom) continue;
          list.push({ sortY: getDecorFootY(p), kind: 'rock', item: p });
        } else {
          if (
            p.x < viewLeft - 60 ||
            p.x > viewRight + 60 ||
            p.y < viewTop - 60 ||
            p.y > viewBottom + 95
          ) {
            continue;
          }
          if (!isPointRevealed(p.x, p.y)) continue;
          list.push({
            sortY: getDecorFootY(p),
            kind: 'biome_prop',
            item: p,
          });
        }
      }
    }
  }

  const dungeons = world.dungeons ?? [];
  for (let i = 0; i < dungeons.length; i++) {
    const d = dungeons[i];
    if (d.x < viewLeft - 90 || d.x > viewRight + 90 || d.y < viewTop - 90 || d.y > viewBottom + 90) {
      continue;
    }
    if (!isPointRevealed(d.x, d.y)) continue;
    list.push({ sortY: d.y + 12, kind: 'dungeon', item: d });
  }

  const statues = world.lostGodStatues ?? [];
  for (let i = 0; i < statues.length; i++) {
    const st = statues[i];
    if (st.x < viewLeft - 90 || st.x > viewRight + 90 || st.y < viewTop - 90 || st.y > viewBottom + 90) {
      continue;
    }
    if (!isPointRevealed(st.x, st.y)) continue;
    list.push({ sortY: st.y + 12, kind: 'lost_god_statue', item: st });
  }

  for (let i = 0; i < world.animals.length; i++) {
    const a = world.animals[i];
    if (a.x < viewLeft || a.x > viewRight || a.y < viewTop || a.y > viewBottom) continue;
    list.push({ sortY: a.y, kind: 'animal', item: a });
  }

  const monsters = world.monsters ?? [];
  for (let i = 0; i < monsters.length; i++) {
    const m = monsters[i];
    if (m.x < viewLeft - 60 || m.x > viewRight + 60 || m.y < viewTop - 60 || m.y > viewBottom + 60) {
      continue;
    }
    if (!isPointRevealed(m.x, m.y)) continue;
    list.push({ sortY: m.y, kind: 'monster', item: m });
  }

  const lootPouches = world.lootPouches ?? [];
  for (let i = 0; i < lootPouches.length; i++) {
    const p = lootPouches[i];
    if (p.claimed) continue;
    if (p.x < viewLeft - 30 || p.x > viewRight + 30 || p.y < viewTop - 30 || p.y > viewBottom + 30) {
      continue;
    }
    if (!isPointRevealed(p.x, p.y)) continue;
    list.push({ sortY: p.y + 4, kind: 'loot_pouch', item: p });
  }

  const caravan = world.merchantCaravan;
  if (
    caravan &&
    caravan.x >= viewLeft - 90 &&
    caravan.x <= viewRight + 90 &&
    caravan.y >= viewTop - 90 &&
    caravan.y <= viewBottom + 90 &&
    isPointRevealed(caravan.x, caravan.y)
  ) {
    list.push({ sortY: caravan.y + 18, kind: 'caravan', item: caravan });
  }

  const interCaravans = world.interVillageCaravans ?? [];
  for (let i = 0; i < interCaravans.length; i++) {
    const ivc = interCaravans[i];
    if (
      ivc.x >= viewLeft - 60 &&
      ivc.x <= viewRight + 60 &&
      ivc.y >= viewTop - 60 &&
      ivc.y <= viewBottom + 60 &&
      isPointRevealed(ivc.x, ivc.y)
    ) {
      list.push({ sortY: ivc.y + 6, kind: 'inter_village_caravan', item: ivc });
    }
  }

  // v0.29.3: Visitante pacífico, visita inter-vilas e pets comunitários (zero alocações extras)
  const peacefulVisitor = getActivePeacefulVisitor(world);
  if (
    peacefulVisitor &&
    peacefulVisitor.x >= viewLeft - 50 &&
    peacefulVisitor.x <= viewRight + 50 &&
    peacefulVisitor.y >= viewTop - 50 &&
    peacefulVisitor.y <= viewBottom + 50 &&
    isPointRevealed(peacefulVisitor.x, peacefulVisitor.y)
  ) {
    list.push({ sortY: peacefulVisitor.y, kind: 'peaceful_visitor', item: peacefulVisitor });
  }

  const interVisit = getActiveInterVillageVisit(world);
  if (
    interVisit &&
    interVisit.x >= viewLeft - 50 &&
    interVisit.x <= viewRight + 50 &&
    interVisit.y >= viewTop - 50 &&
    interVisit.y <= viewBottom + 50 &&
    isPointRevealed(interVisit.x, interVisit.y)
  ) {
    list.push({ sortY: interVisit.y, kind: 'inter_village_visit', item: interVisit });
  }

  const villagePets = world.villagePets;
  if (villagePets && villagePets.length > 0) {
    for (let i = 0; i < villagePets.length; i++) {
      const pet = villagePets[i];
      if (
        pet.x >= viewLeft - 35 &&
        pet.x <= viewRight + 35 &&
        pet.y >= viewTop - 35 &&
        pet.y <= viewBottom + 35 &&
        isPointRevealed(pet.x, pet.y)
      ) {
        list.push({ sortY: pet.y, kind: 'village_pet', item: pet });
      }
    }
  }

  const renderedCageIds = renderer.renderedCageIds;
  renderedCageIds.clear();
  const captiveByCageId = renderer.captiveByCageId;
  captiveByCageId.clear();
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (entry.kind === 'structure' && entry.item.kind === 'goblin_cage') {
      renderedCageIds.add(entry.item.id);
    }
  }
  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    if (!ag.alive || ag.isInsideHouse || ag.inDungeonId || isNemesisHidden(ag, world)) continue;
    if (ag.captiveInStructureId && renderedCageIds.has(ag.captiveInStructureId)) {
      captiveByCageId.set(ag.captiveInStructureId, ag);
      continue;
    }
    if ((ag.species === 'goblin' || ag.species === 'bandit') && !isPointRevealed(ag.x, ag.y)) continue;
    if (ag.activeCamp) {
      if (
        ag.activeCamp.x < viewLeft - 60 ||
        ag.activeCamp.x > viewRight + 60 ||
        ag.activeCamp.y < viewTop - 60 ||
        ag.activeCamp.y > viewBottom + 60
      ) {
        continue;
      }
      list.push({ sortY: ag.activeCamp.y + 14, kind: 'camp_tent', item: ag });
      continue;
    }
    if (ag.x < viewLeft || ag.x > viewRight || ag.y < viewTop || ag.y > viewBottom) continue;
    list.push({ sortY: ag.y, kind: 'agent', item: ag });
  }

  list.sort((a, b) => a.sortY - b.sortY);

  const clanById = renderer.clanById;
  clanById.clear();
  let firstAliveClan: Clan | null = null;
  for (let i = 0; i < world.clans.length; i++) {
    const clan = world.clans[i];
    clanById.set(clan.id, clan);
    if (!firstAliveClan && !clan.extinct) {
      firstAliveClan = clan;
    }
  }

  const villageById = renderer.villageById;
  villageById.clear();
  const villages = world.villages ?? [];
  for (let i = 0; i < villages.length; i++) {
    const vl = villages[i];
    villageById.set(vl.id, vl);
  }

  // Pré-indexação 1x por frame para linguagem corporal (elimina varredura O(N*M) por agente no hot loop)
  const isWinterFrame = world.time.season === 'Inverno';
  const isSummerFrame = world.time.season === 'Verão';
  const isHeatwaveFrame = world.naturalWeather?.kind === 'heatwave_drought';
  const isHeavyStormFrame =
    world.divineWeather?.kind === 'controlled_storm' ||
    world.naturalWeather?.kind === 'severe_storm' ||
    world.naturalWeather?.kind === 'passing_hurricane';
  const warmthAnchors = renderer.warmthAnchorsScratch;
  warmthAnchors.length = 0;
  if (isWinterFrame) {
    for (let sIdx = 0; sIdx < world.structures.length; sIdx++) {
      const st = world.structures[sIdx];
      if (st.kind === 'campfire' || (st.kind === 'house' && st.complete)) {
        warmthAnchors.push({ x: st.x, y: st.y });
      }
    }
  }
  const threatAnchors = renderer.threatAnchorsScratch;
  threatAnchors.length = 0;
  const monsFrame = world.monsters ?? [];
  for (let mIdx = 0; mIdx < monsFrame.length; mIdx++) {
    const mo = monsFrame[mIdx];
    if (mo.state !== 'dead' && mo.hp > 0) {
      threatAnchors.push({ x: mo.x, y: mo.y });
    }
  }
  if (world.activeGoblinRaid) {
    for (let gIdx = 0; gIdx < world.agents.length; gIdx++) {
      const gob = world.agents[gIdx];
      if (gob.alive && gob.species === 'goblin' && gob.goblinRaidState === 'raiding') {
        threatAnchors.push({ x: gob.x, y: gob.y });
      }
    }
  }

  // 3. Renderização Y-sorted (limita bolhas sociais genéricas •• a no máx. 3 por frame fora de zoom próximo/seleção)
  let drawnSocialBubbles = 0;
  const MAX_SOCIAL_BUBBLES_PER_FRAME = 3;
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    switch (entry.kind) {
      case 'structure': {
        let bannerCrest = null;
        if (entry.item.kind === 'clan_banner') {
          const targetClan = clanById.get(entry.item.clanId ?? entry.item.villageId) ?? firstAliveClan;
          bannerCrest = targetClan && !targetClan.extinct ? targetClan.crest : null;
        } else if (entry.item.kind === 'memorial_family_tomb') {
          const targetClan = entry.item.memorialClanId ? clanById.get(entry.item.memorialClanId) : null;
          bannerCrest = targetClan ? targetClan.crest : null;
        }
        const v = entry.item.villageId ? villageById.get(entry.item.villageId) : undefined;
        const captiveAgent =
          entry.item.kind === 'goblin_cage'
            ? captiveByCageId.get(entry.item.id) ??
              (entry.item.captiveAgentId
                ? world.agents.find((a) => a.id === entry.item.captiveAgentId && a.alive) ?? null
                : null)
            : null;
        const captiveSelected =
          Boolean(captiveAgent) &&
          selection?.type === 'agent' &&
          selection.id === captiveAgent?.id;
        drawStructure(
          ctx,
          entry.item,
          renderer.animTime,
          world.time.season,
          selection?.type === 'structure' && selection.id === entry.item.id,
          atmosphere.nightStrength,
          sleepingMap.get(entry.item.id) ?? 0,
          bannerCrest,
          v?.race,
          captiveAgent,
          captiveSelected,
          v ? getVillageRealmIdentity(v, world.villages) : null
        );
        break;
      }
      case 'lost_god_statue':
        drawLostGodStatue(
          ctx,
          entry.item,
          renderer.animTime,
          world.time.season,
          selection?.type === 'lost_god_statue' && selection.id === entry.item.id
        );
        break;
      case 'dungeon':
        drawDungeonSite(
          ctx,
          entry.item,
          renderer.animTime,
          world.time.season,
          selection?.type === 'dungeon' && selection.id === entry.item.id
        );
        break;
      case 'resource':
        drawResourceNode(ctx, entry.item, renderer.animTime, world.time.season);
        break;
      case 'rock':
        drawPaintedRock(ctx, entry.item, world.time.season);
        break;
      case 'biome_prop':
        drawBiomeDecorProp(ctx, entry.item, renderer.animTime, world.time.season);
        break;
      case 'animal': {
        const animalAltitude = entry.item.altitude ?? 0;
        if (
          world.speed > 0 &&
          entry.item.state !== 'dead' &&
          animalAltitude <= 2 &&
          (entry.item.state === 'wandering' ||
            entry.item.state === 'fleeing' ||
            entry.item.state === 'fighting')
        ) {
          const inWater = isPointInWater(entry.item.x, entry.item.y, world.map, 2);
          const isHeavyAnimal =
            entry.item.species === 'boar' ||
            entry.item.species === 'bear' ||
            entry.item.species === 'elk';
          if (inWater || isHeavyAnimal) {
            emitFootstepDustOrSplash(
              renderer.footstepDustPool,
              `an_${entry.item.id}`,
              entry.item.walkPhase,
              entry.item.x,
              entry.item.y,
              inWater,
              inWater ? 2.6 : 2.8,
              viewBounds
            );
          }
        }
        drawAnimal(ctx, entry.item, renderer.animTime);
        break;
      }
      case 'monster': {
        if (
          world.speed > 0 &&
          entry.item.state !== 'dead' &&
          (entry.item.state === 'patrolling' ||
            entry.item.state === 'chasing' ||
            entry.item.state === 'fleeing')
        ) {
          const isHeavyMonster =
            entry.item.isBoss ||
            entry.item.species === 'troll' ||
            entry.item.species === 'ancient_troll' ||
            entry.item.species === 'golem' ||
            entry.item.species === 'earth_elemental' ||
            entry.item.species === 'animated_armor' ||
            entry.item.species === 'shambling_mound';
          const inWater = isPointInWater(entry.item.x, entry.item.y, world.map, 2);
          if (inWater || isHeavyMonster) {
            emitFootstepDustOrSplash(
              renderer.footstepDustPool,
              `m_${entry.item.id}`,
              entry.item.walkPhase,
              entry.item.x,
              entry.item.y,
              inWater,
              isHeavyMonster ? 4.0 : 3.0,
              viewBounds
            );
          }
        }
        drawMonster(
          ctx,
          entry.item,
          renderer.animTime,
          selection?.type === 'monster' && selection.id === entry.item.id,
          getEntityVisualRecoil(renderer.surfaceVfxPool, entry.item.id)
        );
        break;
      }
      case 'loot_pouch':
        drawLootPouch(ctx, entry.item, renderer.animTime);
        break;
      case 'caravan':
        if (
          world.speed > 0 &&
          (entry.item.phase === 'arriving' || entry.item.phase === 'departing')
        ) {
          emitFootstepDustOrSplash(
            renderer.footstepDustPool,
            `car_${entry.item.id}`,
            renderer.animTime * 4.8,
            entry.item.x - entry.item.facing * 24,
            entry.item.y + 12,
            false,
            4.2,
            viewBounds
          );
        }
        drawMerchantCaravan(
          ctx,
          entry.item,
          renderer.animTime,
          world.time.season,
          selection?.type === 'caravan' && selection.id === entry.item.id,
          atmosphere.nightStrength
        );
        break;
      case 'inter_village_caravan': {
        if (world.speed > 0) {
          emitFootstepDustOrSplash(
            renderer.footstepDustPool,
            `ivc_${entry.item.id}`,
            renderer.animTime * 5.0,
            entry.item.x,
            entry.item.y + 4,
            isPointInWater(entry.item.x, entry.item.y, world.map, 2),
            3.2,
            viewBounds
          );
        }
        const fromV = villageById.get(entry.item.fromVillageId);
        const toV = villageById.get(entry.item.toVillageId);
        const startX = entry.item.returning ? toV?.centerX : fromV?.centerX;
        const destX = entry.item.returning ? fromV?.centerX : toV?.centerX;
        const facing: 1 | -1 = destX !== undefined && startX !== undefined && destX < startX ? -1 : 1;
        drawInterVillageCaravan(ctx, entry.item, renderer.animTime, facing);
        break;
      }
      case 'peaceful_visitor':
        drawTravelerNpc(
          ctx,
          entry.item.x,
          entry.item.y,
          entry.item.facing,
          entry.item.walkPhase,
          entry.item.cloakColor,
          entry.item.role === 'bard' ? '♪' : entry.item.role === 'pilgrim' ? '✦' : '⚑',
          world.showActionBubbles !== false && camera.zoom >= 1.1 ? entry.item.speech : null,
          renderer.animTime,
          world.time.season,
          `pv_${entry.item.id}`
        );
        break;
      case 'inter_village_visit':
        drawTravelerNpc(
          ctx,
          entry.item.x,
          entry.item.y,
          entry.item.facing,
          entry.item.walkPhase,
          entry.item.cloakColor,
          entry.item.relationLabel === 'parente' ? '♥' : '❖',
          world.showActionBubbles !== false && camera.zoom >= 1.1 ? entry.item.speech : null,
          renderer.animTime,
          world.time.season,
          `ivv_${entry.item.id}`
        );
        break;
      case 'village_pet':
        drawVillagePet(ctx, entry.item, renderer.animTime, camera.zoom);
        break;
      case 'farm_fence_front':
        drawFarmBlockFenceLayer(ctx, entry.item, 'front');
        break;
      case 'house_backyard':
        drawHouseBackyardProp(
          ctx,
          entry.item.x,
          entry.item.y,
          entry.item.kind,
          world.time.season,
          renderer.animTime
        );
        break;
      case 'village_prop':
        if (entry.item.kind === 'water_wheel') {
          drawWaterWheelProp(ctx, entry.item.x, entry.item.y, renderer.animTime, entry.item.flipX);
        } else {
          drawVillageProp(
            ctx,
            entry.item.kind,
            entry.item.x,
            entry.item.y,
            renderer.animTime,
            atmosphere.nightStrength,
            entry.item.flipX
          );
        }
        break;
      case 'camp_tent':
        if (entry.item.activeCamp) {
          drawCampTent(
            ctx,
            entry.item.activeCamp,
            renderer.animTime,
            world.time.season,
            selection?.type === 'agent' && selection.id === entry.item.id,
            atmosphere.nightStrength
          );
        }
        break;
      case 'agent': {
        const clan = entry.item.clanId ? clanById.get(entry.item.clanId) : undefined;
        const isSelectedAgent = selection?.type === 'agent' && selection.id === entry.item.id;
        let allowSocialBubble = true;
        if (
          entry.item.action === 'socializing' &&
          !isSelectedAgent &&
          camera.zoom < 1.25 &&
          !activeTextSpeechIds.has(entry.item.id)
        ) {
          if (drawnSocialBubbles < MAX_SOCIAL_BUBBLES_PER_FRAME) {
            drawnSocialBubbles += 1;
          } else {
            allowSocialBubble = false;
          }
        }
        const bl = renderer.bodyLanguageScratch;
        let nearWarmth = false;
        if (isWinterFrame && !entry.item.activeCamp && warmthAnchors.length > 0) {
          const warmR2 = 135 * 135;
          for (let wIdx = 0; wIdx < warmthAnchors.length; wIdx++) {
            const wa = warmthAnchors[wIdx];
            const dx = wa.x - entry.item.x;
            const dy = wa.y - entry.item.y;
            if (dx * dx + dy * dy <= warmR2) {
              nearWarmth = true;
              break;
            }
          }
        }
        let alertFacing: 1 | -1 | null = null;
        if (
          entry.item.species === 'human' &&
          threatAnchors.length > 0 &&
          entry.item.vx * entry.item.vx + entry.item.vy * entry.item.vy <= 16
        ) {
          let closestDistSq = 220 * 220;
          for (let tIdx = 0; tIdx < threatAnchors.length; tIdx++) {
            const th = threatAnchors[tIdx];
            const dx = th.x - entry.item.x;
            const dy = th.y - entry.item.y;
            const dSq = dx * dx + dy * dy;
            if (dSq < closestDistSq) {
              closestDistSq = dSq;
              alertFacing = th.x >= entry.item.x ? 1 : -1;
            }
          }
        }
        bl.isColdOutdoors =
          isWinterFrame &&
          !entry.item.activeCamp &&
          !nearWarmth &&
          !isSacredProphet(entry.item);
        bl.isHeavyStorm = isHeavyStormFrame;
        bl.isIntenseHeat =
          (isHeatwaveFrame || isSummerFrame) &&
          !isHeavyStormFrame &&
          atmosphere.nightStrength < 0.35 &&
          !entry.item.activeCamp;
        bl.alertFacing = alertFacing;
        bl.showSweatDrop =
          Boolean(bl.isIntenseHeat) &&
          entry.item.species === 'human' &&
          entry.item.needs.energy < 42;

        if (
          world.speed > 0 &&
          entry.item.vx * entry.item.vx + entry.item.vy * entry.item.vy > 16
        ) {
          const inWater = isPointInWater(entry.item.x, entry.item.y, world.map, 2);
          const isHeavyWalker =
            entry.item.race === 'dwarf' ||
            entry.item.race === 'orc' ||
            entry.item.goblinRole === 'hobgoblin';
          if (inWater || isHeavyWalker) {
            emitFootstepDustOrSplash(
              renderer.footstepDustPool,
              `ag_${entry.item.id}`,
              entry.item.walkPhase,
              entry.item.x,
              entry.item.y,
              inWater,
              isHeavyWalker ? 3.2 : 2.6,
              viewBounds
            );
          }
        }

        drawAgent(
          ctx,
          entry.item,
          renderer.animTime,
          isSelectedAgent,
          world.time.season,
          activeTextSpeechIds.has(entry.item.id),
          clan?.crest ?? null,
          clan?.leaderId === entry.item.id,
          allowSocialBubble,
          world.showActionBubbles !== false,
          bl,
          getEntityVisualRecoil(renderer.surfaceVfxPool, entry.item.id)
        );
        break;
      }
    }
  }

  // 3b. Névoa de Guerra / Pergaminho de Exploração sobre áreas inexploradas
  if (!world.divineEyeActive && world.fogOfWar) {
    drawParchmentFog(ctx, renderer, world);
  }

  // 3b2. Camada superior limpa de Nêmesis (letreiro unificado abaixo dos pés + insígnia discreta acima da cabeça)
  drawNemesisWorldOverlays(
    ctx,
    world,
    selection?.type === 'agent' ? selection.id : null,
    camera.zoom,
    activeTextSpeechIds,
    viewBounds,
    isPointRevealed,
    renderer.animTime
  );

  // 3c. Camada superior limpa para os balões de fala em texto (máx. 2, sem sobreposição e presos dentro da tela)
  if (activeTextSpeechIds.size > 0 && world.showActionBubbles !== false) {
    const speechAgents = renderer.speechAgents;
    speechAgents.length = 0;
    for (let i = 0; i < world.agents.length; i++) {
      if (activeTextSpeechIds.has(world.agents[i].id)) {
        speechAgents.push(world.agents[i]);
      }
    }
    const halfViewW = viewportW / (2 * camera.zoom);
    const halfViewH = viewportH / (2 * camera.zoom);
    const edgePad = 10 / Math.max(0.5, camera.zoom);
    drawAgentSpeechOverlays(ctx, speechAgents, renderer.animTime, {
      minX: camera.x - halfViewW + edgePad,
      maxX: camera.x + halfViewW - edgePad,
      minY: camera.y - halfViewH + edgePad,
    });
  }

  // 4. Poeira de passos/água rasa, VFX de combate na superfície, flechas, textos flutuantes e etiquetas de habilidade (com gate de névoa)
  stepAndDrawFootstepDust(ctx, renderer.footstepDustPool, world.speed > 0 ? dt : 0, viewBounds, isPointRevealed);
  drawSurfaceVfxPool(ctx, renderer.surfaceVfxPool, viewBounds, isPointRevealed);
  updateAndDrawEffectParticles(ctx, renderer, dt, isPointRevealed);
  updateAndDrawProjectiles(ctx, renderer, dt, isPointRevealed);
  updateAndDrawFloatingCombatTexts(ctx, renderer, dt, isPointRevealed);
  if (activeSkillTagIndices.length > 0 && world.showActionBubbles !== false) {
    const halfViewW = viewportW / (2 * camera.zoom);
    const halfViewH = viewportH / (2 * camera.zoom);
    const edgePad = 10 / Math.max(0.5, camera.zoom);
    const clampBounds = {
      minX: camera.x - halfViewW + edgePad,
      maxX: camera.x + halfViewW - edgePad,
      minY: camera.y - halfViewH + edgePad,
    };
    for (let i = 0; i < activeSkillTagIndices.length; i++) {
      const tag = renderer.surfaceVfxPool.skillTags[activeSkillTagIndices[i]];
      if (tag && tag.active && isPointRevealed(tag.x, tag.y + 42)) {
        drawSurfaceSkillTag(ctx, tag, clampBounds);
      }
    }
  }

  // 4b. Micro-vida ambiental em pools fixos pré-alocados (zero GC por frame)
  updateAmbientLife(
    renderer.ambientLife,
    world,
    renderer.animTime,
    world.speed > 0 ? dt : 0,
    atmosphere.nightStrength
  );
  drawAmbientLife(
    ctx,
    renderer.ambientLife,
    {
      left: viewLeft,
      right: viewRight,
      top: viewTop,
      bottom: viewBottom,
    },
    renderer.animTime,
    isPointRevealed
  );

  // 5. Partículas atmosféricas sazonais ancoradas ao viewport ativo da câmera
  drawSeasonalParticles(
    ctx,
    renderer,
    {
      left: viewLeft,
      right: viewRight,
      top: viewTop,
      bottom: viewBottom,
    },
    world.time.season,
    dt,
    world.speed
  );

  ctx.restore();

  // 6. Camada de iluminação contínua Dia/Noite + clima (sem overdraw duplo chuva/tempestade) + halos quentes
  ctx.save();
  if (atmosphere.tintAlpha > 0.001) {
    ctx.fillStyle = atmosphere.tintColor;
    ctx.fillRect(0, 0, viewportW, viewportH);
  }

  // Escolhe no máximo 1 overlay de precipitação (o mais intenso) evitando duplicar fillRect + 88 streaks
  let precipKind: 'none' | 'rain' | 'storm' | 'hurricane' = 'none';
  let precipFade = 0;
  if (world.naturalWeather) {
    const nw = world.naturalWeather;
    const nwFade = Math.min(1, nw.remainingSeconds / 3);
    if (nw.kind === 'heatwave_drought') {
      ctx.fillStyle = `rgba(180, 110, 35, ${(0.14 * nwFade).toFixed(3)})`;
      ctx.fillRect(0, 0, viewportW, viewportH);
    } else if (nw.kind === 'passing_hurricane') {
      precipKind = 'hurricane';
      precipFade = nwFade;
    } else {
      precipKind = 'storm';
      precipFade = nwFade;
    }
  }
  if (world.divineWeather) {
    const dwFade = Math.min(1, world.divineWeather.remainingSeconds / 3);
    const dwKind = world.divineWeather.kind === 'controlled_storm' ? 'storm' : 'rain';
    const rank = { none: 0, rain: 1, storm: 2, hurricane: 3 };
    if (rank[dwKind] > rank[precipKind] || (rank[dwKind] === rank[precipKind] && dwFade > precipFade)) {
      precipKind = dwKind;
      precipFade = dwFade;
    }
  }

  if (precipKind !== 'none' && precipFade > 0.01) {
    const isHurricane = precipKind === 'hurricane';
    const isStorm = precipKind === 'storm' || isHurricane;
    ctx.fillStyle = isHurricane
      ? `rgba(24, 36, 52, ${(0.28 * precipFade).toFixed(3)})`
      : isStorm
        ? `rgba(28, 42, 58, ${(0.24 * precipFade).toFixed(3)})`
        : `rgba(42, 92, 96, ${(0.14 * precipFade).toFixed(3)})`;
    ctx.fillRect(0, 0, viewportW, viewportH);

    // Máximo rigoroso de <= 44 linhas móveis para 60 FPS móvel
    const streakCount = isStorm ? 44 : 36;
    const t = renderer.animTime;
    const speedX = isHurricane ? 320 : isStorm ? 210 : 120;
    const speedY = isHurricane ? 520 : isStorm ? 500 : 380;
    const dxLine = isHurricane ? 14 : isStorm ? 8 : 4;
    const dyLine = isHurricane ? 18 : isStorm ? 16 : 12;
    ctx.strokeStyle = isHurricane
      ? `rgba(224, 242, 254, ${(0.44 * precipFade).toFixed(3)})`
      : isStorm
        ? `rgba(214, 232, 248, ${(0.42 * precipFade).toFixed(3)})`
        : `rgba(202, 238, 244, ${(0.36 * precipFade).toFixed(3)})`;
    ctx.lineWidth = isHurricane ? 1.5 : isStorm ? 1.35 : 1.1;
    ctx.beginPath();
    for (let i = 0; i < streakCount; i++) {
      const rx = ((i * 97 + t * speedX) % (viewportW + 80)) - 40;
      const ry = ((i * 151 + t * speedY) % (viewportH + 60)) - 30;
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - dxLine, ry + dyLine);
    }
    ctx.stroke();
  }

  // Atmosfera carmesim leve da Lua de Sangue (zero ctx.filter / zero shadowBlur)
  if (world.activeWorldEvent?.kind === 'blood_moon') {
    const pulse = 0.03 * Math.sin(renderer.animTime * 2.2);
    const alpha = Math.max(0.08, (atmosphere.nightStrength > 0.25 ? 0.21 : 0.11) + pulse);
    ctx.fillStyle = `rgba(116, 20, 32, ${alpha.toFixed(3)})`;
    ctx.fillRect(0, 0, viewportW, viewportH);
  }

  let festivalCampfireId: string | null = null;
  // Brilho festivo e faíscas douradas ao redor da fogueira durante o Festival Sazonal
  if (world.activeFestival) {
    const campfire = world.structures.find((s) => s.kind === 'campfire');
    if (
      campfire &&
      campfire.x >= viewLeft - 140 &&
      campfire.x <= viewRight + 140 &&
      campfire.y >= viewTop - 140 &&
      campfire.y <= viewBottom + 140 &&
      isPointRevealed(campfire.x, campfire.y)
    ) {
      festivalCampfireId = campfire.id;
      ctx.save();
      ctx.translate(viewportW * 0.5, viewportH * 0.5);
      ctx.scale(camera.zoom, camera.zoom);
      ctx.translate(-camera.x, -camera.y);
      ctx.globalCompositeOperation = 'lighter';
      const pulse = 1 + Math.sin(renderer.animTime * 4.5) * 0.06;
      drawWarmRadialGlow(ctx, campfire.x, campfire.y - 6, 122 * pulse, 84 * pulse, 0.16);
      for (let i = 0; i < 8; i++) {
        const phase = renderer.animTime * 1.6 + i * 0.65;
        const ang = phase * 0.7 + i * 0.78;
        const radius = 26 + ((i * 19) % 48);
        const sx = campfire.x + Math.cos(ang) * radius;
        const sy = campfire.y - 12 - ((phase * 18) % 44);
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 224, 122, 0.54)' : 'rgba(255, 176, 86, 0.48)';
        ctx.beginPath();
        ctx.arc(sx, sy, i % 3 === 0 ? 2.0 : 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // v0.29.2: Ritos visuais breves (4–5s) próximos à fogueira (casamento, nascimento, maioridade)
  for (let vi = 0; vi < world.villages.length; vi++) {
    const rite = getActiveVillageRite(world.villages[vi], world);
    if (!rite) continue;
    if (
      rite.x < viewLeft - 120 ||
      rite.x > viewRight + 120 ||
      rite.y < viewTop - 120 ||
      rite.y > viewBottom + 120 ||
      !isPointRevealed(rite.x, rite.y)
    ) {
      continue;
    }
    const fade = Math.min(1, rite.remainingSec / 1.0, (rite.durationSec - rite.remainingSec) / 0.5 + 0.2);
    ctx.save();
    ctx.translate(viewportW * 0.5, viewportH * 0.5);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);
    ctx.globalCompositeOperation = 'lighter';
    if (atmosphere.nightStrength <= 0.12) {
      drawWarmRadialGlow(ctx, rite.x, rite.y - 6, 86, 58, 0.14 * fade);
    }
    const petalColor =
      rite.kind === 'wedding'
        ? `rgba(244, 158, 178, ${(0.62 * fade).toFixed(2)})`
        : rite.kind === 'birth'
          ? `rgba(176, 224, 248, ${(0.58 * fade).toFixed(2)})`
          : `rgba(248, 212, 118, ${(0.62 * fade).toFixed(2)})`;
    ctx.fillStyle = petalColor;
    for (let i = 0; i < 5; i++) {
      const ang = renderer.animTime * 1.4 + i * 1.256;
      const rx = rite.x + Math.cos(ang) * (20 + (i % 3) * 11);
      const ry = rite.y - 10 - ((renderer.animTime * 14 + i * 8) % 34);
      ctx.beginPath();
      ctx.arc(rx, ry, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // v0.29.3: Marcador sutil de pedrinhas/flores em locais de milagres positivos recentes (<= 12 dias)
  const miracles = world.miracleMemories;
  if (miracles && miracles.length > 0) {
    let drewAnyMiracle = false;
    for (let mi = 0; mi < miracles.length; mi++) {
      const m = miracles[mi];
      if (!m.positive || world.time.totalDays - m.day > 12) continue;
      if (
        m.x < viewLeft - 40 ||
        m.x > viewRight + 40 ||
        m.y < viewTop - 40 ||
        m.y > viewBottom + 40 ||
        !isPointRevealed(m.x, m.y)
      ) {
        continue;
      }
      if (!drewAnyMiracle) {
        ctx.save();
        ctx.translate(viewportW * 0.5, viewportH * 0.5);
        ctx.scale(camera.zoom, camera.zoom);
        ctx.translate(-camera.x, -camera.y);
        drewAnyMiracle = true;
      }
      // Pedrinhas votivas + 2 flores douradas discretas (zero ctx.filter / shadowBlur)
      ctx.fillStyle = '#c8bfa8';
      ctx.strokeStyle = '#3b2f24';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.ellipse(m.x - 6, m.y + 2, 3.0, 2.0, 0, 0, Math.PI * 2);
      ctx.ellipse(m.x + 5, m.y + 3, 2.6, 1.8, 0, 0, Math.PI * 2);
      ctx.ellipse(m.x, m.y - 3, 2.8, 1.9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f6d167';
      ctx.beginPath();
      ctx.arc(m.x - 2, m.y + 1, 1.7, 0, Math.PI * 2);
      ctx.arc(m.x + 3, m.y - 1, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
    if (drewAnyMiracle) {
      ctx.restore();
    }
  }

  if (atmosphere.nightStrength > 0.08) {
    ctx.translate(viewportW * 0.5, viewportH * 0.5);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);
    ctx.globalCompositeOperation = 'lighter';

    const n = atmosphere.nightStrength;
    const flicker = 1 + Math.sin(renderer.animTime * 9) * 0.04;
    const lightLeft = viewLeft - 180;
    const lightRight = viewRight + 180;
    const lightTop = viewTop - 180;
    const lightBottom = viewBottom + 180;

    for (let i = 0; i < world.structures.length; i++) {
      const s = world.structures[i];
      if (s.x < lightLeft || s.x > lightRight || s.y < lightTop || s.y > lightBottom) {
        continue;
      }
      if (!isPointRevealed(s.x, s.y)) continue;
      if (s.kind === 'campfire') {
        if (s.id === festivalCampfireId) continue;
        const rad = 148 * flicker;
        drawWarmRadialGlow(ctx, s.x, s.y - 2, rad, rad, 0.30 * n);
      } else if (s.kind === 'house' && s.complete) {
        const gx = s.level === 1 ? s.x - 16 : s.x + 2;
        const gy = s.level === 1 ? s.y + 6 : s.y - 6;
        const rad = s.level === 1 ? 76 : 98;
        drawWarmRadialGlow(ctx, gx, gy, rad, rad, 0.22 * n);
      } else if (s.kind === 'blacksmith_forge' && s.complete) {
        const rad = 112 * flicker;
        drawWarmRadialGlow(ctx, s.x + 8, s.y - 6, rad, rad, 0.29 * n);
      } else if (s.kind === 'adventurer_guild' && s.complete) {
        const rad = 114;
        drawWarmRadialGlow(ctx, s.x, s.y - 8, rad, rad, 0.24 * n);
      } else if (s.kind === 'herbalist_hut' && s.complete) {
        const rad = 84;
        drawWarmRadialGlow(ctx, s.x, s.y - 4, rad, rad, 0.21 * n);
      } else if (s.kind === 'market_stall' && s.complete) {
        const gx = s.x + 35;
        const gy = s.y - 22;
        const rad = 82 * flicker;
        drawWarmRadialGlow(ctx, gx, gy, rad, rad, 0.26 * n);
      } else if (s.kind === 'watchtower_wood' && s.complete) {
        const rad = 86 * flicker;
        drawWarmRadialGlow(ctx, s.x, s.y - 38, rad, rad, 0.24 * n);
      } else if (s.kind === 'outpost_shelter' && s.complete) {
        const rad = 96 * flicker;
        drawWarmRadialGlow(ctx, s.x + 10, s.y + 6, rad, rad, 0.26 * n);
      }
    }

    if (
      caravan &&
      caravan.x >= lightLeft &&
      caravan.x <= lightRight &&
      caravan.y >= lightTop &&
      caravan.y <= lightBottom &&
      isPointRevealed(caravan.x, caravan.y)
    ) {
      drawWarmRadialGlow(ctx, caravan.x + 10, caravan.y - 18, 76 * flicker, 76 * flicker, 0.23 * n);
    }

    for (let i = 0; i < world.agents.length; i++) {
      const ag = world.agents[i];
      if (!ag.alive || ag.isInsideHouse || ag.inDungeonId || isNemesisHidden(ag, world)) continue;
      if (ag.activeCamp) {
        const fx = ag.activeCamp.x + 30;
        const fy = ag.activeCamp.y + 8;
        if (fx < lightLeft || fx > lightRight || fy < lightTop || fy > lightBottom) {
          continue;
        }
        if (!isPointRevealed(fx, fy)) continue;
        const rad = 98 * flicker;
        drawWarmRadialGlow(ctx, fx, fy, rad, rad, 0.30 * n);
        continue;
      }
      if (ag.heldItem !== 'torch') continue;
      const tx = ag.x + ag.facing * 12;
      const ty = ag.y - 24;
      if (tx < lightLeft || tx > lightRight || ty < lightTop || ty > lightBottom) {
        continue;
      }
      if (!isPointRevealed(tx, ty)) continue;
      const rad = 54 * flicker;
      drawWarmRadialGlow(ctx, tx, ty, rad, rad, 0.20 * n);
    }
  }
  ctx.restore();
}

function drawSeasonalParticles(
  ctx: CanvasRenderingContext2D,
  renderer: WorldRenderer,
  bounds: { left: number; right: number; top: number; bottom: number },
  season: Season,
  dt: number,
  speed: number
): void {
  const moveFactor = speed === 0 ? 0 : dt * (0.7 + Math.min(speed, 3) * 0.3);
  const spanW = Math.max(320, bounds.right - bounds.left);
  const spanH = Math.max(240, bounds.bottom - bounds.top);
  ctx.save();

  for (let i = 0; i < renderer.particles.length; i++) {
    const p = renderer.particles[i];
    p.x += (p.vx + Math.sin(renderer.animTime + p.phase) * 8) * moveFactor;
    p.y += p.vy * moveFactor;

    const rx = bounds.left + ((((p.x - bounds.left) % spanW) + spanW) % spanW);
    const ry = bounds.top + ((((p.y - bounds.top) % spanH) + spanH) % spanH);

    if (season === 'Outono') {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(216, 122, 48, 0.65)' : 'rgba(232, 178, 66, 0.65)';
      ctx.beginPath();
      ctx.ellipse(rx, ry, p.size * 1.4, p.size * 0.7, renderer.animTime + p.phase, 0, Math.PI * 2);
      ctx.fill();
    } else if (season === 'Inverno') {
      ctx.fillStyle = 'rgba(252, 254, 255, 0.72)';
      ctx.beginPath();
      ctx.arc(rx, ry, p.size * 0.9, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(255, 246, 200, 0.42)';
      ctx.beginPath();
      ctx.arc(rx, ry, p.size * 0.65, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

let cachedTravelerProxy: Agent | null = null;

function getTravelerRigProxy(id: string, cloakColor: string, facing: 1 | -1): Agent {
  if (!cachedTravelerProxy) {
    cachedTravelerProxy = {
      id,
      name: 'Viajante',
      species: 'human',
      race: 'human',
      gender: 'male',
      lifeStage: 'adult',
      age: 30,
      alive: true,
      villageId: '',
      homeId: null,
      isInsideHouse: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      facing,
      walkPhase: 0,
      action: 'wandering',
      actionLabel: '',
      actionProgress: 0,
      actionTimer: 0,
      thoughtCooldown: 0,
      targetPos: null,
      targetId: null,
      profession: 'Mercador',
      heldItem: 'none',
      carryingFood: 0,
      carryingWood: 0,
      carryingStone: 0,
      needs: { hunger: 10, energy: 90, health: 100 },
      stats: { vig: 4, agi: 4, ast: 5, cor: 4 },
      personality: 'Sociável',
      innateTraits: [],
      acquiredTraits: [],
      traits: [],
      skills: {},
      xp: 0,
      level: 1,
      hp: 30,
      maxHp: 30,
      partnerId: null,
      parents: [],
      childrenIds: [],
      relationships: {},
      memories: [],
      coins: 0,
      appearance: {
        skinTone: '#E8BC96',
        hairColor: '#4F3725',
        hairStyle: 'short',
        beardStyle: 'none',
        tunicColor: cloakColor,
      },
    } as unknown as Agent;
  }
  cachedTravelerProxy.id = id;
  cachedTravelerProxy.facing = facing;
  cachedTravelerProxy.appearance.tunicColor = cloakColor;
  return cachedTravelerProxy;
}

/**
 * v0.34.0: Visitantes Pacíficos e Emissários Inter-Vilas renderizados no `RIG_TEMPLATE_HUMANOID`
 * (`drawVillagerRig` + mochila de mercador), preservando fallback leve enquanto o rig carrega.
 */
function drawTravelerNpc(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  facing: 1 | -1,
  walkPhase: number,
  cloakColor: string,
  emblem: string,
  speech: string | null,
  animTime = 0,
  season: Season = 'Primavera',
  proxyId = 'traveler_npc'
): void {
  const bob = Math.abs(Math.sin(walkPhase)) * 2.2;
  const stride = Math.sin(walkPhase) * 2.8;

  ctx.save();
  ctx.translate(x, y);

  // Sombra elíptica no chão
  ctx.fillStyle = 'rgba(46, 36, 26, 0.24)';
  ctx.beginPath();
  ctx.ellipse(0, 2, 10, 4.6, 0, 0, Math.PI * 2);
  ctx.fill();

  const proxy = getTravelerRigProxy(proxyId, cloakColor, facing);
  const drewRig = drawVillagerRig(ctx, {
    bodyH: 48,
    stridePhase: walkPhase,
    speedRatio: 0.68,
    animTime,
    tunicColor: cloakColor,
    facing,
    agent: proxy,
    season,
    effectiveItem: 'none',
    expression: 'happy',
    isMerchantCaravan: true,
  });

  if (!drewRig) {
    ctx.strokeStyle = '#3b2f24';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(-2.5, -6 - bob * 0.3);
    ctx.lineTo(-2.5 - stride, 1);
    ctx.moveTo(2.5, -6 - bob * 0.3);
    ctx.lineTo(2.5 + stride, 1);
    ctx.stroke();

    ctx.fillStyle = cloakColor;
    ctx.beginPath();
    ctx.moveTo(-7, -5 - bob);
    ctx.lineTo(-5.5, -18 - bob);
    ctx.lineTo(5.5, -18 - bob);
    ctx.lineTo(7, -5 - bob);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#9c6f44';
    ctx.beginPath();
    ctx.roundRect(-facing * 7.5 - 2.5, -16 - bob, 5, 7, 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f0cba8';
    ctx.beginPath();
    ctx.arc(0, -22 - bob, 5.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#5c4632';
    ctx.beginPath();
    ctx.ellipse(0, -25.5 - bob, 8.2, 2.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -26.5 - bob, 4.4, Math.PI, 0);
    ctx.fill();
    ctx.stroke();
  }

  // Emblema sutil do papel
  const emblemY = drewRig ? -58 : -32 - bob;
  ctx.fillStyle = '#f8e6b8';
  ctx.font = 'bold 8px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(emblem, 0, emblemY);

  // Fala breve opcional (trunca ANTES de medir largura)
  if (speech) {
    const truncated = speech.length > 34 ? `${speech.slice(0, 33)}…` : speech;
    ctx.font = '600 9px "Plus Jakarta Sans", sans-serif';
    const textW = Math.min(156, ctx.measureText(truncated).width + 12);
    const bx = -textW * 0.5;
    const by = -52 - bob;
    ctx.fillStyle = 'rgba(252, 246, 232, 0.94)';
    ctx.strokeStyle = '#3b2f24';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, textW, 16, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#3b2f24';
    ctx.fillText(truncated, 0, by + 11);
  }

  ctx.restore();
}

/**
 * v0.29.3: Pet comunitário desenhado em Canvas 2D leve (traço #3b2f24, coleira colorida,
 * mini-badge de alerta própria que não consome a cota de 2 balões de fala dos aldeões).
 */
function drawVillagePet(
  ctx: CanvasRenderingContext2D,
  pet: VillagePet,
  animTime: number,
  zoom: number
): void {
  const rt = getPetRuntimeState(pet);
  const isAlert = rt.alertTimer > 0;
  const isMoving = Math.hypot(rt.targetX - pet.x, rt.targetY - pet.y) > 4.5;
  const hop = isAlert
    ? Math.abs(Math.sin(rt.hopPhase)) * 4.2
    : isMoving
      ? Math.abs(Math.sin(rt.walkPhase * 1.15)) * 2.1
      : 0;
  const breath = !isAlert && !isMoving ? Math.sin(animTime * 2.4 + pet.x * 0.05) : 0;

  const rigState = isAlert ? 'attack' : isMoving ? 'walk' : 'idle';

  ctx.save();
  ctx.translate(pet.x, pet.y);

  // Sombra elíptica aterrada
  const shadowScale = Math.max(0.78, 1 - hop * 0.035);
  ctx.fillStyle = 'rgba(46, 36, 26, 0.22)';
  ctx.beginPath();
  ctx.ellipse(0, 1.5, (pet.kind === 'dog' ? 9.5 : 8.2) * shadowScale, 3.2 * shadowScale, 0, 0, Math.PI * 2);
  ctx.fill();

  const drewRig = drawPetQuadrupedRig(
    ctx,
    pet,
    rt.facing < 0 ? -1 : 1,
    rigState,
    rt.walkPhase,
    animTime
  );
  if (drewRig) {
    // Badge de alerta acima do rig articulado permanece fora da branch abaixo
  } else {
    ctx.scale(rt.facing, 1);
    const tailWag = Math.sin(animTime * (isAlert ? 16 : isMoving ? 9.5 : 3.2)) * (isMoving || isAlert ? 2.4 : 1.0);
    const coat =
      pet.kind === 'dog' ? '#c88b4b' : pet.kind === 'cat' ? '#8c8a88' : '#d26b32';
    const collar =
      pet.kind === 'dog' ? '#d94848' : pet.kind === 'cat' ? '#3d8cb8' : '#3a9b67';
    if (!isAlert && !isMoving) {
      ctx.scale(1 - breath * 0.024, 1 + breath * 0.035);
    }

    ctx.strokeStyle = '#3b2f24';
    ctx.lineWidth = 1.15;

    // Rabo abanando
    ctx.beginPath();
    ctx.moveTo(-5.5, -5.5 - hop);
    ctx.quadraticCurveTo(-8.5, -8.5 - hop + tailWag * 0.5, -7.5, -10.5 - hop + tailWag);
    ctx.stroke();

    // Patinhas
    ctx.beginPath();
    ctx.moveTo(-3.2, -3.5 - hop);
    ctx.lineTo(-3.2, 0.5 - hop * 0.3);
    ctx.moveTo(3.0, -3.5 - hop);
    ctx.lineTo(3.0, 0.5 - hop * 0.3);
    ctx.stroke();

    // Corpo
    ctx.fillStyle = coat;
    ctx.beginPath();
    ctx.ellipse(0, -5.2 - hop, 5.8, 3.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Cabeça
    ctx.beginPath();
    ctx.arc(4.8, -8.2 - hop, 3.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Orelhas pontudas (gato/raposa) ou caídas (cachorro)
    ctx.beginPath();
    if (pet.kind === 'dog') {
      ctx.moveTo(3.2, -10.2 - hop);
      ctx.lineTo(1.8, -7.4 - hop);
    } else {
      ctx.moveTo(3.2, -10.6 - hop);
      ctx.lineTo(4.0, -13.2 - hop);
      ctx.lineTo(5.6, -10.8 - hop);
    }
    ctx.stroke();

    // Coleirinha colorida (diferencia 100% de lobos hostis)
    ctx.strokeStyle = collar;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(2.4, -6.5 - hop);
    ctx.lineTo(4.6, -5.2 - hop);
    ctx.stroke();
  }

  ctx.restore();

  // Mini-badge própria de alerta do pet (fora do sistema de 2 balões de fala dos humanos)
  if (isAlert && rt.alertText && zoom >= 0.7) {
    ctx.save();
    ctx.translate(pet.x, pet.y - (drewRig ? 26 : 19) - hop);
    ctx.font = 'bold 8px "Plus Jakarta Sans", sans-serif';
    const w = Math.max(16, ctx.measureText(rt.alertText).width + 8);
    ctx.fillStyle = '#fff3d1';
    ctx.strokeStyle = '#a83226';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(-w * 0.5, -11, w, 13, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#8a2218';
    ctx.textAlign = 'center';
    ctx.fillText(rt.alertText, 0, -2);
    ctx.restore();
  }
}
