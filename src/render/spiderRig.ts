import type { Monster, MonsterSpecies } from '../types/world';
import { getLoadedSprite } from './spriteAssets';
import { getTintedAgentSprite } from './spriteTintCache';
import { computeAgentPhaseOffset } from './villagerRig';

export type SpiderPartId =
  | 'cephalothorax'
  | 'abdomen'
  | 'legL1'
  | 'legR1'
  | 'legL2'
  | 'legR2'
  | 'legL3'
  | 'legR3'
  | 'legL4'
  | 'legR4';

export interface SpiderPartDef {
  id: SpiderPartId;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Pivô normalizado (0..1) dentro da caixa de origem na folha 512×512 */
  pivotX: number;
  pivotY: number;
}

export interface SpiderSocketDef {
  nx: number;
  ny: number;
  restAngle?: number;
}

export interface SpiderRigSpec {
  sheetKey: 'spider_rigsheet';
  /** Largura visual alvo em pixels de mundo */
  baseWidthPx: number;
  scale: number;
  /** Tintagem opcional O(1) para variantes (ex.: Matriarca escura) */
  tintHex?: string;
}

export const SPIDER_RIGSHEET_SIZE = 512;

/**
 * Molde Canônico de Aracnídeo (`RIG_TEMPLATE_SPIDER` — 10 peças estritamente disjuntas em 512×512).
 * Compartilhado por Aranha Gigante (`spider`), Aranhazinha (`spiderling`, 0.64×) e
 * Matriarca das Teias (`spider_matriarch`, 1.32× com tint `#4B3646`).
 */
export const RIG_TEMPLATE_SPIDER = {
  sheetSize: SPIDER_RIGSHEET_SIZE,
  /** Altura base aproximada do conjunto no espaço da folha 512×512 */
  assembledHeightPx: 376,
  parts: {
    cephalothorax: { id: 'cephalothorax', sx: 192, sy: 98, sw: 127, sh: 157, pivotX: 0.50, pivotY: 0.52 },
    abdomen: { id: 'abdomen', sx: 200, sy: 276, sw: 111, sh: 146, pivotX: 0.50, pivotY: 0.14 },
    legL1: { id: 'legL1', sx: 44, sy: 90, sw: 148, sh: 113, pivotX: 0.94, pivotY: 0.84 },
    legR1: { id: 'legR1', sx: 320, sy: 90, sw: 148, sh: 112, pivotX: 0.06, pivotY: 0.84 },
    legL2: { id: 'legL2', sx: 18, sy: 177, sw: 166, sh: 69, pivotX: 0.95, pivotY: 0.56 },
    legR2: { id: 'legR2', sx: 328, sy: 177, sw: 166, sh: 69, pivotX: 0.05, pivotY: 0.56 },
    legL3: { id: 'legL3', sx: 37, sy: 250, sw: 151, sh: 114, pivotX: 0.94, pivotY: 0.24 },
    legR3: { id: 'legR3', sx: 324, sy: 250, sw: 151, sh: 114, pivotX: 0.06, pivotY: 0.24 },
    legL4: { id: 'legL4', sx: 92, sy: 282, sw: 108, sh: 184, pivotX: 0.88, pivotY: 0.10 },
    legR4: { id: 'legR4', sx: 312, sy: 282, sw: 108, sh: 184, pivotX: 0.12, pivotY: 0.10 },
  } as Record<SpiderPartId, SpiderPartDef>,
  sockets: {
    ABDOMEN_SOCKET: { nx: 0.50, ny: 0.92 } as SpiderSocketDef,
    LEG_L1: { nx: 0.12, ny: 0.44 } as SpiderSocketDef,
    LEG_R1: { nx: 0.88, ny: 0.44 } as SpiderSocketDef,
    LEG_L2: { nx: 0.10, ny: 0.56 } as SpiderSocketDef,
    LEG_R2: { nx: 0.90, ny: 0.56 } as SpiderSocketDef,
    LEG_L3: { nx: 0.12, ny: 0.68 } as SpiderSocketDef,
    LEG_R3: { nx: 0.88, ny: 0.68 } as SpiderSocketDef,
    LEG_L4: { nx: 0.18, ny: 0.80 } as SpiderSocketDef,
    LEG_R4: { nx: 0.82, ny: 0.80 } as SpiderSocketDef,
  },
} as const;

export const SPIDER_RIG_SPECS: Partial<Record<MonsterSpecies, SpiderRigSpec>> = {
  spider: {
    sheetKey: 'spider_rigsheet',
    baseWidthPx: 54,
    scale: 1.0,
  },
  spiderling: {
    sheetKey: 'spider_rigsheet',
    baseWidthPx: 54,
    scale: 0.64,
  },
  spider_matriarch: {
    sheetKey: 'spider_rigsheet',
    baseWidthPx: 54,
    scale: 1.32,
    tintHex: '#4B3646',
  },
};

