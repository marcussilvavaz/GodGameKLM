import type { Animal, Monster, MonsterSpecies, NemesisMountKind, VillagePet } from '../types/world';
import { getLoadedSprite, type ProcessedSprite } from './spriteAssets';
import { getTintedAgentSprite } from './spriteTintCache';
import { computeAgentPhaseOffset, MAX_RIG_ANIM_DT } from './villagerRig';

export type QuadrupedPartId =
  | 'tail'
  | 'torso'
  | 'head'
  | 'legBackNear'
  | 'legBackFar'
  | 'legFrontNear'
  | 'legFrontFar';

export type QuadrupedRigSheetKey =
  | 'wolf_rigsheet'
  | 'alpha_wolf_rigsheet'
  | 'deer_rigsheet'
  | 'boar_rigsheet'
  | 'bear_rigsheet'
  | 'goat_rigsheet'
  | 'elk_rigsheet'
  | 'pet_dog_rigsheet'
  | 'pet_cat_rigsheet'
  | 'pet_fox_rigsheet'
  | 'mount_warg_rigsheet'
  | 'mount_warhorse_rigsheet';

export interface QuadrupedPartDef {
  id: QuadrupedPartId;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  pivotX: number;
  pivotY: number;
}

export interface QuadrupedSocketDef {
  nx: number;
  ny: number;
}

export interface QuadrupedRigSpec {
  sheetKey: QuadrupedRigSheetKey;
  /** Altura visual alvo em pixels de mundo (base -> topo da cabeça/galhada) */
  baseHeightPx: number;
  scaleX: number;
  scaleY: number;
  /** Tingimento opcional para variantes (ex.: Cão Infernal sobre `wolf_rigsheet`) */
  tintHex?: string;
  /** Offset fino de encaixe do pescoço/cauda caso a anatomia da espécie varie levemente */
  neckOffsetX?: number;
  neckOffsetY?: number;
  tailOffsetX?: number;
  tailOffsetY?: number;
  /** Escalas opcionais por região (útil para pets com peças superdimensionadas no rigsheet) */
  headScale?: number;
  tailScale?: number;
  partScales?: Partial<Record<QuadrupedPartId, number>>;
  /** Overrides opcionais de pivô normalizado por peça */
  partPivots?: Partial<Record<QuadrupedPartId, { pivotX: number; pivotY: number }>>;
  /** Offsets finos opcionais (em pixels do rigsheet 512) por perna */
  legOffsets?: Partial<
    Record<'legBackNear' | 'legBackFar' | 'legFrontNear' | 'legFrontFar', { x: number; y: number }>
  >;
  /** Opcional: desenha as 4 pernas atrás do tronco quando a arte tiver juntas sobrepostas */
  legsBehindTorso?: boolean;
  /** Offsets finos opcionais (em pixels da folha 512) para acoplamento do cavaleiro no RIDER_SOCKET */
  riderOffsetX?: number;
  riderOffsetY?: number;
  /** Elevação vertical aproximada (px de mundo) da cabeça do cavaleiro montado para badges e balões */
  riderHeightLiftPx?: number;
  /** Velocidade de abano natural da cauda */
  tailWagRate: number;
  tailWagAmp: number;
}

export const QUADRUPED_RIGSHEET_SIZE = 512;

/**
 * Molde Canônico de Quadrúpedes (`RIG_TEMPLATE_QUADRUPED` — 7 peças estritamente disjuntas em 512×512).
 * Compartilhado por Lobo (`wolf_rigsheet`), Lobo Alfa (`alpha_wolf_rigsheet`, padronizado olhando
 * para a direita), Cervo (`deer_rigsheet`), Javali (`boar_rigsheet`) e pets (`pet_dog/cat/fox`).
 */
export const RIG_TEMPLATE_QUADRUPED = {
  sheetSize: QUADRUPED_RIGSHEET_SIZE,
  /** Altura montada em pixels da folha (das patas ao topo da cabeça/orelhas) */
  assembledHeightPx: 270,
  /** Altura do centro do tronco acima do chão em pixels da folha */
  torsoHeightPx: 146,
  parts: {
    tail: { id: 'tail', sx: 4, sy: 4, sw: 108, sh: 256, pivotX: 0.86, pivotY: 0.50 },
    torso: { id: 'torso', sx: 118, sy: 4, sw: 228, sh: 256, pivotX: 0.50, pivotY: 0.54 },
    head: { id: 'head', sx: 352, sy: 4, sw: 156, sh: 256, pivotX: 0.24, pivotY: 0.72 },
    legBackNear: { id: 'legBackNear', sx: 10, sy: 268, sw: 114, sh: 240, pivotX: 0.50, pivotY: 0.16 },
    legBackFar: { id: 'legBackFar', sx: 136, sy: 268, sw: 114, sh: 240, pivotX: 0.50, pivotY: 0.16 },
    legFrontNear: { id: 'legFrontNear', sx: 262, sy: 268, sw: 114, sh: 240, pivotX: 0.50, pivotY: 0.16 },
    legFrontFar: { id: 'legFrontFar', sx: 388, sy: 268, sw: 114, sh: 240, pivotX: 0.50, pivotY: 0.16 },
  } as Record<QuadrupedPartId, QuadrupedPartDef>,
  sockets: {
    NECK_SOCKET: { nx: 0.78, ny: 0.42 } as QuadrupedSocketDef,
    TAIL_SOCKET: { nx: 0.10, ny: 0.44 } as QuadrupedSocketDef,
    HIP_BACK_NEAR_SOCKET: { nx: 0.18, ny: 0.70 } as QuadrupedSocketDef,
    HIP_BACK_FAR_SOCKET: { nx: 0.30, ny: 0.68 } as QuadrupedSocketDef,
    SHOULDER_FRONT_NEAR_SOCKET: { nx: 0.66, ny: 0.71 } as QuadrupedSocketDef,
    SHOULDER_FRONT_FAR_SOCKET: { nx: 0.77, ny: 0.69 } as QuadrupedSocketDef,
    /** Assento normalizado da sela no `torso` para acoplar Nêmesis montados (`warg` / `warhorse`) */
    RIDER_SOCKET: { nx: 0.44, ny: 0.36 } as QuadrupedSocketDef,
  },
} as const;

