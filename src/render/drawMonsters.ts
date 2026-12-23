import type { DungeonSite, Monster, MonsterSpecies, Season } from '../types/world';
import {
  ALL_MONSTER_SPECIES,
  MONSTER_CATALOG,
  SINGLE_FRAME_MONSTER_SPECIES_SET,
} from '../simulation/monsterCatalog';
import {
  DEFAULT_SPRITE_PATHS,
  getLoadedSprite,
  LAZY_SPRITE_FALLBACK_PATHS,
  type SpriteKey,
} from './spriteAssets';
import { getTintedAgentSprite } from './spriteTintCache';
import {
  computeAgentPhaseOffset,
  drawMonsterHumanoidRig,
  HUMANOID_MONSTER_RIG_SPECS,
} from './villagerRig';
import { drawMonsterQuadrupedRig, QUADRUPED_MONSTER_SPECS } from './quadrupedRig';
import { drawSpiderRig, SPIDER_RIG_SPECS } from './spiderRig';

const INK = '#3b2f24';

export type SlimeFrameKey = 'slime_idle' | 'slime_jump_prep' | 'slime_jump_up' | 'slime_fall_land';

export const SLIME_CYCLE_FRAMES: readonly SlimeFrameKey[] = [
  'slime_idle',
  'slime_jump_prep',
  'slime_jump_up',
  'slime_fall_land',
] as const;

/** Paleta elemental O(1) para reutilizar os 4 quadros do Slime preservando brilho especular e olhos */
export const ELEMENTAL_SLIME_PALETTE = {
  fire: '#E8532A',
  ice: '#4DC4E8',
  toxic: '#9B4DCA',
  electric: '#F2C12E',
} as const;

export function isSlime4FrameSpecies(species: MonsterSpecies): boolean {
  return (
    species === 'slime' ||
    species === 'slime_fire' ||
    species === 'slime_ice' ||
    species === 'slime_toxic' ||
    species === 'king_slime'
  );
}

/**
 * Seleciona o quadro exato da sequência de 4 quadros do Slime (`idle → jump_prep → jump_up → fall_land`)
 * e devolve a fração vertical de salto sincronizada (`liftRatio` em `[0, 1]`).
 */
export function resolveSlimeAnimationFrame(
  monster: Pick<Monster, 'id' | 'state' | 'walkPhase' | 'attackAnimTimer'>,
  _animTime: number
): { frameKey: SlimeFrameKey; liftRatio: number } {
  if (monster.state === 'dead') {
    return { frameKey: 'slime_fall_land', liftRatio: 0 };
  }
  if (monster.attackAnimTimer > 0) {
    const t = Math.max(0, Math.min(1, 1 - monster.attackAnimTimer / 0.36));
    if (t < 0.25) return { frameKey: 'slime_jump_prep', liftRatio: 0 };
    if (t < 0.72) {
      const airT = (t - 0.25) / 0.47;
      return { frameKey: 'slime_jump_up', liftRatio: Math.sin(airT * Math.PI) };
    }
    return { frameKey: 'slime_fall_land', liftRatio: 0 };
  }
  const isMoving =
    monster.state === 'patrolling' || monster.state === 'chasing' || monster.state === 'fleeing';
  if (!isMoving) {
    return { frameKey: 'slime_idle', liftRatio: 0 };
  }
  const phaseOffset = computeAgentPhaseOffset(monster.id) / (Math.PI * 2);
  const rawU = (monster.walkPhase * 0.42 + phaseOffset) % 1;
  const u = rawU < 0 ? rawU + 1 : rawU;
  if (u < 0.22) {
    return { frameKey: 'slime_jump_prep', liftRatio: 0 };
  }
  if (u < 0.62) {
    const airT = (u - 0.22) / 0.40;
    return { frameKey: 'slime_jump_up', liftRatio: Math.sin(airT * Math.PI) };
  }
  if (u < 0.84) {
    return { frameKey: 'slime_fall_land', liftRatio: 0 };
  }
  return { frameKey: 'slime_idle', liftRatio: 0 };
}

// Scratch canvas reutilizável para flash de impacto aderente à silhueta (zero ctx.filter / zero alocação por frame)
let hitFlashScratchCanvas: HTMLCanvasElement | null = null;
let hitFlashScratchCtx: CanvasRenderingContext2D | null = null;

