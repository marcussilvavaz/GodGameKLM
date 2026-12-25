import type { Season, WorldState } from '../types/world';

export const MAX_BUTTERFLIES = 10;
export const MAX_FIREFLIES = 14;
export const MAX_BIRDS = 6;
export const BIRD_SCARE_RADIUS_PX = 75;

export interface AmbientButterfly {
  active: boolean;
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  phase: number;
  color: string;
}

export interface AmbientFirefly {
  active: boolean;
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  phase: number;
  radius: number;
}

export interface AmbientBird {
  active: boolean;
  homeX: number;
  homeY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  flightTime: number;
  state: 'perched' | 'flying' | 'returning';
  wingPhase: number;
  tint: string;
}

export interface AmbientLifeState {
  initializedSeed: number;
  initializedMapWidth: number;
  initializedMapHeight: number;
  initializedMapRef: WorldState['map'] | null;
  butterflies: AmbientButterfly[];
  fireflies: AmbientFirefly[];
  birds: AmbientBird[];
  butterfliesActiveCount: number;
  firefliesActiveCount: number;
  birdsFlyingCount: number;
}

export interface AmbientViewBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const BUTTERFLY_COLORS = ['#FFD84D', '#FF9248', '#F8FAFC', '#F79AC0'] as const;
const BIRD_TINTS = ['#3F342A', '#6A3E24', '#2E4A62', '#4D3F32'] as const;

/**
 * Cria os pools pré-alocados fixos (zero alocação de array por frame no rAF).
 */
export function createAmbientLifeState(): AmbientLifeState {
  const butterflies: AmbientButterfly[] = [];
  for (let i = 0; i < MAX_BUTTERFLIES; i++) {
    butterflies.push({
      active: false,
      anchorX: 0,
      anchorY: 0,
      x: 0,
      y: 0,
      phase: i * 1.13,
      color: BUTTERFLY_COLORS[i % BUTTERFLY_COLORS.length],
    });
  }

  const fireflies: AmbientFirefly[] = [];
  for (let i = 0; i < MAX_FIREFLIES; i++) {
    fireflies.push({
      active: false,
      anchorX: 0,
      anchorY: 0,
      x: 0,
      y: 0,
      phase: i * 0.87,
      radius: i % 3 === 0 ? 2.1 : 1.5,
    });
  }

  const birds: AmbientBird[] = [];
  for (let i = 0; i < MAX_BIRDS; i++) {
    birds.push({
      active: false,
      homeX: 0,
      homeY: 0,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      flightTime: 0,
      state: 'perched',
      wingPhase: i * 1.3,
      tint: BIRD_TINTS[i % BIRD_TINTS.length],
    });
  }

  return {
    initializedSeed: -1,
    initializedMapWidth: 0,
    initializedMapHeight: 0,
    initializedMapRef: null,
    butterflies,
    fireflies,
    birds,
    butterfliesActiveCount: 0,
    firefliesActiveCount: 0,
    birdsFlyingCount: 0,
  };
}

