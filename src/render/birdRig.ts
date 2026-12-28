import { getLoadedSprite } from './spriteAssets';
import { computeAgentPhaseOffset, MAX_RIG_ANIM_DT } from './villagerRig';

export type AmbientBirdSpecies = 'woodland' | 'eagle' | 'crow';
export type GroundBirdSpecies = 'duck' | 'pheasant';

export type AmbientBirdPartId = 'tail' | 'torso' | 'head' | 'wingFar' | 'wingNear';
export type GroundBirdPartId =
  | 'tail'
  | 'torso'
  | 'head'
  | 'wingFar'
  | 'wingNear'
  | 'legNear'
  | 'legFar';

export type BirdRigSheetKey =
  | 'bird_woodland_rigsheet'
  | 'bird_eagle_rigsheet'
  | 'bird_crow_rigsheet'
  | 'duck_rigsheet'
  | 'pheasant_rigsheet';

export interface BirdPartDef<T extends string = string> {
  id: T;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  pivotX: number;
  pivotY: number;
}

export interface BirdSocketDef {
  nx: number;
  ny: number;
}

export const BIRD_RIGSHEET_SIZE = 512;

/**
 * Molde Canônico de Aves Ambientais (`RIG_TEMPLATE_BIRD_AMBIENT` — 5 peças estritamente disjuntas em 512×512).
 * Compartilhado por Pássaro da Mata (`bird_woodland_rigsheet`), Águia (`bird_eagle_rigsheet`) e Corvo (`bird_crow_rigsheet`).
 */
export const RIG_TEMPLATE_BIRD_AMBIENT = {
  sheetSize: BIRD_RIGSHEET_SIZE,
  assembledHeightPx: 190,
  parts: {
    tail: { id: 'tail', sx: 4, sy: 4, sw: 146, sh: 228, pivotX: 0.84, pivotY: 0.36 },
    torso: { id: 'torso', sx: 156, sy: 4, sw: 210, sh: 228, pivotX: 0.50, pivotY: 0.52 },
    head: { id: 'head', sx: 372, sy: 4, sw: 136, sh: 228, pivotX: 0.22, pivotY: 0.58 },
    wingFar: { id: 'wingFar', sx: 16, sy: 244, sw: 220, sh: 264, pivotX: 0.68, pivotY: 0.85 },
    wingNear: { id: 'wingNear', sx: 264, sy: 244, sw: 232, sh: 264, pivotX: 0.36, pivotY: 0.18 },
  } as Record<AmbientBirdPartId, BirdPartDef<AmbientBirdPartId>>,
  sockets: {
    NECK_SOCKET: { nx: 0.86, ny: 0.38 } as BirdSocketDef,
    TAIL_SOCKET: { nx: 0.16, ny: 0.62 } as BirdSocketDef,
    WING_FAR_SOCKET: { nx: 0.58, ny: 0.40 } as BirdSocketDef,
    WING_NEAR_SOCKET: { nx: 0.48, ny: 0.48 } as BirdSocketDef,
  },
} as const;

/**
 * Molde Canônico de Aves Caçáveis Chão/Voo (`RIG_TEMPLATE_BIRD_GROUND` — 7 peças estritamente disjuntas em 512×512).
 * Compartilhado por Pato (`duck_rigsheet`) e Faisão (`pheasant_rigsheet`).
 * - No chão (`altitude <= 2`): oculta `wingFar` e `wingNear` (o `torso` já contém a asa dobrada no flanco) e anima as 2 patas.
 * - No ar (`altitude > 2`): recolhe as 2 patas sob o corpo e anima as 2 asas em batimento amplo + sombra projetada no chão.
 */