function drawHitFlashSilhouette(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  left: number,
  top: number,
  drawW: number,
  drawH: number,
  alpha: number
): void {
  if (typeof document === 'undefined' || drawW <= 0 || drawH <= 0 || alpha <= 0) return;
  const cw = Math.max(2, Math.ceil(drawW));
  const ch = Math.max(2, Math.ceil(drawH));
  if (!hitFlashScratchCanvas) {
    hitFlashScratchCanvas = document.createElement('canvas');
  }
  if (hitFlashScratchCanvas.width < cw || hitFlashScratchCanvas.height < ch) {
    hitFlashScratchCanvas.width = Math.max(hitFlashScratchCanvas.width, cw);
    hitFlashScratchCanvas.height = Math.max(hitFlashScratchCanvas.height, ch);
    hitFlashScratchCtx = null;
  }
  if (!hitFlashScratchCtx) {
    hitFlashScratchCtx = hitFlashScratchCanvas.getContext('2d');
    if (hitFlashScratchCtx) {
      hitFlashScratchCtx.imageSmoothingEnabled = true;
      hitFlashScratchCtx.imageSmoothingQuality = 'high';
    }
  }
  if (!hitFlashScratchCtx) return;

  const sCtx = hitFlashScratchCtx;
  sCtx.save();
  sCtx.globalCompositeOperation = 'source-over';
  sCtx.clearRect(0, 0, cw, ch);
  sCtx.drawImage(source, 0, 0, cw, ch);
  sCtx.globalCompositeOperation = 'source-atop';
  sCtx.fillStyle = '#FFFFFF';
  sCtx.fillRect(0, 0, cw, ch);
  sCtx.restore();

  ctx.save();
  ctx.globalAlpha = Math.min(0.55, alpha);
  ctx.drawImage(hitFlashScratchCanvas, 0, 0, cw, ch, left, top, drawW, drawH);
  ctx.restore();
}

export interface MonsterPoseScaleSpec {
  targetHeight: number;
  attackHeightScale: number;
  hitHeightScale: number;
}

/**
 * Calibração visual de proporção entre poses (Base vs _attack / _hit) para criaturas
 * cujos quadros de golpe possuem efeitos ou projeção diferente (ex.: raios acima do cajado no Lich).
 */
export const MONSTER_POSE_SCALE_BY_SPRITE: Partial<Record<SpriteKey, MonsterPoseScaleSpec>> = {
  boss_lich: {
    targetHeight: 148,
    attackHeightScale: 1.26,
    hitHeightScale: 0.98,
  },
  monster_zombie: {
    targetHeight: 56,
    attackHeightScale: 0.94,
    hitHeightScale: 0.98,
  },
};

const EXTRA_MONSTER_SPRITE_BASE: Record<string, SpriteKey> = {
  lich: 'boss_lich',
  zombie: 'monster_zombie',
};

const SINGLE_FRAME_MONSTER_SPECIES: ReadonlySet<MonsterSpecies> = SINGLE_FRAME_MONSTER_SPECIES_SET;

export const MONSTER_TINT_HEX: Partial<Record<MonsterSpecies, string>> = Object.fromEntries(
  ALL_MONSTER_SPECIES.filter((sp) => MONSTER_CATALOG[sp].tintHex).map((sp) => [
    sp,
    MONSTER_CATALOG[sp].tintHex!,
  ])
) as Partial<Record<MonsterSpecies, string>>;

const MONSTER_BASE_SPRITE_MAP: Record<MonsterSpecies, SpriteKey> = Object.fromEntries(
  ALL_MONSTER_SPECIES.map((sp) => [sp, MONSTER_CATALOG[sp].spriteKey as SpriteKey])
) as Record<MonsterSpecies, SpriteKey>;

export const MONSTER_FALLBACK_COLORS: Record<MonsterSpecies, string> = Object.fromEntries(
  ALL_MONSTER_SPECIES.map((sp) => [sp, MONSTER_CATALOG[sp].fallbackColor])
) as Record<MonsterSpecies, string>;

function hasRegisteredSpriteKey(key: string): key is SpriteKey {
  return key in DEFAULT_SPRITE_PATHS || key in LAZY_SPRITE_FALLBACK_PATHS;
}

/**
 * Resolve sprite (com tintagem O(1) para variantes elementais/subsolo, zero ctx.filter)
 * para reutilização limpa no mini-canvas 2.5D do `DungeonWatchModal`.
 * Usa `_attack` / `_hit` exclusivamente em espécies multi-frame com chave registrada,
 * evitando qualquer 404 em monstros single-frame ou após limpeza de variantes redundantes.
 */
export function getDungeonMonsterVisualSprite(
  species: MonsterSpecies,
  pose: 'idle' | 'attack' | 'hit' = 'idle'
) {
  const fallback = EXTRA_MONSTER_SPRITE_BASE[species] ?? MONSTER_BASE_SPRITE_MAP[species];
  const isSlime4 = isSlime4FrameSpecies(species);
  const isSingleFrame = SINGLE_FRAME_MONSTER_SPECIES.has(species);
  const hitKey = `${fallback}_hit`;
  const attackKey = `${fallback}_attack`;
  const primary: SpriteKey = isSlime4
    ? pose === 'attack'
      ? 'slime_jump_up'
      : pose === 'hit'
        ? 'slime_fall_land'
        : 'slime_idle'
    : !isSingleFrame && pose === 'hit' && hasRegisteredSpriteKey(hitKey)
      ? hitKey
      : !isSingleFrame && pose === 'attack' && hasRegisteredSpriteKey(attackKey)
        ? attackKey
        : fallback;

  const tintHex = MONSTER_TINT_HEX[species];
  const tintMode = isSlime4 ? 'slime_elemental' : 'monster_tint';
  const resolveTinted = (key: SpriteKey) =>
    tintHex
      ? (getTintedAgentSprite(key, tintMode, tintHex) ?? getLoadedSprite(key))
      : getLoadedSprite(key);

  const primarySprite = resolveTinted(primary);
  const sprite =
    primarySprite ??
    (isSlime4 && primary !== 'slime_idle' ? resolveTinted('slime_idle') : null) ??
    (primary !== fallback ? resolveTinted(fallback) : null);
  const usedPoseFrame = Boolean(primarySprite && primary !== fallback);
  const poseSpec = MONSTER_POSE_SCALE_BY_SPRITE[fallback];
  const heightScale =
    usedPoseFrame && poseSpec
      ? pose === 'attack'
        ? poseSpec.attackHeightScale
        : pose === 'hit'
          ? poseSpec.hitHeightScale
          : 1
      : 1;

  return {
    sprite,
    fallbackColor: MONSTER_FALLBACK_COLORS[species] ?? '#7D7970',
    targetHeight: MONSTER_CATALOG[species]?.targetHeight ?? 54,
    heightScale,
    usedPoseFrame,
  };
}

