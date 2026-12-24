import type {
  SurfaceCombatVfxCue,
  SurfaceCombatVfxKind,
  SurfaceMagicElement,
} from '../types/world';

export const SURFACE_VFX_POOL_SIZE = 48;
export const SURFACE_SKILL_TAG_POOL_SIZE = 12;
export const SURFACE_SKILL_TAG_DURATION_SEC = 1.5;
export const FOOTSTEP_DUST_POOL_SIZE = 48;

export interface SurfaceVfxSlot {
  active: boolean;
  kind: SurfaceCombatVfxKind;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  facing: 1 | -1;
  isCrit: boolean;
  element: SurfaceMagicElement;
  color: string;
  age: number;
  duration: number;
}

export interface VisualRecoilEntry {
  offsetX: number;
  offsetY: number;
  squash: number;
  age: number;
  duration: number;
}

export interface SurfaceSkillTagSlot {
  active: boolean;
  label: string;
  x: number;
  y: number;
  color: string;
  age: number;
  duration: number;
}

export interface SurfaceVfxPoolState {
  slots: SurfaceVfxSlot[];
  cursor: number;
  skillTags: SurfaceSkillTagSlot[];
  skillTagCursor: number;
  recoilById: Map<string, VisualRecoilEntry>;
}

export interface ViewportBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const ELEMENT_COLOR_MAP: Record<SurfaceMagicElement, { core: string; glow: string }> = {
  arcane: { core: '#C8AEFF', glow: '#8B5CF6' },
  fire: { core: '#FFD08A', glow: '#EA580C' },
  poison: { core: '#B6F59E', glow: '#4EA844' },
  holy: { core: '#FFF3B8', glow: '#EAB308' },
};

const DURATION_BY_KIND: Record<SurfaceCombatVfxKind, number> = {
  slash: 0.24,
  heavy_impact: 0.34,
  pierce_thrust: 0.22,
  magic_cast: 0.36,
  heal_blessing: 0.56,
  block_parry: 0.28,
  dodge_ghost: 0.30,
  shield_bash: 0.44,
  precise_shot: 0.34,
  arcane_bolt: 0.42,
  backstab: 0.36,
  holy_smite: 0.48,
  holy_heal: 0.56,
};

function createEmptySurfaceSlot(): SurfaceVfxSlot {
  return {
    active: false,
    kind: 'slash',
    x: 0,
    y: 0,
    targetX: 0,
    targetY: 0,
    facing: 1,
    isCrit: false,
    element: 'arcane',
    color: '',
    age: 0,
    duration: 0.25,
  };
}

function createEmptySkillTagSlot(): SurfaceSkillTagSlot {
  return {
    active: false,
    label: '',
    x: 0,
    y: 0,
    color: '#FDE68A',
    age: 0,
    duration: SURFACE_SKILL_TAG_DURATION_SEC,
  };
}

export function createSurfaceVfxPool(): SurfaceVfxPoolState {
  const slots: SurfaceVfxSlot[] = new Array(SURFACE_VFX_POOL_SIZE);
  for (let i = 0; i < SURFACE_VFX_POOL_SIZE; i++) {
    slots[i] = createEmptySurfaceSlot();
  }
  const skillTags: SurfaceSkillTagSlot[] = new Array(SURFACE_SKILL_TAG_POOL_SIZE);
  for (let i = 0; i < SURFACE_SKILL_TAG_POOL_SIZE; i++) {
    skillTags[i] = createEmptySkillTagSlot();
  }
  return {
    slots,
    cursor: 0,
    skillTags,
    skillTagCursor: 0,
    recoilById: new Map(),
  };
}

export function resetSurfaceVfxPool(pool: SurfaceVfxPoolState): void {
  for (let i = 0; i < pool.slots.length; i++) {
    pool.slots[i].active = false;
    pool.slots[i].age = 0;
  }
  pool.cursor = 0;
  for (let i = 0; i < pool.skillTags.length; i++) {
    pool.skillTags[i].active = false;
    pool.skillTags[i].age = 0;
    pool.skillTags[i].label = '';
  }
  pool.skillTagCursor = 0;
  pool.recoilById.clear();
}

export function isPointInsideViewportBounds(
  x: number,
  y: number,
  bounds?: ViewportBounds,
  pad = 80
): boolean {
  if (!bounds) return true;
  return (
    x >= bounds.left - pad &&
    x <= bounds.right + pad &&
    y >= bounds.top - pad &&
    y <= bounds.bottom + pad
  );
}