export const RIG_TEMPLATE_BIRD_GROUND = {
  sheetSize: BIRD_RIGSHEET_SIZE,
  assembledHeightPx: 235,
  torsoHeightPx: 112,
  parts: {
    tail: { id: 'tail', sx: 4, sy: 4, sw: 124, sh: 240, pivotX: 0.84, pivotY: 0.76 },
    torso: { id: 'torso', sx: 134, sy: 4, sw: 224, sh: 240, pivotX: 0.50, pivotY: 0.52 },
    head: { id: 'head', sx: 364, sy: 4, sw: 144, sh: 240, pivotX: 0.28, pivotY: 0.69 },
    wingFar: { id: 'wingFar', sx: 4, sy: 256, sw: 142, sh: 252, pivotX: 0.78, pivotY: 0.83 },
    wingNear: { id: 'wingNear', sx: 152, sy: 256, sw: 196, sh: 252, pivotX: 0.24, pivotY: 0.19 },
    legNear: { id: 'legNear', sx: 354, sy: 256, sw: 74, sh: 252, pivotX: 0.52, pivotY: 0.16 },
    legFar: { id: 'legFar', sx: 434, sy: 256, sw: 74, sh: 252, pivotX: 0.48, pivotY: 0.16 },
  } as Record<GroundBirdPartId, BirdPartDef<GroundBirdPartId>>,
  sockets: {
    NECK_SOCKET: { nx: 0.80, ny: 0.30 } as BirdSocketDef,
    TAIL_SOCKET: { nx: 0.14, ny: 0.54 } as BirdSocketDef,
    WING_FAR_SOCKET: { nx: 0.56, ny: 0.40 } as BirdSocketDef,
    WING_NEAR_SOCKET: { nx: 0.48, ny: 0.46 } as BirdSocketDef,
    LEG_NEAR_SOCKET: { nx: 0.42, ny: 0.73 } as BirdSocketDef,
    LEG_FAR_SOCKET: { nx: 0.52, ny: 0.71 } as BirdSocketDef,
  },
} as const;

export interface AmbientBirdRigSpec {
  sheetKey: Extract<
    BirdRigSheetKey,
    'bird_woodland_rigsheet' | 'bird_eagle_rigsheet' | 'bird_crow_rigsheet'
  >;
  baseHeightPx: number;
  flapSpeed: number;
  flapAmp: number;
  /** Fração do ciclo em que a ave plana com asas quase abertas (0..1) */
  glideDuty: number;
  glideCycleSec: number;
  shadowRx: number;
  shadowRy: number;
}

export const AMBIENT_BIRD_RIG_SPECS: Record<AmbientBirdSpecies, AmbientBirdRigSpec> = {
  woodland: {
    sheetKey: 'bird_woodland_rigsheet',
    baseHeightPx: 18,
    flapSpeed: 15.5,
    flapAmp: 0.58,
    glideDuty: 0.18,
    glideCycleSec: 2.8,
    shadowRx: 5.2,
    shadowRy: 2.1,
  },
  eagle: {
    sheetKey: 'bird_eagle_rigsheet',
    baseHeightPx: 30,
    flapSpeed: 6.4,
    flapAmp: 0.46,
    glideDuty: 0.62,
    glideCycleSec: 5.4,
    shadowRx: 10.5,
    shadowRy: 4.0,
  },
  crow: {
    sheetKey: 'bird_crow_rigsheet',
    baseHeightPx: 22,
    flapSpeed: 10.2,
    flapAmp: 0.52,
    glideDuty: 0.32,
    glideCycleSec: 3.8,
    shadowRx: 7.0,
    shadowRy: 2.7,
  },
};

export interface GroundBirdRigSpec {
  sheetKey: Extract<BirdRigSheetKey, 'duck_rigsheet' | 'pheasant_rigsheet'>;
  baseHeightPx: number;
  flapSpeed: number;
  flapAmp: number;
  shadowRx: number;
  shadowRy: number;
  neckOffsetX?: number;
  neckOffsetY?: number;
  tailOffsetX?: number;
  tailOffsetY?: number;
}

export const GROUND_BIRD_RIG_SPECS: Record<GroundBirdSpecies, GroundBirdRigSpec> = {
  duck: {
    sheetKey: 'duck_rigsheet',
    baseHeightPx: 24,
    flapSpeed: 15.0,
    flapAmp: 0.62,
    shadowRx: 8.6,
    shadowRy: 3.5,
    neckOffsetX: -4,
    neckOffsetY: 6,
    tailOffsetX: 10,
    tailOffsetY: 6,
  },
  pheasant: {
    sheetKey: 'pheasant_rigsheet',
    baseHeightPx: 27,
    flapSpeed: 16.5,
    flapAmp: 0.66,
    shadowRx: 9.2,
    shadowRy: 3.7,
    neckOffsetX: -4,
    neckOffsetY: 6,
    tailOffsetX: 12,
    tailOffsetY: 8,
  },
};

export type GroundBirdAnimState = 'idle' | 'graze' | 'walk' | 'fly' | 'hit' | 'dead';

export interface GroundBirdPose {
  torsoTilt: number;
  torsoBobPx: number;
  headTilt: number;
  headDropPx: number;
  tailAngle: number;
  legNear: number;
  legFar: number;
  wingNear: number;
  wingFar: number;
  blendRate: number;
}

