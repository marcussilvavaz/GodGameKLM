import type {
  Agent,
  ArmorCategory,
  ArmorTier,
  BiomeMaterialId,
  ChunkBiomeRegion,
  CraftedItem,
  CraftedItemBonuses,
  CraftedItemSlot,
  EconomyStage,
  EquipRequirements,
  EquipmentTier,
  GuildRank,
  ItemRarity,
  MonsterSpecies,
  ShieldKind,
  SpecialItemEffect,
  WeaponKind,
} from '../types/world';
import { ALL_MONSTER_SPECIES, MONSTER_CATALOG } from './monsterCatalog';

/**
 * Etapas econômicas ativas no passo atual.
 * Itens de etapas futuras (`5B`, `6A`, `6B`, `7A`) ficam catalogados aqui,
 * mas filtrados fora da simulação ativa até serem destravados.
 */
export const ACTIVE_ECONOMY_STAGES: ReadonlySet<EconomyStage> = new Set<EconomyStage>([
  '5A',
  '5B',
  '6A',
  '6C',
]);

/** Teto exclusivo para escalada infinita de CA de monstros/chefes nas Dungeons Profundas (Passo 6C) */
export const MAX_DUNGEON_MONSTER_AC = 18;

/** Preços-âncora oficiais do Passo 5A+ */
export const PRICE_ANCHORS = {
  rationPack: 6,
  campTent: 16,
  repairCostRatio: 0.15,
  recycleMaterialReturnRatio: 0.45,
  maxCommonStallCopiesBeforeRecycle: 4,
  maxStallCraftedShowcase: 10,
  humanArmorClassSoftCap: 16,
} as const;

export const RARITY_PRICE_MULTIPLIER: Record<ItemRarity, number> = {
  Comum: 1.0,
  Raro: 1.75,
  Lendário: 3.1,
  Único: 4.5,
};

export const RARITY_DURABILITY: Record<ItemRarity, number> = {
  Comum: 100,
  Raro: 145,
  Lendário: 210,
  Único: 320,
};

export interface MaterialCatalogEntry {
  id: BiomeMaterialId;
  label: string;
  tier: 1 | 2 | 3;
  stage: EconomyStage;
  baseValue: number;
  stackSize: number;
  biomes: ChunkBiomeRegion['theme'][];
}

export const MATERIAL_CATALOG: Record<BiomeMaterialId, MaterialCatalogEntry> = {
  stone: {
    id: 'stone',
    label: 'Pedra Bruta',
    tier: 1,
    stage: '5A',
    baseValue: 2,
    stackSize: 8,
    biomes: ['settled_valley', 'rocky_ridges', 'northern_mountains'],
  },
  fiber: {
    id: 'fiber',
    label: 'Fibra Vegetal',
    tier: 1,
    stage: '5A',
    baseValue: 2,
    stackSize: 8,
    biomes: ['settled_valley', 'whispering_woods', 'beast_plains', 'south_coast'],
  },
  hardwood: {
    id: 'hardwood',
    label: 'Madeira de Lei',
    tier: 2,
    stage: '5A',
    baseValue: 4,
    stackSize: 8,
    biomes: ['whispering_woods', 'pine_highlands', 'ancient_wilds'],
  },
  ironOre: {
    id: 'ironOre',
    label: 'Minério de Ferro',
    tier: 2,
    stage: '5A',
    baseValue: 5,
    stackSize: 8,
    biomes: ['whispering_woods', 'pine_highlands', 'rocky_ridges', 'beast_plains'],
  },
  granite: {
    id: 'granite',
    label: 'Granito',
    tier: 3,
    stage: '5A',
    baseValue: 7,
    stackSize: 8,
    biomes: ['northern_mountains', 'rocky_ridges', 'ancient_wilds'],
  },
  arcaneCrystal: {
    id: 'arcaneCrystal',
    label: 'Cristal Arcano',
    tier: 3,
    stage: '5A',
    baseValue: 12,
    stackSize: 8,
    biomes: ['northern_mountains', 'sunken_marshes', 'ancient_wilds'],
  },
  monsterPart: {
    id: 'monsterPart',
    label: 'Troféu de Monstro',
    tier: 2,
    stage: '5A',
    baseValue: 6,
    stackSize: 8,
    biomes: ['northern_mountains', 'sunken_marshes', 'ancient_wilds', 'rocky_ridges', 'beast_plains'],
  },
};

