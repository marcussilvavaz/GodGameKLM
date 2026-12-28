import type {
  Agent,
  AgentExpression,
  CivilizedRace,
  ClanCrest,
  HeldItem,
  Monster,
  MonsterSpecies,
  Season,
} from '../types/world';
import { hasMagicAffinity } from '../simulation/traits';
import { isSacredProphet } from '../simulation/lostGod';
import { inferArmorCategory, isWeaponTwoHanded } from '../simulation/economyTable';
import { resolveAgentEquipmentSlots } from '../simulation/equipmentSets';
import { getLoadedSprite, type ProcessedSprite } from './spriteAssets';
import { getClanShieldSprite, getTintedAgentSprite, tintRigSkinBuffer } from './spriteTintCache';
import { getNemesisRankVisualTheme } from './nemesisVisuals';
import {
  drawToolAtHandOrigin,
  getHairAnchor,
  getHairSpriteKey,
  PAPER_DOLL_ANCHORS,
  type AgentBodyLanguageContext,
  type LayerAnchor,
  type ProceduralMotion,
} from './paperDoll';

export type VillagerRigPartId =
  | 'head'
  | 'torso'
  | 'upperArmBack'
  | 'upperArmFront'
  | 'forearmBack'
  | 'forearmFront'
  | 'thighBack'
  | 'thighFront'
  | 'bootBack'
  | 'bootFront';

export type RigSheetKey =
  | 'villager_human_rigsheet'
  | 'villager_elf_rigsheet'
  | 'villager_dwarf_rigsheet'
  | 'villager_orc_rigsheet'
  | 'villager_goblin_rigsheet'
  | 'armor_leather_rigsheet'
  | 'armor_iron_rigsheet'
  | 'armor_steel_rigsheet'
  | 'outfit_winter_rigsheet'
  | 'robe_caster_rigsheet'
  | 'armor_hobgoblin_rigsheet'
  | 'armor_elven_cloak_rigsheet'
  | 'armor_chainmail_rigsheet'
  | 'armor_orc_hide_rigsheet'
  | 'robe_priest_light_rigsheet'
  | 'robe_priest_flame_rigsheet'
  | 'robe_priest_nature_rigsheet'
  | 'robe_priest_shadow_rigsheet'
  | 'monster_zombie_rigsheet'
  | 'monster_skeleton_rigsheet'
  | 'monster_bandit_rigsheet'
  | 'monster_troll_rigsheet'
  | 'boss_lich_rigsheet';

export type FemaleHeadSpriteKey =
  | 'head_human_female_bald'
  | 'head_dwarf_female_bald'
  | 'head_elf_female_bald'
  | 'head_orc_female_bald';

export interface VillagerRigPartDef {
  id: VillagerRigPartId;
  /** Retângulo de origem na folha 512×512 (união disjunta válida para todas as 7 folhas) */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Pivô normalizado (0..1) dentro do retângulo de origem para rotação articulada */
  pivotX: number;
  pivotY: number;
  /** Indica se a peça recebe tintagem dinâmica por cor de túnica/tabardo ou calça */
  tintSlot?: 'tunic' | 'trousers';
}

export interface RigSocketDef {
  /** Posição normalizada (0..1) dentro do retângulo da peça pai */
  nx: number;
  ny: number;
  /** Ângulo de repouso em radianos para neutralizar a abertura em A-pose da folha */
  restAngle?: number;
}

export interface RaceScaleDef {
  scaleX: number;
  scaleY: number;
}

export interface HumanoidRigProfile {
  bodyScaleX: number;
  bodyScaleY: number;
  headScale: number;
  /** Inclinação frontal natural do tronco em radianos (ex.: idosos) */
  torsoLean: number;
  /** Override de cor de cabelo/barba (ex.: branco/grisalho automático em idosos) */
  hairTintOverride?: string;
}

export interface HeadgearCalibrationDef {
  /** Largura alvo em pixels da folha canônica 512×512 (escalada por `pxScale`) */
  widthSheetPx: number;
  /** Deslocamento horizontal em pixels da folha a partir do centro do HEAD_SOCKET */
  offsetX: number;
  /** Deslocamento vertical em pixels da folha a partir do centro do HEAD_SOCKET (negativo = para cima) */
  offsetY: number;
  /** Rotação fina opcional em radianos */
  rot?: number;
}

export type CalibratedHeadgearKey =
  | 'hat_shaman'
  | 'hat_hobgoblin_helm'
  | 'hat_helmet'
  | 'hat_wizard'
  | 'hat_crown'
  | 'hat_bandit_hood'
  | 'hat_winter'
  | 'hood_healer'
  | 'hat_hood'
  | 'hat_elf_hood'
  | 'hat_straw'
  | 'hat_merchant';

export const VILLAGER_RIGSHEET_SIZE = 512;

/**
 * Molde Canônico Único (`RIG_TEMPLATE_HUMANOID`) compartilhado por todas as 8 folhas 512×512:
 * - 4 bases raciais carecas (`villager_{human,elf,dwarf,orc}_rigsheet.webp`)
 * - 1 rigsheet completo do Goblin (`villager_goblin_rigsheet.webp`)
 * - 3 armaduras de 10 peças (`armor_{leather,iron,steel}_rigsheet.webp`)
 * + 4 cabeças femininas carecas (`head_{human,dwarf,elf,orc}_female_bald.webp`) encaixadas no `HEAD_SOCKET`.
 *
 * Todas as 10 caixas são estritamente disjuntas entre si e acomodam orelhas largas de Goblin/Elfo/Orc,
 * o tabardo longo de cota de malha e as ombreiras/cotoveleiras de placas de aço sem recorte nem sangria.
 */
export const RIG_TEMPLATE_HUMANOID = {
  sheetSize: VILLAGER_RIGSHEET_SIZE,
  /** Altura vertical montada em pixels da folha (sola das botas até o topo careca da cabeça) */
  assembledHeightPx: 363,
  /** Altura do quadril acima da sola das botas em pixels da folha */
  hipHeightPx: 150,
  parts: {
    head: { id: 'head', sx: 202, sy: 34, sw: 104, sh: 98, pivotX: 0.5324, pivotY: 0.8953 },
    torso: {
      id: 'torso',
      sx: 194,
      sy: 132,
      sw: 124,
      sh: 204,
      pivotX: 0.494,
      pivotY: 0.7859,
      tintSlot: 'tunic',
    },
    upperArmBack: {
      id: 'upperArmBack',
      sx: 108,
      sy: 136,
      sw: 66,
      sh: 92,
      pivotX: 0.7217,
      pivotY: 0.296,
      tintSlot: 'tunic',
    },
    upperArmFront: {
      id: 'upperArmFront',
      sx: 332,
      sy: 137,
      sw: 60,
      sh: 90,
      pivotX: 0.292,
      pivotY: 0.298,
      tintSlot: 'tunic',
    },
    forearmBack: {
      id: 'forearmBack',
      sx: 87,
      sy: 228,
      sw: 49,
      sh: 108,
      pivotX: 0.5657,
      pivotY: 0.162,
    },
    forearmFront: {
      id: 'forearmFront',
      sx: 372,
      sy: 228,
      sw: 52,
      sh: 102,
      pivotX: 0.358,
      pivotY: 0.161,
    },
    thighBack: {
      id: 'thighBack',
      sx: 137,
      sy: 271,
      sw: 56,
      sh: 104,
      pivotX: 0.518,
      pivotY: 0.163,
      tintSlot: 'trousers',
    },
    thighFront: {
      id: 'thighFront',
      sx: 320,
      sy: 273,
      sw: 52,
      sh: 102,
      pivotX: 0.481,
      pivotY: 0.167,
      tintSlot: 'trousers',
    },
    bootBack: {
      id: 'bootBack',
      sx: 130,
      sy: 378,
      sw: 47,
      sh: 100,
      pivotX: 0.5319,
      pivotY: 0.140,
    },
    bootFront: {
      id: 'bootFront',
      sx: 327,
      sy: 378,
      sw: 67,
      sh: 91,
      pivotX: 0.313,
      pivotY: 0.154,
    },
  } as Record<VillagerRigPartId, VillagerRigPartDef>,
  sockets: {
    /** Pescoço aninhado dentro da gola do colete/armadura */
    NECK_SOCKET: { nx: 0.484, ny: 0.0980 } as RigSocketDef,
    /** Ombro esquerdo (cavidade aberta do colete em 3/4) com rotação interna natural */
    SHOULDER_BACK_SOCKET: { nx: 0.155, ny: 0.1864, restAngle: -0.27 } as RigSocketDef,
    /** Ombro direito (encaixado sob a lapela direita do colete/armadura) com rotação interna natural */
    SHOULDER_FRONT_SOCKET: { nx: 0.797, ny: 0.1864, restAngle: 0.17 } as RigSocketDef,
    /** Cotovelo traseiro no punho da manga esquerda */
    ELBOW_BACK_SOCKET: { nx: 0.3183, ny: 0.859, restAngle: -0.14 } as RigSocketDef,
    /** Cotovelo frontal no punho da manga direita */
    ELBOW_FRONT_SOCKET: { nx: 0.683, ny: 0.867, restAngle: -0.14 } as RigSocketDef,
    /** Palma da mão frontal travada dentro do antebraço para ferramentas e armas */
    HAND_SOCKET: { nx: 0.720, ny: 0.763, restAngle: 0.04 } as RigSocketDef,
    /** Escudo secundário deslocado para dentro/cima cobrindo melhor a lateral do tronco */
    OFFHAND_SOCKET: { nx: 0.68, ny: 0.44 } as RigSocketDef,
    /** Centro craniano dentro da peça `head` (topo do crânio careca em dy = -36px, testa em dy = -13px) */
    HEAD_SOCKET: {
      nx: 0.5382,
      ny: 0.5004,
      paperDollRefPx: 262,
      paperDollCenterX: -0.008,
      paperDollCenterY: -0.865,
    },
    /** Quadris sob a barra da túnica/armadura */
    HIP_BACK_SOCKET: { nx: 0.298, ny: 0.7696 } as RigSocketDef,
    HIP_FRONT_SOCKET: { nx: 0.669, ny: 0.7696 } as RigSocketDef,
    /** Joelhos alinhados ao cano das botas */
    KNEE_BACK_SOCKET: { nx: 0.411, ny: 0.837 } as RigSocketDef,
    KNEE_FRONT_SOCKET: { nx: 0.538, ny: 0.833 } as RigSocketDef,
  },
  /**
   * Calibração dedicada de TODOS os chapéus, elmos, coroas e capuzes no `HEAD_SOCKET`
   * do `RIG_TEMPLATE_HUMANOID` (medida em sheet-px relativos ao centro craniano, garantindo
   * assentamento firme sobre o topo careca em dy = -36 e linha da testa em dy = -13, sem flutuar).
   */
  headgear: {
    hat_shaman: { widthSheetPx: 92, offsetX: -14, offsetY: -22 },
    hat_hobgoblin_helm: { widthSheetPx: 72, offsetX: -2, offsetY: -15 },
    hat_helmet: { widthSheetPx: 68, offsetX: -1, offsetY: -13 },
    hat_wizard: { widthSheetPx: 108, offsetX: -3, offsetY: -36 },
    hat_crown: { widthSheetPx: 62, offsetX: 0, offsetY: -35 },
    hat_bandit_hood: { widthSheetPx: 78, offsetX: -3, offsetY: 3 },
    hat_winter: { widthSheetPx: 68, offsetX: -3, offsetY: -2 },
    hood_healer: { widthSheetPx: 84, offsetX: -5, offsetY: 8 },
    hat_hood: { widthSheetPx: 82, offsetX: -3, offsetY: 4 },
    hat_elf_hood: { widthSheetPx: 84, offsetX: -5, offsetY: 6 },
    hat_straw: { widthSheetPx: 104, offsetX: 0, offsetY: -30 },
    hat_merchant: { widthSheetPx: 92, offsetX: 1, offsetY: -32 },
  } as Record<CalibratedHeadgearKey, HeadgearCalibrationDef>,
  /** Escala dos escudos na mão secundária (+30% em relação à v0.33.5 para boa leitura na lateral do tronco) */
  shieldScale: {
    shield: 0.28,
    buckler: 0.235,
  },
  /** Cabeças femininas carecas normalizadas em 256×256 com alinhamento craniano 1:1 no HEAD_SOCKET */
  femaleHead: {
    sizeSheetPx: 98.4,
    pivotX: 0.494,
    pivotY: 0.822,
  },
  raceScales: {
    human: { scaleX: 1.0, scaleY: 1.0 },
    elf: { scaleX: 0.93, scaleY: 1.06 },
    dwarf: { scaleX: 1.16, scaleY: 0.80 },
    orc: { scaleX: 1.18, scaleY: 1.12 },
  } as Record<CivilizedRace, RaceScaleDef>,
  /** Escala canônica reduzida do Goblin adulto (0.68, 0.58) mantendo headScale 1.18 */
  goblinScale: { scaleX: 0.68, scaleY: 0.58, headScale: 1.18 },
  /** Escala restaurada do Hobgoblin (maior que o goblin comum para leitura imediata de ameaça) */
  hobgoblinScale: { scaleX: 0.84, scaleY: 0.76, headScale: 1.12 },
  profiles: {
    adultMale: { bodyScaleX: 1.0, bodyScaleY: 1.0, headScale: 1.0, torsoLean: 0 } as HumanoidRigProfile,
    adultFemale: { bodyScaleX: 0.94, bodyScaleY: 1.0, headScale: 1.0, torsoLean: 0 } as HumanoidRigProfile,
    youthMale: { bodyScaleX: 0.88, bodyScaleY: 0.88, headScale: 1.05, torsoLean: 0 } as HumanoidRigProfile,
    youthFemale: {
      bodyScaleX: 0.88 * 0.94,
      bodyScaleY: 0.88,
      headScale: 1.05,
      torsoLean: 0,
    } as HumanoidRigProfile,
    child: { bodyScaleX: 0.72, bodyScaleY: 0.72, headScale: 1.15, torsoLean: 0 } as HumanoidRigProfile,
    elderMale: {
      bodyScaleX: 0.96,
      bodyScaleY: 0.96,
      headScale: 1.0,
      torsoLean: 0.14,
      hairTintOverride: '#D8D6D0',
    } as HumanoidRigProfile,
    elderFemale: {
      bodyScaleX: 0.96 * 0.94,
      bodyScaleY: 0.96,
      headScale: 1.0,
      torsoLean: 0.14,
      hairTintOverride: '#D8D6D0',
    } as HumanoidRigProfile,
  },
} as const;

export const RIGSHEET_PARTS: Record<VillagerRigPartId, VillagerRigPartDef> =
  RIG_TEMPLATE_HUMANOID.parts;

export function getVillagerRigPartDefs(): Record<VillagerRigPartId, VillagerRigPartDef> {
  return RIG_TEMPLATE_HUMANOID.parts;
}

export function getRaceRigSheetKey(race?: CivilizedRace): RigSheetKey {
  switch (race) {
    case 'elf':
      return 'villager_elf_rigsheet';
    case 'dwarf':
      return 'villager_dwarf_rigsheet';
    case 'orc':
      return 'villager_orc_rigsheet';
    case 'human':
    default:
      return 'villager_human_rigsheet';
  }
}

export function resolveArmorRigSheetKey(
  equipment?: Agent['equipment']
): RigSheetKey | null {
  if (!equipment || !equipment.armorTier || equipment.armorTier === 'none') {
    return null;
  }
  if (equipment.armorSpriteKey === 'armor_elven_cloak') {
    return 'armor_elven_cloak_rigsheet';
  }
  if (equipment.armorSpriteKey === 'armor_chainmail') {
    return 'armor_chainmail_rigsheet';
  }
  if (equipment.armorSpriteKey === 'armor_orc_hide') {
    return 'armor_orc_hide_rigsheet';
  }
  const category = inferArmorCategory({
    armorCategory: equipment.armorCategory,
    spriteKey: equipment.armorSpriteKey,
    tier: equipment.armorTier,
    name: equipment.armorName,
  });
  if (
    equipment.armorSpriteKey === 'armor_plate' ||
    (equipment.armorTier === 'iron' && category === 'heavy')
  ) {
    return 'armor_steel_rigsheet';
  }
  if (
    category === 'medium' ||
    equipment.armorTier === 'iron'
  ) {
    return 'armor_iron_rigsheet';
  }
  return 'armor_leather_rigsheet';
}