function seedAmbientAnchors(state: AmbientLifeState, world: WorldState): void {
  state.initializedSeed = world.seed;
  state.initializedMapWidth = world.map.width;
  state.initializedMapHeight = world.map.height;
  state.initializedMapRef = world.map;
  const fallbackX = world.villages[0]?.centerX ?? world.map.width * 0.5;
  const fallbackY = world.villages[0]?.centerY ?? world.map.height * 0.5;

  // 1. Borboletas perto de flores, arbustos ou canteiros
  let bfCount = 0;
  for (let i = 0; i < world.farmPlots.length && bfCount < MAX_BUTTERFLIES; i++) {
    const p = world.farmPlots[i];
    const b = state.butterflies[bfCount++];
    b.anchorX = p.x;
    b.anchorY = p.y - 8;
    b.x = b.anchorX;
    b.y = b.anchorY;
  }
  for (let i = 0; i < world.resources.length && bfCount < MAX_BUTTERFLIES; i++) {
    const r = world.resources[i];
    if (r.kind !== 'berry_bush' && r.kind !== 'herb_patch_wild') continue;
    const b = state.butterflies[bfCount++];
    b.anchorX = r.x;
    b.anchorY = r.y - 10;
    b.x = b.anchorX;
    b.y = b.anchorY;
  }
  for (let i = 0; i < world.map.decor.length && bfCount < MAX_BUTTERFLIES; i++) {
    const d = world.map.decor[i];
    if (d.kind !== 'wildflower_patch' && d.kind !== 'flower') continue;
    const b = state.butterflies[bfCount++];
    b.anchorX = d.x;
    b.anchorY = d.y - 6;
    b.x = b.anchorX;
    b.y = b.anchorY;
  }
  for (let i = bfCount; i < MAX_BUTTERFLIES; i++) {
    const angle = (i / MAX_BUTTERFLIES) * Math.PI * 2;
    const b = state.butterflies[i];
    b.anchorX = fallbackX + Math.cos(angle) * (90 + (i % 3) * 45);
    b.anchorY = fallbackY + Math.sin(angle) * (65 + (i % 2) * 35);
    b.x = b.anchorX;
    b.y = b.anchorY;
  }

  // 2. Vaga-lumes perto de água, árvores e bordas de mata
  let ffCount = 0;
  for (let i = 0; i < world.map.lakes.length && ffCount < Math.floor(MAX_FIREFLIES * 0.4); i++) {
    const lk = world.map.lakes[i];
    const f = state.fireflies[ffCount++];
    const angle = i * 1.7;
    // Posiciona na margem seca externa (+18px) respeitando rotação do lago
    const cosR = Math.cos(lk.rotation || 0);
    const sinR = Math.sin(lk.rotation || 0);
    const lx = Math.cos(angle) * (lk.rx + 18);
    const ly = Math.sin(angle) * (lk.ry + 18);
    f.anchorX = lk.x + lx * cosR - ly * sinR;
    f.anchorY = lk.y + lx * sinR + ly * cosR;
    f.x = f.anchorX;
    f.y = f.anchorY;
  }
  for (let i = 0; i < world.resources.length && ffCount < MAX_FIREFLIES; i += 3) {
    const r = world.resources[i];
    if (r.kind !== 'tree' && r.kind !== 'berry_bush') continue;
    const f = state.fireflies[ffCount++];
    f.anchorX = r.x + ((ffCount % 2 === 0 ? 1 : -1) * 18);
    f.anchorY = r.y - 12;
    f.x = f.anchorX;
    f.y = f.anchorY;
  }
  for (let i = ffCount; i < MAX_FIREFLIES; i++) {
    const angle = (i / MAX_FIREFLIES) * Math.PI * 2;
    const f = state.fireflies[i];
    f.anchorX = fallbackX + Math.cos(angle) * (130 + (i % 4) * 35);
    f.anchorY = fallbackY + Math.sin(angle) * (95 + (i % 3) * 30);
    f.x = f.anchorX;
    f.y = f.anchorY;
  }

  // 3. Pássaros pousados em árvores ou casas
  let bdCount = 0;
  for (let i = 0; i < world.structures.length && bdCount < Math.floor(MAX_BIRDS * 0.5); i++) {
    const s = world.structures[i];
    if (s.kind !== 'house' && s.kind !== 'adventurer_guild' && s.kind !== 'water_well') continue;
    const bd = state.birds[bdCount++];
    bd.homeX = s.x + (bdCount % 2 === 0 ? 14 : -14);
    bd.homeY = s.y - 26;
    bd.x = bd.homeX;
    bd.y = bd.homeY;
    bd.state = 'perched';
  }
  for (let i = 0; i < world.resources.length && bdCount < MAX_BIRDS; i += 2) {
    const r = world.resources[i];
    if (r.kind !== 'tree') continue;
    const bd = state.birds[bdCount++];
    bd.homeX = r.x + (bdCount % 2 === 0 ? 8 : -8);
    bd.homeY = r.y - 18;
    bd.x = bd.homeX;
    bd.y = bd.homeY;
    bd.state = 'perched';
  }
  for (let i = bdCount; i < MAX_BIRDS; i++) {
    const angle = (i / MAX_BIRDS) * Math.PI * 2;
    const bd = state.birds[i];
    bd.homeX = fallbackX + Math.cos(angle) * 145;
    bd.homeY = fallbackY + Math.sin(angle) * 95;
    bd.x = bd.homeX;
    bd.y = bd.homeY;
    bd.state = 'perched';
  }
}

export function canShowButterflies(
  season: Season,
  nightStrength: number,
  world: Pick<WorldState, 'naturalWeather' | 'divineWeather'>
): boolean {
  if (nightStrength >= 0.45) return false;
  if (season !== 'Primavera' && season !== 'Verão') return false;
  if (world.divineWeather) return false;
  if (
    world.naturalWeather &&
    (world.naturalWeather.kind === 'severe_storm' ||
      world.naturalWeather.kind === 'passing_hurricane')
  ) {
    return false;
  }
  return true;
}

