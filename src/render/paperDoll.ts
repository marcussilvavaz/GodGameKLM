import type {
  Agent,
  AgentExpression,
  AgentSpecies,
  CivilizedRace,
  ClanCrest,
  HeldItem,
  Season,
} from '../types/world';
import { hasAcquiredTrait, hasMagicAffinity } from '../simulation/traits';
import { isSacredProphet, LOST_GOD_STATUE_CATALOG } from '../simulation/lostGod';
import { getDefaultProfessionTool } from '../simulation/professions';
import { getGoblinHeldItem } from '../simulation/goblins';
import { inferArmorCategory, isWeaponTwoHanded } from '../simulation/economyTable';
import { getLoadedSprite, type ProcessedSprite, type SpriteKey } from './spriteAssets';
import { getClanShieldSprite, getTintedAgentSprite } from './spriteTintCache';

export const GOBLIN_ADULT_HEIGHT = 44;

export function getSeasonalOutfitKey(season: Season): SpriteKey {
  if (season === 'Inverno') return 'outfit_winter';
  if (season === 'Outono') return 'outfit_autumn';
  return 'outfit_summer';
}

/**
 * Só ativa o Paper Doll quando o corpo base E a roupa já estiverem decodificados,
 * evitando qualquer frame de agente "sem roupa".
 */
export function isPaperDollReady(season: Season, species: AgentSpecies = 'human'): boolean {
  if (species === 'goblin') {
    return (
      getLoadedSprite('body_goblin') !== null &&
      getLoadedSprite('outfit_goblin') !== null
    );
  }
  if (species === 'bandit') {
    return (
      getLoadedSprite('body_base') !== null &&
      (getLoadedSprite('outfit_bandit') !== null ||
        getLoadedSprite(getSeasonalOutfitKey(season)) !== null)
    );
  }
  return (
    getLoadedSprite('body_base') !== null &&
    getLoadedSprite(getSeasonalOutfitKey(season)) !== null
  );
}

const INK = '#3b2f24';

export interface LayerAnchor {
  /** Posição X relativa ao centro do `body_base` em fração de `bodyH` (+X = frente/direita) */
  cx: number;
  /** Posição Y relativa à sola dos pés (`y = 0`) em fração de `bodyH` (negativo = para cima) */
  cy: number;
  /** Largura desejada em fração de `bodyH` (altura derivada pelo aspect ratio real do sprite auto-trimmed) */
  w?: number;
  /** Altura desejada em fração de `bodyH` (largura derivada pelo aspect ratio real do sprite auto-trimmed) */
  h?: number;
  /** Rotação base em radianos */
  rot?: number;
}

export interface ToolAnchor {
  /** Dimensão principal (largura) em fração de `bodyH` */
  size: number;
  /** Ponto de empunhadura no sprite (0..1 horizontal, 0..1 vertical) */
  gripX: number;
  gripY: number;
  /** Ângulo base em radianos na mão em repouso */
  baseAngle: number;
  /** Deslocamento fino relativo à mão frontal em fração de `bodyH` */
  handOffsetX: number;
  handOffsetY: number;
}

/**
 * Tabela de âncoras calibrada a partir das dimensões reais dos 19 WebPs auto-trimmed do Pack 2
 * em relação ao `body_base.webp` (104×256, 3/4 virado para a direita, pés em y=0, topo da cabeça em y=-1).
 */
export const PAPER_DOLL_ANCHORS = {
  back_quiver: { cx: -0.155, cy: -0.575, h: 0.43, rot: -0.14 } as LayerAnchor,
  back_cape: { cx: -0.195, cy: -0.428, h: 0.52, rot: 0.04 } as LayerAnchor,
  back_merchant_pack: { cx: -0.175, cy: -0.53, h: 0.48, rot: -0.05 } as LayerAnchor,

  outfit_summer: { cx: -0.01, cy: -0.494, h: 0.472 } as LayerAnchor,
  outfit_autumn: { cx: -0.01, cy: -0.492, h: 0.482 } as LayerAnchor,
  outfit_winter: { cx: -0.01, cy: -0.466, h: 0.546 } as LayerAnchor,
  outfit_merchant: { cx: -0.008, cy: -0.488, h: 0.492 } as LayerAnchor,
  armor_leather: { cx: -0.004, cy: -0.494, h: 0.472 } as LayerAnchor,
  armor_elven_cloak: { cx: -0.014, cy: -0.486, h: 0.522 } as LayerAnchor,
  armor_chainmail: { cx: -0.01, cy: -0.494, h: 0.472 } as LayerAnchor,
  armor_orc_hide: { cx: -0.01, cy: -0.494, h: 0.472 } as LayerAnchor,
  armor_plate: { cx: -0.01, cy: -0.494, h: 0.472 } as LayerAnchor,
  robe_cleric: { cx: -0.006, cy: -0.478, h: 0.542 } as LayerAnchor,
  robe_mage: { cx: 0.008, cy: -0.478, h: 0.532 } as LayerAnchor,

  beard_short: { cx: 0.016, cy: -0.788, w: 0.232 } as LayerAnchor,

  hair_short: { cx: -0.016, cy: -0.904, w: 0.305 } as LayerAnchor,
  hair_curly: { cx: -0.016, cy: -0.908, w: 0.322 } as LayerAnchor,
  hair_male_spiky: { cx: -0.014, cy: -0.912, w: 0.322 } as LayerAnchor,
  hair_male_undercut: { cx: -0.016, cy: -0.908, w: 0.31 } as LayerAnchor,
  hair_male_swept: { cx: -0.018, cy: -0.892, w: 0.332 } as LayerAnchor,
  hair_long: { cx: -0.024, cy: -0.822, w: 0.348 } as LayerAnchor,
  hair_braids: { cx: -0.02, cy: -0.812, w: 0.296 } as LayerAnchor,
  hair_bun: { cx: -0.048, cy: -0.888, w: 0.358 } as LayerAnchor,
  hair_female_ponytail: { cx: -0.052, cy: -0.895, w: 0.37 } as LayerAnchor,
  hair_female_bob: { cx: -0.014, cy: -0.88, w: 0.328 } as LayerAnchor,
  hair_female_sidebraid: { cx: -0.022, cy: -0.816, w: 0.312 } as LayerAnchor,

  hood_healer: { cx: -0.032, cy: -0.818, w: 0.382 } as LayerAnchor,
  hat_elf_hood: { cx: -0.028, cy: -0.822, w: 0.40 } as LayerAnchor,
  hat_winter: { cx: -0.02, cy: -0.864, w: 0.314 } as LayerAnchor,
  hat_straw: { cx: -0.004, cy: -0.972, w: 0.468 } as LayerAnchor,
  hat_merchant: { cx: -0.012, cy: -0.952, w: 0.445 } as LayerAnchor,
  hat_helmet: { cx: -0.016, cy: -0.892, w: 0.36 } as LayerAnchor,
  hat_wizard: { cx: -0.02, cy: -0.975, w: 0.485 } as LayerAnchor,
  hat_crown: { cx: -0.014, cy: -0.978, w: 0.305 } as LayerAnchor,

  // Âncoras calibradas para os sprites goblins (`body_goblin` 159×256, `outfit_goblin` 237×256, `hat_shaman` 214×256)
  goblin_quiver: { cx: -0.185, cy: -0.52, h: 0.44, rot: -0.14 } as LayerAnchor,
  outfit_goblin: { cx: -0.01, cy: -0.375, h: 0.52 } as LayerAnchor,
  hat_shaman: { cx: -0.015, cy: -0.88, w: 0.52 } as LayerAnchor,
  goblin_shield: { cx: -0.145, cy: -0.395, w: 0.25, rot: -0.08 } as LayerAnchor,
  armor_hobgoblin: { cx: 0.0, cy: -0.362, h: 0.518 } as LayerAnchor,
  hat_hobgoblin_helm: { cx: -0.012, cy: -0.90, w: 0.46 } as LayerAnchor,
  outfit_bandit: { cx: -0.008, cy: -0.486, h: 0.486 } as LayerAnchor,
  hat_bandit_hood: { cx: -0.025, cy: -0.855, w: 0.42 } as LayerAnchor,

  hand: { x: 0.165, y: -0.415 },

  tools: {
    axe: {
      size: 0.4,
      gripX: 0.26,
      gripY: 0.78,
      baseAngle: 0.14,
      handOffsetX: 0.01,
      handOffsetY: 0.01,
    },
    pickaxe: {
      size: 0.44,
      gripX: 0.252,
      gripY: 0.731,
      baseAngle: 0.16,
      handOffsetX: 0.01,
      handOffsetY: 0.01,
    },
    hoe: {
      size: 0.5,
      gripX: 0.28,
      gripY: 0.76,
      baseAngle: 0.12,
      handOffsetX: 0.01,
      handOffsetY: 0.01,
    },
    fishing_rod: {
      size: 0.68,
      gripX: 0.2,
      gripY: 0.82,
      baseAngle: 0.1,
      handOffsetX: 0.02,
      handOffsetY: 0.015,
    },
    spear: {
      size: 0.66,
      gripX: 0.24,
      gripY: 0.76,
      baseAngle: -0.34,
      handOffsetX: 0.045,
      handOffsetY: -0.01,
    },
    staff: {
      size: 0.64,
      gripX: 0.44,
      gripY: 0.56,
      baseAngle: -0.22,
      handOffsetX: 0.02,
      handOffsetY: 0.03,
    },
    bow: {
      size: 0.13,
      gripX: 0.72,
      gripY: 0.5,
      baseAngle: 0.08,
      handOffsetX: 0.045,
      handOffsetY: -0.02,
    },
    sword: {
      size: 0.44,
      gripX: 0.24,
      gripY: 0.78,
      baseAngle: -0.24,
      handOffsetX: 0.03,
      handOffsetY: 0.01,
    },
    dagger: {
      size: 0.29,
      gripX: 0.26,
      gripY: 0.76,
      baseAngle: -0.18,
      handOffsetX: 0.02,
      handOffsetY: 0.01,
    },
    mace: {
      size: 0.4,
      gripX: 0.24,
      gripY: 0.8,
      baseAngle: -0.12,
      handOffsetX: 0.025,
      handOffsetY: 0.01,
    },
    crossbow: {
      size: 0.38,
      gripX: 0.34,
      gripY: 0.62,
      baseAngle: 0.04,
      handOffsetX: 0.038,
      handOffsetY: -0.012,
    },
    greataxe: {
      size: 0.62,
      gripX: 0.25,
      gripY: 0.78,
      baseAngle: -0.22,
      handOffsetX: 0.032,
      handOffsetY: 0.01,
    },
    halberd: {
      size: 0.72,
      gripX: 0.436,
      gripY: 0.556,
      baseAngle: -0.26,
      handOffsetX: 0.035,
      handOffsetY: 0.01,
    },
  } as Record<
    | 'axe'
    | 'pickaxe'
    | 'hoe'
    | 'fishing_rod'
    | 'spear'
    | 'staff'
    | 'bow'
    | 'sword'
    | 'dagger'
    | 'mace'
    | 'crossbow'
    | 'greataxe'
    | 'halberd',
    ToolAnchor
  >,
  offhand_shield: { cx: -0.105, cy: -0.475, w: 0.205, rot: -0.08 } as LayerAnchor,
  offhand_buckler: { cx: -0.102, cy: -0.47, w: 0.175, rot: -0.06 } as LayerAnchor,
};

export interface ProceduralMotion {
  hopY: number;
  swayX: number;
  bodyTilt: number;
  stretchX: number;
  stretchY: number;
  toolSwing: number;
  toolThrust: number;
  shadowScale: number;
  stridePhase?: number;
  headLagY?: number;
  headTilt?: number;
  capeTilt?: number;
  speedRatio?: number;
}

export interface AgentBodyLanguageContext {
  isColdOutdoors?: boolean;
  isHeavyStorm?: boolean;
  isIntenseHeat?: boolean;
  alertFacing?: 1 | -1 | null;
  showSweatDrop?: boolean;
}