export const STRUCTURE_ECONOMY_COSTS = {
  blacksmith_forge_lv1: {
    wood: 10,
    materials: { stone: 2, ironOre: 3 } as Partial<Record<BiomeMaterialId, number>>,
    minPopulation: 8,
    stage: '5A' as EconomyStage,
  },
  blacksmith_forge_lv2: {
    wood: 14,
    materials: { granite: 2, ironOre: 4, arcaneCrystal: 2 } as Partial<Record<BiomeMaterialId, number>>,
    minPopulation: 10,
    stage: '5A' as EconomyStage,
  },
  adventurer_guild_lv1: {
    wood: 18,
    materials: { stone: 4, ironOre: 2 } as Partial<Record<BiomeMaterialId, number>>,
    minPopulation: 8,
    stage: '5B' as EconomyStage,
  },
  adventurer_guild_lv2: {
    wood: 22,
    materials: { granite: 3, hardwood: 3, ironOre: 4 } as Partial<Record<BiomeMaterialId, number>>,
    minPopulation: 11,
    stage: '5B' as EconomyStage,
  },
  /** Materiais opcionais que aceleram/descontam madeira em casas e estruturas comunais (sem travar a vila) */
  house_lv2_bonusMaterials: { hardwood: 2 } as Partial<Record<BiomeMaterialId, number>>,
  house_lv3_bonusMaterials: { granite: 2 } as Partial<Record<BiomeMaterialId, number>>,
  well_bonusMaterials: { stone: 2 } as Partial<Record<BiomeMaterialId, number>>,
  stall_bonusMaterials: { hardwood: 1, fiber: 2 } as Partial<Record<BiomeMaterialId, number>>,
} as const;

export interface ForgeRecipe {
  id: string;
  name: string;
  slot: CraftedItemSlot;
  weaponKind?: WeaponKind;
  tier: EquipmentTier;
  forgeLevelRequired: 1 | 2;
  stage: EconomyStage;
  baseValue: number;
  woodCost: number;
  materialCost: Partial<Record<BiomeMaterialId, number>>;
  baseBonuses: CraftedItemBonuses;
  baseRequirements: EquipRequirements;
  /** Travas aplicadas quando o item sai Raro ou Lendário */
  rareRequirements?: EquipRequirements;
  legendaryRequirements?: EquipRequirements;
  allowedEffects?: SpecialItemEffect[];
  spriteKey?: string;
  /** Categoria D&D de armadura para proficiência de classe */
  armorCategory?: ArmorCategory;
  /** Armas de 2 mãos bloqueiam uso simultâneo de escudo/broquel */
  twoHanded?: boolean;
  /** Escudos exigem proficiência de escudo da classe */
  requiresShieldProficiency?: boolean;
  shieldKind?: ShieldKind;
  /** Dado de dano explícito da arma (ex.: 6 para 1d6, 8 para 1d8, 10 para 1d10) */
  damageDie?: number;
}

