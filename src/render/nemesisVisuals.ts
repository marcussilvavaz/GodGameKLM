import type { Agent, WorldState } from '../types/world';
import { getValidNemesisMountKind, isNemesisHidden } from '../simulation/nemesis';
import { GOBLIN_ADULT_HEIGHT } from '../simulation/goblins';
import { getMountRiderHeightLiftPx } from './quadrupedRig';

/** Zoom mínimo para exibir o letreiro não-selecionado e a insígnia dos Nêmesis no mapa */
export const NEMESIS_OVERLAY_MIN_ZOOM = 0.62;

export interface NemesisRankVisualTheme {
  rank: 1 | 2 | 3;
  scale: number;
  /** Tingimento terroso aplicado somente ao tecido/roupa via micro-cache offscreen */
  clothTintHex: string;
  /** Cor legível do texto no pill escuro de alto contraste abaixo dos pés */
  nameplateTextColor: string;
  /** Cor discreta do subtítulo/epíteto no pill escuro */
  epithetTextColor: string;
  /** Borda sutil do pill escuro */
  nameplateBorderColor: string;
  /** Cor das marcas de rank (1/2/3) na insígnia de pergaminho acima da cabeça */
  badgeMarkColor: string;
  badgeMarks: 1 | 2 | 3;
}

const NEMESIS_RANK_THEMES: Record<1 | 2 | 3, NemesisRankVisualTheme> = {
  1: {
    rank: 1,
    scale: 1.06,
    clothTintHex: '#A66F3A', // bronze-âmbar terroso
    nameplateTextColor: '#F3CD8E', // âmbar/bronze claro legível
    epithetTextColor: '#DFC59A',
    nameplateBorderColor: 'rgba(214, 162, 92, 0.72)',
    badgeMarkColor: '#9C5F24',
    badgeMarks: 1,
  },
  2: {
    rank: 2,
    scale: 1.1,
    clothTintHex: '#9A332C', // carmesim terroso
    nameplateTextColor: '#F69A8E', // vermelho/carmesim claro de alto contraste
    epithetTextColor: '#E8B8AE',
    nameplateBorderColor: 'rgba(220, 108, 94, 0.78)',
    badgeMarkColor: '#A82E26',
    badgeMarks: 2,
  },
  3: {
    rank: 3,
    scale: 1.14,
    clothTintHex: '#C29335', // ouro antigo
    nameplateTextColor: '#F7D87C', // ouro antigo luminoso sobre fundo escuro
    epithetTextColor: '#EAE0B8',
    nameplateBorderColor: 'rgba(232, 188, 86, 0.88)',
    badgeMarkColor: '#9E7116',
    badgeMarks: 3,
  },
};

export function getNemesisRankVisualTheme(rank: 1 | 2 | 3): NemesisRankVisualTheme {
  if (rank >= 3) return NEMESIS_RANK_THEMES[3];
  if (rank === 2) return NEMESIS_RANK_THEMES[2];
  return NEMESIS_RANK_THEMES[1];
}

/**
 * Escala visual por Rank de Nêmesis (pés ancorados em `(0, 0)`):
 * Rank 1: +6% (1.06) | Rank 2: +10% (1.10) | Rank 3: +14% (1.14) | Comum: 1.0
 */
export function getNemesisVisualScale(
  agent: Pick<Agent, 'species' | 'nemesis'> | null | undefined
): number {
  if (!agent || !agent.nemesis) return 1;
  if (agent.species !== 'goblin' && agent.species !== 'bandit') return 1;
  return getNemesisRankVisualTheme(agent.nemesis.rank).scale;
}

export function isVisibleNemesisAgent(
  agent:
    | Pick<Agent, 'alive' | 'species' | 'nemesis' | 'isInsideHouse' | 'inDungeonId' | 'captiveInStructureId'>
    | null
    | undefined,
  world: Pick<WorldState, 'time'>
): boolean {
  if (!agent || !agent.alive || !agent.nemesis) return false;
  if (agent.species !== 'goblin' && agent.species !== 'bandit') return false;
  if (agent.isInsideHouse || agent.inDungeonId || agent.captiveInStructureId) return false;
  if (isNemesisHidden(agent, world)) return false;
  return true;
}

/**
 * Decide se a camada superior (letreiro abaixo dos pés + insígnia acima da cabeça)
 * deve aparecer para este Nêmesis no zoom atual.
 * NUNCA aparece quando o Nêmesis está oculto (`isNemesisHidden === true`).
 */