const PET_SHARED_PART_PIVOTS: Partial<Record<QuadrupedPartId, { pivotX: number; pivotY: number }>> = {
  tail: { pivotX: 0.80, pivotY: 0.74 },
  head: { pivotX: 0.44, pivotY: 0.80 },
  legBackNear: { pivotX: 0.60, pivotY: 0.22 },
  legBackFar: { pivotX: 0.44, pivotY: 0.22 },
  legFrontNear: { pivotX: 0.54, pivotY: 0.20 },
  legFrontFar: { pivotX: 0.40, pivotY: 0.20 },
};

const PET_SHARED_PART_SCALES: Partial<Record<QuadrupedPartId, number>> = {
  legBackNear: 0.64,
  legBackFar: 0.62,
  legFrontNear: 0.60,
  legFrontFar: 0.58,
};

const PET_SHARED_LEG_OFFSETS: Partial<
  Record<'legBackNear' | 'legBackFar' | 'legFrontNear' | 'legFrontFar', { x: number; y: number }>
> = {
  legBackNear: { x: 2, y: -12 },
  legBackFar: { x: -4, y: -8 },
  legFrontNear: { x: -12, y: -6 },
  legFrontFar: { x: -10, y: -2 },
};

export const QUADRUPED_MONSTER_SPECS: Partial<Record<MonsterSpecies, QuadrupedRigSpec>> = {
  wolf: {
    sheetKey: 'wolf_rigsheet',
    baseHeightPx: 40,
    scaleX: 1.0,
    scaleY: 1.0,
    neckOffsetX: -2,
    neckOffsetY: 2,
    tailOffsetX: 10,
    tailOffsetY: 16,
    tailWagRate: 4.2,
    tailWagAmp: 0.16,
  },
  alpha_wolf: {
    sheetKey: 'alpha_wolf_rigsheet',
    baseHeightPx: 50,
    scaleX: 1.06,
    scaleY: 1.06,
    neckOffsetX: -4,
    neckOffsetY: 4,
    tailOffsetX: 14,
    tailOffsetY: 56,
    legOffsets: {
      legBackFar: { x: -2, y: 12 },
      legFrontNear: { x: 0, y: -4 },
      legFrontFar: { x: -2, y: -2 },
    },
    tailWagRate: 3.5,
    tailWagAmp: 0.13,
  },
  hell_hound: {
    sheetKey: 'wolf_rigsheet',
    baseHeightPx: 45,
    scaleX: 1.04,
    scaleY: 1.02,
    tintHex: '#D84824',
    neckOffsetX: -2,
    neckOffsetY: 2,
    tailOffsetX: 10,
    tailOffsetY: 16,
    tailWagRate: 5.0,
    tailWagAmp: 0.18,
  },
};

export type QuadrupedAnimalSpeciesKey = Animal['species'] | 'bear' | 'goat' | 'elk';

export const QUADRUPED_ANIMAL_SPECS: Partial<Record<QuadrupedAnimalSpeciesKey, QuadrupedRigSpec>> = {
  deer: {
    sheetKey: 'deer_rigsheet',
    baseHeightPx: 44,
    scaleX: 1.0,
    scaleY: 1.0,
    neckOffsetX: -4,
    neckOffsetY: 7,
    tailOffsetX: 12,
    tailOffsetY: 4,
    tailWagRate: 3.1,
    tailWagAmp: 0.14,
  },
  boar: {
    sheetKey: 'boar_rigsheet',
    baseHeightPx: 35,
    scaleX: 1.02,
    scaleY: 0.96,
    neckOffsetX: -6,
    neckOffsetY: 9,
    tailOffsetX: 14,
    tailOffsetY: 12,
    tailWagRate: 5.4,
    tailWagAmp: 0.22,
  },
  // v0.41.3 — Corte 1B (Passo A): Fauna selvagem por bioma (altura 48–54px preserva nitidez do 256×256)
  bear: {
    sheetKey: 'bear_rigsheet',
    baseHeightPx: 52,
    scaleX: 1.05,
    scaleY: 1.0,
    neckOffsetX: -6,
    neckOffsetY: 10,
    tailOffsetX: 14,
    tailOffsetY: 8,
    partPivots: {
      head: { pivotX: 0.28, pivotY: 0.72 },
    },
    tailWagRate: 2.2,
    tailWagAmp: 0.10,
  },
  goat: {
    sheetKey: 'goat_rigsheet',
    baseHeightPx: 36,
    scaleX: 1.0,
    scaleY: 1.0,
    neckOffsetX: -4,
    neckOffsetY: 8,
    tailOffsetX: 12,
    tailOffsetY: 6,
    partPivots: {
      head: { pivotX: 0.30, pivotY: 0.72 },
    },
    tailWagRate: 4.4,
    tailWagAmp: 0.18,
  },
  elk: {
    sheetKey: 'elk_rigsheet',
    baseHeightPx: 54,
    scaleX: 1.02,
    scaleY: 1.0,
    neckOffsetX: -2,
    neckOffsetY: 6,
    tailOffsetX: 12,
    tailOffsetY: 4,
    partPivots: {
      // Galhada larga desloca o centro do pescoço ligeiramente à direita dentro do slot 156px
      head: { pivotX: 0.44, pivotY: 0.74 },
    },
    tailWagRate: 2.8,
    tailWagAmp: 0.12,
  },
};