export const FORGE_RECIPES: readonly ForgeRecipe[] = [
  {
    id: 'forge_iron_spear',
    name: 'Lança de Infantaria',
    slot: 'weapon',
    weaponKind: 'spear',
    tier: 'iron',
    forgeLevelRequired: 1,
    stage: '5A',
    baseValue: 18,
    woodCost: 2,
    materialCost: { ironOre: 1 },
    baseBonuses: { attackBonus: 1, damageBonus: 1 },
    baseRequirements: { orStats: { vig: 4, agi: 4 } },
    rareRequirements: { orStats: { vig: 6, agi: 6 } },
    legendaryRequirements: { orStats: { vig: 7, agi: 7 }, cor: 6 },
    allowedEffects: ['fire_damage', 'swift'],
    spriteKey: 'weapon_spear',
    damageDie: 6,
  },
  {
    id: 'forge_arcane_staff',
    name: 'Cajado Arcano',
    slot: 'weapon',
    weaponKind: 'staff',
    tier: 'iron',
    forgeLevelRequired: 1,
    stage: '5A',
    baseValue: 28,
    woodCost: 0,
    materialCost: { hardwood: 2, fiber: 1, arcaneCrystal: 1 },
    baseBonuses: { attackBonus: 1, magicPowerBonus: 0.2 },
    baseRequirements: { ast: 5 },
    rareRequirements: { ast: 6 },
    legendaryRequirements: { ast: 7, cor: 6 },
    allowedEffects: ['fire_damage', 'lifesteal'],
    spriteKey: 'weapon_staff',
    damageDie: 6,
  },
  {
    id: 'forge_round_buckler',
    name: 'Broquel Redondo',
    slot: 'shield',
    tier: 'stone',
    forgeLevelRequired: 1,
    stage: '5A',
    baseValue: 16,
    woodCost: 1,
    materialCost: { ironOre: 1 },
    baseBonuses: {},
    baseRequirements: { orStats: { vig: 4, agi: 5 } },
    rareRequirements: { orStats: { vig: 5, agi: 6 } },
    legendaryRequirements: { orStats: { vig: 6, agi: 7 } },
    allowedEffects: ['thorns'],
    spriteKey: 'offhand_buckler',
    requiresShieldProficiency: true,
    shieldKind: 'buckler',
  },
  {
    id: 'forge_orc_hide',
    name: 'Peitoral de Peles & Ossos',
    slot: 'armor',
    tier: 'iron',
    forgeLevelRequired: 1,
    stage: '5A',
    baseValue: 42,
    woodCost: 0,
    materialCost: { fiber: 3, monsterPart: 1, stone: 2 },
    baseBonuses: { maxHpBonus: 4, coldResist: 0.25, damageBonus: 1, moveSpeedPenalty: 0 },
    baseRequirements: { vig: 6 },
    rareRequirements: { vig: 6 },
    legendaryRequirements: { vig: 7, cor: 5 },
    allowedEffects: ['thorns'],
    spriteKey: 'armor_orc_hide',
    armorCategory: 'medium',
  },
  {
    id: 'forge_iron_sword',
    name: 'Espada de Ferro',
    slot: 'weapon',
    weaponKind: 'sword',
    tier: 'iron',
    forgeLevelRequired: 1,
    stage: '5A',
    baseValue: 24,
    woodCost: 1,
    materialCost: { ironOre: 3 },
    baseBonuses: { attackBonus: 1, damageBonus: 1 },
    baseRequirements: { vig: 5 },
    rareRequirements: { vig: 7 },
    legendaryRequirements: { vig: 7, cor: 6 },
    allowedEffects: ['fire_damage', 'lifesteal'],
    damageDie: 8,
  },
  {
    id: 'forge_hardwood_bow',
    name: 'Arco de Lei',
    slot: 'weapon',
    weaponKind: 'bow',
    tier: 'iron',
    forgeLevelRequired: 1,
    stage: '5A',
    baseValue: 22,
    woodCost: 1,
    materialCost: { hardwood: 2, fiber: 2 },
    baseBonuses: { attackBonus: 1, damageBonus: 1 },
    baseRequirements: { agi: 5 },
    rareRequirements: { agi: 7 },
    legendaryRequirements: { agi: 7, ast: 6 },
    allowedEffects: ['swift', 'fire_damage'],
    twoHanded: true,
    damageDie: 8,
  },
  {
    id: 'forge_iron_mace',
    name: 'Maça Reforçada',
    slot: 'weapon',
    weaponKind: 'mace',
    tier: 'iron',
    forgeLevelRequired: 1,
    stage: '5A',
    baseValue: 24,
    woodCost: 1,
    materialCost: { ironOre: 2, stone: 2 },
    baseBonuses: { damageBonus: 2 },
    baseRequirements: { vig: 5 },
    rareRequirements: { vig: 7 },
    legendaryRequirements: { vig: 8 },
    allowedEffects: ['lifesteal', 'thorns'],
    damageDie: 8,
  },
  {
    id: 'forge_iron_shield',
    name: 'Escudo de Ferro',
    slot: 'shield',
    tier: 'iron',
    forgeLevelRequired: 1,
    stage: '5A',
    baseValue: 22,
    woodCost: 2,
    materialCost: { ironOre: 2 },
    baseBonuses: { damageReduction: 1 },
    baseRequirements: { vig: 5 },
    rareRequirements: { vig: 6 },
    legendaryRequirements: { vig: 7, cor: 6 },
    allowedEffects: ['thorns'],
    spriteKey: 'offhand_shield',
    requiresShieldProficiency: true,
    shieldKind: 'shield',
  },
  {
    id: 'forge_light_crossbow',
    name: 'Besta Leve',
    slot: 'weapon',
    weaponKind: 'crossbow',
    tier: 'iron',
    forgeLevelRequired: 2,
    stage: '5A',
    baseValue: 46,
    woodCost: 0,
    materialCost: { hardwood: 2, ironOre: 2, fiber: 1 },
    baseBonuses: { attackBonus: 1, damageBonus: 1, armorPiercing: 1 },
    baseRequirements: { agi: 6, dwarfVig: 6 },
    rareRequirements: { agi: 7, dwarfVig: 7 },
    legendaryRequirements: { agi: 7, ast: 6, dwarfVig: 7 },
    allowedEffects: ['swift', 'fire_damage'],
    spriteKey: 'weapon_crossbow',
    twoHanded: true,
    damageDie: 8,
  },
  {
    id: 'forge_battle_greataxe',
    name: 'Machado de Batalha',
    slot: 'weapon',
    weaponKind: 'greataxe',
    tier: 'iron',
    forgeLevelRequired: 2,
    stage: '5A',
    baseValue: 54,
    woodCost: 0,
    materialCost: { ironOre: 3, hardwood: 2, monsterPart: 1 },
    baseBonuses: { damageBonus: 2, critChanceBonus: 0.1 },
    baseRequirements: { vig: 7 },
    rareRequirements: { vig: 7, cor: 5 },
    legendaryRequirements: { vig: 8, cor: 6 },
    allowedEffects: ['fire_damage', 'lifesteal'],
    spriteKey: 'weapon_greataxe',
    twoHanded: true,
    damageDie: 10,
  },
  {
    id: 'forge_elven_cloak',
    name: 'Gibão Élfico',
    slot: 'armor',
    tier: 'stone',
    forgeLevelRequired: 2,
    stage: '5A',
    baseValue: 43,
    woodCost: 0,
    materialCost: { fiber: 4, hardwood: 2 },
    baseBonuses: { dodgeBonus: 1, coldResist: 0.2, moveSpeedPenalty: 0 },
    baseRequirements: { agi: 6 },
    rareRequirements: { agi: 7 },
    legendaryRequirements: { agi: 7, ast: 6 },
    allowedEffects: ['swift'],
    spriteKey: 'armor_elven_cloak',
    armorCategory: 'light',
  },
  {
    id: 'forge_chainmail',
    name: 'Cota de Malha',
    slot: 'armor',
    tier: 'iron',
    forgeLevelRequired: 2,
    stage: '5A',
    baseValue: 48,
    woodCost: 0,
    materialCost: { ironOre: 3, fiber: 2 },
    baseBonuses: { maxHpBonus: 5, coldResist: 0.2, moveSpeedPenalty: -0.02 },
    baseRequirements: { vig: 6 },
    rareRequirements: { vig: 6, cor: 5 },
    legendaryRequirements: { vig: 7, cor: 6 },
    allowedEffects: ['thorns'],
    spriteKey: 'armor_chainmail',
    armorCategory: 'medium',
  },
  {
    id: 'forge_iron_armor',
    name: 'Armadura de Placas',
    slot: 'armor',
    tier: 'iron',
    forgeLevelRequired: 2,
    stage: '5A',
    baseValue: 62,
    woodCost: 0,
    materialCost: { ironOre: 4, granite: 1, fiber: 2 },
    baseBonuses: { maxHpBonus: 7, damageReduction: 1, coldResist: 0.25, moveSpeedPenalty: -0.04 },
    baseRequirements: { vig: 7 },
    rareRequirements: { vig: 7, cor: 5, minGuildRank: 'Prata' },
    legendaryRequirements: { vig: 8, cor: 6, minGuildRank: 'Prata' },
    allowedEffects: ['thorns'],
    spriteKey: 'armor_plate',
    armorCategory: 'heavy',
  },
  {
    id: 'forge_runic_sword',
    name: 'Espada Rúnica',
    slot: 'weapon',
    weaponKind: 'sword',
    tier: 'iron',
    forgeLevelRequired: 2,
    stage: '5A',
    baseValue: 56,
    woodCost: 0,
    materialCost: { ironOre: 3, arcaneCrystal: 2, monsterPart: 1 },
    baseBonuses: { attackBonus: 2, damageBonus: 3 },
    baseRequirements: { vig: 7, cor: 6 },
    rareRequirements: { vig: 7, cor: 6, minGuildRank: 'Prata' },
    legendaryRequirements: { vig: 8, cor: 6, ast: 6, minGuildRank: 'Prata' },
    allowedEffects: ['fire_damage', 'lifesteal'],
    damageDie: 8,
  },
  {
    id: 'forge_arcane_plate',
    name: 'Armadura Rúnica',
    slot: 'armor',
    tier: 'iron',
    forgeLevelRequired: 2,
    stage: '5A',
    baseValue: 68,
    woodCost: 0,
    materialCost: { ironOre: 4, granite: 2, arcaneCrystal: 2 },
    baseBonuses: { maxHpBonus: 9, damageReduction: 2, coldResist: 0.45, moveSpeedPenalty: -0.03 },
    baseRequirements: { vig: 7, ast: 6 },
    rareRequirements: { vig: 7, ast: 6, minGuildRank: 'Prata' },
    legendaryRequirements: { vig: 8, ast: 6, cor: 6, minGuildRank: 'Prata' },
    allowedEffects: ['thorns', 'lifesteal'],
    spriteKey: 'armor_plate',
    armorCategory: 'heavy',
  },
  {
    id: 'forge_arcane_bow',
    name: 'Arco Astral',
    slot: 'weapon',
    weaponKind: 'bow',
    tier: 'iron',
    forgeLevelRequired: 2,
    stage: '5A',
    baseValue: 48,
    woodCost: 0,
    materialCost: { hardwood: 2, arcaneCrystal: 2, fiber: 2 },
    baseBonuses: { attackBonus: 2, damageBonus: 2 },
    baseRequirements: { agi: 7, ast: 6 },
    rareRequirements: { agi: 7, ast: 6, minGuildRank: 'Prata' },
    legendaryRequirements: { agi: 7, ast: 6, minGuildRank: 'Prata' },
    allowedEffects: ['swift', 'fire_damage'],
    twoHanded: true,
    damageDie: 8,
  },
  /** Receitas catalogadas para etapas futuras */
  {
    id: 'forge_guild_halberd',
    name: 'Alabarda da Guilda',
    slot: 'weapon',
    weaponKind: 'spear',
    tier: 'iron',
    forgeLevelRequired: 2,
    stage: '6A',
    baseValue: 62,
    woodCost: 2,
    materialCost: { ironOre: 4, arcaneCrystal: 2 },
    baseBonuses: { attackBonus: 2, damageBonus: 3 },
    baseRequirements: { vig: 8, cor: 6 },
    spriteKey: 'weapon_halberd',
    twoHanded: true,
    damageDie: 10,
  },
  {
    id: 'forge_alchemist_catalyst',
    name: 'Amuleto Alquímico',
    slot: 'tool',
    tier: 'iron',
    forgeLevelRequired: 2,
    stage: '5B',
    baseValue: 30,
    woodCost: 0,
    materialCost: { arcaneCrystal: 2, monsterPart: 2 },
    baseBonuses: { workSpeedBonus: 0.25 },
    baseRequirements: { ast: 6 },
  },
  /** Receitas Passo 6C ligadas aos drops das Dungeons Profundas (respeitam humanArmorClassSoftCap = 16) */
  {
    id: 'forge_elemental_blade',
    name: 'Lâmina Elemental',
    slot: 'weapon',
    weaponKind: 'sword',
    tier: 'iron',
    forgeLevelRequired: 2,
    stage: '6C',
    baseValue: 62,
    woodCost: 0,
    materialCost: { ironOre: 3, arcaneCrystal: 3, monsterPart: 2 },
    baseBonuses: { attackBonus: 2, damageBonus: 4 },
    baseRequirements: { vig: 7, ast: 6 },
    rareRequirements: { vig: 7, ast: 6, minGuildRank: 'Prata' },
    legendaryRequirements: { vig: 8, ast: 6, cor: 6, minGuildRank: 'Prata' },
    allowedEffects: ['fire_damage', 'swift'],
    damageDie: 8,
  },
  {
    id: 'forge_chitin_shield',
    name: 'Escudo de Quitina',
    slot: 'shield',
    tier: 'iron',
    forgeLevelRequired: 2,
    stage: '6C',
    baseValue: 44,
    woodCost: 0,
    materialCost: { fiber: 3, monsterPart: 3, ironOre: 2 },
    baseBonuses: { damageReduction: 2, maxHpBonus: 6 },
    baseRequirements: { vig: 6, cor: 5 },
    rareRequirements: { vig: 7, cor: 6 },
    legendaryRequirements: { vig: 8, cor: 6 },
    allowedEffects: ['thorns'],
    spriteKey: 'offhand_shield',
    requiresShieldProficiency: true,
    shieldKind: 'shield',
  },
  {
    id: 'forge_ancient_troll_tonic',
    name: 'Tônico de Troll Ancião',
    slot: 'tool',
    tier: 'iron',
    forgeLevelRequired: 2,
    stage: '6C',
    baseValue: 46,
    woodCost: 0,
    materialCost: { monsterPart: 3, arcaneCrystal: 2 },
    baseBonuses: { maxHpBonus: 10, workSpeedBonus: 0.2 },
    baseRequirements: { vig: 6, ast: 6 },
    allowedEffects: ['lifesteal'],
  },
] as const;

