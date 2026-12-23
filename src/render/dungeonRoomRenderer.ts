import type { DungeonRoomKind, DungeonTheme } from '../types/world';
import {
  DUNGEON_ROOM_HEIGHT,
  DUNGEON_ROOM_WIDTH,
  getDungeonRoomKindForSlot,
} from '../simulation/dungeons';
import {
  getLoadedSprite,
  type ProcessedSprite,
  type SpriteKey,
} from './spriteAssets';

const INK = '#2B211A';
const WALL_HEIGHT = 56;

interface DungeonThemeVisualSpec {
  floorSprite: SpriteKey;
  wallTint: string;
  floorVignette: string;
  wallTop: string;
  wallMid: string;
  floorTop: string;
  floorBot: string;
  tileLine: string;
  torchHalo: string;
  flameCore: string;
  accent: string;
}

const THEME_SPECS: Record<DungeonTheme, DungeonThemeVisualSpec> = {
  spider_den: {
    floorSprite: 'dungeon_floor_spider',
    wallTint: 'rgba(38, 28, 48, 0.32)',
    floorVignette: 'rgba(20, 14, 28, 0.36)',
    wallTop: '#242029',
    wallMid: '#352E3C',
    floorTop: '#473D4A',
    floorBot: '#332C36',
    tileLine: 'rgba(20, 16, 24, 0.35)',
    torchHalo: 'rgba(182, 224, 130, 0.28)',
    flameCore: '#CBE87C',
    accent: '#A7F3D0',
  },
  cursed_crypt: {
    floorSprite: 'dungeon_floor_crypt',
    wallTint: 'rgba(20, 34, 46, 0.34)',
    floorVignette: 'rgba(12, 18, 28, 0.38)',
    wallTop: '#1D222B',
    wallMid: '#2D3440',
    floorTop: '#3E4652',
    floorBot: '#2B313B',
    tileLine: 'rgba(15, 20, 28, 0.42)',
    torchHalo: 'rgba(116, 224, 186, 0.28)',
    flameCore: '#74E0BA',
    accent: '#74E0BA',
  },
  volcanic_cavern: {
    floorSprite: 'dungeon_floor_volcanic',
    wallTint: 'rgba(64, 24, 14, 0.32)',
    floorVignette: 'rgba(32, 12, 8, 0.38)',
    wallTop: '#291815',
    wallMid: '#41241E',
    floorTop: '#4E3128',
    floorBot: '#351F19',
    tileLine: 'rgba(24, 10, 8, 0.44)',
    torchHalo: 'rgba(251, 146, 60, 0.34)',
    flameCore: '#FBBF24',
    accent: '#FB923C',
  },
  toxic_pit: {
    floorSprite: 'dungeon_floor_toxic',
    wallTint: 'rgba(22, 46, 24, 0.34)',
    floorVignette: 'rgba(12, 26, 14, 0.38)',
    wallTop: '#1B261C',
    wallMid: '#2B3B2B',
    floorTop: '#3B4D38',
    floorBot: '#273425',
    tileLine: 'rgba(14, 24, 14, 0.4)',
    torchHalo: 'rgba(134, 239, 108, 0.3)',
    flameCore: '#A3E635',
    accent: '#86EFAC',
  },
};