const DUNGEON_ROOM_MONSTER_SCRATCH: Monster = {
  id: 'room_mon',
  species: 'slime',
  name: '',
  isBoss: false,
  dangerTier: 1,
  dungeonId: null,
  homeX: 0,
  homeY: 0,
  leashRadius: 0,
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  facing: -1,
  walkPhase: 0,
  state: 'idle',
  stateTimer: 0,
  targetPos: null,
  aggroTargetId: null,
  stats: { vig: 4, agi: 4, ast: 2, cor: 4 },
  hp: 10,
  maxHp: 10,
  armorClass: 10,
  attackBonus: 2,
  damageDie: 4,
  damageBonus: 0,
  attackCooldownMax: 1.5,
  combatCooldown: 0,
  attackAnimTimer: 0,
  hitAnimTimer: 0,
  attackCount: 0,
  regenTimer: 0,
  fireSuppressedTimer: 0,
  fadeTimer: 0,
};

/**
 * v0.34.0: Renderiza monstros com rig articulado (humanoide/quadrúpede) ou sequência de 4 quadros
 * de Slime dentro da sala 2.5D do `DungeonWatchModal` usando scratch zero-GC.
 * Retorna `false` quando a espécie deve usar fallback single-frame tradicional.
 */
export function drawRoomMonsterRigOrSlime(
  ctx: CanvasRenderingContext2D,
  roomKey: string,
  species: MonsterSpecies,
  animTime: number,
  walkPhase: number,
  isMoving: boolean,
  attackTimer: number,
  hitTimer: number,
  isBoss: boolean,
  baseDrawH: number
): boolean {
  const scratch = DUNGEON_ROOM_MONSTER_SCRATCH;
  scratch.id = roomKey;
  scratch.species = species;
  scratch.isBoss = isBoss;
  scratch.facing = 1; // caller aplica scale(-squashX, squashY)
  scratch.walkPhase = walkPhase;
  scratch.state = attackTimer > 0 ? 'fighting' : isMoving ? 'chasing' : 'idle';
  scratch.attackAnimTimer = attackTimer;
  scratch.hitAnimTimer = hitTimer;

  const hSpec = HUMANOID_MONSTER_RIG_SPECS[species];
  if (hSpec) {
    const scale = baseDrawH / Math.max(24, hSpec.baseHeightPx * hSpec.scaleY);
    ctx.save();
    ctx.scale(scale, scale);
    const drew = drawMonsterHumanoidRig(ctx, scratch, animTime);
    ctx.restore();
    if (drew && hitTimer > 0) {
      ctx.fillStyle = `rgba(255, 250, 238, ${Math.min(0.45, hitTimer * 1.9).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(0, -baseDrawH * 0.48, baseDrawH * 0.28, baseDrawH * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    return drew;
  }

  const qSpec = QUADRUPED_MONSTER_SPECS[species];
  if (qSpec) {
    const scale = Math.min(1.25, Math.max(0.72, baseDrawH / 38));
    ctx.save();
    ctx.scale(scale, scale);
    const drew = drawMonsterQuadrupedRig(ctx, scratch, animTime);
    ctx.restore();
    if (drew && hitTimer > 0) {
      ctx.fillStyle = `rgba(255, 250, 238, ${Math.min(0.45, hitTimer * 1.9).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(0, -baseDrawH * 0.36, baseDrawH * 0.42, baseDrawH * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    return drew;
  }

  if (isSlime4FrameSpecies(species)) {
    const { frameKey, liftRatio } = resolveSlimeAnimationFrame(scratch, animTime);
    const tintHex = MONSTER_TINT_HEX[species];
    const sprite = tintHex
      ? (getTintedAgentSprite(frameKey, 'slime_elemental', tintHex) ?? getLoadedSprite(frameKey))
      : getLoadedSprite(frameKey);
    if (!sprite) return false;
    const drawH = baseDrawH * 0.88;
    const drawW = drawH * (sprite.width / Math.max(1, sprite.height));
    const liftY = liftRatio * drawH * 0.45;
    ctx.drawImage(
      sprite.source,
      -drawW * 0.5,
      3 - drawH * sprite.contentBottomRatio - liftY,
      drawW,
      drawH
    );
    if (hitTimer > 0) {
      drawHitFlashSilhouette(
        ctx,
        sprite.source,
        -drawW * 0.5,
        3 - drawH * sprite.contentBottomRatio - liftY,
        drawW,
        drawH,
        Math.min(0.55, hitTimer * 2.1)
      );
    }
    return true;
  }

  return false;
}

function getMonsterSpriteKey(monster: Monster): { primary: SpriteKey; fallback: SpriteKey } {
  const fallback =
    EXTRA_MONSTER_SPRITE_BASE[monster.species] ?? MONSTER_BASE_SPRITE_MAP[monster.species];

  // Elites 6B.1 e variantes 6C são sprites single-frame (.webp único) — evita 404 de _attack/_hit preservando animação procedural.
  if (SINGLE_FRAME_MONSTER_SPECIES.has(monster.species)) {
    return { primary: fallback, fallback };
  }

  if (monster.hitAnimTimer > 0) {
    const hitKey = `${fallback}_hit`;
    if (hasRegisteredSpriteKey(hitKey)) {
      return { primary: hitKey, fallback };
    }
  }
  if (monster.attackAnimTimer > 0) {
    const attackKey = `${fallback}_attack`;
    if (hasRegisteredSpriteKey(attackKey)) {
      return { primary: attackKey, fallback };
    }
  }
  return { primary: fallback, fallback };
}

/**
 * Renderiza uma Dungeon periférica (`dungeon_cave.webp` ou `dungeon_ruins.webp`)
 * juntamente com seu baú de tesouro (`treasure_chest.webp` / `treasure_chest_open.webp`).
 */
export function drawDungeonSite(
  ctx: CanvasRenderingContext2D,
  dungeon: DungeonSite,
  animTime: number,
  season: Season,
  isSelected: boolean
): void {
  const { x, y, kind, state, isBossLair, chest } = dungeon;
  const spriteKey: SpriteKey = kind === 'cave' ? 'dungeon_cave' : 'dungeon_ruins';
  const sprite = getLoadedSprite(spriteKey);

  ctx.save();
  ctx.translate(x, y);

  // Sombra aterrada e halo discreto de seleção ou covil de Chefe
  ctx.fillStyle = 'rgba(26, 28, 20, 0.28)';
  ctx.beginPath();
  ctx.ellipse(0, 8, kind === 'cave' ? 68 : 64, kind === 'cave' ? 24 : 22, 0, 0, Math.PI * 2);
  ctx.fill();

  if (isSelected) {
    ctx.strokeStyle = 'rgba(246, 204, 102, 0.92)';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(0, 8, 72, 27, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (isBossLair && state === 'active') {
    const pulse = 0.24 + Math.sin(animTime * 2.2) * 0.1;
    ctx.strokeStyle = `rgba(218, 92, 58, ${pulse.toFixed(3)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 8, 70, 25, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  if (state !== 'active') {
    ctx.globalAlpha = 0.88;
  }

  if (sprite) {
    const targetW = kind === 'cave' ? (isBossLair ? 158 : 142) : isBossLair ? 152 : 136;
    const drawH = (sprite.height / Math.max(1, sprite.width)) * targetW;
    const left = -targetW * 0.5;
    const top = 12 - drawH * sprite.contentBottomRatio;
    ctx.drawImage(sprite.source, left, top, targetW, drawH);
  } else {
    // Fallback Canvas 2D limpo enquanto o sprite WebP carrega sob demanda
    ctx.fillStyle = kind === 'cave' ? '#5E5B52' : '#857F72';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, -10, 44, Math.PI, 0);
    ctx.lineTo(44, 10);
    ctx.lineTo(-44, 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#241E1A';
    ctx.beginPath();
    ctx.arc(0, 10, 22, Math.PI, 0);
    ctx.fill();
  }

  if (season === 'Inverno') {
    ctx.fillStyle = 'rgba(242, 248, 252, 0.22)';
    ctx.beginPath();
    ctx.ellipse(0, -34, 34, 10, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // v0.28.2: Detalhes procedurais de identidade nos 4 portais temáticos (zero ctx.filter / shadowBlur)
  if (dungeon.theme === 'spider_den') {
    ctx.strokeStyle = 'rgba(242, 238, 228, 0.55)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-26, -26);
    ctx.lineTo(-4, -2);
    ctx.moveTo(-18, -32);
    ctx.lineTo(6, -10);
    ctx.moveTo(-24, -14);
    ctx.quadraticCurveTo(-12, -20, -4, -12);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(24, -24);
    ctx.lineTo(8, -6);
    ctx.moveTo(26, -12);
    ctx.quadraticCurveTo(16, -18, 10, -8);
    ctx.stroke();
  } else if (dungeon.theme === 'volcanic_cavern') {
    for (let e = 0; e < 4; e++) {
      const cycle = (animTime * 0.8 + e * 0.37) % 1;
      const ex = Math.sin(animTime * 2 + e * 1.9) * 16 + (e - 1.5) * 8;
      const ey = -4 - cycle * 42;
      const alpha = (1 - cycle) * 0.85;
      ctx.fillStyle = e % 2 === 0
        ? `rgba(255, 136, 48, ${alpha.toFixed(3)})`
        : `rgba(255, 206, 86, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(ex, ey, 2.2 - cycle * 1.0, 0, Math.PI * 2);
      ctx.fill();
    }
    const smokeY = -28 - ((animTime * 10) % 24);
    ctx.fillStyle = 'rgba(72, 62, 58, 0.24)';
    ctx.beginPath();
    ctx.ellipse(Math.sin(animTime * 1.3) * 6, smokeY, 18, 7, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (dungeon.theme === 'toxic_pit') {
    const pulse = 0.42 + 0.14 * Math.sin(animTime * 3.1);
    ctx.fillStyle = `rgba(92, 198, 78, ${pulse.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(0, 12, 34, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    const b1 = (animTime * 1.4) % 1;
    ctx.strokeStyle = `rgba(196, 252, 146, ${(1 - b1) * 0.7})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(-10, 12, 2 + b1 * 4, 0, Math.PI * 2);
    ctx.stroke();
    const b2 = (animTime * 1.1 + 0.5) % 1;
    ctx.beginPath();
    ctx.arc(12, 11, 1.5 + b2 * 3.5, 0, Math.PI * 2);
    ctx.stroke();
  } else if (dungeon.theme === 'cursed_crypt') {
    const runeAlpha = 0.45 + 0.3 * Math.sin(animTime * 2.6);
    ctx.strokeStyle = `rgba(118, 208, 255, ${runeAlpha.toFixed(3)})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, -14, 14, 0, Math.PI * 2);
    ctx.moveTo(0, -24);
    ctx.lineTo(0, -4);
    ctx.moveTo(-7, -14);
    ctx.lineTo(7, -14);
    ctx.stroke();
  }

  // v0.27.0b: Badge discreto pulsante em portais com expedição ativa (zero ctx.filter / shadowBlur)
  if (dungeon.activeRunId) {
    const pulse = 0.5 + 0.5 * Math.sin(animTime * 4.2);
    const ringAlpha = 0.34 + pulse * 0.36;
    ctx.strokeStyle = `rgba(245, 178, 56, ${ringAlpha.toFixed(3)})`;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(0, 8, 74 + pulse * 3, 27 + pulse * 1.5, 0, 0, Math.PI * 2);
    ctx.stroke();

    const badgeY = -66 - pulse * 2.5;
    const badgeW = 68;
    const badgeH = 19;
    ctx.fillStyle = 'rgba(42, 30, 20, 0.9)';
    ctx.strokeStyle = `rgba(245, 184, 65, ${(0.72 + pulse * 0.28).toFixed(3)})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-badgeW * 0.5, badgeY - badgeH * 0.5, badgeW, badgeH, 9);
    ctx.fill();
    ctx.stroke();

    // Ponto âmbar vivo + rótulo compacto legível
    ctx.fillStyle = `rgba(251, 191, 36, ${(0.65 + pulse * 0.35).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(-badgeW * 0.5 + 9, badgeY, 2.8 + pulse * 0.7, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FEF3C7';
    ctx.font = 'bold 9.5px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Expedição', 5, badgeY + 0.5);
  }

  ctx.restore();

  // Baú de tesouro posicionado junto à entrada do covil
  const chestSpriteKey: SpriteKey = chest.opened ? 'treasure_chest_open' : 'treasure_chest';
  const chestSprite = getLoadedSprite(chestSpriteKey);
  ctx.save();
  ctx.translate(chest.x, chest.y);

  ctx.fillStyle = 'rgba(28, 26, 18, 0.26)';
  ctx.beginPath();
  ctx.ellipse(0, 3, 16, 6.5, 0, 0, Math.PI * 2);
  ctx.fill();

  if (chestSprite) {
    const chestW = 36;
    const chestH = (chestSprite.height / Math.max(1, chestSprite.width)) * chestW;
    ctx.drawImage(
      chestSprite.source,
      -chestW * 0.5,
      4 - chestH * chestSprite.contentBottomRatio,
      chestW,
      chestH
    );
  } else {
    ctx.fillStyle = chest.opened ? '#7A5434' : '#9B6B3A';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(-12, -14, 24, 16, 3);
    ctx.fill();
    ctx.stroke();
    if (!chest.opened) {
      ctx.fillStyle = '#E5B94E';
      ctx.fillRect(-3, -9, 6, 5);
    }
  }

  // Brilho sutil de tesouro enquanto fechado
  if (!chest.opened) {
    const glint = 0.45 + 0.45 * Math.sin(animTime * 3.4 + chest.x * 0.05);
    ctx.fillStyle = `rgba(255, 228, 128, ${glint.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(6, -15, 2.3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export interface MonsterMotionProfile {
  bobY: number;
  hoverY: number;
  lungeX: number;
  tilt: number;
  stretchX: number;
  stretchY: number;
  shadowScale: number;
}

export function computeMonsterMotionProfile(
  monster: Pick<
    Monster,
    'species' | 'state' | 'walkPhase' | 'hitAnimTimer' | 'attackAnimTimer' | 'facing' | 'isBoss' | 'x'
  >,
  animTime: number
): MonsterMotionProfile {
  const { species, state, walkPhase, hitAnimTimer, attackAnimTimer, facing, isBoss, x } = monster;

  if (state === 'dead') {
    return {
      bobY: 0,
      hoverY: 0,
      lungeX: 0,
      tilt: 0,
      stretchX: 1,
      stretchY: 1,
      shadowScale: 1,
    };
  }

  const isSlime =
    species === 'slime' ||
    species === 'king_slime' ||
    species === 'slime_fire' ||
    species === 'slime_ice' ||
    species === 'slime_toxic' ||
    species === 'gelatinous_cube';
  const isSpider =
    species === 'spider' ||
    species === 'spider_matriarch' ||
    species === 'spiderling' ||
    species === 'ettercap' ||
    species === 'drider';
  const isWolf =
    species === 'wolf' ||
    species === 'alpha_wolf' ||
    species === 'hell_hound';
  const isUndead =
    species === 'skeleton' ||
    species === 'skeleton_knight' ||
    species === 'zombie' ||
    species === 'ghoul' ||
    species === 'mummy' ||
    species === 'shadow';
  const isBrute =
    species === 'troll' ||
    species === 'ancient_troll' ||
    species === 'golem' ||
    species === 'earth_elemental' ||
    species === 'animated_armor' ||
    species === 'shambling_mound';
  const isHoverer =
    species === 'lich' ||
    species === 'dragon' ||
    species === 'wraith' ||
    species === 'gargoyle' ||
    species === 'obsidian_gargoyle' ||
    species === 'flameskull' ||
    species === 'stirge' ||
    species === 'giant_wasp' ||
    species === 'mud_mephit';

  const hoverY = isHoverer
    ? (species === 'dragon' ? 7.5 : species === 'lich' ? 5.2 : 4.5) +
      Math.sin(animTime * (species === 'dragon' ? 2.4 : 2.9) + x * 0.03) *
        (species === 'dragon' ? 3.2 : 2.6)
    : 0;

  let bobY = 0;
  let lungeX = 0;
  let tilt = 0;
  let stretchX = 1;
  let stretchY = 1;

  const isMoving = state === 'patrolling' || state === 'chasing' || state === 'fleeing';

  if (hitAnimTimer > 0) {
    const t = Math.min(1, hitAnimTimer / 0.3);
    tilt = -0.1 * t;
    bobY = t * 2.5;
    stretchX = 1 + 0.1 * t;
    stretchY = 1 - 0.1 * t;
  } else if (attackAnimTimer > 0) {
    const t = Math.sin(Math.min(1, attackAnimTimer / 0.36) * Math.PI);
    tilt = (isSpider ? 0.12 : 0.085) * t;
    bobY = t * (species === 'dragon' ? 5 : 3);
    lungeX = facing * t * (isSpider ? 9 : 7);
    stretchX = 1 + 0.08 * t;
    stretchY = 1 - 0.05 * t;
  } else if (isMoving) {
    if (isSlime) {
      const wave = Math.sin(walkPhase * 1.85);
      const lift = Math.abs(wave);
      bobY = lift * (isBoss ? 4.8 : 4.2);
      tilt = Math.cos(walkPhase * 1.85) * 0.04;
      stretchY = 1 + lift * 0.13 - (1 - lift) * 0.06;
      stretchX = 1 / Math.sqrt(Math.max(0.75, stretchY));
    } else if (isSpider) {
      const jitter = Math.sin(walkPhase * 2.8);
      bobY = Math.abs(jitter) * 2.4;
      tilt = Math.cos(walkPhase * 2.8) * 0.075 + Math.sin(animTime * 9.5 + x) * 0.018;
      lungeX = facing * Math.max(0, Math.sin(walkPhase * 1.4)) * 1.8;
    } else if (isWolf) {
      const gallop = Math.sin(walkPhase * 2.1);
      bobY = Math.pow(Math.abs(gallop), 0.78) * 3.8;
      tilt = Math.cos(walkPhase * 2.1) * 0.09;
      stretchX = 1 + Math.abs(gallop) * 0.06;
      stretchY = 1 / Math.sqrt(stretchX);
    } else if (isUndead) {
      // Passo trôpego assimétrico
      const shamble = Math.sin(walkPhase * 1.25) + 0.38 * Math.sin(walkPhase * 2.5 + 0.7);
      bobY = Math.abs(shamble) * 2.0;
      tilt = shamble * 0.078;
    } else if (isBrute) {
      // Pisada pesada com squash pronunciado ao tocar o chão
      const stride = Math.abs(Math.sin(walkPhase * 1.15));
      bobY = stride * 2.6;
      const stompImpact = Math.max(0, 1 - stride * 3.2);
      tilt = Math.cos(walkPhase * 1.15) * 0.045;
      stretchX = 1 + stompImpact * 0.075;
      stretchY = 1 - stompImpact * 0.055;
    } else {
      const wave = Math.sin(walkPhase * 1.55);
      bobY = Math.abs(wave) * (isBoss ? 2.4 : 2.9);
      tilt = Math.cos(walkPhase * 1.55) * (isBoss ? 0.04 : 0.06);
    }
  } else {
    const breath = Math.sin(animTime * (isSlime ? 3.0 : 2.2) + x * 0.04);
    if (isSlime) {
      stretchY = 1 + breath * 0.045;
      stretchX = 1 - breath * 0.032;
    } else if (isSpider) {
      stretchY = 1 + breath * 0.018;
      stretchX = 1 - breath * 0.012;
      tilt = Math.sin(animTime * 4.5 + x * 0.08) * 0.016;
    } else {
      stretchY = 1 + breath * 0.02;
      stretchX = 1 - breath * 0.013;
    }
  }

  const totalElevation = bobY + hoverY;
  const shadowScale = Math.max(0.68, 1 - totalElevation * 0.022);
  return { bobY, hoverY, lungeX, tilt, stretchX, stretchY, shadowScale };
}

/**
 * Renderiza um Monstro do Bestiário D&D (Lote C) com seleção de frame animado,
 * compensação de aspect ratio nos frames de ataque/dano e ancoragem na base inferior.
 */
export function drawMonster(
  ctx: CanvasRenderingContext2D,
  monster: Monster,
  animTime: number,
  isSelected: boolean,
  visualRecoil?: { offsetX: number; offsetY: number; squash: number }
): void {
  const spec = MONSTER_CATALOG[monster.species];
  const isSlime4 = isSlime4FrameSpecies(monster.species);
  const slimeAnim = isSlime4 ? resolveSlimeAnimationFrame(monster, animTime) : null;
  const { primary, fallback } = getMonsterSpriteKey(monster);
  const poseOverride = MONSTER_POSE_SCALE_BY_SPRITE[fallback];
  const tintHex = MONSTER_TINT_HEX[monster.species];

  // Pré-aquece os 4 quadros do Slime sob demanda para transições sem piscar
  if (isSlime4) {
    for (const k of SLIME_CYCLE_FRAMES) {
      getLoadedSprite(k);
    }
  }

  ctx.save();
  ctx.translate(monster.x, monster.y);

  if (monster.state === 'dead') {
    ctx.globalAlpha = Math.max(0, Math.min(1, monster.fadeTimer / 3.5));
  }

  const profile = computeMonsterMotionProfile(monster, animTime);
  const recoilX = visualRecoil?.offsetX ?? 0;
  const recoilY = visualRecoil?.offsetY ?? 0;
  const recoilSquash = visualRecoil?.squash ?? 0;

  const baseH = poseOverride?.targetHeight ?? spec?.targetHeight ?? 54;
  const slimeLiftPx = slimeAnim ? slimeAnim.liftRatio * 9.5 : 0;
  const effectiveShadowScale = isSlime4
    ? Math.max(0.68, 1 - slimeLiftPx * 0.028)
    : profile.shadowScale;
  const shadowRx = Math.max(12, baseH * (monster.isBoss ? 0.42 : 0.36)) * effectiveShadowScale;
  const shadowRy = Math.max(5, shadowRx * 0.4);

  // Sombra aterrada (encolhe proporcionalmente quando Lich/Dragão flutuam ou Slime salta)
  ctx.fillStyle = 'rgba(26, 28, 18, 0.28)';
  ctx.beginPath();
  ctx.ellipse(recoilX * 0.35, 3, shadowRx, shadowRy, 0, 0, Math.PI * 2);
  ctx.fill();

  // Anel de seleção ou presença ameaçadora de Chefe
  if (isSelected) {
    ctx.strokeStyle = 'rgba(248, 206, 98, 0.94)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(0, 3, shadowRx + 5, shadowRy + 3, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (monster.isBoss && monster.state !== 'dead') {
    const pulse = 0.36 + 0.22 * Math.sin(animTime * 2.8);
    ctx.strokeStyle =
      monster.species === 'dragon'
        ? `rgba(232, 96, 48, ${pulse.toFixed(3)})`
        : fallback === 'boss_lich'
          ? `rgba(116, 224, 186, ${pulse.toFixed(3)})`
          : `rgba(214, 174, 88, ${pulse.toFixed(3)})`;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(0, 3, shadowRx + 4, shadowRy + 2.5, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // v0.33.8 / v0.35.0: Monstros humanoides (`RIG_TEMPLATE_HUMANOID`), quadrúpedes (`RIG_TEMPLATE_QUADRUPED`) e aracnídeos (`RIG_TEMPLATE_SPIDER`)
  let renderedArticulatedRig = false;
  if (HUMANOID_MONSTER_RIG_SPECS[monster.species]) {
    ctx.save();
    ctx.translate(recoilX, recoilY);
    renderedArticulatedRig = drawMonsterHumanoidRig(ctx, monster, animTime);
    ctx.restore();
  } else if (QUADRUPED_MONSTER_SPECS[monster.species]) {
    ctx.save();
    ctx.translate(recoilX, recoilY);
    renderedArticulatedRig = drawMonsterQuadrupedRig(ctx, monster, animTime);
    ctx.restore();
  } else if (SPIDER_RIG_SPECS[monster.species]) {
    ctx.save();
    ctx.translate(recoilX, recoilY);
    renderedArticulatedRig = drawSpiderRig(ctx, monster, animTime);
    ctx.restore();
  }

  if (!renderedArticulatedRig) {
    const tintMode = isSlime4 ? 'slime_elemental' : 'monster_tint';
    const resolveVariant = (key: SpriteKey) =>
      tintHex
        ? (getTintedAgentSprite(key, tintMode, tintHex) ?? getLoadedSprite(key))
        : getLoadedSprite(key);

    let sprite = null;
    let usingAttackFrame = false;
    let usingHitFrame = false;

    if (isSlime4 && slimeAnim) {
      sprite =
        resolveVariant(slimeAnim.frameKey) ??
        resolveVariant('slime_idle') ??
        resolveVariant(fallback);
    } else {
      const primarySprite = resolveVariant(primary);
      sprite = primarySprite ?? (primary !== fallback ? resolveVariant(fallback) : null);
      usingAttackFrame = Boolean(primarySprite && monster.attackAnimTimer > 0 && primary !== fallback);
      usingHitFrame = Boolean(primarySprite && monster.hitAnimTimer > 0 && primary !== fallback);
    }

    ctx.save();
    const liftY = isSlime4 ? slimeLiftPx : profile.bobY + profile.hoverY;
    ctx.translate(profile.lungeX + recoilX, -liftY + recoilY);
    ctx.scale(monster.facing, 1);

    if (monster.state === 'dead') {
      ctx.rotate(isSlime4 ? 0 : Math.PI * 0.46);
      ctx.translate(0, isSlime4 ? 0 : -4);
    } else if (isSlime4) {
      // A sequência de 4 quadros já traz squash/stretch desenhado à mão; aplica apenas respiração sutil em idle
      const idleBreath =
        slimeAnim?.frameKey === 'slime_idle'
          ? Math.sin(animTime * 3.0 + monster.x * 0.04) * 0.035
          : 0;
      ctx.scale(
        (1 - idleBreath * 0.7) * (1 + recoilSquash),
        (1 + idleBreath) * Math.max(0.76, 1 - recoilSquash * 0.7)
      );
    } else {
      ctx.rotate(profile.tilt);
      ctx.scale(
        profile.stretchX * (1 + recoilSquash),
        profile.stretchY * Math.max(0.76, 1 - recoilSquash * 0.7)
      );
    }

    if (sprite) {
      const poseHeightMult = usingHitFrame
        ? (poseOverride?.hitHeightScale ?? spec?.hitHeightScale ?? 1.0)
        : usingAttackFrame
          ? (poseOverride?.attackHeightScale ?? spec?.attackHeightScale ?? 1.0)
          : isSlime4 && slimeAnim?.frameKey === 'slime_jump_up'
            ? 1.18
            : isSlime4 && slimeAnim?.frameKey === 'slime_fall_land'
              ? 0.86
              : isSlime4 && slimeAnim?.frameKey === 'slime_jump_prep'
                ? 0.90
                : 1.0;
      const drawH = baseH * poseHeightMult;
      const drawW = drawH * (sprite.width / Math.max(1, sprite.height));
      const left = -drawW * 0.5;
      const top = 3 - drawH * sprite.contentBottomRatio;
      ctx.drawImage(sprite.source, left, top, drawW, drawH);

      // Coroa dourada ancorada no topo do Rei Slime acompanhando o squash/salto do ciclo de 4 quadros
      if (monster.species === 'king_slime') {
        const crownSprite = getLoadedSprite('hat_crown');
        if (crownSprite) {
          const crownW = drawW * 0.44;
          const crownH = crownW * (crownSprite.height / Math.max(1, crownSprite.width));
          const crownX = -crownW * 0.5;
          const crownY = top + drawH * 0.14 - crownH * 0.62;
          ctx.drawImage(crownSprite.source, crownX, crownY, crownW, crownH);
        }
      }

      // Flash branco aderente à silhueta do sprite ao receber impacto (zero ctx.filter / shadowBlur)
      if (monster.hitAnimTimer > 0 && monster.state !== 'dead') {
        drawHitFlashSilhouette(ctx, sprite.source, left, top, drawW, drawH, monster.hitAnimTimer * 1.45);
      }
    } else {
      // Fallback geométrico limpo enquanto o WebP lazy ainda baixa
      ctx.fillStyle = MONSTER_FALLBACK_COLORS[monster.species] ?? '#7D7970';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(0, -baseH * 0.42, baseH * 0.34, baseH * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // Indicação sutil de cauterização por fogo no Troll / Troll Ancião (regeneração bloqueada)
  if (
    (monster.species === 'troll' || monster.species === 'ancient_troll') &&
    monster.fireSuppressedTimer > 0 &&
    monster.state !== 'dead'
  ) {
    const flicker = 0.55 + 0.35 * Math.sin(animTime * 11);
    ctx.fillStyle = `rgba(244, 134, 46, ${flicker.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(-8, -baseH * 0.65, 3.2, 0, Math.PI * 2);
    ctx.arc(9, -baseH * 0.52, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Barra de vida minimalista (exibida apenas quando ferido ou selecionado)
  if (monster.state !== 'dead' && (monster.hp < monster.maxHp || isSelected)) {
    const barW = monster.isBoss ? 54 : 32;
    const barH = monster.isBoss ? 5 : 4;
    const bx = -barW * 0.5;
    const by = -baseH - 10;
    const ratio = Math.max(0, Math.min(1, monster.hp / Math.max(1, monster.maxHp)));

    ctx.fillStyle = 'rgba(34, 28, 22, 0.78)';
    ctx.beginPath();
    ctx.roundRect(bx - 1, by - 1, barW + 2, barH + 2, 2);
    ctx.fill();

    ctx.fillStyle = monster.isBoss ? '#E05A3A' : '#D96B43';
    if (ratio > 0) {
      ctx.beginPath();
      ctx.roundRect(bx, by, barW * ratio, barH, 1.5);
      ctx.fill();
    }
  }

  ctx.restore();
}