export const GUILD_RANK_ORDER: Record<GuildRank, number> = {
  Bronze: 1,
  Prata: 2,
  Ouro: 3,
};

export function getForgeRecipeById(recipeId?: string | null): ForgeRecipe | undefined {
  if (!recipeId) return undefined;
  return FORGE_RECIPES.find((r) => r.id === recipeId);
}

export function isWeaponTwoHanded(
  weaponKind?: WeaponKind,
  explicitTwoHanded?: boolean,
  weaponSpriteKey?: string
): boolean {
  if (explicitTwoHanded === true) return true;
  if (weaponSpriteKey === 'weapon_halberd') return true;
  return weaponKind === 'bow' || weaponKind === 'crossbow' || weaponKind === 'greataxe';
}

/**
 * Classifica qualquer peça de armadura em `'none' | 'light' | 'medium' | 'heavy'`.
 */
export function inferArmorCategory(item: {
  armorCategory?: ArmorCategory;
  recipeId?: string;
  spriteKey?: string;
  tier?: EquipmentTier | ArmorTier;
  name?: string;
}): ArmorCategory {
  if (item.armorCategory) return item.armorCategory;
  const byRecipe = getForgeRecipeById(item.recipeId);
  if (byRecipe?.armorCategory) return byRecipe.armorCategory;
  if (item.spriteKey === 'armor_elven_cloak' || item.spriteKey === 'armor_leather') return 'light';
  if (item.spriteKey === 'armor_chainmail' || item.spriteKey === 'armor_orc_hide') return 'medium';
  if (item.spriteKey === 'armor_plate') return 'heavy';
  const lower = (item.name ?? '').toLowerCase();
  if (lower.includes('placa') || lower.includes('rúnica') || lower.includes('runica')) return 'heavy';
  if (lower.includes('malha') || lower.includes('peles') || lower.includes('osso')) return 'medium';
  if (lower.includes('gibão') || lower.includes('gibao') || lower.includes('couro')) return 'light';
  if (item.tier === 'iron') return 'heavy';
  if (item.tier === 'stone') return 'light';
  if (item.tier === 'wood') return 'light';
  return 'none';
}

