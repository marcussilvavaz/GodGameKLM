import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Compass,
  Flame,
  Heart,
  Shield,
  Skull,
  Sparkles,
  Swords,
  X,
  Zap,
} from 'lucide-react';
import type {
  ActiveDungeonRun,
  Agent,
  DungeonRoomKind,
  DungeonRunPhase,
  GuildClass,
  WorldState,
} from '../types/world';
import {
  castDungeonDivinePower,
  DUNGEON_DIVINE_POWER_CATALOG,
  DUNGEON_ROOM_HEIGHT,
  DUNGEON_ROOM_WIDTH,
  DUNGEON_THEME_CATALOG,
  getDungeonHighestVisitedFloor,
  getDungeonPowerCooldownRemainingMs,
  getDungeonShortcutStartFloor,
  resolveWatchedDungeonRun,
  type DungeonDivinePowerId,
  type DungeonDivinePowerResult,
} from '../simulation/dungeons';
import {
  forEachDungeonVisualEventSince,
  getDungeonFeedLogs,
  getLatestDungeonFeedSeq,
  registerWatchedDungeonRun,
  unregisterWatchedDungeonRun,
  type DungeonLogCategory,
} from '../simulation/dungeonFeed';
import { MONSTER_CATALOG } from '../simulation/monsterCatalog';
import {
  drawRoomMonsterRigOrSlime,
  getDungeonMonsterVisualSprite,
} from '../render/drawMonsters';
import {
  buildDungeonBackdropCacheKey,
  drawDungeonLiveRoomLayer,
  drawDungeonMinimap,
  renderDungeonRoomBackdropOffscreen,
} from '../render/dungeonRoomRenderer';
import {
  consumeDungeonVisualEvent,
  createDungeonRoomChoreographyState,
  resetDungeonRoomChoreographyState,
  stepAndDrawDungeonFloatTexts,
  stepAndDrawDungeonVfx,
  stepDungeonRoomChoreography,
  type HeroVisualSlot,
} from '../render/dungeonChoreography';
import { computeAgentMotion } from '../render/paperDoll';
import { drawVillagerRig } from '../render/villagerRig';

export interface DungeonWatchModalProps {
  isOpen: boolean;
  runId: string | null;
  world: WorldState | null;
  onClose: () => void;
  onPowerCast?: (result: DungeonDivinePowerResult) => void;
}

const INK = '#3b2f24';

const PHASE_LABEL: Record<DungeonRunPhase, string> = {
  entering: 'Avançando',
  combat: 'Combate',
  rest_choice: 'Descanso',
  extracting: 'Extraindo',
};

const ROOM_KIND_LABEL: Record<DungeonRoomKind, string> = {
  combat: 'Câmara de Combate',
  altar: 'Altar Antigo',
  chest: 'Câmara do Baú',
  fountain: 'Fonte Subterrânea',
  trap: 'Corredor de Armadilhas',
  elite: 'Guardião Elite',
  boss: 'Câmara do Chefe',
  rest: 'Santuário (Marco 5/10/15)',
};

const CLASS_ACCENT: Record<GuildClass, { body: string; trim: string; tag: string }> = {
  Cavaleiro: { body: '#4A6FA5', trim: '#CBD5E1', tag: 'CAV' },
  Arqueiro: { body: '#4B7F52', trim: '#D4A359', tag: 'ARQ' },
  Mago: { body: '#6D4C9A', trim: '#E5B94E', tag: 'MAG' },
  Clérigo: { body: '#C69436', trim: '#FEF3C7', tag: 'CLE' },
  Paladino: { body: '#B4532A', trim: '#FDE68A', tag: 'PAL' },
  Ladrão: { body: '#4B5563', trim: '#A3A3A3', tag: 'LAD' },
};

const HELP_POWER_IDS: DungeonDivinePowerId[] = [
  'healing_light',
  'valor_blessing',
  'refuge_flame',
];

const CHAOS_POWER_IDS: DungeonDivinePowerId[] = [
  'shadow_ambush',
  'trap_curse',
  'guardian_fury',
];

