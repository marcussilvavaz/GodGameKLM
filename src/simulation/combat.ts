import type {
  Agent,
  AgentStats,
  Animal,
  AnimalSpecies,
  ArmorCategory,
  ArmorTier,
  BasePersonality,
  CivilizedRace,
  CombatOutcomeKind,
  CombatTextCue,
  CraftedItem,
  EquipRequirements,
  EquipmentTier,
  GuildClass,
  InnateTrait,
  LifeStage,
  LootPouch,
  Monster,
  MonsterSpecies,
  Profession,
  ShieldKind,
  SpecialItem,
  SurfaceCombatVfxCue,
  SurfaceCombatVfxKind,
  VisualEffectCue,
  WeaponKind,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import { addAcquiredTrait, addDiaryEntry, hasInnateTrait } from './traits';
import { notifyProtagonistEvent } from './protagonists';
import { syncAgentEquipmentSlots } from './equipmentSets';
import { clearHeirloomBreakFlag, notifyHeirloomBroken } from './lifeMilestones';
import { isSacredProphet } from './lostGod';
import {
  canAgentUseShield,
  canAgentUseWeaponKind,
  getAllowedArmorCategoriesForAgent,
  GUILD_RANK_ORDER,
  inferArmorCategory,
  isWeaponTwoHanded,
  PRICE_ANCHORS,
  UNIQUE_SUNBLADE_ID,
} from './economyTable';
import {
  applyRacialStatBonuses,
  getAgentRace,
  getDarknessCombatAttackDelta,
  getRaceBowAttackBonus,
  getRaceBowDamageBonus,
  getRaceMaxHpBonus,
  getRaceMeleeDamageBonus,
  getRaceXpMultiplier,
  removeRacialStatBonuses,
  tryTriggerRelentlessEndurance,
} from './races';
import { getWorldRules } from './worldRules';
import { resolveIntactExplicitSetBonuses } from './equipmentSets';
import {
  isPointInWater,
  isPointOnBridge,
  moveEntityTowardWithBridge,
} from './mapGenerator';
import { withBackstageCause } from './backstageHistory';
import {
  getSolidCollisionRadiusForDecor,
  getSolidCollisionRadiusForStructure,
  hasBlockingSolidResourceAt,
} from './placement';

export const MIN_STAT = 1;
export const MAX_STAT = 10;
export const MAX_AGENT_LEVEL = 10;
export const HUNTER_RETREAT_HEALTH_PCT = 38;
export const LOW_POP_PROTECTION_MAX_ALIVE = 6;
export const LOW_POP_SAFE_HP_FLOOR_PCT = 25;
export const BOW_HUNTER_RANGE = 102;
export const SPEAR_HUNTER_RANGE = 34;

export const RANGED_KITE_DISTANCE = 56;
export const GOBLIN_ARCHER_KITE_DISTANCE = 110;
export const RANGED_SHOT_MOVE_PAUSE_SEC = 0.5;
export const WARRIOR_CHARGE_COOLDOWN_SEC = 6;
export const WARRIOR_CHARGE_MIN_DIST = 48;
export const WARRIOR_CHARGE_MAX_DIST = 190;
export const WARRIOR_CHARGE_STEP_DIST = 54;
export const ARCHER_DAGGER_ENTER_DIST = 32;
export const ARCHER_DAGGER_EXIT_DIST = 52;
export const POINT_BLANK_RANGED_DIST = 32;

export function clampStat(value: number): number {
  return Math.max(MIN_STAT, Math.min(MAX_STAT, Math.round(value)));
}

/**
 * Modificador direto D&D enxuto: `Math.floor(atributo / 2)` (+0 a +5).
 */
export function getStatModifier(value: number): number {
  return Math.floor(clampStat(value) / 2);
}

/**
 * Curva progressiva de XP por nível (v0.19.2):
 * - Primeiros dias do Ano 1: Nv. 1–2 (80 XP para Nv. 2)
 * - ~1 Ano ativo / caça: Nv. 4–5 (470–830 XP acumulado)
 * - Nv. 7–10: veteranos, Guilda e caçadores de monstros/chefes (2070–5880 XP acumulado)
 */
const XP_TO_NEXT_LEVEL_TABLE = [80, 150, 240, 360, 520, 720, 960, 1250, 1600] as const;

export function getXpForNextLevel(level: number): number {
  const clamped = Math.max(1, Math.min(MAX_AGENT_LEVEL - 1, Math.floor(level)));
  return XP_TO_NEXT_LEVEL_TABLE[clamped - 1] ?? 1600;
}

export interface CanEquipCheck {
  ok: boolean;
  label: string;
  missing: string[];
}

const STAT_LABELS_SHORT: Record<keyof AgentStats, string> = {
  vig: 'VIG',
  agi: 'AGI',
  ast: 'AST',
  cor: 'COR',
};

export function formatEquipRequirements(req?: EquipRequirements | null): string {
  if (!req) return '';
  const parts: string[] = [];
  for (const key of ['vig', 'agi', 'ast', 'cor'] as const) {
    const val = req[key];
    if (typeof val === 'number' && val > 0) {
      if (key === 'agi' && typeof req.dwarfVig === 'number' && req.dwarfVig > 0) {
        parts.push(`AGI ${val} ou VIG ${req.dwarfVig} (Anão)`);
      } else {
        parts.push(`${STAT_LABELS_SHORT[key]} ${val}`);
      }
    }
  }
  if (req.orStats) {
    const orParts: string[] = [];
    for (const key of ['vig', 'agi', 'ast', 'cor'] as const) {
      const val = req.orStats[key];
      if (typeof val === 'number' && val > 0) {
        orParts.push(`${STAT_LABELS_SHORT[key]} ${val}`);
      }
    }
    if (orParts.length > 0) {
      parts.push(orParts.join(' ou '));
    }
  }
  if (req.minGuildRank) {
    parts.push(`Rank ${req.minGuildRank}`);
  }
  return parts.length > 0 ? `Req: ${parts.join(' · ')}` : '';
}

/**
 * Trava pura e única de equipagem (`canEquip`) com proficiência D&D por classe.
 * Usada na Barraca, Caravana, Guilda, `loot_pouch` e na UI para garantir zero loop de IA.
 */
export function canEquip(
  agent: Pick<Agent, 'stats' | 'lifeStage'> &
    Partial<
      Pick<
        Agent,
        'equipment' | 'profession' | 'heldItem' | 'guildClass' | 'guildRank' | 'race' | 'innateTraits' | 'species' | 'prophet'
      >
    >,
  item:
    | {
        slot?: 'weapon' | 'armor' | 'shield' | 'tool';
        weaponKind?: WeaponKind;
        tier?: EquipmentTier | ArmorTier;
        requirements?: EquipRequirements | null;
        armorCategory?: ArmorCategory;
        twoHanded?: boolean;
        requiresShieldProficiency?: boolean;
        shieldKind?: ShieldKind;
        recipeId?: string;
        spriteKey?: string;
        name?: string;
      }
    | CraftedItem,
  options?: { strictClassProficiency?: boolean }
): CanEquipCheck {
  const req = item.requirements ?? {};
  const label = formatEquipRequirements(req);
  if (agent.lifeStage === 'child' || agent.lifeStage === 'youth') {
    return { ok: false, label: label || 'Req: Adulto', missing: ['Adulto'] };
  }
  if (item.slot === 'armor' && isSacredProphet(agent as Pick<Agent, 'species' | 'lifeStage' | 'prophet'>)) {
    return {
      ok: false,
      label: 'Manto Sagrado',
      missing: ['Manto Sagrado vinculado'],
    };
  }
  const strictProficiency = options?.strictClassProficiency !== false;

  // 1. Proficiência de armadura por classe D&D
  if (strictProficiency && item.slot === 'armor') {
    const category = inferArmorCategory({
      armorCategory: item.armorCategory,
      recipeId: 'recipeId' in item ? item.recipeId : undefined,
      spriteKey: 'spriteKey' in item ? item.spriteKey : undefined,
      tier: item.tier,
      name: 'name' in item ? item.name : undefined,
    });
    const allowed = getAllowedArmorCategoriesForAgent(agent);
    if (!allowed.includes(category)) {
      return {
        ok: false,
        label: label || `Proficiência (${category})`,
        missing: [`Proficiência de armadura (${category})`],
      };
    }
  }

  // 2. Proficiência de escudo & bloqueio por arma de 2 mãos
  if (item.slot === 'shield' || item.requiresShieldProficiency) {
    const usesTwoHanded =
      isWeaponTwoHanded(agent.equipment?.weaponKind, agent.equipment?.weaponTwoHanded) ||
      agent.heldItem === 'bow' ||
      agent.heldItem === 'crossbow' ||
      agent.heldItem === 'greataxe';
    if (usesTwoHanded) {
      return { ok: false, label: label || 'Bloqueado (2 mãos)', missing: ['Sem arma 2 mãos'] };
    }
    const inferredShieldKind: ShieldKind =
      item.shieldKind ??
      (('spriteKey' in item && item.spriteKey === 'offhand_buckler') ||
      ('name' in item && typeof item.name === 'string' && item.name.toLowerCase().includes('broquel'))
        ? 'buckler'
        : 'shield');
    if (strictProficiency && !canAgentUseShield(agent, inferredShieldKind)) {
      return {
        ok: false,
        label: label || 'Proficiência de escudo',
        missing: ['Proficiência de escudo'],
      };
    }
  }

  // 3. Proficiência de arma por classe D&D
  if (
    strictProficiency &&
    item.slot === 'weapon' &&
    item.weaponKind &&
    !canAgentUseWeaponKind(agent, item.weaponKind)
  ) {
    return {
      ok: false,
      label: label || 'Proficiência de arma',
      missing: ['Proficiência de arma'],
    };
  }

  const missing: string[] = [];
  for (const key of ['vig', 'agi', 'ast', 'cor'] as const) {
    const minVal = req[key];
    if (typeof minVal === 'number' && minVal > 0) {
      if (
        key === 'agi' &&
        typeof req.dwarfVig === 'number' &&
        req.dwarfVig > 0 &&
        agent.race === 'dwarf' &&
        (agent.stats?.vig ?? 4) >= req.dwarfVig
      ) {
        continue;
      }
      const cur = agent.stats?.[key] ?? 4;
      if (cur < minVal) {
        missing.push(`${STAT_LABELS_SHORT[key]} ${minVal}`);
      }
    }
  }

  if (req.orStats) {
    const entries = (['vig', 'agi', 'ast', 'cor'] as const)
      .map((k) => [k, req.orStats?.[k]] as const)
      .filter(([, v]) => typeof v === 'number' && v > 0);
    if (entries.length > 0) {
      const satisfiedAny = entries.some(([k, minVal]) => (agent.stats?.[k] ?? 4) >= (minVal ?? 0));
      if (!satisfiedAny) {
        missing.push(entries.map(([k, v]) => `${STAT_LABELS_SHORT[k]} ${v}`).join(' ou '));
      }
    }
  }

  if (req.minGuildRank) {
    const currentRank = agent.guildRank ?? 'Bronze';
    if (GUILD_RANK_ORDER[currentRank] < GUILD_RANK_ORDER[req.minGuildRank]) {
      missing.push(`Rank ${req.minGuildRank}`);
    }
  }

  return {
    ok: missing.length === 0,
    label,
    missing,
  };
}

/**
 * Limpa todos os metadados opcionais de um slot de equipamento ao substituir/remover uma peça,
 * evitando "itens Frankenstein" (nome, sprite, bônus, durabilidade, requisitos, criador ou herança residuais).
 */
export function clearEquipmentSlotMetadata(
  eq: NonNullable<Agent['equipment']>,
  slot: 'weapon' | 'armor' | 'shield'
): void {
  if (slot === 'weapon') {
    eq.weaponName = undefined;
    eq.weaponSpriteKey = undefined;
    eq.weaponCraftedBy = undefined;
    eq.weaponDurability = undefined;
    eq.weaponMaxDurability = undefined;
    eq.weaponBonuses = undefined;
    eq.weaponRequirements = undefined;
    eq.weaponHeirloomFrom = undefined;
    eq.weaponDamageDie = undefined;
    eq.weaponTwoHanded = undefined;
    return;
  }
  if (slot === 'armor') {
    eq.armorName = undefined;
    eq.armorSpriteKey = undefined;
    eq.armorCraftedBy = undefined;
    eq.armorDurability = undefined;
    eq.armorMaxDurability = undefined;
    eq.armorBonuses = undefined;
    eq.armorRequirements = undefined;
    eq.armorHeirloomFrom = undefined;
    return;
  }
  eq.hasShield = false;
  eq.shieldKind = undefined;
  eq.shieldSpriteKey = undefined;
  eq.shieldName = undefined;
  eq.shieldCraftedBy = undefined;
  eq.shieldRarity = undefined;
  eq.shieldDurability = undefined;
  eq.shieldMaxDurability = undefined;
  eq.shieldBonuses = undefined;
  eq.shieldRequirements = undefined;
  eq.shieldHeirloomFrom = undefined;
}

function preserveRemovedEquippedItem(agent: Agent, item: CraftedItem): void {
  if (item.rarity === 'Comum') return;
  const bag: NonNullable<Agent['bag']> = agent.bag ?? {
    travelRations: 0,
    dungeonLoot: 0,
    hasCampTent: false,
    spareRelic: null,
    spareCraftedItem: null,
  };
  agent.bag = bag;
  if (!bag.spareCraftedItem) {
    bag.spareCraftedItem = item;
  } else {
    // Evita destruição silenciosa caso a bolsa já tenha um item sobressalente
    agent.coins = (agent.coins ?? 0) + Math.max(4, Math.round(item.baseValue * 0.5));
  }
}

/**
 * Sanitizador defensivo de proficiência: remove/rebaixa armadura, escudo ou arma incompatível
 * com a classe atual do agente (usado na migração de saves e na entrada na Guilda).
 */
export function enforceAgentEquipmentProficiency(
  agent: Agent,
  options?: { strictClassProficiency?: boolean }
): boolean {
  const eq = agent.equipment;
  if (!eq || agent.species !== 'human') return false;
  const strictProficiency = options?.strictClassProficiency !== false;
  let changed = false;

  // 1. Sanitiza arma incompatível com a classe
  if (strictProficiency && !canAgentUseWeaponKind(agent, eq.weaponKind)) {
    if (eq.weaponRarity && eq.weaponRarity !== 'Comum' && eq.weaponName) {
      preserveRemovedEquippedItem(agent, {
        id: `saved_wep_${agent.id}`,
        recipeId: '',
        name: eq.weaponName,
        slot: 'weapon',
        weaponKind: eq.weaponKind,
        tier: eq.weaponTier,
        rarity: eq.weaponRarity,
        craftedByName: eq.weaponCraftedBy,
        heirloomFromName: eq.weaponHeirloomFrom,
        durability: eq.weaponDurability ?? 60,
        maxDurability: eq.weaponMaxDurability ?? 60,
        baseValue: eq.weaponTier === 'iron' ? 28 : 16,
        price: eq.weaponTier === 'iron' ? 42 : 24,
        bonuses: { ...(eq.weaponBonuses ?? {}) },
        requirements: { ...(eq.weaponRequirements ?? {}) },
        spriteKey: eq.weaponSpriteKey,
        twoHanded: eq.weaponTwoHanded,
        damageDie: eq.weaponDamageDie,
      });
    }
    const fallbackWeapon: WeaponKind =
      agent.guildClass === 'Mago' || agent.goblinRole === 'shaman'
        ? 'staff'
        : agent.guildClass === 'Ladrão'
          ? 'dagger'
          : agent.guildClass === 'Arqueiro'
            ? 'bow'
            : agent.guildClass === 'Clérigo'
              ? 'mace'
              : 'sword';
    clearEquipmentSlotMetadata(eq, 'weapon');
    eq.weaponKind = fallbackWeapon;
    eq.weaponTwoHanded = isWeaponTwoHanded(fallbackWeapon);
    eq.weaponRarity = 'Comum';
    changed = true;
  }

  const twoHanded = isWeaponTwoHanded(eq.weaponKind, eq.weaponTwoHanded);
  if (twoHanded && !eq.weaponTwoHanded) {
    eq.weaponTwoHanded = true;
  }

  // 2. Sanitiza escudo quando arma é de 2 mãos ou classe não possui proficiência de escudo
  if (eq.hasShield) {
    const shieldKind: ShieldKind =
      eq.shieldKind ??
      (eq.shieldSpriteKey === 'offhand_buckler' ||
      (eq.shieldName ?? '').toLowerCase().includes('broquel')
        ? 'buckler'
        : 'shield');
    if (twoHanded || (strictProficiency && !canAgentUseShield(agent, shieldKind))) {
      if (eq.shieldRarity && eq.shieldRarity !== 'Comum' && eq.shieldName) {
        preserveRemovedEquippedItem(agent, {
          id: `saved_shd_${agent.id}`,
          recipeId: '',
          name: eq.shieldName,
          slot: 'shield',
          shieldKind,
          tier: 'iron',
          rarity: eq.shieldRarity,
          craftedByName: eq.shieldCraftedBy,
          heirloomFromName: eq.shieldHeirloomFrom,
          durability: eq.shieldDurability ?? 60,
          maxDurability: eq.shieldMaxDurability ?? 60,
          baseValue: 22,
          price: 34,
          bonuses: { ...(eq.shieldBonuses ?? {}) },
          requirements: { ...(eq.shieldRequirements ?? {}) },
          spriteKey: eq.shieldSpriteKey,
          requiresShieldProficiency: true,
        });
      }
      clearEquipmentSlotMetadata(eq, 'shield');
      changed = true;
    }
  }

  // 3. Sanitiza armadura incompatível com a proficiência de classe (mantém Manto Sagrado do Profeta intacto)
  if (strictProficiency && eq.armorTier !== 'none' && !isSacredProphet(agent)) {
    const currentCat = inferArmorCategory({
      armorCategory: eq.armorCategory,
      spriteKey: eq.armorSpriteKey,
      tier: eq.armorTier,
      name: eq.armorName,
    });
    const allowed = getAllowedArmorCategoriesForAgent(agent);
    if (!allowed.includes(currentCat)) {
      if (eq.armorRarity && eq.armorRarity !== 'Comum' && eq.armorName) {
        preserveRemovedEquippedItem(agent, {
          id: `saved_arm_${agent.id}`,
          recipeId: '',
          name: eq.armorName,
          slot: 'armor',
          armorCategory: currentCat,
          tier: eq.armorTier,
          rarity: eq.armorRarity,
          craftedByName: eq.armorCraftedBy,
          heirloomFromName: eq.armorHeirloomFrom,
          durability: eq.armorDurability ?? 60,
          maxDurability: eq.armorMaxDurability ?? 60,
          baseValue: eq.armorTier === 'iron' ? 32 : 18,
          price: eq.armorTier === 'iron' ? 48 : 28,
          bonuses: { ...(eq.armorBonuses ?? {}) },
          requirements: { ...(eq.armorRequirements ?? {}) },
          spriteKey: eq.armorSpriteKey,
        });
      }
      clearEquipmentSlotMetadata(eq, 'armor');
      if (allowed.includes('medium')) {
        eq.armorTier = 'stone';
        eq.armorCategory = 'medium';
      } else if (allowed.includes('light')) {
        eq.armorTier = 'wood';
        eq.armorCategory = 'light';
      } else {
        eq.armorTier = 'none';
        eq.armorCategory = 'none';
      }
      eq.armorRarity = eq.armorTier === 'none' ? undefined : 'Comum';
      changed = true;
    } else if (!eq.armorCategory) {
      eq.armorCategory = currentCat;
    }
  }

  if (changed) {
    syncAgentEquipmentSlots(agent, 'all');
    agent.maxHp = computeAgentMaxHp(agent);
    if (agent.hp > agent.maxHp) {
      agent.hp = agent.maxHp;
      syncAgentHealthPct(agent);
    }
  }
  return changed;
}

export function isEquipmentSlotIntact(
  agent: Partial<Pick<Agent, 'equipment'>>,
  slot: 'weapon' | 'armor' | 'shield'
): boolean {
  const eq = agent.equipment;
  if (!eq) return true;
  const dur =
    slot === 'weapon'
      ? eq.weaponDurability
      : slot === 'armor'
        ? eq.armorDurability
        : eq.shieldDurability;
  return dur === undefined || dur > 0;
}

export function getAgentDamageReduction(agent: Partial<Pick<Agent, 'equipment'>>): number {
  const eq = agent.equipment;
  if (!eq) return 0;
  let dr = 0;
  if (isEquipmentSlotIntact(agent, 'armor')) {
    dr += eq.armorBonuses?.damageReduction ?? 0;
  }
  if (eq.hasShield && isEquipmentSlotIntact(agent, 'shield')) {
    dr += eq.shieldBonuses?.damageReduction ?? 0;
  }
  return Math.max(0, Math.min(3, Math.floor(dr)));
}

export function getAgentColdResist(
  agent: Partial<Pick<Agent, 'equipment' | 'equipmentSlots' | 'species' | 'lifeStage' | 'prophet'>>
): number {
  const eq = agent.equipment;
  const itemCold = eq && isEquipmentSlotIntact(agent, 'armor') ? (eq.armorBonuses?.coldResist ?? 0) : 0;
  const setCold = resolveIntactExplicitSetBonuses(agent).totals.coldResist;
  const baseCold = Math.max(0, Math.min(0.65, itemCold + setCold));
  if (isSacredProphet(agent as Pick<Agent, 'species' | 'lifeStage' | 'prophet'>)) {
    return Math.max(0.65, baseCold);
  }
  return baseCold;
}

export function getAgentMagicPowerBonus(
  agent: Partial<Pick<Agent, 'equipment' | 'equipmentSlots'>>,
  weaponOverride?: WeaponKind
): number {
  const eq = agent.equipment;
  const weapon = weaponOverride ?? eq?.weaponKind;
  const weaponIntact = isEquipmentSlotIntact(agent, 'weapon');
  const itemMagic = weaponIntact
    ? (eq?.weaponBonuses?.magicPowerBonus ?? (weapon === 'staff' ? 0.2 : 0))
    : 0;
  const setMagic = resolveIntactExplicitSetBonuses(agent).totals.magicPowerBonus;
  return Math.max(0, Math.min(0.6, itemMagic + setMagic));
}

const AFFINITY_EXPERIENTE_XP = 120;
const AFFINITY_MESTRE_XP = 360;
export const MASTER_WEAPON_DURABILITY_SAVE_RATE = 0.3;

export const PROFESSION_WEAPON_AFFINITY: Record<
  Exclude<Profession, 'Sobrevivente'>,
  readonly WeaponKind[]
> = {
  Construtor: ['greataxe'],
  Ferreiro: ['mace', 'sword'],
  Caçador: ['bow', 'crossbow', 'spear'],
  Fazendeiro: ['spear'],
  Pescador: ['spear'],
  Curandeiro: ['staff'],
  Mercador: ['dagger'],
};

export interface WeaponProfessionAffinityResult {
  attackBonus: 0 | 1;
  hasAttackBonus: boolean;
  hasDurabilityReduction: boolean;
  matchedProfession: Profession | 'Mago' | null;
}

function getEffectiveProfessionXpForAffinity(
  agent: Pick<Agent, 'profession' | 'mastery' | 'masteryXp'> &
    Partial<Pick<Agent, 'professionMastery'>>,
  prof: Exclude<Profession, 'Sobrevivente'>
): number {
  const stored = Math.max(0, agent.professionMastery?.[prof] ?? 0);
  if (agent.profession !== prof) return stored;
  const activeXp = Math.max(0, agent.masteryXp ?? 0);
  const rankFloor =
    agent.mastery === 'Mestre'
      ? AFFINITY_MESTRE_XP
      : agent.mastery === 'Experiente'
        ? AFFINITY_EXPERIENTE_XP
        : 0;
  return Math.max(stored, activeXp, rankFloor);
}

/**
 * v0.40.7: Afinidade de arma por histórico de profissão (estilo D&D, não cumulativa, teto +1).
 * Experiente (>= 120 XP) em qualquer profissão ligada à arma empunhada concede +1 no acerto;
 * Mestre (>= 360 XP) mantém +1 no acerto e reduz desgaste de durabilidade (~30%).
 */
export function getWeaponProfessionAffinity(
  agent: Pick<Agent, 'profession' | 'mastery' | 'masteryXp'> &
    Partial<Pick<Agent, 'professionMastery' | 'guildClass'>>,
  weaponKind: WeaponKind
): WeaponProfessionAffinityResult {
  let bestXp = 0;
  let matched: Profession | 'Mago' | null = null;

  for (const [profKey, weapons] of Object.entries(PROFESSION_WEAPON_AFFINITY) as Array<
    [Exclude<Profession, 'Sobrevivente'>, readonly WeaponKind[]]
  >) {
    if (!weapons.includes(weaponKind)) continue;
    const xp = getEffectiveProfessionXpForAffinity(agent, profKey);
    if (xp > bestXp) {
      bestXp = xp;
      matched = profKey;
    }
  }

  // Fallback de ofício arcano: Mago da Guilda também pode ter afinidade com cajado a partir de Experiente/Mestre
  if (weaponKind === 'staff' && agent.guildClass === 'Mago') {
    const rankXp =
      agent.mastery === 'Mestre'
        ? AFFINITY_MESTRE_XP
        : agent.mastery === 'Experiente'
          ? AFFINITY_EXPERIENTE_XP
          : Math.max(0, agent.masteryXp ?? 0);
    if (rankXp > bestXp) {
      bestXp = rankXp;
      matched = 'Mago';
    }
  }

  const hasAttackBonus = bestXp >= AFFINITY_EXPERIENTE_XP;
  const hasDurabilityReduction = bestXp >= AFFINITY_MESTRE_XP;
  return {
    attackBonus: hasAttackBonus ? 1 : 0,
    hasAttackBonus,
    hasDurabilityReduction,
    matchedProfession: hasAttackBonus ? matched : null,
  };
}

/**
 * v0.40.7: Decaimento de XP exclusivo contra Slime comum (nunca contra Rei Slime nem contratos).
 * Nv. 1–2: 1.0× | Nv. 3: 0.5× | Nv. 4: 0.25× | Nv. 5+: 0× (estritamente 0 XP).
 */
export function getSlimeCombatXpMultiplier(agentLevel: number, species: MonsterSpecies): number {
  if (species !== 'slime') return 1;
  const lvl = Math.max(1, Math.floor(agentLevel || 1));
  if (lvl <= 2) return 1;
  if (lvl === 3) return 0.5;
  if (lvl === 4) return 0.25;
  return 0;
}

const masterWeaponWearCreditMap = new WeakMap<Agent, number>();

export function wearEquipmentDurability(
  agent: Agent,
  slot: 'weapon' | 'armor' | 'shield',
  wear = 2,
  world?: Pick<WorldState, 'rules'> & Partial<Pick<WorldState, 'time'>>,
  options?: { weaponKind?: WeaponKind }
): void {
  if (world && !getWorldRules(world).durabilityEnabled) return;
  const eq = agent.equipment;
  if (!eq || wear <= 0) return;
  const timeCtx = world?.time ? { time: world.time } : undefined;
  if (slot === 'weapon' && typeof eq.weaponDurability === 'number') {
    let effectiveWear = wear;
    const activeWeaponKind: WeaponKind | undefined =
      options?.weaponKind ??
      eq.weaponKind ??
      (agent.heldItem === 'bow' ||
      agent.heldItem === 'crossbow' ||
      agent.heldItem === 'greataxe' ||
      agent.heldItem === 'staff' ||
      agent.heldItem === 'sword' ||
      agent.heldItem === 'mace' ||
      agent.heldItem === 'dagger' ||
      agent.heldItem === 'spear'
        ? agent.heldItem
        : undefined);
    if (activeWeaponKind && getWeaponProfessionAffinity(agent, activeWeaponKind).hasDurabilityReduction) {
      const credit =
        (masterWeaponWearCreditMap.get(agent) ?? 0) + wear * MASTER_WEAPON_DURABILITY_SAVE_RATE;
      const savedPoints = Math.floor(credit + 1e-9);
      masterWeaponWearCreditMap.set(agent, Math.max(0, credit - savedPoints));
      effectiveWear = Math.max(0, wear - savedPoints);
      if (effectiveWear <= 0) return;
    }
    const prev = eq.weaponDurability;
    const next = Math.max(0, prev - effectiveWear);
    eq.weaponDurability = next;
    if (next > 0) {
      clearHeirloomBreakFlag(agent, 'weapon');
    } else if (prev > 0 && eq.weaponHeirloomFrom) {
      notifyHeirloomBroken(agent, 'weapon', eq.weaponHeirloomFrom, eq.weaponName, timeCtx);
    }
  } else if (slot === 'armor' && eq.armorTier !== 'none' && typeof eq.armorDurability === 'number') {
    const prev = eq.armorDurability;
    const next = Math.max(0, prev - wear);
    eq.armorDurability = next;
    if (next > 0) {
      clearHeirloomBreakFlag(agent, 'armor');
    } else if (prev > 0 && eq.armorHeirloomFrom) {
      notifyHeirloomBroken(agent, 'armor', eq.armorHeirloomFrom, eq.armorName, timeCtx);
    }
  } else if (slot === 'shield' && eq.hasShield && typeof eq.shieldDurability === 'number') {
    const prev = eq.shieldDurability;
    const next = Math.max(0, prev - wear);
    eq.shieldDurability = next;
    if (next > 0) {
      clearHeirloomBreakFlag(agent, 'shield');
    } else if (prev > 0 && eq.shieldHeirloomFrom) {
      notifyHeirloomBroken(agent, 'shield', eq.shieldHeirloomFrom, eq.shieldName, timeCtx);
    }
  }
}

export function computeAgentMaxHp(
  agent: Pick<Agent, 'stats' | 'level' | 'innateTraits' | 'lifeStage'> &
    Partial<Pick<Agent, 'equipment' | 'equipmentSlots' | 'race' | 'species'>>
): number {
  const vig = clampStat(agent.stats?.vig ?? 4);
  const lvl = Math.max(1, Math.min(MAX_AGENT_LEVEL, Math.round(agent.level ?? 1)));
  let raw = 12 + vig * 2 + (lvl - 1) * 4 + getRaceMaxHpBonus(agent);
  if (agent.innateTraits?.includes('Vigoroso')) raw += 4;
  if (agent.equipment) {
    if (isEquipmentSlotIntact(agent, 'armor')) {
      raw += agent.equipment.armorBonuses?.maxHpBonus ?? 0;
    }
    if (agent.equipment.hasShield && isEquipmentSlotIntact(agent, 'shield')) {
      raw += agent.equipment.shieldBonuses?.maxHpBonus ?? 0;
    }
  }
  raw += resolveIntactExplicitSetBonuses(agent).totals.maxHpBonus;
  if (agent.lifeStage === 'child') return Math.max(10, Math.round(raw * 0.72));
  if (agent.lifeStage === 'youth') return Math.max(12, Math.round(raw * 0.86));
  if (agent.lifeStage === 'elder') return Math.max(14, Math.round(raw * 0.88));
  return raw;
}

export function getAgentEquipmentDefense(
  agent: Pick<Agent, 'profession' | 'lifeStage'> &
    Partial<Pick<Agent, 'equipment' | 'heldItem' | 'species' | 'prophet'>>
): { armorBonus: number; shieldBonus: number } {
  const eq = agent.equipment;
  const armorIntact = isEquipmentSlotIntact(agent, 'armor');
  const rawArmorBonus = !armorIntact
    ? 0
    : eq?.armorTier === 'iron'
      ? 3
      : eq?.armorTier === 'stone'
        ? 2
        : eq?.armorTier === 'wood'
          ? 1
          : 0;
  const armorBonus = isSacredProphet(agent as Pick<Agent, 'species' | 'lifeStage' | 'prophet'>)
    ? Math.max(3, rawArmorBonus)
    : rawArmorBonus;

  const usesTwoHanded =
    isWeaponTwoHanded(eq?.weaponKind, eq?.weaponTwoHanded, eq?.weaponSpriteKey) ||
    agent.heldItem === 'bow' ||
    agent.heldItem === 'crossbow' ||
    agent.heldItem === 'greataxe';

  const isBuckler =
    eq?.shieldKind === 'buckler' || eq?.shieldSpriteKey === 'offhand_buckler';

  const shieldBonus =
    agent.lifeStage !== 'child' &&
    agent.lifeStage !== 'youth' &&
    Boolean(eq?.hasShield) &&
    isEquipmentSlotIntact(agent, 'shield') &&
    !usesTwoHanded
      ? isBuckler
        ? 1
        : 2
      : 0;

  return { armorBonus, shieldBonus };
}

export function computeAgentArmorClass(
  agent: Pick<Agent, 'stats' | 'profession' | 'lifeStage'> &
    Partial<
      Pick<
        Agent,
        'equipment' | 'equipmentSlots' | 'heldItem' | 'species' | 'level' | 'prophet' | 'inDungeonId'
      >
    >
): number {
  const agiMod = getStatModifier(agent.stats?.agi ?? 4);
  const { armorBonus, shieldBonus } = getAgentEquipmentDefense(agent);
  const baseAc = 10 + armorBonus + shieldBonus + agiMod;

  const eq = agent.equipment;
  const setBonuses = resolveIntactExplicitSetBonuses(agent).totals;
  const isProphet = isSacredProphet(agent as Pick<Agent, 'species' | 'lifeStage' | 'prophet'>);
  const shadowProphetAc = isProphet && agent.prophet?.aspect === 'shadow' ? 1 : 0;
  let rarityAcBonus = setBonuses.armorClassBonus + setBonuses.dodgeBonus + shadowProphetAc;
  if (eq && isEquipmentSlotIntact(agent, 'armor')) {
    rarityAcBonus += (eq.armorBonuses?.armorClassBonus ?? 0) + (eq.armorBonuses?.dodgeBonus ?? 0);
  }
  if (eq?.hasShield && isEquipmentSlotIntact(agent, 'shield')) {
    rarityAcBonus += eq.shieldBonuses?.armorClassBonus ?? 0;
  }
  const rawAc =
    rarityAcBonus <= 0
      ? baseAc
      : Math.min(Math.max(baseAc, PRICE_ANCHORS.humanArmorClassSoftCap), baseAc + rarityAcBonus);
  // Bandidos de nível baixo (Nv. 1–2) em couro nunca inflam para CA 17+
  if (agent.species === 'bandit' && (agent.level ?? 1) <= 2) {
    return Math.min(15, rawAc);
  }
  if (isProphet && !agent.inDungeonId) {
    return Math.min(PRICE_ANCHORS.humanArmorClassSoftCap, rawAc);
  }
  return rawAc;
}

export function syncAgentHealthPct(agent: Pick<Agent, 'hp' | 'maxHp' | 'needs'>): void {
  const maxHp = Math.max(1, agent.maxHp);
  agent.hp = Math.max(0, Math.min(maxHp, agent.hp));
  agent.needs.health = Math.max(0, Math.min(100, (agent.hp / maxHp) * 100));
}

export function syncAgentHpFromHealthPct(agent: Pick<Agent, 'hp' | 'maxHp' | 'needs'>): void {
  const maxHp = Math.max(1, agent.maxHp);
  const clampedPct = Math.max(0, Math.min(100, agent.needs.health));
  agent.needs.health = clampedPct;
  agent.hp = Math.max(0, Math.min(maxHp, (clampedPct / 100) * maxHp));
}

/**
 * Aplica variação de HP absoluto (combate) mantendo `needs.health` (%) sempre sincronizado.
 * Respeita qualquer mutação externa de `needs.health` feita antes do passo.
 */
export function applyAgentHpDelta(
  agent: Pick<Agent, 'hp' | 'maxHp' | 'needs'>,
  deltaHp: number,
  minHpFloor = 0
): number {
  const maxHp = Math.max(1, agent.maxHp);
  const expectedHp = (Math.max(0, Math.min(100, agent.needs.health)) / 100) * maxHp;
  if (Math.abs(agent.hp - expectedHp) > 0.6) {
    agent.hp = expectedHp;
  }
  const prevHp = agent.hp;
  agent.hp = Math.max(minHpFloor, Math.min(maxHp, agent.hp + deltaHp));
  syncAgentHealthPct(agent);
  return agent.hp - prevHp;
}

export const POTION_TRIGGER_HP_RATIO = 0.45;
export const POTION_HEAL_HP_RATIO = 0.35;
export const POTION_SURFACE_COOLDOWN_SEC = 12;
export const POTION_ACTION_COOLDOWN_SEC = 1.4;

/**
 * Tenta consumir automaticamente 1 poção de cura portátil (`bag.potions`) em combate:
 * - Gatilho: `alive`, consciente e `hp <= maxHp * 0.45`.
 * - Restaura `~35% maxHp` (clamp em `maxHp`), consome a ação (`combatCooldown = 1.4s`).
 * - Superfície: respeita cooldown de `12s` (`potionCooldownSec`).
 * - Masmorra: passa `ignoreSurfaceCooldown: true` e controla `máx. 1/sala` externamente.
 */
export function tryConsumeHealingPotion(
  agent: Agent,
  options?: { ignoreSurfaceCooldown?: boolean }
): { used: boolean; healed: number; remaining: number } {
  const potions = Math.max(0, Math.floor(agent.bag?.potions ?? 0));
  if (!agent.alive || agent.unconscious || potions <= 0 || !agent.bag) {
    return { used: false, healed: 0, remaining: potions };
  }
  const maxHp = Math.max(1, agent.maxHp);
  if (agent.hp > maxHp * POTION_TRIGGER_HP_RATIO) {
    return { used: false, healed: 0, remaining: potions };
  }
  if (!options?.ignoreSurfaceCooldown && (agent.potionCooldownSec ?? 0) > 0) {
    return { used: false, healed: 0, remaining: potions };
  }

  const healAmt = Math.max(1, Math.round(maxHp * POTION_HEAL_HP_RATIO));
  const healed = applyAgentHpDelta(agent, healAmt);
  if (healed <= 0) {
    return { used: false, healed: 0, remaining: potions };
  }

  agent.bag.potions = Math.max(0, potions - 1);
  agent.combatCooldown = POTION_ACTION_COOLDOWN_SEC;
  if (!options?.ignoreSurfaceCooldown) {
    agent.potionCooldownSec = POTION_SURFACE_COOLDOWN_SEC;
  }
  return { used: true, healed: Math.round(healed), remaining: agent.bag.potions };
}

/**
 * Aplica cura válida e, se o agente estiver inconsciente e ficar com HP > 0,
 * encerra o estado de inconsciência e limpa os Death Saves de forma unificada.
 */
export function reviveOrHealAgent(
  agent: Agent,
  deltaHp: number,
  options?: {
    reviveAction?: Agent['action'];
    reviveActionLabel?: string;
  }
): { healed: number; wokeFromUnconscious: boolean } {
  if (!agent.alive || deltaHp <= 0) {
    return { healed: 0, wokeFromUnconscious: false };
  }
  const wasUnconscious = Boolean(agent.unconscious);
  const healed = applyAgentHpDelta(agent, deltaHp);
  if (wasUnconscious && agent.hp > 0) {
    agent.unconscious = false;
    agent.unconsciousTimer = 0;
    agent.deathSaves = null;
    agent.downedByLabel = null;
    agent.downedByAgentId = null;
    agent.lastAttackerId = null;
    if (agent.action === 'unconscious') {
      agent.action = options?.reviveAction ?? 'wandering';
      agent.actionLabel = options?.reviveActionLabel ?? 'Recobrando forças';
    }
    return { healed, wokeFromUnconscious: true };
  }
  if (!wasUnconscious && !agent.captiveInStructureId && agent.hp >= agent.maxHp * 0.9) {
    agent.lastAttackerId = null;
  }
  return { healed, wokeFromUnconscious: false };
}

/**
 * Predicado único (v0.37.2) que identifica se um agente está comprometido com uma máquina
 * de estado exclusiva (expedição da Guilda, missão diplomática, duelo de vingança, masmorra,
 * cativeiro, inconsciência ou oração sagrada) e não pode ser recrutado/interceptado por outra.
 */
export function isAgentBusyInExclusiveMission(agent: Agent): boolean {
  return Boolean(
    agent.partyId ||
      agent.diplomaticMission ||
      agent.vendettaMission ||
      agent.inDungeonId ||
      agent.captiveInStructureId ||
      agent.unconscious ||
      agent.action === 'praying'
  );
}

/**
 * Guarda transitória (0 bytes no save) indicando que `stepWorld` já está decrementando
 * `combatCooldown` e `potionCooldownSec` centralmente 1× em `updateAgent`, evitando
 * duplo decremento nos subsistemas enquanto preserva compatibilidade com testes unitários isolados.
 */
const cooldownManagedWorlds = new WeakSet<WorldState>();

export function beginWorldCooldownTick(world: WorldState): void {
  cooldownManagedWorlds.add(world);
}

export function endWorldCooldownTick(world: WorldState): void {
  cooldownManagedWorlds.delete(world);
}

export function isWorldCooldownTickManaged(world: WorldState): boolean {
  return cooldownManagedWorlds.has(world);
}

function getTraitStatDeltas(
  personality: BasePersonality,
  innateTraits: InnateTrait[],
  lifeStage: LifeStage
): AgentStats {
  const delta: AgentStats = { vig: 0, agi: 0, ast: 0, cor: 0 };

  switch (personality) {
    case 'Corajoso':
      delta.vig += 1;
      delta.cor += 2;
      break;
    case 'Cauteloso':
      delta.agi += 1;
      delta.ast += 1;
      break;
    case 'Curioso':
      delta.ast += 2;
      delta.agi += 1;
      break;
    case 'Sociável':
      delta.cor += 2;
      delta.ast += 1;
      break;
    case 'Ambicioso':
      delta.cor += 1;
      delta.vig += 1;
      break;
    case 'Pacífico':
      delta.ast += 1;
      delta.cor += 1;
      break;
  }

  for (const trait of innateTraits) {
    switch (trait) {
      case 'Vigoroso':
        delta.vig += 2;
        break;
      case 'Trabalhador':
        delta.vig += 1;
        break;
      case 'Preguiçoso':
        delta.vig -= 1;
        break;
      case 'Generoso':
        delta.cor += 1;
        break;
      case 'Ganancioso':
        delta.ast += 1;
        break;
      case 'Afinidade Mágica':
        delta.ast += 1;
        delta.cor += 1;
        break;
    }
  }

  if (lifeStage === 'child') {
    delta.vig -= 1;
    delta.cor -= 1;
  } else if (lifeStage === 'youth') {
    delta.cor -= 1;
  } else if (lifeStage === 'elder') {
    delta.vig -= 1;
    delta.ast += 1;
  }

  return delta;
}

/**
 * Gera atributos individuais (1–10) coerentes com Personalidade Base, Traços Inatos e estágio de vida.
 */
export function rollAgentStats(
  personality: BasePersonality,
  innateTraits: InnateTrait[],
  lifeStage: LifeStage,
  rng: () => number,
  race: CivilizedRace = 'human'
): AgentStats {
  const delta = getTraitStatDeltas(personality, innateTraits, lifeStage);
  const rollBase = () => 3 + Math.floor(rng() * 3); // 3..5

  return applyRacialStatBonuses(
    {
      vig: clampStat(rollBase() + delta.vig),
      agi: clampStat(rollBase() + delta.agi),
      ast: clampStat(rollBase() + delta.ast),
      cor: clampStat(rollBase() + delta.cor),
    },
    race
  );
}

/**
 * Herança genética de atributos (40% pai / 40% mãe / 20% variação inédita) com ajuste de traços.
 */
export function inheritAgentStats(
  father: Pick<Agent, 'stats' | 'race' | 'species'> | undefined,
  mother: Pick<Agent, 'stats' | 'race' | 'species'> | undefined,
  personality: BasePersonality,
  innateTraits: InnateTrait[],
  lifeStage: LifeStage,
  rng: () => number,
  race: CivilizedRace = 'human'
): AgentStats {
  if (!father?.stats || !mother?.stats) {
    return rollAgentStats(personality, innateTraits, lifeStage, rng, race);
  }

  const pickGene = (fv: number, mv: number): number => {
    const roll = rng();
    const jitter = rng() < 0.28 ? -1 : rng() > 0.72 ? 1 : 0;
    if (roll < 0.4) return fv + jitter;
    if (roll < 0.8) return mv + jitter;
    return 3 + Math.floor(rng() * 4);
  };

  // Remove o bônus racial dos pais antes da mistura genética para não acumular +2 por geração
  const fBase = removeRacialStatBonuses(father.stats, getAgentRace(father));
  const mBase = removeRacialStatBonuses(mother.stats, getAgentRace(mother));
  const delta = getTraitStatDeltas(personality, innateTraits, lifeStage);
  return applyRacialStatBonuses(
    {
      vig: clampStat(pickGene(fBase.vig, mBase.vig) + Math.round(delta.vig * 0.5)),
      agi: clampStat(pickGene(fBase.agi, mBase.agi) + Math.round(delta.agi * 0.5)),
      ast: clampStat(pickGene(fBase.ast, mBase.ast) + Math.round(delta.ast * 0.5)),
      cor: clampStat(pickGene(fBase.cor, mBase.cor) + Math.round(delta.cor * 0.5)),
    },
    race
  );
}

export function hydrateLegacyAgentCombatFields(agent: Agent): AgentStats {
  let hash = 0;
  for (let i = 0; i < agent.id.length; i++) {
    hash = ((hash << 5) - hash + agent.id.charCodeAt(i)) | 0;
  }
  const pseudo = (offset: number) => {
    const x = Math.sin((hash + offset) * 12.9898) * 43758.5453;
    return x - Math.floor(x);
  };

  const delta = getTraitStatDeltas(
    agent.personality ?? 'Curioso',
    agent.innateTraits ?? [],
    agent.lifeStage ?? 'adult'
  );
  const stats: AgentStats = {
    vig: clampStat(3 + Math.floor(pseudo(1) * 3) + delta.vig),
    agi: clampStat(3 + Math.floor(pseudo(2) * 3) + delta.agi),
    ast: clampStat(3 + Math.floor(pseudo(3) * 3) + delta.ast),
    cor: clampStat(3 + Math.floor(pseudo(4) * 3) + delta.cor),
  };
  return applyRacialStatBonuses(stats, getAgentRace(agent));
}

/**
 * Concede XP individual e promove Nível (1–10) com ganho orgânico de HP e atributo-chave.
 */
export function grantCharacterXp(
  agent: Agent,
  amount: number,
  world: WorldState,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): boolean {
  if (!agent.alive || amount <= 0 || agent.level >= MAX_AGENT_LEVEL) return false;

  const astBonus = 1 + getStatModifier(agent.stats.ast) * 0.05;
  const inspirationMult =
    agent.inspiration?.kind === 'xp_surge' && world.time.totalDays <= agent.inspiration.expiresDay
      ? 1.5
      : 1.0;
  const raceXpMult = getRaceXpMultiplier(agent);
  agent.xp += Math.max(1, Math.round(amount * astBonus * inspirationMult * raceXpMult));

  let leveledUp = false;
  while (agent.level < MAX_AGENT_LEVEL && agent.xp >= getXpForNextLevel(agent.level)) {
    agent.xp -= getXpForNextLevel(agent.level);
    agent.level += 1;
    leveledUp = true;

    // Crescimento coerente de atributo por profissão e nível
    const boostOrder: Array<keyof AgentStats> =
      agent.profession === 'Caçador'
        ? ['agi', 'vig', 'cor', 'ast']
        : agent.profession === 'Curandeiro'
          ? ['ast', 'cor', 'agi', 'vig']
          : agent.profession === 'Construtor'
            ? ['vig', 'cor', 'ast', 'agi']
            : agent.profession === 'Pescador'
              ? ['agi', 'ast', 'cor', 'vig']
              : ['vig', 'ast', 'cor', 'agi'];

    const picked =
      boostOrder.find((k, idx) => (agent.level + idx) % 2 === 0 && agent.stats[k] < MAX_STAT) ??
      boostOrder.find((k) => agent.stats[k] < MAX_STAT);
    if (picked) {
      agent.stats[picked] = clampStat(agent.stats[picked] + 1);
    }

    const oldMax = agent.maxHp;
    agent.maxHp = computeAgentMaxHp(agent);
    const hpGain = Math.max(2, agent.maxHp - oldMax);
    applyAgentHpDelta(agent, hpGain);

    withBackstageCause(
      'social',
      'agent_level_up',
      {
        actorId: agent.id,
        villageId: agent.villageId,
        time: world.time,
        summary: `${agent.name} alcançou o Nível ${agent.level}`,
        data: { level: agent.level, species: agent.species },
      },
      () => {
        addDiaryEntry(
          agent,
          world.time,
          `Alcançou o Nível ${agent.level} após suas vivências no vale.`,
          'milestone'
        );
        notifyProtagonistEvent(
          world,
          agent,
          'milestone',
          `${agent.name} alcançou o Nível ${agent.level}!`
        );
        pushVisualEffectCue(world, {
          kind: 'mastery_glow',
          x: agent.x,
          y: agent.y - 28,
        });
        if (emitEvent && agent.level >= 3) {
          const homeVillage =
            world.villages.find((v) => v.id === agent.villageId) ?? world.villages[0];
          emitEvent(
            'settlement',
            `${agent.name} alcançou o Nível ${agent.level} em ${homeVillage?.name ?? 'a aldeia'}.`,
            { agentId: agent.id, x: agent.x, y: agent.y }
          );
        }
      }
    );
  }

  return leveledUp;
}

export const UNCONSCIOUS_BASE_SECONDS = 9.5; // ~1.5h simuladas (150s = 24h)

export function isAgentHoldingSunblade(agent: Partial<Pick<Agent, 'equipment'>>): boolean {
  const eq = agent.equipment;
  if (!eq) return false;
  return (
    eq.weaponSpriteKey === 'weapon_sunblade' ||
    eq.weaponName === 'Lâmina Solar'
  );
}

export function isMassiveBossLethalHit(
  agent: Pick<Agent, 'maxHp'>,
  damage: number,
  isBoss: boolean
): boolean {
  return isBoss && damage >= Math.max(12, agent.maxHp * 0.85);
}

/**
 * Concede XP de Toughness (Kenshi) ao sobreviver a quedas/combates críticos.
 * Aumenta VIG ou COR ao atingir o limiar e pode despertar Cicatrizado/Veterano.
 */
export function grantToughnessAndSurvivalTraits(
  agent: Agent,
  world: WorldState,
  rng: () => number,
  xpGain = 35
): boolean {
  if (!agent.alive || agent.species !== 'human') return false;
  agent.toughnessXp = (agent.toughnessXp ?? 0) + xpGain;
  let improved = false;
  if (agent.toughnessXp >= 70) {
    agent.toughnessXp -= 70;
    if (agent.stats.vig < MAX_STAT || agent.stats.cor < MAX_STAT) {
      const targetStat: 'vig' | 'cor' =
        agent.stats.vig <= agent.stats.cor && agent.stats.vig < MAX_STAT ? 'vig' : 'cor';
      if (agent.stats[targetStat] < MAX_STAT) {
        agent.stats[targetStat] = clampStat(agent.stats[targetStat] + 1);
        const prevMax = agent.maxHp;
        agent.maxHp = computeAgentMaxHp(agent);
        if (agent.maxHp > prevMax) {
          applyAgentHpDelta(agent, agent.maxHp - prevMax);
        }
        improved = true;
        pushCombatTextCue(world, {
          x: agent.x,
          y: agent.y - 42,
          text: `+1 ${targetStat.toUpperCase()}`,
          outcome: 'heal',
          targetAgentId: agent.id,
        });
      }
    }
  }

  if (rng() < 0.35) {
    addAcquiredTrait(agent, 'Cicatrizado');
  } else if (agent.level >= 2 && rng() < 0.2) {
    addAcquiredTrait(agent, 'Veterano');
  }
  return improved;
}

/**
 * Coloca um agente humano no estado Inconsciente (Kenshi) com Death Saves D&D 5e (0/3).
 */
export function enterUnconsciousState(
  agent: Agent,
  world: WorldState,
  attackerLabel = 'um golpe severo',
  durationSeconds = UNCONSCIOUS_BASE_SECONDS,
  attackerAgentId?: string | null
): void {
  if (!agent.alive || agent.species !== 'human' || agent.unconscious) return;
  agent.hp = 0;
  syncAgentHealthPct(agent);
  agent.unconscious = true;
  agent.unconsciousTimer = durationSeconds;
  agent.downedByLabel = attackerLabel;
  agent.downedByAgentId = attackerAgentId ?? null;
  agent.lastAttackerId = attackerAgentId ?? null;
  agent.isInsideHouse = false;
  agent.action = 'unconscious';
  agent.actionLabel = 'Inconsciente';
  agent.vx = 0;
  agent.vy = 0;
  agent.targetPos = null;
  agent.targetId = null;
  agent.speech = null;
  agent.pendingReply = null;
  agent.deathSaves = {
    successes: 0,
    failures: 0,
    stable: false,
    rollTimer: 2.2,
  };

  withBackstageCause(
    'combat',
    'agent_unconscious',
    {
      actorId: agent.id,
      targetId: attackerAgentId ?? undefined,
      villageId: agent.villageId,
      summary: `${agent.name} caiu inconsciente (${attackerLabel})`,
      data: { attackerLabel, durationSeconds },
      time: world.time,
    },
    () => {
      pushCombatTextCue(world, {
        x: agent.x,
        y: agent.y - 38,
        text: 'Inconsciente!',
        outcome: 'crit',
        targetAgentId: agent.id,
      });
      notifyProtagonistEvent(
        world,
        agent,
        'danger',
        `${agent.name} caiu inconsciente após enfrentar ${attackerLabel}!`
      );
    }
  );
}

/**
 * Recupera um agente do estado Inconsciente (por estabilização, aliado de party ou Curandeiro).
 */
export function recoverFromUnconscious(
  agent: Agent,
  world: WorldState,
  rng: () => number,
  rescuerName?: string
): void {
  if (!agent.alive || !agent.unconscious) return;
  agent.unconscious = false;
  agent.unconsciousTimer = 0;
  agent.deathSaves = null;
  agent.downedByLabel = null;
  agent.downedByAgentId = null;
  agent.action = 'wandering';
  agent.actionLabel = rescuerName ? `Socorrido por ${rescuerName}` : 'Recobrando forças';
  const healHp = Math.max(2, Math.round(agent.maxHp * 0.24));
  agent.hp = 0;
  applyAgentHpDelta(agent, healHp);
  withBackstageCause(
    'combat',
    'agent_recovered_unconscious',
    {
      actorId: agent.id,
      villageId: agent.villageId,
      summary: rescuerName
        ? `${agent.name} socorrido por ${rescuerName}`
        : `${agent.name} despertou da inconsciência`,
      data: { rescuerName: rescuerName ?? null, healHp },
      time: world.time,
    },
    () => {
      grantToughnessAndSurvivalTraits(agent, world, rng, rescuerName ? 40 : 35);

      addDiaryEntry(
        agent,
        world.time,
        rescuerName
          ? `Foi resgatado inconsciente por ${rescuerName} e resistiu à morte.`
          : `Despertou após ficar inconsciente à beira da morte.`,
        'milestone'
      );
    }
  );
  pushCombatTextCue(world, {
    x: agent.x,
    y: agent.y - 34,
    text: `+${healHp} HP`,
    outcome: 'heal',
    targetAgentId: agent.id,
  });
}

/**
 * D&D 5e: golpe direto em criatura já Inconsciente aplica 1 falha de Death Save (2 se crítico).
 * Retorna `true` se atingiu 3 falhas e morreu de fato.
 */
export function applyHitToUnconsciousAgent(
  agent: Agent,
  isCrit: boolean,
  world: WorldState
): boolean {
  if (!agent.alive || !agent.unconscious) return false;
  if (!agent.deathSaves) {
    agent.deathSaves = { successes: 0, failures: 0, stable: false, rollTimer: 2.2 };
  }
  // Golpe direto desfaz estabilização para que o agente volte a rolar salvaguardas se sobreviver
  if (agent.deathSaves.stable) {
    agent.deathSaves.stable = false;
    if (agent.deathSaves.successes >= 3) {
      agent.deathSaves.successes = 0;
    }
  }
  agent.deathSaves.failures = Math.min(3, agent.deathSaves.failures + (isCrit ? 2 : 1));
  pushCombatTextCue(world, {
    x: agent.x,
    y: agent.y - 40,
    text: isCrit ? '✗✗' : '✗',
    outcome: 'crit',
    targetAgentId: agent.id,
  });
  return agent.deathSaves.failures >= 3;
}

/**
 * Avança Death Saves silenciosos e o timer de Inconsciente.
 * Retorna `'none' | 'stabilized' | 'woke' | 'died'`.
 */
export function stepUnconsciousAgent(
  agent: Agent,
  simDt: number,
  world: WorldState,
  rng: () => number
): 'none' | 'stabilized' | 'woke' | 'died' {
  if (!agent.alive || !agent.unconscious) return 'none';
  if (!agent.deathSaves) {
    agent.deathSaves = { successes: 0, failures: 0, stable: false, rollTimer: 2.2 };
  }

  agent.vx = 0;
  agent.vy = 0;
  agent.action = 'unconscious';
  agent.actionLabel = agent.deathSaves.stable ? 'Estabilizado (Inconsciente)' : 'Inconsciente';
  agent.unconsciousTimer = Math.max(0, (agent.unconsciousTimer ?? UNCONSCIOUS_BASE_SECONDS) - simDt);

  if (!agent.deathSaves.stable) {
    agent.deathSaves.rollTimer -= simDt;
    if (agent.deathSaves.rollTimer <= 0) {
      agent.deathSaves.rollTimer = 2.2;
      const roll = rollD20(rng);
      if (roll === 20) {
        recoverFromUnconscious(agent, world, rng);
        return 'woke';
      }
      if (roll === 1) {
        agent.deathSaves.failures = Math.min(3, agent.deathSaves.failures + 2);
      } else if (roll >= 10) {
        agent.deathSaves.successes = Math.min(3, agent.deathSaves.successes + 1);
      } else {
        agent.deathSaves.failures = Math.min(3, agent.deathSaves.failures + 1);
      }

      if (agent.deathSaves.failures >= 3) {
        return 'died';
      }
      if (agent.deathSaves.successes >= 3) {
        agent.deathSaves.stable = true;
        return 'stabilized';
      }
    }
  }

  if (agent.unconsciousTimer <= 0) {
    if (agent.deathSaves.stable || agent.deathSaves.successes >= agent.deathSaves.failures) {
      recoverFromUnconscious(agent, world, rng);
      return 'woke';
    }
    return 'died';
  }

  return 'none';
}

export { UNIQUE_SUNBLADE_ID };

export function getHunterWeapon(
  agent: Pick<Agent, 'profession' | 'mastery' | 'stats' | 'lifeStage'> &
    Partial<Pick<Agent, 'equipment'>>
): WeaponKind {
  if (agent.lifeStage === 'child' || agent.lifeStage === 'youth') return 'spear';
  const eqWeapon = agent.equipment?.weaponKind;
  if (eqWeapon === 'crossbow') return 'crossbow';
  const agi = agent.stats?.agi ?? 4;
  if (
    agent.profession === 'Caçador' &&
    (eqWeapon === 'bow' ||
      agent.mastery === 'Experiente' ||
      agent.mastery === 'Mestre' ||
      agi >= 6)
  ) {
    return 'bow';
  }
  if (eqWeapon && eqWeapon !== 'bow') {
    return eqWeapon;
  }
  return 'spear';
}

export const ANIMAL_AIRBORNE_MELEE_IMMUNE_ALTITUDE = 8;

export function isFlightCapableBirdSpecies(species: AnimalSpecies): boolean {
  return species === 'duck' || species === 'pheasant';
}

export function isAnimalAirborne(animal: Pick<Animal, 'altitude'>): boolean {
  return (animal.altitude ?? 0) > ANIMAL_AIRBORNE_MELEE_IMMUNE_ALTITUDE;
}

export function getAnimalCombatProfile(species: AnimalSpecies): {
  armorClass: number;
  attackBonus: number;
  damageDie: number;
  damageBonus: number;
  cooldown: number;
} {
  switch (species) {
    case 'rabbit':
    case 'duck':
    case 'pheasant':
      return { armorClass: 10, attackBonus: 0, damageDie: 1, damageBonus: 0, cooldown: 2.0 };
    case 'goat':
      return { armorClass: 11, attackBonus: 2, damageDie: 4, damageBonus: 0, cooldown: 1.65 };
    case 'deer':
      return { armorClass: 11, attackBonus: 2, damageDie: 4, damageBonus: 0, cooldown: 1.65 };
    case 'elk':
      return { armorClass: 11, attackBonus: 3, damageDie: 6, damageBonus: 1, cooldown: 1.65 };
    case 'bear':
      return { armorClass: 12, attackBonus: 4, damageDie: 6, damageBonus: 2, cooldown: 1.75 };
    case 'boar':
    default:
      return { armorClass: 11, attackBonus: 3, damageDie: 4, damageBonus: 1, cooldown: 1.55 };
  }
}

export function rollD20(rng: () => number): number {
  return 1 + Math.floor(rng() * 20);
}

export function rollDie(sides: number, rng: () => number): number {
  return 1 + Math.floor(rng() * Math.max(1, sides));
}

export type RollAdvantageMode = 'normal' | 'advantage' | 'disadvantage';

export interface AttackResolution {
  d20: number;
  total: number;
  outcome: Exclude<CombatOutcomeKind, 'heal'>;
  damage: number;
  advantageUsed?: RollAdvantageMode;
}

/**
 * Resolução D&D 5e enxuta:
 * - Suporta Vantagem (`2d20` maior) e Desvantagem (`2d20` menor)
 * - `20` natural = crítico automático (dobra o dado de dano)
 * - `1` natural = falha crítica (erro automático)
 * - `total >= targetAc` = acerto (`damageDie + damageBonus`)
 * - `total < targetAc` = diferencia `'block'` (armadura/escudo segurou), `'dodge'` (AGI segurou) ou `'miss'`
 */
export function resolveAttackRoll(
  params: {
    attackBonus: number;
    damageDie: number;
    damageBonus: number;
    targetAc: number;
    targetArmorAndShield?: number;
    targetAgiMod?: number;
    advantage?: RollAdvantageMode;
    /** Limiar mínimo do d20 para crítico (padrão 20; Machado de Batalha 18/19) */
    critMinRoll?: number;
  },
  rng: () => number
): AttackResolution {
  const mode: RollAdvantageMode = params.advantage ?? 'normal';
  const r1 = rollD20(rng);
  const d20 =
    mode === 'advantage'
      ? Math.max(r1, rollD20(rng))
      : mode === 'disadvantage'
        ? Math.min(r1, rollD20(rng))
        : r1;
  const total = d20 + params.attackBonus;

  if (d20 === 1) {
    return { d20, total, outcome: 'miss', damage: 0, advantageUsed: mode };
  }

  const critMin = Math.max(17, Math.min(20, params.critMinRoll ?? 20));
  if (d20 >= critMin) {
    const rawDmg =
      rollDie(params.damageDie, rng) +
      rollDie(params.damageDie, rng) +
      params.damageBonus;
    return { d20, total, outcome: 'crit', damage: Math.max(1, rawDmg), advantageUsed: mode };
  }

  if (total >= params.targetAc) {
    const rawDmg = rollDie(params.damageDie, rng) + params.damageBonus;
    return { d20, total, outcome: 'hit', damage: Math.max(1, rawDmg), advantageUsed: mode };
  }

  const armorAndShield = params.targetArmorAndShield ?? 0;
  const agiMod = params.targetAgiMod ?? 0;
  const baseAc = 10;

  if (armorAndShield > 0 && total >= baseAc + agiMod) {
    return { d20, total, outcome: 'block', damage: 0, advantageUsed: mode };
  }
  if (total >= baseAc) {
    return { d20, total, outcome: 'dodge', damage: 0, advantageUsed: mode };
  }
  return { d20, total, outcome: 'miss', damage: 0, advantageUsed: mode };
}

export function pushVisualEffectCue(
  world: WorldState,
  cue: VisualEffectCue
): void {
  world.pendingEffects.push(cue);
  if (world.pendingEffects.length > 60) {
    world.pendingEffects.splice(0, world.pendingEffects.length - 60);
  }
}

export function pushCombatTextCue(
  world: WorldState,
  cue: Omit<CombatTextCue, 'id'>
): void {
  world.pendingCombatTexts.push({
    id: world.nextId++,
    ...cue,
  });
  if (world.pendingCombatTexts.length > 24) {
    world.pendingCombatTexts.splice(0, world.pendingCombatTexts.length - 24);
  }
}

export const SURFACE_VFX_MAX_QUEUE = 48;

export function pushSurfaceCombatVfxCue(
  world: WorldState,
  cue: SurfaceCombatVfxCue
): void {
  if (!world.pendingSurfaceVfx) {
    world.pendingSurfaceVfx = [];
  }
  world.pendingSurfaceVfx.push(cue);
  if (world.pendingSurfaceVfx.length > SURFACE_VFX_MAX_QUEUE) {
    world.pendingSurfaceVfx.splice(0, world.pendingSurfaceVfx.length - SURFACE_VFX_MAX_QUEUE);
  }
}

export function resolveWeaponVfxKind(
  weapon: WeaponKind | undefined,
  isRanged = false,
  isMagic = false
): SurfaceCombatVfxKind {
  if (isMagic || weapon === 'staff') return 'magic_cast';
  if (isRanged || weapon === 'bow' || weapon === 'crossbow' || weapon === 'spear' || weapon === 'dagger') {
    return 'pierce_thrust';
  }
  if (weapon === 'greataxe' || weapon === 'mace') {
    return 'heavy_impact';
  }
  return 'slash';
}

export interface GuildSkillSurfaceVfxSpec {
  kind: SurfaceCombatVfxKind;
  label: string;
  color: string;
  element?: SurfaceCombatVfxCue['element'];
}

export function resolveGuildSkillSurfaceVfx(
  skill: GuildClass | null | undefined
): GuildSkillSurfaceVfxSpec | null {
  switch (skill) {
    case 'Cavaleiro':
      return { kind: 'shield_bash', label: 'Golpe de Escudo', color: '#60A5FA' };
    case 'Arqueiro':
      return { kind: 'precise_shot', label: 'Tiro Preciso', color: '#FBBF24' };
    case 'Mago':
      return { kind: 'arcane_bolt', label: 'Raio Arcano', color: '#A855F7', element: 'arcane' };
    case 'Ladrão':
      return { kind: 'backstab', label: 'Ataque Furtivo', color: '#F43F5E' };
    case 'Paladino':
      return { kind: 'holy_smite', label: 'Golpe Sagrado', color: '#FCD34D', element: 'holy' };
    case 'Clérigo':
      return { kind: 'holy_heal', label: 'Prece de Cura', color: '#FDE68A', element: 'holy' };
    default:
      return null;
  }
}

// =========================================================================
// Estado transitório de combate tático (0 bytes no save — WeakMap em runtime)
// =========================================================================
const rangedMovePauseMap = new WeakMap<object, number>();
const warriorChargeCooldownMap = new WeakMap<object, number>();
const archerStanceMemoryMap = new WeakMap<object, 'bow' | 'dagger'>();

export function triggerRangedShotMovePause(
  entity: object,
  durationSec = RANGED_SHOT_MOVE_PAUSE_SEC
): void {
  if (durationSec <= 0) return;
  const cur = rangedMovePauseMap.get(entity) ?? 0;
  rangedMovePauseMap.set(entity, Math.max(cur, durationSec));
}

export function getRangedShotMovePauseRemaining(entity: object): number {
  return rangedMovePauseMap.get(entity) ?? 0;
}

export function tickRangedShotMovePause(entity: object, dt: number): number {
  const cur = rangedMovePauseMap.get(entity) ?? 0;
  if (cur <= 0 || dt <= 0) return cur;
  const next = cur - dt;
  if (next <= 0) {
    rangedMovePauseMap.delete(entity);
    return 0;
  }
  rangedMovePauseMap.set(entity, next);
  return next;
}

export function getWarriorChargeCooldownRemaining(entity: object): number {
  return warriorChargeCooldownMap.get(entity) ?? 0;
}

export function tickWarriorChargeCooldown(entity: object, dt: number): number {
  const cur = warriorChargeCooldownMap.get(entity) ?? 0;
  if (cur <= 0 || dt <= 0) return cur;
  const next = cur - dt;
  if (next <= 0) {
    warriorChargeCooldownMap.delete(entity);
    return 0;
  }
  warriorChargeCooldownMap.set(entity, next);
  return next;
}

export function getArcherStanceMemory(entity: object): 'bow' | 'dagger' {
  return archerStanceMemoryMap.get(entity) ?? 'bow';
}

export function resetCombatTransientState(entity: object): void {
  rangedMovePauseMap.delete(entity);
  warriorChargeCooldownMap.delete(entity);
  archerStanceMemoryMap.delete(entity);
}

function isAgentHostileToAttacker(attacker: Agent, other: Agent): boolean {
  if (
    other.id === attacker.id ||
    !other.alive ||
    other.unconscious ||
    other.isInsideHouse ||
    other.captiveInStructureId ||
    other.action === 'captive' ||
    Boolean(other.inDungeonId) !== Boolean(attacker.inDungeonId)
  ) {
    return false;
  }
  const inActiveVendettaDuel =
    (attacker.vendettaMission?.phase === 'dueling' &&
      attacker.vendettaMission.targetAgentId === other.id) ||
    (other.vendettaMission?.phase === 'dueling' &&
      other.vendettaMission.targetAgentId === attacker.id);
  if (inActiveVendettaDuel) {
    return true;
  }
  if (attacker.species === 'goblin') {
    return other.species === 'human' || other.species === 'bandit';
  }
  if (attacker.species === 'bandit') {
    return other.species === 'human' || other.species === 'goblin';
  }
  // Humano
  if (other.species === 'goblin') return true;
  if (other.species === 'bandit') {
    return (
      other.banditState === 'fighting' ||
      other.banditState === 'extorting' ||
      other.action === 'raiding'
    );
  }
  if (
    other.species === 'human' &&
    attacker.villageId &&
    other.villageId &&
    attacker.villageId !== other.villageId
  ) {
    const otherRaidingMe =
      other.diplomaticMission?.kind === 'war_raid' &&
      other.diplomaticMission.targetVillageId === attacker.villageId;
    const meRaidingOther =
      attacker.diplomaticMission?.kind === 'war_raid' &&
      attacker.diplomaticMission.targetVillageId === other.villageId;
    return otherRaidingMe || meRaidingOther;
  }
  return false;
}

function isEntityActiveHostileToAttacker(
  attacker: Agent,
  candidate: Agent | Monster | Animal
): boolean {
  if ('alive' in candidate) {
    return isAgentHostileToAttacker(attacker, candidate as Agent);
  }
  if ('maxHealth' in candidate) {
    const an = candidate as Animal;
    if (attacker.inDungeonId || attacker.species !== 'human') return false;
    return an.state === 'fighting' && an.health > 0;
  }
  const m = candidate as Monster;
  if (Boolean(m.dungeonId) !== Boolean(attacker.inDungeonId)) return false;
  if (m.state === 'dead' || m.hp <= 0) return false;
  return attacker.species === 'human' || m.aggroTargetId === attacker.id || m.state === 'fighting';
}

export function findNearestActiveHostileDist(
  attacker: Agent,
  world: WorldState,
  includeTarget?: Agent | Monster | Animal | null
): number {
  let best = Infinity;
  if (includeTarget && isEntityActiveHostileToAttacker(attacker, includeTarget)) {
    const d = Math.hypot(includeTarget.x - attacker.x, includeTarget.y - attacker.y);
    if (d < best) best = d;
  }
  for (let i = 0; i < world.agents.length; i++) {
    const other = world.agents[i];
    if (!isAgentHostileToAttacker(attacker, other)) continue;
    const d = Math.hypot(other.x - attacker.x, other.y - attacker.y);
    if (d < best) best = d;
  }
  if (!attacker.inDungeonId && world.monsters) {
    for (let i = 0; i < world.monsters.length; i++) {
      const m = world.monsters[i];
      if (m.dungeonId || m.state === 'dead' || m.hp <= 0) continue;
      if (attacker.species === 'human' || m.aggroTargetId === attacker.id || m.state === 'fighting') {
        const d = Math.hypot(m.x - attacker.x, m.y - attacker.y);
        if (d < best) best = d;
      }
    }
  }
  if (!attacker.inDungeonId && attacker.species === 'human' && world.animals) {
    for (let i = 0; i < world.animals.length; i++) {
      const an = world.animals[i];
      if (an.state !== 'fighting' || an.health <= 0) continue;
      const d = Math.hypot(an.x - attacker.x, an.y - attacker.y);
      if (d < best) best = d;
    }
  }
  return best;
}

export function isPointBlankHostileNearby(
  attacker: Agent,
  world: WorldState,
  maxDist = POINT_BLANK_RANGED_DIST,
  extraTarget?: Agent | Monster | Animal | null
): boolean {
  return findNearestActiveHostileDist(attacker, world, extraTarget) <= maxDist;
}

export function applyPointBlankDisadvantage(mode: RollAdvantageMode): RollAdvantageMode {
  if (mode === 'advantage') return 'normal';
  return 'disadvantage';
}

/**
 * Alternância de postura do arqueiro para adaga secundária implícita com histerese (0 bytes no save):
 * - Entra em `'dagger'` quando qualquer inimigo hostil ativo estiver a `<= 32 px`.
 * - Mantém `'dagger'` na faixa intermediária `32–52 px` (evita troca repetida quando recebe cobertura).
 * - Só retorna ao `'bow'` quando nenhum inimigo hostil ativo estiver a `< 52 px`.
 * Nunca altera `equipment.weaponKind`.
 */
export function resolveArcherWeaponStance(
  attacker: Agent,
  world: WorldState,
  options?: { nearestHostileDist?: number; extraTarget?: Agent | Monster | Animal | null }
): 'bow' | 'dagger' {
  const dist =
    options?.nearestHostileDist !== undefined
      ? options.nearestHostileDist
      : findNearestActiveHostileDist(attacker, world, options?.extraTarget);
  const prev = archerStanceMemoryMap.get(attacker) ?? 'bow';
  if (dist <= ARCHER_DAGGER_ENTER_DIST) {
    archerStanceMemoryMap.set(attacker, 'dagger');
    return 'dagger';
  }
  if (prev === 'dagger' && dist < ARCHER_DAGGER_EXIT_DIST) {
    return 'dagger';
  }
  if (prev === 'dagger') {
    archerStanceMemoryMap.set(attacker, 'bow');
  }
  return 'bow';
}

/**
 * Posicionamento unificado de combatentes à distância (Arqueiro/Mago da Guilda, defensores, caçadores,
 * goblins arqueiros/xamãs e bandidos arqueiros):
 * - Se em pausa curta pós-disparo (`~0.5 s`), segura posição (`'paused'`) sem alterar cooldown de tiro.
 * - Recua via `moveEntityTowardWithBridge` se `dist < kiteDist` (preservando `110px` goblin, `95px` xamã/suporte, `56px` defensores).
 * - Aproxima se `dist > attackRange`.
 * - Mantém posição no intervalo `[kiteDist, attackRange]`.
 */
export function stepRangedKiting(
  entity: { x: number; y: number; vx: number; vy: number; facing: 1 | -1; walkPhase: number },
  targetX: number,
  targetY: number,
  attackRange: number,
  dt: number,
  world: WorldState,
  options?: { kiteDist?: number; kiteSpeed?: number; chaseSpeed?: number; stopDist?: number }
): 'kiting' | 'closing' | 'hold' | 'paused' {
  entity.facing = targetX >= entity.x ? 1 : -1;
  if (getRangedShotMovePauseRemaining(entity) > 0) {
    if (!isWorldCooldownTickManaged(world)) {
      tickRangedShotMovePause(entity, dt);
    }
    entity.vx = 0;
    entity.vy = 0;
    return 'paused';
  }

  const kiteDist = Math.min(options?.kiteDist ?? RANGED_KITE_DISTANCE, attackRange * 0.72);
  const kiteSpeed = options?.kiteSpeed ?? 54;
  const chaseSpeed = options?.chaseSpeed ?? 62;
  const stopDist = options?.stopDist ?? attackRange;
  const dx = entity.x - targetX;
  const dy = entity.y - targetY;
  const dist = Math.hypot(dx, dy);

  if (dist < kiteDist) {
    const inv = dist > 0.001 ? 1 / dist : 1;
    const ux = dist > 0.001 ? dx * inv : -entity.facing;
    const uy = dist > 0.001 ? dy * inv : 0;
    const awayX = Math.max(60, Math.min(world.map.width - 60, entity.x + ux * 96));
    const awayY = Math.max(60, Math.min(world.map.height - 60, entity.y + uy * 96));
    moveEntityTowardWithBridge(entity, awayX, awayY, kiteSpeed, dt, world);
    entity.facing = targetX >= entity.x ? 1 : -1;
    return 'kiting';
  }
  if (dist > stopDist) {
    moveEntityTowardWithBridge(entity, targetX, targetY, chaseSpeed, dt, world);
    return 'closing';
  }
  entity.vx = 0;
  entity.vy = 0;
  return 'hold';
}

function isTargetRangedCombatant(target: Agent): boolean {
  return (
    target.guildClass === 'Arqueiro' ||
    target.guildClass === 'Mago' ||
    target.goblinRole === 'archer' ||
    target.goblinRole === 'shaman' ||
    target.banditRole === 'archer' ||
    target.equipment?.weaponKind === 'bow' ||
    target.equipment?.weaponKind === 'crossbow' ||
    target.heldItem === 'bow' ||
    target.heldItem === 'crossbow'
  );
}

function isPointBlockedForCharge(
  world: WorldState,
  x: number,
  y: number,
  entityRadius = 11
): boolean {
  if (x < 48 || x > world.map.width - 48 || y < 48 || y > world.map.height - 48) {
    return true;
  }
  if (isPointInWater(x, y, world.map, 4) && !isPointOnBridge(x, y, world.map.bridge)) {
    return true;
  }
  const { structures, resources, map } = world;
  for (let i = 0; i < structures.length; i++) {
    const s = structures[i];
    const r = getSolidCollisionRadiusForStructure(s);
    if (r <= 0) continue;
    const minDist = r + entityRadius;
    const dx = x - s.x;
    const dy = y - (s.y - 4);
    if (dx * dx + dy * dy < minDist * minDist) return true;
  }
  if (hasBlockingSolidResourceAt(resources, x, y, entityRadius)) return true;
  if (map.decor) {
    for (let i = 0; i < map.decor.length; i++) {
      const d = map.decor[i];
      const r = getSolidCollisionRadiusForDecor(d);
      if (r <= 0) continue;
      const minDist = r + entityRadius;
      const dx = x - d.x;
      const dy = y - d.y;
      if (dx * dx + dy * dy < minDist * minDist) return true;
    }
  }
  const statues = world.lostGodStatues ?? [];
  for (let i = 0; i < statues.length; i++) {
    const st = statues[i];
    const minDist = 20 + entityRadius;
    const dx = x - st.x;
    const dy = y - st.y;
    if (dx * dx + dy * dy < minDist * minDist) return true;
  }
  return false;
}

/**
 * Investida curta (gap closer) de guerreiros corpo a corpo contra alvos à distância.
 * Recarga inicial de `~6 s` (transitória em WeakMap, 0 bytes no save).
 * Avança por amostragem discreta (6px) e interrompe imediatamente antes de água, estruturas ou obstáculos sólidos.
 */
export function tryWarriorGapCloserCharge(
  attacker: Agent,
  target: Agent,
  world: WorldState,
  dt: number,
  options?: {
    forceRangedTarget?: boolean;
    minDist?: number;
    maxDist?: number;
    stepDist?: number;
    cooldownSec?: number;
  }
): { charged: boolean; movedDist: number } {
  const remainingCd = isWorldCooldownTickManaged(world)
    ? getWarriorChargeCooldownRemaining(attacker)
    : tickWarriorChargeCooldown(attacker, dt);
  if (remainingCd > 0) {
    return { charged: false, movedDist: 0 };
  }
  if (!attacker.alive || attacker.unconscious || !target.alive || target.unconscious) {
    return { charged: false, movedDist: 0 };
  }
  if (!options?.forceRangedTarget && !isTargetRangedCombatant(target)) {
    return { charged: false, movedDist: 0 };
  }
  const dx = target.x - attacker.x;
  const dy = target.y - attacker.y;
  const dist = Math.hypot(dx, dy);
  const minDist = options?.minDist ?? WARRIOR_CHARGE_MIN_DIST;
  const maxDist = options?.maxDist ?? WARRIOR_CHARGE_MAX_DIST;
  if (dist < minDist || dist > maxDist) {
    return { charged: false, movedDist: 0 };
  }

  const maxStep = Math.min(options?.stepDist ?? WARRIOR_CHARGE_STEP_DIST, Math.max(0, dist - 28));
  if (maxStep < 12) {
    return { charged: false, movedDist: 0 };
  }

  const ux = dx / dist;
  const uy = dy / dist;
  const sampleStep = 6;
  let safeX = attacker.x;
  let safeY = attacker.y;
  let movedDist = 0;

  for (let d = sampleStep; d <= maxStep; d += sampleStep) {
    const px = attacker.x + ux * d;
    const py = attacker.y + uy * d;
    if (isPointBlockedForCharge(world, px, py)) {
      break;
    }
    safeX = px;
    safeY = py;
    movedDist = d;
  }

  if (movedDist < sampleStep) {
    return { charged: false, movedDist: 0 };
  }

  const startX = attacker.x;
  const startY = attacker.y;
  attacker.x = safeX;
  attacker.y = safeY;
  attacker.facing = ux >= 0 ? 1 : -1;
  attacker.walkPhase += movedDist * 0.16;
  warriorChargeCooldownMap.set(attacker, options?.cooldownSec ?? WARRIOR_CHARGE_COOLDOWN_SEC);

  if (!attacker.inDungeonId) {
    pushSurfaceCombatVfxCue(world, {
      kind: 'dodge_ghost',
      x: startX,
      y: startY,
      targetX: safeX,
      targetY: safeY,
      facing: attacker.facing,
      color: '#FDE68A',
      targetEntityId: attacker.id,
    });
  }
  return { charged: true, movedDist };
}

export interface HeroAttackMetrics {
  weapon: WeaponKind;
  isRanged: boolean;
  isBowAttack: boolean;
  isMeleeAttack: boolean;
  usesAgi: boolean;
  usesAst: boolean;
  attrMod: number;
  masteryBonus: number;
  levelBonus: number;
  baseDie: number;
  attackBonus: number;
  damageBonus: number;
  critChanceBonus: number;
  critMinRoll: number;
  armorPiercing: number;
  magicPowerBonus: number;
  sunbladeEquipped: boolean;
  sunbladeUndeadDamageBonus: number;
  specialEffect: NonNullable<Agent['equipment']>['specialItem'] extends infer _S
    ? 'lifesteal' | 'fire_damage' | 'thorns' | 'swift' | null
    : null;
}

/**
 * Resolve de forma unificada todas as métricas ofensivas D&D de um herói/habitante
 * (superfície + masmorras profundas), incluindo `AGI`, `AST`, `critChanceBonus`,
 * `armorPiercing`, `magicPowerBonus`, `specialEffect` e `Lâmina Solar`.
 */
export function resolveHeroAttackMetrics(
  attacker: Agent,
  options?: {
    weaponOverride?: WeaponKind;
    implicitDagger?: boolean;
    isTargetUndead?: boolean;
    isDarkCombat?: boolean;
  }
): HeroAttackMetrics {
  const eq = attacker.equipment;
  const isImplicitDagger = Boolean(options?.implicitDagger);
  const weapon: WeaponKind = isImplicitDagger
    ? 'dagger'
    : options?.weaponOverride ??
      eq?.weaponKind ??
      (attacker.heldItem === 'bow'
        ? 'bow'
        : attacker.heldItem === 'crossbow'
          ? 'crossbow'
          : attacker.heldItem === 'greataxe'
            ? 'greataxe'
            : attacker.heldItem === 'staff'
              ? 'staff'
              : 'sword');

  const isRanged = !isImplicitDagger && (weapon === 'bow' || weapon === 'crossbow');
  const isBowAttack = !isImplicitDagger && weapon === 'bow';
  const isMeleeAttack =
    isImplicitDagger ||
    (!isRanged &&
      weapon !== 'staff' &&
      attacker.guildClass !== 'Arqueiro' &&
      attacker.guildClass !== 'Mago');

  const usesAst =
    !isImplicitDagger &&
    (weapon === 'staff' || attacker.guildClass === 'Mago') &&
    (attacker.guildClass === 'Mago' ||
      attacker.guildClass === 'Clérigo' ||
      (attacker.stats?.ast ?? 4) > (attacker.stats?.vig ?? 4));
  const usesAgi =
    isImplicitDagger ||
    (!usesAst &&
      (weapon === 'bow' ||
        weapon === 'dagger' ||
        (weapon === 'crossbow' &&
          !(attacker.race === 'dwarf' && (attacker.stats?.vig ?? 4) > (attacker.stats?.agi ?? 4))) ||
        ((attacker.guildClass === 'Ladrão' || attacker.guildClass === 'Arqueiro') &&
          (attacker.stats?.agi ?? 4) >= (attacker.stats?.vig ?? 4))));

  const attrVal = usesAst
    ? (attacker.stats?.ast ?? 4)
    : usesAgi
      ? (attacker.stats?.agi ?? 4)
      : (attacker.stats?.vig ?? 4);
  const attrMod = getStatModifier(attrVal);
  const weaponAffinity = getWeaponProfessionAffinity(attacker, weapon);
  const masteryBonus = weaponAffinity.attackBonus;
  const levelBonus = Math.floor((attacker.level ?? 1) / 2);

  const sunbladeEquipped = !isImplicitDagger && isAgentHoldingSunblade(attacker);
  const tier = eq?.weaponTier ?? 'wood';
  const baseDie = isImplicitDagger
    ? 4
    : sunbladeEquipped
      ? 10
      : eq?.weaponDamageDie
        ? eq.weaponDamageDie
        : weapon === 'greataxe'
          ? 10
          : weapon === 'crossbow'
            ? 8
            : weapon === 'staff' || (weapon === 'spear' && tier !== 'iron')
              ? 6
              : tier === 'iron'
                ? 8
                : tier === 'stone'
                  ? 6
                  : 4;

  const weaponAtkBonus =
    weapon === 'sword' || weapon === 'dagger' || weapon === 'spear' ? 1 : 0;
  const weaponDmgBonus = weapon === 'mace' || weapon === 'sword' || weapon === 'greataxe' ? 1 : 0;

  const weaponIntact = !isImplicitDagger && isEquipmentSlotIntact(attacker, 'weapon');
  const forgedAtkBonus = weaponIntact ? (eq?.weaponBonuses?.attackBonus ?? 0) : 0;
  const forgedDmgBonus = weaponIntact ? (eq?.weaponBonuses?.damageBonus ?? 0) : 0;
  const critChanceBonus = weaponIntact
    ? (eq?.weaponBonuses?.critChanceBonus ?? (weapon === 'greataxe' ? 0.1 : 0))
    : 0;
  const critMinRoll =
    critChanceBonus > 0 ? Math.max(18, 20 - Math.round(critChanceBonus * 20)) : 20;
  const armorPiercing = weaponIntact
    ? (eq?.weaponBonuses?.armorPiercing ?? (weapon === 'crossbow' ? 1 : 0))
    : 0;
  const setBonuses = resolveIntactExplicitSetBonuses(attacker).totals;
  const magicPowerBonus = isImplicitDagger ? 0 : getAgentMagicPowerBonus(attacker, weapon);

  const raceDarknessAtk =
    options?.isDarkCombat !== undefined
      ? getDarknessCombatAttackDelta(attacker, options.isDarkCombat)
      : 0;
  const raceWeaponAtk = isBowAttack ? getRaceBowAttackBonus(attacker) : 0;
  const raceWeaponDmg =
    (isBowAttack ? getRaceBowDamageBonus(attacker) : 0) +
    getRaceMeleeDamageBonus(attacker, !isRanged);
  const sunbladeUndeadDamageBonus = sunbladeEquipped && options?.isTargetUndead ? 2 : 0;

  const flameProphetBonus =
    isSacredProphet(attacker) && attacker.prophet?.aspect === 'flame' ? 1 : 0;

  const attackBonus =
    attrMod +
    masteryBonus +
    weaponAtkBonus +
    forgedAtkBonus +
    raceDarknessAtk +
    raceWeaponAtk +
    flameProphetBonus +
    (hasInnateTrait(attacker, 'Vigoroso') && !usesAgi && !usesAst ? 1 : 0);

  const armorDmgBonus = isEquipmentSlotIntact(attacker, 'armor')
    ? (eq?.armorBonuses?.damageBonus ?? 0)
    : 0;
  const damageBonus =
    Math.max(1, Math.floor(attrMod * 0.8)) +
    weaponDmgBonus +
    forgedDmgBonus +
    armorDmgBonus +
    setBonuses.damageBonus +
    raceWeaponDmg +
    flameProphetBonus +
    (sunbladeEquipped ? 2 : 0) +
    sunbladeUndeadDamageBonus;

  return {
    weapon,
    isRanged,
    isBowAttack,
    isMeleeAttack,
    usesAgi,
    usesAst,
    attrMod,
    masteryBonus,
    levelBonus,
    baseDie,
    attackBonus,
    damageBonus,
    critChanceBonus,
    critMinRoll,
    armorPiercing,
    magicPowerBonus,
    sunbladeEquipped,
    sunbladeUndeadDamageBonus,
    specialEffect: eq?.specialItem?.effect ?? null,
  };
}

export interface AgentCombatBreakdown {
  ac: number;
  baseAc: number;
  armorAcBonus: number;
  shieldAcBonus: number;
  agiAcMod: number;
  setAndRarityAcBonus: number;
  acSoftCapApplied: boolean;
  maxHp: number;
  attackBonus: number;
  attackAttrCode: 'VIG' | 'AGI' | 'AST';
  attrMod: number;
  masteryBonus: number;
  levelBonus: number;
  damageDie: number;
  damageBonus: number;
  damageFormula: string;
  magicPowerBonus: number;
  magicPowerPct: number;
  critMinRoll: number;
  armorPiercing: number;
  isRanged: boolean;
  isTwoHanded: boolean;
  weaponKind: WeaponKind;
  sunbladeEquipped: boolean;
  hasWeaponAffinity: boolean;
  hasMasterDurabilityReduction: boolean;
}

export function getAgentCombatBreakdown(agent: Agent): AgentCombatBreakdown {
  const metrics = resolveHeroAttackMetrics(agent);
  const { armorBonus: armorAcBonus, shieldBonus: shieldAcBonus } = getAgentEquipmentDefense(agent);
  const agiAcMod = getStatModifier(agent.stats?.agi ?? 4);
  const baseAc = 10 + armorAcBonus + shieldAcBonus + agiAcMod;
  const eq = agent.equipment;
  const setBonuses = resolveIntactExplicitSetBonuses(agent).totals;
  const shadowProphetAc =
    isSacredProphet(agent) && agent.prophet?.aspect === 'shadow' ? 1 : 0;
  let rarityAcBonus = setBonuses.armorClassBonus + setBonuses.dodgeBonus + shadowProphetAc;
  if (eq && isEquipmentSlotIntact(agent, 'armor')) {
    rarityAcBonus += (eq.armorBonuses?.armorClassBonus ?? 0) + (eq.armorBonuses?.dodgeBonus ?? 0);
  }
  if (eq?.hasShield && isEquipmentSlotIntact(agent, 'shield')) {
    rarityAcBonus += eq.shieldBonuses?.armorClassBonus ?? 0;
  }
  const ac = computeAgentArmorClass(agent);
  const uncappedAc = baseAc + Math.max(0, rarityAcBonus);
  const acSoftCapApplied = ac < uncappedAc;
  const maxHp = computeAgentMaxHp(agent);
  const isTwoHanded =
    isWeaponTwoHanded(eq?.weaponKind, eq?.weaponTwoHanded, eq?.weaponSpriteKey) ||
    agent.heldItem === 'bow' ||
    agent.heldItem === 'crossbow' ||
    agent.heldItem === 'greataxe';
  const attackAttrCode: 'VIG' | 'AGI' | 'AST' = metrics.usesAst
    ? 'AST'
    : metrics.usesAgi
      ? 'AGI'
      : 'VIG';
  const damageFormula = `1d${metrics.baseDie}${metrics.damageBonus >= 0 ? `+${metrics.damageBonus}` : metrics.damageBonus}`;

  const affinityInfo = getWeaponProfessionAffinity(agent, metrics.weapon);

  return {
    ac,
    baseAc,
    armorAcBonus,
    shieldAcBonus,
    agiAcMod,
    setAndRarityAcBonus: rarityAcBonus,
    acSoftCapApplied,
    maxHp,
    attackBonus: metrics.attackBonus,
    attackAttrCode,
    attrMod: metrics.attrMod,
    masteryBonus: metrics.masteryBonus,
    levelBonus: metrics.levelBonus,
    damageDie: metrics.baseDie,
    damageBonus: metrics.damageBonus,
    damageFormula,
    magicPowerBonus: metrics.magicPowerBonus,
    magicPowerPct: Math.round(metrics.magicPowerBonus * 100),
    critMinRoll: metrics.critMinRoll,
    armorPiercing: metrics.armorPiercing,
    isRanged: metrics.isRanged,
    isTwoHanded,
    weaponKind: metrics.weapon,
    sunbladeEquipped: metrics.sunbladeEquipped,
    hasWeaponAffinity: affinityInfo.hasAttackBonus,
    hasMasterDurabilityReduction: affinityInfo.hasDurabilityReduction,
  };
}

function getRarityScore(rarity?: string): number {
  if (rarity === 'Único') return 50;
  if (rarity === 'Lendário') return 30;
  if (rarity === 'Raro') return 16;
  return 6;
}

function getTierScore(tier?: EquipmentTier | ArmorTier): number {
  if (tier === 'iron') return 12;
  if (tier === 'stone') return 6;
  if (tier === 'wood') return 2;
  return 0;
}

function getClassItemAffinityScore(
  agent: Pick<Agent, 'guildClass' | 'profession'>,
  item: {
    slot: CraftedItem['slot'];
    weaponKind?: WeaponKind;
    spriteKey?: string;
    armorCategory?: ArmorCategory;
    shieldKind?: ShieldKind;
    bonuses?: Partial<{
      dodgeBonus: number;
      magicPowerBonus: number;
      critChanceBonus: number;
      armorPiercing: number;
    }>;
  }
): number {
  const cls = agent.guildClass;
  let score = 0;
  if (item.slot === 'weapon') {
    if (cls === 'Mago' && item.weaponKind === 'staff') score += 14;
    else if (cls === 'Clérigo' && (item.weaponKind === 'mace' || item.weaponKind === 'staff')) score += 10;
    else if (cls === 'Arqueiro' && (item.weaponKind === 'bow' || item.weaponKind === 'crossbow')) score += 12;
    else if (cls === 'Ladrão' && item.weaponKind === 'dagger') score += 10;
    else if (
      (cls === 'Cavaleiro' || cls === 'Paladino') &&
      (item.weaponKind === 'sword' || item.weaponKind === 'greataxe' || item.weaponKind === 'spear')
    ) {
      score += 8;
    } else if (!cls && agent.profession === 'Caçador' && (item.weaponKind === 'bow' || item.weaponKind === 'crossbow')) {
      score += 8;
    }
    if ((cls === 'Mago' || cls === 'Clérigo') && (item.bonuses?.magicPowerBonus ?? 0) > 0) {
      score += 6;
    }
  } else if (item.slot === 'armor') {
    if ((cls === 'Ladrão' || cls === 'Arqueiro') && item.armorCategory === 'light') score += 8;
    if ((cls === 'Ladrão' || cls === 'Arqueiro') && (item.bonuses?.dodgeBonus ?? 0) > 0) score += 6;
    if (cls === 'Clérigo' && item.armorCategory === 'medium') score += 8;
    if ((cls === 'Cavaleiro' || cls === 'Paladino') && item.armorCategory === 'heavy') score += 8;
  } else if (item.slot === 'shield') {
    if (cls === 'Clérigo' && item.shieldKind === 'buckler') score += 8;
  }
  return score;
}

/**
 * Pontuação unificada de valor de item forjado/dropado por classe e atributos reais
 * (usada tanto na Barraca da Vila quanto na coleta de `LootPouch`).
 */
export function scoreCraftedItemForAgent(agent: Pick<Agent, 'guildClass' | 'profession'>, item: CraftedItem): number {
  const r = getRarityScore(item.rarity);
  const t = getTierScore(item.tier);
  const b =
    (item.bonuses.attackBonus ?? 0) * 4 +
    (item.bonuses.damageBonus ?? 0) * 4 +
    (item.bonuses.maxHpBonus ?? 0) +
    (item.bonuses.damageReduction ?? 0) * 5 +
    (item.bonuses.armorClassBonus ?? 0) * 4 +
    (item.bonuses.dodgeBonus ?? 0) * 6 +
    (item.bonuses.magicPowerBonus ?? 0) * 25 +
    (item.bonuses.critChanceBonus ?? 0) * 40 +
    (item.bonuses.armorPiercing ?? 0) * 5 +
    (item.slot === 'weapon' ? Math.max(0, (item.damageDie ?? 6) - 6) * 2 : 0);
  const affinity = getClassItemAffinityScore(agent, {
    slot: item.slot,
    weaponKind: item.weaponKind,
    spriteKey: item.spriteKey,
    armorCategory: inferArmorCategory(item),
    shieldKind: item.shieldKind,
    bonuses: item.bonuses,
  });
  return r + t + b + affinity;
}

export function scoreEquippedSlotForAgent(
  agent: Pick<Agent, 'guildClass' | 'profession' | 'equipment'>,
  slot: CraftedItem['slot']
): number {
  const eq = agent.equipment;
  if (!eq) return 0;
  if (slot === 'weapon') {
    const r = getRarityScore(eq.weaponRarity);
    const t = getTierScore(eq.weaponTier);
    const b =
      (eq.weaponBonuses?.attackBonus ?? 0) * 4 +
      (eq.weaponBonuses?.damageBonus ?? 0) * 4 +
      (eq.weaponBonuses?.magicPowerBonus ?? 0) * 25 +
      (eq.weaponBonuses?.critChanceBonus ?? 0) * 40 +
      (eq.weaponBonuses?.armorPiercing ?? 0) * 5 +
      Math.max(0, (eq.weaponDamageDie ?? (eq.weaponTier === 'iron' ? 8 : eq.weaponTier === 'stone' ? 6 : 4)) - 6) * 2;
    const affinity = getClassItemAffinityScore(agent, {
      slot: 'weapon',
      weaponKind: eq.weaponKind,
      spriteKey: eq.weaponSpriteKey,
      bonuses: eq.weaponBonuses,
    });
    return r + t + b + affinity;
  }
  if (slot === 'armor') {
    if (eq.armorTier === 'none') return 0;
    const r = getRarityScore(eq.armorRarity);
    const t = getTierScore(eq.armorTier);
    const b =
      (eq.armorBonuses?.maxHpBonus ?? 0) +
      (eq.armorBonuses?.damageReduction ?? 0) * 5 +
      (eq.armorBonuses?.armorClassBonus ?? 0) * 4 +
      (eq.armorBonuses?.dodgeBonus ?? 0) * 6;
    const affinity = getClassItemAffinityScore(agent, {
      slot: 'armor',
      spriteKey: eq.armorSpriteKey,
      armorCategory: inferArmorCategory({
        armorCategory: eq.armorCategory,
        spriteKey: eq.armorSpriteKey,
        tier: eq.armorTier,
        name: eq.armorName,
      }),
      bonuses: eq.armorBonuses,
    });
    return r + t + b + affinity;
  }
  if (slot === 'shield') {
    if (!eq.hasShield) return 0;
    const r = getRarityScore(eq.shieldRarity);
    const base = eq.shieldKind === 'buckler' || eq.shieldSpriteKey === 'offhand_buckler' ? 6 : 10;
    const b =
      (eq.shieldBonuses?.damageReduction ?? 0) * 5 +
      (eq.shieldBonuses?.maxHpBonus ?? 0) +
      (eq.shieldBonuses?.armorClassBonus ?? 0) * 4;
    const affinity = getClassItemAffinityScore(agent, {
      slot: 'shield',
      shieldKind: eq.shieldKind ?? (eq.shieldSpriteKey === 'offhand_buckler' ? 'buckler' : 'shield'),
      spriteKey: eq.shieldSpriteKey,
      bonuses: eq.shieldBonuses,
    });
    return r + base + b + affinity;
  }
  return 999;
}

export function resolveAgentWeaponAttack(
  attacker: Agent,
  targetAnimal: Animal,
  weapon: WeaponKind,
  world: WorldState,
  rng: () => number,
  options?: { implicitDagger?: boolean }
): AttackResolution {
  const implicitDagger = Boolean(options?.implicitDagger);
  const metrics = resolveHeroAttackMetrics(attacker, {
    weaponOverride: weapon,
    implicitDagger,
  });

  const targetAltitude = Math.max(0, targetAnimal.altitude ?? 0);
  const airborne = targetAltitude > ANIMAL_AIRBORNE_MELEE_IMMUNE_ALTITUDE;

  // Guardrail v0.41.3: aves em pleno voo (altitude > 8) são imunes a golpes corpo a corpo
  if (airborne && !metrics.isRanged) {
    return {
      d20: 1,
      total: 1,
      outcome: 'miss',
      damage: 0,
    };
  }

  const baseAdvantage: RollAdvantageMode =
    attacker.needs.energy < 15 || (attacker.slowTimer ?? 0) > 0
      ? 'disadvantage'
      : attacker.acquiredTraits.includes('Veterano') && attacker.profession === 'Caçador'
        ? 'advantage'
        : 'normal';
  const advantage: RollAdvantageMode =
    metrics.isRanged && isPointBlankHostileNearby(attacker, world, POINT_BLANK_RANGED_DIST, targetAnimal)
      ? applyPointBlankDisadvantage(baseAdvantage)
      : baseAdvantage;

  const rawTargetAc = (targetAnimal.armorClass || 11) + (airborne ? 2 : 0);
  const effectiveTargetAc =
    metrics.armorPiercing > 0 && rawTargetAc <= 15
      ? Math.max(10, rawTargetAc - metrics.armorPiercing)
      : rawTargetAc;

  const isSmallAgile =
    targetAnimal.species === 'rabbit' ||
    targetAnimal.species === 'duck' ||
    targetAnimal.species === 'pheasant';

  const res = resolveAttackRoll(
    {
      attackBonus: metrics.attackBonus,
      damageDie: metrics.baseDie,
      damageBonus: metrics.damageBonus,
      targetAc: effectiveTargetAc,
      targetArmorAndShield: 0,
      targetAgiMod: isSmallAgile ? 2 : 1,
      advantage,
      critMinRoll: metrics.critMinRoll,
    },
    rng
  );
  if (!implicitDagger) {
    wearEquipmentDurability(attacker, 'weapon', 1, world, { weaponKind: metrics.weapon });
  }

  if (metrics.isRanged) {
    triggerRangedShotMovePause(attacker, RANGED_SHOT_MOVE_PAUSE_SEC);
    pushVisualEffectCue(world, {
      kind: 'arrow_shot',
      x: attacker.x + attacker.facing * 8,
      y: attacker.y - 22,
      toX: targetAnimal.x,
      toY: targetAnimal.y - 10 - targetAltitude,
      direction: attacker.facing,
    });
  }

  const specialEffect = attacker.equipment?.specialItem?.effect;
  let totalDamage = res.damage;

  if (totalDamage > 0) {
    if (specialEffect === 'fire_damage' && isEquipmentSlotIntact(attacker, 'weapon')) {
      const fireBonus = rollDie(4, rng);
      totalDamage += fireBonus;
      pushVisualEffectCue(world, {
        kind: 'heal_sparkle',
        x: targetAnimal.x,
        y: targetAnimal.y - 12 - targetAltitude,
        color: '#E67E22',
      });
    }

    targetAnimal.health = Math.max(0, targetAnimal.health - totalDamage);
    if (targetAnimal.health <= 0 && (targetAnimal.altitude ?? 0) > 0) {
      targetAnimal.altitude = 0;
      targetAnimal.flightTimer = 0;
    }
    targetAnimal.hitAnimTimer = 0.28;
    pushCombatTextCue(world, {
      x: targetAnimal.x,
      y: targetAnimal.y - 24 - targetAltitude,
      text: res.outcome === 'crit' ? `-${totalDamage}!` : `-${totalDamage}`,
      outcome: res.outcome,
      targetAgentId: attacker.id,
    });
    if (!attacker.inDungeonId) {
      pushSurfaceCombatVfxCue(world, {
        kind: resolveWeaponVfxKind(metrics.weapon, metrics.isRanged, false),
        x: attacker.x,
        y: attacker.y,
        targetX: targetAnimal.x,
        targetY: targetAnimal.y - targetAltitude,
        facing: targetAnimal.x >= attacker.x ? 1 : -1,
        isCrit: res.outcome === 'crit',
        element: specialEffect === 'fire_damage' ? 'fire' : undefined,
      });
    }

    if (specialEffect === 'lifesteal' && attacker.hp < attacker.maxHp) {
      const healed = applyAgentHpDelta(attacker, 2);
      if (healed > 0) {
        pushCombatTextCue(world, {
          x: attacker.x,
          y: attacker.y - 36,
          text: `+${Math.round(healed)}`,
          outcome: 'heal',
          targetAgentId: attacker.id,
        });
        if (!attacker.inDungeonId) {
          pushSurfaceCombatVfxCue(world, {
            kind: 'heal_blessing',
            x: attacker.x,
            y: attacker.y,
            targetX: attacker.x,
            targetY: attacker.y,
            element: 'holy',
            targetEntityId: attacker.id,
          });
        }
      }
    }
  } else {
    pushCombatTextCue(world, {
      x: targetAnimal.x,
      y: targetAnimal.y - 22 - targetAltitude,
      text: res.outcome === 'dodge' ? 'Esquiva' : 'Errou',
      outcome: res.outcome,
      targetAgentId: attacker.id,
    });
    if (!attacker.inDungeonId && res.outcome === 'dodge') {
      pushSurfaceCombatVfxCue(world, {
        kind: 'dodge_ghost',
        x: attacker.x,
        y: attacker.y,
        targetX: targetAnimal.x,
        targetY: targetAnimal.y - targetAltitude,
        facing: targetAnimal.facing,
      });
    }
  }

  return {
    ...res,
    damage: totalDamage,
  };
}

export function resolveAnimalRetaliationAttack(
  animal: Animal,
  defender: Agent,
  world: WorldState,
  rng: () => number
): { resolution: AttackResolution; preventedDeath: boolean; died: boolean } {
  const profile = getAnimalCombatProfile(animal.species);
  const targetAc = computeAgentArmorClass(defender);
  const { armorBonus, shieldBonus } = getAgentEquipmentDefense(defender);
  const agiMod = getStatModifier(defender.stats.agi);

  const res = resolveAttackRoll(
    {
      attackBonus: profile.attackBonus,
      damageDie: profile.damageDie,
      damageBonus: profile.damageBonus,
      targetAc,
      targetArmorAndShield: armorBonus + shieldBonus,
      targetAgiMod: agiMod,
    },
    rng
  );

  if (res.damage <= 0) {
    pushCombatTextCue(world, {
      x: defender.x,
      y: defender.y - 34,
      text:
        res.outcome === 'block'
          ? 'Bloqueio'
          : res.outcome === 'dodge'
            ? 'Esquiva'
            : 'Errou',
      outcome: res.outcome,
      targetAgentId: defender.id,
    });
    if (!defender.inDungeonId && (res.outcome === 'block' || res.outcome === 'dodge')) {
      pushSurfaceCombatVfxCue(world, {
        kind: res.outcome === 'block' ? 'block_parry' : 'dodge_ghost',
        x: animal.x,
        y: animal.y,
        targetX: defender.x,
        targetY: defender.y,
        facing: defender.facing,
        targetEntityId: defender.id,
      });
    }
    return { resolution: res, preventedDeath: false, died: false };
  }

  const aliveCount = world.agents.filter((a) => a.alive && a.species === 'human').length;
  const lowPopProtected =
    getWorldRules(world).earlyDeathProtection &&
    defender.species === 'human' &&
    aliveCount <= LOW_POP_PROTECTION_MAX_ALIVE;
  const minFloor = lowPopProtected
    ? Math.max(1, Math.ceil((defender.maxHp * LOW_POP_SAFE_HP_FLOOR_PCT) / 100))
    : 0;

  const dr = getAgentDamageReduction(defender);
  const effectiveDamage = Math.max(1, res.damage - dr);
  wearEquipmentDurability(defender, 'armor', 1, world);
  if (defender.equipment?.hasShield) wearEquipmentDurability(defender, 'shield', 1, world);

  const expectedHp = (Math.max(0, Math.min(100, defender.needs.health)) / 100) * defender.maxHp;
  const rawRemaining = (Math.abs(defender.hp - expectedHp) > 0.6 ? expectedHp : defender.hp) - effectiveDamage;
  const preventedDeath = lowPopProtected && rawRemaining <= minFloor;

  applyAgentHpDelta(defender, -effectiveDamage, minFloor);

  pushCombatTextCue(world, {
    x: defender.x,
    y: defender.y - 34,
    text: res.outcome === 'crit' ? `-${effectiveDamage}!` : `-${effectiveDamage}`,
    outcome: res.outcome,
    targetAgentId: defender.id,
  });
  if (!defender.inDungeonId) {
    const isHeavyAnimal =
      animal.species === 'boar' || animal.species === 'bear' || animal.species === 'elk';
    pushSurfaceCombatVfxCue(world, {
      kind: isHeavyAnimal ? 'heavy_impact' : 'slash',
      x: animal.x,
      y: animal.y,
      targetX: defender.x,
      targetY: defender.y,
      facing: defender.x >= animal.x ? 1 : -1,
      isCrit: res.outcome === 'crit',
      targetEntityId: defender.id,
    });
  }

  if (
    defender.equipment?.specialItem?.effect === 'thorns' &&
    defender.equipment.hasShield &&
    isEquipmentSlotIntact(defender, 'shield') &&
    animal.health > 0
  ) {
    const reflected = rollDie(2, rng);
    animal.health = Math.max(0, animal.health - reflected);
    pushCombatTextCue(world, {
      x: animal.x,
      y: animal.y - 22,
      text: `-${reflected}`,
      outcome: 'hit',
      targetAgentId: defender.id,
    });
  }

  if (defender.unconscious) {
    if (lowPopProtected) {
      return { resolution: res, preventedDeath: true, died: false };
    }
    const killedWhileDown = applyHitToUnconsciousAgent(defender, res.outcome === 'crit', world);
    return { resolution: res, preventedDeath: false, died: killedWhileDown };
  }

  let died = false;
  if (!lowPopProtected && defender.hp <= 0) {
    if (!tryTriggerRelentlessEndurance(defender, world, lowPopProtected)) {
      const speciesLabel =
        animal.species === 'bear'
          ? 'um urso'
          : animal.species === 'boar'
            ? 'um javali'
            : animal.species === 'elk'
              ? 'um alce'
              : animal.species === 'goat'
                ? 'uma cabra montesa'
                : animal.species === 'deer'
                  ? 'um cervo'
                  : 'um animal selvagem';
      enterUnconsciousState(defender, world, speciesLabel);
    }
    died = false;
  }
  return { resolution: res, preventedDeath, died };
}

export interface GuildSkillRollOutcome {
  skillUsed: GuildClass | null;
  effectiveAdvantage: RollAdvantageMode;
  physicalBonusDamage: number;
  arcaneMagicDamage: number;
  cauterizeTroll: boolean;
  applyTargetDisadvantageSec: number;
  paladinSelfHeal: number;
  emitArrowShot: boolean;
  emitMagicBolt: boolean;
  cooldownSec: number;
}

/**
 * Avalia e aciona a habilidade ativa das 6 classes da Guilda (CD 8–12s), mantendo CA <= 16.
 * Centralizada em combat.ts para evitar duplicação entre combate vs monstros e vs goblins.
 * Quando `deferCooldown` é `true`, o chamador deve aplicar `cooldownSec` apenas após confirmar acerto.
 */
export function prepareGuildClassSkillOnAttack(params: {
  attacker: Agent;
  hasFlankingAlly: boolean;
  isTargetUndead: boolean;
  baseAdvantage: RollAdvantageMode;
  rng: () => number;
  deferCooldown?: boolean;
}): GuildSkillRollOutcome {
  const { attacker, hasFlankingAlly, isTargetUndead, baseAdvantage, rng, deferCooldown = false } = params;
  const result: GuildSkillRollOutcome = {
    skillUsed: null,
    effectiveAdvantage: baseAdvantage,
    physicalBonusDamage: 0,
    arcaneMagicDamage: 0,
    cauterizeTroll: false,
    applyTargetDisadvantageSec: 0,
    paladinSelfHeal: 0,
    emitArrowShot: false,
    emitMagicBolt: false,
    cooldownSec: 0,
  };

  if (!attacker.guildMember || !attacker.guildClass || (attacker.classSkillCooldown ?? 0) > 0) {
    return result;
  }

  switch (attacker.guildClass) {
    case 'Cavaleiro': {
      result.skillUsed = 'Cavaleiro';
      result.physicalBonusDamage = rollDie(4, rng);
      result.applyTargetDisadvantageSec = 3;
      result.cooldownSec = 10;
      break;
    }
    case 'Arqueiro': {
      result.skillUsed = 'Arqueiro';
      result.effectiveAdvantage = baseAdvantage === 'disadvantage' ? 'normal' : 'advantage';
      result.physicalBonusDamage = 2;
      result.emitArrowShot = true;
      result.cooldownSec = 9;
      break;
    }
    case 'Mago': {
      result.skillUsed = 'Mago';
      const baseMagic = rollDie(6, rng) + getStatModifier(attacker.stats.ast);
      const staffMult = 1 + getAgentMagicPowerBonus(attacker);
      result.arcaneMagicDamage = Math.max(1, Math.round(baseMagic * staffMult));
      result.cauterizeTroll = true;
      result.emitMagicBolt = true;
      result.cooldownSec = 8;
      break;
    }
    case 'Paladino': {
      result.skillUsed = 'Paladino';
      result.physicalBonusDamage = rollDie(6, rng) + (isTargetUndead ? 2 : 0);
      result.paladinSelfHeal = rollDie(4, rng);
      result.cooldownSec = 12;
      break;
    }
    case 'Ladrão': {
      if (hasFlankingAlly || baseAdvantage === 'advantage') {
        result.skillUsed = 'Ladrão';
        result.physicalBonusDamage = rollDie(6, rng);
        result.cooldownSec = 8;
      }
      break;
    }
    default:
      break;
  }

  if (!deferCooldown && result.cooldownSec > 0) {
    attacker.classSkillCooldown = result.cooldownSec;
  }

  return result;
}

/**
 * Calcula a CA efetiva do alvo sob regra D&D uniforme (v0.40.4):
 * - Com `Raio Arcano` (`isArcaneBolt`): aplica penetração uniforme `Math.max(weaponArmorPiercing, 2)` (piso CA 10)
 *   em todos os alvos (agentes, monstros de superfície e monstros de masmorra), sem acumular arma + magia.
 * - Com outra magia (`isMagic`, ex.: Xamã): aplica `Math.max(physicalPiercing, Math.min(2, armorBonus))`.
 * - Ataques físicos: aplicam `weaponArmorPiercing` (respeitando teto CA <= 15 quando solicitado).
 */
export function computeEffectiveTargetAc(params: {
  rawTargetAc: number;
  weaponArmorPiercing?: number;
  isArcaneBolt?: boolean;
  isMagic?: boolean;
  targetArmorBonus?: number;
  capPhysicalPiercingAtAc15?: boolean;
}): number {
  const {
    rawTargetAc,
    weaponArmorPiercing = 0,
    isArcaneBolt = false,
    isMagic = false,
    targetArmorBonus,
    capPhysicalPiercingAtAc15 = false,
  } = params;

  if (isArcaneBolt) {
    const piercing = Math.max(weaponArmorPiercing, 2);
    return Math.max(10, rawTargetAc - piercing);
  }

  const physicalPiercing =
    weaponArmorPiercing > 0 && (!capPhysicalPiercingAtAc15 || rawTargetAc <= 15)
      ? weaponArmorPiercing
      : 0;
  const magicPiercing = isMagic
    ? targetArmorBonus !== undefined
      ? Math.min(2, targetArmorBonus)
      : 2
    : 0;
  const effectivePiercing = Math.max(physicalPiercing, magicPiercing);
  if (effectivePiercing <= 0) return rawTargetAc;
  return Math.max(10, rawTargetAc - effectivePiercing);
}

/**
 * Verifica se `candidate` é um aliado humano elegível para cura por `healer`:
 * mesma vila ou aliança defensiva, nunca inimigo em `war_raid`, nunca cativo,
 * e respeitando isolamento de masmorra (`allowSameDungeonRoom`).
 */
export function isValidHealingAlly(
  healer: Agent,
  candidate: Agent,
  world: WorldState,
  options?: { allowSameDungeonRoom?: boolean; roomMemberIds?: string[] }
): boolean {
  if (!candidate.alive || candidate.species !== 'human' || candidate.isInsideHouse) {
    return false;
  }
  if (candidate.captiveInStructureId) {
    return false;
  }
  if (options?.allowSameDungeonRoom) {
    if (!healer.inDungeonId || candidate.inDungeonId !== healer.inDungeonId) return false;
    if (options.roomMemberIds && !options.roomMemberIds.includes(candidate.id)) return false;
  } else {
    if (candidate.inDungeonId) return false;
  }

  const healerVid = healer.villageId;
  const candVid = candidate.villageId;
  const sameVillage =
    Boolean(healerVid && candVid && healerVid === candVid) || (!healerVid && !candVid);
  const defensiveAlliance =
    !sameVillage &&
    Boolean(healerVid && candVid) &&
    Boolean(
      world.diplomacy &&
        Object.values(world.diplomacy).some(
          (rel) =>
            rel.state === 'defensive_alliance' &&
            ((rel.villageAId === healerVid && rel.villageBId === candVid) ||
              (rel.villageBId === healerVid && rel.villageAId === candVid))
        )
    );
  if (!sameVillage && !defensiveAlliance) {
    return false;
  }
  // Nunca curar inimigos em incursão war_raid
  if (
    candidate.diplomaticMission?.kind === 'war_raid' &&
    (!sameVillage || candidate.diplomaticMission.targetVillageId === healerVid)
  ) {
    return false;
  }
  return true;
}

/**
 * Habilidade ativa do Clérigo: Prece de Cura (CD 10s, cura 1d8 + mod(COR) no aliado mais ferido a <= 180px).
 */
export function tryCastClericHealingPrayer(
  cleric: Agent,
  world: WorldState,
  rng: () => number,
  options?: {
    allowSameDungeonRoom?: boolean;
    roomMemberIds?: string[];
    onHealed?: (target: Agent, amount: number) => void;
  }
): Agent | null {
  const allowDungeonRoom = Boolean(options?.allowSameDungeonRoom);
  if (
    !cleric.alive ||
    cleric.unconscious ||
    cleric.isInsideHouse ||
    cleric.species !== 'human' ||
    !cleric.guildMember ||
    cleric.guildClass !== 'Clérigo' ||
    (cleric.classSkillCooldown ?? 0) > 0 ||
    (!allowDungeonRoom && cleric.inDungeonId)
  ) {
    return null;
  }

  let lowestTarget: Agent | null = null;
  let lowestRatio = 0.9;

  for (const ally of world.agents) {
    if (
      !isValidHealingAlly(cleric, ally, world, {
        allowSameDungeonRoom: allowDungeonRoom,
        roomMemberIds: options?.roomMemberIds,
      })
    ) {
      continue;
    }
    if (!allowDungeonRoom && Math.hypot(ally.x - cleric.x, ally.y - cleric.y) > 180) {
      continue;
    }
    const maxHp = Math.max(1, ally.maxHp);
    const ratio = ally.unconscious ? -1 : ally.hp / maxHp;
    if ((ally.unconscious || ally.hp < maxHp) && ratio < lowestRatio) {
      lowestRatio = ratio;
      lowestTarget = ally;
    }
  }

  if (!lowestTarget) return null;

  const rawHeal = Math.max(1, rollDie(8, rng) + getStatModifier(cleric.stats.cor));
  const staffMult = 1 + getAgentMagicPowerBonus(cleric);
  const healAmt = Math.max(1, Math.round(rawHeal * staffMult));
  const { healed, wokeFromUnconscious } = reviveOrHealAgent(lowestTarget, healAmt, {
    reviveAction: 'wandering',
    reviveActionLabel: `Socorrido por ${cleric.name}`,
  });

  if (healed <= 0 && !wokeFromUnconscious) {
    return null;
  }

  cleric.classSkillCooldown = 10;
  const roundedHeal = Math.round(healed);
  options?.onHealed?.(lowestTarget, roundedHeal);
  pushCombatTextCue(world, {
    x: lowestTarget.x,
    y: lowestTarget.y - 36,
    text: `+${roundedHeal}`,
    outcome: 'heal',
    targetAgentId: lowestTarget.id,
  });
  pushVisualEffectCue(world, {
    kind: 'heal_sparkle',
    x: lowestTarget.x,
    y: lowestTarget.y - 18,
    color: '#FBBF24',
  });
  if (!allowDungeonRoom && !lowestTarget.inDungeonId) {
    pushSurfaceCombatVfxCue(world, {
      kind: 'holy_heal',
      x: cleric.x,
      y: cleric.y,
      targetX: lowestTarget.x,
      targetY: lowestTarget.y,
      element: 'holy',
      color: '#FDE68A',
      targetEntityId: lowestTarget.id,
      skillLabel: 'Prece de Cura',
    });
  }

  return lowestTarget;
}

/**
 * Bloqueia coleta por goblins/bandidos APENAS para bolsinhas já coletadas ou que contenham
 * item de missão (`tornMap`, `questItem`, `missionItem`). Se a bolsinha misturar item valioso
 * com item de missão, retorna `true` para ignorar a bolsinha inteira.
 */
export function isLootPouchMissionBlocked(pouch: LootPouch): boolean {
  if (pouch.claimed) return true;
  if (pouch.tornMap) return true;
  const extra = pouch as unknown as Record<string, unknown>;
  if (Boolean(extra.questItem) || Boolean(extra.missionItem)) {
    return true;
  }
  return false;
}

/**
 * Identifica equipamentos que nunca podem virar sucata/plunder genérico nas mãos de goblins ou bandidos:
 * Itens Únicos (ex.: Lâmina Solar), Lendários, Raros ou Tier 3+.
 */
export function isValuableCraftedItem(item?: CraftedItem | null): item is CraftedItem {
  if (!item) return false;
  return (
    item.rarity === 'Único' ||
    item.rarity === 'Lendário' ||
    item.rarity === 'Raro' ||
    item.tier === 'iron' ||
    item.id === UNIQUE_SUNBLADE_ID ||
    item.recipeId === UNIQUE_SUNBLADE_ID ||
    item.spriteKey === 'weapon_sunblade'
  );
}

/**
 * Identifica Arma Única capaz de desencadear ascensão de um goblin comum a `hobgoblin`.
 */
export function isUniqueOrRelicCraftedWeapon(item?: CraftedItem | null): boolean {
  if (!item || item.slot !== 'weapon') return false;
  return (
    item.rarity === 'Único' ||
    item.id === UNIQUE_SUNBLADE_ID ||
    item.recipeId === UNIQUE_SUNBLADE_ID ||
    item.spriteKey === 'weapon_sunblade'
  );
}

function pushStoredValuableItemUnique(npc: Agent, item: CraftedItem): void {
  if (!Array.isArray(npc.storedValuableItems)) {
    npc.storedValuableItems = [];
  }
  if (!npc.storedValuableItems.some((existing) => existing.id === item.id)) {
    npc.storedValuableItems.push({
      ...item,
      bonuses: { ...item.bonuses },
      requirements: { ...item.requirements },
    });
  }
}

function pushStoredRelicUnique(npc: Agent, relic: SpecialItem): void {
  if (relic.id.startsWith('eff_')) return;
  if (!Array.isArray(npc.storedRelics)) {
    npc.storedRelics = [];
  }
  if (!npc.storedRelics.some((existing) => existing.id === relic.id)) {
    npc.storedRelics.push({ ...relic });
  }
}

/**
 * Aplica diretamente um `CraftedItem` valioso nos campos `equipment` de um NPC (goblin/bandido),
 * sem bloquear por proficiência humana e preservando qualquer item valioso anterior em `storedValuableItems`.
 */
export function applyNpcValuableCraftedItemToSlot(npc: Agent, item: CraftedItem): boolean {
  const cloned: CraftedItem = {
    ...item,
    bonuses: { ...item.bonuses },
    requirements: { ...item.requirements },
  };
  const eq = (npc.equipment ??= {
    weaponTier: 'wood',
    armorTier: 'none',
    hasShield: false,
    weaponKind: 'dagger',
    specialItem: null,
  });

  if (cloned.slot !== 'weapon' && cloned.slot !== 'armor' && cloned.slot !== 'shield') {
    pushStoredValuableItemUnique(npc, cloned);
    return true;
  }

  npc.equippedValuableItems = npc.equippedValuableItems ?? {};

  if (cloned.slot === 'shield' && isWeaponTwoHanded(eq.weaponKind, eq.weaponTwoHanded)) {
    // Mantém o escudo valioso preservado no inventário do NPC caso esteja usando arma de 2 mãos
    pushStoredValuableItemUnique(npc, cloned);
    return true;
  }

  const prevInSlot = npc.equippedValuableItems[cloned.slot];
  if (prevInSlot && prevInSlot.id !== cloned.id) {
    pushStoredValuableItemUnique(npc, prevInSlot);
  }
  npc.equippedValuableItems[cloned.slot] = cloned;

  if (cloned.slot === 'weapon') {
    const prevWeaponKind = eq.weaponKind;
    clearEquipmentSlotMetadata(eq, 'weapon');
    eq.weaponTier = cloned.tier;
    eq.weaponKind = cloned.weaponKind ?? prevWeaponKind ?? 'sword';
    const twoHanded = isWeaponTwoHanded(eq.weaponKind, cloned.twoHanded);
    eq.weaponTwoHanded = twoHanded;
    eq.weaponDamageDie = cloned.damageDie;
    if (twoHanded) {
      if (npc.equippedValuableItems.shield) {
        pushStoredValuableItemUnique(npc, npc.equippedValuableItems.shield);
        delete npc.equippedValuableItems.shield;
      }
      clearEquipmentSlotMetadata(eq, 'shield');
    }
    eq.weaponRarity = cloned.rarity;
    eq.weaponName = cloned.name;
    eq.weaponCraftedBy = cloned.craftedByName;
    eq.weaponDurability = cloned.durability;
    eq.weaponMaxDurability = cloned.maxDurability;
    eq.weaponBonuses = { ...cloned.bonuses };
    eq.weaponRequirements = { ...cloned.requirements };
    eq.weaponSpriteKey = cloned.spriteKey;
    eq.weaponHeirloomFrom = cloned.heirloomFromName;
    if (cloned.specialEffect && (!eq.specialItem || eq.specialItem.id.startsWith('eff_'))) {
      eq.specialItem = {
        id: `eff_${cloned.id}`,
        name: cloned.name,
        effect: cloned.specialEffect,
        weaponKind:
          cloned.weaponKind === 'sword' || cloned.weaponKind === 'dagger' || cloned.weaponKind === 'mace'
            ? cloned.weaponKind
            : undefined,
      };
    } else if (!cloned.specialEffect && eq.specialItem?.id.startsWith('eff_')) {
      eq.specialItem = null;
    }
    npc.heldItem = eq.weaponKind;
    syncAgentEquipmentSlots(npc, 'weapon');
    return true;
  }

  if (cloned.slot === 'armor') {
    clearEquipmentSlotMetadata(eq, 'armor');
    eq.armorTier = cloned.tier;
    eq.armorCategory = inferArmorCategory(cloned);
    eq.armorSpriteKey = cloned.spriteKey;
    eq.armorRarity = cloned.rarity;
    eq.armorName = cloned.name;
    eq.armorCraftedBy = cloned.craftedByName;
    eq.armorDurability = cloned.durability;
    eq.armorMaxDurability = cloned.maxDurability;
    eq.armorBonuses = { ...cloned.bonuses };
    eq.armorRequirements = { ...cloned.requirements };
    eq.armorHeirloomFrom = cloned.heirloomFromName;
    syncAgentEquipmentSlots(npc, 'armor');
    const prevMax = npc.maxHp;
    const recomputed = computeAgentMaxHp(npc);
    if (recomputed > prevMax) {
      npc.maxHp = recomputed;
      applyAgentHpDelta(npc, recomputed - prevMax);
    }
    return true;
  }

  // Shield
  clearEquipmentSlotMetadata(eq, 'shield');
  eq.hasShield = true;
  eq.shieldKind =
    cloned.shieldKind ?? (cloned.spriteKey === 'offhand_buckler' ? 'buckler' : 'shield');
  eq.shieldSpriteKey = cloned.spriteKey ?? 'offhand_shield';
  eq.shieldRarity = cloned.rarity;
  eq.shieldName = cloned.name;
  eq.shieldCraftedBy = cloned.craftedByName;
  eq.shieldDurability = cloned.durability;
  eq.shieldMaxDurability = cloned.maxDurability;
  eq.shieldBonuses = { ...cloned.bonuses };
  eq.shieldRequirements = { ...cloned.requirements };
  eq.shieldHeirloomFrom = cloned.heirloomFromName;
  syncAgentEquipmentSlots(npc, 'shield');
  return true;
}

export interface NpcValuableLootResult {
  equippedCrafted: CraftedItem | null;
  equippedRelic: SpecialItem | null;
  triggersGoblinAscension: boolean;
}

/**
 * Equipa/armazena de verdade qualquer item valioso (Único, Lendário, Raro, T3) ou Relíquia
 * presente em uma `LootPouch` coletada por goblin ou bandido, sem jamais destruir ou converter em sucata.
 */
export function equipValuableLootOnNpc(npc: Agent, pouch: LootPouch): NpcValuableLootResult {
  let equippedCrafted: CraftedItem | null = null;
  let equippedRelic: SpecialItem | null = null;

  if (pouch.craftedItem && isValuableCraftedItem(pouch.craftedItem)) {
    applyNpcValuableCraftedItemToSlot(npc, pouch.craftedItem);
    equippedCrafted = {
      ...pouch.craftedItem,
      bonuses: { ...pouch.craftedItem.bonuses },
      requirements: { ...pouch.craftedItem.requirements },
    };
  }

  if (pouch.specialItem && !pouch.specialItem.id.startsWith('eff_')) {
    const eq = (npc.equipment ??= {
      weaponTier: 'wood',
      armorTier: 'none',
      hasShield: false,
      weaponKind: 'dagger',
      specialItem: null,
    });
    const clonedRelic: SpecialItem = { ...pouch.specialItem };
    if (eq.specialItem && !eq.specialItem.id.startsWith('eff_') && eq.specialItem.id !== clonedRelic.id) {
      pushStoredRelicUnique(npc, eq.specialItem);
    }
    eq.specialItem = clonedRelic;
    equippedRelic = clonedRelic;
  }

  const triggersGoblinAscension = Boolean(
    npc.species === 'goblin' &&
      npc.goblinRole !== 'hobgoblin' &&
      (isUniqueOrRelicCraftedWeapon(equippedCrafted) || Boolean(equippedRelic))
  );

  return {
    equippedCrafted,
    equippedRelic,
    triggersGoblinAscension,
  };
}