export function getArmorCategoryLabel(category: ArmorCategory | undefined): string {
  switch (category) {
    case 'light':
      return 'Leve';
    case 'medium':
      return 'Média';
    case 'heavy':
      return 'Pesada';
    default:
      return 'Sem armadura';
  }
}

/**
 * Proficiência D&D de armaduras por classe (com fallback seguro para civis sem classe de Guilda):
 * - Ladrão / Arqueiro / Batedor: ['none', 'light']
 * - Mago / Xamã: ['none']
 * - Clérigo / Patrulheiro / Guarda: ['none', 'light', 'medium']
 * - Guerreiro / Cavaleiro / Paladino / Guardião: ['none', 'light', 'medium', 'heavy']
 */
export function getAllowedArmorCategoriesForAgent(
  agent: Partial<Pick<Agent, 'guildClass' | 'profession' | 'stats' | 'innateTraits'>>
): readonly ArmorCategory[] {
  const cls = String(agent.guildClass ?? '').trim();
  if (cls) {
    switch (cls) {
      case 'Mago':
      case 'Xamã':
      case 'Arcanista':
        return ['none'];
      case 'Ladrão':
      case 'Arqueiro':
      case 'Batedor':
        return ['none', 'light'];
      case 'Clérigo':
      case 'Patrulheiro':
      case 'Guarda':
        return ['none', 'light', 'medium'];
      case 'Cavaleiro':
      case 'Paladino':
      case 'Guerreiro':
      case 'Guardião':
      case 'Vanguarda':
        return ['none', 'light', 'medium', 'heavy'];
      default:
        return ['none', 'light', 'medium'];
    }
  }
  // Fallback civil (sem classe da Guilda)
  if (agent.profession === 'Curandeiro') return ['none', 'light'];
  if (agent.profession === 'Caçador') return ['none', 'light'];
  const hasMagic = agent.innateTraits?.includes('Afinidade Mágica');
  if (hasMagic) return ['none', 'light'];
  // Adultos civis sem classe suportam no máximo armadura leve/média (pesada exige ingresso na Guilda)
  return ['none', 'light', 'medium'];
}