export interface RaceMotionRhythm {
  cadenceMult: number;
  hopMult: number;
  tiltMult: number;
  forwardLean: number;
  strideAmpMult: number;
}

/**
 * Ritmo de caminhada e postura característicos por raça e facção (zero impacto no estado persistido).
 */
export function getRaceMotionRhythm(
  species?: AgentSpecies,
  race?: CivilizedRace,
  goblinRole?: Agent['goblinRole']
): RaceMotionRhythm {
  if (species === 'goblin') {
    if (goblinRole === 'hobgoblin') {
      return {
        cadenceMult: 0.96,
        hopMult: 1.14,
        tiltMult: 1.18,
        forwardLean: 0.03,
        strideAmpMult: 1.04,
      };
    }
    return {
      cadenceMult: 1.36,
      hopMult: 0.94,
      tiltMult: 1.22,
      forwardLean: 0.072,
      strideAmpMult: 0.92,
    };
  }
  if (species === 'bandit') {
    return {
      cadenceMult: 1.12,
      hopMult: 0.78,
      tiltMult: 0.95,
      forwardLean: 0.055,
      strideAmpMult: 1.06,
    };
  }
  if (race === 'elf') {
    return {
      cadenceMult: 0.92,
      hopMult: 0.72,
      tiltMult: 0.65,
      forwardLean: 0,
      strideAmpMult: 1.12,
    };
  }
  if (race === 'dwarf') {
    return {
      cadenceMult: 1.14,
      hopMult: 0.84,
      tiltMult: 1.14,
      forwardLean: 0.015,
      strideAmpMult: 0.86,
    };
  }
  if (race === 'orc') {
    return {
      cadenceMult: 0.95,
      hopMult: 1.16,
      tiltMult: 1.18,
      forwardLean: 0.028,
      strideAmpMult: 1.05,
    };
  }
  return {
    cadenceMult: 1.0,
    hopMult: 1.0,
    tiltMult: 1.0,
    forwardLean: 0,
    strideAmpMult: 1.0,
  };
}

// Estado visual transitório de virada horizontal (~80ms) — zero persistência em Agent/localStorage
const smoothedFacingById = new Map<string, { scaleX: number; lastTime: number }>();

export function resetPaperDollVisualCaches(): void {
  smoothedFacingById.clear();
}

/**
 * Interpola suavemente a virada horizontal do Paper Doll em ~80ms no lugar do espelhamento brusco em 1 frame.
 * Mantém largura mínima segura no ponto zero para preservar legibilidade da silhueta ilustrada.
 */
export function getSmoothedAgentFacing(
  agentId: string,
  targetFacing: 1 | -1,
  animTime: number
): number {
  let entry = smoothedFacingById.get(agentId);
  if (!entry) {
    entry = { scaleX: targetFacing, lastTime: animTime };
    smoothedFacingById.set(agentId, entry);
    return targetFacing;
  }
  const dt = animTime - entry.lastTime;
  entry.lastTime = animTime;
  if (dt <= 0 || dt > 0.5) {
    entry.scaleX = targetFacing;
    return targetFacing;
  }
  if (entry.scaleX !== targetFacing) {
    const step = 25 * dt; // 2.0 unidades em 0.080s
    if (entry.scaleX < targetFacing) {
      entry.scaleX = Math.min(targetFacing, entry.scaleX + step);
    } else {
      entry.scaleX = Math.max(targetFacing, entry.scaleX - step);
    }
  }
  const abs = Math.abs(entry.scaleX);
  if (abs < 0.24) {
    return entry.scaleX >= 0 ? 0.24 : -0.24;
  }
  return entry.scaleX;
}

/**
 * Curva expressiva de trabalho/golpe (antecipação curta -> golpe firme -> retorno elástico)
 * em vez de senoide plana, dando peso real a machadadas, enxada, martelo e lança.
 */
export function computeWorkSwingCurve(phase: number): {
  swing: number;
  bodyLean: number;
  impactSquash: number;
} {
  const raw = (phase / (Math.PI * 2)) % 1;
  const t = raw < 0 ? raw + 1 : raw;

  if (t < 0.36) {
    // Wind-up / antecipação para trás
    const u = t / 0.36;
    const ease = 1 - Math.pow(1 - u, 2);
    return {
      swing: -0.62 * ease,
      bodyLean: -0.065 * ease,
      impactSquash: 0,
    };
  }
  if (t < 0.54) {
    // Golpe rápido e firme para frente
    const u = (t - 0.36) / 0.18;
    const snap = Math.pow(u, 0.72);
    return {
      swing: -0.62 + 1.62 * snap,
      bodyLean: -0.065 + 0.165 * snap,
      impactSquash: u > 0.7 ? (u - 0.7) / 0.3 : 0,
    };
  }
  // Retorno elástico suave ao eixo neutro
  const u = (t - 0.54) / 0.46;
  const easeOut = 1 - Math.pow(1 - u, 2.4);
  return {
    swing: 1.0 * (1 - easeOut),
    bodyLean: 0.1 * (1 - easeOut),
    impactSquash: Math.max(0, 1 - u * 4),
  };
}

/**
 * Calcula a cinemática procedural de caminhada, trabalho, caça, pesca e repouso
 * para dar vida ao Paper Doll mantendo leitura leve em 60 FPS no celular.
 */
export function computeAgentMotion(
  agent: Pick<Agent, 'action' | 'actionProgress' | 'walkPhase' | 'lifeStage' | 'x' | 'vx' | 'vy'> & {
    species?: AgentSpecies;
    race?: CivilizedRace;
    goblinRole?: Agent['goblinRole'];
    needs?: { energy: number };
  },
  animTime: number,
  env?: AgentBodyLanguageContext
): ProceduralMotion {
  const speed = Math.hypot(agent.vx, agent.vy);
  const isMoving = speed > 4;
  const speedRatio = isMoving ? Math.min(1.25, speed / 42) : 0;
  const rhythm = getRaceMotionRhythm(agent.species, agent.race, agent.goblinRole);
  const energy = agent.needs?.energy ?? 80;
  const energyCadence = energy < 30 ? 0.84 : 1.0;
  const energyBounce = energy < 30 ? 0.78 : 1.0;

  const elderTilt = agent.lifeStage === 'elder' ? 0.045 : 0;
  const coldShiver =
    env?.isColdOutdoors ? Math.sin(animTime * 22 + agent.x * 1.7) * 0.95 : 0;
  const coldHunch = env?.isColdOutdoors ? 0.075 : 0;
  const stormLean = env?.isHeavyStorm ? 0.13 : 0;
  const heatSlump = env?.isIntenseHeat ? 0.035 : 0;
  const envStretchY =
    (env?.isColdOutdoors ? 0.965 : 1) * (env?.isIntenseHeat ? 0.975 : 1);

  if (agent.action === 'unconscious') {
    const pulse = Math.sin(animTime * 1.6 + agent.x * 0.1) * 0.015;
    return {
      hopY: -4,
      swayX: -12,
      bodyTilt: 1.42,
      stretchX: 1 + pulse,
      stretchY: 1 - pulse,
      toolSwing: 0,
      toolThrust: 0,
      shadowScale: 1.35,
      stridePhase: 0,
      headLagY: 0,
      headTilt: 0,
      capeTilt: 0,
      speedRatio: 0,
    };
  }

  if (agent.action === 'resting' && !isMoving) {
    const breath = Math.sin(animTime * 2.1 + agent.x * 0.1) * 0.018;
    const hairLag = Math.sin(animTime * 2.1 + agent.x * 0.1 - 0.35) * 0.4;
    return {
      hopY: -7.5,
      swayX: coldShiver * 0.45,
      bodyTilt: elderTilt + 0.11 + coldHunch * 0.5,
      stretchX: 1.07 + breath,
      stretchY: (0.86 - breath) * envStretchY,
      toolSwing: 0,
      toolThrust: 0,
      shadowScale: 1.14,
      stridePhase: 0,
      headLagY: hairLag,
      headTilt: breath * 0.6,
      capeTilt: 0,
      speedRatio: 0,
    };
  }

  if (isMoving) {
    const phaseRate = (env?.isHeavyStorm ? 1.28 : env?.isIntenseHeat ? 0.86 : 1.0) * rhythm.cadenceMult * energyCadence;
    const stridePhase = agent.walkPhase * phaseRate;
    const stepWave = Math.sin(stridePhase);
    const followWave = Math.sin(stridePhase - 0.35);
    const capeWave = Math.sin(stridePhase - 0.45);
    const hopAmp =
      (agent.lifeStage === 'child' ? 4.4 : agent.lifeStage === 'elder' ? 2.7 : 4.0) *
      rhythm.hopMult *
      energyBounce;
    const hopY = Math.abs(stepWave) * hopAmp * (env?.isIntenseHeat ? 0.9 : 1);
    const swayX =
      Math.cos(stridePhase) * (agent.lifeStage === 'elder' ? 0.85 : 1.35) * rhythm.strideAmpMult +
      coldShiver;
    const bodyTilt =
      elderTilt +
      coldHunch +
      stormLean +
      heatSlump +
      rhythm.forwardLean +
      stepWave * (agent.lifeStage === 'elder' ? 0.072 : 0.11) * rhythm.tiltMult;
    const heavyStompSquash =
      agent.race === 'dwarf' || agent.race === 'orc' || agent.goblinRole === 'hobgoblin'
        ? Math.pow(Math.max(0, 1 - Math.abs(stepWave)), 2) * 0.028
        : 0;
    const banditStealthSquash = agent.species === 'bandit' ? 0.975 : 1;
    const stretchY =
      (1 + Math.abs(stepWave) * 0.062 - 0.02 - heavyStompSquash) * envStretchY * banditStealthSquash;
    const stretchX = 1 / Math.sqrt(Math.max(0.75, stretchY));
    return {
      hopY,
      swayX,
      bodyTilt,
      stretchX,
      stretchY,
      toolSwing: stepWave * 0.28,
      toolThrust: 0,
      shadowScale: Math.max(0.7, 1 - hopY * 0.042),
      stridePhase,
      headLagY: -Math.abs(followWave) * 1.15,
      headTilt: -followWave * 0.036,
      capeTilt: -(0.045 + speedRatio * 0.14 + capeWave * 0.045),
      speedRatio,
    };
  }

  if (
    agent.action === 'chopping' ||
    agent.action === 'building' ||
    agent.action === 'farming'
  ) {
    const { swing, bodyLean, impactSquash } = computeWorkSwingCurve(agent.actionProgress);
    const stretchY = 1 - impactSquash * 0.055;
    const stretchX = 1 + impactSquash * 0.055;
    return {
      hopY: Math.max(0, -bodyLean * 12),
      swayX: 0,
      bodyTilt: elderTilt + bodyLean,
      stretchX,
      stretchY,
      toolSwing: swing,
      toolThrust: 0,
      shadowScale: 1 + impactSquash * 0.05,
      stridePhase: 0,
      headLagY: impactSquash * 0.85,
      headTilt: -bodyLean * 0.24,
      capeTilt: -Math.max(0, bodyLean) * 0.55,
      speedRatio: 0,
    };
  }

  if (
    agent.action === 'hunting' ||
    agent.action === 'raiding' ||
    agent.action === 'defending'
  ) {
    const { swing, bodyLean, impactSquash } = computeWorkSwingCurve(agent.actionProgress * 1.15);
    return {
      hopY: Math.max(0, impactSquash * 1.4),
      swayX: 0,
      bodyTilt: elderTilt + bodyLean * 1.15,
      stretchX: 1 + impactSquash * 0.04,
      stretchY: 1 - impactSquash * 0.03,
      toolSwing: swing * 0.32,
      toolThrust: Math.max(-3.5, swing * 7.5),
      shadowScale: 1,
      stridePhase: 0,
      headLagY: impactSquash * 0.75,
      headTilt: -bodyLean * 0.22,
      capeTilt: -Math.max(0, bodyLean) * 0.65,
      speedRatio: 0,
    };
  }

  if (agent.action === 'foraging' || agent.action === 'healing') {
    const wave = Math.sin(agent.actionProgress);
    const lag = Math.sin(agent.actionProgress - 0.35);
    return {
      hopY: Math.max(0, wave) * 1.2,
      swayX: 0,
      bodyTilt: elderTilt + wave * 0.06,
      stretchX: 1,
      stretchY: 1 + wave * 0.02,
      toolSwing: agent.action === 'healing' ? -0.18 + wave * 0.22 : wave * 0.35,
      toolThrust: 0,
      shadowScale: 1,
      stridePhase: 0,
      headLagY: -lag * 0.5,
      headTilt: -lag * 0.02,
      capeTilt: -wave * 0.03,
      speedRatio: 0,
    };
  }

  if (agent.action === 'fishing') {
    const sway = Math.sin(animTime * 2.1 + agent.x * 0.05);
    return {
      hopY: 0,
      swayX: 0,
      bodyTilt: elderTilt + 0.04 + sway * 0.02,
      stretchX: 1,
      stretchY: 1 + sway * 0.012,
      toolSwing: 0.08 + sway * 0.09,
      toolThrust: 0,
      shadowScale: 1,
      stridePhase: 0,
      headLagY: Math.sin(animTime * 2.1 + agent.x * 0.05 - 0.35) * 0.35,
      headTilt: sway * 0.012,
      capeTilt: Math.sin(animTime * 1.7 + agent.x * 0.05) * 0.02,
      speedRatio: 0,
    };
  }

  // Respiração calma em repouso/socializando (squash & stretch sutil + folga no chapéu/capa)
  const idleBreath = Math.sin(animTime * 2.4 + agent.x * 0.13);
  const idleFollow = Math.sin(animTime * 2.4 + agent.x * 0.13 - 0.35);
  return {
    hopY: 0,
    swayX: coldShiver,
    bodyTilt: elderTilt + coldHunch + stormLean * 0.65 + heatSlump + idleBreath * 0.012,
    stretchX: 1 - idleBreath * 0.014,
    stretchY: (1 + idleBreath * 0.018) * envStretchY,
    toolSwing: idleBreath * 0.03,
    toolThrust: 0,
    shadowScale: 1,
    stridePhase: 0,
    headLagY: idleFollow * 0.45,
    headTilt: idleFollow * 0.014,
    capeTilt: Math.sin(animTime * 1.85 + agent.x * 0.07) * 0.022,
    speedRatio: 0,
  };
}