export const QUADRUPED_PET_SPECS: Record<VillagePet['kind'], QuadrupedRigSpec> = {
  dog: {
    sheetKey: 'pet_dog_rigsheet',
    baseHeightPx: 26,
    scaleX: 1.0,
    scaleY: 1.0,
    headScale: 0.90,
    tailScale: 0.86,
    neckOffsetX: -8,
    neckOffsetY: 12,
    tailOffsetX: 18,
    tailOffsetY: 16,
    partPivots: PET_SHARED_PART_PIVOTS,
    partScales: PET_SHARED_PART_SCALES,
    legOffsets: PET_SHARED_LEG_OFFSETS,
    tailWagRate: 6.2,
    tailWagAmp: 0.26,
  },
  cat: {
    sheetKey: 'pet_cat_rigsheet',
    baseHeightPx: 22,
    scaleX: 0.98,
    scaleY: 0.98,
    headScale: 0.86,
    tailScale: 0.84,
    neckOffsetX: -10,
    neckOffsetY: 16,
    tailOffsetX: 18,
    tailOffsetY: 18,
    partPivots: PET_SHARED_PART_PIVOTS,
    partScales: PET_SHARED_PART_SCALES,
    legOffsets: PET_SHARED_LEG_OFFSETS,
    tailWagRate: 3.4,
    tailWagAmp: 0.18,
  },
  fox: {
    sheetKey: 'pet_fox_rigsheet',
    baseHeightPx: 24,
    scaleX: 1.02,
    scaleY: 0.96,
    headScale: 0.88,
    tailScale: 0.88,
    neckOffsetX: -8,
    neckOffsetY: 14,
    tailOffsetX: 18,
    tailOffsetY: 14,
    partPivots: PET_SHARED_PART_PIVOTS,
    partScales: PET_SHARED_PART_SCALES,
    legOffsets: PET_SHARED_LEG_OFFSETS,
    tailWagRate: 4.1,
    tailWagAmp: 0.20,
  },
};

/**
 * Especificações canônicas das 2 montarias Nêmesis (`v0.41.5` Corte 2 Passo A),
 * usando os 7 slots de `RIG_TEMPLATE_QUADRUPED` + `RIDER_SOCKET` no assento da sela.
 */
export const QUADRUPED_MOUNT_SPECS: Record<NemesisMountKind, QuadrupedRigSpec> = {
  warg: {
    sheetKey: 'mount_warg_rigsheet',
    baseHeightPx: 48,
    scaleX: 1.04,
    scaleY: 1.0,
    neckOffsetX: -4,
    neckOffsetY: 5,
    tailOffsetX: 12,
    tailOffsetY: 6,
    riderOffsetX: -2,
    riderOffsetY: 2,
    riderHeightLiftPx: 22,
    tailWagRate: 3.4,
    tailWagAmp: 0.14,
  },
  warhorse: {
    sheetKey: 'mount_warhorse_rigsheet',
    baseHeightPx: 56,
    scaleX: 1.04,
    scaleY: 1.02,
    neckOffsetX: -4,
    neckOffsetY: 4,
    tailOffsetX: 12,
    tailOffsetY: 8,
    riderOffsetX: -2,
    riderOffsetY: 2,
    riderHeightLiftPx: 26,
    tailWagRate: 2.6,
    tailWagAmp: 0.12,
  },
};

/** Paletas de pelagem O(1) (3–4 variantes determinísticas por espécie para manter cache leve no mobile) */
export const PET_COAT_PALETTES: Record<VillagePet['kind'], readonly (string | undefined)[]> = {
  dog: [undefined, '#E6D6BE', '#7B5439', '#8E9094'],
  cat: [undefined, '#8E9298', '#E8DFCF', '#4A4644'],
  fox: [undefined, '#D99E46', '#E4E2DC'],
};

export function resolvePetCoatTintHex(pet: Pick<VillagePet, 'id' | 'kind'>): string | undefined {
  const palette = PET_COAT_PALETTES[pet.kind];
  if (!palette || palette.length === 0) return undefined;
  let hash = 0;
  for (let i = 0; i < pet.id.length; i++) {
    hash = (hash * 31 + pet.id.charCodeAt(i)) | 0;
  }
  return palette[Math.abs(hash) % palette.length];
}

export type QuadrupedAnimState = 'idle' | 'walk' | 'run' | 'graze' | 'attack' | 'hit' | 'dead';

export interface QuadrupedPose {
  legFrontNear: number;
  legFrontFar: number;
  legBackNear: number;
  legBackFar: number;
  torsoTilt: number;
  torsoBobPx: number;
  torsoLungePx: number;
  headTilt: number;
  headDropPx: number;
  tailAngle: number;
  blendRate: number;
}

interface QuadrupedPoseCacheEntry extends QuadrupedPose {
  lastTime: number;
}

const MAX_QUAD_POSE_CACHE = 160;
const quadPoseCache = new Map<string, QuadrupedPoseCacheEntry>();

const QUAD_TARGET_SCRATCH: QuadrupedPose = {
  legFrontNear: 0,
  legFrontFar: 0,
  legBackNear: 0,
  legBackFar: 0,
  torsoTilt: 0,
  torsoBobPx: 0,
  torsoLungePx: 0,
  headTilt: 0,
  headDropPx: 0,
  tailAngle: 0,
  blendRate: 11,
};

/**
 * Avalia a pose alvo de um quadrúpede de 7 peças com marcha diagonal oposta realista:
 * - Par diagonal A (`legFrontNear` + `legBackFar`) avança junto;
 * - Par diagonal B (`legFrontFar` + `legBackNear`) avança em oposição de fase (`-sin`).
 */