/**
 * Proficiência D&D de escudos (`offhand_buckler` vs `offhand_shield`):
 * - Ladrão / Arqueiro / Batedor / Mago / Xamã: sem escudos
 * - Clérigo / Patrulheiro / Guarda: permite broquel (`buckler`)
 * - Cavaleiro / Paladino / Guerreiro / Guardião: permite todos os escudos
 */
export function canAgentUseShield(
  agent: Partial<Pick<Agent, 'guildClass' | 'profession' | 'lifeStage' | 'equipment' | 'heldItem' | 'innateTraits'>>,
  shieldKind: ShieldKind = 'shield'
): boolean {
  if (agent.lifeStage === 'child' || agent.lifeStage === 'youth') return false;
  if (
    isWeaponTwoHanded(agent.equipment?.weaponKind, agent.equipment?.weaponTwoHanded) ||
    agent.heldItem === 'bow' ||
    agent.heldItem === 'crossbow' ||
    agent.heldItem === 'greataxe'
  ) {
    return false;
  }
  const cls = String(agent.guildClass ?? '').trim();
  if (cls) {
    switch (cls) {
      case 'Mago':
      case 'Xamã':
      case 'Arcanista':
      case 'Ladrão':
      case 'Arqueiro':
      case 'Batedor':
        return false;
      case 'Clérigo':
      case 'Patrulheiro':
      case 'Guarda':
        return shieldKind === 'buckler';
      case 'Cavaleiro':
      case 'Paladino':
      case 'Guerreiro':
      case 'Guardião':
      case 'Vanguarda':
        return true;
      default:
        return shieldKind === 'buckler';
    }
  }
  if (agent.profession === 'Curandeiro') return false;
  if (agent.innateTraits?.includes('Afinidade Mágica')) return false;
  // Civis sem classe de linha de frente usam no máximo broquel
  return shieldKind === 'buckler';
}