function drawSpriteCenteredBottom(
  ctx: CanvasRenderingContext2D,
  sprite: ProcessedSprite,
  cx: number,
  bottomY: number,
  targetH: number,
  flipX = false
): void {
  const drawW = targetH * (sprite.width / Math.max(1, sprite.height));
  const top = bottomY - targetH * sprite.contentBottomRatio;
  if (flipX) {
    ctx.save();
    ctx.translate(cx, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(sprite.source, -drawW * 0.5, top, drawW, targetH);
    ctx.restore();
  } else {
    ctx.drawImage(sprite.source, cx - drawW * 0.5, top, drawW, targetH);
  }
}

function drawTiledRegion(
  ctx: CanvasRenderingContext2D,
  sprite: ProcessedSprite,
  x: number,
  y: number,
  w: number,
  h: number,
  tileW: number,
  tileH: number
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  for (let ty = y; ty < y + h; ty += tileH) {
    for (let tx = x; tx < x + w; tx += tileW) {
      ctx.drawImage(sprite.source, tx, ty, tileW, tileH);
    }
  }
  ctx.restore();
}

const DUNGEON_BACKDROP_SPRITE_KEYS: readonly SpriteKey[] = [
  'dungeon_wall_stone',
  'dungeon_torch',
  'dungeon_door_closed',
  'dungeon_door_open',
  'dungeon_web_cluster',
  'dungeon_altar',
  'dungeon_spike_trap',
  'dungeon_fountain',
  'dungeon_stairs_down',
  'dungeon_lava_crack',
  'dungeon_sarcophagus',
  'treasure_chest',
  'treasure_chest_open',
];

/**
 * Gera a chave estável do cache offscreen da sala, reagindo apenas ao carregamento
 * dos sprites da própria masmorra (evita repaints quando sprites da superfície carregam).
 */
export function buildDungeonBackdropCacheKey(
  theme: DungeonTheme,
  floor: number,
  roomIndex: number,
  totalRooms: number,
  roomKind: DungeonRoomKind,
  scaleKey = 8
): string {
  const floorKey = THEME_SPECS[theme].floorSprite;
  let mask = getLoadedSprite(floorKey) ? 1 : 0;
  for (let i = 0; i < DUNGEON_BACKDROP_SPRITE_KEYS.length; i++) {
    if (getLoadedSprite(DUNGEON_BACKDROP_SPRITE_KEYS[i])) {
      mask |= 1 << (i + 1);
    }
  }
  return `${theme}:${floor}:${roomIndex}/${totalRooms}:${roomKind}:m${mask.toString(36)}:s${scaleKey}`;
}

/**
 * Desenha o cenário 2.5D estático da sala no canvas offscreen cacheado.
 * Reutiliza os 11 novos sprites de masmorra + props existentes + 4 slots plug-and-play
 * (`dungeon_fountain`, `dungeon_stairs_down`, `dungeon_lava_crack`, `dungeon_sarcophagus`).
 * Zero `ctx.filter` / `shadowBlur`.
 */
export function renderDungeonRoomBackdropOffscreen(
  offscreen: HTMLCanvasElement,
  theme: DungeonTheme,
  floor: number,
  roomIndex: number,
  totalRooms: number,
  roomKind: DungeonRoomKind,
  renderScale = 1
): void {
  const w = DUNGEON_ROOM_WIDTH;
  const h = DUNGEON_ROOM_HEIGHT;
  const scale = Math.max(1, Math.min(4, renderScale));
  const pw = Math.round(w * scale);
  const ph = Math.round(h * scale);
  if (offscreen.width !== pw || offscreen.height !== ph) {
    offscreen.width = pw;
    offscreen.height = ph;
  }
  const ctx = offscreen.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const spec = THEME_SPECS[theme];
  const wallSprite = getLoadedSprite('dungeon_wall_stone');
  const floorSprite = getLoadedSprite(spec.floorSprite);

  // 1. Parede traseira 2.5D (tile seamless `dungeon_wall_stone` + matiz temático leve)
  if (wallSprite) {
    drawTiledRegion(ctx, wallSprite, 0, 0, w, WALL_HEIGHT, 90, WALL_HEIGHT);
    ctx.fillStyle = spec.wallTint;
    ctx.fillRect(0, 0, w, WALL_HEIGHT);
  } else {
    const wallGrad = ctx.createLinearGradient(0, 0, 0, WALL_HEIGHT);
    wallGrad.addColorStop(0, spec.wallTop);
    wallGrad.addColorStop(1, spec.wallMid);
    ctx.fillStyle = wallGrad;
    ctx.fillRect(0, 0, w, WALL_HEIGHT);

    ctx.strokeStyle = 'rgba(18, 14, 12, 0.35)';
    ctx.lineWidth = 1;
    for (let row = 0; row < 3; row++) {
      const ry = 12 + row * 15;
      ctx.beginPath();
      ctx.moveTo(0, ry);
      ctx.lineTo(w, ry);
      ctx.stroke();
      const offset = (row % 2) * 22 + ((floor + roomIndex) % 3) * 6;
      for (let bx = offset; bx < w; bx += 44) {
        ctx.beginPath();
        ctx.moveTo(bx, ry);
        ctx.lineTo(bx, Math.min(WALL_HEIGHT, ry + 15));
        ctx.stroke();
      }
    }
  }

  // Sombra arquitetônica no topo da parede (dá contraste para o minimapa compacto)
  const topShade = ctx.createLinearGradient(0, 0, 0, 24);
  topShade.addColorStop(0, 'rgba(12, 9, 8, 0.52)');
  topShade.addColorStop(1, 'rgba(12, 9, 8, 0)');
  ctx.fillStyle = topShade;
  ctx.fillRect(0, 0, w, 24);

  // 2. Piso 2.5D (tile seamless temático ou fallback em perspectiva)
  if (floorSprite) {
    drawTiledRegion(ctx, floorSprite, 0, WALL_HEIGHT, w, h - WALL_HEIGHT, 92, 76);
  } else {
    const floorGrad = ctx.createLinearGradient(0, WALL_HEIGHT, 0, h);
    floorGrad.addColorStop(0, spec.floorTop);
    floorGrad.addColorStop(1, spec.floorBot);
    ctx.fillStyle = floorGrad;
    ctx.fillRect(0, WALL_HEIGHT, w, h - WALL_HEIGHT);

    ctx.strokeStyle = spec.tileLine;
    ctx.lineWidth = 1;
    for (let y = WALL_HEIGHT + 24; y < h; y += 28) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    for (let i = -2; i <= 7; i++) {
      const topX = i * 54 + 18;
      const botX = (topX - w * 0.5) * 1.24 + w * 0.5;
      ctx.beginPath();
      ctx.moveTo(topX, WALL_HEIGHT);
      ctx.lineTo(botX, h);
      ctx.stroke();
    }
  }

  // Vinheta 2.5D na junção parede-piso e nas laterais para sensação de câmara fechada
  const seamShade = ctx.createLinearGradient(0, WALL_HEIGHT, 0, WALL_HEIGHT + 20);
  seamShade.addColorStop(0, 'rgba(10, 8, 6, 0.56)');
  seamShade.addColorStop(1, 'rgba(10, 8, 6, 0)');
  ctx.fillStyle = seamShade;
  ctx.fillRect(0, WALL_HEIGHT, w, 20);

  const botShade = ctx.createLinearGradient(0, h - 22, 0, h);
  botShade.addColorStop(0, 'rgba(10, 8, 6, 0)');
  botShade.addColorStop(1, spec.floorVignette);
  ctx.fillStyle = botShade;
  ctx.fillRect(0, h - 22, w, 22);

  // Rodapé de pedra escuro separando parede e chão
  ctx.fillStyle = INK;
  ctx.fillRect(0, WALL_HEIGHT - 2, w, 3.5);
  ctx.fillStyle = 'rgba(255, 240, 215, 0.12)';
  ctx.fillRect(0, WALL_HEIGHT - 3, w, 1);

  // 3. Portal de entrada à esquerda (sempre aberto — de onde o grupo veio)
  const doorOpen = getLoadedSprite('dungeon_door_open');
  if (doorOpen) {
    drawSpriteCenteredBottom(ctx, doorOpen, 30, WALL_HEIGHT + 3, 44);
  } else {
    drawFallbackDoorArch(ctx, 30, WALL_HEIGHT, false, spec.torchHalo);
  }

  // 4. Tochas nas paredes (`dungeon_torch` ou arandela limpa)
  const torchSprite = getLoadedSprite('dungeon_torch');
  const torchXs = [106, 254];
  for (let i = 0; i < torchXs.length; i++) {
    const tx = torchXs[i];
    if (torchSprite) {
      drawSpriteCenteredBottom(ctx, torchSprite, tx, WALL_HEIGHT - 12, 24);
    } else {
      ctx.fillStyle = '#5D3E24';
      ctx.fillRect(tx - 2, 30, 4, 14);
      ctx.fillStyle = spec.flameCore;
      ctx.beginPath();
      ctx.arc(tx, 28, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 5. Pilares em salas de Chefe / Elite para enquadramento grandioso
  const pillarSprite = getLoadedSprite('ruins_pillar_arch');
  if (roomKind === 'boss' || roomKind === 'elite') {
    if (pillarSprite) {
      drawSpriteCenteredBottom(ctx, pillarSprite, 74, WALL_HEIGHT + 10, 42);
      drawSpriteCenteredBottom(ctx, pillarSprite, w - 74, WALL_HEIGHT + 10, 42, true);
    }
    // Sigilo discreto no piso de câmara de chefe/elite
    ctx.strokeStyle =
      roomKind === 'boss' ? 'rgba(245, 158, 11, 0.24)' : 'rgba(168, 85, 247, 0.24)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(w * 0.5, 144, 62, 22, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 6. Props temáticos de piso/cantos (100% reutilizando disco + 4 slots plug-and-play)
  const isLastRoomOfFloor = roomIndex >= totalRooms - 1;
  const bonePile = getLoadedSprite('bone_pile_camp');

  if (theme === 'spider_den') {
    const webSprite = getLoadedSprite('dungeon_web_cluster');
    if (webSprite) {
      ctx.drawImage(webSprite.source, -4, 4, 48, 42);
      ctx.save();
      ctx.translate(w + 4, 4);
      ctx.scale(-1, 1);
      ctx.drawImage(webSprite.source, 0, 0, 48, 42);
      ctx.restore();
    } else {
      ctx.strokeStyle = 'rgba(220, 220, 232, 0.22)';
      ctx.lineWidth = 1;
      for (let r = 10; r <= 34; r += 8) {
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 0.5);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(w, 0, r, Math.PI * 0.5, Math.PI);
        ctx.stroke();
      }
    }
    if (bonePile) {
      drawSpriteCenteredBottom(ctx, bonePile, 148, WALL_HEIGHT + 18, 22);
    }
  } else if (theme === 'cursed_crypt') {
    const sarcophagus = getLoadedSprite('dungeon_sarcophagus');
    const brokenStatue = getLoadedSprite('broken_statue');
    if (sarcophagus) {
      drawSpriteCenteredBottom(ctx, sarcophagus, 180, WALL_HEIGHT + 24, 34);
    } else if (brokenStatue) {
      drawSpriteCenteredBottom(ctx, brokenStatue, 180, WALL_HEIGHT + 16, 36);
    }
    if (bonePile) {
      drawSpriteCenteredBottom(ctx, bonePile, 222, h - 10, 22);
    }
    // Círculo rúnico fantasmagórico sutil
    ctx.strokeStyle = 'rgba(116, 224, 186, 0.18)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(w * 0.5, 146, 52, 18, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (theme === 'volcanic_cavern') {
    const lavaCrack = getLoadedSprite('dungeon_lava_crack');
    if (lavaCrack) {
      drawSpriteCenteredBottom(ctx, lavaCrack, 178, h - 12, 34);
    } else {
      // Fenda de lava detalhada com brilho interno (sem shadowBlur)
      ctx.strokeStyle = 'rgba(234, 88, 12, 0.52)';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(138, 186);
      ctx.lineTo(172, 198);
      ctx.lineTo(212, 190);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(142, 186);
      ctx.lineTo(172, 198);
      ctx.lineTo(208, 190);
      ctx.stroke();
    }
  } else if (theme === 'toxic_pit') {
    const mudPool = getLoadedSprite('swamp_mud_pool');
    const mushrooms = getLoadedSprite('swamp_mushrooms');
    if (mudPool) {
      drawSpriteCenteredBottom(ctx, mudPool, 178, h - 8, 28);
    } else {
      ctx.fillStyle = 'rgba(116, 212, 74, 0.26)';
      ctx.beginPath();
      ctx.ellipse(180, 194, 42, 11, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (mushrooms) {
      drawSpriteCenteredBottom(ctx, mushrooms, 66, h - 12, 22);
      drawSpriteCenteredBottom(ctx, mushrooms, w - 66, WALL_HEIGHT + 20, 19, true);
    }
  }

  // 7. Escadaria de descida na última sala do andar ou Sala de Descanso (slot plug-and-play `dungeon_stairs_down`)
  if (roomKind === 'rest' || isLastRoomOfFloor) {
    const stairs = getLoadedSprite('dungeon_stairs_down');
    const sx = w - 42;
    const sy = h - 18;
    if (stairs) {
      drawSpriteCenteredBottom(ctx, stairs, sx, sy, 34);
    } else {
      drawFallbackStairsDown(ctx, sx, sy - 10);
    }
  }
}

function drawFallbackDoorArch(
  ctx: CanvasRenderingContext2D,
  cx: number,
  wallH: number,
  isOpen: boolean,
  openGlow: string
): void {
  ctx.fillStyle = '#181310';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, wallH - 16, 15, Math.PI, 0);
  ctx.lineTo(cx + 15, wallH);
  ctx.lineTo(cx - 15, wallH);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (isOpen) {
    ctx.fillStyle = openGlow;
    ctx.beginPath();
    ctx.arc(cx, wallH - 13, 10.5, Math.PI, 0);
    ctx.lineTo(cx + 10.5, wallH - 1);
    ctx.lineTo(cx - 10.5, wallH - 1);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillStyle = '#5C4028';
    ctx.beginPath();
    ctx.arc(cx, wallH - 14, 12, Math.PI, 0);
    ctx.lineTo(cx + 12, wallH - 1);
    ctx.lineTo(cx - 12, wallH - 1);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#3B2819';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, wallH - 26);
    ctx.lineTo(cx, wallH - 1);
    ctx.stroke();
  }
}

function drawFallbackStairsDown(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  ctx.save();
  ctx.fillStyle = '#1C1815';
  ctx.strokeStyle = '#6E6254';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.roundRect(cx - 15, cy - 10, 30, 20, 3);
  ctx.fill();
  ctx.stroke();
  for (let s = 0; s < 3; s++) {
    ctx.fillStyle = s === 0 ? '#696054' : s === 1 ? '#4F483F' : '#35302B';
    ctx.fillRect(cx - 12 + s * 2, cy - 7 + s * 5.2, 24 - s * 4, 3.6);
  }
  ctx.restore();
}

/**
 * Desenha elementos dinâmicos da sala em cada frame (`rAF`, zero alocações, zero `shadowBlur`):
 * - Halo pulsante das tochas
 * - Porta de saída à direita (fechada durante combate -> aberta com brilho quando limpa)
 * - Prop interativo central (`treasure_chest`/`treasure_chest_open`, `dungeon_altar`, `dungeon_spike_trap`,
 *   `dungeon_fountain`, `campfire`).
 */
export function drawDungeonLiveRoomLayer(
  ctx: CanvasRenderingContext2D,
  theme: DungeonTheme,
  roomKind: DungeonRoomKind,
  isRoomCleared: boolean,
  roomEventResolved: boolean,
  tSec: number
): void {
  const w = DUNGEON_ROOM_WIDTH;
  const spec = THEME_SPECS[theme];

  // 1. Halo pulsante leve das duas tochas
  const flicker = 0.86 + Math.sin(tSec * 7.4) * 0.09 + Math.cos(tSec * 12.1) * 0.05;
  ctx.fillStyle = spec.torchHalo;
  ctx.beginPath();
  ctx.arc(106, 28, 19 * flicker, 0, Math.PI * 2);
  ctx.arc(254, 28, 19 * flicker, 0, Math.PI * 2);
  ctx.fill();

  // 2. Porta de saída à direita (troca `dungeon_door_closed` -> `dungeon_door_open` ao limpar sala)
  const exitX = w - 30;
  const exitSprite = getLoadedSprite(isRoomCleared ? 'dungeon_door_open' : 'dungeon_door_closed');
  if (isRoomCleared) {
    const inviteAlpha = 0.2 + Math.sin(tSec * 4.5) * 0.08;
    ctx.fillStyle = `rgba(253, 224, 71, ${inviteAlpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(exitX, WALL_HEIGHT - 15, 17, 21, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  if (exitSprite) {
    drawSpriteCenteredBottom(ctx, exitSprite, exitX, WALL_HEIGHT + 3, 44);
  } else {
    drawFallbackDoorArch(ctx, exitX, WALL_HEIGHT, isRoomCleared, spec.torchHalo);
  }

  // 3. Prop central das salas especiais (com mudança de estado real ao resolver)
  const cx = w * 0.5;
  const cy = 144;

  if (roomKind === 'chest') {
    const chestSprite = getLoadedSprite(
      roomEventResolved ? 'treasure_chest_open' : 'treasure_chest'
    );
    if (!roomEventResolved) {
      const shimmer = 0.16 + Math.sin(tSec * 4.2) * 0.07;
      ctx.fillStyle = `rgba(250, 204, 21, ${shimmer.toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(cx, cy - 4, 24, 11, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (chestSprite) {
      drawSpriteCenteredBottom(ctx, chestSprite, cx, cy + 6, 34);
    } else {
      ctx.fillStyle = roomEventResolved ? '#784E24' : '#9A632E';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(cx - 13, cy - 10, 26, 16, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#EAB308';
      ctx.fillRect(cx - 3, cy - 4, 6, 5);
    }
  } else if (roomKind === 'altar') {
    const altarSprite = getLoadedSprite('dungeon_altar');
    if (!roomEventResolved) {
      const glow = 0.18 + Math.sin(tSec * 3.8) * 0.07;
      ctx.fillStyle = `rgba(252, 211, 77, ${glow.toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(cx, cy - 8, 28, 13, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (altarSprite) {
      drawSpriteCenteredBottom(ctx, altarSprite, cx, cy + 8, 42);
    } else {
      ctx.fillStyle = '#7E7A72';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(cx - 18, cy - 12, 36, 18, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FCD34D';
      ctx.beginPath();
      ctx.arc(cx, cy - 16, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (roomKind === 'trap') {
    const trapSprite = getLoadedSprite('dungeon_spike_trap');
    if (trapSprite) {
      drawSpriteCenteredBottom(ctx, trapSprite, cx, cy + 8, 30);
    } else {
      ctx.fillStyle = 'rgba(40, 34, 30, 0.72)';
      ctx.strokeStyle = roomEventResolved ? 'rgba(148, 163, 184, 0.5)' : 'rgba(239, 68, 68, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(cx - 18, cy - 9, 36, 18, 3);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 11, cy - 5);
      ctx.lineTo(cx + 11, cy + 5);
      ctx.moveTo(cx + 11, cy - 5);
      ctx.lineTo(cx - 11, cy + 5);
      ctx.stroke();
    }
  } else if (roomKind === 'fountain') {
    const fountainSprite = getLoadedSprite('dungeon_fountain');
    const ripple = 0.22 + Math.sin(tSec * 4.4) * 0.08;
    ctx.fillStyle = `rgba(56, 189, 248, ${ripple.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy + 2, 29, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    if (fountainSprite) {
      drawSpriteCenteredBottom(ctx, fountainSprite, cx, cy + 10, 42);
    } else {
      ctx.fillStyle = '#6B7280';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 24, 11, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.ellipse(cx, cy - 1, 18, 7.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(224, 242, 254, 0.78)';
      ctx.beginPath();
      ctx.ellipse(cx - 4, cy - 3, 6 + Math.sin(tSec * 4) * 1.5, 2.2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (roomKind === 'rest') {
    const campfireSprite = getLoadedSprite('campfire');
    const warm = 0.22 + Math.sin(tSec * 6.2) * 0.07;
    ctx.fillStyle = `rgba(251, 146, 60, ${warm.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy + 4, 38, 16, 0, 0, Math.PI * 2);
    ctx.fill();
    if (campfireSprite) {
      drawSpriteCenteredBottom(ctx, campfireSprite, cx, cy + 10, 34);
    } else {
      ctx.fillStyle = '#6B4423';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(cx - 12, cy + 1, 24, 6, 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.moveTo(cx - 8, cy + 2);
      ctx.quadraticCurveTo(cx, cy - 18, cx + 8, cy + 2);
      ctx.closePath();
      ctx.fill();
    }
  }
}

// Cache reutilizável do minimapa (zero alocações no rAF)
const minimapKindCache: DungeonRoomKind[] = [];
let minimapCacheKey = '';

function ensureMinimapKinds(seed: number, floor: number, totalRooms: number): readonly DungeonRoomKind[] {
  const key = `${seed}:${floor}:${totalRooms}`;
  if (key !== minimapCacheKey) {
    minimapKindCache.length = totalRooms;
    for (let i = 0; i < totalRooms; i++) {
      minimapKindCache[i] = getDungeonRoomKindForSlot(seed, floor, i, totalRooms);
    }
    minimapCacheKey = key;
  }
  return minimapKindCache;
}

function drawMinimapNodeGlyph(
  ctx: CanvasRenderingContext2D,
  kind: DungeonRoomKind,
  cx: number,
  cy: number,
  color: string
): void {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.15;

  switch (kind) {
    case 'boss': {
      // Coroa simples 3 pontas
      ctx.beginPath();
      ctx.moveTo(cx - 3.5, cy + 2.2);
      ctx.lineTo(cx - 3.5, cy - 1.5);
      ctx.lineTo(cx - 1.2, cy + 0.2);
      ctx.lineTo(cx, cy - 2.6);
      ctx.lineTo(cx + 1.2, cy + 0.2);
      ctx.lineTo(cx + 3.5, cy - 1.5);
      ctx.lineTo(cx + 3.5, cy + 2.2);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'elite': {
      // Losango de elite
      ctx.beginPath();
      ctx.moveTo(cx, cy - 3.2);
      ctx.lineTo(cx + 3.2, cy);
      ctx.lineTo(cx, cy + 3.2);
      ctx.lineTo(cx - 3.2, cy);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'rest': {
      // Chama / fogueira
      ctx.beginPath();
      ctx.moveTo(cx, cy - 3.2);
      ctx.quadraticCurveTo(cx + 3.4, cy + 0.6, cx, cy + 3);
      ctx.quadraticCurveTo(cx - 3.4, cy + 0.6, cx, cy - 3.2);
      ctx.fill();
      break;
    }
    case 'chest': {
      ctx.fillRect(cx - 2.8, cy - 2, 5.6, 4.2);
      break;
    }
    case 'altar': {
      ctx.beginPath();
      ctx.moveTo(cx, cy - 3);
      ctx.lineTo(cx, cy + 3);
      ctx.moveTo(cx - 2.6, cy - 0.6);
      ctx.lineTo(cx + 2.6, cy - 0.6);
      ctx.stroke();
      break;
    }
    case 'fountain': {
      // Gota
      ctx.beginPath();
      ctx.moveTo(cx, cy - 3);
      ctx.quadraticCurveTo(cx + 3, cy + 1, cx, cy + 3);
      ctx.quadraticCurveTo(cx - 3, cy + 1, cx, cy - 3);
      ctx.fill();
      break;
    }
    case 'trap': {
      // Triângulo de alerta
      ctx.beginPath();
      ctx.moveTo(cx, cy - 3);
      ctx.lineTo(cx + 3.2, cy + 2.6);
      ctx.lineTo(cx - 3.2, cy + 2.6);
      ctx.closePath();
      ctx.stroke();
      break;
    }
    case 'combat':
    default: {
      // Espadas cruzadas mínimas (X)
      ctx.beginPath();
      ctx.moveTo(cx - 2.4, cy - 2.4);
      ctx.lineTo(cx + 2.4, cy + 2.4);
      ctx.moveTo(cx + 2.4, cy - 2.4);
      ctx.lineTo(cx - 2.4, cy + 2.4);
      ctx.stroke();
      break;
    }
  }
}

/**
 * Minimapa compacto no topo do canvas 2.5D (salas limpas, sala atual destacada e próximas salas).
 * Zero alocações no `rAF`, zero `shadowBlur`, 100% em paridade com `getDungeonRoomKindForSlot`.
 */
export function drawDungeonMinimap(
  ctx: CanvasRenderingContext2D,
  seed: number,
  floor: number,
  roomIndex: number,
  totalRooms: number,
  tSec: number
): void {
  const count = Math.max(1, Math.min(8, totalRooms));
  const kinds = ensureMinimapKinds(seed, floor, count);

  const nodeSize = 14;
  const gap = 10;
  const stripW = count * nodeSize + (count - 1) * gap + 18;
  const stripH = 22;
  const startX = Math.round((DUNGEON_ROOM_WIDTH - stripW) * 0.5);
  const startY = 5;
  const cy = startY + stripH * 0.5;

  // Moldura translúcida escura no topo da parede
  ctx.fillStyle = 'rgba(18, 13, 10, 0.76)';
  ctx.strokeStyle = 'rgba(201, 179, 144, 0.36)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(startX, startY, stripW, stripH, 6);
  ctx.fill();
  ctx.stroke();

  const firstCx = startX + 9 + nodeSize * 0.5;

  // Conectores entre salas
  for (let i = 0; i < count - 1; i++) {
    const x1 = firstCx + i * (nodeSize + gap) + nodeSize * 0.5;
    const x2 = x1 + gap;
    ctx.strokeStyle = i < roomIndex ? 'rgba(74, 222, 128, 0.65)' : 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x1, cy);
    ctx.lineTo(x2, cy);
    ctx.stroke();
  }

  // Nós das salas
  const pulse = 0.78 + Math.sin(tSec * 5.2) * 0.22;
  for (let i = 0; i < count; i++) {
    const cx = firstCx + i * (nodeSize + gap);
    const kind = kinds[i] ?? 'combat';
    const isCleared = i < roomIndex;
    const isCurrent = i === roomIndex;

    ctx.fillStyle = isCurrent
      ? 'rgba(251, 191, 36, 0.24)'
      : isCleared
        ? 'rgba(34, 197, 94, 0.22)'
        : kind === 'boss'
          ? 'rgba(239, 68, 68, 0.2)'
          : kind === 'elite'
            ? 'rgba(168, 85, 247, 0.2)'
            : 'rgba(38, 32, 28, 0.85)';
    ctx.strokeStyle = isCurrent
      ? `rgba(253, 224, 71, ${pulse.toFixed(3)})`
      : isCleared
        ? 'rgba(74, 222, 128, 0.75)'
        : kind === 'boss'
          ? 'rgba(248, 113, 113, 0.7)'
          : kind === 'elite'
            ? 'rgba(192, 132, 252, 0.65)'
            : 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = isCurrent ? 1.6 : 1;

    ctx.beginPath();
    ctx.roundRect(cx - nodeSize * 0.5, cy - nodeSize * 0.5, nodeSize, nodeSize, 3.5);
    ctx.fill();
    ctx.stroke();

    if (isCleared) {
      // Checkmark curto de sala limpa
      ctx.strokeStyle = '#86EFAC';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx - 3, cy + 0.2);
      ctx.lineTo(cx - 0.8, cy + 2.5);
      ctx.lineTo(cx + 3.4, cy - 2.3);
      ctx.stroke();
    } else {
      const glyphColor = isCurrent
        ? '#FEF08A'
        : kind === 'boss'
          ? '#FCA5A5'
          : kind === 'elite'
            ? '#D8B4FE'
            : kind === 'rest'
              ? '#FDBA74'
              : kind === 'chest'
                ? '#FDE047'
                : kind === 'fountain'
                  ? '#7DD3FC'
                  : kind === 'altar'
                    ? '#FDE68A'
                    : kind === 'trap'
                      ? '#FCA5A5'
                      : '#CBD5E1';
      drawMinimapNodeGlyph(ctx, kind, cx, cy, glyphColor);
    }
  }
}