export function canShowFireflies(
  season: Season,
  nightStrength: number,
  world: Pick<WorldState, 'naturalWeather' | 'divineWeather'>
): boolean {
  if (nightStrength <= 0.35) return false;
  if (season === 'Inverno') return false;
  if (
    world.divineWeather?.kind === 'controlled_storm' ||
    world.naturalWeather?.kind === 'severe_storm' ||
    world.naturalWeather?.kind === 'passing_hurricane'
  ) {
    return false;
  }
  return true;
}

function findNearestDisturberDir(
  world: WorldState,
  bx: number,
  by: number
): { dx: number; dy: number; dist: number } | null {
  let bestDistSq = BIRD_SCARE_RADIUS_PX * BIRD_SCARE_RADIUS_PX;
  let bestDx = 0;
  let bestDy = 0;
  let found = false;

  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    if (!ag.alive || ag.isInsideHouse || ag.inDungeonId) continue;
    const dx = bx - ag.x;
    const dy = by - ag.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestDx = dx;
      bestDy = dy;
      found = true;
    }
  }
  for (let i = 0; i < world.animals.length; i++) {
    const an = world.animals[i];
    if (an.state === 'dead') continue;
    const dx = bx - an.x;
    const dy = by - an.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestDx = dx;
      bestDy = dy;
      found = true;
    }
  }
  if (!found) return null;
  return { dx: bestDx, dy: bestDy, dist: Math.sqrt(bestDistSq) };
}

/**
 * Atualiza pools fixos de micro-vida in-place (zero alocações de array por frame).
 * Pode ser testada diretamente em Node sem Canvas.
 */
export function updateAmbientLife(
  state: AmbientLifeState,
  world: WorldState,
  animTime: number,
  dt: number,
  nightStrength: number
): void {
  if (
    state.initializedSeed !== world.seed ||
    state.initializedMapWidth !== world.map.width ||
    state.initializedMapHeight !== world.map.height ||
    state.initializedMapRef !== world.map
  ) {
    seedAmbientAnchors(state, world);
  }

  const butterfliesOn = canShowButterflies(world.time.season, nightStrength, world);
  let bfActive = 0;
  for (let i = 0; i < MAX_BUTTERFLIES; i++) {
    const b = state.butterflies[i];
    b.active = butterfliesOn;
    if (!butterfliesOn) continue;
    const t = animTime * 0.9 + b.phase;
    b.x = b.anchorX + Math.sin(t) * 24 + Math.cos(t * 2.1) * 8;
    b.y = b.anchorY + Math.cos(t * 1.4) * 14 - Math.abs(Math.sin(t * 3.1)) * 6;
    bfActive += 1;
  }
  state.butterfliesActiveCount = bfActive;

  const firefliesOn = canShowFireflies(world.time.season, nightStrength, world);
  let ffActive = 0;
  for (let i = 0; i < MAX_FIREFLIES; i++) {
    const f = state.fireflies[i];
    f.active = firefliesOn;
    if (!firefliesOn) continue;
    const t = animTime * 0.65 + f.phase;
    f.x = f.anchorX + Math.sin(t) * 28;
    f.y = f.anchorY + Math.cos(t * 0.85) * 16 - 4;
    ffActive += 1;
  }
  state.firefliesActiveCount = ffActive;

  const isStorm =
    world.divineWeather?.kind === 'controlled_storm' ||
    world.naturalWeather?.kind === 'severe_storm' ||
    world.naturalWeather?.kind === 'passing_hurricane';
  let flyingCount = 0;

  for (let i = 0; i < MAX_BIRDS; i++) {
    const bd = state.birds[i];
    bd.active = !isStorm && nightStrength < 0.82;
    if (!bd.active) {
      bd.state = 'perched';
      bd.x = bd.homeX;
      bd.y = bd.homeY;
      continue;
    }

    if (bd.state === 'perched') {
      bd.x = bd.homeX;
      bd.y = bd.homeY;
      const threat = findNearestDisturberDir(world, bd.x, bd.y);
      if (threat) {
        const len = Math.max(1, threat.dist);
        const dirX = threat.dist > 1 ? threat.dx / len : i % 2 === 0 ? 1 : -1;
        bd.vx = dirX * 76 + (dirX >= 0 ? 18 : -18);
        bd.vy = -58 - (i % 3) * 8;
        bd.flightTime = 0;
        bd.state = 'flying';
      }
    } else if (bd.state === 'flying') {
      bd.flightTime += dt;
      bd.wingPhase += dt * 18;
      bd.x += bd.vx * dt;
      bd.y += (bd.vy + bd.flightTime * 16) * dt;
      if (bd.flightTime >= 2.2) {
        bd.state = 'returning';
      }
    } else {
      bd.wingPhase += dt * 14;
      const dx = bd.homeX - bd.x;
      const dy = bd.homeY - bd.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= 6) {
        bd.x = bd.homeX;
        bd.y = bd.homeY;
        bd.vx = 0;
        bd.vy = 0;
        bd.state = 'perched';
      } else {
        const speed = 52;
        bd.x += (dx / dist) * speed * dt;
        bd.y += (dy / dist) * speed * dt;
      }
    }

    if (bd.state !== 'perched') flyingCount += 1;
  }
  state.birdsFlyingCount = flyingCount;
}