/**
 * Proficiência D&D de armas marciais pesadas/específicas por classe.
 */
export function canAgentUseWeaponKind(
  agent: Partial<Pick<Agent, 'guildClass' | 'profession'>>,
  weaponKind?: WeaponKind
): boolean {
  if (!weaponKind) return true;
  const cls = String(agent.guildClass ?? '').trim();
  if (!cls) return true;
  switch (cls) {
    case 'Mago':
    case 'Xamã':
    case 'Arcanista':
      return weaponKind === 'staff' || weaponKind === 'dagger';
    case 'Ladrão':
    case 'Batedor':
      return weaponKind !== 'greataxe';
    case 'Arqueiro':
      return weaponKind !== 'greataxe' && weaponKind !== 'mace';
    case 'Clérigo':
      return weaponKind !== 'greataxe' && weaponKind !== 'bow';
    default:
      return true;
  }
}

export function getActiveForgeRecipes(forgeLevel: 1 | 2): ForgeRecipe[] {
  return FORGE_RECIPES.filter(
    (r) => ACTIVE_ECONOMY_STAGES.has(r.stage) && r.forgeLevelRequired <= forgeLevel
  );
}

export interface MonsterDropProfile {
  species: MonsterSpecies;
  stage: EconomyStage;
  coinsMin: number;
  coinsMax: number;
  dungeonLoot: number;
  materials: Partial<Record<BiomeMaterialId, number>>;
  rareDropChance: number;
  legendaryDropChance: number;
}

