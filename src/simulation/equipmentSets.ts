import type { Agent, Season } from '../types/world';

export type EquipmentSlotCategory =
  | 'head'
  | 'chest'
  | 'gloves'
  | 'boots'
  | 'back'
  | 'mainHand'
  | 'offHand';

export type EquipmentSetId =
  | 'outfit_winter'
  | 'robe_caster'
  | 'armor_hobgoblin'
  | 'armor_leather'
  | 'armor_iron'
  | 'armor_steel'
  | 'armor_elven_cloak'
  | 'armor_chainmail'
  | 'armor_orc_hide';

export type HumanoidVisualSheetId =
  | 'outfit_winter_rigsheet'
  | 'robe_caster_rigsheet'
  | 'armor_hobgoblin_rigsheet'
  | 'armor_leather_rigsheet'
  | 'armor_iron_rigsheet'
  | 'armor_steel_rigsheet'
  | 'armor_elven_cloak_rigsheet'
  | 'armor_chainmail_rigsheet'
  | 'armor_orc_hide_rigsheet';

export interface EquippedSlotPiece {
  setId?: EquipmentSetId;
  sheetKey?: HumanoidVisualSheetId;
  spriteKey?: string;
}

export type AgentEquipmentSlots = Partial<Record<EquipmentSlotCategory, EquippedSlotPiece>>;

export interface EquipmentSetBonusDef {
  setId: EquipmentSetId;
  label: string;
  twoPieceLabel: string;
  fourPieceLabel: string;
  twoPieceBonus: {
    armorClassBonus?: number;
    coldResist?: number;
    magicPowerBonus?: number;
    dodgeBonus?: number;
    damageBonus?: number;
  };
  fourPieceBonus: {
    armorClassBonus?: number;
    coldResist?: number;
    magicPowerBonus?: number;
    dodgeBonus?: number;
    damageBonus?: number;
    maxHpBonus?: number;
  };
}

export const EQUIPMENT_SET_DEFS: Record<EquipmentSetId, EquipmentSetBonusDef> = {
  outfit_winter: {
    setId: 'outfit_winter',
    label: 'Agasalho de Inverno',
    twoPieceLabel: '+20% Resistência ao Frio',
    fourPieceLabel: '+45% Resistência ao Frio e +1 CA',
    twoPieceBonus: { coldResist: 0.2 },
    fourPieceBonus: { coldResist: 0.25, armorClassBonus: 1 },
  },
  robe_caster: {
    setId: 'robe_caster',
    label: 'Veste Arcana',
    twoPieceLabel: '+15% Poder Mágico',
    fourPieceLabel: '+35% Poder Mágico e +1 CA',
    twoPieceBonus: { magicPowerBonus: 0.15 },
    fourPieceBonus: { magicPowerBonus: 0.2, armorClassBonus: 1 },
  },
  armor_hobgoblin: {
    setId: 'armor_hobgoblin',
    label: 'Armadura de Guerra Hobgoblin',
    twoPieceLabel: '+1 Dano',
    fourPieceLabel: '+2 Dano e +2 CA',
    twoPieceBonus: { damageBonus: 1 },
    fourPieceBonus: { damageBonus: 1, armorClassBonus: 2 },
  },
  armor_leather: {
    setId: 'armor_leather',
    label: 'Couro de Caçador',
    twoPieceLabel: '+1 Esquiva',
    fourPieceLabel: '+2 Esquiva e +1 CA',
    twoPieceBonus: { dodgeBonus: 1 },
    fourPieceBonus: { dodgeBonus: 1, armorClassBonus: 1 },
  },
  armor_iron: {
    setId: 'armor_iron',
    label: 'Cota de Ferro',
    twoPieceLabel: '+1 CA',
    fourPieceLabel: '+2 CA e +6 HP',
    twoPieceBonus: { armorClassBonus: 1 },
    fourPieceBonus: { armorClassBonus: 1, maxHpBonus: 6 },
  },
  armor_steel: {
    setId: 'armor_steel',
    label: 'Placas de Aço',
    twoPieceLabel: '+2 CA',
    fourPieceLabel: '+3 CA e +12 HP',
    twoPieceBonus: { armorClassBonus: 2 },
    fourPieceBonus: { armorClassBonus: 1, maxHpBonus: 12 },
  },
  armor_elven_cloak: {
    setId: 'armor_elven_cloak',
    label: 'Manto Élfico',
    twoPieceLabel: '+1 Esquiva',
    fourPieceLabel: '+2 Esquiva e +1 CA',
    twoPieceBonus: { dodgeBonus: 1 },
    fourPieceBonus: { dodgeBonus: 1, armorClassBonus: 1 },
  },
  armor_chainmail: {
    setId: 'armor_chainmail',
    label: 'Cota de Malha',
    twoPieceLabel: '+1 CA',
    fourPieceLabel: '+2 CA e +8 HP',
    twoPieceBonus: { armorClassBonus: 1 },
    fourPieceBonus: { armorClassBonus: 1, maxHpBonus: 8 },
  },
  armor_orc_hide: {
    setId: 'armor_orc_hide',
    label: 'Couro de Guerra Orc',
    twoPieceLabel: '+1 Dano',
    fourPieceLabel: '+2 Dano e +1 CA',
    twoPieceBonus: { damageBonus: 1 },
    fourPieceBonus: { damageBonus: 1, armorClassBonus: 1 },
  },
};