function drawAnchoredSprite(
  ctx: CanvasRenderingContext2D,
  sprite: ProcessedSprite,
  anchor: LayerAnchor,
  bodyH: number,
  extraScale = 1,
  flipX = false,
  extraScaleX = 1,
  extraRot = 0
): void {
  const aspect = sprite.width / Math.max(1, sprite.height);
  let drawW: number;
  let drawH: number;

  if (anchor.w !== undefined) {
    drawW = anchor.w * bodyH * extraScale * extraScaleX;
    drawH = (anchor.w * bodyH * extraScale) / Math.max(0.05, aspect);
  } else {
    drawH = (anchor.h ?? 0.45) * bodyH * extraScale;
    drawW = drawH * aspect * extraScaleX;
  }

  const cx = anchor.cx * bodyH;
  const cy = anchor.cy * bodyH;
  const totalRot = (anchor.rot ?? 0) + extraRot;

  if (totalRot || flipX) {
    ctx.save();
    ctx.translate(cx, cy);
    if (totalRot) ctx.rotate(totalRot);
    if (flipX) ctx.scale(-1, 1);
    ctx.drawImage(sprite.source, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    ctx.restore();
  } else {
    ctx.drawImage(sprite.source, cx - drawW * 0.5, cy - drawH * 0.5, drawW, drawH);
  }
}

export function getHairSpriteKey(style: Agent['appearance']['hairStyle']): SpriteKey {
  switch (style) {
    case 'braids':
      return 'hair_braids';
    case 'long':
      return 'hair_long';
    case 'bun':
      return 'hair_bun';
    case 'curly':
      return 'hair_curly';
    case 'male_spiky':
      return 'hair_male_spiky';
    case 'male_undercut':
      return 'hair_male_undercut';
    case 'male_swept':
      return 'hair_male_swept';
    case 'female_ponytail':
      return 'hair_female_ponytail';
    case 'female_bob':
      return 'hair_female_bob';
    case 'female_sidebraid':
      return 'hair_female_sidebraid';
    case 'short':
    default:
      return 'hair_short';
  }
}

export function getHairAnchor(style: Agent['appearance']['hairStyle']): LayerAnchor {
  switch (style) {
    case 'braids':
      return PAPER_DOLL_ANCHORS.hair_braids;
    case 'long':
      return PAPER_DOLL_ANCHORS.hair_long;
    case 'bun':
      return PAPER_DOLL_ANCHORS.hair_bun;
    case 'curly':
      return PAPER_DOLL_ANCHORS.hair_curly;
    case 'male_spiky':
      return PAPER_DOLL_ANCHORS.hair_male_spiky;
    case 'male_undercut':
      return PAPER_DOLL_ANCHORS.hair_male_undercut;
    case 'male_swept':
      return PAPER_DOLL_ANCHORS.hair_male_swept;
    case 'female_ponytail':
      return PAPER_DOLL_ANCHORS.hair_female_ponytail;
    case 'female_bob':
      return PAPER_DOLL_ANCHORS.hair_female_bob;
    case 'female_sidebraid':
      return PAPER_DOLL_ANCHORS.hair_female_sidebraid;
    case 'short':
    default:
      return PAPER_DOLL_ANCHORS.hair_short;
  }
}

function getClanCapeSprite(clanCrest: ClanCrest | null): ProcessedSprite | null {
  if (clanCrest?.primaryColor) {
    return (
      getTintedAgentSprite('back_cape', 'cape_clan', clanCrest.primaryColor) ??
      getLoadedSprite('back_cape')
    );
  }
  return getLoadedSprite('back_cape');
}

/**
 * Desenha equipamento traseiro (aljava pintada para Caçadores; bolsas/cestos vetoriais limpos
 * para outras profissões sem sprite no Pack 2).
 */
function drawPaperDollBack(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  bodyH: number,
  isClanLeader = false,
  clanCrest: ClanCrest | null = null,
  isCaravanTraveler = false,
  capeTilt = 0
): void {
  if (agent.lifeStage === 'child' || agent.lifeStage === 'youth') return;

  const hasCape =
    isClanLeader ||
    agent.equipment?.armorTier === 'iron' ||
    agent.mastery === 'Mestre';

  // Bolsas/cestos vetoriais ficam atrás da capa quando o habitante usa manto heroico,
  // evitando um bloco 2D colado por cima das dobras esvoaçantes.
  // Mochila de mercador (`back_merchant_pack`) é exclusiva do Viajante da Caravana (v0.25.3).
  if (isCaravanTraveler) {
    const merchantPack = getLoadedSprite('back_merchant_pack');
    if (merchantPack) {
      drawAnchoredSprite(ctx, merchantPack, PAPER_DOLL_ANCHORS.back_merchant_pack, bodyH, 1, false, 1, capeTilt * 0.6);
    }
  } else if (agent.profession !== 'Caçador') {
    const bx = -0.155 * bodyH;
    const by = -0.53 * bodyH;
    ctx.save();
    ctx.translate(bx, by);
    if (capeTilt) ctx.rotate(capeTilt * 0.55);
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1.1, bodyH * 0.022);

    if (agent.profession === 'Construtor' || agent.profession === 'Sobrevivente') {
      ctx.fillStyle = '#996D43';
      ctx.beginPath();
      ctx.roundRect(-bodyH * 0.06, -bodyH * 0.09, bodyH * 0.12, bodyH * 0.18, bodyH * 0.035);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#C89B62';
      ctx.fillRect(-bodyH * 0.048, -bodyH * 0.075, bodyH * 0.096, bodyH * 0.045);
    } else if (agent.profession === 'Pescador') {
      ctx.fillStyle = '#C49A58';
      ctx.beginPath();
      ctx.roundRect(-bodyH * 0.055, -bodyH * 0.06, bodyH * 0.11, bodyH * 0.15, bodyH * 0.03);
      ctx.fill();
      ctx.stroke();
    } else if (agent.profession === 'Fazendeiro' || agent.profession === 'Curandeiro') {
      ctx.fillStyle = agent.profession === 'Curandeiro' ? '#497366' : '#A97C4B';
      ctx.beginPath();
      ctx.arc(0, bodyH * 0.05, bodyH * 0.065, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  if (hasCape) {
    const cape = getClanCapeSprite(clanCrest);
    if (cape) {
      drawAnchoredSprite(ctx, cape, PAPER_DOLL_ANCHORS.back_cape, bodyH, 1, false, 1, capeTilt);
    }
  }

  if (agent.profession === 'Caçador') {
    const quiver = getLoadedSprite('back_quiver');
    if (quiver) {
      drawAnchoredSprite(ctx, quiver, PAPER_DOLL_ANCHORS.back_quiver, bodyH, 1, false, 1, capeTilt * 0.72);
    }
  }
}

/**
 * Overlays faciais mínimos e limpos sobre o rosto pintado:
 * - Pálpebras fechadas quando dormindo (`sleeping`)
 * - Micro-detalhes procedurais (sardas / pintas charmosas por hash determinístico)
 * - Cicatriz de batalha quando possui `Cicatrizado` ou `Veterano`
 * - Pintura de guerra / marcas de clã para líderes, mestres e combatentes corajosos
 */
function drawFaceMicroOverlays(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  bodyH: number,
  expression: AgentExpression,
  isClanLeader = false,
  clanCrest: ClanCrest | null = null
): void {
  if (expression === 'sleeping') {
    const ey = -0.844 * bodyH;
    const rEye = bodyH * 0.022;
    ctx.save();
    ctx.fillStyle = agent.appearance.skinTone;
    ctx.beginPath();
    ctx.ellipse(-0.008 * bodyH, ey, rEye * 1.15, rEye * 1.15, 0, 0, Math.PI * 2);
    ctx.ellipse(0.066 * bodyH, ey, rEye * 1.05, rEye * 1.15, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1, bodyH * 0.018);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-0.028 * bodyH, ey + rEye * 0.15);
    ctx.quadraticCurveTo(-0.008 * bodyH, ey + rEye * 0.85, 0.012 * bodyH, ey + rEye * 0.15);
    ctx.moveTo(0.048 * bodyH, ey + rEye * 0.15);
    ctx.quadraticCurveTo(0.066 * bodyH, ey + rEye * 0.85, 0.084 * bodyH, ey + rEye * 0.15);
    ctx.stroke();
    ctx.restore();
  }

  // Micro-detalhes procedurais com custo O(1) e determinísticos pelo hash do ID
  let hash = 0;
  for (let i = 0; i < agent.id.length; i++) {
    hash = (hash * 31 + agent.id.charCodeAt(i)) | 0;
  }
  const faceVar = Math.abs(hash) % 4;

  if (faceVar === 1) {
    // Sardas no nariz e maçãs do rosto
    ctx.save();
    ctx.fillStyle = 'rgba(139, 74, 43, 0.38)';
    const fy = -0.825 * bodyH;
    ctx.beginPath();
    ctx.arc(-0.012 * bodyH, fy, 0.65, 0, Math.PI * 2);
    ctx.arc(0.015 * bodyH, fy + 0.004 * bodyH, 0.7, 0, Math.PI * 2);
    ctx.arc(-0.024 * bodyH, fy + 0.008 * bodyH, 0.6, 0, Math.PI * 2);
    ctx.arc(0.032 * bodyH, fy + 0.007 * bodyH, 0.65, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (faceVar === 2) {
    // Pinta discreta / beauty mark
    ctx.save();
    ctx.fillStyle = 'rgba(74, 48, 34, 0.68)';
    ctx.beginPath();
    ctx.arc(0.036 * bodyH, -0.805 * bodyH, 0.75, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Cicatriz de combate para Cicatrizado ou Veterano
  if (hasAcquiredTrait(agent, 'Cicatrizado') || hasAcquiredTrait(agent, 'Veterano')) {
    const sx = -0.044 * bodyH;
    const sy = -0.822 * bodyH;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(246, 224, 206, 0.55)';
    ctx.lineWidth = Math.max(1.2, bodyH * 0.022);
    ctx.beginPath();
    ctx.moveTo(sx - bodyH * 0.022, sy - bodyH * 0.032);
    ctx.lineTo(sx + bodyH * 0.028, sy + bodyH * 0.026);
    ctx.stroke();

    ctx.strokeStyle = '#8F4336';
    ctx.lineWidth = Math.max(0.95, bodyH * 0.016);
    ctx.beginPath();
    ctx.moveTo(sx - bodyH * 0.022, sy - bodyH * 0.032);
    ctx.lineTo(sx + bodyH * 0.028, sy + bodyH * 0.026);
    ctx.stroke();
    ctx.restore();
  }

  // Pintura de guerra / marcas de clã em líderes, mestres e combatentes corajosos
  const hasWarPaint =
    isClanLeader ||
    agent.mastery === 'Mestre' ||
    agent.personality === 'Corajoso' ||
    agent.personality === 'Ambicioso';

  if (hasWarPaint && agent.species !== 'goblin') {
    const paintColor = clanCrest?.primaryColor ?? '#8B3A2B';
    ctx.save();
    ctx.strokeStyle = paintColor;
    ctx.lineWidth = Math.max(1, bodyH * 0.014);
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.78;
    const px = -0.046 * bodyH;
    const py = -0.835 * bodyH;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + bodyH * 0.022, py + bodyH * 0.012);
    ctx.moveTo(px - bodyH * 0.004, py + bodyH * 0.016);
    ctx.lineTo(px + bodyH * 0.018, py + bodyH * 0.028);
    ctx.stroke();
    ctx.restore();
  }

  // Overlays micro-anatômicos discretos por raça civilizada (v0.28.0c)
  if (agent.species === 'human' && agent.race) {
    if (agent.race === 'elf') {
      // Orelhas pontudas elfas saindo discretamente nas têmporas
      ctx.save();
      ctx.strokeStyle = INK;
      ctx.fillStyle = agent.appearance.skinTone;
      ctx.lineWidth = Math.max(0.9, bodyH * 0.016);
      ctx.lineJoin = 'round';
      const earY = -0.835 * bodyH;
      // Orelha esquerda
      ctx.beginPath();
      ctx.moveTo(-0.055 * bodyH, earY);
      ctx.lineTo(-0.088 * bodyH, earY - 0.028 * bodyH);
      ctx.lineTo(-0.055 * bodyH, earY + 0.018 * bodyH);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Orelha direita
      ctx.beginPath();
      ctx.moveTo(0.085 * bodyH, earY);
      ctx.lineTo(0.118 * bodyH, earY - 0.028 * bodyH);
      ctx.lineTo(0.085 * bodyH, earY + 0.018 * bodyH);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (agent.race === 'orc') {
      // Presas inferiores voltadas para cima saindo do lábio
      ctx.save();
      ctx.strokeStyle = '#2B3322';
      ctx.fillStyle = '#F5F5ED';
      ctx.lineWidth = Math.max(0.8, bodyH * 0.014);
      const mouthY = -0.792 * bodyH;
      // Presa esquerda
      ctx.beginPath();
      ctx.moveTo(-0.018 * bodyH, mouthY);
      ctx.lineTo(-0.015 * bodyH, mouthY - 0.024 * bodyH);
      ctx.lineTo(-0.008 * bodyH, mouthY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Presa direita
      ctx.beginPath();
      ctx.moveTo(0.038 * bodyH, mouthY);
      ctx.lineTo(0.045 * bodyH, mouthY - 0.024 * bodyH);
      ctx.lineTo(0.048 * bodyH, mouthY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Sobrancelha ossuda proeminente
      ctx.strokeStyle = 'rgba(40, 52, 30, 0.72)';
      ctx.lineWidth = Math.max(1.1, bodyH * 0.022);
      ctx.beginPath();
      ctx.moveTo(-0.035 * bodyH, -0.858 * bodyH);
      ctx.lineTo(0.075 * bodyH, -0.858 * bodyH);
      ctx.stroke();
      ctx.restore();
    } else if (agent.race === 'dwarf') {
      // Barba densa rústica para homens anões
      if (agent.gender === 'male' && agent.lifeStage !== 'child') {
        ctx.save();
        ctx.fillStyle = agent.appearance.hairColor;
        ctx.strokeStyle = INK;
        ctx.lineWidth = Math.max(0.9, bodyH * 0.016);
        const chinY = -0.765 * bodyH;
        ctx.beginPath();
        ctx.moveTo(-0.045 * bodyH, chinY);
        ctx.quadraticCurveTo(0.015 * bodyH, chinY + 0.095 * bodyH, 0.075 * bodyH, chinY);
        ctx.quadraticCurveTo(0.015 * bodyH, chinY + 0.045 * bodyH, -0.045 * bodyH, chinY);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }
  }
}

/**
 * Desenha a ferramenta ou item na mão frontal:
 * - Usa os 5 sprites pintados do Pack 2 (`axe`, `hoe`, `fishing_rod`, `spear`, `staff`) com pivot no cabo
 * - Mantém fallback híbrido em Canvas 2D para itens sem sprite (`torch`, `hammer`, `basket`, `wood`, `food`)
 */
/**
 * Desenha a ferramenta/arma com origem exata na palma da mão `(0, 0)`.
 * Reutilizada tanto pelo Paper Doll (via `drawPaperDollTool`) quanto pelo
 * `HAND_SOCKET` hierárquico de `villagerRig.ts` (dentro da transformação do antebraço).
 */
export function drawToolAtHandOrigin(
  ctx: CanvasRenderingContext2D,
  item: HeldItem,
  weaponTier: 'wood' | 'stone' | 'iron',
  bodyH: number,
  motion: ProceduralMotion,
  animTime: number,
  isActivelyFishing: boolean,
  isActivelyHunting: boolean,
  isElderIdle: boolean,
  isGoblinShaman = false,
  weaponSpriteKey?: string,
  options?: {
    /** Se falso (HAND_SOCKET na palma), ignora handOffsetX/Y legados e usa (0,0) exato */
    usePaperDollHandOffset?: boolean;
    /** Multiplicador de swing local (menor quando o antebraço articulado já executa o giro) */
    swingScale?: number;
    /** Desenha picareta ilustrada durante ação de mineração */
    isMining?: boolean;
  }
): void {
  const usePaperDollHandOffset = options?.usePaperDollHandOffset ?? true;
  const swingScale = options?.swingScale ?? 1;
  const isMining = options?.isMining ?? false;

  // Picareta ilustrada (`tool_pickaxe.webp`) com pivô travado no cabo de couro durante mineração (`action === 'mining'`)
  if (isMining) {
    const pickaxeSprite =
      weaponTier !== 'iron'
        ? (getTintedAgentSprite(
            'tool_pickaxe',
            'blade_material',
            weaponTier === 'wood' ? '#9C6B3F' : '#7E878E'
          ) ?? getLoadedSprite('tool_pickaxe'))
        : getLoadedSprite('tool_pickaxe');
    if (pickaxeSprite) {
      const anchor = PAPER_DOLL_ANCHORS.tools.pickaxe;
      const drawW = anchor.size * bodyH;
      const drawH = drawW * (pickaxeSprite.height / Math.max(1, pickaxeSprite.width));
      ctx.save();
      ctx.translate(
        (usePaperDollHandOffset ? anchor.handOffsetX * bodyH : 0) + motion.toolThrust,
        usePaperDollHandOffset ? anchor.handOffsetY * bodyH : 0
      );
      ctx.rotate(anchor.baseAngle + motion.toolSwing * swingScale);
      ctx.drawImage(
        pickaxeSprite.source,
        -drawW * anchor.gripX,
        -drawH * anchor.gripY,
        drawW,
        drawH
      );
      ctx.restore();
      return;
    }

    // Fallback vetorial apenas enquanto `tool_pickaxe.webp` finaliza a decodificação inicial
    const s = bodyH / 38;
    ctx.save();
    ctx.scale(s, s);
    ctx.rotate(0.22 + motion.toolSwing * swingScale);
    ctx.fillStyle = '#8F5D34';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.roundRect(-1.25, -11.2, 2.5, 14.2, 1.0);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = weaponTier === 'iron' ? '#A4AEB6' : '#7C858C';
    ctx.beginPath();
    ctx.moveTo(-7.2, -8.8);
    ctx.quadraticCurveTo(0, -13.2, 7.4, -8.6);
    ctx.lineTo(5.6, -7.2);
    ctx.quadraticCurveTo(0, -10.2, -5.5, -7.4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (item === 'none') {
    if (isElderIdle) {
      const caneSprite = getLoadedSprite('item_walking_cane');
      if (caneSprite) {
        const drawH = bodyH * 0.56;
        const drawW = drawH * (caneSprite.width / Math.max(1, caneSprite.height));
        ctx.save();
        ctx.translate(bodyH * 0.04, -bodyH * 0.06);
        ctx.rotate(0.08);
        ctx.drawImage(caneSprite.source, -drawW * 0.42, -drawH * 0.14, drawW, drawH);
        ctx.restore();
      } else {
        ctx.save();
        ctx.strokeStyle = '#6E472A';
        ctx.lineWidth = Math.max(1.8, bodyH * 0.042);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(bodyH * 0.02, -bodyH * 0.12);
        ctx.lineTo(bodyH * 0.055, bodyH * 0.42);
        ctx.stroke();
        ctx.restore();
      }
    }
    return;
  }

  const spriteConfigMap: Partial<
    Record<
      HeldItem,
      {
        anchorKey:
          | 'axe'
          | 'hoe'
          | 'fishing_rod'
          | 'spear'
          | 'staff'
          | 'bow'
          | 'sword'
          | 'dagger'
          | 'mace'
          | 'crossbow'
          | 'greataxe';
        spriteKey: SpriteKey;
        fallbackSpriteKey?: SpriteKey;
        tintableBlade?: boolean;
      }
    >
  > = {
    axe: { anchorKey: 'axe', spriteKey: 'tool_axe' },
    hoe: { anchorKey: 'hoe', spriteKey: 'tool_hoe' },
    fishing_rod: { anchorKey: 'fishing_rod', spriteKey: 'tool_fishing_rod' },
    spear: { anchorKey: 'spear', spriteKey: 'tool_spear', tintableBlade: true },
    staff: { anchorKey: 'staff', spriteKey: 'tool_staff' },
    bow: { anchorKey: 'bow', spriteKey: 'weapon_bow' },
    sword: { anchorKey: 'sword', spriteKey: 'weapon_sword', tintableBlade: true },
    dagger: { anchorKey: 'dagger', spriteKey: 'weapon_dagger', tintableBlade: true },
    mace: { anchorKey: 'mace', spriteKey: 'weapon_mace', tintableBlade: true },
    crossbow: {
      anchorKey: 'crossbow',
      spriteKey: 'weapon_crossbow',
      fallbackSpriteKey: 'weapon_bow',
    },
    greataxe: {
      anchorKey: 'greataxe',
      spriteKey: 'weapon_greataxe',
      fallbackSpriteKey: 'tool_axe',
    },
  };
  const toolConfig = spriteConfigMap[item];

  if (toolConfig) {
    const isSunblade = item === 'sword' && weaponSpriteKey === 'weapon_sunblade';
    const isHalberd = item === 'spear' && weaponSpriteKey === 'weapon_halberd';
    const isForgedSpear = item === 'spear' && weaponSpriteKey === 'weapon_spear';
    const isArcaneStaff = item === 'staff' && weaponSpriteKey === 'weapon_staff';
    const toolKind = isHalberd ? 'halberd' : toolConfig.anchorKey;
    const resolvedSpriteKey: SpriteKey = isSunblade
      ? 'weapon_sunblade'
      : isHalberd
        ? 'weapon_halberd'
        : isForgedSpear
          ? 'weapon_spear'
          : isArcaneStaff
            ? 'weapon_staff'
            : toolConfig.spriteKey;
    // Sem tintagem destrutiva em weapon_staff, weapon_crossbow, weapon_greataxe, weapon_sunblade, weapon_halberd
    const allowBladeTint =
      !isSunblade &&
      !isHalberd &&
      !isArcaneStaff &&
      !isForgedSpear &&
      toolConfig.tintableBlade &&
      weaponTier !== 'iron';
    const sprite = allowBladeTint
      ? (getTintedAgentSprite(
          resolvedSpriteKey,
          'blade_material',
          weaponTier === 'wood' ? '#9C6B3F' : '#7E878E'
        ) ?? getLoadedSprite(resolvedSpriteKey))
      : (getLoadedSprite(resolvedSpriteKey) ??
          getLoadedSprite(toolConfig.spriteKey) ??
          (toolConfig.fallbackSpriteKey ? getLoadedSprite(toolConfig.fallbackSpriteKey) : null));
    if (sprite) {
      const anchor = PAPER_DOLL_ANCHORS.tools[toolKind];
      // Vara de pesca carregada inclinada sobre o ombro fora da margem; lança/espada/alabarda abaixada na estocada
      const effectiveSize =
        toolKind === 'fishing_rod' && !isActivelyFishing ? 0.54 : anchor.size;
      const effectiveBaseAngle =
        toolKind === 'fishing_rod' && !isActivelyFishing
          ? -0.68
          : (toolKind === 'spear' ||
                toolKind === 'halberd' ||
                toolKind === 'sword' ||
                toolKind === 'mace' ||
                toolKind === 'greataxe') &&
              isActivelyHunting
            ? 0.34
            : (toolKind === 'bow' || toolKind === 'crossbow') && isActivelyHunting
              ? 0.02
              : anchor.baseAngle;
      const effectiveHandOffsetX =
        toolKind === 'fishing_rod' && !isActivelyFishing
          ? 0.01
          : (toolKind === 'spear' || toolKind === 'halberd') && isActivelyHunting
            ? 0.05
            : (toolKind === 'bow' || toolKind === 'crossbow') && isActivelyHunting
              ? 0.06
              : anchor.handOffsetX;
      const effectiveHandOffsetY =
        toolKind === 'fishing_rod' && !isActivelyFishing ? -0.02 : anchor.handOffsetY;

      const drawW = effectiveSize * bodyH;
      const drawH = drawW * (sprite.height / Math.max(1, sprite.width));

      const effectiveThrust = toolKind === 'bow' || toolKind === 'crossbow' ? 0 : motion.toolThrust;
      const effectiveSwing =
        ((toolKind === 'bow' || toolKind === 'crossbow') && isActivelyHunting
          ? motion.toolSwing * 0.32
          : motion.toolSwing) * swingScale;

      ctx.save();
      ctx.translate(
        (usePaperDollHandOffset ? effectiveHandOffsetX * bodyH : 0) + effectiveThrust,
        usePaperDollHandOffset ? effectiveHandOffsetY * bodyH : 0
      );
      ctx.rotate(effectiveBaseAngle + effectiveSwing);

      const left = -drawW * anchor.gripX;
      const top = -drawH * anchor.gripY;

      // Flecha engatilhada discreta quando o caçador mira com o arco
      if (toolKind === 'bow' && isActivelyHunting) {
        const pull = 0.04 + Math.max(0, -motion.toolSwing) * 0.14;
        ctx.strokeStyle = '#6E4528';
        ctx.lineWidth = Math.max(1.2, bodyH * 0.024);
        ctx.beginPath();
        ctx.moveTo(left - bodyH * pull, 0);
        ctx.lineTo(left + drawW + bodyH * 0.12, 0);
        ctx.stroke();

        ctx.fillStyle = '#B8C0C6';
        ctx.beginPath();
        ctx.moveTo(left + drawW + bodyH * 0.16, 0);
        ctx.lineTo(left + drawW + bodyH * 0.1, -bodyH * 0.022);
        ctx.lineTo(left + drawW + bodyH * 0.1, bodyH * 0.022);
        ctx.closePath();
        ctx.fill();
      }

      // Brilho âmbar (humano) ou esmeralda mágico (Xamã Goblin) no cristal do cajado
      if (toolKind === 'staff') {
        const glow = 0.8 + Math.sin(animTime * 4.8) * 0.2;
        const crystalX = left + drawW * 0.72;
        const crystalY = top + drawH * 0.22;
        ctx.fillStyle = isGoblinShaman
          ? `rgba(74, 222, 128, ${(0.28 * glow).toFixed(2)})`
          : `rgba(244, 214, 118, ${(0.20 * glow).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(crystalX, crystalY, bodyH * (isGoblinShaman ? 0.12 : 0.095) * glow, 0, Math.PI * 2);
        ctx.fill();
      }

      if (isSunblade) {
        const sunPulse = 0.76 + 0.24 * Math.sin(animTime * 4.5);
        ctx.fillStyle = `rgba(255, 212, 92, ${(0.18 * sunPulse).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(left + drawW * 0.65, top + drawH * 0.35, bodyH * 0.105 * sunPulse, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.drawImage(sprite.source, left, top, drawW, drawH);

      // Marola e linha dinâmica na água SOMENTE durante pesca ativa parado na margem
      if (toolKind === 'fishing_rod' && isActivelyFishing) {
        const tipX = left + drawW * 0.94;
        const tipY = top + drawH * 0.08;
        const bobberX = tipX + bodyH * 0.14;
        const bobberY = bodyH * 0.44 + Math.sin(animTime * 4.8) * 1.4;

        ctx.strokeStyle = 'rgba(245, 240, 224, 0.78)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.quadraticCurveTo(tipX + bodyH * 0.05, (tipY + bobberY) * 0.5, bobberX, bobberY);
        ctx.stroke();

        // Ondinha concêntrica na água ao redor da boia
        const ripplePhase = (animTime * 1.35) % 1;
        ctx.strokeStyle = `rgba(232, 245, 248, ${(0.55 * (1 - ripplePhase)).toFixed(2)})`;
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.ellipse(
          bobberX,
          bobberY + 1.5,
          3 + ripplePhase * 7.5,
          1.4 + ripplePhase * 3.1,
          0,
          0,
          Math.PI * 2
        );
        ctx.stroke();

        ctx.fillStyle = '#D64538';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.arc(bobberX, bobberY, 2.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      ctx.restore();
      return;
    }
  }

  // v0.35.0: Sprites ilustrados no HAND_SOCKET para tocha, martelo, cesto, madeira, maçã e carne
  const handItemSpriteSpecs: Partial<
    Record<
      HeldItem,
      {
        spriteKey: SpriteKey;
        widthRatio: number;
        gripX: number;
        gripY: number;
        baseAngle: number;
        offsetX?: number;
        offsetY?: number;
      }
    >
  > = {
    torch: {
      spriteKey: 'tool_torch',
      widthRatio: 0.34,
      gripX: 0.32,
      gripY: 0.76,
      baseAngle: 0.14,
    },
    hammer: {
      spriteKey: 'tool_hammer',
      widthRatio: 0.36,
      gripX: 0.28,
      gripY: 0.76,
      baseAngle: 0.24,
    },
    basket: {
      spriteKey: 'item_basket_berries',
      widthRatio: 0.34,
      gripX: 0.45,
      gripY: 0.24,
      baseAngle: 0.0,
      offsetY: 0.04,
    },
    wood: {
      spriteKey: 'item_wood_bundle',
      widthRatio: 0.44,
      gripX: 0.56,
      gripY: 0.58,
      baseAngle: -0.14,
      offsetX: -0.06,
    },
    food: {
      spriteKey: 'item_apple',
      widthRatio: 0.21,
      gripX: 0.48,
      gripY: 0.62,
      baseAngle: -0.08,
    },
    meat: {
      spriteKey: 'item_meat_cut',
      widthRatio: 0.30,
      gripX: 0.24,
      gripY: 0.56,
      baseAngle: -0.18,
    },
  };
  const handSpec = handItemSpriteSpecs[item];
  if (handSpec) {
    const handSprite = getLoadedSprite(handSpec.spriteKey);
    if (handSprite) {
      const drawW = handSpec.widthRatio * bodyH;
      const drawH = drawW * (handSprite.height / Math.max(1, handSprite.width));
      ctx.save();
      ctx.translate(
        (handSpec.offsetX ?? 0) * bodyH + (item === 'hammer' ? motion.toolThrust : 0),
        (handSpec.offsetY ?? 0) * bodyH
      );
      ctx.rotate(handSpec.baseAngle + motion.toolSwing * swingScale);

      const left = -drawW * handSpec.gripX;
      const top = -drawH * handSpec.gripY;

      if (item === 'torch') {
        const flk = 1 + Math.sin(animTime * 11) * 0.14;
        ctx.fillStyle = 'rgba(248, 162, 54, 0.24)';
        ctx.beginPath();
        ctx.arc(left + drawW * 0.62, top + drawH * 0.22, bodyH * 0.19 * flk, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.drawImage(handSprite.source, left, top, drawW, drawH);
      ctx.restore();
      return;
    }
  }

  // Fallback Canvas 2D apenas enquanto os sprites de mão ainda não finalizaram o download
  const s = bodyH / 38;
  ctx.save();
  ctx.scale(s, s);
  ctx.rotate(motion.toolSwing * swingScale);

  switch (item) {
    case 'torch': {
      ctx.strokeStyle = '#6E4528';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 4);
      ctx.lineTo(3.5, -8.5);
      ctx.stroke();

      const flk = 1 + Math.sin(animTime * 11) * 0.14;
      ctx.fillStyle = 'rgba(242, 140, 48, 0.28)';
      ctx.beginPath();
      ctx.arc(4, -11.2, 7.5 * flk, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#EE762D';
      ctx.beginPath();
      ctx.ellipse(4, -11.5, 3 * flk, 4.4 * flk, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFF0A8';
      ctx.beginPath();
      ctx.ellipse(4, -10.8, 1.6 * flk, 2.5 * flk, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'hammer': {
      // Martelo artesanal estilo ilustrado (pivot limpo no centro da mão + contorno #3b2f24)
      ctx.rotate(0.24);

      // Cabo de madeira torneado saindo da palma da mão
      ctx.fillStyle = '#8F5D34';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.roundRect(-1.35, -10.5, 2.7, 13.4, 1.1);
      ctx.fill();
      ctx.stroke();

      // Brilho quente lateral no cabo + faixa de couro na empunhadura
      ctx.fillStyle = '#B78452';
      ctx.fillRect(-0.55, -9.6, 0.85, 9.2);
      ctx.fillStyle = '#5D3B23';
      ctx.fillRect(-1.35, -1.6, 2.7, 2.8);

      // Cabeça chanfrada de ferro/pedra com luz superior e sombra inferior
      ctx.beginPath();
      ctx.moveTo(-4.8, -11.4);
      ctx.lineTo(4.2, -12.1);
      ctx.lineTo(5.6, -9.9);
      ctx.lineTo(4.2, -7.8);
      ctx.lineTo(-4.8, -8.3);
      ctx.closePath();
      ctx.fillStyle = '#757B80';
      ctx.fill();
      ctx.stroke();

      // Chanfro iluminado no topo da cabeça
      ctx.fillStyle = '#A6ACB0';
      ctx.beginPath();
      ctx.moveTo(-4.0, -10.9);
      ctx.lineTo(3.8, -11.45);
      ctx.lineTo(4.6, -10.1);
      ctx.lineTo(-4.0, -9.85);
      ctx.closePath();
      ctx.fill();

      // Amarração de corda entre cabo e cabeça
      ctx.strokeStyle = '#C9A46E';
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(-1.4, -8.4);
      ctx.lineTo(1.5, -9.9);
      ctx.moveTo(1.4, -8.4);
      ctx.lineTo(-1.4, -9.9);
      ctx.stroke();
      break;
    }

    case 'basket': {
      ctx.fillStyle = '#CB9752';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(2.2, 2.2, 5.5, 0, Math.PI);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(2.2, 1.6, 4.4, Math.PI, 0);
      ctx.stroke();

      ctx.fillStyle = '#C93836';
      ctx.beginPath();
      ctx.arc(0.6, 1.6, 1.6, 0, Math.PI * 2);
      ctx.arc(4.0, 1.7, 1.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'wood': {
      // Feixe de lenha abraçado próximo ao tronco/braços (apenas em transporte `delivering`)
      ctx.translate(-3.4, 0.8);
      ctx.rotate(-0.14);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.05;

      const drawLog = (lx: number, ly: number, fill: string) => {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.roundRect(lx, ly, 10.6, 3.6, 1.5);
        ctx.fill();
        ctx.stroke();

        // Corte transversal claro na ponta da tora
        ctx.fillStyle = '#DEC094';
        ctx.beginPath();
        ctx.ellipse(lx + 9.8, ly + 1.8, 1.25, 1.65, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      };

      drawLog(-4.4, -1.6, '#7E4F2F');
      drawLog(-3.8, -4.6, '#96623D');
      drawLog(-4.8, -7.2, '#865635');

      // Corda amarrando o feixe
      ctx.strokeStyle = '#D5B278';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(0.2, -7.2);
      ctx.lineTo(0.2, 2.0);
      ctx.stroke();
      break;
    }

    case 'food': {
      ctx.fillStyle = '#D4423A';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(1.5, -1, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#568A3E';
      ctx.beginPath();
      ctx.ellipse(2.5, -4.3, 2.1, 1.1, -0.4, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'meat': {
      // Corte de carne de caça com osso aparente
      ctx.rotate(-0.22);
      ctx.fillStyle = '#EFE3CC';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.roundRect(-4.6, -1.2, 4.8, 2.4, 1.1);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#AE3E34';
      ctx.beginPath();
      ctx.ellipse(2.2, -0.2, 4.4, 3.2, -0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#D98C78';
      ctx.beginPath();
      ctx.ellipse(3.6, -0.3, 1.4, 1.1, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    default:
      break;
  }

  ctx.restore();
}

/**
 * Desenha a ferramenta ou item na mão frontal do Paper Doll (traduz para `PAPER_DOLL_ANCHORS.hand`).
 */
function drawPaperDollTool(
  ctx: CanvasRenderingContext2D,
  item: HeldItem,
  weaponTier: 'wood' | 'stone' | 'iron',
  bodyH: number,
  motion: ProceduralMotion,
  animTime: number,
  isActivelyFishing: boolean,
  isActivelyHunting: boolean,
  isElderIdle: boolean,
  isGoblinShaman = false,
  weaponSpriteKey?: string,
  isMining = false
): void {
  const handX = PAPER_DOLL_ANCHORS.hand.x * bodyH;
  const handY = PAPER_DOLL_ANCHORS.hand.y * bodyH;
  ctx.save();
  ctx.translate(handX, handY);
  drawToolAtHandOrigin(
    ctx,
    item,
    weaponTier,
    bodyH,
    motion,
    animTime,
    isActivelyFishing,
    isActivelyHunting,
    isElderIdle,
    isGoblinShaman,
    weaponSpriteKey,
    { usePaperDollHandOffset: true, swingScale: 1, isMining }
  );
  ctx.restore();
}

function drawPaperDollOffhandShield(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  effectiveItem: HeldItem,
  bodyH: number,
  clanCrest: ClanCrest | null
): void {
  if (agent.lifeStage === 'child' || agent.lifeStage === 'youth') return;
  if (!agent.equipment?.hasShield) return;
  if (
    isWeaponTwoHanded(agent.equipment.weaponKind, agent.equipment.weaponTwoHanded) ||
    effectiveItem === 'bow' ||
    effectiveItem === 'crossbow' ||
    effectiveItem === 'greataxe'
  ) {
    return;
  }
  if (agent.action === 'resting' || agent.action === 'fishing') return;

  const isBuckler =
    agent.equipment.shieldKind === 'buckler' ||
    agent.equipment.shieldSpriteKey === 'offhand_buckler';

  if (isBuckler) {
    const bucklerSprite =
      getLoadedSprite('offhand_buckler') ?? getLoadedSprite('offhand_shield');
    if (!bucklerSprite) return;
    drawAnchoredSprite(ctx, bucklerSprite, PAPER_DOLL_ANCHORS.offhand_buckler, bodyH);
    return;
  }

  const shieldSprite = clanCrest
    ? (getClanShieldSprite(clanCrest) ?? getLoadedSprite('offhand_shield'))
    : (getTintedAgentSprite('offhand_shield', 'shield_crest', agent.appearance?.tunicColor || '#5B4B3A') ??
      getLoadedSprite('offhand_shield'));
  if (!shieldSprite) return;

  drawAnchoredSprite(ctx, shieldSprite, PAPER_DOLL_ANCHORS.offhand_shield, bodyH);
}

const BODY_TORSO_CROP_FRAC = 0.835; // Mascara os ~16.5% inferiores de body_base/body_goblin para pés articulados

function getBootPalette(
  agent: Agent,
  season: Season,
  isCaravanTraveler: boolean
): { boot: string; cuff: string; leg: string } {
  if (agent.species === 'goblin') {
    const isHob = agent.goblinRole === 'hobgoblin';
    return {
      boot: isHob ? '#3E332C' : '#536243',
      cuff: isHob ? '#697178' : '#6A513B',
      leg: agent.appearance?.skinTone || '#6F8F4F',
    };
  }
  if (agent.species === 'bandit') {
    return { boot: '#382F29', cuff: '#594639', leg: '#4D423A' };
  }
  if (isCaravanTraveler) {
    return { boot: '#5A3C26', cuff: '#8E643E', leg: '#4E3E32' };
  }
  if (agent.equipment?.armorTier === 'iron' && (agent.lifeStage === 'adult' || agent.lifeStage === 'elder')) {
    return { boot: '#566068', cuff: '#7E8892', leg: '#4A525A' };
  }
  if (agent.race === 'elf') {
    return { boot: '#46583E', cuff: '#6C8054', leg: '#4D5C43' };
  }
  if (agent.race === 'dwarf') {
    return { boot: '#473C34', cuff: '#766A62', leg: '#4A3E36' };
  }
  if (agent.race === 'orc') {
    return { boot: '#4B3626', cuff: '#6F553C', leg: '#4F5A42' };
  }
  if (season === 'Inverno') {
    return { boot: '#4A382B', cuff: '#D6CCB9', leg: '#483D35' };
  }
  return { boot: '#5C3E2A', cuff: '#7F5A3E', leg: '#54463C' };
}

function drawSingleArticulatedBoot(
  ctx: CanvasRenderingContext2D,
  hipX: number,
  hipY: number,
  footX: number,
  footY: number,
  rot: number,
  bodyH: number,
  palette: { boot: string; cuff: string; leg: string },
  isBack: boolean,
  isGoblin: boolean
): void {
  const rx = bodyH * (isGoblin ? 0.068 : 0.056);
  const ry = bodyH * (isGoblin ? 0.033 : 0.029);

  ctx.save();
  // Perna curta conectando quadril mascarado ao cano da bota
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.5, bodyH * 0.072);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(hipX, hipY);
  ctx.lineTo(footX * 0.72, footY - ry * 0.65);
  ctx.stroke();

  ctx.strokeStyle = isBack ? '#3E332B' : palette.leg;
  ctx.lineWidth = Math.max(1.1, bodyH * 0.048);
  ctx.beginPath();
  ctx.moveTo(hipX, hipY);
  ctx.lineTo(footX * 0.72, footY - ry * 0.65);
  ctx.stroke();

  // Botinha/pé articulado orientado na passada
  ctx.translate(footX, footY);
  if (rot) ctx.rotate(rot);

  ctx.fillStyle = palette.boot;
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(0.95, bodyH * 0.018);
  ctx.beginPath();
  ctx.ellipse(rx * 0.22, -ry * 0.7, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Cano / dobra superior da bota
  ctx.fillStyle = palette.cuff;
  ctx.beginPath();
  ctx.roundRect(-rx * 0.52, -ry * 1.65, rx * 0.92, ry * 0.72, ry * 0.25);
  ctx.fill();

  if (isBack) {
    ctx.fillStyle = 'rgba(28, 22, 18, 0.2)';
    ctx.beginPath();
    ctx.ellipse(rx * 0.22, -ry * 0.7, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function computeArticulatedFootOffsets(
  agent: Agent,
  bodyH: number,
  motion: ProceduralMotion,
  isGoblin: boolean
): {
  backX: number;
  backY: number;
  backRot: number;
  frontX: number;
  frontY: number;
  frontRot: number;
} {
  const speed = Math.hypot(agent.vx, agent.vy);
  const isMoving = speed > 4 && agent.action !== 'unconscious';
  const rhythm = getRaceMotionRhythm(agent.species, agent.race, agent.goblinRole);
  const baseBackX = -0.028 * bodyH;
  const baseFrontX = 0.038 * bodyH;
  const restY = -0.004 * bodyH;

  if (!isMoving) {
    return {
      backX: baseBackX,
      backY: restY,
      backRot: 0,
      frontX: baseFrontX,
      frontY: restY,
      frontRot: 0,
    };
  }

  const energy = agent.needs?.energy ?? 80;
  const energyFactor = energy < 30 ? 0.72 : 0.86 + Math.min(1, energy / 100) * 0.22;
  const speedRatio = motion.speedRatio ?? Math.min(1.25, speed / 42);
  const phase = motion.stridePhase ?? agent.walkPhase * rhythm.cadenceMult;
  const wave = Math.sin(phase);
  const cosWave = Math.cos(phase);
  const strideAmp =
    bodyH * (isGoblin ? 0.088 : 0.076) * rhythm.strideAmpMult * (0.55 + speedRatio * 0.45) * energyFactor;
  const liftAmp = bodyH * (isGoblin ? 0.052 : 0.044) * energyFactor;

  return {
    backX: baseBackX - wave * strideAmp,
    backY: restY - Math.max(0, -cosWave) * liftAmp,
    backRot: -cosWave * 0.22,
    frontX: baseFrontX + wave * strideAmp,
    frontY: restY - Math.max(0, cosWave) * liftAmp,
    frontRot: cosWave * 0.22,
  };
}

/**
 * Monta as 6 camadas do Paper Doll em um contexto já posicionado na base dos pés `(0, 0)`
 * e orientado para a direita (`+X` = frente).
 * Retorna `true` se o Paper Doll pintado foi desenhado; `false` se `body_base` ainda não carregou.
 */
export function drawPaperDollLayers(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  season: Season,
  bodyH: number,
  expression: AgentExpression,
  motion: ProceduralMotion,
  animTime: number,
  includeTool = true,
  clanCrest: ClanCrest | null = null,
  isClanLeader = false,
  options?: { isCaravanTraveler?: boolean }
): boolean {
  const capeTilt = motion.capeTilt ?? 0;
  const headLagY = motion.headLagY ?? 0;
  const headTilt = motion.headTilt ?? 0;

  if (agent.species === 'goblin') {
    const goblinBody = getLoadedSprite('body_goblin');
    const goblinOutfit = getLoadedSprite('outfit_goblin');
    if (!goblinBody || !goblinOutfit) return false;

    const isShaman = agent.goblinRole === 'shaman';
    const isArcher = agent.goblinRole === 'archer';
    const isHobgoblin = agent.goblinRole === 'hobgoblin';
    const feet = computeArticulatedFootOffsets(agent, bodyH, motion, true);
    const palette = getBootPalette(agent, season, false);

    // 1. Aljava nas costas para Arqueiros Goblins (com inclinação proporcional à velocidade)
    if (includeTool && isArcher) {
      const quiver = getLoadedSprite('back_quiver');
      if (quiver) {
        drawAnchoredSprite(ctx, quiver, PAPER_DOLL_ANCHORS.goblin_quiver, bodyH, 1, false, 1, capeTilt * 0.72);
      }
    }

    // 2A. Pé traseiro articulado + recorte superior do corpo goblin (mascara pés estáticos inferiores)
    drawSingleArticulatedBoot(
      ctx,
      -0.025 * bodyH,
      -0.185 * bodyH,
      feet.backX,
      feet.backY,
      feet.backRot,
      bodyH,
      palette,
      true,
      true
    );

    const bodyW = bodyH * (goblinBody.width / Math.max(1, goblinBody.height));
    const torsoSrcH = Math.max(1, Math.round(goblinBody.height * BODY_TORSO_CROP_FRAC));
    const torsoDrawH = bodyH * (torsoSrcH / goblinBody.height);
    ctx.drawImage(
      bodyBodySource(goblinBody),
      0,
      0,
      goblinBody.width,
      torsoSrcH,
      -bodyW * 0.5,
      -bodyH,
      bodyW,
      torsoDrawH
    );

    // 2B. Pé frontal articulado (antes da tanga/armadura)
    drawSingleArticulatedBoot(
      ctx,
      0.03 * bodyH,
      -0.185 * bodyH,
      feet.frontX,
      feet.frontY,
      feet.frontRot,
      bodyH,
      palette,
      false,
      true
    );

    // 3. Traje tribal de couro/trapos ou armadura do Hobgoblin Chefe de Guerra
    const hobArmor = isHobgoblin ? getLoadedSprite('armor_hobgoblin') : null;
    if (hobArmor) {
      drawAnchoredSprite(ctx, hobArmor, PAPER_DOLL_ANCHORS.armor_hobgoblin, bodyH, 1, true);
    } else {
      drawAnchoredSprite(ctx, goblinOutfit, PAPER_DOLL_ANCHORS.outfit_goblin, bodyH, 1, true);
    }

    // 4. Cocar do Xamã ou elmo de ferro do Hobgoblin (com follow-through sutil)
    if (isHobgoblin || isShaman) {
      ctx.save();
      if (headLagY || headTilt) {
        ctx.translate(0, -0.78 * bodyH + headLagY);
        if (headTilt) ctx.rotate(headTilt);
        ctx.translate(0, 0.78 * bodyH);
      }
      if (isHobgoblin) {
        const hobHelm = getLoadedSprite('hat_hobgoblin_helm');
        if (hobHelm) {
          drawAnchoredSprite(ctx, hobHelm, PAPER_DOLL_ANCHORS.hat_hobgoblin_helm, bodyH);
        }
      } else if (isShaman) {
        const shamanHat = getLoadedSprite('hat_shaman');
        if (shamanHat) {
          drawAnchoredSprite(ctx, shamanHat, PAPER_DOLL_ANCHORS.hat_shaman, bodyH);
        }
      }
      ctx.restore();
    }

    // 5. Escudo secundário e arma/ferramenta tribal na mão frontal
    if (includeTool) {
      const effectiveItem: HeldItem =
        agent.heldItem !== 'none'
          ? agent.heldItem
          : agent.action === 'resting'
            ? 'none'
            : agent.lifeStage === 'child'
              ? 'dagger'
              : getGoblinHeldItem(agent);

      const isMoving = Math.hypot(agent.vx, agent.vy) > 4;
      const isActivelyFighting =
        (agent.action === 'hunting' || agent.action === 'raiding' || agent.action === 'defending') &&
        !isMoving;

      if (
        agent.equipment?.hasShield &&
        effectiveItem !== 'bow' &&
        !isArcher &&
        agent.action !== 'resting'
      ) {
        const tribalColor = agent.appearance?.tunicAccent || '#9E3428';
        const shieldSprite =
          getTintedAgentSprite('offhand_shield', 'shield_crest', tribalColor) ??
          getLoadedSprite('offhand_shield');
        if (shieldSprite) {
          drawAnchoredSprite(ctx, shieldSprite, PAPER_DOLL_ANCHORS.goblin_shield, bodyH);
        }
      }

      drawPaperDollTool(
        ctx,
        effectiveItem,
        agent.equipment?.weaponTier ?? 'wood',
        bodyH,
        motion,
        animTime,
        false,
        isActivelyFighting,
        false,
        isShaman
      );
    }

    return true;
  }

  const racialBodyKey: SpriteKey | null =
    agent.race === 'elf' && getLoadedSprite('body_elf')
      ? 'body_elf'
      : agent.race === 'dwarf' && getLoadedSprite('body_dwarf')
        ? 'body_dwarf'
        : agent.race === 'orc' && getLoadedSprite('body_orc')
          ? 'body_orc'
          : null;
  const bodySprite = racialBodyKey
    ? (getTintedAgentSprite(racialBodyKey, 'skin', agent.appearance.skinTone) ?? getLoadedSprite(racialBodyKey))
    : getTintedAgentSprite('body_base', 'skin', agent.appearance.skinTone);
  if (!bodySprite) return false;

  const isWinter = season === 'Inverno';
  const outfitKey = getSeasonalOutfitKey(season);
  const clanColor = clanCrest?.primaryColor ?? null;
  const outfitSprite = clanColor
    ? (getTintedAgentSprite(outfitKey, 'outfit_clan', clanColor) ?? getLoadedSprite(outfitKey))
    : outfitKey === 'outfit_summer'
      ? getTintedAgentSprite('outfit_summer', 'tunic_soft', agent.appearance.tunicColor)
      : getLoadedSprite(outfitKey);
  // Nunca renderiza apenas o body_base nu caso a túnica ainda esteja decodificando
  if (!outfitSprite) return false;

  const isAdultLike = agent.lifeStage === 'adult' || agent.lifeStage === 'elder';
  const isCaravanTraveler = Boolean(options?.isCaravanTraveler);
  const isProphet = !isCaravanTraveler && isSacredProphet(agent);
  const armorTier = isAdultLike && !isProphet ? (agent.equipment?.armorTier ?? 'none') : 'none';
  const armorSpriteKey = isAdultLike && !isProphet ? agent.equipment?.armorSpriteKey : undefined;
  const armorCategory =
    armorTier === 'none'
      ? 'none'
      : inferArmorCategory({
          armorCategory: agent.equipment?.armorCategory,
          spriteKey: armorSpriteKey,
          tier: armorTier,
          name: agent.equipment?.armorName,
        });
  const wearsHealerHood =
    !isCaravanTraveler && !isProphet && (agent.profession === 'Curandeiro' || agent.action === 'healing');
  const isMage = !isCaravanTraveler && !isProphet && isAdultLike && hasMagicAffinity(agent) && !wearsHealerHood;
  const isMerchant = isCaravanTraveler;
  const wearsHelmet = !isCaravanTraveler && !isProphet && armorTier === 'iron' && armorCategory === 'heavy';
  const wearsCrown = !isCaravanTraveler && isAdultLike && isClanLeader;
  const isFarmer = !isCaravanTraveler && !isProphet && agent.profession === 'Fazendeiro' && !isWinter && !wearsHealerHood;
  const headScale =
    agent.lifeStage === 'child' ? 1.07 : agent.lifeStage === 'youth' ? 1.03 : 1.0;

  // 1. CAMADA COSTAS (`back_merchant_pack` exclusivo da Caravana / `back_cape` + `back_quiver` / mochila / cesto)
  if (includeTool) {
    drawPaperDollBack(ctx, agent, bodyH, isClanLeader, clanCrest, isCaravanTraveler, capeTilt);
  } else {
    if (isMerchant) {
      const merchantPack = getLoadedSprite('back_merchant_pack');
      if (merchantPack) {
        drawAnchoredSprite(ctx, merchantPack, PAPER_DOLL_ANCHORS.back_merchant_pack, bodyH, 1, false, 1, capeTilt * 0.6);
      }
    }
    if (!isCaravanTraveler && (wearsCrown || armorTier === 'iron' || agent.mastery === 'Mestre')) {
      const cape = getClanCapeSprite(clanCrest);
      if (cape && isAdultLike) {
        drawAnchoredSprite(ctx, cape, PAPER_DOLL_ANCHORS.back_cape, bodyH, 1, false, 1, capeTilt);
      }
    }
  }

  // 2. CAMADA PÉS ARTICULADOS + CORPO BASE (mascara os ~16.5% inferiores de `body_base`/racial)
  const feet = computeArticulatedFootOffsets(agent, bodyH, motion, false);
  const bootPalette = getBootPalette(agent, season, isCaravanTraveler);
  drawSingleArticulatedBoot(
    ctx,
    -0.025 * bodyH,
    -0.185 * bodyH,
    feet.backX,
    feet.backY,
    feet.backRot,
    bodyH,
    bootPalette,
    true,
    false
  );

  const bodyW = bodyH * (bodySprite.width / Math.max(1, bodySprite.height));
  const torsoSrcH = Math.max(1, Math.round(bodySprite.height * BODY_TORSO_CROP_FRAC));
  const torsoDrawH = bodyH * (torsoSrcH / bodySprite.height);
  ctx.drawImage(
    bodySprite.source,
    0,
    0,
    bodySprite.width,
    torsoSrcH,
    -bodyW * 0.5,
    -bodyH,
    bodyW,
    torsoDrawH
  );

  drawSingleArticulatedBoot(
    ctx,
    0.03 * bodyH,
    -0.185 * bodyH,
    feet.frontX,
    feet.frontY,
    feet.frontRot,
    bodyH,
    bootPalette,
    false,
    false
  );

  // 3. CAMADA ROUPA / ARMADURA / MANTO (sem tintagem destrutiva em armor_elven_cloak e armor_orc_hide)
  let specialBodySprite: ProcessedSprite | null = null;
  let specialBodyAnchor: LayerAnchor | null = null;
  const isBandit = agent.species === 'bandit';
  if (isBandit && armorTier === 'none') {
    specialBodySprite = getLoadedSprite('outfit_bandit');
    specialBodyAnchor = PAPER_DOLL_ANCHORS.outfit_bandit;
  } else if (isProphet && agent.prophet) {
    const aspectHex = LOST_GOD_STATUE_CATALOG[agent.prophet.aspect].accentHex;
    specialBodySprite =
      getTintedAgentSprite('robe_cleric', 'outfit_clan', aspectHex) ?? getLoadedSprite('robe_cleric');
    specialBodyAnchor = PAPER_DOLL_ANCHORS.robe_cleric;
  } else if (armorSpriteKey === 'armor_elven_cloak' && armorTier !== 'none') {
    specialBodySprite = getLoadedSprite('armor_elven_cloak') ?? getLoadedSprite('armor_leather');
    specialBodyAnchor = getLoadedSprite('armor_elven_cloak')
      ? PAPER_DOLL_ANCHORS.armor_elven_cloak
      : PAPER_DOLL_ANCHORS.armor_leather;
  } else if (armorSpriteKey === 'armor_orc_hide' && armorTier !== 'none') {
    specialBodySprite = getLoadedSprite('armor_orc_hide') ?? getLoadedSprite('armor_leather');
    specialBodyAnchor = getLoadedSprite('armor_orc_hide')
      ? PAPER_DOLL_ANCHORS.armor_orc_hide
      : PAPER_DOLL_ANCHORS.armor_leather;
  } else if (armorSpriteKey === 'armor_chainmail' && armorTier !== 'none') {
    specialBodySprite = getLoadedSprite('armor_chainmail') ?? getLoadedSprite('armor_plate');
    specialBodyAnchor = getLoadedSprite('armor_chainmail')
      ? PAPER_DOLL_ANCHORS.armor_chainmail
      : PAPER_DOLL_ANCHORS.armor_plate;
  } else if (armorTier === 'iron') {
    specialBodySprite = getLoadedSprite('armor_plate');
    specialBodyAnchor = PAPER_DOLL_ANCHORS.armor_plate;
  } else if (armorTier === 'wood' || armorTier === 'stone') {
    specialBodySprite = getLoadedSprite('armor_leather');
    specialBodyAnchor = PAPER_DOLL_ANCHORS.armor_leather;
  } else if (isAdultLike && wearsHealerHood) {
    specialBodySprite = clanColor
      ? (getTintedAgentSprite('robe_cleric', 'outfit_clan', clanColor) ?? getLoadedSprite('robe_cleric'))
      : getLoadedSprite('robe_cleric');
    specialBodyAnchor = PAPER_DOLL_ANCHORS.robe_cleric;
  } else if (isMage) {
    specialBodySprite = clanColor
      ? (getTintedAgentSprite('robe_mage', 'outfit_clan', clanColor) ?? getLoadedSprite('robe_mage'))
      : getLoadedSprite('robe_mage');
    specialBodyAnchor = PAPER_DOLL_ANCHORS.robe_mage;
  } else if (isMerchant) {
    specialBodySprite = getLoadedSprite('outfit_merchant');
    specialBodyAnchor = PAPER_DOLL_ANCHORS.outfit_merchant;
  }

  const isDwarfBody = agent.species === 'human' && agent.race === 'dwarf';
  // Anão tem ombros/tronco ~8% mais largos (111px vs 104px); expande apenas a largura da vestimenta
  const garmentScaleX = isDwarfBody ? 1.09 : 1;

  const seasonalAnchor =
    outfitKey === 'outfit_winter'
      ? PAPER_DOLL_ANCHORS.outfit_winter
      : outfitKey === 'outfit_autumn'
        ? PAPER_DOLL_ANCHORS.outfit_autumn
        : PAPER_DOLL_ANCHORS.outfit_summer;
  if (specialBodySprite && specialBodyAnchor) {
    drawAnchoredSprite(ctx, specialBodySprite, specialBodyAnchor, bodyH, 1, false, garmentScaleX);
  } else {
    drawAnchoredSprite(ctx, outfitSprite, seasonalAnchor, bodyH, 1, false, garmentScaleX);
  }

  // 3B. REDESENHO DO RECORTE SUPERIOR DO BODY_BASE (Cabeça + Pescoço/Queixo)
  // Redesenha apenas a cabeça e o pescoço sobre a gola traseira da roupa/armadura,
  // cobrindo o colar traseiro sem encobrir os ombros da roupa.
  const headCutFrac = isDwarfBody ? 0.282 : 0.288;
  const cutSourceH = Math.round(bodySprite.height * headCutFrac);
  const cutDrawH = bodyH * (cutSourceH / bodySprite.height);
  ctx.drawImage(
    bodySprite.source,
    0,
    0,
    bodySprite.width,
    cutSourceH,
    -bodyW * 0.5,
    -bodyH,
    bodyW,
    cutDrawH
  );

  // 4A. MICRO-OVERLAYS FACIAIS (olhos fechados dormindo + sardas + cicatriz + marcas de clã)
  drawFaceMicroOverlays(ctx, agent, bodyH, expression, isClanLeader, clanCrest);

  // 4B. BARBA (`beard_short`, restrita a homens adultos/idosos, grisalha automaticamente em idosos)
  if (agent.gender === 'male' && isAdultLike && agent.appearance.beardStyle === 'short') {
    const beardSprite = getTintedAgentSprite('beard_short', 'hair', agent.appearance.hairColor);
    if (beardSprite) {
      drawAnchoredSprite(ctx, beardSprite, PAPER_DOLL_ANCHORS.beard_short, bodyH, headScale);
    }
  }

  // 4C & 5. CABELO E CHAPÉU/CAPUZ/ELMO COM INÉRCIA (follow-through `walkPhase - 0.35`)
  ctx.save();
  if (headLagY || headTilt) {
    ctx.translate(0, -0.82 * bodyH + headLagY);
    if (headTilt) ctx.rotate(headTilt);
    ctx.translate(0, 0.82 * bodyH);
  }

  const crownLoaded = wearsCrown ? getLoadedSprite('hat_crown') : null;
  const helmetLoaded = wearsHelmet ? getLoadedSprite('hat_helmet') : null;
  const wizardLoaded = isMage ? getLoadedSprite('hat_wizard') : null;
  const merchantHatLoaded = isMerchant ? getLoadedSprite('hat_merchant') : null;
  const wearsElfHood =
    !isCaravanTraveler &&
    !isProphet &&
    (armorSpriteKey === 'armor_elven_cloak' ||
      (agent.race === 'elf' && !isWinter && (agent.profession === 'Caçador' || Boolean(agent.guildMember))));
  const elfHoodLoaded = wearsElfHood ? getLoadedSprite('hat_elf_hood') : null;
  const hidesHighHair =
    !crownLoaded &&
    (Boolean(helmetLoaded) ||
      Boolean(wizardLoaded) ||
      Boolean(merchantHatLoaded) ||
      wearsHealerHood ||
      Boolean(elfHoodLoaded) ||
      (isWinter && !isProphet)) &&
    (agent.appearance.hairStyle === 'bun' || agent.appearance.hairStyle === 'curly');

  if (!hidesHighHair) {
    const hairKey = getHairSpriteKey(agent.appearance.hairStyle);
    const hairSprite = getTintedAgentSprite(hairKey, 'hair', agent.appearance.hairColor);
    if (hairSprite) {
      drawAnchoredSprite(ctx, hairSprite, getHairAnchor(agent.appearance.hairStyle), bodyH, headScale);
    }
  }

  // 5. CAMADA CHAPÉU / CAPUZ / COROA / ELMO (`hat_bandit_hood` para bandidos; senão hierarquia humana)
  const banditHoodLoaded = isBandit ? getLoadedSprite('hat_bandit_hood') : null;
  if (banditHoodLoaded) {
    drawAnchoredSprite(ctx, banditHoodLoaded, PAPER_DOLL_ANCHORS.hat_bandit_hood, bodyH, headScale);
  } else if (crownLoaded) {
    drawAnchoredSprite(ctx, crownLoaded, PAPER_DOLL_ANCHORS.hat_crown, bodyH, headScale);
  } else if (helmetLoaded) {
    drawAnchoredSprite(ctx, helmetLoaded, PAPER_DOLL_ANCHORS.hat_helmet, bodyH, headScale);
  } else if (wearsHealerHood) {
    const hood = getLoadedSprite('hood_healer');
    if (hood) {
      drawAnchoredSprite(ctx, hood, PAPER_DOLL_ANCHORS.hood_healer, bodyH, headScale);
    }
  } else if (wizardLoaded) {
    drawAnchoredSprite(ctx, wizardLoaded, PAPER_DOLL_ANCHORS.hat_wizard, bodyH, headScale);
  } else if (elfHoodLoaded) {
    drawAnchoredSprite(ctx, elfHoodLoaded, PAPER_DOLL_ANCHORS.hat_elf_hood, bodyH, headScale);
  } else if (merchantHatLoaded) {
    drawAnchoredSprite(ctx, merchantHatLoaded, PAPER_DOLL_ANCHORS.hat_merchant, bodyH, headScale);
  } else if (isWinter && !isProphet) {
    const hatWinter = getLoadedSprite('hat_winter');
    if (hatWinter) {
      drawAnchoredSprite(ctx, hatWinter, PAPER_DOLL_ANCHORS.hat_winter, bodyH, headScale);
    }
  } else if (isFarmer) {
    const hatStraw = getLoadedSprite('hat_straw');
    if (hatStraw) {
      drawAnchoredSprite(ctx, hatStraw, PAPER_DOLL_ANCHORS.hat_straw, bodyH, headScale);
    }
  }
  ctx.restore();

  // 6. CAMADA MÃO / FERRAMENTA
  if (includeTool) {
    const effectiveItem: HeldItem =
      agent.heldItem !== 'none'
        ? agent.heldItem
        : agent.action === 'resting' || agent.lifeStage === 'child' || agent.lifeStage === 'youth'
          ? 'none'
          : getDefaultProfessionTool(agent.profession, agent);

    const isMoving = Math.hypot(agent.vx, agent.vy) > 4;
    const isActivelyFishing =
      agent.action === 'fishing' && !isMoving && agent.actionTimer > 0;
    const isActivelyHunting =
      (agent.action === 'hunting' || agent.action === 'defending') && !isMoving;

    // Escudo na mão secundária/lateral do tronco, desenhado antes da arma principal
    drawPaperDollOffhandShield(ctx, agent, effectiveItem, bodyH, clanCrest);

    drawPaperDollTool(
      ctx,
      effectiveItem,
      agent.equipment?.weaponTier ?? 'wood',
      bodyH,
      motion,
      animTime,
      isActivelyFishing,
      isActivelyHunting,
      agent.lifeStage === 'elder' && agent.action !== 'resting',
      false,
      agent.equipment?.weaponSpriteKey,
      agent.action === 'mining'
    );
  }

  return true;
}

/**
 * Desenha o busto do habitante no retrato `<canvas>` 96×96 do Inspetor reutilizando
 * exatamente as mesmas camadas e tintagens em cache do Paper Doll do mapa (custo zero por frame).
 * Retorna `true` se o Paper Doll foi renderizado; `false` para fallback SVG enquanto carrega.
 */
export function drawAgentPortraitPaperDoll(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  season: Season,
  size: number,
  isClanLeader = false,
  clanCrest: ClanCrest | null = null
): boolean {
  if (!isPaperDollReady(season, agent.species)) return false;

  ctx.clearRect(0, 0, size, size);

  const isGoblin = agent.species === 'goblin';
  // Fundo suave de pergaminho ilustrado (com matiz musgo-selvagem discreto para Goblins)
  const bg = ctx.createRadialGradient(
    size * 0.5,
    size * 0.36,
    size * 0.08,
    size * 0.5,
    size * 0.52,
    size * 0.72
  );
  bg.addColorStop(0, isGoblin ? '#EEF2DF' : '#F6EFE0');
  bg.addColorStop(1, isGoblin ? '#D3DCBC' : '#E4D6B8');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  const staticMotion: ProceduralMotion = {
    hopY: 0,
    swayX: 0,
    bodyTilt: 0,
    stretchX: 1,
    stretchY: 1,
    toolSwing: 0,
    toolThrust: 0,
    shadowScale: 1,
  };

  const expression: AgentExpression =
    agent.action === 'resting' ? 'sleeping' : 'happy';

  // Enquadra busto + ombros + chapéu/capuz/cocar com folga confortável no retrato
  const isDwarf = agent.species === 'human' && agent.race === 'dwarf';
  const isOrc = agent.species === 'human' && agent.race === 'orc';
  const portraitBodyH = isGoblin
    ? size * (agent.goblinRole === 'shaman' ? 1.24 : 1.38)
    : isDwarf
      ? size * 1.54
      : isOrc
        ? size * 1.45
        : size * 1.48;

  const portraitYOffset = isGoblin
    ? (agent.goblinRole === 'shaman' ? 1.54 : 1.62)
    : isDwarf
      ? 1.63
      : isOrc
        ? 1.69
        : 1.67;

  ctx.save();
  ctx.translate(size * 0.5, size * portraitYOffset);
  const rendered = drawPaperDollLayers(
    ctx,
    agent,
    season,
    portraitBodyH,
    expression,
    staticMotion,
    0,
    false,
    clanCrest,
    isClanLeader
  );
  ctx.restore();

  return rendered;
}

function bodyBodySource(sprite: ProcessedSprite): CanvasImageSource {
  return sprite.source;
}
