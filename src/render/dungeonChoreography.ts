import type {
  ActiveDungeonRun,
  Agent,
  DungeonRoomKind,
  GuildClass,
} from '../types/world';
import {
  DUNGEON_ROOM_HEIGHT,
  DUNGEON_ROOM_WIDTH,
} from '../simulation/dungeons';
import type {
  DungeonVfxKind,
  DungeonVisualEvent,
} from '../simulation/dungeonFeed';

export const MAX_HERO_SLOTS = 6;
export const MAX_MONSTER_SLOTS = 8;
export const VFX_POOL_SIZE = 28;
export const FLOAT_TEXT_POOL_SIZE = 20;

const WALL_Y = 56;
const FLOOR_MIN_Y = 82;
const FLOOR_MAX_Y = DUNGEON_ROOM_HEIGHT - 22;
const FLOOR_MIN_X = 24;
const FLOOR_MAX_X = DUNGEON_ROOM_WIDTH - 24;
const CENTER_PROP_X = DUNGEON_ROOM_WIDTH * 0.5;
const CENTER_PROP_Y = 144;
const EXIT_DOOR_X = DUNGEON_ROOM_WIDTH - 32;
const EXIT_DOOR_Y = WALL_Y + 14;
const ENTRY_DOOR_X = 30;
const ENTRY_DOOR_Y = WALL_Y + 18;

export interface HeroVisualSlot {
  id: string;
  active: boolean;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  walkPhase: number;
  attackTimer: number;
  attackDuration: number;
  hitTimer: number;
  dashTimer: number;
  dashDuration: number;
  dashFromX: number;
  dashFromY: number;
  dashToX: number;
  dashToY: number;
  agent: Agent | null;
  /** Proxy pré-alocado por slot: espelha campos do Agent em memória sem nunca mutar o WorldState. */
  proxy: Agent;
}

export interface MonsterVisualSlot {
  id: string;
  active: boolean;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  facing: 1 | -1;
  walkPhase: number;
  attackTimer: number;
  hitTimer: number;
  spawnTimer: number;
  roomMonsterIdx: number;
}

export interface VfxSlot {
  active: boolean;
  kind: DungeonVfxKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  life: number;
  maxLife: number;
  isCrit: boolean;
  seed: number;
}

export interface FloatTextSlot {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  isCrit: boolean;
  isSkillTag: boolean;
}

export interface DrawOrderEntry {
  kind: 'hero' | 'monster';
  slotIdx: number;
  y: number;
}