function drawSpiderPart(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  part: SpiderPartDef,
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

function socketOffset(
  parent: SpiderPartDef,
  socket: SpiderSocketDef,
  pxScale: number
): { x: number; y: number } {
  return {
    x: (socket.nx - parent.pivotX) * parent.sw * pxScale,
    y: (socket.ny - parent.pivotY) * parent.sh * pxScale,
  };
}

/**
 * Desenha aranhas articuladas (`spider`, `spiderling`, `spider_matriarch`) com marcha
 * alternada de 8 patas (tetrapode diagonal A vs B) e balanço orgânico do abdômen.
 */
export function drawSpiderRig(
  ctx: CanvasRenderingContext2D,
  monster: Monster,
  animTime: number
): boolean {
  const spec = SPIDER_RIG_SPECS[monster.species];
  if (!spec) return false;

  const baseSprite = getLoadedSprite(spec.sheetKey);
  if (!baseSprite) return false;

  const sprite = spec.tintHex
    ? (getTintedAgentSprite(spec.sheetKey, 'monster_tint', spec.tintHex) ?? baseSprite)
    : baseSprite;

  const parts = RIG_TEMPLATE_SPIDER.parts;
  const sockets = RIG_TEMPLATE_SPIDER.sockets;
  const pxScale = (spec.baseWidthPx * spec.scale) / 380;
  const phaseOffset = computeAgentPhaseOffset(monster.id);
  const isDead = monster.state === 'dead';
  const isMoving =
    monster.state === 'patrolling' || monster.state === 'chasing' || monster.state === 'fleeing';
  const isAttacking = monster.attackAnimTimer > 0;
  const isHit = monster.hitAnimTimer > 0;

  const gaitPhase = monster.walkPhase * 2.1 + phaseOffset;
  const strideAmp = isMoving ? 0.24 : 0.04;
  const stepA = Math.sin(isMoving ? gaitPhase : animTime * 2.2 + phaseOffset) * strideAmp;
  const stepB = -stepA;
  const attackRaise = isAttacking ? Math.sin(animTime * 18) * 0.26 - 0.16 : 0;
  const breath = Math.sin(animTime * 3.1 + phaseOffset);
  const abdomenSway = isMoving
    ? Math.sin(gaitPhase * 0.5) * 0.10
    : breath * 0.04;
  const bodyBob = isMoving
    ? -Math.abs(Math.sin(gaitPhase)) * 3.2
    : -breath * 1.1;
  const bodyY = -20 * spec.scale + bodyBob;

  ctx.save();
  ctx.translate(0, bodyY);
  if (isDead) {
    ctx.scale(1.06, -0.78);
    ctx.rotate(0.14);
  } else if (isHit) {
    ctx.rotate(-0.14 * monster.facing);
  }

  // Abdômen articulado atrás/abaixo do cefalotórax
  const abdOff = socketOffset(parts.cephalothorax, sockets.ABDOMEN_SOCKET, pxScale);
  ctx.save();
  ctx.translate(abdOff.x, abdOff.y);
  ctx.rotate(abdomenSway);
  if (!isDead) {
    const abdPulse = 1 + breath * 0.04;
    ctx.scale(abdPulse, 1 / Math.max(0.92, abdPulse));
  }
  drawSpiderPart(ctx, sprite.source, parts.abdomen, pxScale);
  ctx.restore();

  // 8 patas em marcha alternada (Grupo A: L1, R2, L3, R4 | Grupo B: R1, L2, R3, L4)
  const legPairs: Array<{
    part: SpiderPartDef;
    socket: SpiderSocketDef;
    angle: number;
  }> = [
    { part: parts.legL4, socket: sockets.LEG_L4, angle: stepB * 0.85 },
    { part: parts.legR4, socket: sockets.LEG_R4, angle: stepA * 0.85 },
    { part: parts.legL3, socket: sockets.LEG_L3, angle: stepA },
    { part: parts.legR3, socket: sockets.LEG_R3, angle: stepB },
    { part: parts.legL2, socket: sockets.LEG_L2, angle: stepB * 1.05 },
    { part: parts.legR2, socket: sockets.LEG_R2, angle: stepA * 1.05 },
    { part: parts.legL1, socket: sockets.LEG_L1, angle: stepA * 1.15 + attackRaise },
    { part: parts.legR1, socket: sockets.LEG_R1, angle: stepB * 1.15 - attackRaise },
  ];

  for (let i = 0; i < legPairs.length; i++) {
    const lp = legPairs[i];
    const off = socketOffset(parts.cephalothorax, lp.socket, pxScale);
    ctx.save();
    ctx.translate(off.x, off.y);
    ctx.rotate(lp.angle);
    drawSpiderPart(ctx, sprite.source, lp.part, pxScale);
    ctx.restore();
  }

  // Cefalotórax central por cima das juntas das patas
  drawSpiderPart(ctx, sprite.source, parts.cephalothorax, pxScale);

  ctx.restore();
  return true;
}