export function evaluateQuadrupedTargetPose(
  state: QuadrupedAnimState,
  animTime: number,
  phaseOffset: number,
  stridePhase: number,
  tailWagRate: number,
  tailWagAmp: number,
  out: QuadrupedPose = { ...QUAD_TARGET_SCRATCH }
): QuadrupedPose {
  const breath = Math.sin(animTime * 2.4 + phaseOffset);
  const tailBase = Math.sin(animTime * tailWagRate + phaseOffset) * tailWagAmp;

  out.legFrontNear = 0;
  out.legFrontFar = 0;
  out.legBackNear = 0;
  out.legBackFar = 0;
  out.torsoTilt = breath * 0.014;
  out.torsoBobPx = -breath * 1.6;
  out.torsoLungePx = 0;
  out.headTilt = Math.sin(animTime * 1.4 + phaseOffset * 1.3) * 0.035;
  out.headDropPx = -breath * 1.2;
  out.tailAngle = tailBase;
  out.blendRate = 10;

  if (state === 'dead') {
    out.blendRate = 12;
    return out;
  }

  if (state === 'hit') {
    out.torsoTilt = -0.14;
    out.torsoLungePx = -8;
    out.headTilt = -0.16;
    out.legFrontNear = -0.22;
    out.legBackNear = 0.20;
    out.tailAngle = -0.26;
    out.blendRate = 22;
    return out;
  }

  if (state === 'attack') {
    const p = Math.sin(animTime * 14 + phaseOffset);
    out.torsoTilt = -0.10 + p * 0.06;
    out.torsoBobPx = -8 - Math.max(0, p) * 5;
    out.torsoLungePx = 14 + Math.max(0, p) * 8;
    out.headTilt = 0.14 + p * 0.08;
    out.legFrontNear = -0.46 + p * 0.25;
    out.legFrontFar = -0.24 - p * 0.18;
    out.legBackNear = 0.34;
    out.legBackFar = 0.24;
    out.tailAngle = 0.20 + tailBase * 1.4;
    out.blendRate = 20;
    return out;
  }

  if (state === 'walk' || state === 'run') {
    const isRun = state === 'run';
    const p = stridePhase * (isRun ? 1.85 : 1.35) + phaseOffset;
    const swing = Math.sin(p) * (isRun ? 0.56 : 0.38);
    const lift = Math.abs(Math.sin(p));

    // Marcha em pares diagonais opostos: (Frente Perto + Traseira Longe) vs (Frente Longe + Traseira Perto)
    out.legFrontNear = swing;
    out.legBackFar = swing * 0.92;
    out.legFrontFar = -swing;
    out.legBackNear = -swing * 0.92;

    out.torsoBobPx = -lift * (isRun ? 11.5 : 6.2);
    out.torsoTilt = Math.cos(p) * (isRun ? 0.085 : 0.042);
    out.headTilt = -out.torsoTilt * 0.6 + (isRun ? 0.06 : 0.02);
    out.headDropPx = -Math.abs(Math.sin(p - 0.35)) * (isRun ? 4.2 : 2.2);
    out.tailAngle = tailBase * (isRun ? 1.55 : 1.15) - out.torsoTilt * 0.7;
    out.blendRate = isRun ? 16 : 13;
    return out;
  }

  if (state === 'graze') {
    const chew = Math.sin(animTime * 3.8 + phaseOffset);
    out.torsoTilt = 0.09;
    out.torsoBobPx = 4;
    out.headTilt = 0.42 + chew * 0.07;
    out.headDropPx = 22 + chew * 3.2;
    out.legFrontNear = -0.10;
    out.legFrontFar = 0.08;
    out.tailAngle = tailBase * 1.3;
    out.blendRate = 8;
    return out;
  }

  return out;
}

/**
 * Interpola a pose do quadrúpede in-place com `dt <= 0.05s` (`MAX_RIG_ANIM_DT`), zero alocações por frame.
 */
export function stepInterpolatedQuadrupedPose(
  entityId: string,
  target: QuadrupedPose,
  animTime: number
): QuadrupedPose {
  let state = quadPoseCache.get(entityId);
  if (!state || animTime < state.lastTime) {
    if (!state) {
      if (quadPoseCache.size >= MAX_QUAD_POSE_CACHE) {
        const oldestKey = quadPoseCache.keys().next().value;
        if (oldestKey !== undefined) quadPoseCache.delete(oldestKey);
      }
      state = {
        lastTime: animTime,
        legFrontNear: target.legFrontNear,
        legFrontFar: target.legFrontFar,
        legBackNear: target.legBackNear,
        legBackFar: target.legBackFar,
        torsoTilt: target.torsoTilt,
        torsoBobPx: target.torsoBobPx,
        torsoLungePx: target.torsoLungePx,
        headTilt: target.headTilt,
        headDropPx: target.headDropPx,
        tailAngle: target.tailAngle,
        blendRate: target.blendRate,
      };
      quadPoseCache.set(entityId, state);
    } else {
      state.lastTime = animTime;
      state.legFrontNear = target.legFrontNear;
      state.legFrontFar = target.legFrontFar;
      state.legBackNear = target.legBackNear;
      state.legBackFar = target.legBackFar;
      state.torsoTilt = target.torsoTilt;
      state.torsoBobPx = target.torsoBobPx;
      state.torsoLungePx = target.torsoLungePx;
      state.headTilt = target.headTilt;
      state.headDropPx = target.headDropPx;
      state.tailAngle = target.tailAngle;
      state.blendRate = target.blendRate;
    }
    return state;
  }

  const dt = Math.min(MAX_RIG_ANIM_DT, Math.max(0, animTime - state.lastTime));
  state.lastTime = animTime;
  if (dt <= 0) return state;

  const alpha = 1 - Math.exp(-target.blendRate * dt);
  state.legFrontNear += (target.legFrontNear - state.legFrontNear) * alpha;
  state.legFrontFar += (target.legFrontFar - state.legFrontFar) * alpha;
  state.legBackNear += (target.legBackNear - state.legBackNear) * alpha;
  state.legBackFar += (target.legBackFar - state.legBackFar) * alpha;
  state.torsoTilt += (target.torsoTilt - state.torsoTilt) * alpha;
  state.torsoBobPx += (target.torsoBobPx - state.torsoBobPx) * alpha;
  state.torsoLungePx += (target.torsoLungePx - state.torsoLungePx) * alpha;
  state.headTilt += (target.headTilt - state.headTilt) * alpha;
  state.headDropPx += (target.headDropPx - state.headDropPx) * alpha;
  state.tailAngle += (target.tailAngle - state.tailAngle) * alpha;
  state.blendRate = target.blendRate;
  return state;
}