interface GroundBirdPoseCacheEntry extends GroundBirdPose {
  lastTime: number;
}

const MAX_BIRD_POSE_CACHE = 96;
const groundBirdPoseCache = new Map<string, GroundBirdPoseCacheEntry>();

const BIRD_TARGET_SCRATCH: GroundBirdPose = {
  torsoTilt: 0,
  torsoBobPx: 0,
  headTilt: 0,
  headDropPx: 0,
  tailAngle: 0,
  legNear: 0,
  legFar: 0,
  wingNear: 0,
  wingFar: 0,
  blendRate: 12,
};

export function clearBirdAnimationCache(): void {
  groundBirdPoseCache.clear();
}

function birdSocketOffset<T extends string>(
  torso: BirdPartDef<T>,
  socket: BirdSocketDef,
  pxScale: number
): { x: number; y: number } {
  return {
    x: (socket.nx - torso.pivotX) * torso.sw * pxScale,
    y: (socket.ny - torso.pivotY) * torso.sh * pxScale,
  };
}

function drawBirdPart<T extends string>(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  part: BirdPartDef<T>,
  pxScale: number
): void {
  const dw = part.sw * pxScale;
  const dh = part.sh * pxScale;
  ctx.drawImage(
    source,
    part.sx,
    part.sy,
    part.sw,
    part.sh,
    -dw * part.pivotX,
    -dh * part.pivotY,
    dw,
    dh
  );
}

/**
 * Avalia o envelope de batimento/planagem [0..1] para aves ambientais (0 = planando, 1 = batendo forte).
 */
export function evaluateAmbientBirdFlapEnvelope(
  spec: AmbientBirdRigSpec,
  animTime: number,
  phaseOffset: number
): number {
  const cyclePos = ((animTime + phaseOffset) % spec.glideCycleSec) / spec.glideCycleSec;
  if (cyclePos < spec.glideDuty) {
    return 0.14;
  }
  return 1.0;
}

export interface AmbientBirdDrawParams {
  species: AmbientBirdSpecies;
  facing: 1 | -1;
  wingPhase: number;
  animTime: number;
  phaseOffset?: number;
  /** Altura visual acima do chão em pixels (usada para projetar sombra no chão quando > 0) */
  altitudePx?: number;
  /** Inclinação suave de subida/descida ou curva em radianos */
  pitchRad?: number;
  scaleMult?: number;
  drawShadow?: boolean;
}

/**
 * Desenha uma ave ambiental de 5 peças (`woodland`, `eagle`, `crow`) em `(0, 0)` no chão
 * ou elevada por `altitudePx` com sombra elíptica projetada abaixo.
 * Zero `ctx.filter`, zero alocações por frame.
 */