export interface ActiveSetBonusSummary {
  counts: Partial<Record<EquipmentSetId, number>>;
  activeTwoPiece: EquipmentSetId[];
  activeFourPiece: EquipmentSetId[];
  totals: {
    armorClassBonus: number;
    coldResist: number;
    magicPowerBonus: number;
    dodgeBonus: number;
    damageBonus: number;
    maxHpBonus: number;
  };
}

export function setIdToSheetKey(setId: EquipmentSetId): HumanoidVisualSheetId {
  switch (setId) {
    case 'outfit_winter':
      return 'outfit_winter_rigsheet';
    case 'robe_caster':
      return 'robe_caster_rigsheet';
    case 'armor_hobgoblin':
      return 'armor_hobgoblin_rigsheet';
    case 'armor_leather':
      return 'armor_leather_rigsheet';
    case 'armor_iron':
      return 'armor_iron_rigsheet';
    case 'armor_steel':
      return 'armor_steel_rigsheet';
    case 'armor_elven_cloak':
      return 'armor_elven_cloak_rigsheet';
    case 'armor_chainmail':
      return 'armor_chainmail_rigsheet';
    case 'armor_orc_hide':
      return 'armor_orc_hide_rigsheet';
  }
}

export function sheetKeyToSetId(sheetKey: string | null | undefined): EquipmentSetId | undefined {
  switch (sheetKey) {
    case 'outfit_winter_rigsheet':
      return 'outfit_winter';
    case 'robe_caster_rigsheet':
      return 'robe_caster';
    case 'armor_hobgoblin_rigsheet':
      return 'armor_hobgoblin';
    case 'armor_leather_rigsheet':
      return 'armor_leather';
    case 'armor_iron_rigsheet':
      return 'armor_iron';
    case 'armor_steel_rigsheet':
      return 'armor_steel';
    case 'armor_elven_cloak_rigsheet':
      return 'armor_elven_cloak';
    case 'armor_chainmail_rigsheet':
      return 'armor_chainmail';
    case 'armor_orc_hide_rigsheet':
      return 'armor_orc_hide';
    default:
      return undefined;
  }
}

/**
 * Resolve o mapa de 7 slots estilo D&D (`head`, `chest`, `gloves`, `boots`, `back`, `mainHand`, `offHand`)
 * de forma 100% retrocompatível: se `agent.equipmentSlots` não existir no save, deriva os slots a partir
 * de `agent.equipment`, da armadura/roupa efetiva e da estação do ano.
 */