function drawRoomHero(
  ctx: CanvasRenderingContext2D,
  slot: HeroVisualSlot,
  tSec: number
): void {
  const agent = slot.agent;
  if (!agent) return;
  const proxy = slot.proxy;
  const cls: GuildClass = agent.guildClass ?? 'Cavaleiro';
  const style = CLASS_ACCENT[cls] ?? CLASS_ACCENT.Cavaleiro;
  const isDown = Boolean(agent.unconscious);
  const attacking = !isDown && slot.attackTimer > 0;
  const attackProg = attacking
    ? Math.max(0, Math.min(1, 1 - slot.attackTimer / Math.max(0.08, slot.attackDuration)))
    : 0;
  const lungeX = attacking ? Math.sin(attackProg * Math.PI) * 7 * slot.facing : 0;
  const hitRecoilX = !isDown && slot.hitTimer > 0 ? -Math.sin((slot.hitTimer / 0.22) * Math.PI) * 4 * slot.facing : 0;
  const isMoving = !isDown && Math.hypot(slot.vx, slot.vy) > 4;
  const bobY = isDown
    ? 0
    : isMoving
      ? Math.abs(Math.sin(slot.walkPhase)) * 2.8
      : Math.abs(Math.sin(tSec * 3.2 + slot.walkPhase * 0.25)) * 1.1;

  ctx.save();
  ctx.translate(slot.x + lungeX + hitRecoilX, slot.y);

  // Sombra aterrada
  ctx.fillStyle = 'rgba(18, 14, 12, 0.36)';
  ctx.beginPath();
  ctx.ellipse(0, 3, isDown ? 15 : 11, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Rastro translúcido curto durante o dash de Ataque Furtivo do Ladrão
  if (!isDown && slot.dashTimer > 0) {
    ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.beginPath();
    ctx.ellipse(-slot.facing * 10, -14, 7, 13, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  if (isDown) {
    ctx.rotate(-Math.PI * 0.45);
    ctx.translate(0, -4);
  } else {
    ctx.translate(0, -bobY);
    // Orientação real do herói (esquerda/direita) com squash sutil ao receber golpe
    const hitSquashX = slot.hitTimer > 0 ? 1 + slot.hitTimer * 0.45 : 1;
    const hitSquashY = slot.hitTimer > 0 ? 1 - slot.hitTimer * 0.35 : 1;
    ctx.scale(slot.facing * hitSquashX, hitSquashY);
  }

  const motion = computeAgentMotion(proxy, tSec);
  const heroExpr = isDown ? 'tired' : attacking ? 'focused' : 'happy';
  const drewRig = drawVillagerRig(ctx, {
    bodyH: 48,
    stridePhase: slot.walkPhase,
    speedRatio: isMoving ? 0.85 : 0,
    workSwing: attacking ? Math.sin(attackProg * Math.PI) : 0,
    animTime: tSec,
    tunicColor: style.body,
    facing: 1,
    agent: proxy,
    season: 'Primavera',
    effectiveItem: proxy.heldItem,
    motion,
    expression: heroExpr,
    hitFlashAlpha: !isDown && slot.hitTimer > 0 ? Math.min(0.6, slot.hitTimer * 2.2) : 0,
  });
  if (!drewRig) {
    ctx.fillStyle = style.body;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-8, -22, 16, 20, 5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = style.trim;
    ctx.fillRect(-7, -14, 14, 3);

    ctx.fillStyle = agent.appearance?.skinTone || '#F2C9A0';
    ctx.beginPath();
    ctx.arc(0, -27, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = agent.appearance?.hairColor || '#4A3321';
    ctx.beginPath();
    ctx.arc(0, -29, 6.2, Math.PI, Math.PI * 2);
    ctx.fill();
  }

  // Flash de impacto limpo sem ctx.filter/shadowBlur
  if (!isDown && slot.hitTimer > 0) {
    ctx.fillStyle = `rgba(254, 202, 202, ${Math.min(0.42, slot.hitTimer * 1.9).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(0, -18, 9, 15, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  // Barra de HP + Cooldown de skill (sempre alinhada corretamente, fora do flip horizontal)
  const barW = 32;
  const ratio = Math.max(0, Math.min(1, agent.hp / Math.max(1, agent.maxHp)));
  ctx.fillStyle = 'rgba(20, 16, 12, 0.85)';
  ctx.beginPath();
  ctx.roundRect(-barW * 0.5 - 1, -47, barW + 2, 6, 2);
  ctx.fill();

  ctx.fillStyle = isDown
    ? '#DC2626'
    : ratio >= 0.5
      ? '#4CAF50'
      : ratio >= 0.25
        ? '#F59E0B'
        : '#EF4444';
  if (ratio > 0) {
    ctx.beginPath();
    ctx.roundRect(-barW * 0.5, -46, barW * ratio, 4, 1.5);
    ctx.fill();
  }

  const cd = agent.classSkillCooldown ?? 0;
  if (cd > 0 && !isDown) {
    const cdRatio = Math.max(0, Math.min(1, cd / 12));
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(-barW * 0.5, -40, barW * (1 - cdRatio), 1.8);
  }

  ctx.font = 'bold 9.5px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = isDown ? '#FCA5A5' : '#FAF5E8';
  const shortName = agent.name.split(' ')[0].slice(0, 9);
  ctx.fillText(isDown ? `${shortName} (KO)` : shortName, 0, 6);

  ctx.restore();
}

function getLogRowStyle(category: DungeonLogCategory): {
  textClass: string;
  iconClass: string;
  bgClass: string;
} {
  switch (category) {
    case 'crit':
      return {
        textClass: 'text-[#8C3D0A] font-semibold',
        iconClass: 'text-[#D97706]',
        bgClass: 'bg-[#FEF3C7]/65',
      };
    case 'skill':
      return {
        textClass: 'text-[#1D4E7A] font-medium',
        iconClass: 'text-[#0284C7]',
        bgClass: 'bg-[#E0F2FE]/55',
      };
    case 'heal':
      return {
        textClass: 'text-[#1F5E34] font-medium',
        iconClass: 'text-[#16A34A]',
        bgClass: 'bg-[#DCFCE7]/55',
      };
    case 'defense':
      return {
        textClass: 'text-[#475569]',
        iconClass: 'text-[#64748B]',
        bgClass: 'bg-transparent',
      };
    case 'monster':
      return {
        textClass: 'text-[#8B2318] font-medium',
        iconClass: 'text-[#DC2626]',
        bgClass: 'bg-[#FEE2E2]/50',
      };
    case 'divine':
      return {
        textClass: 'text-[#6B21A8] font-semibold',
        iconClass: 'text-[#9333EA]',
        bgClass: 'bg-[#F3E8FF]/65',
      };
    case 'room':
      return {
        textClass: 'text-[#5C452C] font-semibold',
        iconClass: 'text-[#A16207]',
        bgClass: 'bg-[#EFE5CE]/75',
      };
    case 'hit':
    default:
      return {
        textClass: 'text-[#3B2F24]',
        iconClass: 'text-[#7A6856]',
        bgClass: 'bg-transparent',
      };
  }
}

function renderLogCategoryIcon(category: DungeonLogCategory) {
  switch (category) {
    case 'crit':
      return <Flame className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case 'skill':
      return <Zap className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case 'heal':
      return <Heart className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case 'defense':
      return <Shield className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case 'monster':
      return <Skull className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case 'divine':
      return <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case 'room':
      return <Compass className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case 'hit':
    default:
      return <Swords className="h-3 w-3 shrink-0" aria-hidden="true" />;
  }
}

export function DungeonWatchModal({
  isOpen,
  runId,
  world,
  onClose,
  onPowerCast,
}: DungeonWatchModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const renderOnceRef = useRef<(() => void) | null>(null);
  const backdropKeyRef = useRef<string>('');
  const logContainerRef = useRef<HTMLDivElement | null>(null);
  const lastLogSeqRef = useRef<number>(0);

  // Cache O(1) de agentes resolvidos a 4 Hz (zero .find/.filter em world.agents no rAF)
  const agentMapRef = useRef<Map<string, Agent>>(new Map());
  // Estado pré-alocado de coreografia na sala + pool VfxSlot[28] + pool FloatTextSlot[20] (zero GC no rAF)
  const choreographyRef = useRef(createDungeonRoomChoreographyState());
  const lastVisualSeqRef = useRef(0);
  const lastFrameMsRef = useRef(0);

  const [, setHudTick] = useState(0);
  const [feedback, setFeedback] = useState<{ text: string; ok: boolean } | null>(null);
  const [divineOpen, setDivineOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'registro' | 'poderes' | 'saque'>('registro');
  const displaySizeRef = useRef<{ width: number; height: number }>({
    width: DUNGEON_ROOM_WIDTH,
    height: DUNGEON_ROOM_HEIGHT,
  });

  const run: ActiveDungeonRun | null = isOpen ? resolveWatchedDungeonRun(world, runId) : null;

  // Registra/desregistra run observada no barramento transitório (`dungeonFeed`)
  useEffect(() => {
    if (!isOpen || !runId) return;
    registerWatchedDungeonRun(runId);
    const activeRun = resolveWatchedDungeonRun(world, runId);
    lastVisualSeqRef.current = getLatestDungeonFeedSeq(activeRun);
    return () => {
      unregisterWatchedDungeonRun(runId);
    };
  }, [isOpen, runId, world]);

  // Fechar com Escape (capture + stopPropagation para não desselecionar o mapa atrás)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  // Limpa estado efêmero e canvas offscreen ao trocar de expedição ou fechar
  useEffect(() => {
    resetDungeonRoomChoreographyState(choreographyRef.current);
    lastFrameMsRef.current = 0;
    if (!isOpen) {
      setFeedback(null);
      setDivineOpen(false);
      setMobileTab('registro');
      agentMapRef.current.clear();
      lastVisualSeqRef.current = 0;
      lastLogSeqRef.current = 0;
      ctxRef.current = null;
      backdropKeyRef.current = '';
      if (offscreenRef.current) {
        offscreenRef.current.width = 0;
        offscreenRef.current.height = 0;
        offscreenRef.current = null;
      }
    }
  }, [isOpen, runId]);

  useEffect(() => {
    return () => {
      ctxRef.current = null;
      backdropKeyRef.current = '';
      if (offscreenRef.current) {
        offscreenRef.current.width = 0;
        offscreenRef.current.height = 0;
        offscreenRef.current = null;
      }
    };
  }, []);

  // Atualização leve da HUD React (~4 Hz enquanto aberto) + sincronização do Map de agentes
  useEffect(() => {
    if (!isOpen) return;
    let timer: number | null = null;
    const syncAgents = () => {
      const activeRun = resolveWatchedDungeonRun(world, runId);
      if (!activeRun) {
        if (timer !== null) {
          window.clearInterval(timer);
          timer = null;
        }
        setHudTick((v) => (v + 1) & 0x3fff);
        return;
      }
      if (world) {
        const map = agentMapRef.current;
        map.clear();
        const idSet = new Set(activeRun.memberIds);
        for (let i = 0; i < world.agents.length; i++) {
          const a = world.agents[i];
          if (idSet.has(a.id) && a.alive) {
            map.set(a.id, a);
          }
        }
      }
      setHudTick((v) => (v + 1) & 0x3fff);
    };
    syncAgents();
    if (resolveWatchedDungeonRun(world, runId)) {
      timer = window.setInterval(syncAgents, 250);
    }
    return () => {
      if (timer !== null) window.clearInterval(timer);
    };
  }, [isOpen, world, runId]);

  // Auto-scroll suave do Log de Batalha quando chegam novos eventos
  const feedLogs = getDungeonFeedLogs(run);
  const newestLogSeq = feedLogs.length > 0 ? feedLogs[feedLogs.length - 1].seq : 0;
  useEffect(() => {
    if (!isOpen || newestLogSeq === lastLogSeqRef.current) return;
    lastLogSeqRef.current = newestLogSeq;
    const el = logContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 48) {
      el.scrollTop = el.scrollHeight;
    }
  }, [isOpen, newestLogSeq]);

  // Medição real do canvas via ResizeObserver (fora do rAF) para nitidez hi-DPI
  const hasLiveRun = Boolean(run);
  const worldSpeedRef = useRef(world?.speed ?? 0);
  worldSpeedRef.current = world?.speed ?? 0;

  useEffect(() => {
    if (!isOpen || !hasLiveRun) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const updateSize = (w: number, h: number) => {
      if (w <= 0 || h <= 0) return;
      const prev = displaySizeRef.current;
      if (Math.abs(prev.width - w) < 0.5 && Math.abs(prev.height - h) < 0.5) return;
      displaySizeRef.current = { width: w, height: h };
      if (worldSpeedRef.current === 0) {
        renderOnceRef.current?.();
      }
    };
    const rect = canvas.getBoundingClientRect();
    updateSize(rect.width, rect.height);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      updateSize(entry.contentRect.width, entry.contentRect.height);
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [isOpen, hasLiveRun, runId]);

  // Loop de renderização 2.5D do mini-canvas (pausa automaticamente quando fechado, encerrado, oculto ou mundo pausado)
  const worldSpeed = world?.speed ?? 0;
  useEffect(() => {
    if (!isOpen || !world || !runId) {
      renderOnceRef.current = null;
      return;
    }
    let rafId = 0;
    let cancelled = false;

    const drawSingleFrame = (now: number) => {
      const activeRun = resolveWatchedDungeonRun(world, runId);
      const canvas = canvasRef.current;
      if (!activeRun || !canvas) {
        return false;
      }

      const measuredW = displaySizeRef.current.width;
      const cssW = measuredW > 0 ? measuredW : canvas.getBoundingClientRect().width || DUNGEON_ROOM_WIDTH;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const renderScale = Math.max(1, Math.min(cssW * dpr, 1280) / DUNGEON_ROOM_WIDTH);
      const scaleKey = Math.round(renderScale * 8);
      const quantizedScale = Math.max(1, scaleKey / 8);
      const targetW = Math.round(DUNGEON_ROOM_WIDTH * renderScale);
      const targetH = Math.round(DUNGEON_ROOM_HEIGHT * renderScale);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        ctxRef.current = null;
      }

      let ctx = ctxRef.current;
      if (!ctx) {
        ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
        }
        ctxRef.current = ctx;
      }
      if (!ctx) return false;

      const roomKind: DungeonRoomKind = activeRun.roomKind ?? 'combat';
      const nextKey = buildDungeonBackdropCacheKey(
        activeRun.theme,
        activeRun.floor,
        activeRun.roomIndex,
        activeRun.totalRooms,
        roomKind,
        scaleKey
      );
      if (!offscreenRef.current) {
        offscreenRef.current = document.createElement('canvas');
      }
      if (backdropKeyRef.current !== nextKey) {
        renderDungeonRoomBackdropOffscreen(
          offscreenRef.current,
          activeRun.theme,
          activeRun.floor,
          activeRun.roomIndex,
          activeRun.totalRooms,
          roomKind,
          quantizedScale
        );
        backdropKeyRef.current = nextKey;
      }

      ctx.save();
      ctx.setTransform(renderScale, 0, 0, renderScale, 0, 0);

      // 1. Copia fundo 2.5D cacheado hi-DPI em O(1)
      ctx.drawImage(offscreenRef.current, 0, 0, DUNGEON_ROOM_WIDTH, DUNGEON_ROOM_HEIGHT);

      const tSec = now * 0.001;
      const dt =
        lastFrameMsRef.current > 0
          ? Math.max(0.001, Math.min(0.05, (now - lastFrameMsRef.current) * 0.001))
          : 0.016;
      lastFrameMsRef.current = now;

      const roomMonsters = activeRun.roomMonsters ?? [];
      let aliveMonstersCount = 0;
      for (let i = 0; i < roomMonsters.length; i++) {
        if (roomMonsters[i].hp > 0) aliveMonstersCount++;
      }
      const isRoomCleared =
        aliveMonstersCount === 0 &&
        (roomKind === 'combat' ||
          roomKind === 'elite' ||
          roomKind === 'boss' ||
          Boolean(activeRun.roomEventResolved));

      // 2. Camada viva da sala: tochas pulsando, porta fechada/aberta e prop central interativo
      drawDungeonLiveRoomLayer(
        ctx,
        activeRun.theme,
        roomKind,
        isRoomCleared,
        Boolean(activeRun.roomEventResolved),
        tSec
      );

      // 2b. Auras de modificadores divinos ativos na sala (zero ctx.filter / shadowBlur)
      const mods = activeRun.divineModifiers;
      if ((mods?.valorUntilSec ?? 0) > 0) {
        const alpha = 0.1 + 0.05 * Math.sin(tSec * 4.5);
        ctx.fillStyle = `rgba(251, 191, 36, ${alpha.toFixed(3)})`;
        ctx.fillRect(0, 56, DUNGEON_ROOM_WIDTH * 0.52, DUNGEON_ROOM_HEIGHT - 56);
      }
      if ((mods?.curseUntilSec ?? 0) > 0) {
        const alpha = 0.12 + 0.05 * Math.sin(tSec * 5.2);
        ctx.fillStyle = `rgba(147, 51, 234, ${alpha.toFixed(3)})`;
        ctx.fillRect(0, 56, DUNGEON_ROOM_WIDTH * 0.52, DUNGEON_ROOM_HEIGHT - 56);
      }
      if (mods?.safeRefuge) {
        const glow = 0.16 + 0.06 * Math.sin(tSec * 6);
        ctx.fillStyle = `rgba(251, 146, 60, ${glow.toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(90, 145, 58, 30, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Atualiza coreografia tática na sala + proxies de Paper Doll (zero GC, nunca muta Agent real)
      const choreo = choreographyRef.current;
      stepDungeonRoomChoreography(choreo, activeRun, agentMapRef.current, isRoomCleared, dt);

      // 3b. Consome novos eventos visuais do barramento (zero GC no rAF) para VFX[28], animações e FloatText[20]
      lastVisualSeqRef.current = forEachDungeonVisualEventSince(
        activeRun,
        lastVisualSeqRef.current,
        (ev) => {
          consumeDungeonVisualEvent(choreo, ev);
        }
      );

      // 4. Desenha heróis e monstros ordenados por profundidade Y (2.5D natural)
      for (let oi = 0; oi < choreo.drawOrderCount; oi++) {
        const item = choreo.drawOrder[oi];
        if (item.kind === 'hero') {
          drawRoomHero(ctx, choreo.heroSlots[item.slotIdx], tSec);
        } else {
          const monSlot = choreo.monsterSlots[item.slotIdx];
          const mon = roomMonsters[monSlot.roomMonsterIdx];
          if (!mon || mon.hp <= 0) continue;

          const atkT = Math.max(mon.attackFlashTimer ?? 0, monSlot.attackTimer);
          const hitT = Math.max(mon.hitFlashTimer ?? 0, monSlot.hitTimer);
          const pose: 'idle' | 'attack' | 'hit' = hitT > 0 ? 'hit' : atkT > 0 ? 'attack' : 'idle';
          const visual = getDungeonMonsterVisualSprite(mon.species, pose);
          const bob = Math.abs(Math.sin(tSec * 3.6 + monSlot.walkPhase)) * 2.4;
          const baseDrawH = Math.min(mon.isBoss ? 76 : 62, Math.max(36, visual.targetHeight * 0.7));
          const drawH = baseDrawH * visual.heightScale;
          const lungeX = atkT > 0 ? -Math.sin(Math.min(1, atkT / 0.28) * Math.PI) * 9 : 0;
          const spawnScale =
            monSlot.spawnTimer > 0 ? 0.55 + 0.45 * (1 - monSlot.spawnTimer / 0.32) : 1;
          const squashX = (hitT > 0 ? 1 + hitT * 0.42 : atkT > 0 ? 1 + atkT * 0.2 : 1) * spawnScale;
          const squashY = (hitT > 0 ? 1 - hitT * 0.36 : atkT > 0 ? 1 - atkT * 0.12 : 1) * spawnScale;

          ctx.save();
          ctx.translate(monSlot.x + lungeX, monSlot.y);

          // Sombra
          ctx.fillStyle = 'rgba(18, 14, 12, 0.36)';
          ctx.beginPath();
          ctx.ellipse(0, 3, Math.max(12, baseDrawH * 0.36), 5, 0, 0, Math.PI * 2);
          ctx.fill();

          // Halo de Chefe / Elite / Enfurecido
          if (mon.enraged || mon.isBoss || mon.isElite) {
            const pulse = 0.45 + 0.3 * Math.sin(tSec * 5.2);
            ctx.strokeStyle = mon.enraged
              ? `rgba(239, 68, 68, ${pulse.toFixed(3)})`
              : mon.isBoss
                ? `rgba(245, 158, 11, ${pulse.toFixed(3)})`
                : `rgba(168, 85, 247, ${pulse.toFixed(3)})`;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.ellipse(0, 3, Math.max(15, baseDrawH * 0.42), 6.5, 0, 0, Math.PI * 2);
            ctx.stroke();
          }

          ctx.save();
          ctx.translate(0, -bob);
          ctx.scale(-squashX, squashY);
          const monIsMoving =
            Math.hypot(monSlot.targetX - monSlot.x, monSlot.targetY - monSlot.y) > 4;
          const drewRigOrSlime = drawRoomMonsterRigOrSlime(
            ctx,
            `dng_rm_${item.slotIdx}_${mon.id}`,
            mon.species,
            tSec,
            monSlot.walkPhase,
            monIsMoving,
            atkT,
            hitT,
            Boolean(mon.isBoss),
            baseDrawH
          );
          if (!drewRigOrSlime && visual.sprite) {
            const drawW = drawH * (visual.sprite.width / Math.max(1, visual.sprite.height));
            ctx.drawImage(
              visual.sprite.source,
              -drawW * 0.5,
              3 - drawH * visual.sprite.contentBottomRatio,
              drawW,
              drawH
            );
            if (hitT > 0 && !visual.usedPoseFrame) {
              ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.45, hitT * 2.0).toFixed(3)})`;
              ctx.beginPath();
              ctx.ellipse(0, -drawH * 0.46, drawH * 0.3, drawH * 0.4, 0, 0, Math.PI * 2);
              ctx.fill();
            }
          } else if (!drewRigOrSlime) {
            ctx.fillStyle = visual.fallbackColor;
            ctx.strokeStyle = INK;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.ellipse(0, -baseDrawH * 0.42, baseDrawH * 0.32, baseDrawH * 0.4, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
          ctx.restore();

          // Barra de HP do monstro
          const barW = mon.isBoss ? 46 : 32;
          const ratio = Math.max(0, Math.min(1, mon.hp / Math.max(1, mon.maxHp)));
          const barY = -baseDrawH - 9;
          ctx.fillStyle = 'rgba(20, 16, 12, 0.85)';
          ctx.beginPath();
          ctx.roundRect(-barW * 0.5 - 1, barY - 1, barW + 2, 6, 2);
          ctx.fill();
          ctx.fillStyle = mon.enraged ? '#EF4444' : mon.isBoss ? '#F97316' : '#DC5C3E';
          if (ratio > 0) {
            ctx.beginPath();
            ctx.roundRect(-barW * 0.5, barY, barW * ratio, 4, 1.5);
            ctx.fill();
          }

          const tag = mon.enraged
            ? 'FÚRIA'
            : mon.isBoss
              ? 'CHEFE'
              : mon.isElite
                ? 'ELITE'
                : '';
          if (tag) {
            ctx.font = 'bold 9px "Plus Jakarta Sans", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillStyle = mon.enraged ? '#FCA5A5' : '#FDE68A';
            ctx.fillText(tag, 0, barY - 2);
          }

          ctx.font = '600 9.5px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillStyle = '#E5DAC2';
          ctx.fillText(MONSTER_CATALOG[mon.species].label.slice(0, 13), 0, 6);

          ctx.restore();
        }
      }

      // 5. Pool fixo de VFX das 6 Classes, Monstros e Poderes Divinos (VfxSlot[28])
      stepAndDrawDungeonVfx(ctx, choreo, dt);

      // 6. Pool fixo de textos flutuantes ricos (FloatTextSlot[20])
      stepAndDrawDungeonFloatTexts(ctx, choreo, dt);

      // 7. Minimapa compacto no topo do canvas (salas limpas, atual e próximas)
      drawDungeonMinimap(
        ctx,
        activeRun.seed,
        activeRun.floor,
        activeRun.roomIndex,
        activeRun.totalRooms,
        tSec
      );

      ctx.restore();
      return true;
    };

    const drawFrame = (now: number) => {
      if (cancelled || document.visibilityState === 'hidden') {
        rafId = 0;
        return;
      }
      const drew = drawSingleFrame(now);
      if (!drew) {
        rafId = 0;
        return;
      }
      if (world.speed > 0) {
        rafId = window.requestAnimationFrame(drawFrame);
      } else {
        rafId = 0;
      }
    };

    renderOnceRef.current = () => {
      if (cancelled) return;
      drawSingleFrame(performance.now());
    };

    const onVisibilityChange = () => {
      if (cancelled) return;
      if (document.visibilityState === 'hidden') {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!rafId) {
        lastFrameMsRef.current = 0;
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    if (document.visibilityState !== 'hidden') {
      rafId = window.requestAnimationFrame(drawFrame);
    }

    return () => {
      cancelled = true;
      renderOnceRef.current = null;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isOpen, runId, world, worldSpeed]);

  if (!isOpen) return null;

  const handleCastPower = (powerId: DungeonDivinePowerId) => {
    if (!world || !run) return;
    const res = castDungeonDivinePower(world, run.id, powerId);
    setFeedback({ text: res.message, ok: res.ok });
    renderOnceRef.current?.();
    setHudTick((v) => (v + 1) & 0x3fff);
    onPowerCast?.(res);
  };

  // Fallback seguro quando a expedição encerrou / foi limpa com o modal aberto
  if (!world || !run) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3"
        role="dialog"
        aria-modal="true"
        aria-label="Expedição encerrada"
        onClick={onClose}
        data-testid="dungeon-watch-modal-ended"
      >
        <div
          className="w-full max-w-sm rounded-xl border border-[#C9B390] bg-[#FAF5E8] p-4 text-[#2D241E] shadow-2xl space-y-3"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-[#E4D7BE] pb-2">
            <h3 className="font-display text-base font-bold">Expedição Encerrada</h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar janela da expedição"
              className="flex h-8 w-8 items-center justify-center rounded-md text-[#7A6856] hover:bg-[#EDE3CE] hover:text-[#2D241E] cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <p className="text-xs leading-relaxed text-[#5C4B3C]">
            Esta expedição foi concluída ou o grupo retornou à superfície.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] rounded-lg border border-[#3A6B4C] bg-[#437A57] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#386749] cursor-pointer"
          >
            Voltar ao Vale
          </button>
        </div>
      </div>
    );
  }

  const themeSpec = DUNGEON_THEME_CATALOG[run.theme];
  const deepest = getDungeonHighestVisitedFloor(world, run.theme);
  const milestoneDeepest = world.deepestFloorByTheme?.[run.theme] ?? 0;
  const shortcutFloor = getDungeonShortcutStartFloor(world, run.theme);
  const blockMaterialsCount = Object.values(run.blockLoot.materials ?? {}).reduce(
    (sum, qty) => sum + (qty ?? 0),
    0
  );
  const securedMaterialsCount = Object.values(run.securedLoot.materials ?? {}).reduce(
    (sum, qty) => sum + (qty ?? 0),
    0
  );
  const currentFaith = Math.floor(world.divineFaith ?? 0);
  const isFreeMode = Boolean(world.freeFaithMode);
  const nowMs = Date.now();
  const roomKind: DungeonRoomKind = run.roomKind ?? 'combat';

  let aliveCount = 0;
  let downedCount = 0;
  for (let i = 0; i < run.memberIds.length; i++) {
    const member = agentMapRef.current.get(run.memberIds[i]);
    if (!member || !member.alive) continue;
    aliveCount++;
    if (member.unconscious) downedCount++;
  }

  const activeModifierLabels: string[] = [];
  if ((run.divineModifiers?.valorUntilSec ?? 0) > 0) {
    activeModifierLabels.push(`Valor ${Math.ceil(run.divineModifiers!.valorUntilSec!)}s`);
  }
  if (run.divineModifiers?.safeRefuge) {
    activeModifierLabels.push('Refúgio');
  }
  if ((run.divineModifiers?.curseUntilSec ?? 0) > 0) {
    activeModifierLabels.push(`Maldição ${Math.ceil(run.divineModifiers!.curseUntilSec!)}s`);
  }
  if (run.divineModifiers?.guardianFury) {
    activeModifierLabels.push('Fúria');
  }

  const renderPowerIcon = (id: DungeonDivinePowerId) => {
    switch (id) {
      case 'healing_light':
        return <Heart className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
      case 'valor_blessing':
        return <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
      case 'refuge_flame':
        return <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
      case 'shadow_ambush':
        return <Skull className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
      case 'trap_curse':
        return <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
      case 'guardian_fury':
        return <Swords className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Expedição em ${themeSpec.name}`}
      onClick={onClose}
      data-testid="dungeon-watch-modal"
    >
      <div
        className="dungeon-watch-card w-full max-w-none md:max-w-[min(96vw,920px)] max-h-[96dvh] md:max-h-[92dvh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-xl border border-[#C9B390] bg-[#FAF5E8] text-[#2D241E] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 1. Cabeçalho enxuto */}
        <div className="flex items-center justify-between gap-2 border-b border-[#E4D7BE] px-3 py-1.5 sm:py-2 shrink-0">
          <div className="min-w-0">
            <div className="flex items-baseline gap-1.5 min-w-0">
              <h2 className="font-display truncate text-[15px] font-bold leading-tight text-[#2D241E]">
                {themeSpec.name}
              </h2>
              <span className="shrink-0 text-[10.5px] font-semibold text-[#6B5A49] tabular-nums">
                A.{run.floor} · S.{run.roomIndex + 1}/{run.totalRooms}
              </span>
            </div>
            <p className="mt-0.5 text-[10.5px] text-[#7A6856] truncate">
              <span className="font-semibold text-[#3C2F26]">{ROOM_KIND_LABEL[roomKind]}</span>
              <span aria-hidden="true"> · </span>
              <span>{PHASE_LABEL[run.phase]}</span>
              {activeModifierLabels.length > 0 ? ` · ${activeModifierLabels.join(' · ')}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar transmissão da dungeon"
            className="flex h-11 w-11 -m-2 sm:m-0 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg text-[#7A6856] transition-colors hover:bg-[#EDE3CE] hover:text-[#2D241E] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Corpo adaptativo: mobile retrato (canvas fixo + 3 abas) / desktop md+ e paisagem baixa (2 colunas) */}
        <div className="dungeon-watch-body flex flex-col min-h-0">
          {/* 2. Canvas 2.5D protagonista (360×220 lógico, buffer físico hi-DPI via ResizeObserver) */}
          <div className="dungeon-watch-arena bg-[#181310] px-0 py-0 sm:p-2 shrink-0 flex items-center justify-center">
            <canvas
              ref={canvasRef}
              width={DUNGEON_ROOM_WIDTH}
              height={DUNGEON_ROOM_HEIGHT}
              className="dungeon-watch-canvas mx-auto block w-full aspect-[360/220] sm:rounded-lg sm:border sm:border-[#4A3B2F]"
              data-testid="dungeon-watch-canvas"
            />
          </div>

          <div className="dungeon-watch-side flex flex-col min-h-0">
            {/* Abas compactas exclusivas de mobile retrato */}
            <div
              role="tablist"
              aria-label="Painéis da expedição"
              className="dungeon-watch-tabs grid grid-cols-3 border-b border-[#E4D7BE] bg-[#F2E9D5] shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'registro'}
                data-testid="dungeon-tab-registro"
                onClick={() => setMobileTab('registro')}
                className={`min-h-[42px] px-2 text-[11px] font-semibold transition-colors cursor-pointer ${
                  mobileTab === 'registro'
                    ? 'border-b-2 border-[#8E5A2B] bg-[#FAF5E8] text-[#2D241E]'
                    : 'text-[#6B5A49] hover:text-[#2D241E]'
                }`}
              >
                Registro{downedCount > 0 ? ` (${downedCount} KO)` : ''}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'poderes'}
                data-testid="dungeon-tab-poderes"
                onClick={() => setMobileTab('poderes')}
                className={`min-h-[42px] px-2 text-[11px] font-semibold transition-colors cursor-pointer ${
                  mobileTab === 'poderes'
                    ? 'border-b-2 border-[#C28A1C] bg-[#FAF5E8] text-[#2D241E]'
                    : 'text-[#6B5A49] hover:text-[#2D241E]'
                }`}
              >
                Poderes{activeModifierLabels.length > 0 ? ` (${activeModifierLabels.length})` : ''}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'saque'}
                data-testid="dungeon-tab-saque"
                onClick={() => setMobileTab('saque')}
                className={`min-h-[42px] px-2 text-[11px] font-semibold transition-colors cursor-pointer ${
                  mobileTab === 'saque'
                    ? 'border-b-2 border-[#3A6B4C] bg-[#FAF5E8] text-[#2D241E]'
                    : 'text-[#6B5A49] hover:text-[#2D241E]'
                }`}
              >
                Saque
              </button>
            </div>

            {/* 3. Log de Batalha ao vivo */}
            <div
              className={`dungeon-watch-panel ${
                mobileTab === 'registro' ? 'flex flex-1 min-h-[200px] max-h-[42dvh]' : 'hidden'
              } border-b border-[#E4D7BE] bg-[#F6EFE0] px-3 py-2 flex-col min-h-0 md:flex-none md:max-h-none`}
            >
              <div className="flex items-center justify-between text-[10.5px] mb-1 shrink-0">
                <span className="font-semibold text-[#3C2F26] flex items-center gap-1">
                  <Swords className="h-3 w-3 text-[#8E5A2B]" aria-hidden="true" />
                  <span>Registro de Combate</span>
                </span>
                <span className="tabular-nums text-[10px] text-[#6B5A49]">
                  {aliveCount} herói{aliveCount !== 1 ? 's' : ''}
                  {downedCount > 0 ? ` (${downedCount} KO)` : ''}
                </span>
              </div>
              <div
                ref={logContainerRef}
                data-testid="dungeon-battle-log"
                className="dungeon-watch-log overflow-y-auto space-y-1 pr-0.5 text-[10.5px] leading-snug warm-scroll"
              >
                {feedLogs.length === 0 ? (
                  <p className="py-3 text-center text-[10.5px] text-[#8A7763]">
                    Acompanhando a expedição em tempo real…
                  </p>
                ) : (
                  feedLogs.map((entry) => {
                    const rowStyle = getLogRowStyle(entry.category);
                    return (
                      <div
                        key={entry.seq}
                        className={`flex items-start gap-1.5 rounded px-1.5 py-0.5 ${rowStyle.bgClass}`}
                      >
                        <span className={`mt-0.5 ${rowStyle.iconClass}`}>
                          {renderLogCategoryIcon(entry.category)}
                        </span>
                        <span className={`min-w-0 break-words ${rowStyle.textClass}`}>
                          {entry.text}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* 4. Intervenção Divina (aba aberta no mobile retrato / gaveta recolhível no desktop & paisagem) */}
            <div
              className={`dungeon-watch-panel ${
                mobileTab === 'poderes' ? 'flex flex-1 min-h-[200px] max-h-[42dvh] overflow-y-auto' : 'hidden'
              } flex-col border-b border-[#E4D7BE] bg-[#FAF5E8] shrink-0 md:flex-none md:max-h-none md:overflow-visible`}
            >
              <button
                type="button"
                onClick={() => setDivineOpen((prev) => !prev)}
                data-testid="dungeon-divine-drawer-toggle"
                aria-expanded={divineOpen}
                className="dungeon-watch-drawer-toggle flex w-full min-h-[44px] items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-[#F1E8D6] cursor-pointer"
              >
                <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#3C2F26]">
                  <Sparkles className="h-3.5 w-3.5 text-[#C28A1C]" aria-hidden="true" />
                  <span>Intervenção Divina</span>
                  {activeModifierLabels.length > 0 && (
                    <span className="text-[10px] font-semibold text-[#9A5B13]">
                      ({activeModifierLabels.length} ativa{activeModifierLabels.length > 1 ? 's' : ''})
                    </span>
                  )}
                </span>
                <span className="flex items-center gap-1.5 text-[10.5px] font-semibold text-[#7A5415] tabular-nums">
                  <span>{isFreeMode ? 'Livre · 0 Fé' : `Fé: ${currentFaith}`}</span>
                  {divineOpen ? (
                    <ChevronUp className="h-4 w-4 text-[#7A6856]" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-[#7A6856]" aria-hidden="true" />
                  )}
                </span>
              </button>

              <div
                className={`${
                  mobileTab === 'poderes' ? 'block' : divineOpen ? 'block' : 'hidden'
                } space-y-2 border-t border-[#EAE0CA] px-3 py-2`}
              >
                <div className="dungeon-watch-mobile-only-header flex items-center justify-between text-[10.5px] text-[#7A5415] md:hidden">
                  <span className="font-semibold flex items-center gap-1 text-[#3C2F26]">
                    <Sparkles className="h-3.5 w-3.5 text-[#C28A1C]" aria-hidden="true" />
                    Intervenção Divina
                  </span>
                  <span className="font-semibold tabular-nums">
                    {isFreeMode ? 'Livre · 0 Fé' : `Fé: ${currentFaith}`}
                  </span>
                </div>

                {feedback && (
                  <div
                    className={`rounded-md border px-2 py-1 text-[10.5px] font-medium ${
                      feedback.ok
                        ? 'border-[#B6D7BA] bg-[#E8F4E9] text-[#22582C]'
                        : 'border-[#E6B8B3] bg-[#FBEAE8] text-[#8E261C]'
                    }`}
                    data-testid="dungeon-power-feedback"
                  >
                    {feedback.text}
                  </div>
                )}

                <div className="space-y-1">
                  <div className="text-[10px] font-semibold text-[#3B6B46]">Ajudar Expedição</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {HELP_POWER_IDS.map((pid) => {
                      const spec = DUNGEON_DIVINE_POWER_CATALOG[pid];
                      const cdMs = getDungeonPowerCooldownRemainingMs(run, pid, nowMs);
                      const cost = isFreeMode ? 0 : spec.faithCost;
                      const cantAfford = !isFreeMode && currentFaith < cost;
                      const disabled = cdMs > 0 || cantAfford;
                      return (
                        <button
                          key={pid}
                          type="button"
                          disabled={disabled}
                          onClick={() => handleCastPower(pid)}
                          title={spec.shortDesc}
                          data-testid={`dungeon-power-${pid}`}
                          className="flex min-h-[44px] flex-col items-center justify-center rounded-lg border border-[#B8D4BE] bg-[#EEF6F0] px-1.5 py-1 text-center text-[#1F4E2B] transition-colors hover:bg-[#DFEFE3] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <span className="flex items-center gap-1 text-[10.5px] font-bold leading-tight">
                            {renderPowerIcon(pid)}
                            <span className="truncate">{spec.shortLabel}</span>
                          </span>
                          <span className="mt-0.5 text-[9.5px] text-[#4E6D55] tabular-nums whitespace-nowrap">
                            {cdMs > 0 ? `${Math.ceil(cdMs / 1000)}s` : `${cost} Fé`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-[10px] font-semibold text-[#963224]">Modo Caos</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {CHAOS_POWER_IDS.map((pid) => {
                      const spec = DUNGEON_DIVINE_POWER_CATALOG[pid];
                      const cdMs = getDungeonPowerCooldownRemainingMs(run, pid, nowMs);
                      const cost = isFreeMode ? 0 : spec.faithCost;
                      const cantAfford = !isFreeMode && currentFaith < cost;
                      const noMonsters =
                        pid === 'guardian_fury' &&
                        (run.roomMonsters ?? []).filter((m) => m.hp > 0).length === 0;
                      const disabled = cdMs > 0 || cantAfford || noMonsters;
                      return (
                        <button
                          key={pid}
                          type="button"
                          disabled={disabled}
                          onClick={() => handleCastPower(pid)}
                          title={spec.shortDesc}
                          data-testid={`dungeon-power-${pid}`}
                          className="flex min-h-[44px] flex-col items-center justify-center rounded-lg border border-[#DFB9B3] bg-[#FBF0EE] px-1.5 py-1 text-center text-[#7E2318] transition-colors hover:bg-[#F5E0DC] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <span className="flex items-center gap-1 text-[10.5px] font-bold leading-tight">
                            {renderPowerIcon(pid)}
                            <span className="truncate">{spec.shortLabel}</span>
                          </span>
                          <span className="mt-0.5 text-[9.5px] text-[#8E4C43] tabular-nums whitespace-nowrap">
                            {cdMs > 0 ? `${Math.ceil(cdMs / 1000)}s` : `${cost} Fé`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* 5. Rodapé enxuto: blockLoot (em risco), securedLoot (garantido) e Recorde/Atalho */}
            <div
              className={`dungeon-watch-panel ${
                mobileTab === 'saque' ? 'flex flex-col min-h-[120px] max-h-[42dvh] overflow-y-auto' : 'hidden'
              } px-3 py-2.5 text-[10.5px] tabular-nums shrink-0 md:flex-none md:max-h-none md:overflow-visible`}
              data-testid="dungeon-watch-footer"
            >
              <div className="grid grid-cols-3 gap-2 w-full">
                <div>
                  <div className="text-[9.5px] font-medium text-[#8E4C24]">Em risco</div>
                  <div className="font-bold text-[#2D241E]">
                    {run.blockLoot.coins}m · {blockMaterialsCount} mat
                  </div>
                  {run.blockLoot.rarityBoost > 0 && (
                    <div className="text-[9.5px] font-semibold text-[#B45309]">
                      +{run.blockLoot.rarityBoost} raridade
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-[9.5px] font-medium text-[#2F683D]">Garantido</div>
                  <div className="font-bold text-[#2D241E]">
                    {run.securedLoot.coins}m · {run.securedLoot.items.length} rel
                  </div>
                  {securedMaterialsCount > 0 && (
                    <div className="text-[9.5px] text-[#6B5A49]">{securedMaterialsCount} mat</div>
                  )}
                </div>
                <div className="text-right">
                  <div className="text-[9.5px] font-medium text-[#6B5A49]">Recorde / Atalho</div>
                  <div className="font-bold text-[#2D241E]">Andar {deepest || run.floor}</div>
                  <div className="text-[9.5px] text-[#7A6856]">
                    {milestoneDeepest >= 5 ? `Atalho: A.${shortcutFloor}` : 'Sem atalho'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