export function getFemaleHeadSpriteKey(race?: CivilizedRace): FemaleHeadSpriteKey {
  switch (race) {
    case 'elf':
      return 'head_elf_female_bald';
    case 'dwarf':
      return 'head_dwarf_female_bald';
    case 'orc':
      return 'head_orc_female_bald';
    case 'human':
    default:
      return 'head_human_female_bald';
  }
}

export function resolveHumanoidRigSheets(
  agent?: Pick<Agent, 'race' | 'equipment' | 'lifeStage'> &
    Partial<
      Pick<
        Agent,
        | 'species'
        | 'gender'
        | 'goblinRole'
        | 'profession'
        | 'traits'
        | 'acquiredTraits'
        | 'equipmentSlots'
        | 'prophet'
      >
    >,
  season?: Season
): {
  bodySheetKey: RigSheetKey;
  headSheetKey: RigSheetKey;
  femaleHeadKey: FemaleHeadSpriteKey | null;
  armorSheetKey: RigSheetKey | null;
} {
  if (agent?.species === 'goblin') {
    const isHob = agent.goblinRole === 'hobgoblin';
    return {
      bodySheetKey: isHob ? 'armor_hobgoblin_rigsheet' : 'villager_goblin_rigsheet',
      headSheetKey: 'villager_goblin_rigsheet',
      femaleHeadKey: null,
      armorSheetKey: isHob ? 'armor_hobgoblin_rigsheet' : null,
    };
  }
  if (agent?.species === 'bandit') {
    const canWearBanditArmor = !agent.lifeStage || agent.lifeStage === 'adult' || agent.lifeStage === 'elder';
    const lootedArmorKey = canWearBanditArmor ? resolveArmorRigSheetKey(agent.equipment) : null;
    return {
      bodySheetKey: lootedArmorKey ?? 'monster_bandit_rigsheet',
      headSheetKey: 'monster_bandit_rigsheet',
      femaleHeadKey: null,
      armorSheetKey: lootedArmorKey,
    };
  }
  const headSheetKey = getRaceRigSheetKey(agent?.race);
  const femaleHeadKey = agent?.gender === 'female' ? getFemaleHeadSpriteKey(agent?.race) : null;

  if (isSacredProphet(agent)) {
    const priestSheet = `robe_priest_${agent!.prophet!.aspect}_rigsheet` as RigSheetKey;
    return {
      bodySheetKey: priestSheet,
      headSheetKey,
      femaleHeadKey,
      armorSheetKey: null,
    };
  }

  const canWearArmor = !agent || agent.lifeStage === 'adult' || agent.lifeStage === 'elder';
  const baseArmorKey = canWearArmor ? resolveArmorRigSheetKey(agent?.equipment) : null;

  let effectiveOutfitKey: RigSheetKey | null = baseArmorKey;
  const isHeavyArmor =
    baseArmorKey === 'armor_steel_rigsheet' ||
    baseArmorKey === 'armor_iron_rigsheet' ||
    baseArmorKey === 'armor_chainmail_rigsheet';
  const isHealer = agent?.profession === 'Curandeiro';
  const isMage = Boolean(agent?.traits && hasMagicAffinity(agent as Agent));

  // Orcs em armadura pesada sem cota/pele dedicada usam a armadura tribal brutalista;
  // manto élfico, cota de malha e peles de orc preservam suas próprias folhas de 10 peças
  if (
    agent?.race === 'orc' &&
    isHeavyArmor &&
    canWearArmor &&
    baseArmorKey !== 'armor_chainmail_rigsheet'
  ) {
    effectiveOutfitKey = 'armor_hobgoblin_rigsheet';
  } else if (
    (!baseArmorKey || baseArmorKey === 'armor_leather_rigsheet') &&
    canWearArmor &&
    (isHealer || isMage)
  ) {
    effectiveOutfitKey = 'robe_caster_rigsheet';
  } else if (!baseArmorKey && season === 'Inverno') {
    effectiveOutfitKey = 'outfit_winter_rigsheet';
  }

  return {
    bodySheetKey: effectiveOutfitKey ?? headSheetKey,
    headSheetKey,
    femaleHeadKey,
    armorSheetKey: baseArmorKey,
  };
}

export function resolveHumanoidRigProfile(
  lifeStage: Agent['lifeStage'],
  gender: Agent['gender'],
  race: CivilizedRace = 'human',
  species: Agent['species'] = 'human',
  goblinRole?: Agent['goblinRole']
): HumanoidRigProfile {
  if (species === 'goblin') {
    const gs =
      goblinRole === 'hobgoblin' && lifeStage !== 'child'
        ? RIG_TEMPLATE_HUMANOID.hobgoblinScale
        : RIG_TEMPLATE_HUMANOID.goblinScale;
    if (lifeStage === 'child') {
      const childProfile = RIG_TEMPLATE_HUMANOID.profiles.child;
      return {
        bodyScaleX: +(gs.scaleX * childProfile.bodyScaleX).toFixed(4),
        bodyScaleY: +(gs.scaleY * childProfile.bodyScaleY).toFixed(4),
        headScale: +(gs.headScale * childProfile.headScale).toFixed(4),
        torsoLean: 0,
      };
    }
    return {
      bodyScaleX: gs.scaleX,
      bodyScaleY: gs.scaleY,
      headScale: gs.headScale,
      torsoLean: lifeStage === 'elder' ? 0.12 : 0,
    };
  }

  let base: HumanoidRigProfile;
  if (lifeStage === 'child') {
    base = RIG_TEMPLATE_HUMANOID.profiles.child;
  } else if (lifeStage === 'elder') {
    base =
      gender === 'female'
        ? RIG_TEMPLATE_HUMANOID.profiles.elderFemale
        : RIG_TEMPLATE_HUMANOID.profiles.elderMale;
  } else if (lifeStage === 'youth') {
    base =
      gender === 'female'
        ? RIG_TEMPLATE_HUMANOID.profiles.youthFemale
        : RIG_TEMPLATE_HUMANOID.profiles.youthMale;
  } else {
    base =
      gender === 'female'
        ? RIG_TEMPLATE_HUMANOID.profiles.adultFemale
        : RIG_TEMPLATE_HUMANOID.profiles.adultMale;
  }

  const raceScale = RIG_TEMPLATE_HUMANOID.raceScales[race] ?? RIG_TEMPLATE_HUMANOID.raceScales.human;
  if (raceScale.scaleX === 1 && raceScale.scaleY === 1) {
    return base;
  }
  return {
    bodyScaleX: +(base.bodyScaleX * raceScale.scaleX).toFixed(4),
    bodyScaleY: +(base.bodyScaleY * raceScale.scaleY).toFixed(4),
    headScale: base.headScale,
    torsoLean: base.torsoLean,
    hairTintOverride: base.hairTintOverride,
  };
}

export function isVillagerRigReady(): boolean {
  return getLoadedSprite('villager_human_rigsheet') !== null;
}

export function isHumanoidRigReadyForAgent(
  agent: Pick<Agent, 'race' | 'equipment' | 'lifeStage'> &
    Partial<Pick<Agent, 'species' | 'gender'>>
): boolean {
  const { bodySheetKey, headSheetKey, femaleHeadKey } = resolveHumanoidRigSheets(agent);
  const bodyLoaded = getLoadedSprite(bodySheetKey) !== null;
  if (headSheetKey !== bodySheetKey) {
    // Dispara carregamento lazy da cabeça racial em paralelo sem bloquear o frame da armadura
    getLoadedSprite(headSheetKey);
  }
  if (femaleHeadKey) {
    // Dispara carregamento lazy da cabeça feminina careca da raça em paralelo
    getLoadedSprite(femaleHeadKey);
  }
  return bodyLoaded;
}

const MAX_RIG_TINT_CACHE = 96;
let rigTintCacheCount = 0;
const tintedRigPartCache = new Map<
  RigSheetKey,
  Map<VillagerRigPartId, Map<string, HTMLCanvasElement>>
>();

function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [184, 152, 114];
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return [184, 152, 114];
  return [r, g, b];
}

let rigTintScratchCanvas: HTMLCanvasElement | null = null;
let rigTintScratchCtx: CanvasRenderingContext2D | null = null;

/**
 * Scratch canvas único e reutilizável para leitura/escrita de pixels na criação de cache.
 * Mantém `{ willReadFrequently: true }` isolado fora dos canvases cacheados desenhados no rAF,
 * evitando forçar rasterização em CPU na GPU mobile.
 */
function getRigTintScratch(w: number, h: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} | null {
  if (typeof document === 'undefined') return null;
  if (!rigTintScratchCanvas) {
    rigTintScratchCanvas = document.createElement('canvas');
  }
  if (rigTintScratchCanvas.width < w || rigTintScratchCanvas.height < h) {
    rigTintScratchCanvas.width = Math.max(rigTintScratchCanvas.width, w);
    rigTintScratchCanvas.height = Math.max(rigTintScratchCanvas.height, h);
    rigTintScratchCtx = null;
  }
  if (!rigTintScratchCtx) {
    rigTintScratchCtx = rigTintScratchCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!rigTintScratchCtx) return null;
  rigTintScratchCtx.setTransform(1, 0, 0, 1, 0, 0);
  rigTintScratchCtx.globalCompositeOperation = 'source-over';
  rigTintScratchCtx.globalAlpha = 1;
  rigTintScratchCtx.clearRect(0, 0, w, h);
  return { canvas: rigTintScratchCanvas, ctx: rigTintScratchCtx };
}

/**
 * Copia o resultado final do scratch canvas para um canvas de cache comum (sem `willReadFrequently`)
 * com `imageSmoothingQuality = 'high'`, preservando aceleração na GPU em todos os `drawImage` do rAF.
 */
function finalizeGpuRigPartCanvas(
  scratch: HTMLCanvasElement,
  w: number,
  h: number
): HTMLCanvasElement | null {
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d');
  if (!octx) return null;
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(scratch, 0, 0, w, h, 0, 0, w, h);
  return out;
}

function getTintedRigPartCanvas(
  sheetKey: RigSheetKey,
  sprite: ProcessedSprite,
  part: VillagerRigPartDef,
  tintHex: string | undefined,
  hasClanTint: boolean,
  uniformMonsterTint = false,
  nemesisClothTint = false
): HTMLCanvasElement | null {
  if (!tintHex || typeof document === 'undefined') return null;
  if (!uniformMonsterTint && !part.tintSlot) return null;

  const isNemesisTintableSheet =
    nemesisClothTint &&
    (sheetKey === 'villager_goblin_rigsheet' ||
      sheetKey === 'armor_hobgoblin_rigsheet' ||
      sheetKey === 'monster_bandit_rigsheet');

  // Goblin, Bandido, Hobgoblin, Manto Élfico, Peles de Orc, Vestes Sacerdotais e monstros humanoides preservam suas cores originais pintadas à mão
  // (exceto Nêmesis de Goblin/Bandido, que recebem tingimento seletivo de tecido no micro-cache offscreen)
  if (
    !uniformMonsterTint &&
    !isNemesisTintableSheet &&
    (sheetKey === 'villager_goblin_rigsheet' ||
      sheetKey === 'armor_hobgoblin_rigsheet' ||
      sheetKey === 'armor_elven_cloak_rigsheet' ||
      sheetKey === 'armor_orc_hide_rigsheet' ||
      sheetKey === 'robe_priest_light_rigsheet' ||
      sheetKey === 'robe_priest_flame_rigsheet' ||
      sheetKey === 'robe_priest_nature_rigsheet' ||
      sheetKey === 'robe_priest_shadow_rigsheet' ||
      sheetKey === 'monster_bandit_rigsheet' ||
      sheetKey === 'monster_zombie_rigsheet' ||
      sheetKey === 'monster_skeleton_rigsheet' ||
      sheetKey === 'monster_troll_rigsheet' ||
      sheetKey === 'boss_lich_rigsheet')
  ) {
    return null;
  }

  // Em armaduras de aço/ferro/cota/couro, só tingimos o torso/tabardo ou mangas de tecido claro
  const isSteel = !uniformMonsterTint && sheetKey === 'armor_steel_rigsheet';
  const isIron = !uniformMonsterTint && sheetKey === 'armor_iron_rigsheet';
  const isChainmail = !uniformMonsterTint && sheetKey === 'armor_chainmail_rigsheet';
  const isLeather = !uniformMonsterTint && sheetKey === 'armor_leather_rigsheet';
  const isWinterOutfit = !uniformMonsterTint && sheetKey === 'outfit_winter_rigsheet';
  const isCasterRobe = !uniformMonsterTint && sheetKey === 'robe_caster_rigsheet';
  if ((isSteel || isIron || isChainmail) && part.tintSlot === 'trousers') return null;
  if (isSteel && !hasClanTint && part.id !== 'torso') return null;

  const cacheTintKey = isNemesisTintableSheet ? `nem:${tintHex}` : tintHex;
  let sheetMap = tintedRigPartCache.get(sheetKey);
  if (!sheetMap) {
    sheetMap = new Map<VillagerRigPartId, Map<string, HTMLCanvasElement>>();
    tintedRigPartCache.set(sheetKey, sheetMap);
  }
  let partMap = sheetMap.get(part.id);
  if (partMap) {
    const existing = partMap.get(cacheTintKey);
    if (existing) return existing;
  } else {
    partMap = new Map<string, HTMLCanvasElement>();
    sheetMap.set(part.id, partMap);
  }

  const scratch = getRigTintScratch(part.sw, part.sh);
  if (!scratch) return null;
  const cctx = scratch.ctx;

  cctx.drawImage(sprite.source, part.sx, part.sy, part.sw, part.sh, 0, 0, part.sw, part.sh);

  try {
    const img = cctx.getImageData(0, 0, part.sw, part.sh);
    const data = img.data;
    const [tr, tg, tb] = parseHexColor(tintHex);
    const baseBlend =
      isIron && part.id === 'torso'
        ? 0.62
        : isSteel
          ? 0.54
          : isLeather
            ? 0.42
            : part.tintSlot === 'tunic'
              ? 0.56
              : 0.48;

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 24) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      // Preserva contorno de tinta escura (#3b2f24) e sombras muito profundas
      if (lum < 0.24) continue;

      if (uniformMonsterTint) {
        const shade = Math.max(0.45, Math.min(1.22, lum / 0.68));
        const mix = lum >= 0.82 ? 0.38 : 0.66;
        const targetR = Math.min(255, Math.round(tr * shade));
        const targetG = Math.min(255, Math.round(tg * shade));
        const targetB = Math.min(255, Math.round(tb * shade));
        data[i] = Math.round(r * (1 - mix) + targetR * mix);
        data[i + 1] = Math.round(g * (1 - mix) + targetG * mix);
        data[i + 2] = Math.round(b * (1 - mix) + targetB * mix);
        continue;
      }

      if (isNemesisTintableSheet) {
        const chromaNem = Math.max(r, g, b) - Math.min(r, g, b);
        const isGoblinSheet =
          sheetKey === 'villager_goblin_rigsheet' || sheetKey === 'armor_hobgoblin_rigsheet';
        // Protege pele verde de Goblin, pele humana de Bandido e metal/osso frio claro
        if (isGoblinSheet && g > r + 4 && g > b + 6) continue;
        if (!isGoblinSheet && r > g + 14 && g > b + 8 && lum > 0.54) continue;
        if (chromaNem < 14 && lum > 0.62) continue;
        const nemBlend = 0.45;
        const targetR = Math.min(255, Math.round(tr * (0.46 + lum * 0.74)));
        const targetG = Math.min(255, Math.round(tg * (0.46 + lum * 0.74)));
        const targetB = Math.min(255, Math.round(tb * (0.46 + lum * 0.74)));
        data[i] = Math.round(r * (1 - nemBlend) + targetR * nemBlend);
        data[i + 1] = Math.round(g * (1 - nemBlend) + targetG * nemBlend);
        data[i + 2] = Math.round(b * (1 - nemBlend) + targetB * nemBlend);
        continue;
      }

      // Protege pele verde-oliva de Orc (g > r)
      if (g > r + 2) continue;

      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (isIron || isSteel || isChainmail) {
        // Protege cota de malha e placas de aço cinza-frias (r - b < 13) e couro marrom saturado (> 48);
        // tinge apenas o tabardo/saia/mangas de linho creme quente!
        if (r - b < 13 || chroma > 48 || lum < 0.44) continue;
      } else if (isLeather) {
        // Tinge linho creme das mangas/camisa e aplica tingimento sutil de facção no couro acolchoado
        const isLinen = chroma <= 48 && lum >= 0.60;
        const isClanLeather = hasClanTint && part.id === 'torso' && chroma <= 62 && lum >= 0.34;
        if (!isLinen && !isClanLeather) continue;
        const blend = isLinen ? baseBlend : 0.24;
        const targetR = Math.min(255, Math.round(tr * (0.48 + lum * 0.72)));
        const targetG = Math.min(255, Math.round(tg * (0.48 + lum * 0.72)));
        const targetB = Math.min(255, Math.round(tb * (0.48 + lum * 0.72)));
        data[i] = Math.round(r * (1 - blend) + targetR * blend);
        data[i + 1] = Math.round(g * (1 - blend) + targetG * blend);
        data[i + 2] = Math.round(b * (1 - blend) + targetB * blend);
        continue;
      } else if (isWinterOutfit || isCasterRobe) {
        // Protege guarnição de pele branca/creme (lum >= 0.80 e baixa croma) e detalhes dourados
        if ((lum >= 0.80 && chroma < 24) || lum < 0.30) continue;
        const blend = isCasterRobe ? 0.48 : 0.44;
        const targetR = Math.min(255, Math.round(tr * (0.48 + lum * 0.72)));
        const targetG = Math.min(255, Math.round(tg * (0.48 + lum * 0.72)));
        const targetB = Math.min(255, Math.round(tb * (0.48 + lum * 0.72)));
        data[i] = Math.round(r * (1 - blend) + targetR * blend);
        data[i + 1] = Math.round(g * (1 - blend) + targetG * blend);
        data[i + 2] = Math.round(b * (1 - blend) + targetB * blend);
        continue;
      } else {
        // Folhas raciais neutras: tecido tem chroma 32..45; pele (81) e couro (65..69) ficam intocados
        if (chroma > 52) continue;
      }

      const targetR = Math.min(255, Math.round(tr * (0.48 + lum * 0.72)));
      const targetG = Math.min(255, Math.round(tg * (0.48 + lum * 0.72)));
      const targetB = Math.min(255, Math.round(tb * (0.48 + lum * 0.72)));
      data[i] = Math.round(r * (1 - baseBlend) + targetR * baseBlend);
      data[i + 1] = Math.round(g * (1 - baseBlend) + targetG * baseBlend);
      data[i + 2] = Math.round(b * (1 - baseBlend) + targetB * baseBlend);
    }
    cctx.putImageData(img, 0, 0);
  } catch {
    // Se leitura falhar, mantém a peça base sem erro
  }

  const cv = finalizeGpuRigPartCanvas(scratch.canvas, part.sw, part.sh);
  if (!cv) return null;

  if (rigTintCacheCount >= MAX_RIG_TINT_CACHE) {
    let evicted = false;
    for (const sMap of tintedRigPartCache.values()) {
      for (const bucket of sMap.values()) {
        const oldestKey = bucket.keys().next().value;
        if (oldestKey !== undefined) {
          const oldest = bucket.get(oldestKey);
          if (oldest) {
            oldest.width = 0;
            oldest.height = 0;
          }
          bucket.delete(oldestKey);
          rigTintCacheCount = Math.max(0, rigTintCacheCount - 1);
          evicted = true;
          break;
        }
      }
      if (evicted) break;
    }
  }
  partMap.set(cacheTintKey, cv);
  rigTintCacheCount += 1;
  return cv;
}