export function resolveAgentEquipmentSlots(
  agent: Pick<Agent, 'equipment' | 'equipmentSlots' | 'profession' | 'goblinRole' | 'species'> | undefined,
  defaultBodySheetKey: string | null,
  _season?: Season
): AgentEquipmentSlots {
  const explicit = agent?.equipmentSlots;
  const fallbackSetId = sheetKeyToSetId(defaultBodySheetKey);
  const fallbackPiece: EquippedSlotPiece | undefined =
    fallbackSetId && defaultBodySheetKey
      ? { setId: fallbackSetId, sheetKey: setIdToSheetKey(fallbackSetId) }
      : undefined;

  return {
    head: explicit?.head ?? (fallbackPiece ? { setId: fallbackPiece.setId } : undefined),
    chest: explicit?.chest ?? fallbackPiece,
    gloves: explicit?.gloves ?? fallbackPiece,
    boots: explicit?.boots ?? fallbackPiece,
    back: explicit?.back,
    mainHand:
      explicit?.mainHand ??
      (agent?.equipment?.weaponSpriteKey
        ? { spriteKey: agent.equipment.weaponSpriteKey }
        : undefined),
    offHand:
      explicit?.offHand ??
      (agent?.equipment?.hasShield
        ? { spriteKey: agent.equipment.shieldSpriteKey ?? 'offhand_shield' }
        : undefined),
  };
}

/**
 * Calcula bônus automáticos de conjunto (2 peças e 4 peças) somando todas as categorias equipadas.
 */
export function computeActiveSetBonuses(slots: AgentEquipmentSlots | undefined): ActiveSetBonusSummary {
  const counts: Partial<Record<EquipmentSetId, number>> = {};
  const totals = {
    armorClassBonus: 0,
    coldResist: 0,
    magicPowerBonus: 0,
    dodgeBonus: 0,
    damageBonus: 0,
    maxHpBonus: 0,
  };
  const activeTwoPiece: EquipmentSetId[] = [];
  const activeFourPiece: EquipmentSetId[] = [];

  if (!slots) {
    return { counts, activeTwoPiece, activeFourPiece, totals };
  }

  const orderedSlots: EquipmentSlotCategory[] = [
    'head',
    'chest',
    'gloves',
    'boots',
    'back',
    'mainHand',
    'offHand',
  ];
  for (let i = 0; i < orderedSlots.length; i++) {
    const piece = slots[orderedSlots[i]];
    if (piece?.setId) {
      counts[piece.setId] = (counts[piece.setId] ?? 0) + 1;
    }
  }

  (Object.keys(counts) as EquipmentSetId[]).forEach((setId) => {
    const count = counts[setId] ?? 0;
    const def = EQUIPMENT_SET_DEFS[setId];
    if (!def) return;
    if (count >= 2) {
      activeTwoPiece.push(setId);
      totals.armorClassBonus += def.twoPieceBonus.armorClassBonus ?? 0;
      totals.coldResist += def.twoPieceBonus.coldResist ?? 0;
      totals.magicPowerBonus += def.twoPieceBonus.magicPowerBonus ?? 0;
      totals.dodgeBonus += def.twoPieceBonus.dodgeBonus ?? 0;
      totals.damageBonus += def.twoPieceBonus.damageBonus ?? 0;
    }
    if (count >= 4) {
      activeFourPiece.push(setId);
      totals.armorClassBonus += def.fourPieceBonus.armorClassBonus ?? 0;
      totals.coldResist += def.fourPieceBonus.coldResist ?? 0;
      totals.magicPowerBonus += def.fourPieceBonus.magicPowerBonus ?? 0;
      totals.dodgeBonus += def.fourPieceBonus.dodgeBonus ?? 0;
      totals.damageBonus += def.fourPieceBonus.damageBonus ?? 0;
      totals.maxHpBonus += def.fourPieceBonus.maxHpBonus ?? 0;
    }
  });

  return { counts, activeTwoPiece, activeFourPiece, totals };
}

const EMPTY_ACTIVE_SET_BONUS: ActiveSetBonusSummary = {
  counts: {},
  activeTwoPiece: [],
  activeFourPiece: [],
  totals: {
    armorClassBonus: 0,
    coldResist: 0,
    magicPowerBonus: 0,
    dodgeBonus: 0,
    damageBonus: 0,
    maxHpBonus: 0,
  },
};