/**
 * Desenha apenas as criaturas visíveis no viewport atual.
 * Zero ctx.filter, zero shadowBlur, zero gradientes por partícula.
 */
export function drawAmbientLife(
  ctx: CanvasRenderingContext2D,
  state: AmbientLifeState,
  bounds: AmbientViewBounds,
  animTime: number,
  isPointRevealed?: (x: number, y: number) => boolean
): void {
  // 1. Borboletas
  if (state.butterfliesActiveCount > 0) {
    for (let i = 0; i < MAX_BUTTERFLIES; i++) {
      const b = state.butterflies[i];
      if (!b.active) continue;
      if (b.x < bounds.left || b.x > bounds.right || b.y < bounds.top || b.y > bounds.bottom) {
        continue;
      }
      if (isPointRevealed && !isPointRevealed(b.x, b.y)) continue;
      const flap = Math.abs(Math.sin(animTime * 12 + b.phase));
      const wingW = 2.0 + flap * 2.8;
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.ellipse(b.x - wingW * 0.56, b.y, wingW, 2.05, -0.25, 0, Math.PI * 2);
      ctx.ellipse(b.x + wingW * 0.56, b.y, wingW, 2.05, 0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#3B2E22';
      ctx.fillRect(b.x - 0.55, b.y - 1.3, 1.1, 2.6);
    }
  }

  // 2. Vaga-lumes (círculos simples com alpha pulsante — ZERO shadowBlur)
  if (state.firefliesActiveCount > 0) {
    for (let i = 0; i < MAX_FIREFLIES; i++) {
      const f = state.fireflies[i];
      if (!f.active) continue;
      if (f.x < bounds.left || f.x > bounds.right || f.y < bounds.top || f.y > bounds.bottom) {
        continue;
      }
      if (isPointRevealed && !isPointRevealed(f.x, f.y)) continue;
      const pulse = 0.25 + 0.65 * (0.5 + 0.5 * Math.sin(animTime * 3.1 + f.phase));
      ctx.fillStyle = `rgba(255, 240, 148, ${(pulse * 0.34).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.radius * 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255, 248, 192, ${pulse.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 3. Pássaros pousados / em voo de arco
  for (let i = 0; i < MAX_BIRDS; i++) {
    const bd = state.birds[i];
    if (!bd.active) continue;
    if (bd.x < bounds.left || bd.x > bounds.right || bd.y < bounds.top || bd.y > bounds.bottom) {
      continue;
    }
    if (isPointRevealed && !isPointRevealed(bd.x, bd.y)) continue;
    if (bd.state === 'perched') {
      ctx.fillStyle = bd.tint;
      ctx.beginPath();
      ctx.ellipse(bd.x, bd.y, 3.6, 2.45, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#F5B82E';
      ctx.fillRect(bd.x + 2.8, bd.y - 0.75, 2.1, 1.25);
    } else {
      const wingY = Math.sin(bd.wingPhase) * 4.8;
      ctx.strokeStyle = bd.tint;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.moveTo(bd.x - 6.2, bd.y + wingY);
      ctx.quadraticCurveTo(bd.x - 2.3, bd.y - 2.7, bd.x, bd.y);
      ctx.quadraticCurveTo(bd.x + 2.3, bd.y - 2.7, bd.x + 6.2, bd.y + wingY);
      ctx.stroke();
    }
  }
}