const MAX_RIG_SKIN_CACHE = 96;
const rigSkinPartCache = new Map<string, HTMLCanvasElement>();

function isSkinTintableSheet(sheetKey: RigSheetKey): boolean {
  return (
    sheetKey === 'villager_human_rigsheet' ||
    sheetKey === 'villager_elf_rigsheet' ||
    sheetKey === 'villager_dwarf_rigsheet' ||
    sheetKey === 'armor_leather_rigsheet' ||
    sheetKey === 'armor_iron_rigsheet' ||
    sheetKey === 'armor_steel_rigsheet' ||
    sheetKey === 'armor_elven_cloak_rigsheet' ||
    sheetKey === 'armor_chainmail_rigsheet' ||
    sheetKey === 'outfit_winter_rigsheet' ||
    sheetKey === 'robe_caster_rigsheet'
  );
}

function getSkinTintedRigPartCanvas(
  sheetKey: RigSheetKey,
  sprite: ProcessedSprite,
  part: VillagerRigPartDef,
  skinTone: string | undefined
): HTMLCanvasElement | null {
  if (!skinTone || typeof document === 'undefined') return null;
  if (
    part.id !== 'head' &&
    part.id !== 'forearmBack' &&
    part.id !== 'forearmFront'
  ) {
    return null;
  }
  if (!isSkinTintableSheet(sheetKey)) return null;

  const normHex = skinTone.toUpperCase();
  const cacheKey = `${sheetKey}|${part.id}|${normHex}`;
  const cached = rigSkinPartCache.get(cacheKey);
  if (cached) return cached;

  const scratch = getRigTintScratch(part.sw, part.sh);
  if (!scratch) return null;
  const cctx = scratch.ctx;

  cctx.drawImage(sprite.source, part.sx, part.sy, part.sw, part.sh, 0, 0, part.sw, part.sh);
  try {
    const img = cctx.getImageData(0, 0, part.sw, part.sh);
    tintRigSkinBuffer(img.data, normHex, false);
    cctx.putImageData(img, 0, 0);
  } catch {
    return null;
  }

  const cv = finalizeGpuRigPartCanvas(scratch.canvas, part.sw, part.sh);
  if (!cv) return null;

  if (rigSkinPartCache.size >= MAX_RIG_SKIN_CACHE) {
    const oldestKey = rigSkinPartCache.keys().next().value;
    if (oldestKey) {
      const oldest = rigSkinPartCache.get(oldestKey);
      if (oldest) {
        oldest.width = 0;
        oldest.height = 0;
      }
      rigSkinPartCache.delete(oldestKey);
    }
  }
  rigSkinPartCache.set(cacheKey, cv);
  return cv;
}

function getSkinTintedFemaleHead(
  femaleHeadKey: FemaleHeadSpriteKey,
  skinTone: string | undefined,
  race: CivilizedRace
): ProcessedSprite | null {
  if (!skinTone || race === 'orc') return getLoadedSprite(femaleHeadKey);
  return getTintedAgentSprite(femaleHeadKey, 'rig_skin', skinTone) ?? getLoadedSprite(femaleHeadKey);
}

/**
 * Proporções individuais determinísticas por `agent.id` (0 bytes persistidos no save):
 * altura em `[0.92, 1.08]` e largura/porte em `[0.94, 1.06]`.
 * Para string vazia retorna escala neutra `{ heightScale: 1, widthScale: 1 }`.
 */
export function computeIndividualBodyScale(agentId: string): {
  heightScale: number;
  widthScale: number;
} {
  if (!agentId) return { heightScale: 1, widthScale: 1 };
  let h1 = 2166136261;
  let h2 = 374761393;
  for (let i = 0; i < agentId.length; i++) {
    const c = agentId.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 16777619);
    h2 = Math.imul(h2 ^ (c + i * 17), 668265263);
  }
  const uH = (h1 >>> 0) / 4294967296;
  const uW = (h2 >>> 0) / 4294967296;
  return {
    heightScale: +(0.92 + uH * 0.16).toFixed(4),
    widthScale: +(0.94 + uW * 0.12).toFixed(4),
  };
}

let rigFlashScratch: HTMLCanvasElement | null = null;
let rigFlashCtx: CanvasRenderingContext2D | null = null;
const RIG_FLASH_SIZE = 184;

function getRigFlashScratch(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  if (!rigFlashScratch) {
    rigFlashScratch = document.createElement('canvas');
    rigFlashScratch.width = RIG_FLASH_SIZE;
    rigFlashScratch.height = RIG_FLASH_SIZE;
    rigFlashCtx = rigFlashScratch.getContext('2d');
  }
  if (!rigFlashCtx) return null;
  rigFlashCtx.setTransform(1, 0, 0, 1, 0, 0);
  rigFlashCtx.imageSmoothingEnabled = true;
  rigFlashCtx.imageSmoothingQuality = 'high';
  rigFlashCtx.globalCompositeOperation = 'source-over';
  rigFlashCtx.globalAlpha = 1;
  rigFlashCtx.clearRect(0, 0, RIG_FLASH_SIZE, RIG_FLASH_SIZE);
  return { canvas: rigFlashScratch, ctx: rigFlashCtx };
}

/**
 * Converte um socket normalizado (0..1) na peça pai para coordenadas locais
 * relativas ao pivô da própria peça pai (já escaladas por `pxScale`).
 */
function socketOffsetFromPivot(
  parentPart: VillagerRigPartDef,
  socket: RigSocketDef,
  pxScale: number
): { x: number; y: number } {
  return {
    x: (socket.nx - parentPart.pivotX) * parentPart.sw * pxScale,
    y: (socket.ny - parentPart.pivotY) * parentPart.sh * pxScale,
  };
}

/** Desenha uma peça centrada no seu próprio pivô (0, 0) na matriz atual. */
function drawPartAtOrigin(
  ctx: CanvasRenderingContext2D,
  sheetKey: RigSheetKey,
  sprite: ProcessedSprite,
  part: VillagerRigPartDef,
  tintHex: string | undefined,
  hasClanTint: boolean,
  pxScale: number,
  uniformMonsterTint = false,
  skinTone?: string,
  nemesisClothTint = false
): void {
  const dw = part.sw * pxScale;
  const dh = part.sh * pxScale;
  const ox = -dw * part.pivotX;
  const oy = -dh * part.pivotY;
  const skinCached = !uniformMonsterTint
    ? getSkinTintedRigPartCanvas(sheetKey, sprite, part, skinTone)
    : null;
  if (skinCached) {
    ctx.drawImage(skinCached, ox, oy, dw, dh);
    return;
  }
  const cached = getTintedRigPartCanvas(
    sheetKey,
    sprite,
    part,
    tintHex,
    hasClanTint,
    uniformMonsterTint,
    nemesisClothTint
  );
  if (cached) {
    ctx.drawImage(cached, ox, oy, dw, dh);
  } else {
    ctx.drawImage(sprite.source, part.sx, part.sy, part.sw, part.sh, ox, oy, dw, dh);
  }
}

/**
 * Desenha um sprite de cabelo/barba/chapéu do Paper Doll dentro do `HEAD_SOCKET`
 * (já dentro da transformação `save()/translate()/rotate()/scale()` da peça `head`).
 */
function drawHeadSocketOverlay(
  ctx: CanvasRenderingContext2D,
  sprite: ProcessedSprite,
  anchor: LayerAnchor,
  refH: number,
  centerX: number,
  centerY: number
): void {
  const aspect = sprite.width / Math.max(1, sprite.height);
  let drawW: number;
  let drawH: number;
  if (anchor.w !== undefined) {
    drawW = anchor.w * refH;
    drawH = drawW / Math.max(0.05, aspect);
  } else {
    drawH = (anchor.h ?? 0.35) * refH;
    drawW = drawH * aspect;
  }
  const dx = (anchor.cx - RIG_TEMPLATE_HUMANOID.sockets.HEAD_SOCKET.paperDollCenterX) * refH;
  const dy = (anchor.cy - RIG_TEMPLATE_HUMANOID.sockets.HEAD_SOCKET.paperDollCenterY) * refH;
  const cx = centerX + dx;
  const cy = centerY + dy;

  if (anchor.rot) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(anchor.rot);
    ctx.drawImage(sprite.source, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    ctx.restore();
  } else {
    ctx.drawImage(sprite.source, cx - drawW * 0.5, cy - drawH * 0.5, drawW, drawH);
  }
}

/**
 * Desenha um chapéu/elmo/coroa/capuz usando a calibração dedicada em `RIG_TEMPLATE_HUMANOID.headgear`
 * relativa ao `HEAD_SOCKET` (em pixels da folha 512×512 escalados por `pxScale`).
 */
function drawCalibratedHeadgearInSocket(
  ctx: CanvasRenderingContext2D,
  key: CalibratedHeadgearKey,
  sprite: ProcessedSprite,
  pxScale: number,
  centerX: number,
  centerY: number
): void {
  const cal = RIG_TEMPLATE_HUMANOID.headgear[key];
  const aspect = sprite.width / Math.max(1, sprite.height);
  const drawW = cal.widthSheetPx * pxScale;
  const drawH = drawW / Math.max(0.05, aspect);
  const cx = centerX + cal.offsetX * pxScale;
  const cy = centerY + cal.offsetY * pxScale;

  if (cal.rot) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(cal.rot);
    ctx.drawImage(sprite.source, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    ctx.restore();
  } else {
    ctx.drawImage(sprite.source, cx - drawW * 0.5, cy - drawH * 0.5, drawW, drawH);
  }
}

/**
 * Desenha barba, cabelo (com tint grisalho em idosos) e chapéus/elmos/coroa/capuz calibrados
 * diretamente dentro da transformação da peça `head` (`HEAD_SOCKET`).
 */