export function shouldRenderNemesisWorldOverlay(
  agent:
    | Pick<Agent, 'alive' | 'species' | 'nemesis' | 'isInsideHouse' | 'inDungeonId' | 'captiveInStructureId'>
    | null
    | undefined,
  world: Pick<WorldState, 'time'>,
  zoom: number,
  isSelected = false
): boolean {
  if (!isVisibleNemesisAgent(agent, world)) return false;
  if (isSelected) return true;
  return zoom >= NEMESIS_OVERLAY_MIN_ZOOM;
}

export type AgentNameplateMode = 'none' | 'standard_selected' | 'nemesis_unified';

/**
 * Resolve o modo único de placa de nome para qualquer agente:
 * - Nêmesis oculto -> sempre `'none'`.
 * - Nêmesis visível (selecionado ou em zoom normal/próximo) -> `'nemesis_unified'`
 *   (apenas 1 placa unificada desenhada na camada superior, nunca duplicada).
 * - Agente comum -> `'standard_selected'` apenas quando selecionado.
 */
export function resolveAgentNameplateMode(
  agent: Pick<Agent, 'alive' | 'species' | 'nemesis' | 'isInsideHouse' | 'inDungeonId' | 'captiveInStructureId'>,
  world: Pick<WorldState, 'time'>,
  isSelected: boolean,
  zoom: number
): AgentNameplateMode {
  if (agent.nemesis && (agent.species === 'goblin' || agent.species === 'bandit')) {
    if (!shouldRenderNemesisWorldOverlay(agent, world, zoom, isSelected)) {
      return 'none';
    }
    return 'nemesis_unified';
  }
  return isSelected ? 'standard_selected' : 'none';
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

export function estimateNemesisTopOffsetY(agent: Agent, hasSpeechBubble: boolean): number {
  const scale = getNemesisVisualScale(agent);
  const baseH =
    agent.species === 'goblin'
      ? agent.goblinRole === 'hobgoblin'
        ? 52
        : GOBLIN_ADULT_HEIGHT
      : 56;
  const hatPad =
    agent.species === 'goblin' && (agent.goblinRole === 'shaman' || agent.goblinRole === 'hobgoblin')
      ? 14
      : 10;
  const activeMountKind =
    !agent.unconscious && agent.action !== 'unconscious' && agent.action !== 'resting'
      ? getValidNemesisMountKind(agent)
      : undefined;
  const mountLift = getMountRiderHeightLiftPx(activeMountKind);
  const scaledTop = -(baseH + hatPad) * scale - mountLift;
  // Quando houver balão de fala de texto ativo, cede espaço subindo de forma discreta
  return hasSpeechBubble ? scaledTop - 38 : scaledTop - 6;
}

/**
 * Insígnia discreta em pergaminho acima da cabeça do Nêmesis:
 * 1, 2 ou 3 marcas na cor do Rank + risco discreto de cicatriz quando `scarred === true`.
 * Sem aura neon e sem anel extra no chão.
 */
export function drawNemesisHeadBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  agent: Agent
): void {
  if (!agent.nemesis) return;
  const theme = getNemesisRankVisualTheme(agent.nemesis.rank);
  const isScarred = Boolean(agent.nemesis.scarred);
  const marks = theme.badgeMarks;

  const markGap = 6.2;
  const marksWidth = (marks - 1) * markGap + 5;
  const scarWidth = isScarred ? 8 : 0;
  const padX = 5.5;
  const boxW = Math.max(18, marksWidth + scarWidth + padX * 2);
  const boxH = 12.5;
  const bx = x - boxW * 0.5;
  const by = y - boxH;

  ctx.save();
  // Sombra suave de pergaminho
  ctx.fillStyle = 'rgba(34, 24, 16, 0.24)';
  drawRoundedRectPath(ctx, bx + 0.6, by + 1.1, boxW, boxH, 3.2);
  ctx.fill();

  // Fundo pergaminho discreto + borda nanquim
  ctx.fillStyle = '#F4EAD6';
  drawRoundedRectPath(ctx, bx, by, boxW, boxH, 3.2);
  ctx.fill();
  ctx.strokeStyle = '#3B2F24';
  ctx.lineWidth = 1.15;
  ctx.stroke();

  // 1, 2 ou 3 losangos/marcas de Rank
  const startX = x - (marksWidth + scarWidth) * 0.5 + 2.5;
  const cy = by + boxH * 0.5;
  ctx.fillStyle = theme.badgeMarkColor;
  for (let i = 0; i < marks; i++) {
    const mx = startX + i * markGap;
    ctx.beginPath();
    ctx.moveTo(mx, cy - 3.1);
    ctx.lineTo(mx + 2.3, cy);
    ctx.lineTo(mx, cy + 3.1);
    ctx.lineTo(mx - 2.3, cy);
    ctx.closePath();
    ctx.fill();
  }

  // Marca discreta de cicatriz quando `scarred === true`
  if (isScarred) {
    const sx = startX + marks * markGap + 1.5;
    ctx.strokeStyle = '#9E2B22';
    ctx.lineWidth = 1.35;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sx - 2.2, cy - 3.2);
    ctx.lineTo(sx + 2.2, cy + 3.2);
    ctx.moveTo(sx - 0.3, cy - 1.5);
    ctx.lineTo(sx + 1.7, cy - 2.4);
    ctx.moveTo(sx - 1.7, cy + 2.4);
    ctx.lineTo(sx + 0.3, cy + 1.5);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Letreiro unificado abaixo dos pés do Nêmesis (Nome + Epíteto):
 * pill escuro discreto de alto contraste com texto na cor do Rank.
 * Quando selecionado, usa uma borda dourada nítida sem duplicar placa.
 */
export function drawNemesisUnifiedNameplate(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  agent: Agent,
  isSelected: boolean,
  animTime: number
): void {
  if (!agent.nemesis) return;
  const theme = getNemesisRankVisualTheme(agent.nemesis.rank);
  const nameText = agent.name;
  const epithetText = agent.nemesis.epithet ? `, ${agent.nemesis.epithet}` : '';

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const nameFont = '700 8.8px "Plus Jakarta Sans", sans-serif';
  const epithetFont = '600 7.8px "Plus Jakarta Sans", sans-serif';
  ctx.font = nameFont;
  const nameW = ctx.measureText(nameText).width;
  ctx.font = epithetFont;
  const epithetW = epithetText ? ctx.measureText(epithetText).width : 0;

  const padX = 7;
  const pillW = Math.min(188, nameW + epithetW + padX * 2);
  const pillH = 15.5;
  const scale = getNemesisVisualScale(agent);
  const py = y + 10.5 * scale;
  const px = x - pillW * 0.5;

  // Pill escuro discreto de alto contraste (legível no celular 390x844)
  ctx.fillStyle = isSelected ? 'rgba(26, 20, 14, 0.94)' : 'rgba(28, 22, 16, 0.84)';
  drawRoundedRectPath(ctx, px, py, pillW, pillH, 7.5);
  ctx.fill();

  const pulse = isSelected ? 0.78 + 0.2 * Math.sin(animTime * 5) : 1;
  ctx.strokeStyle = isSelected
    ? `rgba(244, 193, 78, ${pulse.toFixed(2)})`
    : theme.nameplateBorderColor;
  ctx.lineWidth = isSelected ? 1.45 : 1.0;
  ctx.stroke();

  // Texto (Nome em cor do Rank + Epíteto harmonizado)
  const contentW = nameW + epithetW;
  const textStartX = x - Math.min(contentW, pillW - padX * 2) * 0.5;
  const textCy = py + pillH * 0.5 + 0.2;

  ctx.beginPath();
  ctx.rect(px + 3, py, pillW - 6, pillH);
  ctx.clip();

  ctx.font = nameFont;
  ctx.fillStyle = theme.nameplateTextColor;
  ctx.fillText(nameText, textStartX, textCy);

  if (epithetText) {
    ctx.font = epithetFont;
    ctx.fillStyle = theme.epithetTextColor;
    ctx.fillText(epithetText, textStartX + nameW, textCy);
  }

  ctx.restore();
}

/**
 * Desenha a camada superior limpa dos Nêmesis (letreiro abaixo dos pés + insígnia acima da cabeça),
 * sempre sobre entidades/objetos, respeitando névoa, zoom e ocultação pós-Cheated Death.
 */
export function drawNemesisWorldOverlays(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  selectedAgentId: string | null | undefined,
  zoom: number,
  activeTextSpeechIds: ReadonlySet<string>,
  viewBounds: { left: number; right: number; top: number; bottom: number },
  isPointRevealed: (x: number, y: number) => boolean,
  animTime: number
): void {
  const pad = 120;
  for (let i = 0; i < world.agents.length; i++) {
    const ag = world.agents[i];
    if (!ag.nemesis || !ag.alive) continue;
    const isSelected = ag.id === selectedAgentId;
    if (!shouldRenderNemesisWorldOverlay(ag, world, zoom, isSelected)) continue;
    if (
      ag.x < viewBounds.left - pad ||
      ag.x > viewBounds.right + pad ||
      ag.y < viewBounds.top - pad ||
      ag.y > viewBounds.bottom + pad
    ) {
      continue;
    }
    if (!isPointRevealed(ag.x, ag.y)) continue;

    const hasSpeech = activeTextSpeechIds.has(ag.id);
    const badgeY = ag.y + estimateNemesisTopOffsetY(ag, hasSpeech);
    drawNemesisHeadBadge(ctx, ag.x, badgeY, ag);
    drawNemesisUnifiedNameplate(ctx, ag.x, ag.y, ag, isSelected, animTime);
  }
}