export const MONSTER_DROP_TABLE: Record<MonsterSpecies, MonsterDropProfile> =
  Object.fromEntries(
    ALL_MONSTER_SPECIES.map((species) => {
      const entry = MONSTER_CATALOG[species];
      return [
        species,
        {
          species,
          stage: entry.drop.stage,
          coinsMin: entry.drop.coinsMin,
          coinsMax: entry.drop.coinsMax,
          dungeonLoot: entry.drop.dungeonLoot,
          materials: entry.drop.materials,
          rareDropChance: entry.drop.rareDropChance,
          legendaryDropChance: entry.drop.legendaryDropChance,
        },
      ];
    })
  ) as Record<MonsterSpecies, MonsterDropProfile>;

/**
 * Requisitos leves e coerentes para equipamentos comuns (sem quebrar o Teste 31 nem gerar loop).
 * Travas fortes (`VIG/AGI >= 7`, `AST/COR >= 6`) ficam restritas a itens Raros, Lendários e T3 Arcanos.
 */
export function getCommonGearRequirements(
  slot: 'weapon' | 'armor' | 'shield',
  tier: EquipmentTier | ArmorTier,
  weaponKind?: WeaponKind
): EquipRequirements {
  if (tier === 'none' || tier === 'wood' || tier === 'stone') {
    return {};
  }
  // Ferro comum permanece acessível à maioria dos adultos (VIG/AGI 4..5)
  if (slot === 'weapon') {
    if (weaponKind === 'bow' || weaponKind === 'dagger') {
      return { agi: 4 };
    }
    return { vig: 4 };
  }
  if (slot === 'armor') {
    return { vig: 4 };
  }
  return {};
}

export function getBiomeTier(theme: ChunkBiomeRegion['theme'] | undefined): 1 | 2 | 3 {
  switch (theme) {
    case 'settled_valley':
    case 'south_coast':
      return 1;
    case 'whispering_woods':
    case 'pine_highlands':
    case 'beast_plains':
      return 2;
    case 'northern_mountains':
    case 'rocky_ridges':
    case 'sunken_marshes':
    case 'ancient_wilds':
      return 3;
    default:
      return 1;
  }
}

export function getMaterialLabel(id: BiomeMaterialId): string {
  return MATERIAL_CATALOG[id]?.label ?? id;
}

export function computeRepairCost(baseValue: number): number {
  return Math.max(1, Math.round(Math.max(4, baseValue) * PRICE_ANCHORS.repairCostRatio));
}

export const UNIQUE_SUNBLADE_ID = 'unique_sunblade';

/**
 * Artefato Único Mundial (1 cópia por mundo):
 * - 1d10+2 de base + 1d4 radiante contra Mortos-Vivos/Lich
 * - Requer VIG 7 / COR 6 (`canEquip`)
 */
export function createUniqueSunbladeItem(id: string): CraftedItem {
  return {
    id,
    recipeId: UNIQUE_SUNBLADE_ID,
    name: 'Lâmina Solar',
    slot: 'weapon',
    weaponKind: 'sword',
    tier: 'iron',
    rarity: 'Único',
    craftedByName: 'Relíquia Ancestral',
    durability: RARITY_DURABILITY['Único'],
    maxDurability: RARITY_DURABILITY['Único'],
    baseValue: 65,
    price: Math.round(65 * RARITY_PRICE_MULTIPLIER['Único']),
    bonuses: {
      attackBonus: 2,
      damageBonus: 2,
    },
    requirements: {
      vig: 7,
      cor: 6,
    },
    specialEffect: 'fire_damage',
    spriteKey: 'weapon_sunblade',
  };
}