export function clearQuadrupedAnimationCache(): void {
  quadPoseCache.clear();
}

const tintedQuadCache = new Map<string, HTMLCanvasElement>();

function getTintedQuadSheet(
  sheetKey: QuadrupedRigSheetKey,
  sprite: ProcessedSprite,
  tintHex: string
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cacheKey = `${sheetKey}|${tintHex.toUpperCase()}`;
  const existing = tintedQuadCache.get(cacheKey);
  if (existing) return existing;

  const cv = document.createElement('canvas');
  cv.width = sprite.width;
  cv.height = sprite.height;
  const cctx = cv.getContext('2d', { willReadFrequently: true });
  if (!cctx) return null;
  cctx.drawImage(sprite.source, 0, 0, sprite.width, sprite.height);

  try {
    const clean = tintHex.replace('#', '');
    const tr = parseInt(clean.slice(0, 2), 16) || 200;
    const tg = parseInt(clean.slice(2, 4), 16) || 72;
    const tb = parseInt(clean.slice(4, 6), 16) || 36;
    const img = cctx.getImageData(0, 0, sprite.width, sprite.height);
    const data = img.data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 20) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (lum < 0.22) continue;
      const shade = Math.max(0.45, Math.min(1.22, lum / 0.66));
      const mix = lum >= 0.80 ? 0.44 : 0.72;
      data[i] = Math.min(255, Math.round(r * (1 - mix) + tr * shade * mix));
      data[i + 1] = Math.min(255, Math.round(g * (1 - mix) + tg * shade * mix));
      data[i + 2] = Math.min(255, Math.round(b * (1 - mix) + tb * shade * mix));
    }
    cctx.putImageData(img, 0, 0);
  } catch {
    return null;
  }

  // Copia resultado final para um canvas GPU sem `willReadFrequently` (mesmo padrão de `drawTerrain.ts`)
  let finalCanvas: HTMLCanvasElement = cv;
  const gpuCanvas = document.createElement('canvas');
  gpuCanvas.width = sprite.width;
  gpuCanvas.height = sprite.height;
  const gctx = gpuCanvas.getContext('2d');
  if (gctx) {
    gctx.drawImage(cv, 0, 0);
    cv.width = 0;
    cv.height = 0;
    finalCanvas = gpuCanvas;
  }

  if (tintedQuadCache.size >= 16) {
    const oldestKey = tintedQuadCache.keys().next().value;
    if (oldestKey) {
      const old = tintedQuadCache.get(oldestKey);
      if (old) {
        old.width = 0;
        old.height = 0;
      }
      tintedQuadCache.delete(oldestKey);
    }
  }
  tintedQuadCache.set(cacheKey, finalCanvas);
  return finalCanvas;
}

function quadSocketOffset(
  torso: QuadrupedPartDef,
  socket: QuadrupedSocketDef,
  pxScale: number
): { x: number; y: number } {
  return {
    x: (socket.nx - torso.pivotX) * torso.sw * pxScale,
    y: (socket.ny - torso.pivotY) * torso.sh * pxScale,
  };
}

function drawQuadPart(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  part: QuadrupedPartDef,
  pxScale: number,
  pivotOverride?: { pivotX: number; pivotY: number },
  partScale = 1
): void {
  const effScale = pxScale * partScale;
  const pivotX = pivotOverride?.pivotX ?? part.pivotX;
  const pivotY = pivotOverride?.pivotY ?? part.pivotY;
  const dw = part.sw * effScale;
  const dh = part.sh * effScale;
  ctx.drawImage(
    source,
    part.sx,
    part.sy,
    part.sw,
    part.sh,
    -dw * pivotX,
    -dh * pivotY,
    dw,
    dh
  );
}

export interface QuadrupedDrawParams {
  entityId: string;
  spec: QuadrupedRigSpec;
  facing: 1 | -1;
  state: QuadrupedAnimState;
  stridePhase: number;
  animTime: number;
  scaleMult?: number;
  /** Usa tintagem `pet_coat` (preserva olhos, coleiras e contorno #3b2f24) em pets comunitários */
  petCoatTintHex?: string;
}

/**
 * Desenha qualquer quadrúpede de 7 peças (`wolf`, `alpha_wolf`, `hell_hound`, `deer`, `boar`,
 * `pet_dog`, `pet_cat`, `pet_fox`) usando transformações hierárquicas `save()/translate()/rotate()`
 * com a origem no chão `(0, 0)`.
 */