export function spawnSurfaceVfx(
  pool: SurfaceVfxPoolState,
  cue: SurfaceCombatVfxCue,
  bounds?: ViewportBounds
): boolean {
  const cx = Number.isFinite(cue.targetX) ? (cue.targetX as number) : cue.x;
  const cy = Number.isFinite(cue.targetY) ? (cue.targetY as number) : cue.y;
  if (!isPointInsideViewportBounds(cx, cy, bounds, 96)) {
    return false;
  }

  const slot = pool.slots[pool.cursor];
  pool.cursor = (pool.cursor + 1) % pool.slots.length;

  const baseDuration = DURATION_BY_KIND[cue.kind] ?? 0.28;
  slot.active = true;
  slot.kind = cue.kind;
  slot.x = cue.x;
  slot.y = cue.y;
  slot.targetX = cx;
  slot.targetY = cy;
  slot.facing = cue.facing === -1 ? -1 : 1;
  slot.isCrit = Boolean(cue.isCrit);
  slot.element = cue.element ?? 'arcane';
  slot.color = cue.color ?? '';
  slot.age = 0;
  slot.duration = cue.isCrit ? baseDuration * 1.18 : baseDuration;

  if (cue.skillLabel && cue.skillLabel.trim().length > 0) {
    const tag = pool.skillTags[pool.skillTagCursor];
    pool.skillTagCursor = (pool.skillTagCursor + 1) % pool.skillTags.length;
    tag.active = true;
    tag.label = cue.skillLabel;
    tag.x = cx;
    tag.y = cy - 42;
    tag.color = cue.color || '#FDE68A';
    tag.age = 0;
    tag.duration = SURFACE_SKILL_TAG_DURATION_SEC;
  }

  if (cue.targetEntityId) {
    const dir = cue.facing === -1 ? -1 : 1;
    let offsetX = 0;
    let offsetY = 0;
    let squash = 0;
    let duration = 0.16;

    if (cue.kind === 'heavy_impact' || cue.kind === 'shield_bash' || cue.kind === 'holy_smite') {
      offsetX = dir * (cue.isCrit ? 5.5 : 3.8);
      squash = cue.isCrit ? 0.18 : 0.12;
      duration = 0.20;
    } else if (
      cue.kind === 'slash' ||
      cue.kind === 'pierce_thrust' ||
      cue.kind === 'precise_shot' ||
      cue.kind === 'backstab'
    ) {
      offsetX = dir * (cue.isCrit ? 4.2 : 2.6);
      squash = cue.isCrit ? 0.12 : 0.07;
      duration = 0.15;
    } else if (cue.kind === 'magic_cast' || cue.kind === 'arcane_bolt') {
      offsetX = dir * 3.0;
      squash = 0.09;
      duration = 0.16;
    } else if (cue.kind === 'block_parry') {
      offsetX = dir * -2.2;
      squash = 0.06;
      duration = 0.14;
    } else if (cue.kind === 'dodge_ghost') {
      offsetX = dir * 6.5;
      offsetY = -2.0;
      squash = -0.06;
      duration = 0.18;
    }

    if (offsetX !== 0 || squash !== 0) {
      let entry = pool.recoilById.get(cue.targetEntityId);
      if (!entry) {
        entry = { offsetX, offsetY, squash, age: 0, duration };
        pool.recoilById.set(cue.targetEntityId, entry);
      } else {
        entry.offsetX = offsetX;
        entry.offsetY = offsetY;
        entry.squash = squash;
        entry.age = 0;
        entry.duration = duration;
      }
    }
  }

  return true;
}

export function stepSurfaceVfxPool(pool: SurfaceVfxPoolState, dt: number): void {
  if (dt <= 0) return;

  for (let i = 0; i < pool.slots.length; i++) {
    const slot = pool.slots[i];
    if (!slot.active) continue;
    slot.age += dt;
    if (slot.age >= slot.duration) {
      slot.active = false;
    }
  }

  for (let i = 0; i < pool.skillTags.length; i++) {
    const tag = pool.skillTags[i];
    if (!tag.active) continue;
    tag.age += dt;
    if (tag.age >= tag.duration) {
      tag.active = false;
    }
  }

  if (pool.recoilById.size > 0) {
    for (const [id, rec] of pool.recoilById) {
      rec.age += dt;
      if (rec.age >= rec.duration) {
        pool.recoilById.delete(id);
      }
    }
  }
}