/**
 * Resolve bônus de conjunto (2/4 peças) exclusivamente quando `equipmentSlots` é explícito
 * (sem fallback automático de 4 peças para saves legados) e respeitando durabilidade > 0
 * nos slots correspondentes de `agent.equipment`. Função pura sem dependência de `render/`.
 */
export function resolveIntactExplicitSetBonuses(
  agent: Partial<Pick<Agent, 'equipment' | 'equipmentSlots'>> | undefined
): ActiveSetBonusSummary {
  const slots = agent?.equipmentSlots;
  if (!slots) return EMPTY_ACTIVE_SET_BONUS;

  const eq = agent?.equipment;
  const armorIntact = !eq || eq.armorDurability === undefined || eq.armorDurability > 0;
  const weaponIntact = !eq || eq.weaponDurability === undefined || eq.weaponDurability > 0;
  const shieldIntact = !eq || eq.shieldDurability === undefined || eq.shieldDurability > 0;

  if (armorIntact && weaponIntact && shieldIntact) {
    return computeActiveSetBonuses(slots);
  }

  const filtered: AgentEquipmentSlots = {
    head: armorIntact ? slots.head : undefined,
    chest: armorIntact ? slots.chest : undefined,
    gloves: armorIntact ? slots.gloves : undefined,
    boots: armorIntact ? slots.boots : undefined,
    back: armorIntact ? slots.back : undefined,
    mainHand: weaponIntact ? slots.mainHand : undefined,
    offHand: shieldIntact ? slots.offHand : undefined,
  };
  return computeActiveSetBonuses(filtered);
}

const VALID_EQUIPMENT_SET_IDS = new Set<EquipmentSetId>(
  Object.keys(EQUIPMENT_SET_DEFS) as EquipmentSetId[]
);

const VALID_HUMANOID_VISUAL_SHEETS = new Set<HumanoidVisualSheetId>([
  'outfit_winter_rigsheet',
  'robe_caster_rigsheet',
  'armor_hobgoblin_rigsheet',
  'armor_leather_rigsheet',
  'armor_iron_rigsheet',
  'armor_steel_rigsheet',
  'armor_elven_cloak_rigsheet',
  'armor_chainmail_rigsheet',
  'armor_orc_hide_rigsheet',
]);

export function resolveArmorSetIdFromEquipment(
  eq: Agent['equipment'] | undefined
): EquipmentSetId | undefined {
  if (!eq || eq.armorTier === 'none') return undefined;
  if (eq.armorSpriteKey) {
    const direct = sheetKeyToSetId(`${eq.armorSpriteKey}_rigsheet`);
    if (direct) return direct;
    if (VALID_EQUIPMENT_SET_IDS.has(eq.armorSpriteKey as EquipmentSetId)) {
      return eq.armorSpriteKey as EquipmentSetId;
    }
  }
  if (eq.armorCategory === 'heavy' || eq.armorTier === 'iron') return 'armor_iron';
  if (eq.armorCategory === 'medium') return 'armor_chainmail';
  if (eq.armorTier === 'stone' || eq.armorTier === 'wood') return 'armor_leather';
  return undefined;
}

/**
 * Sincroniza `agent.equipmentSlots` (7 slots D&D) a partir de `agent.equipment`
 * nos pontos de mutação de runtime (equipar, forjar, comprar, saquear, herdar ou quebrar).
 * Mantém intactos os demais slots quando apenas uma categoria muda.
 */