export function drawQuadrupedRig(
  ctx: CanvasRenderingContext2D,
  params: QuadrupedDrawParams
): boolean {
  const { entityId, spec, facing, state, stridePhase, animTime, scaleMult = 1, petCoatTintHex } = params;
  const sprite = getLoadedSprite(spec.sheetKey);
  if (!sprite) return false;

  const source: CanvasImageSource = petCoatTintHex
    ? (getTintedAgentSprite(spec.sheetKey, 'pet_coat', petCoatTintHex)?.source ?? sprite.source)
    : spec.tintHex
      ? (getTintedQuadSheet(spec.sheetKey, sprite, spec.tintHex) ?? sprite.source)
      : sprite.source;

  const pxScale = (spec.baseHeightPx * scaleMult) / RIG_TEMPLATE_QUADRUPED.assembledHeightPx;
  const parts = RIG_TEMPLATE_QUADRUPED.parts;
  const sockets = RIG_TEMPLATE_QUADRUPED.sockets;

  const phaseOffset = computeAgentPhaseOffset(entityId);
  const target = evaluateQuadrupedTargetPose(
    state,
    animTime,
    phaseOffset,
    stridePhase,
    spec.tailWagRate,
    spec.tailWagAmp,
    QUAD_TARGET_SCRATCH
  );
  const pose = stepInterpolatedQuadrupedPose(entityId, target, animTime);

  const torsoY = -RIG_TEMPLATE_QUADRUPED.torsoHeightPx * pxScale + pose.torsoBobPx * pxScale;
  const torsoX = pose.torsoLungePx * pxScale;

  const neckOff = quadSocketOffset(parts.torso, sockets.NECK_SOCKET, pxScale);
  const tailOff = quadSocketOffset(parts.torso, sockets.TAIL_SOCKET, pxScale);
  const hipBackNearOff = quadSocketOffset(parts.torso, sockets.HIP_BACK_NEAR_SOCKET, pxScale);
  const hipBackFarOff = quadSocketOffset(parts.torso, sockets.HIP_BACK_FAR_SOCKET, pxScale);
  const shFrontNearOff = quadSocketOffset(parts.torso, sockets.SHOULDER_FRONT_NEAR_SOCKET, pxScale);
  const shFrontFarOff = quadSocketOffset(parts.torso, sockets.SHOULDER_FRONT_FAR_SOCKET, pxScale);

  ctx.save();
  if (facing < 0) {
    ctx.scale(-1, 1);
  }
  if (state === 'dead') {
    ctx.translate(0, -spec.baseHeightPx * scaleMult * 0.1);
    ctx.rotate(Math.PI * 0.46);
  }
  if (spec.scaleX !== 1 || spec.scaleY !== 1) {
    ctx.scale(spec.scaleX, spec.scaleY);
  }

  ctx.translate(torsoX, torsoY);
  ctx.rotate(pose.torsoTilt);

  // 1. Pernas do plano de fundo (traseira distante + dianteira distante)
  const legBackFarOff = spec.legOffsets?.legBackFar;
  ctx.save();
  ctx.translate(
    hipBackFarOff.x + (legBackFarOff?.x ?? 0) * pxScale,
    hipBackFarOff.y + (legBackFarOff?.y ?? 0) * pxScale
  );
  ctx.rotate(pose.legBackFar);
  drawQuadPart(
    ctx,
    source,
    parts.legBackFar,
    pxScale,
    spec.partPivots?.legBackFar,
    spec.partScales?.legBackFar ?? 1
  );
  ctx.restore();

  const legFrontFarOff = spec.legOffsets?.legFrontFar;
  ctx.save();
  ctx.translate(
    shFrontFarOff.x + (legFrontFarOff?.x ?? 0) * pxScale,
    shFrontFarOff.y + (legFrontFarOff?.y ?? 0) * pxScale
  );
  ctx.rotate(pose.legFrontFar);
  drawQuadPart(
    ctx,
    source,
    parts.legFrontFar,
    pxScale,
    spec.partPivots?.legFrontFar,
    spec.partScales?.legFrontFar ?? 1
  );
  ctx.restore();

  const legBackNearOff = spec.legOffsets?.legBackNear;
  const legFrontNearOff = spec.legOffsets?.legFrontNear;
  const drawNearLegs = () => {
    ctx.save();
    ctx.translate(
      hipBackNearOff.x + (legBackNearOff?.x ?? 0) * pxScale,
      hipBackNearOff.y + (legBackNearOff?.y ?? 0) * pxScale
    );
    ctx.rotate(pose.legBackNear);
    drawQuadPart(
      ctx,
      source,
      parts.legBackNear,
      pxScale,
      spec.partPivots?.legBackNear,
      spec.partScales?.legBackNear ?? 1
    );
    ctx.restore();

    ctx.save();
    ctx.translate(
      shFrontNearOff.x + (legFrontNearOff?.x ?? 0) * pxScale,
      shFrontNearOff.y + (legFrontNearOff?.y ?? 0) * pxScale
    );
    ctx.rotate(pose.legFrontNear);
    drawQuadPart(
      ctx,
      source,
      parts.legFrontNear,
      pxScale,
      spec.partPivots?.legFrontNear,
      spec.partScales?.legFrontNear ?? 1
    );
    ctx.restore();
  };

  // 2. Cauda articulada com abano contínuo
  ctx.save();
  ctx.translate(
    tailOff.x + (spec.tailOffsetX ?? 0) * pxScale,
    tailOff.y + (spec.tailOffsetY ?? 0) * pxScale
  );
  ctx.rotate(pose.tailAngle);
  drawQuadPart(
    ctx,
    source,
    parts.tail,
    pxScale,
    spec.partPivots?.tail,
    spec.tailScale ?? spec.partScales?.tail ?? 1
  );
  ctx.restore();

  if (spec.legsBehindTorso) {
    drawNearLegs();
  }

  // 3. Tronco central
  drawQuadPart(
    ctx,
    source,
    parts.torso,
    pxScale,
    spec.partPivots?.torso,
    spec.partScales?.torso ?? 1
  );

  // 4. Cabeça articulada no NECK_SOCKET (pastar, farejar, morder/investir)
  ctx.save();
  ctx.translate(
    neckOff.x + (spec.neckOffsetX ?? 0) * pxScale,
    neckOff.y + (spec.neckOffsetY ?? 0) * pxScale + pose.headDropPx * pxScale
  );
  ctx.rotate(pose.headTilt);
  drawQuadPart(
    ctx,
    source,
    parts.head,
    pxScale,
    spec.partPivots?.head,
    spec.headScale ?? spec.partScales?.head ?? 1
  );
  ctx.restore();

  // 5. Pernas em primeiro plano (traseira próxima + dianteira próxima)
  if (!spec.legsBehindTorso) {
    drawNearLegs();
  }

  ctx.restore();
  return true;
}

export function isQuadrupedMonsterReady(species: MonsterSpecies): boolean {
  const spec = QUADRUPED_MONSTER_SPECS[species];
  return Boolean(spec && getLoadedSprite(spec.sheetKey));
}