export interface DungeonRoomChoreographyState {
  roomKey: string;
  heroSlots: HeroVisualSlot[];
  monsterSlots: MonsterVisualSlot[];
  vfxPool: VfxSlot[];
  vfxCursor: number;
  floatPool: FloatTextSlot[];
  floatCursor: number;
  posLookup: Map<string, { x: number; y: number }>;
  heroSlotById: Map<string, HeroVisualSlot>;
  monsterSlotById: Map<string, MonsterVisualSlot>;
  drawOrder: DrawOrderEntry[];
  drawOrderCount: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Cria o estado visual transitório completamente pré-alocado para uma janela de Dungeon.
 * Zero alocações por frame durante o `rAF` e zero bytes no `localStorage`.
 */
export function createDungeonRoomChoreographyState(): DungeonRoomChoreographyState {
  const heroSlots: HeroVisualSlot[] = new Array(MAX_HERO_SLOTS);
  for (let i = 0; i < MAX_HERO_SLOTS; i++) {
    heroSlots[i] = {
      id: '',
      active: false,
      x: ENTRY_DOOR_X,
      y: ENTRY_DOOR_Y,
      targetX: ENTRY_DOOR_X,
      targetY: ENTRY_DOOR_Y,
      vx: 0,
      vy: 0,
      facing: 1,
      walkPhase: i * 1.1,
      attackTimer: 0,
      attackDuration: 0.36,
      hitTimer: 0,
      dashTimer: 0,
      dashDuration: 0.28,
      dashFromX: 0,
      dashFromY: 0,
      dashToX: 0,
      dashToY: 0,
      agent: null,
      proxy: {} as Agent,
    };
  }

  const monsterSlots: MonsterVisualSlot[] = new Array(MAX_MONSTER_SLOTS);
  for (let i = 0; i < MAX_MONSTER_SLOTS; i++) {
    monsterSlots[i] = {
      id: '',
      active: false,
      x: 260,
      y: 136,
      targetX: 260,
      targetY: 136,
      facing: -1,
      walkPhase: i * 1.4,
      attackTimer: 0,
      hitTimer: 0,
      spawnTimer: 0,
      roomMonsterIdx: -1,
    };
  }

  const vfxPool: VfxSlot[] = new Array(VFX_POOL_SIZE);
  for (let i = 0; i < VFX_POOL_SIZE; i++) {
    vfxPool[i] = {
      active: false,
      kind: 'slash',
      x1: 0,
      y1: 0,
      x2: 0,
      y2: 0,
      life: 0,
      maxLife: 0.4,
      isCrit: false,
      seed: i,
    };
  }

  const floatPool: FloatTextSlot[] = new Array(FLOAT_TEXT_POOL_SIZE);
  for (let i = 0; i < FLOAT_TEXT_POOL_SIZE; i++) {
    floatPool[i] = {
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: -24,
      text: '',
      color: '#F8FAFC',
      life: 0,
      maxLife: 0.95,
      isCrit: false,
      isSkillTag: false,
    };
  }

  const drawOrder: DrawOrderEntry[] = new Array(MAX_HERO_SLOTS + MAX_MONSTER_SLOTS);
  for (let i = 0; i < drawOrder.length; i++) {
    drawOrder[i] = { kind: 'hero', slotIdx: 0, y: 0 };
  }

  return {
    roomKey: '',
    heroSlots,
    monsterSlots,
    vfxPool,
    vfxCursor: 0,
    floatPool,
    floatCursor: 0,
    posLookup: new Map(),
    heroSlotById: new Map(),
    monsterSlotById: new Map(),
    drawOrder,
    drawOrderCount: 0,
  };
}

export function resetDungeonRoomChoreographyState(state: DungeonRoomChoreographyState): void {
  state.roomKey = '';
  state.posLookup.clear();
  state.heroSlotById.clear();
  state.monsterSlotById.clear();
  state.drawOrderCount = 0;
  for (let i = 0; i < state.heroSlots.length; i++) {
    const s = state.heroSlots[i];
    s.active = false;
    s.id = '';
    s.agent = null;
    s.attackTimer = 0;
    s.hitTimer = 0;
    s.dashTimer = 0;
  }
  for (let i = 0; i < state.monsterSlots.length; i++) {
    const s = state.monsterSlots[i];
    s.active = false;
    s.id = '';
    s.roomMonsterIdx = -1;
    s.attackTimer = 0;
    s.hitTimer = 0;
    s.spawnTimer = 0;
  }
  for (let i = 0; i < state.vfxPool.length; i++) {
    state.vfxPool[i].active = false;
  }
  for (let i = 0; i < state.floatPool.length; i++) {
    state.floatPool[i].active = false;
  }
}

export interface HeroTargetOut {
  x: number;
  y: number;
  facing: 1 | -1;
}

const SCRATCH_TARGET: HeroTargetOut = { x: 0, y: 0, facing: 1 };

export function isRangedOrSupportClass(cls: GuildClass | undefined): boolean {
  return cls === 'Arqueiro' || cls === 'Mago' || cls === 'Clérigo';
}

/**
 * Calcula a posição alvo tática de um herói na sala 2.5D escrevendo em `out` (zero alocação).
 * Exportada pura para validação determinística em testes unitários.
 */
export function computeHeroTargetPosition(
  params: {
    guildClass: GuildClass | undefined;
    heroIdx: number;
    totalHeroes: number;
    roleRank: number;
    roomKind: DungeonRoomKind;
    isRoomCleared: boolean;
    hasLivingMonsters: boolean;
    isEventLeader: boolean;
    engageMonsterX: number;
    engageMonsterY: number;
  },
  out: HeroTargetOut
): void {
  const {
    guildClass,
    heroIdx,
    totalHeroes,
    roleRank,
    roomKind,
    isRoomCleared,
    hasLivingMonsters,
    isEventLeader,
    engageMonsterX,
    engageMonsterY,
  } = params;

  // 1. Sala limpa -> grupo corre para a porta de saída aberta à direita!
  if (isRoomCleared && roomKind !== 'rest') {
    out.x = clamp(EXIT_DOOR_X - (heroIdx % 2) * 14, 290, EXIT_DOOR_X);
    out.y = clamp(EXIT_DOOR_Y + Math.floor(heroIdx / 2) * 11, FLOOR_MIN_Y - 6, 128);
    out.facing = 1;
    return;
  }

  // 2. Sala de Descanso (Santuário) -> arco acolhedor ao redor da fogueira central
  if (roomKind === 'rest') {
    const count = Math.max(1, totalHeroes);
    const startAngle = Math.PI * 0.62;
    const endAngle = Math.PI * 2.18;
    const t = count === 1 ? 0.5 : heroIdx / (count - 1);
    const angle = startAngle + t * (endAngle - startAngle);
    const rx = 46;
    const ry = 28;
    const x = clamp(CENTER_PROP_X + Math.cos(angle) * rx, 56, DUNGEON_ROOM_WIDTH - 56);
    const y = clamp(CENTER_PROP_Y + Math.sin(angle) * ry, FLOOR_MIN_Y + 6, FLOOR_MAX_Y - 4);
    out.x = x;
    out.y = y;
    out.facing = x <= CENTER_PROP_X ? 1 : -1;
    return;
  }

  // 3. Salas de Evento (Baú / Altar / Fonte / Armadilha) sem monstros vivos
  if (
    !hasLivingMonsters &&
    (roomKind === 'chest' ||
      roomKind === 'altar' ||
      roomKind === 'fountain' ||
      roomKind === 'trap')
  ) {
    if (isEventLeader) {
      out.x = CENTER_PROP_X - 30;
      out.y = CENTER_PROP_Y + 4;
      out.facing = 1;
      return;
    }
    const offsetIdx = Math.max(0, heroIdx);
    out.x = clamp(82 + (offsetIdx % 2) * 24, 62, 126);
    out.y = clamp(106 + offsetIdx * 24, FLOOR_MIN_Y + 4, FLOOR_MAX_Y - 4);
    out.facing = 1;
    return;
  }

  // 4. Combate com monstros vivos — posicionamento por função tática
  if (isRangedOrSupportClass(guildClass)) {
    // Arqueiro, Mago e Clérigo mantêm retaguarda em formação limpa
    const col = roleRank % 2;
    out.x = clamp(64 + col * 24, 54, 108);
    const spreadY = totalHeroes <= 2 ? 140 : 104 + roleRank * 30;
    out.y = clamp(spreadY, FLOOR_MIN_Y + 4, FLOOR_MAX_Y - 6);
    out.facing = 1;
    return;
  }

  if (guildClass === 'Ladrão') {
    // Ladrão flanqueia agressivamente pelo flanco inferior/superior do alvo
    const sideSign = roleRank % 2 === 0 ? 1 : -1;
    out.x = clamp(engageMonsterX - 38, 136, 232);
    out.y = clamp(engageMonsterY + sideSign * 20, FLOOR_MIN_Y + 4, FLOOR_MAX_Y - 4);
    out.facing = 1;
    return;
  }

  // Cavaleiro, Paladino e melee avançam até engajar os monstros de frente
  const offsetY = roleRank === 0 ? -4 : roleRank === 1 ? 22 : -24;
  out.x = clamp(engageMonsterX - 42 - (roleRank % 2) * 10, 132, 224);
  out.y = clamp(engageMonsterY + offsetY, FLOOR_MIN_Y + 4, FLOOR_MAX_Y - 4);
  out.facing = 1;
}

/**
 * Atualiza a coreografia da sala em cada frame (`dt` em segundos).
 * Nunca muta campos do `Agent` real no `WorldState` — popula `slot.proxy` em memória (zero GC).
 */
export function stepDungeonRoomChoreography(
  state: DungeonRoomChoreographyState,
  run: ActiveDungeonRun,
  agentMap: Map<string, Agent>,
  isRoomCleared: boolean,
  dtRaw: number
): void {
  const dt = clamp(dtRaw, 0.001, 0.05);
  const roomKind: DungeonRoomKind = run.roomKind ?? 'combat';
  const nextRoomKey = `${run.id}:${run.floor}:${run.roomIndex}`;
  const isNewRoom = state.roomKey !== nextRoomKey;
  if (isNewRoom) {
    state.roomKey = nextRoomKey;
  }

  const roomMonsters = run.roomMonsters ?? [];
  state.posLookup.clear();

  // 1. Sincroniza monstros vivos nos slots fixos (preservando posição atual se já estava na sala)
  let aliveMonstersCount = 0;
  let nearestMonX = 248;
  let nearestMonY = 142;

  // Desativa todos temporariamente; reativa os vivos encontrados
  for (let i = 0; i < state.monsterSlots.length; i++) {
    state.monsterSlots[i].active = false;
    state.monsterSlots[i].roomMonsterIdx = -1;
  }

  let livingOrder = 0;
  for (let mi = 0; mi < roomMonsters.length; mi++) {
    const mon = roomMonsters[mi];
    if (mon.hp <= 0) continue;
    if (livingOrder >= MAX_MONSTER_SLOTS) break;

    let slot = isNewRoom ? undefined : state.monsterSlotById.get(mon.id);
    if (!slot || slot.active) {
      // Busca primeiro slot livre
      for (let s = 0; s < MAX_MONSTER_SLOTS; s++) {
        if (!state.monsterSlots[s].active && (isNewRoom || state.monsterSlots[s].id !== mon.id)) {
          slot = state.monsterSlots[s];
          break;
        }
      }
      if (!slot) slot = state.monsterSlots[livingOrder];
      const col = livingOrder % 2;
      const row = Math.floor(livingOrder / 2);
      const baseX = mon.isBoss ? 256 : 242 + col * 34;
      const baseY = mon.isBoss ? 144 : clamp(106 + row * 34 + col * 14, FLOOR_MIN_Y + 6, FLOOR_MAX_Y - 6);
      slot.id = mon.id;
      slot.x = baseX;
      slot.y = baseY;
      slot.targetX = baseX;
      slot.targetY = baseY;
      slot.facing = -1;
      slot.walkPhase = livingOrder * 1.3;
      slot.attackTimer = 0;
      slot.hitTimer = 0;
      slot.spawnTimer = isNewRoom ? 0 : 0.32;
    }

    slot.active = true;
    slot.roomMonsterIdx = mi;

    // Alvo estável no lado direito (chefe domina o centro-direita)
    const col = livingOrder % 2;
    const row = Math.floor(livingOrder / 2);
    slot.targetX = mon.isBoss ? 248 : 236 + col * 34;
    slot.targetY = mon.isBoss ? 144 : clamp(106 + row * 34 + col * 14, FLOOR_MIN_Y + 6, FLOOR_MAX_Y - 6);

    // Move suavemente até o alvo
    const mdx = slot.targetX - slot.x;
    const mdy = slot.targetY - slot.y;
    const mDist = Math.hypot(mdx, mdy);
    if (mDist > 1.5) {
      const step = Math.min(mDist, 68 * dt);
      slot.x += (mdx / mDist) * step;
      slot.y += (mdy / mDist) * step;
      slot.walkPhase += step * 0.14;
    }

    if (slot.attackTimer > 0) slot.attackTimer = Math.max(0, slot.attackTimer - dt);
    if (slot.hitTimer > 0) slot.hitTimer = Math.max(0, slot.hitTimer - dt);
    if (slot.spawnTimer > 0) slot.spawnTimer = Math.max(0, slot.spawnTimer - dt);

    if (aliveMonstersCount === 0 || slot.x < nearestMonX) {
      nearestMonX = slot.x;
      nearestMonY = slot.y;
    }
    aliveMonstersCount++;
    livingOrder++;
  }

  // Reconstrói lookup de monstros (zero alocação de objetos de posição)
  state.monsterSlotById.clear();
  for (let i = 0; i < MAX_MONSTER_SLOTS; i++) {
    const ms = state.monsterSlots[i];
    if (ms.active) {
      state.monsterSlotById.set(ms.id, ms);
      state.posLookup.set(ms.id, ms);
    }
  }

  // 2. Identifica líder de sala de evento (Ladrão consciente tem prioridade, senão 1º herói consciente)
  let eventLeaderId = '';
  let totalHeroes = 0;
  for (let i = 0; i < run.memberIds.length; i++) {
    const a = agentMap.get(run.memberIds[i]);
    if (!a || !a.alive) continue;
    totalHeroes++;
    if (!a.unconscious) {
      if (a.guildClass === 'Ladrão') {
        eventLeaderId = a.id;
      } else if (!eventLeaderId) {
        eventLeaderId = a.id;
      }
    }
  }

  // Desativa slots de heróis antes de reativar
  for (let i = 0; i < MAX_HERO_SLOTS; i++) {
    state.heroSlots[i].active = false;
    state.heroSlots[i].agent = null;
  }

  let heroIdx = 0;
  let meleeRank = 0;
  let rangedRank = 0;
  let rogueRank = 0;

  for (let i = 0; i < run.memberIds.length; i++) {
    const agent = agentMap.get(run.memberIds[i]);
    if (!agent || !agent.alive) continue;
    if (heroIdx >= MAX_HERO_SLOTS) break;

    let slot = isNewRoom ? undefined : state.heroSlotById.get(agent.id);
    if (!slot || slot.active) {
      slot = state.heroSlots[heroIdx];
      slot.id = agent.id;
      // Ao entrar numa nova sala, surge caminhando pela porta esquerda!
      slot.x = ENTRY_DOOR_X + (heroIdx % 2) * 10;
      slot.y = clamp(ENTRY_DOOR_Y + heroIdx * 13, WALL_Y + 12, 148);
      slot.vx = 0;
      slot.vy = 0;
      slot.facing = 1;
      slot.walkPhase = heroIdx * 1.1;
      slot.attackTimer = 0;
      slot.hitTimer = 0;
      slot.dashTimer = 0;
    }

    slot.active = true;
    slot.agent = agent;

    const cls = agent.guildClass;
    let roleRank = 0;
    if (isRangedOrSupportClass(cls)) {
      roleRank = rangedRank++;
    } else if (cls === 'Ladrão') {
      roleRank = rogueRank++;
    } else {
      roleRank = meleeRank++;
    }

    const isDown = Boolean(agent.unconscious);
    if (!isDown) {
      computeHeroTargetPosition(
        {
          guildClass: cls,
          heroIdx,
          totalHeroes,
          roleRank,
          roomKind,
          isRoomCleared,
          hasLivingMonsters: aliveMonstersCount > 0,
          isEventLeader: agent.id === eventLeaderId,
          engageMonsterX: nearestMonX,
          engageMonsterY: nearestMonY,
        },
        SCRATCH_TARGET
      );
      slot.targetX = SCRATCH_TARGET.x;
      slot.targetY = SCRATCH_TARGET.y;

      // Drena timers de ataque/dano/dash
      if (slot.attackTimer > 0) slot.attackTimer = Math.max(0, slot.attackTimer - dt);
      if (slot.hitTimer > 0) slot.hitTimer = Math.max(0, slot.hitTimer - dt);

      if (slot.dashTimer > 0) {
        slot.dashTimer = Math.max(0, slot.dashTimer - dt);
        const progress = 1 - slot.dashTimer / Math.max(0.05, slot.dashDuration);
        // Vai rápido ao alvo (0..0.45) e retorna ao flanco (0.45..1)
        const tri = progress < 0.45 ? progress / 0.45 : 1 - (progress - 0.45) / 0.55;
        const prevX = slot.x;
        const prevY = slot.y;
        slot.x = slot.dashFromX + (slot.dashToX - slot.dashFromX) * tri;
        slot.y = slot.dashFromY + (slot.dashToY - slot.dashFromY) * tri;
        slot.vx = (slot.x - prevX) / dt;
        slot.vy = (slot.y - prevY) / dt;
        slot.facing = slot.dashToX >= slot.dashFromX ? 1 : -1;
        slot.walkPhase += Math.hypot(slot.vx, slot.vy) * dt * 0.16;
      } else {
        const dx = slot.targetX - slot.x;
        const dy = slot.targetY - slot.y;
        const dist = Math.hypot(dx, dy);
        const maxSpeed = isRoomCleared ? 176 : 114;
        if (dist > 2.2) {
          const speed = dist < 14 ? maxSpeed * (dist / 14) : maxSpeed;
          const step = Math.min(dist, speed * dt);
          const nx = dx / dist;
          const ny = dy / dist;
          slot.x = clamp(slot.x + nx * step, FLOOR_MIN_X, FLOOR_MAX_X);
          slot.y = clamp(slot.y + ny * step, FLOOR_MIN_Y - 12, FLOOR_MAX_Y);
          slot.vx = nx * speed;
          slot.vy = ny * speed;
          slot.walkPhase += step * 0.16;
          if (Math.abs(slot.vx) > 6) {
            slot.facing = slot.vx > 0 ? 1 : -1;
          }
        } else {
          slot.x = slot.targetX;
          slot.y = slot.targetY;
          slot.vx = 0;
          slot.vy = 0;
          slot.facing = SCRATCH_TARGET.facing;
        }
      }
    } else {
      slot.vx = 0;
      slot.vy = 0;
      slot.attackTimer = 0;
      slot.dashTimer = 0;
    }

    // Atualiza proxy pré-alocado em memória (zero GC, nunca altera o Agent real!)
    const proxy = slot.proxy;
    Object.assign(proxy, agent);
    const isAttacking = !isDown && slot.attackTimer > 0;
    const attackProg = isAttacking
      ? clamp(1 - slot.attackTimer / Math.max(0.08, slot.attackDuration), 0, 1)
      : 0;
    proxy.x = slot.x;
    proxy.y = slot.y;
    proxy.vx = isAttacking ? 0 : slot.vx;
    proxy.vy = isAttacking ? 0 : slot.vy;
    proxy.walkPhase = slot.walkPhase;
    proxy.action = isDown
      ? 'unconscious'
      : isAttacking
        ? 'defending'
        : roomKind === 'rest' && Math.hypot(slot.vx, slot.vy) <= 4
          ? 'resting'
          : 'wandering';
    proxy.actionProgress = attackProg;

    heroIdx++;
  }

  // Reconstrói lookup de heróis
  state.heroSlotById.clear();
  for (let i = 0; i < MAX_HERO_SLOTS; i++) {
    const hs = state.heroSlots[i];
    if (hs.active) {
      state.heroSlotById.set(hs.id, hs);
      state.posLookup.set(hs.id, hs);
    }
  }

  // 3. Ordena entidades por profundidade Y (insertion sort in-place em <= 14 itens — zero GC)
  let count = 0;
  for (let i = 0; i < MAX_HERO_SLOTS; i++) {
    if (state.heroSlots[i].active) {
      const entry = state.drawOrder[count++];
      entry.kind = 'hero';
      entry.slotIdx = i;
      entry.y = state.heroSlots[i].y;
    }
  }
  for (let i = 0; i < MAX_MONSTER_SLOTS; i++) {
    if (state.monsterSlots[i].active) {
      const entry = state.drawOrder[count++];
      entry.kind = 'monster';
      entry.slotIdx = i;
      entry.y = state.monsterSlots[i].y;
    }
  }
  state.drawOrderCount = count;
  for (let i = 1; i < count; i++) {
    const curKind = state.drawOrder[i].kind;
    const curSlotIdx = state.drawOrder[i].slotIdx;
    const curY = state.drawOrder[i].y;
    let j = i - 1;
    while (j >= 0 && state.drawOrder[j].y > curY) {
      state.drawOrder[j + 1].kind = state.drawOrder[j].kind;
      state.drawOrder[j + 1].slotIdx = state.drawOrder[j].slotIdx;
      state.drawOrder[j + 1].y = state.drawOrder[j].y;
      j--;
    }
    state.drawOrder[j + 1].kind = curKind;
    state.drawOrder[j + 1].slotIdx = curSlotIdx;
    state.drawOrder[j + 1].y = curY;
  }
}

function getVfxDuration(kind: DungeonVfxKind): number {
  switch (kind) {
    case 'arrow':
      return 0.28;
    case 'precise_shot':
      return 0.34;
    case 'arcane_bolt':
      return 0.42;
    case 'shield_bash':
      return 0.44;
    case 'holy_heal':
      return 0.56;
    case 'holy_smite':
      return 0.48;
    case 'backstab':
      return 0.36;
    case 'monster_cleave':
      return 0.46;
    case 'monster_summon':
      return 0.62;
    case 'monster_explode':
      return 0.52;
    case 'monster_web':
    case 'monster_fire':
    case 'monster_shadow':
    case 'monster_acid':
      return 0.36;
    case 'divine_heal':
    case 'divine_valor':
    case 'divine_refuge':
    case 'divine_ambush':
    case 'divine_curse':
    case 'divine_fury':
    case 'divine_help':
    case 'divine_chaos':
      return 0.72;
    default:
      return 0.34;
  }
}

export function spawnDungeonVfx(
  state: DungeonRoomChoreographyState,
  kind: DungeonVfxKind,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  isCrit = false,
  seed = 0
): void {
  const idx = state.vfxCursor;
  state.vfxCursor = (idx + 1) % VFX_POOL_SIZE;
  const slot = state.vfxPool[idx];
  slot.active = true;
  slot.kind = kind;
  slot.x1 = x1;
  slot.y1 = y1;
  slot.x2 = x2;
  slot.y2 = y2;
  slot.maxLife = getVfxDuration(kind);
  slot.life = slot.maxLife;
  slot.isCrit = isCrit;
  slot.seed = seed;
}

export function spawnDungeonFloatText(
  state: DungeonRoomChoreographyState,
  x: number,
  y: number,
  text: string,
  color: string,
  isCrit = false,
  isSkillTag = false,
  staggerSeed = 0
): void {
  const idx = state.floatCursor;
  state.floatCursor = (idx + 1) % FLOAT_TEXT_POOL_SIZE;
  const slot = state.floatPool[idx];
  // Separação determinística horizontal/vertical leve para golpes simultâneos não empilharem
  const lane = ((staggerSeed % 5) + 5) % 5;
  const offsetX = (lane - 2) * 7;
  const offsetY = (lane % 2) * 6;
  slot.active = true;
  slot.x = clamp(x + offsetX, 34, DUNGEON_ROOM_WIDTH - 34);
  slot.y = clamp(y - offsetY, 34, DUNGEON_ROOM_HEIGHT - 24);
  slot.vx = (lane - 2) * 3.5;
  slot.vy = isSkillTag ? -18 : isCrit ? -28 : -22;
  slot.text = text;
  slot.color = color;
  slot.maxLife = isSkillTag ? 1.5 : isCrit ? 1.15 : 0.92;
  slot.life = slot.maxLife;
  slot.isCrit = isCrit;
  slot.isSkillTag = isSkillTag;
}

function getSkillTagColor(kind: DungeonVfxKind): string {
  switch (kind) {
    case 'shield_bash':
      return '#93C5FD';
    case 'arrow':
      return '#86EFAC';
    case 'precise_shot':
      return '#FBBF24';
    case 'arcane_bolt':
      return '#C4B5FD';
    case 'holy_heal':
      return '#FDE68A';
    case 'holy_smite':
      return '#FCD34D';
    case 'backstab':
      return '#FDA4AF';
    default:
      return '#E2E8F0';
  }
}

/**
 * Consome um evento visual do `dungeonFeed`, disparando animações de herói/monstro,
 * VFX no pool `VfxSlot[28]` e textos flutuantes no pool `FloatTextSlot[20]`.
 */
export function consumeDungeonVisualEvent(
  state: DungeonRoomChoreographyState,
  ev: DungeonVisualEvent
): void {
  const srcHero = ev.sourceId ? state.heroSlotById.get(ev.sourceId) : undefined;
  const dstHero = ev.targetId ? state.heroSlotById.get(ev.targetId) : undefined;
  const srcMon = ev.sourceId ? state.monsterSlotById.get(ev.sourceId) : undefined;
  const dstMon = ev.targetId ? state.monsterSlotById.get(ev.targetId) : undefined;

  const isChaosDivine =
    ev.vfxKind === 'divine_ambush' ||
    ev.vfxKind === 'divine_fury' ||
    ev.vfxKind === 'divine_chaos';
  const isHelpDivine =
    ev.vfxKind === 'divine_heal' ||
    ev.vfxKind === 'divine_valor' ||
    ev.vfxKind === 'divine_refuge' ||
    ev.vfxKind === 'divine_curse' ||
    ev.vfxKind === 'divine_help';

  const defaultX = isChaosDivine
    ? DUNGEON_ROOM_WIDTH * 0.72
    : isHelpDivine
      ? DUNGEON_ROOM_WIDTH * 0.32
      : CENTER_PROP_X;
  const defaultY = 134;

  const srcPos = ev.sourceId ? state.posLookup.get(ev.sourceId) : undefined;
  const dstPos = ev.targetId ? state.posLookup.get(ev.targetId) : undefined;

  const x1 = srcPos ? srcPos.x : dstPos ? dstPos.x : defaultX;
  const y1 = srcPos ? srcPos.y - 18 : dstPos ? dstPos.y - 18 : defaultY;
  const x2 = dstPos ? dstPos.x : srcPos ? srcPos.x : defaultX;
  const y2 = dstPos ? dstPos.y - 18 : srcPos ? srcPos.y - 18 : defaultY;

  // Dispara animações nas entidades reais da sala
  if (srcHero) {
    srcHero.attackDuration = ev.vfxKind === 'holy_heal' ? 0.42 : 0.36;
    srcHero.attackTimer = srcHero.attackDuration;
    if (dstPos) {
      srcHero.facing = dstPos.x >= srcHero.x ? 1 : -1;
    }
    if (ev.vfxKind === 'backstab' && dstPos) {
      srcHero.dashDuration = 0.28;
      srcHero.dashTimer = 0.28;
      srcHero.dashFromX = srcHero.x;
      srcHero.dashFromY = srcHero.y;
      srcHero.dashToX = clamp(dstPos.x - 18, FLOOR_MIN_X, FLOOR_MAX_X);
      srcHero.dashToY = clamp(dstPos.y + 4, FLOOR_MIN_Y, FLOOR_MAX_Y);
    }
  }
  if (srcMon) {
    srcMon.attackTimer = 0.28;
  }
  if (dstMon && ev.floatText !== 'Desviou!' && ev.floatText !== 'Bloqueou!' && ev.floatText !== 'Errou') {
    dstMon.hitTimer = 0.24;
  }
  if (
    dstHero &&
    (ev.vfxKind === 'monster_hit' ||
      ev.vfxKind === 'monster_web' ||
      ev.vfxKind === 'monster_fire' ||
      ev.vfxKind === 'monster_shadow' ||
      ev.vfxKind === 'monster_acid' ||
      ev.vfxKind === 'monster_cleave' ||
      ev.vfxKind === 'monster_explode') &&
    ev.floatText !== 'Desviou!' &&
    ev.floatText !== 'Bloqueou!' &&
    ev.floatText !== 'Errou'
  ) {
    dstHero.hitTimer = 0.22;
  }

  // 1. Dispara VFX principal
  spawnDungeonVfx(state, ev.vfxKind, x1, y1, x2, y2, Boolean(ev.isCrit), ev.seq);

  // 1b. Autocura sagrada do Paladino ao acertar Golpe Sagrado
  if (ev.selfHealAmount && ev.selfHealAmount > 0 && srcHero) {
    spawnDungeonVfx(state, 'holy_heal', srcHero.x, srcHero.y - 16, srcHero.x, srcHero.y - 16, false, ev.seq + 3);
    spawnDungeonFloatText(
      state,
      srcHero.x,
      srcHero.y - 44,
      `+${ev.selfHealAmount}`,
      '#4ADE80',
      false,
      false,
      ev.seq + 1
    );
  }

  // 2. Nome curto da habilidade acionada acima do lançador/alvo
  if (ev.skillLabel) {
    const tagX = srcPos ? srcPos.x : x2;
    const tagY = (srcPos ? srcPos.y : y2 + 18) - 54;
    spawnDungeonFloatText(
      state,
      tagX,
      tagY,
      ev.skillLabel,
      getSkillTagColor(ev.vfxKind),
      false,
      true,
      ev.seq + 2
    );
  }

  // 3. Texto flutuante rico de dano / cura / esquiva / bloqueio / veneno / poder divino
  if (ev.floatText) {
    const anchorX = dstPos ? dstPos.x : srcPos ? srcPos.x : defaultX;
    const anchorY = (dstPos ? dstPos.y : srcPos ? srcPos.y : defaultY) - 40;
    spawnDungeonFloatText(
      state,
      anchorX,
      anchorY,
      ev.floatText,
      ev.floatColor ?? '#F8FAFC',
      Boolean(ev.isCrit),
      false,
      ev.seq
    );
  }
}

/**
 * Avança e desenha todos os VFX ativos no pool fixo `VfxSlot[28]`.
 * Zero `ctx.filter`, zero `shadowBlur`, zero alocações no `rAF`.
 */
export function stepAndDrawDungeonVfx(
  ctx: CanvasRenderingContext2D,
  state: DungeonRoomChoreographyState,
  dtRaw: number
): void {
  const dt = clamp(dtRaw, 0.001, 0.05);
  const pool = state.vfxPool;

  for (let i = 0; i < pool.length; i++) {
    const v = pool[i];
    if (!v.active) continue;
    v.life -= dt;
    if (v.life <= 0) {
      v.active = false;
      continue;
    }

    const p = 1 - v.life / Math.max(0.05, v.maxLife);
    const fade = 1 - p;

    ctx.save();

    switch (v.kind) {
      case 'shield_bash': {
        // Onda de provocação azul-dourada no Cavaleiro + impacto de escudo no alvo
        ctx.strokeStyle = `rgba(96, 165, 250, ${(fade * 0.85).toFixed(3)})`;
        ctx.lineWidth = 2.6 * fade + 0.8;
        ctx.beginPath();
        ctx.ellipse(v.x1, v.y1 + 14, 14 + p * 26, 6 + p * 11, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = `rgba(253, 224, 71, ${(fade * 0.92).toFixed(3)})`;
        ctx.lineWidth = 3.2 * fade + 1;
        ctx.beginPath();
        ctx.arc(v.x2 - 4, v.y2, 10 + p * 14, -Math.PI * 0.45, Math.PI * 0.45);
        ctx.stroke();

        ctx.fillStyle = `rgba(224, 242, 254, ${(fade * 0.65).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(v.x2, v.y2, 5 + p * 7, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'arrow': {
        // Projétil flecha veloz com rastro curto e faísca na chegada
        const travel = Math.min(1, p * 1.45);
        const cx = v.x1 + (v.x2 - v.x1) * travel;
        const cy = v.y1 + (v.y2 - v.y1) * travel - Math.sin(travel * Math.PI) * 8;
        const tailT = Math.max(0, travel - 0.28);
        const tx = v.x1 + (v.x2 - v.x1) * tailT;
        const ty = v.y1 + (v.y2 - v.y1) * tailT - Math.sin(tailT * Math.PI) * 8;

        if (travel < 1) {
          ctx.strokeStyle = `rgba(226, 232, 240, ${(0.45 * fade).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(cx, cy);
          ctx.stroke();

          const angle = Math.atan2(cy - ty, cx - tx);
          ctx.translate(cx, cy);
          ctx.rotate(angle);
          ctx.strokeStyle = '#D4A359';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(-9, 0);
          ctx.lineTo(5, 0);
          ctx.stroke();
          ctx.fillStyle = '#F8FAFC';
          ctx.beginPath();
          ctx.moveTo(7, 0);
          ctx.lineTo(2, -3);
          ctx.lineTo(2, 3);
          ctx.closePath();
          ctx.fill();
        } else {
          // Faísca no impacto
          const impFade = 1 - (p - 0.68) / 0.32;
          ctx.strokeStyle = `rgba(253, 224, 71, ${clamp(impFade, 0, 1).toFixed(3)})`;
          ctx.lineWidth = 1.8;
          const r = 4 + (1 - clamp(impFade, 0, 1)) * 12;
          ctx.beginPath();
          ctx.moveTo(v.x2 - r, v.y2 - r * 0.5);
          ctx.lineTo(v.x2 + r, v.y2 + r * 0.5);
          ctx.moveTo(v.x2 - r * 0.5, v.y2 + r);
          ctx.lineTo(v.x2 + r * 0.5, v.y2 - r);
          ctx.stroke();
        }
        break;
      }

      case 'precise_shot': {
        // Tiro Preciso (Arqueiro): flecha dourado-âmbar com brilho, rastro energético e mira no impacto
        const travel = Math.min(1, p * 1.45);
        const cx = v.x1 + (v.x2 - v.x1) * travel;
        const cy = v.y1 + (v.y2 - v.y1) * travel - Math.sin(travel * Math.PI) * 5;
        const tailT = Math.max(0, travel - 0.36);
        const tx = v.x1 + (v.x2 - v.x1) * tailT;
        const ty = v.y1 + (v.y2 - v.y1) * tailT - Math.sin(tailT * Math.PI) * 5;

        if (travel < 1) {
          // Halo externo dourado no rastro
          ctx.strokeStyle = `rgba(251, 191, 36, ${(0.42 * fade).toFixed(3)})`;
          ctx.lineWidth = 4.2;
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(cx, cy);
          ctx.stroke();

          // Núcleo claro do rastro
          ctx.strokeStyle = `rgba(254, 249, 195, ${(0.88 * fade).toFixed(3)})`;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(cx, cy);
          ctx.stroke();

          const angle = Math.atan2(cy - ty, cx - tx);
          ctx.translate(cx, cy);
          ctx.rotate(angle);
          ctx.strokeStyle = '#F59E0B';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(-11, 0);
          ctx.lineTo(6, 0);
          ctx.stroke();
          // Penas âmbar
          ctx.strokeStyle = '#FDE68A';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(-11, 0);
          ctx.lineTo(-14, -3);
          ctx.moveTo(-11, 0);
          ctx.lineTo(-14, 3);
          ctx.stroke();
          // Ponta brilhante
          ctx.fillStyle = '#FEF08A';
          ctx.beginPath();
          ctx.moveTo(9, 0);
          ctx.lineTo(2, -3.5);
          ctx.lineTo(2, 3.5);
          ctx.closePath();
          ctx.fill();
        } else {
          // Estouro dourado em cruz (mira precisa no impacto)
          const impFade = clamp(1 - (p - 0.68) / 0.32, 0, 1);
          const r = 6 + (1 - impFade) * 14;
          ctx.strokeStyle = `rgba(251, 191, 36, ${impFade.toFixed(3)})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(v.x2, v.y2, r * 0.65, 0, Math.PI * 2);
          ctx.moveTo(v.x2 - r, v.y2);
          ctx.lineTo(v.x2 + r, v.y2);
          ctx.moveTo(v.x2, v.y2 - r);
          ctx.lineTo(v.x2, v.y2 + r);
          ctx.stroke();
          ctx.fillStyle = `rgba(254, 249, 195, ${(impFade * 0.85).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(v.x2, v.y2, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      case 'arcane_bolt': {
        // Esfera arcana com trilha + anel rúnico expansivo no impacto
        const travel = Math.min(1, p * 1.45);
        const cx = v.x1 + (v.x2 - v.x1) * travel;
        const cy = v.y1 + (v.y2 - v.y1) * travel;

        if (travel < 1) {
          for (let s = 1; s <= 3; s++) {
            const st = Math.max(0, travel - s * 0.08);
            const sx = v.x1 + (v.x2 - v.x1) * st;
            const sy = v.y1 + (v.y2 - v.y1) * st;
            ctx.fillStyle = `rgba(167, 139, 250, ${(0.55 - s * 0.14).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(sx, sy, 5.2 - s * 1.1, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.fillStyle = '#38BDF8';
          ctx.beginPath();
          ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#F0F9FF';
          ctx.beginPath();
          ctx.arc(cx, cy, 2.6, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const impP = clamp((p - 0.65) / 0.35, 0, 1);
          const impFade = 1 - impP;
          ctx.strokeStyle = `rgba(139, 92, 246, ${(impFade * 0.9).toFixed(3)})`;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(v.x2, v.y2, 8 + impP * 18, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = `rgba(56, 189, 248, ${(impFade * 0.85).toFixed(3)})`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(v.x2, v.y2, 4 + impP * 11, 0, Math.PI * 2);
          ctx.stroke();
        }
        break;
      }

      case 'holy_heal': {
        // Feixe dourado ascendente + halo + 4 cintilações no aliado curado
        ctx.fillStyle = `rgba(253, 224, 71, ${(fade * 0.28).toFixed(3)})`;
        ctx.fillRect(v.x2 - 11, v.y2 - 24 - p * 12, 22, 40);

        ctx.strokeStyle = `rgba(74, 222, 128, ${(fade * 0.85).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(v.x2, v.y2 + 16, 12 + p * 12, 5 + p * 4, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = `rgba(254, 249, 195, ${(fade * 0.95).toFixed(3)})`;
        ctx.lineWidth = 1.5;
        for (let k = 0; k < 4; k++) {
          const sx = v.x2 + ((k % 2 === 0 ? -1 : 1) * (5 + k * 2.5));
          const sy = v.y2 + 8 - p * 34 - k * 5;
          ctx.beginPath();
          ctx.moveTo(sx - 2.5, sy);
          ctx.lineTo(sx + 2.5, sy);
          ctx.moveTo(sx, sy - 2.5);
          ctx.lineTo(sx, sy + 2.5);
          ctx.stroke();
        }
        break;
      }

      case 'holy_smite': {
        // Corte radiante dourado no alvo + aura sagrada no Paladino
        ctx.strokeStyle = `rgba(251, 191, 36, ${(fade * 0.72).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(v.x1, v.y1 + 15, 13 + p * 10, 5 + p * 4, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = `rgba(254, 240, 138, ${(fade * 0.95).toFixed(3)})`;
        ctx.lineWidth = v.isCrit ? 4.2 : 3;
        ctx.beginPath();
        ctx.arc(v.x2 - 6, v.y2, 15 + p * 8, -Math.PI * 0.42, Math.PI * 0.38);
        ctx.stroke();

        ctx.strokeStyle = `rgba(245, 158, 11, ${(fade * 0.9).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(v.x2 - 12, v.y2 - 14);
        ctx.lineTo(v.x2 + 12, v.y2 + 14);
        ctx.stroke();
        break;
      }

      case 'backstab': {
        // Rastro sombrio do Ladrão + corte crítico em X no alvo
        ctx.strokeStyle = `rgba(100, 116, 139, ${(fade * 0.65).toFixed(3)})`;
        ctx.lineWidth = 4 * fade + 1;
        ctx.beginPath();
        ctx.moveTo(v.x1, v.y1);
        ctx.lineTo(v.x2, v.y2);
        ctx.stroke();

        const r = 10 + p * 7;
        ctx.strokeStyle = v.isCrit
          ? `rgba(253, 224, 71, ${(fade * 0.98).toFixed(3)})`
          : `rgba(244, 63, 94, ${(fade * 0.95).toFixed(3)})`;
        ctx.lineWidth = v.isCrit ? 3.2 : 2.4;
        ctx.beginPath();
        ctx.moveTo(v.x2 - r, v.y2 - r);
        ctx.lineTo(v.x2 + r, v.y2 + r);
        ctx.moveTo(v.x2 + r, v.y2 - r);
        ctx.lineTo(v.x2 - r, v.y2 + r);
        ctx.stroke();
        break;
      }

      case 'slash': {
        // Corte físico limpo
        ctx.strokeStyle = v.isCrit
          ? `rgba(253, 224, 71, ${(fade * 0.95).toFixed(3)})`
          : `rgba(241, 245, 249, ${(fade * 0.88).toFixed(3)})`;
        ctx.lineWidth = v.isCrit ? 3.4 : 2.3;
        ctx.beginPath();
        ctx.arc(v.x2 - 8, v.y2, 13 + p * 6, -Math.PI * 0.38, Math.PI * 0.36);
        ctx.stroke();
        break;
      }

      case 'monster_web': {
        const travel = Math.min(1, p * 1.45);
        const cx = v.x1 + (v.x2 - v.x1) * travel;
        const cy = v.y1 + (v.y2 - v.y1) * travel;
        ctx.strokeStyle = `rgba(226, 232, 240, ${(fade * 0.82).toFixed(3)})`;
        ctx.lineWidth = 1.6;
        if (travel < 1) {
          ctx.beginPath();
          ctx.moveTo(v.x1, v.y1);
          ctx.lineTo(cx, cy);
          ctx.stroke();
          ctx.fillStyle = '#E2E8F0';
          ctx.beginPath();
          ctx.arc(cx, cy, 3.8, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const r = 8 + p * 10;
          ctx.beginPath();
          ctx.arc(v.x2, v.y2, r, 0, Math.PI * 2);
          ctx.moveTo(v.x2 - r, v.y2);
          ctx.lineTo(v.x2 + r, v.y2);
          ctx.moveTo(v.x2, v.y2 - r);
          ctx.lineTo(v.x2, v.y2 + r);
          ctx.stroke();
        }
        break;
      }

      case 'monster_fire': {
        const travel = Math.min(1, p * 1.4);
        const cx = v.x1 + (v.x2 - v.x1) * travel;
        const cy = v.y1 + (v.y2 - v.y1) * travel;
        if (travel < 1) {
          ctx.fillStyle = `rgba(249, 115, 22, ${(fade * 0.9).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(cx, cy, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FEF08A';
          ctx.beginPath();
          ctx.arc(cx, cy, 3, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = `rgba(234, 88, 12, ${(fade * 0.55).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(v.x2, v.y2, 8 + p * 14, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = `rgba(253, 224, 71, ${(fade * 0.9).toFixed(3)})`;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        break;
      }

      case 'monster_shadow': {
        const travel = Math.min(1, p * 1.35);
        const cx = v.x1 + (v.x2 - v.x1) * travel;
        const cy = v.y1 + (v.y2 - v.y1) * travel;
        ctx.strokeStyle = `rgba(94, 234, 212, ${(fade * 0.65).toFixed(3)})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(v.x1, v.y1);
        ctx.lineTo(cx, cy);
        ctx.stroke();
        ctx.strokeStyle = `rgba(139, 92, 246, ${(fade * 0.8).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(v.x2, v.y2, 7 + p * 12, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }

      case 'monster_acid': {
        const travel = Math.min(1, p * 1.4);
        const cx = v.x1 + (v.x2 - v.x1) * travel;
        const cy = v.y1 + (v.y2 - v.y1) * travel - Math.sin(travel * Math.PI) * 12;
        if (travel < 1) {
          ctx.fillStyle = `rgba(132, 204, 22, ${(fade * 0.92).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(cx, cy, 4.6, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = `rgba(132, 204, 22, ${(fade * 0.62).toFixed(3)})`;
          for (let b = 0; b < 4; b++) {
            const ang = b * (Math.PI * 0.5) + 0.4;
            ctx.beginPath();
            ctx.arc(
              v.x2 + Math.cos(ang) * (5 + p * 11),
              v.y2 + Math.sin(ang) * (4 + p * 8),
              3.2 * fade + 1,
              0,
              Math.PI * 2
            );
            ctx.fill();
          }
        }
        break;
      }

      case 'monster_cleave': {
        // Onda ampla de varredura de Boss / aoe_cleave
        ctx.strokeStyle = `rgba(239, 68, 68, ${(fade * 0.92).toFixed(3)})`;
        ctx.lineWidth = 4.2 * fade + 1.2;
        ctx.beginPath();
        ctx.arc(v.x1 - 12, v.y1, 18 + p * 46, Math.PI * 0.62, Math.PI * 1.38);
        ctx.stroke();

        ctx.strokeStyle = `rgba(251, 146, 60, ${(fade * 0.8).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(v.x1 - 12, v.y1, 10 + p * 34, Math.PI * 0.68, Math.PI * 1.32);
        ctx.stroke();
        break;
      }

      case 'monster_summon': {
        // Pulso rúnico violeta de invocação
        ctx.strokeStyle = `rgba(192, 132, 252, ${(fade * 0.92).toFixed(3)})`;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.ellipse(v.x1, v.y1 + 14, 14 + p * 26, 6 + p * 11, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = `rgba(168, 85, 247, ${(fade * 0.3).toFixed(3)})`;
        ctx.fillRect(v.x1 - 12, v.y1 - 24 - p * 14, 24, 38);
        break;
      }

      case 'monster_explode': {
        // Explosão ao morrer (Magmin etc.)
        ctx.fillStyle = `rgba(249, 115, 22, ${(fade * 0.45).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(v.x1, v.y1, 10 + p * 30, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = `rgba(253, 224, 71, ${(fade * 0.95).toFixed(3)})`;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(v.x1, v.y1, 12 + p * 34, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = `rgba(254, 240, 138, ${(fade * 0.9).toFixed(3)})`;
        for (let s = 0; s < 6; s++) {
          const ang = (s / 6) * Math.PI * 2;
          const dist = 8 + p * 32;
          ctx.beginPath();
          ctx.arc(v.x1 + Math.cos(ang) * dist, v.y1 + Math.sin(ang) * dist, 2.6 * fade + 0.6, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      case 'monster_hit': {
        // Garrada vermelha no herói
        ctx.strokeStyle = `rgba(248, 113, 113, ${(fade * 0.92).toFixed(3)})`;
        ctx.lineWidth = 2.2;
        for (let k = -1; k <= 1; k++) {
          ctx.beginPath();
          ctx.moveTo(v.x2 + 9, v.y2 - 9 + k * 5);
          ctx.lineTo(v.x2 - 9, v.y2 + 9 + k * 5);
          ctx.stroke();
        }
        break;
      }

      case 'divine_heal':
      case 'divine_valor':
      case 'divine_refuge':
      case 'divine_ambush':
      case 'divine_curse':
      case 'divine_fury':
      case 'divine_help':
      case 'divine_chaos': {
        const isChaos =
          v.kind === 'divine_ambush' ||
          v.kind === 'divine_curse' ||
          v.kind === 'divine_fury' ||
          v.kind === 'divine_chaos';
        const rgb =
          v.kind === 'divine_heal' || v.kind === 'divine_help'
            ? '74, 222, 128'
            : v.kind === 'divine_valor'
              ? '251, 191, 36'
              : v.kind === 'divine_refuge'
                ? '251, 146, 60'
                : v.kind === 'divine_ambush'
                  ? '129, 140, 248'
                  : v.kind === 'divine_curse'
                    ? '192, 132, 252'
                    : '239, 68, 68';
        const fxX =
          v.kind === 'divine_ambush' || v.kind === 'divine_fury'
            ? DUNGEON_ROOM_WIDTH * 0.72
            : DUNGEON_ROOM_WIDTH * 0.3;
        const fxY = 136;

        // Coluna divina vertical + duplo anel de choque
        ctx.fillStyle = `rgba(${rgb}, ${(fade * 0.2).toFixed(3)})`;
        ctx.fillRect(fxX - 36 - p * 18, WALL_Y, 72 + p * 36, DUNGEON_ROOM_HEIGHT - WALL_Y);

        ctx.strokeStyle = `rgba(${rgb}, ${(fade * 0.85).toFixed(3)})`;
        ctx.lineWidth = 3.2 * fade + 1;
        ctx.beginPath();
        ctx.arc(fxX, fxY, 16 + p * 74, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = isChaos
          ? `rgba(254, 202, 202, ${(fade * 0.7).toFixed(3)})`
          : `rgba(254, 249, 195, ${(fade * 0.75).toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(fxX, fxY + 18, 22 + p * 54, 9 + p * 20, 0, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }

      case 'room_event':
      default: {
        ctx.strokeStyle = `rgba(253, 224, 71, ${(fade * 0.75).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(v.x2, v.y2 + 10, 14 + p * 22, 6 + p * 10, 0, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
    }

    ctx.restore();
  }
}

/**
 * Avança e renderiza o pool fixo de 20 textos flutuantes (`FloatTextSlot[20]`).
 * Zero alocações, zero `shadowBlur`.
 */
export function stepAndDrawDungeonFloatTexts(
  ctx: CanvasRenderingContext2D,
  state: DungeonRoomChoreographyState,
  dtRaw: number
): void {
  const dt = clamp(dtRaw, 0.001, 0.05);
  const pool = state.floatPool;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let i = 0; i < pool.length; i++) {
    const slot = pool[i];
    if (!slot.active) continue;
    slot.life -= dt;
    if (slot.life <= 0) {
      slot.active = false;
      continue;
    }

    slot.x += slot.vx * dt;
    slot.y += slot.vy * dt;
    // Desacelera suavemente perto do fim
    slot.vy *= 0.97;

    const alpha = clamp(slot.life / Math.max(0.1, slot.maxLife * 0.42), 0, 1);
    ctx.globalAlpha = alpha;
    ctx.font = slot.isCrit
      ? 'bold 12px "Plus Jakarta Sans", sans-serif'
      : slot.isSkillTag
        ? '700 9px "Plus Jakarta Sans", sans-serif'
        : 'bold 10px "Plus Jakarta Sans", sans-serif';

    ctx.fillStyle = '#140E0A';
    ctx.fillText(slot.text, slot.x + 1, slot.y + 1);
    ctx.fillStyle = slot.color;
    ctx.fillText(slot.text, slot.x, slot.y);
  }

  ctx.globalAlpha = 1;
  ctx.restore();
}