export function getEntityVisualRecoil(
  pool: SurfaceVfxPoolState,
  entityId: string
): { offsetX: number; offsetY: number; squash: number } | undefined {
  const rec = pool.recoilById.get(entityId);
  if (!rec) return undefined;
  const t = Math.max(0, 1 - rec.age / Math.max(0.01, rec.duration));
  const decay = t * t;
  return {
    offsetX: rec.offsetX * decay,
    offsetY: rec.offsetY * decay,
    squash: rec.squash * decay,
  };
}

export function drawSurfaceVfxPool(
  ctx: CanvasRenderingContext2D,
  pool: SurfaceVfxPoolState,
  bounds?: ViewportBounds,
  isPointRevealed?: (x: number, y: number) => boolean
): void {
  for (let i = 0; i < pool.slots.length; i++) {
    const slot = pool.slots[i];
    if (!slot.active) continue;
    if (!isPointInsideViewportBounds(slot.targetX, slot.targetY, bounds, 96)) continue;
    if (isPointRevealed && !isPointRevealed(slot.targetX, slot.targetY)) continue;

    const p = Math.min(1, Math.max(0, slot.age / Math.max(0.01, slot.duration)));
    const alpha = Math.max(0, 1 - p * p);

    ctx.save();
    switch (slot.kind) {
      case 'slash': {
        const cx = slot.targetX;
        const cy = slot.targetY - 16;
        const radius = slot.isCrit ? 22 : 16;
        const dir = slot.facing;
        const startA = dir > 0 ? -Math.PI * 0.72 : Math.PI * 0.28;
        const endA = startA + dir * (Math.PI * (0.45 + p * 0.75));
        ctx.strokeStyle = slot.color || (slot.isCrit ? '#FFE082' : '#FFF4DC');
        ctx.lineWidth = (slot.isCrit ? 3.2 : 2.3) * (1 - p * 0.45);
        ctx.lineCap = 'round';
        ctx.globalAlpha = alpha * 0.92;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, Math.min(startA, endA), Math.max(startA, endA));
        ctx.stroke();

        // Rastro interno fino
        ctx.strokeStyle = slot.isCrit ? '#FF9E42' : '#E2C99A';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(cx, cy, radius * 0.76, Math.min(startA, endA), Math.max(startA, endA));
        ctx.stroke();

        // Crítico desenha X-slash cruzado
        if (slot.isCrit) {
          ctx.strokeStyle = '#FFF7D6';
          ctx.lineWidth = 2.4 * (1 - p * 0.4);
          const s = 14 + p * 6;
          ctx.beginPath();
          ctx.moveTo(cx - s, cy - s * 0.75);
          ctx.lineTo(cx + s, cy + s * 0.75);
          ctx.moveTo(cx + s, cy - s * 0.75);
          ctx.lineTo(cx - s, cy + s * 0.75);
          ctx.stroke();
        }
        break;
      }

      case 'heavy_impact': {
        const cx = slot.targetX;
        const cy = slot.targetY - 2;
        const maxR = slot.isCrit ? 30 : 22;
        const rx = 6 + p * maxR;
        const ry = rx * 0.46;

        ctx.globalAlpha = alpha * 0.85;
        ctx.strokeStyle = slot.color || (slot.isCrit ? '#FFB74D' : '#F3DCAC');
        ctx.lineWidth = (slot.isCrit ? 3.0 : 2.2) * (1 - p * 0.5);
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Tiques radiais de impacto
        const tickCount = slot.isCrit ? 6 : 4;
        ctx.lineWidth = 1.6;
        for (let k = 0; k < tickCount; k++) {
          const ang = (k / tickCount) * Math.PI * 2 + 0.35;
          const r0 = rx * 0.65;
          const r1 = rx * 1.15;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0 * 0.55);
          ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1 * 0.55);
          ctx.stroke();
        }
        break;
      }

      case 'pierce_thrust': {
        const dx = slot.targetX - slot.x;
        const dy = slot.targetY - slot.y;
        const len = Math.hypot(dx, dy);
        const ux = len > 1 ? dx / len : slot.facing;
        const uy = len > 1 ? dy / len : 0;
        const cx = slot.targetX;
        const cy = slot.targetY - 14;
        const reach = (slot.isCrit ? 28 : 20) * (0.4 + p * 0.6);

        ctx.globalAlpha = alpha * 0.94;
        ctx.strokeStyle = slot.color || (slot.isCrit ? '#FFE484' : '#F6EEDF');
        ctx.lineWidth = (slot.isCrit ? 2.8 : 2.0) * (1 - p * 0.35);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - ux * reach, cy - uy * reach);
        ctx.lineTo(cx + ux * 6, cy + uy * 6);
        ctx.stroke();

        // Brilho de ponta
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(cx + ux * 5, cy + uy * 5, slot.isCrit ? 2.8 : 2.0, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'magic_cast': {
        const palette = ELEMENT_COLOR_MAP[slot.element] ?? ELEMENT_COLOR_MAP.arcane;
        const glowColor = slot.color || palette.glow;
        const coreColor = palette.core;
        const cx = slot.targetX;
        const cy = slot.targetY - 14;
        const ringR = 7 + p * (slot.isCrit ? 22 : 16);

        // Anel rúnico expansivo no alvo
        ctx.globalAlpha = alpha * 0.88;
        ctx.strokeStyle = glowColor;
        ctx.lineWidth = 2.4 * (1 - p * 0.45);
        ctx.beginPath();
        ctx.ellipse(cx, cy, ringR, ringR * 0.72, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Orbe luminoso de conjuração (pulsa no conjurador ou no impacto)
        const orbR = (slot.isCrit ? 7.5 : 5.5) * (1 - p * 0.55);
        ctx.fillStyle = coreColor;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1.2, orbR), 0, Math.PI * 2);
        ctx.fill();

        // 4 centelhas rúnicas orbitais
        for (let k = 0; k < 4; k++) {
          const ang = p * 3.4 + (k * Math.PI) / 2;
          const sx = cx + Math.cos(ang) * ringR * 0.82;
          const sy = cy + Math.sin(ang) * ringR * 0.58;
          ctx.fillStyle = coreColor;
          ctx.beginPath();
          ctx.arc(sx, sy, 1.7, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      case 'heal_blessing': {
        const cx = slot.targetX;
        const cy = slot.targetY;
        const haloColor = slot.color || '#6EE7B7';

        // Halo suave nos pés
        const haloR = 11 + p * 8;
        ctx.globalAlpha = Math.sin(p * Math.PI) * 0.85;
        ctx.strokeStyle = haloColor;
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 1, haloR, haloR * 0.44, 0, 0, Math.PI * 2);
        ctx.stroke();

        // 4 cruzinhas / brilhos ascendentes
        ctx.strokeStyle = '#FFF9C4';
        ctx.lineWidth = 1.4;
        for (let k = 0; k < 4; k++) {
          const ang = (k / 4) * Math.PI * 2 + p * 1.4;
          const px = cx + Math.cos(ang) * (7 + k * 1.4);
          const py = cy - 6 - p * (22 + k * 3);
          const sz = 2.2 * (1 - p * 0.35);
          ctx.beginPath();
          ctx.moveTo(px - sz, py);
          ctx.lineTo(px + sz, py);
          ctx.moveTo(px, py - sz);
          ctx.lineTo(px, py + sz);
          ctx.stroke();
        }
        break;
      }

      case 'block_parry': {
        const cx = slot.targetX + slot.facing * 5;
        const cy = slot.targetY - 16;
        const dir = slot.facing;
        const arcA0 = dir > 0 ? -Math.PI * 0.42 : Math.PI * 0.58;
        const arcA1 = arcA0 + Math.PI * 0.84;

        // Arco metálico de escudo/parry
        ctx.globalAlpha = alpha * 0.94;
        ctx.strokeStyle = slot.color || '#D9E8F6';
        ctx.lineWidth = 2.6 * (1 - p * 0.35);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(cx, cy, 12 + p * 4, arcA0, arcA1);
        ctx.stroke();

        // 3 faíscas metálicas ricocheteando
        ctx.fillStyle = '#FFE074';
        for (let k = 0; k < 3; k++) {
          const ang = (arcA0 + arcA1) * 0.5 + (k - 1) * 0.52;
          const dist = 8 + p * 14;
          ctx.beginPath();
          ctx.arc(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist, 1.8 * (1 - p * 0.4), 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      case 'dodge_ghost': {
        const dir = slot.facing;
        const ghostX = slot.targetX - dir * (4 + p * 11);
        const ghostY = slot.targetY - 16 - p * 3;

        // Pós-imagem translúcida estilizada
        ctx.globalAlpha = alpha * 0.48;
        ctx.fillStyle = slot.color || '#BCE8F5';
        ctx.beginPath();
        ctx.ellipse(ghostX, ghostY + 4, 6.2, 11.5, dir * 0.14, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(ghostX - dir * 1.2, ghostY - 9, 4.4, 0, Math.PI * 2);
        ctx.fill();

        // Linhas rápidas de esquiva
        ctx.strokeStyle = '#E6F9FF';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(ghostX - dir * 8, ghostY - 4);
        ctx.lineTo(ghostX + dir * 3, ghostY - 4);
        ctx.moveTo(ghostX - dir * 10, ghostY + 4);
        ctx.lineTo(ghostX + dir * 1, ghostY + 4);
        ctx.stroke();
        break;
      }
      case 'shield_bash': {
        const cx = slot.targetX;
        const cy = slot.targetY - 14;
        const dir = slot.facing;
        const arcR = 11 + p * 14;
        ctx.globalAlpha = alpha * 0.94;
        ctx.strokeStyle = '#60A5FA';
        ctx.lineWidth = 3.2 * (1 - p * 0.45);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(cx - dir * 4, cy, arcR, dir > 0 ? -Math.PI * 0.46 : Math.PI * 0.54, dir > 0 ? Math.PI * 0.46 : Math.PI * 1.46);
        ctx.stroke();

        ctx.strokeStyle = '#FCD34D';
        ctx.lineWidth = 1.8 * (1 - p * 0.4);
        ctx.beginPath();
        ctx.ellipse(cx, slot.targetY - 2, 8 + p * 22, (8 + p * 22) * 0.42, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#FEF3C7';
        for (let k = 0; k < 4; k++) {
          const ang = (dir > 0 ? 0 : Math.PI) + (k - 1.5) * 0.48;
          const dist = 8 + p * 16;
          ctx.beginPath();
          ctx.arc(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist * 0.7, 1.9 * (1 - p * 0.35), 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      case 'precise_shot': {
        const dx = slot.targetX - slot.x;
        const dy = slot.targetY - slot.y;
        const len = Math.hypot(dx, dy);
        const ux = len > 1 ? dx / len : slot.facing;
        const uy = len > 1 ? dy / len : 0;
        const cx = slot.targetX;
        const cy = slot.targetY - 16;
        const reach = 28 * (0.45 + p * 0.55);

        ctx.globalAlpha = alpha * 0.96;
        ctx.strokeStyle = '#FBBF24';
        ctx.lineWidth = 3.0 * (1 - p * 0.4);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - ux * reach, cy - uy * reach);
        ctx.lineTo(cx + ux * 8, cy + uy * 8);
        ctx.stroke();

        const starR = 5 + p * 9;
        ctx.strokeStyle = '#FEF9C3';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cx - starR, cy);
        ctx.lineTo(cx + starR, cy);
        ctx.moveTo(cx, cy - starR);
        ctx.lineTo(cx, cy + starR);
        ctx.stroke();
        break;
      }

      case 'arcane_bolt': {
        const cx = slot.targetX;
        const cy = slot.targetY - 14;
        const ringR = 8 + p * (slot.isCrit ? 26 : 20);

        ctx.globalAlpha = alpha * 0.92;
        ctx.strokeStyle = '#A855F7';
        ctx.lineWidth = 2.6 * (1 - p * 0.45);
        ctx.beginPath();
        ctx.ellipse(cx, cy, ringR, ringR * 0.72, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = '#22D3EE';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(cx, cy, ringR * 0.68, ringR * 0.52, Math.PI * 0.25 + p, 0, Math.PI * 2);
        ctx.stroke();

        const dSize = (slot.isCrit ? 9 : 6.5) * (1 - p * 0.5);
        ctx.fillStyle = '#E0F2FE';
        ctx.beginPath();
        ctx.moveTo(cx, cy - dSize);
        ctx.lineTo(cx + dSize * 0.7, cy);
        ctx.lineTo(cx, cy + dSize);
        ctx.lineTo(cx - dSize * 0.7, cy);
        ctx.closePath();
        ctx.fill();
        break;
      }

      case 'backstab': {
        const cx = slot.targetX;
        const cy = slot.targetY - 15;
        const s = 12 + p * 10;

        ctx.globalAlpha = alpha * 0.96;
        ctx.strokeStyle = '#F43F5E';
        ctx.lineWidth = 3.0 * (1 - p * 0.45);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - s, cy - s * 0.8);
        ctx.lineTo(cx + s, cy + s * 0.8);
        ctx.moveTo(cx + s, cy - s * 0.8);
        ctx.lineTo(cx - s, cy + s * 0.8);
        ctx.stroke();

        ctx.strokeStyle = '#FFF1F2';
        ctx.lineWidth = 1.5 * (1 - p * 0.4);
        ctx.beginPath();
        ctx.moveTo(cx - s * 0.85, cy - s * 0.68);
        ctx.lineTo(cx + s * 0.85, cy + s * 0.68);
        ctx.moveTo(cx + s * 0.85, cy - s * 0.68);
        ctx.lineTo(cx - s * 0.85, cy + s * 0.68);
        ctx.stroke();
        break;
      }

      case 'holy_smite': {
        const cx = slot.targetX;
        const cy = slot.targetY;
        const pillarH = 44 + p * 18;
        const pillarW = (12 - p * 5);

        ctx.globalAlpha = alpha * 0.46;
        ctx.fillStyle = '#FCD34D';
        ctx.fillRect(cx - pillarW * 0.5, cy - pillarH, pillarW, pillarH);

        ctx.globalAlpha = alpha * 0.94;
        ctx.strokeStyle = '#FEF3C7';
        ctx.lineWidth = 2.4 * (1 - p * 0.35);
        ctx.beginPath();
        ctx.ellipse(cx, cy + 1, 10 + p * 18, (10 + p * 18) * 0.44, 0, 0, Math.PI * 2);
        ctx.stroke();

        const crossR = 9 + p * 8;
        ctx.strokeStyle = '#FFFBEB';
        ctx.lineWidth = 2.2 * (1 - p * 0.35);
        ctx.beginPath();
        ctx.moveTo(cx - crossR, cy - 22);
        ctx.lineTo(cx + crossR, cy - 22);
        ctx.moveTo(cx, cy - 22 - crossR * 1.25);
        ctx.lineTo(cx, cy - 22 + crossR * 0.9);
        ctx.stroke();
        break;
      }

      case 'holy_heal': {
        const cx = slot.targetX;
        const cy = slot.targetY;
        const haloR = 12 + p * 14;
        const pulse = Math.sin(p * Math.PI);

        ctx.globalAlpha = pulse * 0.9;
        ctx.strokeStyle = '#FDE68A';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 1, haloR, haloR * 0.44, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = '#FFFBEB';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 1, haloR * 0.66, haloR * 0.29, 0, 0, Math.PI * 2);
        ctx.stroke();

        for (let k = 0; k < 5; k++) {
          const ang = (k / 5) * Math.PI * 2 + p * 1.8;
          const px = cx + Math.cos(ang) * (8 + k * 1.3);
          const py = cy - 6 - p * (26 + k * 3);
          const sz = 2.8 * (1 - p * 0.32);
          ctx.beginPath();
          ctx.moveTo(px - sz, py);
          ctx.lineTo(px + sz, py);
          ctx.moveTo(px, py - sz);
          ctx.lineTo(px, py + sz);
          ctx.stroke();
        }
        break;
      }
    }
    ctx.restore();
  }
}

export function drawSurfaceSkillTag(
  ctx: CanvasRenderingContext2D,
  tag: SurfaceSkillTagSlot,
  clampBounds?: { minX: number; maxX: number; minY: number }
): void {
  if (!tag.active || !tag.label) return;
  const p = Math.min(1, Math.max(0, tag.age / Math.max(0.01, tag.duration)));
  const fadeIn = Math.min(1, p / 0.12);
  const fadeOut = p > 0.72 ? Math.max(0, (1 - p) / 0.28) : 1;
  const alpha = fadeIn * fadeOut;
  if (alpha <= 0.02) return;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = '700 9.5px "Inter", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const metrics = ctx.measureText(tag.label);
  const padX = 6;
  const boxW = metrics.width + padX * 2;
  const boxH = 15;
  let drawX = tag.x;
  let drawY = tag.y - p * 14;
  if (clampBounds) {
    const halfW = boxW * 0.5;
    drawX = Math.max(clampBounds.minX + halfW, Math.min(clampBounds.maxX - halfW, drawX));
    drawY = Math.max(clampBounds.minY + boxH * 0.5, drawY);
  }

  ctx.fillStyle = 'rgba(20, 18, 28, 0.84)';
  ctx.strokeStyle = tag.color || '#FDE68A';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.roundRect(drawX - boxW * 0.5, drawY - boxH * 0.5, boxW, boxH, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#FFF9E8';
  ctx.fillText(tag.label, drawX, drawY + 0.5);
  ctx.restore();
}

export interface FootstepDustSlot {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  isWaterSplash: boolean;
  age: number;
  duration: number;
}

export interface FootstepDustPoolState {
  slots: FootstepDustSlot[];
  cursor: number;
  lastStepSignById: Map<string, number>;
}

export function createFootstepDustPool(): FootstepDustPoolState {
  const slots: FootstepDustSlot[] = new Array(FOOTSTEP_DUST_POOL_SIZE);
  for (let i = 0; i < FOOTSTEP_DUST_POOL_SIZE; i++) {
    slots[i] = {
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      radius: 2.5,
      isWaterSplash: false,
      age: 0,
      duration: 0.35,
    };
  }
  return {
    slots,
    cursor: 0,
    lastStepSignById: new Map(),
  };
}

export function resetFootstepDustPool(pool: FootstepDustPoolState): void {
  for (let i = 0; i < pool.slots.length; i++) {
    pool.slots[i].active = false;
  }
  pool.cursor = 0;
  pool.lastStepSignById.clear();
}

export function emitFootstepDustOrSplash(
  pool: FootstepDustPoolState,
  entityKey: string,
  stridePhase: number,
  x: number,
  y: number,
  isWaterSplash: boolean,
  radius = 3.2,
  bounds?: ViewportBounds
): boolean {
  if (!isPointInsideViewportBounds(x, y, bounds, 48)) return false;

  const sign = Math.sin(stridePhase) >= 0 ? 1 : -1;
  const prevSign = pool.lastStepSignById.get(entityKey);
  if (prevSign === sign) return false;
  pool.lastStepSignById.set(entityKey, sign);

  // Evita crescimento infinito se entidades antigas sumirem
  if (pool.lastStepSignById.size > 160) {
    pool.lastStepSignById.clear();
    pool.lastStepSignById.set(entityKey, sign);
  }

  const slot = pool.slots[pool.cursor];
  pool.cursor = (pool.cursor + 1) % pool.slots.length;
  slot.active = true;
  slot.x = x + sign * 2.5;
  slot.y = y + 1.5;
  slot.vx = -sign * (isWaterSplash ? 10 : 6);
  slot.vy = isWaterSplash ? -12 : -5.5;
  slot.radius = radius;
  slot.isWaterSplash = isWaterSplash;
  slot.age = 0;
  slot.duration = isWaterSplash ? 0.38 : 0.34;
  return true;
}

export function stepAndDrawFootstepDust(
  ctx: CanvasRenderingContext2D,
  pool: FootstepDustPoolState,
  dt: number,
  bounds?: ViewportBounds,
  isPointRevealed?: (x: number, y: number) => boolean
): void {
  for (let i = 0; i < pool.slots.length; i++) {
    const slot = pool.slots[i];
    if (!slot.active) continue;

    slot.age += dt;
    if (slot.age >= slot.duration) {
      slot.active = false;
      continue;
    }

    slot.x += slot.vx * dt;
    slot.y += slot.vy * dt;

    if (!isPointInsideViewportBounds(slot.x, slot.y, bounds, 48)) continue;
    if (isPointRevealed && !isPointRevealed(slot.x, slot.y)) continue;

    const p = slot.age / slot.duration;
    const alpha = Math.max(0, (1 - p) * 0.45);
    ctx.save();
    ctx.globalAlpha = alpha;
    if (slot.isWaterSplash) {
      ctx.strokeStyle = 'rgba(218, 242, 255, 0.9)';
      ctx.lineWidth = 1.25;
      const rx = slot.radius * (1.2 + p * 1.9);
      ctx.beginPath();
      ctx.ellipse(slot.x, slot.y, rx, rx * 0.45, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(235, 248, 255, 0.9)';
      ctx.beginPath();
      ctx.arc(slot.x, slot.y - Math.sin(p * Math.PI) * 5, 1.35, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(196, 178, 146, 0.85)';
      ctx.beginPath();
      ctx.arc(slot.x, slot.y, slot.radius * (0.75 + p * 0.8), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