function drawHeadAccessoriesInSocket(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  season: Season,
  pxScale: number,
  profile: HumanoidRigProfile,
  expression: AgentExpression,
  isClanLeader: boolean,
  armorSheetKey: RigSheetKey | null,
  clanCrest: ClanCrest | null = null
): void {
  const headPart = RIG_TEMPLATE_HUMANOID.parts.head;
  const hs = RIG_TEMPLATE_HUMANOID.sockets.HEAD_SOCKET;
  const centerX = (hs.nx - headPart.pivotX) * headPart.sw * pxScale;
  const centerY = (hs.ny - headPart.pivotY) * headPart.sh * pxScale;
  const refH = hs.paperDollRefPx * pxScale;

  // Olhos fechados quando dormindo/descansando usando o tom de pele genético real
  if (expression === 'sleeping') {
    const eyeY = centerY + headPart.sh * pxScale * 0.06;
    const rEye = 57 * pxScale * 0.085;
    ctx.fillStyle =
      agent.species === 'goblin'
        ? '#91A967'
        : agent.race === 'orc'
          ? '#95A96C'
          : (agent.appearance?.skinTone ?? '#F2C7A3');
    ctx.beginPath();
    ctx.ellipse(centerX - rEye * 0.4, eyeY, rEye * 1.15, rEye * 1.05, 0, 0, Math.PI * 2);
    ctx.ellipse(centerX + rEye * 2.15, eyeY, rEye * 1.05, rEye * 1.05, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3b2f24';
    ctx.lineWidth = Math.max(0.9, pxScale * 6.5);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(centerX - rEye * 1.25, eyeY + rEye * 0.15);
    ctx.quadraticCurveTo(centerX - rEye * 0.4, eyeY + rEye * 0.8, centerX + rEye * 0.45, eyeY + rEye * 0.15);
    ctx.moveTo(centerX + rEye * 1.35, eyeY + rEye * 0.15);
    ctx.quadraticCurveTo(centerX + rEye * 2.15, eyeY + rEye * 0.8, centerX + rEye * 2.95, eyeY + rEye * 0.15);
    ctx.stroke();
  }

  // Micro-detalhes faciais genéticos e micro-expressões sutis acompanhando a rotação da cabeça
  drawFaceMicroOverlaysInSocket(ctx, agent, pxScale, centerX, centerY, expression, clanCrest);

  // Goblins são carecas e usam chapéus calibrados (Xamã / Hobgoblin) direto no HEAD_SOCKET
  if (agent.species === 'goblin') {
    const nemDye = agent.nemesis ? getNemesisRankVisualTheme(agent.nemesis.rank).clothTintHex : null;
    if (agent.goblinRole === 'hobgoblin') {
      const hobHelm = nemDye
        ? (getTintedAgentSprite('hat_hobgoblin_helm', 'nemesis_headgear', nemDye) ??
          getLoadedSprite('hat_hobgoblin_helm'))
        : getLoadedSprite('hat_hobgoblin_helm');
      if (hobHelm) {
        drawCalibratedHeadgearInSocket(ctx, 'hat_hobgoblin_helm', hobHelm, pxScale, centerX, centerY);
      }
    } else if (agent.goblinRole === 'shaman') {
      const shamanHat = nemDye
        ? (getTintedAgentSprite('hat_shaman', 'nemesis_headgear', nemDye) ??
          getLoadedSprite('hat_shaman'))
        : getLoadedSprite('hat_shaman');
      if (shamanHat) {
        drawCalibratedHeadgearInSocket(ctx, 'hat_shaman', shamanHat, pxScale, centerX, centerY);
      }
    }
    return;
  }

  // Bandidos usam base careca (`monster_bandit_rigsheet`) pronta para receber `hat_bandit_hood` no HEAD_SOCKET
  if (agent.species === 'bandit') {
    const nemDye = agent.nemesis ? getNemesisRankVisualTheme(agent.nemesis.rank).clothTintHex : null;
    const hood = nemDye
      ? (getTintedAgentSprite('hat_bandit_hood', 'nemesis_headgear', nemDye) ??
        getLoadedSprite('hat_bandit_hood'))
      : getLoadedSprite('hat_bandit_hood');
    if (hood) {
      drawCalibratedHeadgearInSocket(ctx, 'hat_bandit_hood', hood, pxScale, centerX, centerY);
    }
    return;
  }

  const effectiveHairColor = profile.hairTintOverride ?? agent.appearance.hairColor;
  const isAdultLike = agent.lifeStage === 'adult' || agent.lifeStage === 'elder';
  const isWinter = season === 'Inverno';
  const isProphet = isSacredProphet(agent);
  const wearsHealerHood =
    !isProphet && (agent.profession === 'Curandeiro' || agent.action === 'healing');
  const isMage = !isProphet && isAdultLike && hasMagicAffinity(agent) && !wearsHealerHood;
  const wearsCrown = isAdultLike && isClanLeader;
  const wearsHelmet = !isProphet && isAdultLike && armorSheetKey === 'armor_steel_rigsheet';
  const isMerchant =
    !isProphet && agent.profession === 'Mercador' && !isWinter && !wearsHealerHood && !armorSheetKey;
  const isFarmer =
    !isProphet && agent.profession === 'Fazendeiro' && !isWinter && !wearsHealerHood && !armorSheetKey;

  // 1. Barba masculina (adultos/idosos e anões masculinos não-crianças, grisalha em idosos)
  const hasDwarfBeard = agent.race === 'dwarf' && agent.gender === 'male' && agent.lifeStage !== 'child';
  if ((agent.gender === 'male' && isAdultLike && agent.appearance.beardStyle === 'short') || hasDwarfBeard) {
    const beardSprite = getTintedAgentSprite('beard_short', 'hair', effectiveHairColor);
    if (beardSprite) {
      drawHeadSocketOverlay(
        ctx,
        beardSprite,
        PAPER_DOLL_ANCHORS.beard_short,
        hasDwarfBeard ? refH * 1.12 : refH,
        centerX,
        centerY + (hasDwarfBeard ? 3.5 * pxScale : 0)
      );
    }
  }

  // 2. Cabelos existentes do Paper Doll encaixados sobre o topo careca liso
  const crownLoaded = wearsCrown ? getLoadedSprite('hat_crown') : null;
  const helmetLoaded = wearsHelmet ? getLoadedSprite('hat_helmet') : null;
  const wizardLoaded = isMage ? getLoadedSprite('hat_wizard') : null;
  const wearsElfHood =
    !isProphet &&
    (armorSheetKey === 'armor_elven_cloak_rigsheet' ||
      (isAdultLike && agent.equipment?.armorSpriteKey === 'armor_elven_cloak') ||
      (agent.race === 'elf' && !isWinter && (agent.profession === 'Caçador' || Boolean(agent.guildMember))));
  const elfHoodLoaded = wearsElfHood ? getLoadedSprite('hat_elf_hood') : null;
  const hidesHighHair =
    !crownLoaded &&
    (Boolean(helmetLoaded) ||
      Boolean(wizardLoaded) ||
      wearsHealerHood ||
      Boolean(elfHoodLoaded) ||
      (isWinter && !isProphet)) &&
    (agent.appearance.hairStyle === 'bun' || agent.appearance.hairStyle === 'curly');

  if (!hidesHighHair) {
    const hairKey = getHairSpriteKey(agent.appearance.hairStyle);
    const hairSprite =
      getTintedAgentSprite(hairKey, 'hair', effectiveHairColor) ?? getLoadedSprite(hairKey);
    if (hairSprite) {
      drawHeadSocketOverlay(
        ctx,
        hairSprite,
        getHairAnchor(agent.appearance.hairStyle),
        refH,
        centerX,
        centerY
      );
    }
  }

  // 3. Chapéus, elmos, coroa e capuz calibrados dentro do HEAD_SOCKET (Profeta dispensa gorro de inverno)
  if (crownLoaded) {
    drawCalibratedHeadgearInSocket(ctx, 'hat_crown', crownLoaded, pxScale, centerX, centerY);
  } else if (helmetLoaded) {
    drawCalibratedHeadgearInSocket(ctx, 'hat_helmet', helmetLoaded, pxScale, centerX, centerY);
  } else if (wearsHealerHood) {
    const healerHood = getLoadedSprite('hood_healer');
    const hood =
      healerHood ??
      getTintedAgentSprite('hat_hood', 'cape_clan', '#2F7A54') ??
      getLoadedSprite('hat_hood');
    if (hood) {
      drawCalibratedHeadgearInSocket(
        ctx,
        healerHood ? 'hood_healer' : 'hat_hood',
        hood,
        pxScale,
        centerX,
        centerY
      );
    }
  } else if (wizardLoaded) {
    drawCalibratedHeadgearInSocket(ctx, 'hat_wizard', wizardLoaded, pxScale, centerX, centerY);
  } else if (elfHoodLoaded) {
    drawCalibratedHeadgearInSocket(ctx, 'hat_elf_hood', elfHoodLoaded, pxScale, centerX, centerY);
  } else if (isWinter && !isProphet) {
    const hatWinter = getLoadedSprite('hat_winter');
    if (hatWinter) {
      drawCalibratedHeadgearInSocket(ctx, 'hat_winter', hatWinter, pxScale, centerX, centerY);
    } else {
      const winterHood =
        getTintedAgentSprite('hat_hood', 'cape_clan', clanCrest?.primaryColor ?? '#6C4E3A') ??
        getLoadedSprite('hat_hood');
      if (winterHood) {
        drawCalibratedHeadgearInSocket(ctx, 'hat_hood', winterHood, pxScale, centerX, centerY);
      }
    }
  } else if (isMerchant) {
    const hatMerchant = getLoadedSprite('hat_merchant');
    if (hatMerchant) {
      drawCalibratedHeadgearInSocket(ctx, 'hat_merchant', hatMerchant, pxScale, centerX, centerY);
    }
  } else if (isFarmer) {
    const hatStraw = getLoadedSprite('hat_straw');
    if (hatStraw) {
      drawCalibratedHeadgearInSocket(ctx, 'hat_straw', hatStraw, pxScale, centerX, centerY);
    }
  }
}

/**
 * Micro-detalhes faciais determinísticos (sardas, pinta, cicatriz, pintura de guerra do clã)
 * e micro-expressões sutis (`tired`, `focused`, `hungry`, `happy`) dentro do `HEAD_SOCKET`.
 */
function drawFaceMicroOverlaysInSocket(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  pxScale: number,
  centerX: number,
  centerY: number,
  expression: AgentExpression,
  clanCrest: ClanCrest | null
): void {
  if (agent.species === 'bandit') return;
  const s = pxScale * 10;
  const cheekY = centerY + 1.45 * s;
  const browY = centerY - 0.15 * s;
  const mouthY = centerY + 2.35 * s;

  // Hash leve estável por agente para marcas genéticas discretas
  const hash = Math.floor(computeAgentPhaseOffset(agent.id) * 1000);
  const hasScar =
    agent.acquiredTraits?.includes('Cicatrizado') ||
    agent.acquiredTraits?.includes('Veterano') ||
    agent.traits?.includes('Veterano');
  const hasFreckles = !hasScar && agent.species === 'human' && (hash % 5 === 0);
  const hasBeautyMark = !hasScar && !hasFreckles && agent.species === 'human' && (hash % 7 === 0);
  const hasWarPaint =
    Boolean(clanCrest) &&
    (agent.profession === 'Caçador' || agent.action === 'defending' || agent.action === 'raiding') &&
    (agent.species === 'human' || agent.species === 'goblin');

  ctx.save();
  if (hasFreckles) {
    ctx.fillStyle = 'rgba(122, 74, 48, 0.42)';
    const r = Math.max(0.55, 0.22 * s);
    ctx.beginPath();
    ctx.arc(centerX - 0.6 * s, cheekY, r, 0, Math.PI * 2);
    ctx.arc(centerX - 1.2 * s, cheekY + 0.18 * s, r * 0.85, 0, Math.PI * 2);
    ctx.arc(centerX + 1.65 * s, cheekY, r, 0, Math.PI * 2);
    ctx.arc(centerX + 2.2 * s, cheekY + 0.15 * s, r * 0.85, 0, Math.PI * 2);
    ctx.fill();
  }
  if (hasBeautyMark) {
    ctx.fillStyle = 'rgba(59, 47, 36, 0.65)';
    ctx.beginPath();
    ctx.arc(centerX + 1.85 * s, cheekY + 0.45 * s, Math.max(0.55, 0.22 * s), 0, Math.PI * 2);
    ctx.fill();
  }
  if (hasScar) {
    ctx.strokeStyle = 'rgba(148, 72, 62, 0.72)';
    ctx.lineWidth = Math.max(0.75, 0.28 * s);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(centerX + 1.15 * s, browY - 0.25 * s);
    ctx.lineTo(centerX + 1.85 * s, cheekY + 0.55 * s);
    ctx.stroke();
  }
  if (hasWarPaint && clanCrest) {
    ctx.strokeStyle = clanCrest.primaryColor;
    ctx.globalAlpha = 0.58;
    ctx.lineWidth = Math.max(0.9, 0.34 * s);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(centerX - 1.35 * s, cheekY - 0.1 * s);
    ctx.lineTo(centerX - 0.25 * s, cheekY + 0.15 * s);
    ctx.moveTo(centerX + 1.45 * s, cheekY + 0.15 * s);
    ctx.lineTo(centerX + 2.55 * s, cheekY - 0.1 * s);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Micro-expressões sutis
  if (expression === 'focused') {
    ctx.strokeStyle = 'rgba(59, 47, 36, 0.72)';
    ctx.lineWidth = Math.max(0.75, 0.26 * s);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(centerX - 0.9 * s, browY - 0.22 * s);
    ctx.lineTo(centerX + 0.1 * s, browY + 0.08 * s);
    ctx.moveTo(centerX + 1.05 * s, browY + 0.08 * s);
    ctx.lineTo(centerX + 2.1 * s, browY - 0.22 * s);
    ctx.stroke();
  } else if (expression === 'tired') {
    ctx.strokeStyle = 'rgba(110, 78, 72, 0.42)';
    ctx.lineWidth = Math.max(0.65, 0.24 * s);
    ctx.beginPath();
    ctx.moveTo(centerX - 0.8 * s, cheekY - 0.4 * s);
    ctx.quadraticCurveTo(centerX - 0.2 * s, cheekY - 0.1 * s, centerX + 0.4 * s, cheekY - 0.4 * s);
    ctx.moveTo(centerX + 1.15 * s, cheekY - 0.4 * s);
    ctx.quadraticCurveTo(centerX + 1.75 * s, cheekY - 0.1 * s, centerX + 2.35 * s, cheekY - 0.4 * s);
    ctx.stroke();
  } else if (expression === 'hungry') {
    ctx.strokeStyle = 'rgba(59, 47, 36, 0.66)';
    ctx.lineWidth = Math.max(0.7, 0.24 * s);
    ctx.beginPath();
    ctx.arc(centerX + 0.65 * s, mouthY + 0.28 * s, Math.max(0.8, 0.38 * s), Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  } else if (expression === 'happy') {
    ctx.fillStyle = 'rgba(222, 122, 108, 0.26)';
    ctx.beginPath();
    ctx.ellipse(centerX - 0.9 * s, cheekY, Math.max(0.9, 0.48 * s), Math.max(0.55, 0.26 * s), 0, 0, Math.PI * 2);
    ctx.ellipse(centerX + 2.05 * s, cheekY, Math.max(0.9, 0.48 * s), Math.max(0.55, 0.26 * s), 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (expression === 'combat') {
    ctx.strokeStyle = 'rgba(59, 47, 36, 0.86)';
    ctx.lineWidth = Math.max(0.85, 0.3 * s);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(centerX - 1.0 * s, browY - 0.38 * s);
    ctx.lineTo(centerX + 0.15 * s, browY + 0.22 * s);
    ctx.moveTo(centerX + 1.0 * s, browY + 0.22 * s);
    ctx.lineTo(centerX + 2.15 * s, browY - 0.38 * s);
    ctx.moveTo(centerX + 0.15 * s, mouthY + 0.15 * s);
    ctx.lineTo(centerX + 1.15 * s, mouthY + 0.05 * s);
    ctx.stroke();
  } else if (expression === 'sad') {
    ctx.strokeStyle = 'rgba(74, 58, 48, 0.72)';
    ctx.lineWidth = Math.max(0.75, 0.26 * s);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(centerX - 0.95 * s, browY + 0.22 * s);
    ctx.lineTo(centerX + 0.1 * s, browY - 0.26 * s);
    ctx.moveTo(centerX + 1.05 * s, browY - 0.26 * s);
    ctx.lineTo(centerX + 2.1 * s, browY + 0.22 * s);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(centerX + 0.65 * s, mouthY + 0.42 * s, Math.max(0.85, 0.4 * s), Math.PI * 1.18, Math.PI * 1.82);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Desenha a camada de costas atrás do torso dentro da hierarquia do tronco:
 * - `back_cape` (+ `cape_clan` com a cor do clã para líderes, mestres ou armaduras de ferro/aço)
 * - `back_quiver` (caçadores e goblins arqueiros)
 * - `back_merchant_pack` (mercadores e viajantes da caravana)
 */
function drawRigBackGear(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  pxScale: number,
  bodyH: number,
  clanCrest: ClanCrest | null,
  isClanLeader: boolean,
  armorSheetKey: RigSheetKey | null,
  isMerchantCaravan?: boolean
): void {
  const isGoblin = agent.species === 'goblin';
  const wearsMerchantPack =
    Boolean(isMerchantCaravan) || (!isGoblin && agent.profession === 'Mercador');
  const wearsQuiver =
    (!isGoblin && agent.profession === 'Caçador' && agent.lifeStage !== 'child') ||
    (isGoblin && agent.goblinRole === 'archer');
  const wearsCape =
    !isGoblin &&
    agent.species !== 'bandit' &&
    agent.lifeStage !== 'child' &&
    (isClanLeader ||
      agent.mastery === 'Mestre' ||
      armorSheetKey === 'armor_iron_rigsheet' ||
      armorSheetKey === 'armor_steel_rigsheet' ||
      Boolean(clanCrest && (agent.profession === 'Caçador' || agent.profession === 'Ferreiro' || agent.guildMember)));

  const torsoW = RIG_TEMPLATE_HUMANOID.parts.torso.sw * pxScale;
  const torsoH = RIG_TEMPLATE_HUMANOID.parts.torso.sh * pxScale;

  if (wearsCape) {
    const capeSprite = clanCrest
      ? (getTintedAgentSprite('back_cape', 'cape_clan', clanCrest.primaryColor) ??
        getLoadedSprite('back_cape'))
      : getLoadedSprite('back_cape');
    if (capeSprite) {
      const cw = torsoW * 1.18;
      const ch = cw * (capeSprite.height / Math.max(1, capeSprite.width));
      ctx.drawImage(capeSprite.source, -cw * 0.62, -torsoH * 0.72, cw, ch);
    }
  }
  if (wearsQuiver) {
    const quiver = getLoadedSprite('back_quiver');
    if (quiver) {
      const qw = bodyH * 0.28;
      const qh = qw * (quiver.height / Math.max(1, quiver.width));
      ctx.save();
      ctx.translate(-torsoW * 0.34, -torsoH * 0.66);
      ctx.rotate(-0.22);
      ctx.drawImage(quiver.source, -qw * 0.5, -qh * 0.22, qw, qh);
      ctx.restore();
    }
  }
  if (wearsMerchantPack) {
    const pack = getLoadedSprite('back_merchant_pack');
    if (pack) {
      const pw = bodyH * 0.34;
      const ph = pw * (pack.height / Math.max(1, pack.width));
      ctx.drawImage(pack.source, -torsoW * 0.52 - pw * 0.28, -torsoH * 0.64, pw, ph);
    }
  }
}

// ---------------------------------------------------------------------------
// Biblioteca de Animações Articuladas (`RIG_TEMPLATE_HUMANOID`) com lerp + dt clamp
// ---------------------------------------------------------------------------

export type RigAnimationClip =
  | 'idle'
  | 'walk'
  | 'chop'
  | 'mine'
  | 'build'
  | 'harvest'
  | 'fish'
  | 'attack_melee'
  | 'attack_ranged'
  | 'rest'
  | 'unconscious';

export interface RigPose {
  hipFront: number;
  hipBack: number;
  kneeFront: number;
  kneeBack: number;
  shoulderFront: number;
  shoulderBack: number;
  forearmFront: number;
  forearmBack: number;
  torsoTilt: number;
  /** Balanço vertical do tronco em pixels da folha (negativo = sobe) */
  torsoBobPx: number;
  /** Avanço horizontal do tronco em pixels da folha (positivo = avança na direção do olhar) */
  torsoLungePx: number;
  headTilt: number;
  /** Balanço vertical secundário da cabeça em pixels da folha */
  headBobPx: number;
  /** Inclinação extra de pulso aplicada no HAND_SOCKET em radianos */
  toolExtraAngle: number;
  /** Velocidade exponencial de interpolação (1/s) para transições suaves entre estados */
  blendRate: number;
}

interface RigPoseCacheEntry extends RigPose {
  lastTime: number;
}

/** Delta time máximo permitido por frame de animação para blindar contra spikes/tab-switch */
export const MAX_RIG_ANIM_DT = 0.05;

const MAX_RIG_POSE_CACHE = 256;
const rigPoseCache = new Map<string, RigPoseCacheEntry>();

const TARGET_POSE_SCRATCH: RigPose = {
  hipFront: 0,
  hipBack: 0,
  kneeFront: 0,
  kneeBack: 0,
  shoulderFront: 0,
  shoulderBack: 0,
  forearmFront: 0,
  forearmBack: 0,
  torsoTilt: 0,
  torsoBobPx: 0,
  torsoLungePx: 0,
  headTilt: 0,
  headBobPx: 0,
  toolExtraAngle: 0,
  blendRate: 10,
};

/**
 * Gera um `phaseOffset` determinístico em `[0, 2π)` a partir de `agent.id` (FNV-1a 32-bit),
 * evitando que aldeões respirem, caminhem ou trabalhem sincronizados como robôs.
 */
export function computeAgentPhaseOffset(agentId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < agentId.length; i++) {
    hash ^= agentId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) / 4294967296) * Math.PI * 2;
}

/** Resolve o clipe de animação articulada ativo para o agente no frame atual. */
export function resolveRigAnimationClip(
  agent: Pick<Agent, 'action' | 'unconscious'> | undefined,
  effectiveItem: HeldItem,
  speedRatio: number
): RigAnimationClip {
  if (agent?.unconscious || agent?.action === 'unconscious') return 'unconscious';
  if (agent?.action === 'resting' && speedRatio <= 0.06) return 'rest';
  if (speedRatio > 0.08) return 'walk';

  const action = agent?.action;
  if (action === 'chopping') return 'chop';
  if (action === 'mining') return 'mine';
  if (action === 'building' || action === 'forging') return 'build';
  if (action === 'farming' || action === 'foraging') return 'harvest';
  if (action === 'fishing') return 'fish';

  const isCombatOrCast =
    action === 'hunting' ||
    action === 'defending' ||
    action === 'raiding' ||
    action === 'healing';
  if (isCombatOrCast) {
    if (
      effectiveItem === 'bow' ||
      effectiveItem === 'crossbow' ||
      effectiveItem === 'staff' ||
      action === 'healing'
    ) {
      return 'attack_ranged';
    }
    return 'attack_melee';
  }
  return 'idle';
}

function wrapUnitCycle(v: number): number {
  const m = v % 1;
  return m < 0 ? m + 1 : m;
}

/**
 * Calcula a pose alvo (sem alocações quando reutiliza `out`) para qualquer clipe da biblioteca:
 * `idle`, `walk`, `chop`, `mine`, `build`, `harvest`, `fish`, `attack_melee`, `attack_ranged`,
 * `rest` e `unconscious`.
 */
export function evaluateRigTargetPose(
  clip: RigAnimationClip,
  animTime: number,
  phaseOffset: number,
  stridePhase: number,
  speedRatio: number,
  effectiveItem: HeldItem,
  hasHeldItem: boolean,
  profile: Pick<HumanoidRigProfile, 'torsoLean'>,
  out: RigPose = { ...TARGET_POSE_SCRATCH }
): RigPose {
  const sockets = RIG_TEMPLATE_HUMANOID.sockets;
  const shBackRest = sockets.SHOULDER_BACK_SOCKET.restAngle ?? -0.27;
  const shFrontRest = sockets.SHOULDER_FRONT_SOCKET.restAngle ?? 0.17;
  const elBackRest = sockets.ELBOW_BACK_SOCKET.restAngle ?? -0.14;
  const elFrontRest = sockets.ELBOW_FRONT_SOCKET.restAngle ?? -0.14;
  const cycleShift = phaseOffset / (Math.PI * 2);

  // Estado neutro de base
  out.hipFront = 0;
  out.hipBack = 0;
  out.kneeFront = 0;
  out.kneeBack = 0;
  out.shoulderBack = shBackRest;
  out.forearmBack = elBackRest;
  out.shoulderFront = shFrontRest + (hasHeldItem ? -0.22 : 0);
  out.forearmFront = elFrontRest + (hasHeldItem ? -0.20 : 0);
  out.torsoTilt = profile.torsoLean;
  out.torsoBobPx = 0;
  out.torsoLungePx = 0;
  out.headTilt = 0;
  out.headBobPx = 0;
  out.toolExtraAngle = 0;
  out.blendRate = 10;

  switch (clip) {
    case 'unconscious': {
      out.blendRate = 12;
      return out;
    }

    case 'rest': {
      const breath = Math.sin(animTime * 1.9 + phaseOffset);
      out.hipFront = -0.34;
      out.hipBack = -0.22;
      out.kneeFront = 0.48;
      out.kneeBack = 0.36;
      out.shoulderBack = shBackRest + 0.08;
      out.forearmBack = elBackRest - 0.16;
      out.shoulderFront = shFrontRest - 0.12;
      out.forearmFront = elFrontRest - 0.24;
      out.torsoTilt = profile.torsoLean + 0.11 + breath * 0.015;
      out.torsoBobPx = 6 + breath * 0.9;
      out.headTilt = 0.10 + breath * 0.02;
      out.headBobPx = breath * 0.9;
      out.blendRate = 8;
      return out;
    }

    case 'walk': {
      const amp = Math.min(1, Math.max(0.32, speedRatio));
      const p = stridePhase + phaseOffset;
      const s = Math.sin(p) * amp;
      const strideBob = Math.abs(Math.sin(p)) * amp;
      const headLagBob = Math.abs(Math.sin(p - 0.35)) * amp;

      out.hipFront = s * 0.42;
      out.hipBack = -s * 0.42;
      out.kneeFront = Math.max(0, -Math.cos(p)) * 0.38 * amp;
      out.kneeBack = Math.max(0, Math.cos(p)) * 0.38 * amp;

      out.shoulderBack = shBackRest + s * 0.46;
      out.forearmBack = elBackRest - Math.max(0, -s) * 0.20;
      out.shoulderFront = shFrontRest + (hasHeldItem ? -0.24 : 0) - s * (hasHeldItem ? 0.28 : 0.46);
      out.forearmFront = elFrontRest + (hasHeldItem ? -0.22 : 0) - Math.max(0, s) * 0.18;

      out.torsoTilt = profile.torsoLean + 0.065 * amp;
      out.torsoBobPx = -strideBob * 9.5;
      out.headTilt = -0.02 * amp + Math.sin(p * 2) * 0.025 * amp;
      out.headBobPx = -headLagBob * 3.8;
      out.toolExtraAngle = -s * 0.08;
      out.blendRate = 12;
      return out;
    }

    case 'chop': {
      // Machado: levantamento amplo para trás/cima + golpe firme descendente com easing de impacto
      const u = wrapUnitCycle(animTime * 1.35 + cycleShift);
      let lift = 0;
      let strike = 0;
      if (u < 0.56) {
        const t = u / 0.56;
        lift = 1 - (1 - t) * (1 - t); // ease-out wind-up
      } else if (u < 0.78) {
        const t = (u - 0.56) / 0.22;
        strike = t * t * t; // ease-in heavy impact
        lift = 1 - strike;
      } else {
        const t = (u - 0.78) / 0.22;
        strike = 1 - t * t; // rebound
      }
      out.hipFront = -0.14;
      out.hipBack = 0.16;
      out.kneeFront = 0.14 + strike * 0.12;
      out.kneeBack = 0.12;
      out.shoulderFront = shFrontRest - 0.28 - lift * 1.32 + strike * 0.62;
      out.forearmFront = elFrontRest - 0.26 + lift * 0.42 - strike * 0.28;
      out.shoulderBack = shBackRest - 0.22 - lift * 0.35 + strike * 0.24;
      out.forearmBack = elBackRest - 0.22;
      out.torsoTilt = profile.torsoLean - 0.12 * lift + 0.24 * strike;
      out.torsoBobPx = -4.5 * lift + 5.0 * strike;
      out.torsoLungePx = -3.0 * lift + 7.0 * strike;
      out.headTilt = -0.06 * lift + 0.08 * strike;
      out.toolExtraAngle = -0.32 * lift + 0.48 * strike;
      out.blendRate = 16;
      return out;
    }

    case 'mine': {
      // Picareta: erguer alto acima do ombro + golpe seco e preciso para baixo
      const u = wrapUnitCycle(animTime * 1.25 + cycleShift);
      let lift = 0;
      let strike = 0;
      let jar = 0;
      if (u < 0.58) {
        const t = u / 0.58;
        lift = 1 - (1 - t) * (1 - t);
      } else if (u < 0.75) {
        const t = (u - 0.58) / 0.17;
        strike = t * t * t;
        lift = 1 - strike;
      } else {
        const t = (u - 0.75) / 0.25;
        strike = 1 - t;
        jar = Math.sin(t * Math.PI * 3) * (1 - t) * 0.08;
      }
      out.hipFront = -0.16;
      out.hipBack = 0.18;
      out.kneeFront = 0.16 + strike * 0.14;
      out.kneeBack = 0.14;
      out.shoulderFront = shFrontRest - 0.24 - lift * 1.66 + strike * 0.46 + jar;
      out.forearmFront = elFrontRest - 0.36 + lift * 0.52 - strike * 0.24;
      out.shoulderBack = shBackRest - 0.28 - lift * 0.40 + strike * 0.18;
      out.forearmBack = elBackRest - 0.26;
      out.torsoTilt = profile.torsoLean - 0.15 * lift + 0.26 * strike;
      out.torsoBobPx = -5.5 * lift + 6.5 * strike;
      out.torsoLungePx = -3.5 * lift + 5.5 * strike;
      out.headTilt = -0.08 * lift + 0.10 * strike;
      out.toolExtraAngle = -0.38 * lift + 0.56 * strike + jar * 1.4;
      out.blendRate = 18;
      return out;
    }

    case 'build': {
      // Martelo/Forja: batidas curtas e ritmadas na altura do peito/cintura
      const u = wrapUnitCycle(animTime * 2.35 + cycleShift);
      const lift = u < 0.52 ? u / 0.52 : 1 - ((u - 0.52) / 0.48) * ((u - 0.52) / 0.48);
      const impact = 1 - lift;

      out.hipFront = -0.08;
      out.hipBack = 0.10;
      out.kneeFront = 0.10;
      out.kneeBack = 0.08;
      out.shoulderFront = shFrontRest - 0.40 - lift * 0.36 + impact * 0.12;
      out.forearmFront = elFrontRest - 0.26 - lift * 0.46 + impact * 0.20;
      out.shoulderBack = shBackRest - 0.26;
      out.forearmBack = elBackRest - 0.28;
      out.torsoTilt = profile.torsoLean + 0.13 + impact * 0.04;
      out.torsoBobPx = 2.0 + impact * 2.2;
      out.headTilt = 0.06;
      out.toolExtraAngle = -0.26 * lift + 0.30 * impact;
      out.blendRate = 16;
      return out;
    }

    case 'harvest': {
      // Colheita/Lavoura: tronco inclinado à frente + movimento de varrer/puxar próximo ao solo
      const p = animTime * 3.4 + phaseOffset;
      const sweep = Math.sin(p);
      const pull = Math.cos(p);

      out.hipFront = -0.18;
      out.hipBack = 0.14;
      out.kneeFront = 0.28;
      out.kneeBack = 0.22;
      out.shoulderFront = shFrontRest - 0.52 + sweep * 0.38;
      out.forearmFront = elFrontRest - 0.18 + Math.max(0, -sweep) * 0.26;
      out.shoulderBack = shBackRest - 0.32 - sweep * 0.24;
      out.forearmBack = elBackRest - 0.24;
      out.torsoTilt = profile.torsoLean + 0.36 + pull * 0.06;
      out.torsoBobPx = 9.0 + pull * 2.8;
      out.torsoLungePx = 3.5 + sweep * 1.8;
      out.headTilt = -0.10 + pull * 0.04;
      out.toolExtraAngle = sweep * 0.24;
      out.blendRate = 11;
      return out;
    }

    case 'fish': {
      // Pesca: postura calma levemente recuada, balanço suave sobre a água e puxada leve periódica
      const sway = Math.sin(animTime * 1.45 + phaseOffset);
      const tugCycle = wrapUnitCycle(animTime * 0.29 + cycleShift);
      const tug = tugCycle > 0.84 ? Math.sin(((tugCycle - 0.84) / 0.16) * Math.PI) : 0;

      out.hipFront = -0.06;
      out.hipBack = 0.08;
      out.kneeFront = 0.06;
      out.kneeBack = 0.06;
      out.shoulderFront = shFrontRest - 0.56 + sway * 0.06 - tug * 0.34;
      out.forearmFront = elFrontRest - 0.26 - tug * 0.22;
      out.shoulderBack = shBackRest - 0.18 - tug * 0.12;
      out.forearmBack = elBackRest - 0.22;
      out.torsoTilt = profile.torsoLean - 0.09 + sway * 0.025 - tug * 0.07;
      out.torsoBobPx = -sway * 1.2 - tug * 2.0;
      out.headTilt = 0.04 + sway * 0.02 - tug * 0.05;
      out.toolExtraAngle = sway * 0.05 - tug * 0.28;
      out.blendRate = 10;
      return out;
    }

    case 'attack_melee': {
      // Combate corpo-a-corpo (espada, lança, maça, adaga, machado grande): corte/estocada rápida + avanço do tronco
      const u = wrapUnitCycle(animTime * 2.05 + cycleShift);
      const isThrust = effectiveItem === 'spear' || effectiveItem === 'dagger';
      let wind = 0;
      let strike = 0;
      if (u < 0.38) {
        const t = u / 0.38;
        wind = 1 - (1 - t) * (1 - t);
      } else if (u < 0.64) {
        const t = (u - 0.38) / 0.26;
        strike = 1 - (1 - t) * (1 - t) * (1 - t);
        wind = 1 - strike;
      } else {
        const t = (u - 0.64) / 0.36;
        strike = 1 - t;
      }

      out.hipFront = -0.22 - strike * 0.12;
      out.hipBack = 0.24 + strike * 0.10;
      out.kneeFront = 0.24 + strike * 0.10;
      out.kneeBack = 0.16;
      out.shoulderBack = shBackRest - 0.42 - strike * 0.14;
      out.forearmBack = elBackRest - 0.34;

      if (isThrust) {
        out.shoulderFront = shFrontRest - 0.25 + wind * 0.36 - strike * 0.92;
        out.forearmFront = elFrontRest - 0.48 * wind + strike * 0.22;
        out.torsoLungePx = -3.5 * wind + 11.5 * strike;
        out.toolExtraAngle = -0.18 * wind + 0.30 * strike;
      } else {
        out.shoulderFront = shFrontRest - 0.30 - wind * 1.38 + strike * 0.72;
        out.forearmFront = elFrontRest - 0.22 + wind * 0.30 - strike * 0.30;
        out.torsoLungePx = -3.0 * wind + 9.5 * strike;
        out.toolExtraAngle = -0.36 * wind + 0.54 * strike;
      }
      out.torsoTilt = profile.torsoLean - 0.08 * wind + 0.22 * strike;
      out.torsoBobPx = 3.5 + strike * 3.0;
      out.headTilt = -0.04 * strike;
      out.blendRate = 20;
      return out;
    }

    case 'attack_ranged': {
      // Arco, besta ou cajado: braço de apoio firme à frente + braço dominante puxando/soltando
      const u = wrapUnitCycle(animTime * 1.18 + cycleShift);
      let draw = 0;
      let releaseKick = 0;
      if (u < 0.66) {
        const t = u / 0.66;
        draw = t * t * (3 - 2 * t); // smoothstep draw
      } else if (u < 0.80) {
        draw = 1; // aim hold
      } else {
        const t = (u - 0.80) / 0.20;
        draw = Math.max(0, 1 - t * 2.5);
        releaseKick = Math.sin(t * Math.PI);
      }

      out.hipFront = -0.14;
      out.hipBack = 0.18;
      out.kneeFront = 0.12;
      out.kneeBack = 0.12;
      // Braço de apoio (traseiro) estendido firme apontando à frente
      out.shoulderBack = shBackRest - 0.92 - releaseKick * 0.08;
      out.forearmBack = elBackRest - 0.08;
      // Braço dominante puxa a corda/canaliza e solta
      out.shoulderFront = shFrontRest - 0.78 + draw * 0.42 - releaseKick * 0.22;
      out.forearmFront = elFrontRest - 0.34 - draw * 0.56 + releaseKick * 0.28;
      out.torsoTilt = profile.torsoLean - 0.04 * draw - 0.05 * releaseKick;
      out.torsoLungePx = -3.0 * releaseKick;
      out.headTilt = -0.03 * draw;
      out.toolExtraAngle = -0.10 * draw + 0.16 * releaseKick;
      out.blendRate = 14;
      return out;
    }

    case 'idle':
    default: {
      const breath = Math.sin(animTime * 2.3 + phaseOffset);
      const lookSway = Math.sin(animTime * 1.15 + phaseOffset * 1.7);
      out.torsoTilt = profile.torsoLean + breath * 0.015;
      out.torsoBobPx = -breath * 1.4;
      out.headTilt = lookSway * 0.032;
      out.headBobPx = -breath * 1.1;
      out.shoulderBack = shBackRest + breath * 0.018;
      out.shoulderFront = shFrontRest + (hasHeldItem ? -0.22 : 0) - breath * 0.018;
      out.forearmFront = elFrontRest + (hasHeldItem ? -0.20 : 0);
      out.blendRate = 9;
      return out;
    }
  }
}

/**
 * Interpola suavemente a pose atual do agente em direção à `target` usando `lerp`
 * independente de framerate com `deltaTime` limitado a no máximo `0.05s` (`MAX_RIG_ANIM_DT`).
 * Mutação in-place (zero alocações por frame).
 */
export function stepInterpolatedRigPose(
  agentId: string,
  target: RigPose,
  animTime: number
): RigPose {
  let state = rigPoseCache.get(agentId);
  if (!state || animTime < state.lastTime) {
    if (!state) {
      if (rigPoseCache.size >= MAX_RIG_POSE_CACHE) {
        const oldestKey = rigPoseCache.keys().next().value;
        if (oldestKey !== undefined) rigPoseCache.delete(oldestKey);
      }
      state = {
        lastTime: animTime,
        hipFront: target.hipFront,
        hipBack: target.hipBack,
        kneeFront: target.kneeFront,
        kneeBack: target.kneeBack,
        shoulderFront: target.shoulderFront,
        shoulderBack: target.shoulderBack,
        forearmFront: target.forearmFront,
        forearmBack: target.forearmBack,
        torsoTilt: target.torsoTilt,
        torsoBobPx: target.torsoBobPx,
        torsoLungePx: target.torsoLungePx,
        headTilt: target.headTilt,
        headBobPx: target.headBobPx,
        toolExtraAngle: target.toolExtraAngle,
        blendRate: target.blendRate,
      };
      rigPoseCache.set(agentId, state);
    } else {
      state.lastTime = animTime;
      state.hipFront = target.hipFront;
      state.hipBack = target.hipBack;
      state.kneeFront = target.kneeFront;
      state.kneeBack = target.kneeBack;
      state.shoulderFront = target.shoulderFront;
      state.shoulderBack = target.shoulderBack;
      state.forearmFront = target.forearmFront;
      state.forearmBack = target.forearmBack;
      state.torsoTilt = target.torsoTilt;
      state.torsoBobPx = target.torsoBobPx;
      state.torsoLungePx = target.torsoLungePx;
      state.headTilt = target.headTilt;
      state.headBobPx = target.headBobPx;
      state.toolExtraAngle = target.toolExtraAngle;
      state.blendRate = target.blendRate;
    }
    return state;
  }

  const dt = Math.min(MAX_RIG_ANIM_DT, Math.max(0, animTime - state.lastTime));
  state.lastTime = animTime;
  if (dt <= 0) return state;

  const alpha = 1 - Math.exp(-target.blendRate * dt);
  state.hipFront += (target.hipFront - state.hipFront) * alpha;
  state.hipBack += (target.hipBack - state.hipBack) * alpha;
  state.kneeFront += (target.kneeFront - state.kneeFront) * alpha;
  state.kneeBack += (target.kneeBack - state.kneeBack) * alpha;
  state.shoulderFront += (target.shoulderFront - state.shoulderFront) * alpha;
  state.shoulderBack += (target.shoulderBack - state.shoulderBack) * alpha;
  state.forearmFront += (target.forearmFront - state.forearmFront) * alpha;
  state.forearmBack += (target.forearmBack - state.forearmBack) * alpha;
  state.torsoTilt += (target.torsoTilt - state.torsoTilt) * alpha;
  state.torsoBobPx += (target.torsoBobPx - state.torsoBobPx) * alpha;
  state.torsoLungePx += (target.torsoLungePx - state.torsoLungePx) * alpha;
  state.headTilt += (target.headTilt - state.headTilt) * alpha;
  state.headBobPx += (target.headBobPx - state.headBobPx) * alpha;
  state.toolExtraAngle += (target.toolExtraAngle - state.toolExtraAngle) * alpha;
  state.blendRate = target.blendRate;
  return state;
}

export function clearRigAnimationCache(): void {
  rigPoseCache.clear();
}

export interface VillagerRigDrawParams {
  /** Altura canônica de humano adulto em pixels de mundo (56px); raça e perfil demográfico escalam a partir daqui */
  bodyH: number;
  stridePhase: number;
  speedRatio: number;
  workSwing?: number;
  animTime: number;
  tunicColor?: string;
  trouserColor?: string;
  facing?: 1 | -1;
  /** Fator horizontal contínuo (~-1..1) para giros suaves (~80ms) sem saltos bruscos */
  smoothFacing?: number;
  /** Dados opcionais do agente para seleção de raça/armadura, HEAD_SOCKET, HAND_SOCKET e escudo */
  agent?: Agent;
  season?: Season;
  effectiveItem?: HeldItem;
  motion?: ProceduralMotion;
  expression?: AgentExpression;
  clanCrest?: ClanCrest | null;
  isClanLeader?: boolean;
  /** Cor tribal do acampamento Goblin para tingir o escudo (`shield_crest`) */
  tribalColor?: string;
  /** Contexto climático e de fadiga para linguagem corporal (frio, tempestade, calor) */
  bodyLanguage?: AgentBodyLanguageContext;
  /** Opacidade (0..1) do flash branco rápido de impacto em scratch canvas pooled */
  hitFlashAlpha?: number;
  /** Força mochila de mercador nas costas (ex.: viajante da caravana) */
  isMerchantCaravan?: boolean;
  /** Postura montada na sela (`RIDER_SOCKET`): trava pernas nos estribos sem passo de caminhada */
  isMounted?: boolean;
}

const FALLBACK_MOTION: ProceduralMotion = {
  hopY: 0,
  swayX: 0,
  bodyTilt: 0,
  stretchX: 1,
  stretchY: 1,
  toolSwing: 0,
  toolThrust: 0,
  shadowScale: 1,
};

/**
 * Desenha qualquer habitante civilizado (Humano, Elfo, Anão ou Orc; com ou sem armadura de
 * Couro, Ferro ou Aço; homem, mulher, jovem, criança ou idoso) usando o Molde Canônico Único
 * (`RIG_TEMPLATE_HUMANOID`) com transformações hierárquicas `save()/translate()/rotate()`.
 */
export function drawVillagerRig(
  ctx: CanvasRenderingContext2D,
  params: VillagerRigDrawParams
): boolean {
  const {
    bodyH,
    stridePhase,
    speedRatio,
    workSwing = 0,
    animTime,
    tunicColor,
    trouserColor = '#5B4C3E',
    facing = 1,
    smoothFacing,
    agent,
    season = 'Primavera',
    effectiveItem = 'none',
    motion = FALLBACK_MOTION,
    expression = 'happy',
    clanCrest = null,
    isClanLeader = false,
    tribalColor,
    bodyLanguage,
    hitFlashAlpha = 0,
    isMerchantCaravan = false,
    isMounted = false,
  } = params;

  const { bodySheetKey, headSheetKey, femaleHeadKey, armorSheetKey } =
    resolveHumanoidRigSheets(agent, season);
  const bodySprite = getLoadedSprite(bodySheetKey) ?? getLoadedSprite(headSheetKey);
  if (!bodySprite) return false;

  // v0.35.0: D&D Mix-and-Match — resolve folha visual por categoria (chest, gloves, boots)
  // v0.36.10b: Profetas mantêm as 10 peças da veste sacerdotal e não recebem tintagem de clã/conjurador
  const prophetSheetKey = isSacredProphet(agent)
    ? (`robe_priest_${agent!.prophet!.aspect}_rigsheet` as RigSheetKey)
    : null;
  const resolvedSlots = resolveAgentEquipmentSlots(agent, bodySheetKey, season);
  const chestSheetKey =
    prophetSheetKey ?? (resolvedSlots.chest?.sheetKey as RigSheetKey | undefined) ?? bodySheetKey;
  const glovesSheetKey =
    prophetSheetKey ?? (resolvedSlots.gloves?.sheetKey as RigSheetKey | undefined) ?? bodySheetKey;
  const bootsSheetKey =
    prophetSheetKey ?? (resolvedSlots.boots?.sheetKey as RigSheetKey | undefined) ?? bodySheetKey;
  const chestSprite = getLoadedSprite(chestSheetKey) ?? bodySprite;
  const glovesSprite = getLoadedSprite(glovesSheetKey) ?? bodySprite;
  const bootsSprite = getLoadedSprite(bootsSheetKey) ?? bodySprite;
  const activeChestKey: RigSheetKey = getLoadedSprite(chestSheetKey) ? chestSheetKey : bodySheetKey;
  const activeGlovesKey: RigSheetKey = getLoadedSprite(glovesSheetKey) ? glovesSheetKey : bodySheetKey;
  const activeBootsKey: RigSheetKey = getLoadedSprite(bootsSheetKey) ? bootsSheetKey : bodySheetKey;

  const raceHeadSprite =
    headSheetKey !== bodySheetKey ? getLoadedSprite(headSheetKey) : bodySprite;
  const activeHeadSheetKey = raceHeadSprite ? headSheetKey : bodySheetKey;
  const activeHeadSprite = raceHeadSprite ?? bodySprite;
  const race: CivilizedRace = agent?.race ?? 'human';
  const species: Agent['species'] = agent?.species ?? 'human';
  const skinTone =
    species === 'human' && race !== 'orc' ? agent?.appearance?.skinTone : undefined;
  const femaleHeadSprite = femaleHeadKey
    ? getSkinTintedFemaleHead(femaleHeadKey, skinTone, race)
    : null;

  const profile = agent
    ? resolveHumanoidRigProfile(agent.lifeStage, agent.gender, race, species, agent.goblinRole)
    : RIG_TEMPLATE_HUMANOID.profiles.adultMale;
  const individualScale = agent
    ? computeIndividualBodyScale(agent.id)
    : { heightScale: 1, widthScale: 1 };

  const isProphetBody = Boolean(prophetSheetKey);
  const nemesisTheme =
    agent?.nemesis && (agent.species === 'goblin' || agent.species === 'bandit')
      ? getNemesisRankVisualTheme(agent.nemesis.rank)
      : null;
  const hasClanTint = !isProphetBody && Boolean(clanCrest?.primaryColor || nemesisTheme);
  const isCasterBody = !isProphetBody && activeChestKey === 'robe_caster_rigsheet';
  const casterRobeTint =
    agent?.profession === 'Curandeiro' ? '#2F7A54' : '#4E4694';
  const effectiveTunicColor = nemesisTheme
    ? nemesisTheme.clothTintHex
    : isCasterBody
      ? casterRobeTint
      : (clanCrest?.primaryColor ?? tunicColor);
  const effectiveTrouserColor = nemesisTheme ? nemesisTheme.clothTintHex : trouserColor;
  const useNemesisClothTint = Boolean(nemesisTheme);
  const pxScale = bodyH / RIG_TEMPLATE_HUMANOID.assembledHeightPx;
  const parts = RIG_TEMPLATE_HUMANOID.parts;
  const sockets = RIG_TEMPLATE_HUMANOID.sockets;

  const isUnconscious = agent?.unconscious || agent?.action === 'unconscious';
  const isResting = agent?.action === 'resting' && speedRatio <= 0.06 && !isUnconscious;
  const isMining = Boolean(agent) && agent!.action === 'mining' && !isUnconscious && !isResting;
  const isMoving = speedRatio > 0.08 && !isUnconscious;
  const hasHeldItem = (effectiveItem !== 'none' || isMining) && !isUnconscious && !isResting;

  // Biblioteca de animações articuladas com phaseOffset determinístico + lerp (dt <= 0.05s)
  const phaseOffset = agent ? computeAgentPhaseOffset(agent.id) : 0;
  const clip = resolveRigAnimationClip(agent, effectiveItem, speedRatio);
  const targetPose = evaluateRigTargetPose(
    clip,
    animTime,
    phaseOffset,
    stridePhase,
    speedRatio,
    effectiveItem,
    hasHeldItem,
    profile,
    TARGET_POSE_SCRATCH
  );
  // Mantém compatibilidade caso chamadores externos passem `workSwing` explícito sem `agent`
  if (!agent && Math.abs(workSwing) > 0.02) {
    targetPose.shoulderFront -= workSwing * 0.78;
    targetPose.forearmFront -= workSwing * 0.26;
    targetPose.torsoTilt += workSwing * 0.075;
  }
  const pose = agent ? stepInterpolatedRigPose(agent.id, targetPose, animTime) : targetPose;

  const mountedPosture = isMounted && !isUnconscious;
  const hipSwingFront = mountedPosture ? -0.58 : pose.hipFront;
  const hipSwingBack = mountedPosture ? -0.44 : pose.hipBack;
  const kneeBendFront = mountedPosture ? 0.72 : pose.kneeFront;
  const kneeBendBack = mountedPosture ? 0.62 : pose.kneeBack;
  const shoulderBackAngle = pose.shoulderBack;
  const forearmBackAngle = pose.forearmBack;
  const shoulderFrontAngle = pose.shoulderFront;
  const forearmFrontAngle = pose.forearmFront;
  const torsoTilt = pose.torsoTilt;

  const hipY = mountedPosture
    ? -RIG_TEMPLATE_HUMANOID.hipHeightPx * pxScale * 0.78 + pose.torsoBobPx * pxScale * 0.25
    : -RIG_TEMPLATE_HUMANOID.hipHeightPx * pxScale + pose.torsoBobPx * pxScale;
  const torsoLungeX = (mountedPosture ? pose.torsoLungePx * 0.45 : pose.torsoLungePx) * pxScale;

  const hipBackOff = socketOffsetFromPivot(parts.torso, sockets.HIP_BACK_SOCKET, pxScale);
  const hipFrontOff = socketOffsetFromPivot(parts.torso, sockets.HIP_FRONT_SOCKET, pxScale);
  const kneeBackOff = socketOffsetFromPivot(parts.thighBack, sockets.KNEE_BACK_SOCKET, pxScale);
  const kneeFrontOff = socketOffsetFromPivot(parts.thighFront, sockets.KNEE_FRONT_SOCKET, pxScale);
  const shoulderBackOff = socketOffsetFromPivot(parts.torso, sockets.SHOULDER_BACK_SOCKET, pxScale);
  const shoulderFrontOff = socketOffsetFromPivot(parts.torso, sockets.SHOULDER_FRONT_SOCKET, pxScale);
  const elbowBackOff = socketOffsetFromPivot(parts.upperArmBack, sockets.ELBOW_BACK_SOCKET, pxScale);
  const elbowFrontOff = socketOffsetFromPivot(parts.upperArmFront, sockets.ELBOW_FRONT_SOCKET, pxScale);
  const handPalmOff = socketOffsetFromPivot(parts.forearmFront, sockets.HAND_SOCKET, pxScale);
  const offhandOff = socketOffsetFromPivot(parts.forearmBack, sockets.OFFHAND_SOCKET, pxScale);
  const neckOff = socketOffsetFromPivot(parts.torso, sockets.NECK_SOCKET, pxScale);

  const showOffhandShield =
    Boolean(agent?.equipment?.hasShield) &&
    agent!.lifeStage !== 'child' &&
    agent!.lifeStage !== 'youth' &&
    !isResting &&
    !isUnconscious &&
    agent!.action !== 'fishing' &&
    !isWeaponTwoHanded(agent!.equipment!.weaponKind, agent!.equipment!.weaponTwoHanded) &&
    effectiveItem !== 'bow' &&
    effectiveItem !== 'crossbow' &&
    effectiveItem !== 'greataxe';

  // Linguagem corporal climática e de fadiga (zero alocações)
  const coldShiver =
    bodyLanguage?.isColdOutdoors && !isUnconscious
      ? Math.sin(animTime * 28 + phaseOffset) * 0.75
      : 0;
  const stormLean = bodyLanguage?.isHeavyStorm && !isUnconscious ? 0.08 : 0;
  const tiredSlouch = expression === 'tired' || bodyLanguage?.isIntenseHeat ? 0.07 : 0;
  const facingScaleX =
    smoothFacing !== undefined
      ? (Math.abs(smoothFacing) < 0.08 ? (smoothFacing < 0 ? -0.08 : 0.08) : smoothFacing)
      : facing < 0
        ? -1
        : 1;

  const renderRigContents = (targetCtx: CanvasRenderingContext2D): void => {
    targetCtx.save();
    if (motion.swayX || coldShiver) {
      targetCtx.translate(motion.swayX * 0.45 + coldShiver, 0);
    }
    if (facingScaleX !== 1) {
      targetCtx.scale(facingScaleX, 1);
    }
    if (isUnconscious) {
      targetCtx.translate(-bodyH * 0.18, -bodyH * 0.06);
      targetCtx.rotate(1.42);
    } else if (motion.bodyTilt || stormLean || tiredSlouch) {
      targetCtx.rotate(motion.bodyTilt * 0.45 + stormLean + tiredSlouch * 0.45);
    }
    const sx = profile.bodyScaleX * individualScale.widthScale;
    const sy = profile.bodyScaleY * individualScale.heightScale;
    if (sx !== 1 || sy !== 1) {
      targetCtx.scale(sx, sy);
    }

    // 1. Perna traseira hierárquica (quadril → coxa → joelho → bota via `boots` slot)
    targetCtx.save();
    targetCtx.translate(hipBackOff.x + torsoLungeX * 0.35, hipY + hipBackOff.y);
    targetCtx.rotate(hipSwingBack);
    drawPartAtOrigin(
      targetCtx,
      activeBootsKey,
      bootsSprite,
      parts.thighBack,
      effectiveTrouserColor,
      hasClanTint,
      pxScale,
      false,
      undefined,
      useNemesisClothTint
    );
    targetCtx.translate(kneeBackOff.x, kneeBackOff.y);
    targetCtx.rotate(kneeBendBack);
    drawPartAtOrigin(targetCtx, activeBootsKey, bootsSprite, parts.bootBack, undefined, false, pxScale);
    targetCtx.restore();

    // 2. Perna frontal hierárquica (quadril → coxa → joelho → bota via `boots` slot)
    targetCtx.save();
    targetCtx.translate(hipFrontOff.x + torsoLungeX * 0.45, hipY + hipFrontOff.y);
    targetCtx.rotate(hipSwingFront);
    drawPartAtOrigin(
      targetCtx,
      activeBootsKey,
      bootsSprite,
      parts.thighFront,
      effectiveTrouserColor,
      hasClanTint,
      pxScale,
      false,
      undefined,
      useNemesisClothTint
    );
    targetCtx.translate(kneeFrontOff.x, kneeFrontOff.y);
    targetCtx.rotate(kneeBendFront);
    drawPartAtOrigin(targetCtx, activeBootsKey, bootsSprite, parts.bootFront, undefined, false, pxScale);
    targetCtx.restore();

    // 3. Cadeia do Tronco (costas + ombro frontal + torso/armadura + cabeça + braços + HAND_SOCKET)
    targetCtx.save();
    targetCtx.translate(torsoLungeX, hipY);
    targetCtx.rotate(torsoTilt + tiredSlouch * 0.55);

    // 3.0 Camada de costas (capa do clã, aljava, mochila do mercador)
    if (agent) {
      drawRigBackGear(
        targetCtx,
        agent,
        pxScale,
        bodyH,
        clanCrest,
        isClanLeader,
        armorSheetKey,
        isMerchantCaravan
      );
    }

    // 3A. Parte superior do braço frontal (`upperArmFront` via `chest` slot) atrás do torso
    targetCtx.save();
    targetCtx.translate(shoulderFrontOff.x, shoulderFrontOff.y);
    targetCtx.rotate(shoulderFrontAngle);
    drawPartAtOrigin(
      targetCtx,
      activeChestKey,
      chestSprite,
      parts.upperArmFront,
      effectiveTunicColor,
      hasClanTint,
      pxScale,
      false,
      undefined,
      useNemesisClothTint
    );
    targetCtx.restore();

    // 3B. Torso / Tabardo / Peitoral (via `chest` slot)
    drawPartAtOrigin(
      targetCtx,
      activeChestKey,
      chestSprite,
      parts.torso,
      effectiveTunicColor,
      hasClanTint,
      pxScale,
      false,
      undefined,
      useNemesisClothTint
    );

    // 3C. Cabeça Racial (ou Cabeça Feminina Careca por raça) + HEAD_SOCKET
    targetCtx.save();
    targetCtx.translate(neckOff.x, neckOff.y + pose.headBobPx * pxScale);
    targetCtx.rotate(-torsoTilt * 0.35 + (motion.headTilt ?? 0) + pose.headTilt);
    if (profile.headScale !== 1) {
      targetCtx.scale(profile.headScale, profile.headScale);
    }
    if (femaleHeadSprite) {
      const fh = RIG_TEMPLATE_HUMANOID.femaleHead;
      const fSize = fh.sizeSheetPx * pxScale;
      targetCtx.drawImage(
        femaleHeadSprite.source,
        -fSize * fh.pivotX,
        -fSize * fh.pivotY,
        fSize,
        fSize
      );
    } else {
      drawPartAtOrigin(
        targetCtx,
        activeHeadSheetKey,
        activeHeadSprite,
        parts.head,
        undefined,
        false,
        pxScale,
        false,
        skinTone
      );
    }
    if (agent) {
      drawHeadAccessoriesInSocket(
        targetCtx,
        agent,
        season,
        pxScale,
        profile,
        expression,
        isClanLeader,
        armorSheetKey,
        clanCrest
      );
    }
    targetCtx.restore();

    // 3D. Braço traseiro / esquerdo (`chest` ombro + `gloves` antebraço/mão)
    targetCtx.save();
    targetCtx.translate(shoulderBackOff.x, shoulderBackOff.y);
    targetCtx.rotate(shoulderBackAngle);
    drawPartAtOrigin(
      targetCtx,
      activeChestKey,
      chestSprite,
      parts.upperArmBack,
      effectiveTunicColor,
      hasClanTint,
      pxScale,
      false,
      undefined,
      useNemesisClothTint
    );
    targetCtx.translate(elbowBackOff.x, elbowBackOff.y);
    targetCtx.rotate(forearmBackAngle);
    drawPartAtOrigin(
      targetCtx,
      activeGlovesKey,
      glovesSprite,
      parts.forearmBack,
      undefined,
      false,
      pxScale,
      false,
      skinTone
    );

    // Escudo secundário acoplado ao antebraço traseiro (incl. cor tribal nos Goblins)
    if (showOffhandShield) {
      const isBuckler =
        agent!.equipment!.shieldKind === 'buckler' ||
        agent!.equipment!.shieldSpriteKey === 'offhand_buckler';
      const shieldSprite = isBuckler
        ? (getLoadedSprite('offhand_buckler') ?? getLoadedSprite('offhand_shield'))
        : agent!.species === 'goblin'
          ? (getTintedAgentSprite('offhand_shield', 'shield_crest', tribalColor || agent!.appearance?.tunicAccent || '#8C2F23') ??
            getLoadedSprite('offhand_shield'))
          : clanCrest
            ? (getClanShieldSprite(clanCrest) ?? getLoadedSprite('offhand_shield'))
            : (getTintedAgentSprite('offhand_shield', 'shield_crest', agent?.appearance?.tunicColor || '#5B4B3A') ??
              getLoadedSprite('offhand_shield'));
      if (shieldSprite) {
        const shW =
          (isBuckler
            ? RIG_TEMPLATE_HUMANOID.shieldScale.buckler
            : RIG_TEMPLATE_HUMANOID.shieldScale.shield) * bodyH;
        const shH = shW * (shieldSprite.height / Math.max(1, shieldSprite.width));
        targetCtx.drawImage(
          shieldSprite.source,
          offhandOff.x - shW * 0.5,
          offhandOff.y - shH * 0.5,
          shW,
          shH
        );
      }
    }
    targetCtx.restore();

    // 3E. Antebraço frontal (`gloves` slot) + HAND_SOCKET travado na palma da mão
    targetCtx.save();
    targetCtx.translate(shoulderFrontOff.x, shoulderFrontOff.y);
    targetCtx.rotate(shoulderFrontAngle);
    targetCtx.translate(elbowFrontOff.x, elbowFrontOff.y);
    targetCtx.rotate(forearmFrontAngle);
    drawPartAtOrigin(
      targetCtx,
      activeGlovesKey,
      glovesSprite,
      parts.forearmFront,
      undefined,
      false,
      pxScale,
      false,
      skinTone
    );

    const isElderIdle =
      agent?.lifeStage === 'elder' && agent.action !== 'resting' && !isUnconscious;
    if (hasHeldItem || isElderIdle) {
      const isActivelyFishing =
        Boolean(agent) && agent!.action === 'fishing' && !isMoving && agent!.actionTimer > 0;
      const isActivelyHunting =
        Boolean(agent) &&
        (agent!.action === 'hunting' || agent!.action === 'defending') &&
        !isMoving;

      targetCtx.save();
      targetCtx.translate(handPalmOff.x, handPalmOff.y);
      const handRot = (sockets.HAND_SOCKET.restAngle ?? 0) + pose.toolExtraAngle;
      if (handRot) {
        targetCtx.rotate(handRot);
      }
      const isGoblinShaman = Boolean(
        agent?.species === 'goblin' &&
          agent.goblinRole === 'shaman' &&
          !agent.equippedValuableItems?.weapon &&
          effectiveItem === 'staff'
      );
      drawToolAtHandOrigin(
        targetCtx,
        hasHeldItem ? effectiveItem : 'none',
        agent?.equipment?.weaponTier ?? 'wood',
        bodyH,
        motion,
        animTime,
        isActivelyFishing,
        isActivelyHunting,
        isElderIdle,
        isGoblinShaman,
        agent?.equipment?.weaponSpriteKey,
        {
          usePaperDollHandOffset: false,
          swingScale: 0,
          isMining,
        }
      );
      targetCtx.restore();
    }
    targetCtx.restore();

    targetCtx.restore(); // Fim da cadeia do tronco
    targetCtx.restore(); // Fim da raiz do rig
  };

  if (hitFlashAlpha > 0.02) {
    const scratch = getRigFlashScratch();
    if (scratch) {
      const ox = RIG_FLASH_SIZE * 0.5;
      const oy = RIG_FLASH_SIZE * 0.72;
      scratch.ctx.save();
      scratch.ctx.translate(ox, oy);
      renderRigContents(scratch.ctx);
      scratch.ctx.restore();
      scratch.ctx.globalCompositeOperation = 'source-atop';
      scratch.ctx.fillStyle = `rgba(255, 250, 238, ${Math.min(0.82, hitFlashAlpha).toFixed(3)})`;
      scratch.ctx.fillRect(0, 0, RIG_FLASH_SIZE, RIG_FLASH_SIZE);
      scratch.ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(scratch.canvas, -ox, -oy);
      return true;
    }
  }

  renderRigContents(ctx);
  return true;
}

// ---------------------------------------------------------------------------
// Monstros Humanoides no Molde Canônico (`RIG_TEMPLATE_HUMANOID` — v0.33.8)
// ---------------------------------------------------------------------------

export interface HumanoidMonsterRigSpec {
  bodySheetKey: RigSheetKey;
  headSheetKey: RigSheetKey;
  fallbackBodySheetKey?: RigSheetKey;
  scaleX: number;
  scaleY: number;
  baseHeightPx: number;
  heldItem: HeldItem;
  weaponTier?: 'wood' | 'stone' | 'iron';
  hasShield?: boolean;
  tintHex?: string;
  style: 'zombie' | 'skeleton' | 'troll' | 'lich';
}

export const HUMANOID_MONSTER_RIG_SPECS: Partial<Record<MonsterSpecies, HumanoidMonsterRigSpec>> = {
  zombie: {
    bodySheetKey: 'monster_zombie_rigsheet',
    headSheetKey: 'monster_zombie_rigsheet',
    scaleX: 1.0,
    scaleY: 1.0,
    baseHeightPx: 56,
    heldItem: 'none',
    style: 'zombie',
  },
  ghoul: {
    bodySheetKey: 'monster_zombie_rigsheet',
    headSheetKey: 'monster_zombie_rigsheet',
    scaleX: 0.98,
    scaleY: 0.98,
    baseHeightPx: 55,
    heldItem: 'none',
    tintHex: '#8D6EA8',
    style: 'zombie',
  },
  skeleton: {
    bodySheetKey: 'monster_skeleton_rigsheet',
    headSheetKey: 'monster_skeleton_rigsheet',
    scaleX: 1.0,
    scaleY: 1.0,
    baseHeightPx: 54,
    heldItem: 'sword',
    weaponTier: 'iron',
    style: 'skeleton',
  },
  skeleton_knight: {
    bodySheetKey: 'armor_steel_rigsheet',
    headSheetKey: 'monster_skeleton_rigsheet',
    fallbackBodySheetKey: 'monster_skeleton_rigsheet',
    scaleX: 1.12,
    scaleY: 1.12,
    baseHeightPx: 58,
    heldItem: 'sword',
    weaponTier: 'iron',
    hasShield: true,
    style: 'skeleton',
  },
  troll: {
    bodySheetKey: 'monster_troll_rigsheet',
    headSheetKey: 'monster_troll_rigsheet',
    scaleX: 1.32,
    scaleY: 1.25,
    baseHeightPx: 58,
    heldItem: 'mace',
    weaponTier: 'wood',
    style: 'troll',
  },
  ancient_troll: {
    bodySheetKey: 'monster_troll_rigsheet',
    headSheetKey: 'monster_troll_rigsheet',
    scaleX: 1.50,
    scaleY: 1.42,
    baseHeightPx: 62,
    heldItem: 'greataxe',
    weaponTier: 'stone',
    tintHex: '#3F5D4A',
    style: 'troll',
  },
  lich: {
    bodySheetKey: 'boss_lich_rigsheet',
    headSheetKey: 'boss_lich_rigsheet',
    scaleX: 1.12,
    scaleY: 1.18,
    baseHeightPx: 92,
    heldItem: 'staff',
    weaponTier: 'iron',
    style: 'lich',
  },
};

export function isHumanoidMonsterRigReady(species: MonsterSpecies): boolean {
  const spec = HUMANOID_MONSTER_RIG_SPECS[species];
  if (!spec) return false;
  const headReady = getLoadedSprite(spec.headSheetKey) !== null;
  const bodyReady =
    getLoadedSprite(spec.bodySheetKey) !== null ||
    (spec.fallbackBodySheetKey ? getLoadedSprite(spec.fallbackBodySheetKey) !== null : false);
  return headReady && bodyReady;
}

/**
 * Desenha monstros humanoides (`zombie`, `ghoul`, `skeleton`, `skeleton_knight`, `troll`,
 * `ancient_troll`, `lich`) usando o mesmo Molde Canônico de 10 peças (`RIG_TEMPLATE_HUMANOID`),
 * com `lerp` independente de framerate (`dt <= 0.05s`) e `phaseOffset` determinístico.
 * Deve ser chamado com a origem já posicionada nos pés do monstro (sem `scale(facing, 1)` prévio).
 */
export function drawMonsterHumanoidRig(
  ctx: CanvasRenderingContext2D,
  monster: Monster,
  animTime: number
): boolean {
  const spec = HUMANOID_MONSTER_RIG_SPECS[monster.species];
  if (!spec) return false;

  const headSprite = getLoadedSprite(spec.headSheetKey);
  const preferredBody = getLoadedSprite(spec.bodySheetKey);
  const fallbackBody = spec.fallbackBodySheetKey ? getLoadedSprite(spec.fallbackBodySheetKey) : null;
  const bodySprite = preferredBody ?? fallbackBody;
  if (!headSprite || !bodySprite) return false;
  const activeBodySheetKey: RigSheetKey = preferredBody
    ? spec.bodySheetKey
    : (spec.fallbackBodySheetKey ?? spec.bodySheetKey);

  const pxScale = spec.baseHeightPx / RIG_TEMPLATE_HUMANOID.assembledHeightPx;
  const parts = RIG_TEMPLATE_HUMANOID.parts;
  const sockets = RIG_TEMPLATE_HUMANOID.sockets;

  const isDead = monster.state === 'dead';
  const isMoving =
    monster.state === 'patrolling' || monster.state === 'chasing' || monster.state === 'fleeing';
  const isAttacking = monster.attackAnimTimer > 0 && !isDead;
  const phaseOffset = computeAgentPhaseOffset(monster.id);

  let clip: RigAnimationClip = 'idle';
  if (isDead) {
    clip = 'unconscious';
  } else if (isAttacking) {
    clip = spec.style === 'lich' ? 'attack_ranged' : 'attack_melee';
  } else if (isMoving) {
    clip = 'walk';
  }

  const speedRatio = isMoving ? (monster.state === 'chasing' ? 1.0 : 0.65) : 0;
  const torsoLean =
    spec.style === 'zombie' ? 0.18 : spec.style === 'troll' ? 0.12 : spec.style === 'lich' ? -0.04 : 0.04;

  const targetPose = evaluateRigTargetPose(
    clip,
    animTime,
    phaseOffset,
    monster.walkPhase,
    speedRatio,
    spec.heldItem,
    spec.heldItem !== 'none',
    { torsoLean },
    TARGET_POSE_SCRATCH
  );

  // Temperamento por arquétipo de monstro
  if (!isDead) {
    if (spec.style === 'zombie') {
      // Braços estendidos à frente num passo trôpego faminto
      const sway = Math.sin(animTime * 2.6 + phaseOffset);
      if (!isAttacking) {
        targetPose.shoulderFront = -0.96 + sway * 0.14;
        targetPose.forearmFront = -0.18 + sway * 0.08;
        targetPose.shoulderBack = -1.04 - sway * 0.14;
        targetPose.forearmBack = -0.14;
      } else {
        targetPose.shoulderFront = -1.28;
        targetPose.shoulderBack = -1.16;
        targetPose.torsoLungePx += 8;
      }
      targetPose.headTilt += Math.sin(animTime * 1.9 + phaseOffset) * 0.09;
    } else if (spec.style === 'lich') {
      // Levitação serena com pernas levemente pendentes e conjuração elevada no ataque
      const floatWave = Math.sin(animTime * 2.7 + phaseOffset);
      targetPose.hipFront = 0.08 + floatWave * 0.05;
      targetPose.hipBack = -0.06 - floatWave * 0.05;
      targetPose.kneeFront = 0.16;
      targetPose.kneeBack = 0.18;
      targetPose.torsoBobPx -= 14 + floatWave * 6;
      if (isAttacking) {
        targetPose.shoulderFront = -1.32;
        targetPose.forearmFront = -0.24;
        targetPose.shoulderBack = -0.92;
      }
    } else if (spec.style === 'troll' && isMoving) {
      // Passada pesada de bruto
      targetPose.torsoBobPx *= 1.25;
      targetPose.torsoTilt += 0.05;
    }
    if (monster.hitAnimTimer > 0) {
      const hitT = Math.min(1, monster.hitAnimTimer / 0.3);
      targetPose.torsoTilt -= 0.22 * hitT;
      targetPose.headTilt -= 0.14 * hitT;
      targetPose.torsoLungePx -= 6 * hitT;
    }
  }

  const pose = stepInterpolatedRigPose(`mon_${monster.id}`, targetPose, animTime);
  const hipY = -RIG_TEMPLATE_HUMANOID.hipHeightPx * pxScale + pose.torsoBobPx * pxScale;
  const torsoLungeX = pose.torsoLungePx * pxScale;

  const hipBackOff = socketOffsetFromPivot(parts.torso, sockets.HIP_BACK_SOCKET, pxScale);
  const hipFrontOff = socketOffsetFromPivot(parts.torso, sockets.HIP_FRONT_SOCKET, pxScale);
  const kneeBackOff = socketOffsetFromPivot(parts.thighBack, sockets.KNEE_BACK_SOCKET, pxScale);
  const kneeFrontOff = socketOffsetFromPivot(parts.thighFront, sockets.KNEE_FRONT_SOCKET, pxScale);
  const shoulderBackOff = socketOffsetFromPivot(parts.torso, sockets.SHOULDER_BACK_SOCKET, pxScale);
  const shoulderFrontOff = socketOffsetFromPivot(parts.torso, sockets.SHOULDER_FRONT_SOCKET, pxScale);
  const elbowBackOff = socketOffsetFromPivot(parts.upperArmBack, sockets.ELBOW_BACK_SOCKET, pxScale);
  const elbowFrontOff = socketOffsetFromPivot(parts.upperArmFront, sockets.ELBOW_FRONT_SOCKET, pxScale);
  const handPalmOff = socketOffsetFromPivot(parts.forearmFront, sockets.HAND_SOCKET, pxScale);
  const offhandOff = socketOffsetFromPivot(parts.forearmBack, sockets.OFFHAND_SOCKET, pxScale);
  const neckOff = socketOffsetFromPivot(parts.torso, sockets.NECK_SOCKET, pxScale);

  const tintHex = spec.tintHex;
  const useUniformTint = Boolean(tintHex);

  ctx.save();
  if (monster.facing < 0) {
    ctx.scale(-1, 1);
  }
  if (isDead) {
    ctx.translate(-spec.baseHeightPx * 0.16, -spec.baseHeightPx * 0.06);
    ctx.rotate(1.42);
  }
  if (spec.scaleX !== 1 || spec.scaleY !== 1) {
    ctx.scale(spec.scaleX, spec.scaleY);
  }

  // 1. Perna traseira
  ctx.save();
  ctx.translate(hipBackOff.x + torsoLungeX * 0.35, hipY + hipBackOff.y);
  ctx.rotate(pose.hipBack);
  drawPartAtOrigin(ctx, activeBodySheetKey, bodySprite, parts.thighBack, tintHex, false, pxScale, useUniformTint);
  ctx.translate(kneeBackOff.x, kneeBackOff.y);
  ctx.rotate(pose.kneeBack);
  drawPartAtOrigin(ctx, activeBodySheetKey, bodySprite, parts.bootBack, tintHex, false, pxScale, useUniformTint);
  ctx.restore();

  // 2. Perna frontal
  ctx.save();
  ctx.translate(hipFrontOff.x + torsoLungeX * 0.45, hipY + hipFrontOff.y);
  ctx.rotate(pose.hipFront);
  drawPartAtOrigin(ctx, activeBodySheetKey, bodySprite, parts.thighFront, tintHex, false, pxScale, useUniformTint);
  ctx.translate(kneeFrontOff.x, kneeFrontOff.y);
  ctx.rotate(pose.kneeFront);
  drawPartAtOrigin(ctx, activeBodySheetKey, bodySprite, parts.bootFront, tintHex, false, pxScale, useUniformTint);
  ctx.restore();

  // 3. Tronco + Cabeça + Braços + Arma/Escudo
  ctx.save();
  ctx.translate(torsoLungeX, hipY);
  ctx.rotate(pose.torsoTilt);

  // 3A. Ombro frontal atrás do torso
  ctx.save();
  ctx.translate(shoulderFrontOff.x, shoulderFrontOff.y);
  ctx.rotate(pose.shoulderFront);
  drawPartAtOrigin(ctx, activeBodySheetKey, bodySprite, parts.upperArmFront, tintHex, false, pxScale, useUniformTint);
  ctx.restore();

  // 3B. Torso
  drawPartAtOrigin(ctx, activeBodySheetKey, bodySprite, parts.torso, tintHex, false, pxScale, useUniformTint);

  // 3C. Cabeça
  ctx.save();
  ctx.translate(neckOff.x, neckOff.y + pose.headBobPx * pxScale);
  ctx.rotate(-pose.torsoTilt * 0.35 + pose.headTilt);
  drawPartAtOrigin(ctx, spec.headSheetKey, headSprite, parts.head, tintHex, false, pxScale, useUniformTint);
  ctx.restore();

  // 3D. Braço traseiro + escudo opcional (`skeleton_knight`)
  ctx.save();
  ctx.translate(shoulderBackOff.x, shoulderBackOff.y);
  ctx.rotate(pose.shoulderBack);
  drawPartAtOrigin(ctx, activeBodySheetKey, bodySprite, parts.upperArmBack, tintHex, false, pxScale, useUniformTint);
  ctx.translate(elbowBackOff.x, elbowBackOff.y);
  ctx.rotate(pose.forearmBack);
  drawPartAtOrigin(ctx, activeBodySheetKey, bodySprite, parts.forearmBack, tintHex, false, pxScale, useUniformTint);
  if (spec.hasShield && !isDead) {
    const shieldSprite =
      getTintedAgentSprite('offhand_shield', 'shield_crest', '#3A2D28') ??
      getLoadedSprite('offhand_shield');
    if (shieldSprite) {
      const shW = RIG_TEMPLATE_HUMANOID.shieldScale.shield * spec.baseHeightPx;
      const shH = shW * (shieldSprite.height / Math.max(1, shieldSprite.width));
      ctx.drawImage(
        shieldSprite.source,
        offhandOff.x - shW * 0.5,
        offhandOff.y - shH * 0.5,
        shW,
        shH
      );
    }
  }
  ctx.restore();

  // 3E. Antebraço frontal + HAND_SOCKET
  ctx.save();
  ctx.translate(shoulderFrontOff.x, shoulderFrontOff.y);
  ctx.rotate(pose.shoulderFront);
  ctx.translate(elbowFrontOff.x, elbowFrontOff.y);
  ctx.rotate(pose.forearmFront);
  drawPartAtOrigin(ctx, activeBodySheetKey, bodySprite, parts.forearmFront, tintHex, false, pxScale, useUniformTint);

  if (spec.heldItem !== 'none' && !isDead) {
    ctx.save();
    ctx.translate(handPalmOff.x, handPalmOff.y);
    const handRot = (sockets.HAND_SOCKET.restAngle ?? 0) + pose.toolExtraAngle;
    if (handRot) ctx.rotate(handRot);
    drawToolAtHandOrigin(
      ctx,
      spec.heldItem,
      spec.weaponTier ?? 'iron',
      spec.baseHeightPx,
      FALLBACK_MOTION,
      animTime,
      false,
      isAttacking,
      false,
      false,
      undefined,
      { usePaperDollHandOffset: false, swingScale: 0 }
    );
    ctx.restore();
  }
  ctx.restore();

  ctx.restore(); // Fim do tronco
  ctx.restore(); // Fim da raiz
  return true;
}

/**
 * Desenha o busto do habitante no retrato `<canvas>` 96×96 do Inspetor diretamente via
 * `drawVillagerRig` (mesmas folhas articuladas, armaduras, cabeças raciais e `HEAD_SOCKET`
 * do mapa, sem depender dos sprites legados do Paper Doll).
 */
export function drawAgentPortraitRig(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  season: Season,
  size: number,
  isClanLeader = false,
  clanCrest: ClanCrest | null = null
): boolean {
  const { bodySheetKey, headSheetKey } = resolveHumanoidRigSheets(agent, season);
  if (!getLoadedSprite(bodySheetKey) && !getLoadedSprite(headSheetKey)) {
    return false;
  }

  ctx.clearRect(0, 0, size, size);

  const isGoblin = agent.species === 'goblin';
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

  const expression: AgentExpression =
    agent.action === 'resting' || agent.unconscious
      ? 'sleeping'
      : agent.action === 'defending' || agent.action === 'raiding' || agent.action === 'hunting'
        ? 'combat'
        : agent.needs.health < 35 || (agent.moodScore !== undefined && agent.moodScore < 28)
          ? 'sad'
          : agent.needs.hunger > 75
            ? 'hungry'
            : agent.needs.energy < 28
              ? 'tired'
              : 'happy';

  const isDwarf = agent.species === 'human' && agent.race === 'dwarf';
  const isOrc = agent.species === 'human' && agent.race === 'orc';
  const portraitBodyH = isGoblin
    ? size * (agent.goblinRole === 'shaman' ? 1.56 : 1.72)
    : isDwarf
      ? size * 1.92
      : isOrc
        ? size * 1.52
        : size * 1.62;

  const portraitYOffset = isGoblin
    ? (agent.goblinRole === 'shaman' ? 1.56 : 1.64)
    : isDwarf
      ? 1.62
      : isOrc
        ? 1.68
        : 1.64;

  ctx.save();
  ctx.translate(size * 0.5, size * portraitYOffset);
  const rendered = drawVillagerRig(ctx, {
    bodyH: portraitBodyH,
    stridePhase: 0,
    speedRatio: 0,
    animTime: 0,
    tunicColor: agent.appearance.tunicColor,
    facing: 1,
    smoothFacing: 1,
    agent,
    season,
    effectiveItem: 'none',
    motion: FALLBACK_MOTION,
    expression,
    clanCrest,
    isClanLeader,
  });
  ctx.restore();

  return rendered;
}