export function drawMonsterQuadrupedRig(
  ctx: CanvasRenderingContext2D,
  monster: Monster,
  animTime: number
): boolean {
  const spec = QUADRUPED_MONSTER_SPECS[monster.species];
  if (!spec) return false;
  let state: QuadrupedAnimState = 'idle';
  if (monster.state === 'dead') state = 'dead';
  else if (monster.hitAnimTimer > 0) state = 'hit';
  else if (monster.attackAnimTimer > 0) state = 'attack';
  else if (monster.state === 'chasing' || monster.state === 'fleeing') state = 'run';
  else if (monster.state === 'patrolling') state = 'walk';

  return drawQuadrupedRig(ctx, {
    entityId: `qmon_${monster.id}`,
    spec,
    facing: monster.facing,
    state,
    stridePhase: monster.walkPhase,
    animTime,
  });
}

export function drawAnimalQuadrupedRig(
  ctx: CanvasRenderingContext2D,
  animal: Animal,
  animTime: number
): boolean {
  const spec = QUADRUPED_ANIMAL_SPECS[animal.species];
  if (!spec) return false;
  let state: QuadrupedAnimState = 'idle';
  if (animal.state === 'dead') state = 'dead';
  else if ((animal.hitAnimTimer ?? 0) > 0) state = 'hit';
  else if (animal.state === 'fighting' || (animal.chargeTimer ?? 0) > 0) state = 'attack';
  else if (animal.state === 'fleeing') state = 'run';
  else if (animal.state === 'wandering') state = 'walk';
  else if (animal.state === 'grazing') state = 'graze';

  return drawQuadrupedRig(ctx, {
    entityId: `qani_${animal.id}`,
    spec,
    facing: animal.facing,
    state,
    stridePhase: animal.walkPhase,
    animTime,
    scaleMult: animal.scale,
  });
}

export function drawPetQuadrupedRig(
  ctx: CanvasRenderingContext2D,
  pet: VillagePet,
  facing: 1 | -1,
  state: QuadrupedAnimState,
  stridePhase: number,
  animTime: number
): boolean {
  const spec = QUADRUPED_PET_SPECS[pet.kind];
  if (!spec) return false;
  return drawQuadrupedRig(ctx, {
    entityId: `qpet_${pet.id}`,
    spec,
    facing,
    state,
    stridePhase,
    animTime,
    petCoatTintHex: resolvePetCoatTintHex(pet),
  });
}

export function isMountRigReady(mountKind: NemesisMountKind): boolean {
  const spec = QUADRUPED_MOUNT_SPECS[mountKind];
  return Boolean(spec && getLoadedSprite(spec.sheetKey));
}

export function getMountRiderHeightLiftPx(mountKind: NemesisMountKind | undefined): number {
  if (!mountKind) return 0;
  return QUADRUPED_MOUNT_SPECS[mountKind]?.riderHeightLiftPx ?? 0;
}

export interface MountedQuadrupedDrawParams {
  entityId: string;
  mountKind: NemesisMountKind;
  facing: 1 | -1;
  state: QuadrupedAnimState;
  stridePhase: number;
  animTime: number;
  scaleMult?: number;
}

/**
 * Renderização em 3 camadas para Nêmesis montados (`warg` / `warhorse`), com zero `ctx.filter`
 * e zero alocações por frame:
 * 1) Fundo: `legBackFar → legFrontFar → tail → torso (com sela) → head`
 * 2) Cavaleiro acoplado ao `RIDER_SOCKET` acompanhando `torsoBobPx` / `torsoTilt`
 * 3) Frente: `legBackNear → legFrontNear` sobre as pernas inferiores do cavaleiro
 */