export function syncAgentEquipmentSlots(
  agent: Agent,
  changedSlot: 'weapon' | 'armor' | 'shield' | 'all' = 'all'
): AgentEquipmentSlots | undefined {
  const eq = agent.equipment;
  if (!eq) {
    agent.equipmentSlots = undefined;
    return undefined;
  }

  const prev = agent.equipmentSlots ?? {};
  const next: AgentEquipmentSlots = { ...prev };
  const weaponTwoHanded =
    eq.weaponTwoHanded === true ||
    eq.weaponSpriteKey === 'weapon_halberd' ||
    eq.weaponKind === 'bow' ||
    eq.weaponKind === 'crossbow' ||
    eq.weaponKind === 'greataxe';

  if (changedSlot === 'armor' || changedSlot === 'all') {
    const armorIntact = eq.armorDurability === undefined || eq.armorDurability > 0;
    const setId = eq.armorTier !== 'none' && armorIntact ? resolveArmorSetIdFromEquipment(eq) : undefined;
    if (setId) {
      const sheetKey = setIdToSheetKey(setId);
      next.head = { setId };
      next.chest = { setId, sheetKey };
      next.gloves = { setId, sheetKey };
      next.boots = { setId, sheetKey };
      if (setId === 'armor_elven_cloak') {
        next.back = { setId, spriteKey: 'back_cape' };
      } else if (next.back?.setId === 'armor_elven_cloak') {
        delete next.back;
      }
    } else {
      delete next.head;
      delete next.chest;
      delete next.gloves;
      delete next.boots;
      if (next.back?.setId) {
        delete next.back;
      }
    }
  }

  if (changedSlot === 'weapon' || changedSlot === 'all') {
    const weaponIntact = eq.weaponDurability === undefined || eq.weaponDurability > 0;
    if (weaponIntact && (eq.weaponSpriteKey || eq.weaponName || eq.weaponKind)) {
      next.mainHand = {
        ...(prev.mainHand?.setId ? { setId: prev.mainHand.setId } : {}),
        spriteKey: eq.weaponSpriteKey ?? `tool_${eq.weaponKind ?? 'spear'}`,
      };
    } else {
      delete next.mainHand;
    }
    if (weaponTwoHanded || !eq.hasShield) {
      delete next.offHand;
    }
  }

  if (changedSlot === 'shield' || changedSlot === 'all') {
    const shieldIntact = eq.shieldDurability === undefined || eq.shieldDurability > 0;
    if (eq.hasShield && shieldIntact && !weaponTwoHanded) {
      next.offHand = {
        ...(prev.offHand?.setId ? { setId: prev.offHand.setId } : {}),
        spriteKey: eq.shieldSpriteKey ?? 'offhand_shield',
      };
    } else {
      delete next.offHand;
    }
  }

  const hasAny =
    Boolean(next.head) ||
    Boolean(next.chest) ||
    Boolean(next.gloves) ||
    Boolean(next.boots) ||
    Boolean(next.back) ||
    Boolean(next.mainHand) ||
    Boolean(next.offHand);

  agent.equipmentSlots = hasAny ? next : undefined;
  return agent.equipmentSlots;
}

/**
 * Sanitiza `agent.equipmentSlots` vindo de saves/imports JSON sem sintetizar bônus
 * para saves legados que não possuíam o campo.
 */
export function sanitizeAgentEquipmentSlots(raw: unknown): AgentEquipmentSlots | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const keys: EquipmentSlotCategory[] = [
    'head',
    'chest',
    'gloves',
    'boots',
    'back',
    'mainHand',
    'offHand',
  ];
  const out: AgentEquipmentSlots = {};
  let hasAny = false;
  for (const key of keys) {
    const val = rec[key];
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const piece = val as Record<string, unknown>;
    const sanitized: EquippedSlotPiece = {};
    if (typeof piece.setId === 'string' && VALID_EQUIPMENT_SET_IDS.has(piece.setId as EquipmentSetId)) {
      sanitized.setId = piece.setId as EquipmentSetId;
    }
    if (
      typeof piece.sheetKey === 'string' &&
      VALID_HUMANOID_VISUAL_SHEETS.has(piece.sheetKey as HumanoidVisualSheetId)
    ) {
      sanitized.sheetKey = piece.sheetKey as HumanoidVisualSheetId;
    }
    if (typeof piece.spriteKey === 'string' && piece.spriteKey.trim()) {
      sanitized.spriteKey = piece.spriteKey.trim().slice(0, 64);
    }
    if (sanitized.setId || sanitized.sheetKey || sanitized.spriteKey) {
      out[key] = sanitized;
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}