export function drawAmbientBirdRig(
  ctx: CanvasRenderingContext2D,
  params: AmbientBirdDrawParams
): boolean {
  const {
    species,
    facing,
    wingPhase,
    animTime,
    phaseOffset = 0,
    altitudePx = 0,
    pitchRad = 0,
    scaleMult = 1,
    drawShadow = true,
  } = params;

  const spec = AMBIENT_BIRD_RIG_SPECS[species];
  const sprite = getLoadedSprite(spec.sheetKey);
  if (!sprite) return false;

  const parts = RIG_TEMPLATE_BIRD_AMBIENT.parts;
  const sockets = RIG_TEMPLATE_BIRD_AMBIENT.sockets;
  const pxScale = (spec.baseHeightPx * scaleMult) / RIG_TEMPLATE_BIRD_AMBIENT.assembledHeightPx;

  const env = evaluateAmbientBirdFlapEnvelope(spec, animTime, phaseOffset);
  const flapWave = Math.sin(wingPhase);
  const wingNearAngle = flapWave * spec.flapAmp * env + (1 - env) * -0.18;
  const wingFarAngle = -flapWave * spec.flapAmp * 0.88 * env + (1 - env) * 0.14;
  const bodyBob = -flapWave * 2.4 * env;
  const tailPitch = -flapWave * 0.08 * env;
  const headPitch = Math.sin(animTime * 2.2 + phaseOffset) * 0.04;

  if (drawShadow && altitudePx > 0) {
    const heightAtten = Math.max(0.42, 1 - altitudePx * 0.0065);
    const alpha = Math.max(0.08, 0.22 * heightAtten);
    ctx.fillStyle = `rgba(30, 36, 22, ${alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(
      0,
      2,
      spec.shadowRx * scaleMult * heightAtten,
      spec.shadowRy * scaleMult * heightAtten,
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }

  const neckOff = birdSocketOffset(parts.torso, sockets.NECK_SOCKET, pxScale);
  const tailOff = birdSocketOffset(parts.torso, sockets.TAIL_SOCKET, pxScale);
  const wingFarOff = birdSocketOffset(parts.torso, sockets.WING_FAR_SOCKET, pxScale);
  const wingNearOff = birdSocketOffset(parts.torso, sockets.WING_NEAR_SOCKET, pxScale);

  ctx.save();
  ctx.translate(0, -altitudePx + bodyBob);
  if (facing < 0) ctx.scale(-1, 1);
  if (pitchRad !== 0) ctx.rotate(pitchRad);

  // 1. Asa distante (atrás do corpo)
  ctx.save();
  ctx.translate(wingFarOff.x, wingFarOff.y);
  ctx.rotate(wingFarAngle);
  drawBirdPart(ctx, sprite.source, parts.wingFar, pxScale);
  ctx.restore();

  // 2. Cauda em leque
  ctx.save();
  ctx.translate(tailOff.x, tailOff.y);
  ctx.rotate(tailPitch);
  drawBirdPart(ctx, sprite.source, parts.tail, pxScale);
  ctx.restore();

  // 3. Corpo central
  drawBirdPart(ctx, sprite.source, parts.torso, pxScale);

  // 4. Cabeça
  ctx.save();
  ctx.translate(neckOff.x, neckOff.y);
  ctx.rotate(headPitch);
  drawBirdPart(ctx, sprite.source, parts.head, pxScale);
  ctx.restore();

  // 5. Asa próxima (primeiro plano)
  ctx.save();
  ctx.translate(wingNearOff.x, wingNearOff.y);
  ctx.rotate(wingNearAngle);
  drawBirdPart(ctx, sprite.source, parts.wingNear, pxScale);
  ctx.restore();

  ctx.restore();
  return true;
}

export function evaluateGroundBirdTargetPose(
  state: GroundBirdAnimState,
  animTime: number,
  phaseOffset: number,
  stridePhase: number,
  spec: GroundBirdRigSpec,
  out: GroundBirdPose = { ...BIRD_TARGET_SCRATCH }
): GroundBirdPose {
  const breath = Math.sin(animTime * 2.6 + phaseOffset);

  out.torsoTilt = breath * 0.016;
  out.torsoBobPx = -breath * 1.4;
  out.headTilt = Math.sin(animTime * 1.9 + phaseOffset) * 0.05;
  out.headDropPx = -breath * 1.0;
  out.tailAngle = Math.sin(animTime * 3.0 + phaseOffset) * 0.06;
  out.legNear = 0;
  out.legFar = 0;
  out.wingNear = 0;
  out.wingFar = 0;
  out.blendRate = 11;

  if (state === 'dead') {
    out.blendRate = 14;
    return out;
  }

  if (state === 'hit') {
    out.torsoTilt = -0.16;
    out.headTilt = -0.18;
    out.wingNear = -0.35;
    out.wingFar = 0.35;
    out.blendRate = 22;
    return out;
  }

  if (state === 'fly') {
    const flap = Math.sin(animTime * spec.flapSpeed + phaseOffset);
    out.torsoTilt = -0.14 + flap * 0.06;
    out.torsoBobPx = -flap * 6.5;
    out.headTilt = 0.08;
    out.headDropPx = -2;
    out.tailAngle = -0.10 - flap * 0.08;
    // Patas recolhidas para trás sob o corpo durante o voo
    out.legNear = 0.92;
    out.legFar = 0.82;
    out.wingNear = flap * spec.flapAmp;
    out.wingFar = -flap * spec.flapAmp * 0.9;
    out.blendRate = 18;
    return out;
  }

  if (state === 'walk') {
    const p = stridePhase * 1.7 + phaseOffset;
    const swing = Math.sin(p) * 0.42;
    const lift = Math.abs(Math.sin(p));
    out.legNear = swing;
    out.legFar = -swing;
    out.torsoBobPx = -lift * 5.2;
    out.torsoTilt = Math.cos(p) * 0.05;
    out.headTilt = -out.torsoTilt * 0.6 + Math.sin(p * 2) * 0.05;
    out.tailAngle = Math.sin(p) * 0.12;
    out.blendRate = 14;
    return out;
  }

  if (state === 'graze') {
    const peck = Math.max(0, Math.sin(animTime * 4.2 + phaseOffset));
    out.torsoTilt = 0.12 + peck * 0.08;
    out.torsoBobPx = 4 + peck * 3;
    out.headTilt = 0.45 + peck * 0.24;
    out.headDropPx = 18 + peck * 10;
    out.tailAngle = -0.14 - peck * 0.08;
    out.blendRate = 10;
    return out;
  }

  return out;
}

function stepInterpolatedGroundBirdPose(
  entityId: string,
  target: GroundBirdPose,
  animTime: number
): GroundBirdPose {
  let state = groundBirdPoseCache.get(entityId);
  if (!state || animTime < state.lastTime) {
    if (!state) {
      if (groundBirdPoseCache.size >= MAX_BIRD_POSE_CACHE) {
        const oldestKey = groundBirdPoseCache.keys().next().value;
        if (oldestKey !== undefined) groundBirdPoseCache.delete(oldestKey);
      }
      state = { ...target, lastTime: animTime };
      groundBirdPoseCache.set(entityId, state);
    } else {
      state.lastTime = animTime;
      state.torsoTilt = target.torsoTilt;
      state.torsoBobPx = target.torsoBobPx;
      state.headTilt = target.headTilt;
      state.headDropPx = target.headDropPx;
      state.tailAngle = target.tailAngle;
      state.legNear = target.legNear;
      state.legFar = target.legFar;
      state.wingNear = target.wingNear;
      state.wingFar = target.wingFar;
      state.blendRate = target.blendRate;
    }
    return state;
  }

  const dt = Math.min(MAX_RIG_ANIM_DT, Math.max(0, animTime - state.lastTime));
  state.lastTime = animTime;
  if (dt <= 0) return state;

  const alpha = 1 - Math.exp(-target.blendRate * dt);
  state.torsoTilt += (target.torsoTilt - state.torsoTilt) * alpha;
  state.torsoBobPx += (target.torsoBobPx - state.torsoBobPx) * alpha;
  state.headTilt += (target.headTilt - state.headTilt) * alpha;
  state.headDropPx += (target.headDropPx - state.headDropPx) * alpha;
  state.tailAngle += (target.tailAngle - state.tailAngle) * alpha;
  state.legNear += (target.legNear - state.legNear) * alpha;
  state.legFar += (target.legFar - state.legFar) * alpha;
  state.wingNear += (target.wingNear - state.wingNear) * alpha;
  state.wingFar += (target.wingFar - state.wingFar) * alpha;
  state.blendRate = target.blendRate;
  return state;
}

export interface GroundBirdDrawParams {
  entityId: string;
  species: GroundBirdSpecies;
  facing: 1 | -1;
  state: GroundBirdAnimState;
  stridePhase: number;
  animTime: number;
  altitudePx?: number;
  scaleMult?: number;
  drawShadow?: boolean;
}

/**
 * Desenha uma ave caçável híbrida de 7 peças (`duck`, `pheasant`) com origem no chão `(0, 0)`.
 * - Quando `altitudePx <= 2` e `state !== 'fly'`: oculta `wingFar` e `wingNear` (asa dobrada já pintada no torso).
 * - Quando voando (`altitudePx > 2` ou `state === 'fly'`): eleva em `-altitudePx`, suaviza sombra no chão,
 *   recolhe as 2 patas sob o corpo e bate as 2 asas em sincronia.
 * - Pose `'dead'` pronta para uso direto no `corpseManager.ts` no Passo B.
 */
export function drawGroundBirdRig(
  ctx: CanvasRenderingContext2D,
  params: GroundBirdDrawParams
): boolean {
  const {
    entityId,
    species,
    facing,
    state,
    stridePhase,
    animTime,
    altitudePx = 0,
    scaleMult = 1,
    drawShadow = true,
  } = params;

  const spec = GROUND_BIRD_RIG_SPECS[species];
  const sprite = getLoadedSprite(spec.sheetKey);
  if (!sprite) return false;

  const parts = RIG_TEMPLATE_BIRD_GROUND.parts;
  const sockets = RIG_TEMPLATE_BIRD_GROUND.sockets;
  const pxScale = (spec.baseHeightPx * scaleMult) / RIG_TEMPLATE_BIRD_GROUND.assembledHeightPx;

  const isAirborne = state === 'fly' || altitudePx > 2;
  const effState: GroundBirdAnimState = state === 'dead' ? 'dead' : isAirborne ? 'fly' : state;

  const phaseOffset = computeAgentPhaseOffset(entityId);
  const target = evaluateGroundBirdTargetPose(
    effState,
    animTime,
    phaseOffset,
    stridePhase,
    spec,
    BIRD_TARGET_SCRATCH
  );
  const pose = stepInterpolatedGroundBirdPose(entityId, target, animTime);

  if (drawShadow) {
    const heightAtten = isAirborne ? Math.max(0.45, 1 - altitudePx * 0.009) : 1;
    const shadowAlpha = isAirborne ? Math.max(0.1, 0.25 * heightAtten) : 0.25;
    ctx.fillStyle = `rgba(34, 40, 22, ${shadowAlpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(
      0,
      2.2,
      spec.shadowRx * scaleMult * heightAtten,
      spec.shadowRy * scaleMult * heightAtten,
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }

  const torsoY =
    -RIG_TEMPLATE_BIRD_GROUND.torsoHeightPx * pxScale + pose.torsoBobPx * pxScale - altitudePx;

  const neckOff = birdSocketOffset(parts.torso, sockets.NECK_SOCKET, pxScale);
  const tailOff = birdSocketOffset(parts.torso, sockets.TAIL_SOCKET, pxScale);
  const wingFarOff = birdSocketOffset(parts.torso, sockets.WING_FAR_SOCKET, pxScale);
  const wingNearOff = birdSocketOffset(parts.torso, sockets.WING_NEAR_SOCKET, pxScale);
  const legNearOff = birdSocketOffset(parts.torso, sockets.LEG_NEAR_SOCKET, pxScale);
  const legFarOff = birdSocketOffset(parts.torso, sockets.LEG_FAR_SOCKET, pxScale);

  ctx.save();
  if (facing < 0) ctx.scale(-1, 1);
  if (state === 'dead') {
    ctx.translate(0, -spec.baseHeightPx * scaleMult * 0.1);
    ctx.rotate(Math.PI * 0.46);
  }

  ctx.translate(0, torsoY);
  ctx.rotate(pose.torsoTilt);

  // 1. Asa distante (somente quando em voo)
  if (isAirborne && state !== 'dead') {
    ctx.save();
    ctx.translate(wingFarOff.x, wingFarOff.y);
    ctx.rotate(pose.wingFar);
    drawBirdPart(ctx, sprite.source, parts.wingFar, pxScale);
    ctx.restore();
  }

  // 2. Pata distante (atrás do tronco)
  ctx.save();
  ctx.translate(legFarOff.x, legFarOff.y);
  ctx.rotate(pose.legFar);
  drawBirdPart(ctx, sprite.source, parts.legFar, pxScale);
  ctx.restore();

  // 3. Cauda
  ctx.save();
  ctx.translate(
    tailOff.x + (spec.tailOffsetX ?? 0) * pxScale,
    tailOff.y + (spec.tailOffsetY ?? 0) * pxScale
  );
  ctx.rotate(pose.tailAngle);
  drawBirdPart(ctx, sprite.source, parts.tail, pxScale);
  ctx.restore();

  // 4. Tronco central (já contém a asa dobrada no flanco quando pousada)
  drawBirdPart(ctx, sprite.source, parts.torso, pxScale);

  // 5. Cabeça
  ctx.save();
  ctx.translate(
    neckOff.x + (spec.neckOffsetX ?? 0) * pxScale,
    neckOff.y + (spec.neckOffsetY ?? 0) * pxScale + pose.headDropPx * pxScale
  );
  ctx.rotate(pose.headTilt);
  drawBirdPart(ctx, sprite.source, parts.head, pxScale);
  ctx.restore();

  // 6. Pata próxima
  ctx.save();
  ctx.translate(legNearOff.x, legNearOff.y);
  ctx.rotate(pose.legNear);
  drawBirdPart(ctx, sprite.source, parts.legNear, pxScale);
  ctx.restore();

  // 7. Asa próxima (primeiro plano — somente quando em voo)
  if (isAirborne && state !== 'dead') {
    ctx.save();
    ctx.translate(wingNearOff.x, wingNearOff.y);
    ctx.rotate(pose.wingNear);
    drawBirdPart(ctx, sprite.source, parts.wingNear, pxScale);
    ctx.restore();
  }

  ctx.restore();
  return true;
}