export function drawMountedQuadrupedRig(
  ctx: CanvasRenderingContext2D,
  params: MountedQuadrupedDrawParams,
  drawRiderAtSocket: () => boolean
): boolean {
  const { entityId, mountKind, facing, state, stridePhase, animTime, scaleMult = 1 } = params;
  const spec = QUADRUPED_MOUNT_SPECS[mountKind];
  if (!spec) return false;
  const sprite = getLoadedSprite(spec.sheetKey);
  if (!sprite) return false;

  const source = sprite.source;
  const pxScale = (spec.baseHeightPx * scaleMult) / RIG_TEMPLATE_QUADRUPED.assembledHeightPx;
  const parts = RIG_TEMPLATE_QUADRUPED.parts;
  const sockets = RIG_TEMPLATE_QUADRUPED.sockets;
  const torso = parts.torso;

  const phaseOffset = computeAgentPhaseOffset(entityId);
  const target = evaluateQuadrupedTargetPose(
    state,
    animTime,
    phaseOffset,
    stridePhase,
    spec.tailWagRate,
    spec.tailWagAmp,
    QUAD_TARGET_SCRATCH
  );
  const pose = stepInterpolatedQuadrupedPose(entityId, target, animTime);

  const torsoY = -RIG_TEMPLATE_QUADRUPED.torsoHeightPx * pxScale + pose.torsoBobPx * pxScale;
  const torsoX = pose.torsoLungePx * pxScale;

  // Offsets escalares (zero objetos alocados por frame)
  const neckOffX = (sockets.NECK_SOCKET.nx - torso.pivotX) * torso.sw * pxScale;
  const neckOffY = (sockets.NECK_SOCKET.ny - torso.pivotY) * torso.sh * pxScale;
  const tailOffX = (sockets.TAIL_SOCKET.nx - torso.pivotX) * torso.sw * pxScale;
  const tailOffY = (sockets.TAIL_SOCKET.ny - torso.pivotY) * torso.sh * pxScale;
  const hipBackNearOffX = (sockets.HIP_BACK_NEAR_SOCKET.nx - torso.pivotX) * torso.sw * pxScale;
  const hipBackNearOffY = (sockets.HIP_BACK_NEAR_SOCKET.ny - torso.pivotY) * torso.sh * pxScale;
  const hipBackFarOffX = (sockets.HIP_BACK_FAR_SOCKET.nx - torso.pivotX) * torso.sw * pxScale;
  const hipBackFarOffY = (sockets.HIP_BACK_FAR_SOCKET.ny - torso.pivotY) * torso.sh * pxScale;
  const shFrontNearOffX = (sockets.SHOULDER_FRONT_NEAR_SOCKET.nx - torso.pivotX) * torso.sw * pxScale;
  const shFrontNearOffY = (sockets.SHOULDER_FRONT_NEAR_SOCKET.ny - torso.pivotY) * torso.sh * pxScale;
  const shFrontFarOffX = (sockets.SHOULDER_FRONT_FAR_SOCKET.nx - torso.pivotX) * torso.sw * pxScale;
  const shFrontFarOffY = (sockets.SHOULDER_FRONT_FAR_SOCKET.ny - torso.pivotY) * torso.sh * pxScale;
  const riderOffX =
    (sockets.RIDER_SOCKET.nx - torso.pivotX) * torso.sw * pxScale + (spec.riderOffsetX ?? 0) * pxScale;
  const riderOffY =
    (sockets.RIDER_SOCKET.ny - torso.pivotY) * torso.sh * pxScale + (spec.riderOffsetY ?? 0) * pxScale;

  ctx.save();
  if (facing < 0) {
    ctx.scale(-1, 1);
  }
  if (spec.scaleX !== 1 || spec.scaleY !== 1) {
    ctx.scale(spec.scaleX, spec.scaleY);
  }
  ctx.translate(torsoX, torsoY);
  ctx.rotate(pose.torsoTilt);

  // Passagem 1 (fundo): legBackFar -> legFrontFar -> tail -> torso (sela) -> head
  const legBackFarExtra = spec.legOffsets?.legBackFar;
  ctx.save();
  ctx.translate(
    hipBackFarOffX + (legBackFarExtra?.x ?? 0) * pxScale,
    hipBackFarOffY + (legBackFarExtra?.y ?? 0) * pxScale
  );
  ctx.rotate(pose.legBackFar);
  drawQuadPart(
    ctx,
    source,
    parts.legBackFar,
    pxScale,
    spec.partPivots?.legBackFar,
    spec.partScales?.legBackFar ?? 1
  );
  ctx.restore();

  const legFrontFarExtra = spec.legOffsets?.legFrontFar;
  ctx.save();
  ctx.translate(
    shFrontFarOffX + (legFrontFarExtra?.x ?? 0) * pxScale,
    shFrontFarOffY + (legFrontFarExtra?.y ?? 0) * pxScale
  );
  ctx.rotate(pose.legFrontFar);
  drawQuadPart(
    ctx,
    source,
    parts.legFrontFar,
    pxScale,
    spec.partPivots?.legFrontFar,
    spec.partScales?.legFrontFar ?? 1
  );
  ctx.restore();

  ctx.save();
  ctx.translate(
    tailOffX + (spec.tailOffsetX ?? 0) * pxScale,
    tailOffY + (spec.tailOffsetY ?? 0) * pxScale
  );
  ctx.rotate(pose.tailAngle);
  drawQuadPart(
    ctx,
    source,
    parts.tail,
    pxScale,
    spec.partPivots?.tail,
    spec.tailScale ?? spec.partScales?.tail ?? 1
  );
  ctx.restore();

  drawQuadPart(
    ctx,
    source,
    parts.torso,
    pxScale,
    spec.partPivots?.torso,
    spec.partScales?.torso ?? 1
  );

  ctx.save();
  ctx.translate(
    neckOffX + (spec.neckOffsetX ?? 0) * pxScale,
    neckOffY + (spec.neckOffsetY ?? 0) * pxScale + pose.headDropPx * pxScale
  );
  ctx.rotate(pose.headTilt);
  drawQuadPart(
    ctx,
    source,
    parts.head,
    pxScale,
    spec.partPivots?.head,
    spec.headScale ?? spec.partScales?.head ?? 1
  );
  ctx.restore();

  // Passagem 2 (cavaleiro): acoplado ao RIDER_SOCKET na sela acompanhando torsoBobPx / torsoTilt
  ctx.save();
  ctx.translate(riderOffX, riderOffY);
  if (spec.scaleX !== 1 || spec.scaleY !== 1) {
    ctx.scale(1 / spec.scaleX, 1 / spec.scaleY);
  }
  if (pose.torsoTilt !== 0) {
    ctx.rotate(-pose.torsoTilt * 0.45);
  }
  drawRiderAtSocket();
  ctx.restore();

  // Passagem 3 (frente): legBackNear -> legFrontNear sobre as pernas inferiores do cavaleiro
  const legBackNearExtra = spec.legOffsets?.legBackNear;
  ctx.save();
  ctx.translate(
    hipBackNearOffX + (legBackNearExtra?.x ?? 0) * pxScale,
    hipBackNearOffY + (legBackNearExtra?.y ?? 0) * pxScale
  );
  ctx.rotate(pose.legBackNear);
  drawQuadPart(
    ctx,
    source,
    parts.legBackNear,
    pxScale,
    spec.partPivots?.legBackNear,
    spec.partScales?.legBackNear ?? 1
  );
  ctx.restore();

  const legFrontNearExtra = spec.legOffsets?.legFrontNear;
  ctx.save();
  ctx.translate(
    shFrontNearOffX + (legFrontNearExtra?.x ?? 0) * pxScale,
    shFrontNearOffY + (legFrontNearExtra?.y ?? 0) * pxScale
  );
  ctx.rotate(pose.legFrontNear);
  drawQuadPart(
    ctx,
    source,
    parts.legFrontNear,
    pxScale,
    spec.partPivots?.legFrontNear,
    spec.partScales?.legFrontNear ?? 1
  );
  ctx.restore();

  ctx.restore();
  return true;
}
