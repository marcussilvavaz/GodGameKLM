import type {
  Agent,
  AgentEquipment,
  ArmorTier,
  BiomeMaterialId,
  CraftedItem,
  EquipmentTier,
  FarmPlot,
  ItemRarity,
  LifeStage,
  MarketGearInventory,
  Profession,
  ResourceNode,
  Season,
  ShieldKind,
  SpecialItem,
  SpecialItemEffect,
  Structure,
  Village,
  WeaponKind,
  WorldEventTarget,
  WorldEventType,
  WorldMapData,
  WorldState,
} from '../types/world';
import {
  emitBackstageEvent,
  recordCoinDelta,
  recordLedgerFlow,
  withBackstageCause,
} from './backstageHistory';
import { isBridgeActive, isPointInWater, MOUNTAIN_BAND_Y } from './mapGenerator';
import { clearHeirloomBreakFlag } from './lifeMilestones';
import { syncAgentEquipmentSlots } from './equipmentSets';
import {
  BuiltFootprintKind,
  evaluateNaturalObstacles,
  overlapsBuiltObjects,
} from './placement';
import { addDiaryEntry } from './traits';
import { addMoodMemory } from './mood';
import { notifyProtagonistEvent } from './protagonists';
import { isSacredProphet } from './lostGod';
import { pushVillageHistory } from './villages';
import {
  addVillageMaterial,
  ALL_BIOME_MATERIAL_IDS,
  canFitInAgentBag,
  consumeVillageMaterials,
  ensureAgentBag,
  ensureVillageMaterials,
  hasVillageMaterials,
  MAX_TRAVEL_RATIONS,
  RATION_PACK_CHARGES,
} from './inventory';
import {
  applyAgentHpDelta,
  canEquip,
  clearEquipmentSlotMetadata,
  computeAgentMaxHp,
  scoreCraftedItemForAgent,
  scoreEquippedSlotForAgent,
  syncAgentHealthPct,
} from './combat';
import { getRaceForgeRarityBonus } from './races';
import {
  canAgentUseShield,
  canAgentUseWeaponKind,
  computeRepairCost,
  getActiveForgeRecipes,
  getCommonGearRequirements,
  getForgeRecipeById,
  inferArmorCategory,
  isWeaponTwoHanded,
  MATERIAL_CATALOG,
  PRICE_ANCHORS,
  RARITY_DURABILITY,
  RARITY_PRICE_MULTIPLIER,
  STRUCTURE_ECONOMY_COSTS,
  type ForgeRecipe,
} from './economyTable';
import { getWorldRules } from './worldRules';

export const FOUNDER_STARTING_COINS = 15;
export const COMING_OF_AGE_COINS = 10;

export const WELL_WOOD_COST = 10;
export const WELL_FARM_AURA_RADIUS = 260;

export const MARKET_WOOD_COST = 16;
export const MARKET_MIN_POPULATION = 6;
export const MARKET_MIN_COMPLETED_HOUSES = 2;

export const FORGE_LV1_WOOD_COST = STRUCTURE_ECONOMY_COSTS.blacksmith_forge_lv1.wood;
export const FORGE_LV1_MIN_POPULATION = STRUCTURE_ECONOMY_COSTS.blacksmith_forge_lv1.minPopulation;
export const FORGE_LV2_WOOD_COST = STRUCTURE_ECONOMY_COSTS.blacksmith_forge_lv2.wood;
export const FORGE_LV2_MIN_POPULATION = STRUCTURE_ECONOMY_COSTS.blacksmith_forge_lv2.minPopulation;

export const RATION_PRICE = 2;
export const TRAVEL_RATION_PACK_PRICE = PRICE_ANCHORS.rationPack;
export const TRAVEL_RATION_STALL_FOOD_COST = 2;
export const CAMP_TENT_PRICE = PRICE_ANCHORS.campTent;
export const MAX_STALL_TENTS = 2;
export const DUNGEON_LOOT_SELL_PRICE = 9;
export const SPARE_RELIC_SELL_PRICE = 24;
export const PELT_PRICE = 3;
export const FOOD_SURPLUS_PRICE = 2;
export const MAX_STALL_FOOD = 30;
export const MAX_STALL_PELTS = 20;
export const STONE_GEAR_COST = 12;
export const IRON_GEAR_COST = 22;
export const SHIELD_COST = 14;
export const SPECIAL_ITEM_PRICE = 42;

/**
 * Teto orgânico do estoque comunal de comida na fogueira.
 * No Outono o teto sobe de `pop * 8` para `pop * 12` para acumular reserva de Inverno.
 */
export function getVillageFoodCap(alivePop: number, season: Season): number {
  const perCapita = season === 'Outono' ? 12 : 8;
  return Math.max(24, Math.max(1, alivePop) * perCapita);
}

export const ARMOR_COST_BY_TIER: Record<Exclude<ArmorTier, 'none'>, number> = {
  wood: 8,
  stone: 14,
  iron: 24,
};

const SPECIAL_ITEM_CATALOG: Array<{
  name: string;
  effect: SpecialItemEffect;
  weaponKind?: 'sword' | 'dagger' | 'mace';
}> = [
  { name: 'Lâmina Sanguínea', effect: 'lifesteal', weaponKind: 'sword' },
  { name: 'Maça Ígnea', effect: 'fire_damage', weaponKind: 'mace' },
  { name: 'Adaga Célere', effect: 'swift', weaponKind: 'dagger' },
  { name: 'Broquel Espinhoso', effect: 'thorns' },
];

export function createDefaultEquipment(
  profession: Profession = 'Sobrevivente',
  lifeStage: LifeStage = 'adult'
): AgentEquipment {
  let weaponKind: WeaponKind = 'spear';
  if (lifeStage !== 'child' && lifeStage !== 'youth') {
    if (profession === 'Mercador') {
      weaponKind = 'dagger';
    } else if (profession === 'Construtor') {
      weaponKind = 'mace';
    }
  }
  return {
    weaponKind,
    weaponTier: 'wood',
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };
}

export function ensureAgentEquipment(agent: Agent): AgentEquipment {
  if (!agent.equipment) {
    agent.equipment = createDefaultEquipment(agent.profession, agent.lifeStage);
  }
  if (typeof agent.coins !== 'number' || !Number.isFinite(agent.coins)) {
    agent.coins = agent.lifeStage === 'child' || agent.lifeStage === 'youth' ? 0 : FOUNDER_STARTING_COINS;
  }
  if (typeof agent.carryingPelts !== 'number' || !Number.isFinite(agent.carryingPelts)) {
    agent.carryingPelts = 0;
  }
  ensureAgentBag(agent);
  // Garante regra inviolável: armas de duas mãos (arco, besta, machado de batalha) nunca convivem com escudo
  if (
    isWeaponTwoHanded(agent.equipment.weaponKind, agent.equipment.weaponTwoHanded) &&
    agent.equipment.hasShield
  ) {
    agent.equipment.hasShield = false;
  }
  return agent.equipment;
}

export function getEffectiveWeaponKind(
  agent: Pick<Agent, 'profession' | 'mastery' | 'stats' | 'lifeStage'> &
    Partial<Pick<Agent, 'equipment' | 'heldItem'>>
): WeaponKind {
  if (agent.lifeStage === 'child' || agent.lifeStage === 'youth') return 'spear';
  const eq = agent.equipment;
  if (agent.profession === 'Caçador') {
    if (eq?.weaponKind === 'bow' || eq?.weaponKind === 'crossbow') return eq.weaponKind;
    const agi = agent.stats?.agi ?? 4;
    if (agent.mastery === 'Experiente' || agent.mastery === 'Mestre' || agi >= 6) {
      return 'bow';
    }
    return eq?.weaponKind === 'sword' || eq?.weaponKind === 'dagger' ? eq.weaponKind : 'spear';
  }
  if (eq?.weaponKind) {
    return eq.weaponKind;
  }
  if (agent.profession === 'Mercador') return 'dagger';
  if (agent.profession === 'Construtor') return 'mace';
  return 'spear';
}

export function rollSpecialItem(
  nextIdCounter: { nextId: number },
  rng: () => number,
  preferredEffect?: SpecialItemEffect
): SpecialItem {
  const pool = preferredEffect
    ? SPECIAL_ITEM_CATALOG.filter((item) => item.effect === preferredEffect)
    : SPECIAL_ITEM_CATALOG;
  const pick = pool[Math.floor(rng() * pool.length)] ?? SPECIAL_ITEM_CATALOG[0];
  return {
    id: `relic_${nextIdCounter.nextId++}`,
    name: pick.name,
    effect: pick.effect,
    weaponKind: pick.weaponKind,
  };
}

function findInnerPlazaStructureSite(
  footprintKind: Extract<BuiltFootprintKind, 'water_well' | 'market_stall' | 'blacksmith_forge'>,
  rings: number[],
  village: Village,
  structures: Structure[],
  resources: ResourceNode[],
  map: WorldMapData,
  rng: () => number,
  farmPlots: FarmPlot[]
): { x: number; y: number } | null {
  const isValidSpot = (x: number, y: number, waterPad: number): boolean => {
    if (x < 120 || x > map.width - 120) return false;
    if (y < MOUNTAIN_BAND_Y + 95 || y > map.height - 120) return false;
    if (isPointInWater(x, y, map, waterPad)) return false;
    if (isBridgeActive(map.bridge) && Math.hypot(x - map.bridge.x, y - map.bridge.y) < 120) return false;
    if (overlapsBuiltObjects(x, y, footprintKind, structures, farmPlots)) return false;
    return true;
  };

  const slots = 24;
  for (const waterPad of [74, 54]) {
    for (const radius of rings) {
      const candidates: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < slots; i++) {
        const angle = (i / slots) * Math.PI * 2 + (rng() - 0.5) * 0.16;
        const x = village.centerX + Math.cos(angle) * radius;
        const y = village.centerY + Math.sin(angle) * radius * 0.78;
        if (!isValidSpot(x, y, waterPad)) continue;
        const obs = evaluateNaturalObstacles(x, y, footprintKind, resources, map.decor);
        if (obs.count === 0) {
          candidates.push({ x, y });
        }
      }
      if (candidates.length > 0) {
        return candidates[Math.floor(rng() * candidates.length)];
      }
    }
  }

  for (const waterPad of [54, 40]) {
    let best: { x: number; y: number; costScore: number; dist: number } | null = null;
    for (const radius of rings) {
      for (let i = 0; i < slots; i++) {
        const angle = (i / slots) * Math.PI * 2 + (rng() - 0.5) * 0.12;
        const x = village.centerX + Math.cos(angle) * radius;
        const y = village.centerY + Math.sin(angle) * radius * 0.78;
        if (!isValidSpot(x, y, waterPad)) continue;
        const obs = evaluateNaturalObstacles(x, y, footprintKind, resources, map.decor);
        const dist = Math.hypot(x - village.centerX, y - village.centerY);
        if (
          !best ||
          obs.costScore < best.costScore ||
          (obs.costScore === best.costScore && dist < best.dist)
        ) {
          best = { x, y, costScore: obs.costScore, dist };
        }
      }
    }
    if (best) return { x: best.x, y: best.y };
  }

  return null;
}

export function findWaterWellSite(
  village: Village,
  structures: Structure[],
  resources: ResourceNode[],
  map: WorldMapData,
  rng: () => number,
  farmPlots: FarmPlot[] = []
): { x: number; y: number } | null {
  return findInnerPlazaStructureSite(
    'water_well',
    [120, 152, 188, 228, 270],
    village,
    structures,
    resources,
    map,
    rng,
    farmPlots
  );
}

export function findMarketStallSite(
  village: Village,
  structures: Structure[],
  resources: ResourceNode[],
  map: WorldMapData,
  rng: () => number,
  farmPlots: FarmPlot[] = []
): { x: number; y: number } | null {
  return findInnerPlazaStructureSite(
    'market_stall',
    [132, 168, 208, 252, 298, 344],
    village,
    structures,
    resources,
    map,
    rng,
    farmPlots
  );
}

export function findBlacksmithForgeSite(
  village: Village,
  structures: Structure[],
  resources: ResourceNode[],
  map: WorldMapData,
  rng: () => number,
  farmPlots: FarmPlot[] = []
): { x: number; y: number } | null {
  return findInnerPlazaStructureSite(
    'blacksmith_forge',
    [185, 225, 268, 314, 360],
    village,
    structures,
    resources,
    map,
    rng,
    farmPlots
  );
}

export function getCompletedMarketStall(
  world: Pick<WorldState, 'structures'>,
  villageId: string
): Structure | undefined {
  return world.structures.find(
    (s) => s.villageId === villageId && s.kind === 'market_stall' && s.complete
  );
}

export function getCompletedBlacksmithForge(
  world: Pick<WorldState, 'structures'>,
  villageId: string
): Structure | undefined {
  return world.structures.find(
    (s) => s.villageId === villageId && s.kind === 'blacksmith_forge' && s.complete
  );
}

export function getCompletedWaterWell(
  world: Pick<WorldState, 'structures'>,
  villageId: string
): Structure | undefined {
  return world.structures.find(
    (s) => s.villageId === villageId && s.kind === 'water_well' && s.complete
  );
}

export function isNearCompletedWaterWell(
  world: Pick<WorldState, 'structures'>,
  villageId: string,
  x: number,
  y: number,
  radius = WELL_FARM_AURA_RADIUS
): boolean {
  const well = getCompletedWaterWell(world, villageId);
  if (!well) return false;
  return Math.hypot(x - well.x, y - well.y) <= radius;
}

export const MAX_STALL_GEAR_TOTAL = 6;

export interface MarketCatalogItem {
  key: keyof MarketGearInventory;
  label: string;
  count: number;
  price: number;
}

const MARKET_GEAR_DISTRIBUTION_ORDER: Array<keyof MarketGearInventory> = [
  'stoneWeapons',
  'woodArmor',
  'shields',
  'stoneArmor',
  'ironWeapons',
  'ironArmor',
];

function createEmptyGearInventory(): MarketGearInventory {
  return {
    stoneWeapons: 0,
    ironWeapons: 0,
    woodArmor: 0,
    stoneArmor: 0,
    ironArmor: 0,
    shields: 0,
  };
}

function sanitizeGearInventory(
  raw: Partial<MarketGearInventory> | undefined
): MarketGearInventory {
  const clean = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;
  return {
    stoneWeapons: clean(raw?.stoneWeapons),
    ironWeapons: clean(raw?.ironWeapons),
    woodArmor: clean(raw?.woodArmor),
    stoneArmor: clean(raw?.stoneArmor),
    ironArmor: clean(raw?.ironArmor),
    shields: clean(raw?.shields),
  };
}

export function getMarketGearInventoryTotal(inv: MarketGearInventory): number {
  return (
    inv.stoneWeapons +
    inv.ironWeapons +
    inv.woodArmor +
    inv.stoneArmor +
    inv.ironArmor +
    inv.shields
  );
}

function distributeExtraGearSlots(inv: MarketGearInventory, extra: number): void {
  let remaining = extra;
  // 1ª passada: prioriza preencher categorias zeradas para manter sortimento real na banca
  for (const key of MARKET_GEAR_DISTRIBUTION_ORDER) {
    if (remaining <= 0) return;
    if (inv[key] === 0) {
      inv[key] += 1;
      remaining -= 1;
    }
  }
  // 2ª passada: distribui excedente em rodízio
  let cursor = 0;
  while (remaining > 0) {
    const key = MARKET_GEAR_DISTRIBUTION_ORDER[cursor % MARKET_GEAR_DISTRIBUTION_ORDER.length];
    inv[key] += 1;
    remaining -= 1;
    cursor += 1;
  }
}

export function syncMarketGearStockTotal(stall: Structure): number {
  const inv = sanitizeGearInventory(stall.stallGearInventory);
  stall.stallGearInventory = inv;
  const total = getMarketGearInventoryTotal(inv);
  stall.stallGearStock = total;
  return total;
}

/**
 * Garante que a Barraquinha possua estoque itemizado coerente com `stallGearStock`
 * (reconcilia saves legados ou ajustes manuais de `stallGearStock`).
 */
export function ensureMarketGearInventory(stall: Structure): MarketGearInventory {
  const hadInventory = Boolean(stall.stallGearInventory);
  const inv = sanitizeGearInventory(stall.stallGearInventory);
  const currentTotal = getMarketGearInventoryTotal(inv);
  const rawStock =
    typeof stall.stallGearStock === 'number' && Number.isFinite(stall.stallGearStock)
      ? Math.max(0, Math.floor(stall.stallGearStock))
      : currentTotal;

  if (!hadInventory && rawStock > 0) {
    distributeExtraGearSlots(inv, rawStock);
  } else if (rawStock === 0 && currentTotal > 0) {
    inv.stoneWeapons = 0;
    inv.ironWeapons = 0;
    inv.woodArmor = 0;
    inv.stoneArmor = 0;
    inv.ironArmor = 0;
    inv.shields = 0;
  } else if (rawStock > currentTotal) {
    distributeExtraGearSlots(inv, rawStock - currentTotal);
  }

  stall.stallGearInventory = inv;
  stall.stallGearStock = getMarketGearInventoryTotal(inv);
  return inv;
}

/**
 * Lista somente os equipamentos atualmente disponíveis na Barraquinha (função pura para UI).
 */
export function getMarketStallCatalogItems(stall: Structure): MarketCatalogItem[] {
  const inv = stall.stallGearInventory
    ? sanitizeGearInventory(stall.stallGearInventory)
    : (() => {
        const derived = createEmptyGearInventory();
        const rawStock =
          typeof stall.stallGearStock === 'number' && Number.isFinite(stall.stallGearStock)
            ? Math.max(0, Math.floor(stall.stallGearStock))
            : 0;
        if (rawStock > 0) distributeExtraGearSlots(derived, rawStock);
        return derived;
      })();

  const entries: MarketCatalogItem[] = [
    { key: 'stoneWeapons', label: 'Arma Pedra', count: inv.stoneWeapons, price: STONE_GEAR_COST },
    { key: 'ironWeapons', label: 'Arma Ferro', count: inv.ironWeapons, price: IRON_GEAR_COST },
    { key: 'woodArmor', label: 'Armad. Madeira', count: inv.woodArmor, price: ARMOR_COST_BY_TIER.wood },
    { key: 'stoneArmor', label: 'Armad. Pedra', count: inv.stoneArmor, price: ARMOR_COST_BY_TIER.stone },
    { key: 'ironArmor', label: 'Armad. Ferro', count: inv.ironArmor, price: ARMOR_COST_BY_TIER.iron },
    { key: 'shields', label: 'Escudo', count: inv.shields, price: SHIELD_COST },
  ];

  return entries.filter((item) => item.count > 0);
}

export function initializeMarketStallInventory(
  stall: Structure,
  world: Pick<WorldState, 'nextId'>,
  rng: () => number
): void {
  stall.stallCoins = 35;
  recordCoinDelta('lifecycle_spawn', 35);
  stall.stallFood = 8;
  stall.stallPelts = 2;
  recordLedgerFlow('food', 'created', 'external', 'stall', 8, 'stall_initial_stock', {
    villageId: stall.villageId,
  });
  recordLedgerFlow('pelts', 'created', 'external', 'stall', 2, 'stall_initial_stock', {
    villageId: stall.villageId,
  });
  stall.stallGearInventory = {
    stoneWeapons: 1,
    ironWeapons: 0,
    woodArmor: 1,
    stoneArmor: 1,
    ironArmor: 0,
    shields: 1,
  };
  stall.stallGearStock = getMarketGearInventoryTotal(stall.stallGearInventory);
  stall.stallTents = MAX_STALL_TENTS;
  stall.stallSpecialItem = rng() < 0.35 ? rollSpecialItem(world, rng) : null;
  stall.stallCraftedItems = stall.stallCraftedItems ?? [];
}

export function restockMarketStallDaily(
  stall: Structure,
  village: Village,
  world: Pick<WorldState, 'nextId'>,
  rng: () => number
): void {
  if (!stall.complete || stall.kind !== 'market_stall') return;
  const coins = stall.stallCoins ?? 0;
  const inv = ensureMarketGearInventory(stall);
  const food = stall.stallFood ?? 0;
  const tents = stall.stallTents ?? 0;

  // Reposição leve de caravana/trocas regionais respeitando os tetos reais da Barraquinha
  if (coins < 26) {
    const nextCoins = Math.min(80, coins + 10);
    stall.stallCoins = nextCoins;
    recordCoinDelta('stall_trade', nextCoins - coins);
  }
  let gearTotal = getMarketGearInventoryTotal(inv);
  if (gearTotal < MAX_STALL_GEAR_TOTAL) {
    const restockPlan: Array<{ key: keyof MarketGearInventory; target: number }> = [
      { key: 'stoneWeapons', target: 1 },
      { key: 'woodArmor', target: 1 },
      { key: 'shields', target: 1 },
      { key: 'stoneArmor', target: 1 },
      { key: 'ironWeapons', target: 1 },
      { key: 'ironArmor', target: 1 },
      { key: 'stoneWeapons', target: 2 },
      { key: 'woodArmor', target: 2 },
    ];
    let added = 0;
    for (const slot of restockPlan) {
      if (added >= 2 || gearTotal >= MAX_STALL_GEAR_TOTAL) break;
      if (inv[slot.key] < slot.target) {
        inv[slot.key] += 1;
        gearTotal += 1;
        added += 1;
      }
    }
    syncMarketGearStockTotal(stall);
  }
  if (tents < MAX_STALL_TENTS) {
    stall.stallTents = Math.min(MAX_STALL_TENTS, tents + 1);
  } else if (tents > MAX_STALL_TENTS) {
    stall.stallTents = MAX_STALL_TENTS;
  }
  if (food < 4 && village.food > 14) {
    const moved = Math.min(3, Math.floor((village.food - 12) / 2), Math.max(0, MAX_STALL_FOOD - food));
    if (moved > 0) {
      village.food -= moved;
      const nextStallFood = Math.min(MAX_STALL_FOOD, food + moved);
      const accepted = nextStallFood - food;
      stall.stallFood = nextStallFood;
      if (accepted > 0) {
        recordLedgerFlow('food', 'transfer', 'village_stock', 'stall', accepted, 'stall_restock', {
          villageId: village.id,
        });
      }
      if (moved - accepted > 0) {
        recordLedgerFlow('food', 'discarded_overflow', 'village_stock', 'external', moved - accepted, 'stall_food_cap', {
          villageId: village.id,
        });
      }
    }
  } else if (food < 3) {
    const nextStallFood = Math.min(MAX_STALL_FOOD, food + 2);
    const added = nextStallFood - food;
    stall.stallFood = nextStallFood;
    if (added > 0) {
      recordLedgerFlow('food', 'created', 'external', 'stall', added, 'stall_regional_restock', {
        villageId: village.id,
      });
    }
  } else if (food > MAX_STALL_FOOD) {
    recordLedgerFlow('food', 'discarded_overflow', 'stall', 'external', food - MAX_STALL_FOOD, 'stall_food_clamp', {
      villageId: village.id,
    });
    stall.stallFood = MAX_STALL_FOOD;
  }
  if ((stall.stallPelts ?? 0) > MAX_STALL_PELTS) {
    const excessPelts = (stall.stallPelts ?? 0) - MAX_STALL_PELTS;
    recordLedgerFlow('pelts', 'discarded_overflow', 'stall', 'external', excessPelts, 'stall_pelts_clamp', {
      villageId: village.id,
    });
    stall.stallPelts = MAX_STALL_PELTS;
  }

  if (!stall.stallSpecialItem && rng() < 0.14) {
    stall.stallSpecialItem = rollSpecialItem(world, rng);
  }
}

export interface DeliverySettlement {
  foodToCommunal: number;
  surplusFoodSold: number;
  peltsSold: number;
  peltsStored: number;
  materialsDeposited: number;
  lootSold: number;
  relicSold: boolean;
  craftedSold: boolean;
  coinsEarned: number;
}

/**
 * Liquidação híbrida ao entregar na aldeia/fogueira:
 * 1) Preserva a reserva comunal gratuita (`village.food`) até o patamar mínimo da população.
 * 2) Excedente alimentar e peles brutas (`carryingPelts`) abastecem a Barraquinha do Mercador
 *    em troca de moedas (usando o caixa rotativo da barraquinha).
 */
export function settleAgentDelivery(
  agent: Agent,
  village: Village,
  marketStall: Structure | undefined,
  world: WorldState,
  rng: () => number,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): DeliverySettlement {
  ensureAgentEquipment(agent);

  const alivePop = Math.max(
    1,
    world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === village.id).length
  );
  const communalFloor = Math.max(12, alivePop * 4);
  const villageFoodCap = getVillageFoodCap(alivePop, world.time.season);

  let foodToCommunal = 0;
  let surplusFoodSold = 0;
  let peltsSold = 0;
  let peltsStored = 0;
  let materialsDeposited = 0;
  let lootSold = 0;
  let relicSold = false;
  let craftedSold = false;
  let coinsEarned = 0;

  const bag = ensureAgentBag(agent);
  const carriedFood = Math.max(0, Math.floor(agent.carryingFood));
  const carriedWood = Math.max(0, Math.floor(agent.carryingWood));
  const carriedPelts = Math.max(0, Math.floor(agent.carryingPelts ?? 0));

  if (carriedFood > 0) {
    const deficit = Math.max(0, communalFloor - Math.floor(village.food));
    const villageRoom = Math.max(0, villageFoodCap - Math.floor(village.food));
    const toCommunal = marketStall?.complete
      ? Math.min(carriedFood, deficit, villageRoom)
      : Math.min(carriedFood, villageRoom);
    const surplus = Math.max(0, carriedFood - toCommunal);

    if (toCommunal > 0) {
      village.food += toCommunal;
      foodToCommunal = toCommunal;
      recordLedgerFlow('food', 'transfer', 'agent_carry', 'village_stock', toCommunal, 'agent_delivery', {
        entityId: agent.id,
        villageId: village.id,
      });
    }

    let foodAccounted = toCommunal;
    if (surplus > 0 && marketStall?.complete) {
      const stallFoodRoom = Math.max(0, MAX_STALL_FOOD - (marketStall.stallFood ?? 0));
      const soldToStall = Math.min(surplus, stallFoodRoom);
      if (soldToStall > 0) {
        marketStall.stallFood = (marketStall.stallFood ?? 0) + soldToStall;
        surplusFoodSold = soldToStall;
        foodAccounted += soldToStall;
        recordLedgerFlow('food', 'transfer', 'agent_carry', 'stall', soldToStall, 'agent_delivery_surplus_stall', {
          entityId: agent.id,
          villageId: village.id,
        });
        const availableCoins = marketStall.stallCoins ?? 0;
        const payout = Math.min(availableCoins, soldToStall * FOOD_SURPLUS_PRICE);
        marketStall.stallCoins = availableCoins - payout;
        coinsEarned += payout;
      }
      const leftoverFood = surplus - soldToStall;
      if (leftoverFood > 0) {
        const extraRoom = Math.max(0, villageFoodCap - Math.floor(village.food));
        const accepted = Math.min(leftoverFood, extraRoom);
        if (accepted > 0) {
          village.food += accepted;
          foodToCommunal += accepted;
          foodAccounted += accepted;
          recordLedgerFlow('food', 'transfer', 'agent_carry', 'village_stock', accepted, 'agent_delivery_leftover', {
            entityId: agent.id,
            villageId: village.id,
          });
        }
      }
    }
    const foodOverflow = carriedFood - foodAccounted;
    if (foodOverflow > 0) {
      recordLedgerFlow('food', 'discarded_overflow', 'agent_carry', 'external', foodOverflow, 'delivery_food_cap_overflow', {
        entityId: agent.id,
        villageId: village.id,
      });
    }
    if (agent.carryingFood - carriedFood > 0) {
      recordLedgerFlow('food', 'discarded_overflow', 'agent_carry', 'external', agent.carryingFood - carriedFood, 'delivery_food_fractional_clear', {
        entityId: agent.id,
        villageId: village.id,
      });
    }
    agent.carryingFood = 0;
  }

  if (carriedWood > 0) {
    village.wood += carriedWood;
    recordLedgerFlow('wood', 'transfer', 'agent_carry', 'village_stock', carriedWood, 'agent_delivery', {
      entityId: agent.id,
      villageId: village.id,
    });
    if (agent.carryingWood - carriedWood > 0) {
      recordLedgerFlow('wood', 'discarded_overflow', 'agent_carry', 'external', agent.carryingWood - carriedWood, 'delivery_wood_fractional_clear', {
        entityId: agent.id,
        villageId: village.id,
      });
    }
    agent.carryingWood = 0;
    if (marketStall?.complete && carriedWood >= 2 && (marketStall.stallCoins ?? 0) >= 2) {
      const stipend = Math.min(2, marketStall.stallCoins ?? 0);
      marketStall.stallCoins = (marketStall.stallCoins ?? 0) - stipend;
      coinsEarned += stipend;
    }
  }

  if (carriedPelts > 0) {
    let peltsAccounted = 0;
    if (marketStall?.complete) {
      const stallPeltRoom = Math.max(0, MAX_STALL_PELTS - (marketStall.stallPelts ?? 0));
      const soldPelts = Math.min(carriedPelts, stallPeltRoom);
      if (soldPelts > 0) {
        marketStall.stallPelts = (marketStall.stallPelts ?? 0) + soldPelts;
        peltsAccounted += soldPelts;
        recordLedgerFlow('pelts', 'transfer', 'agent_carry', 'stall', soldPelts, 'agent_delivery_pelts_stall', {
          entityId: agent.id,
          villageId: village.id,
        });
        const availableCoins = marketStall.stallCoins ?? 0;
        const payout = Math.min(availableCoins, soldPelts * PELT_PRICE);
        marketStall.stallCoins = availableCoins - payout;
        peltsSold = soldPelts;
        coinsEarned += payout;
      }
      const leftoverPelts = carriedPelts - soldPelts;
      if (leftoverPelts > 0) {
        const villagePeltRoom = Math.max(0, MAX_STALL_PELTS - (village.pelts ?? 0));
        const stored = Math.min(leftoverPelts, villagePeltRoom);
        if (stored > 0) {
          village.pelts = (village.pelts ?? 0) + stored;
          peltsStored = stored;
          peltsAccounted += stored;
          recordLedgerFlow('pelts', 'transfer', 'agent_carry', 'village_stock', stored, 'agent_delivery_pelts_village', {
            entityId: agent.id,
            villageId: village.id,
          });
        }
      }
    } else {
      const villagePeltRoom = Math.max(0, MAX_STALL_PELTS - (village.pelts ?? 0));
      const stored = Math.min(carriedPelts, villagePeltRoom);
      if (stored > 0) {
        village.pelts = (village.pelts ?? 0) + stored;
        peltsStored = stored;
        peltsAccounted += stored;
        recordLedgerFlow('pelts', 'transfer', 'agent_carry', 'village_stock', stored, 'agent_delivery_pelts_village', {
          entityId: agent.id,
          villageId: village.id,
        });
      }
    }
    const peltOverflow = carriedPelts - peltsAccounted;
    if (peltOverflow > 0) {
      recordLedgerFlow('pelts', 'discarded_overflow', 'agent_carry', 'external', peltOverflow, 'delivery_pelts_cap_overflow', {
        entityId: agent.id,
        villageId: village.id,
      });
    }
    if ((agent.carryingPelts ?? 0) - carriedPelts > 0) {
      recordLedgerFlow('pelts', 'discarded_overflow', 'agent_carry', 'external', (agent.carryingPelts ?? 0) - carriedPelts, 'delivery_pelts_fractional_clear', {
        entityId: agent.id,
        villageId: village.id,
      });
    }
    agent.carryingPelts = 0;
  }

  // Liquidação de espólios de masmorra e relíquia sobressalente na Barraquinha (apenas se concluída e com caixa)
  if (bag.dungeonLoot > 0 && marketStall?.complete) {
    const unitPrice = DUNGEON_LOOT_SELL_PRICE;
    const availableCoins = marketStall.stallCoins ?? 0;
    const maxPayable = Math.floor(availableCoins / unitPrice);
    const sold = Math.min(bag.dungeonLoot, Math.max(0, maxPayable));
    if (sold > 0) {
      const payout = sold * unitPrice;
      marketStall.stallCoins = availableCoins - payout;
      coinsEarned += payout;
      lootSold = sold;
      bag.dungeonLoot -= sold;
    }
  }

  if (bag.spareRelic && marketStall?.complete && !marketStall.stallSpecialItem) {
    const relic = bag.spareRelic;
    const availableCoins = marketStall.stallCoins ?? 0;
    const payout = Math.min(availableCoins, SPARE_RELIC_SELL_PRICE);
    if (payout > 0) {
      bag.spareRelic = null;
      relicSold = true;
      marketStall.stallCoins = availableCoins - payout;
      coinsEarned += payout;
      marketStall.stallSpecialItem = relic;
      emitEvent?.(
        'trade',
        `${agent.name} vendeu a relíquia sobressalente ${relic.name} na barraquinha por ${payout} moedas!`,
        { agentId: agent.id, structureId: marketStall.id, x: agent.x, y: agent.y }
      );
    }
  }

  // Depósito automático de materiais por bioma da bolsa no estoque comunal da vila
  if (bag.materials) {
    ensureVillageMaterials(village);
    for (const matId of ALL_BIOME_MATERIAL_IDS) {
      const qty = Math.max(0, Math.floor(bag.materials[matId] ?? 0));
      if (qty <= 0) continue;
      addVillageMaterial(village, matId, qty);
      materialsDeposited += qty;
      bag.materials[matId] = 0;
      const tier = MATERIAL_CATALOG[matId]?.tier ?? 1;
      if (marketStall?.complete && tier >= 2 && (marketStall.stallCoins ?? 0) >= 2) {
        const stipend = Math.min(marketStall.stallCoins ?? 0, qty * (tier === 3 ? 2 : 1));
        if (stipend > 0) {
          marketStall.stallCoins = (marketStall.stallCoins ?? 0) - stipend;
          coinsEarned += stipend;
        }
      }
    }
    bag.materials = {};
  }

  // Venda de item forjado/loot sobressalente que o agente não pôde equipar (sem descarte silencioso nem inflação)
  if (bag.spareCraftedItem && marketStall?.complete) {
    const spare = bag.spareCraftedItem;
    marketStall.stallCraftedItems = marketStall.stallCraftedItems ?? [];
    if (marketStall.stallCraftedItems.length >= PRICE_ANCHORS.maxStallCraftedShowcase) {
      recycleExcessMarketItems(marketStall, village);
    }
    const availableCoins = marketStall.stallCoins ?? 0;
    const desiredPayout = Math.max(4, Math.round(spare.baseValue * 0.65));
    const payout = Math.min(availableCoins, desiredPayout);
    if (
      payout > 0 &&
      marketStall.stallCraftedItems.length < PRICE_ANCHORS.maxStallCraftedShowcase
    ) {
      bag.spareCraftedItem = null;
      craftedSold = true;
      marketStall.stallCoins = availableCoins - payout;
      coinsEarned += payout;
      marketStall.stallCraftedItems.push(spare);
      withBackstageCause(
        'economy',
        'stall_trade_completed',
        {
          actorId: agent.id,
          targetId: marketStall.id,
          villageId: village.id,
          time: world.time,
          summary: `${agent.name} vendeu ${spare.name} na barraca por ${payout} moedas`,
          data: { payout, rarity: spare.rarity },
        },
        () => {
          emitEvent?.(
            'trade',
            `${agent.name} negociou ${spare.name} (${spare.rarity}) na barraquinha por ${payout} moedas.`,
            { agentId: agent.id, structureId: marketStall.id, x: agent.x, y: agent.y }
          );
        }
      );
    }
  }

  if (coinsEarned > 0) {
    agent.coins += coinsEarned;
    if (
      emitEvent &&
      !relicSold &&
      !craftedSold &&
      (lootSold > 0 || ((peltsSold >= 2 || surplusFoodSold >= 3) && rng() < 0.25))
    ) {
      const what =
        lootSold > 0
          ? `${lootSold} tesouro(s) de masmorra`
          : peltsSold > 0
            ? `${peltsSold} pele(s)`
            : `${surplusFoodSold} excedentes`;
      withBackstageCause(
        'economy',
        'stall_trade_completed',
        {
          actorId: agent.id,
          targetId: marketStall?.id,
          villageId: village.id,
          time: world.time,
          summary: `${agent.name} negociou ${what} por ${coinsEarned} moedas`,
          data: { coinsEarned, lootSold, peltsSold, surplusFoodSold },
        },
        () => {
          emitEvent(
            'trade',
            `${agent.name} negociou ${what} na barraca e ganhou ${coinsEarned} moedas.`,
            { agentId: agent.id, structureId: marketStall?.id, x: agent.x, y: agent.y }
          );
        }
      );
    }
  }

  return {
    foodToCommunal,
    surplusFoodSold,
    peltsSold,
    peltsStored,
    materialsDeposited,
    lootSold,
    relicSold,
    craftedSold,
    coinsEarned,
  };
}

export function tryBuyReinforcedRation(
  agent: Agent,
  marketStall: Structure | undefined
): boolean {
  if (!marketStall?.complete || marketStall.kind !== 'market_stall') return false;
  ensureAgentEquipment(agent);
  const stock = marketStall.stallFood ?? 0;
  if (stock <= 0 || agent.coins < RATION_PRICE) return false;

  agent.coins -= RATION_PRICE;
  marketStall.stallFood = stock - 1;
  marketStall.stallCoins = (marketStall.stallCoins ?? 0) + RATION_PRICE;
  recordLedgerFlow('food', 'consumed', 'stall', 'external', 1, 'market_ration_bought', {
    entityId: agent.id,
    villageId: marketStall.villageId,
  });
  return true;
}

/**
 * Compra de Pacote de Ração de Viagem na Barraquinha (`6 moedas`, `4 cargas`, consome `2` de `stallFood`).
 */
export function tryBuyTravelRationPack(
  agent: Agent,
  marketStall: Structure | undefined
): boolean {
  if (!marketStall?.complete || marketStall.kind !== 'market_stall') return false;
  if (agent.lifeStage === 'child' || agent.lifeStage === 'youth') return false;
  ensureAgentEquipment(agent);
  const bag = ensureAgentBag(agent);
  const stock = marketStall.stallFood ?? 0;
  if (
    stock < TRAVEL_RATION_STALL_FOOD_COST ||
    agent.coins < TRAVEL_RATION_PACK_PRICE ||
    bag.travelRations >= MAX_TRAVEL_RATIONS ||
    !canFitInAgentBag(agent, 'rations', RATION_PACK_CHARGES)
  ) {
    return false;
  }

  agent.coins -= TRAVEL_RATION_PACK_PRICE;
  marketStall.stallFood = stock - TRAVEL_RATION_STALL_FOOD_COST;
  marketStall.stallCoins = (marketStall.stallCoins ?? 0) + TRAVEL_RATION_PACK_PRICE;
  recordLedgerFlow('food', 'consumed', 'stall', 'external', TRAVEL_RATION_STALL_FOOD_COST, 'travel_ration_pack_bought', {
    entityId: agent.id,
    villageId: marketStall.villageId,
  });
  bag.travelRations = Math.min(MAX_TRAVEL_RATIONS, bag.travelRations + RATION_PACK_CHARGES);
  return true;
}

/**
 * Compra de Barraca de Acampamento na Barraquinha (`16 moedas`, priorizada após arma de pedra).
 */
export function tryBuyCampTent(
  agent: Agent,
  marketStall: Structure | undefined,
  world: WorldState,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): boolean {
  if (!marketStall?.complete || marketStall.kind !== 'market_stall') return false;
  if (agent.lifeStage !== 'adult') return false;
  const eq = ensureAgentEquipment(agent);
  const bag = ensureAgentBag(agent);
  const tents = marketStall.stallTents ?? 0;
  if (
    bag.hasCampTent ||
    tents <= 0 ||
    eq.weaponTier === 'wood' ||
    agent.coins < CAMP_TENT_PRICE + RATION_PRICE ||
    !canFitInAgentBag(agent, 'tent', 1)
  ) {
    return false;
  }

  agent.coins -= CAMP_TENT_PRICE;
  marketStall.stallTents = tents - 1;
  marketStall.stallCoins = (marketStall.stallCoins ?? 0) + CAMP_TENT_PRICE;
  bag.hasCampTent = true;

  addDiaryEntry(
    agent,
    world.time,
    `Comprou uma barraca de acampamento na barraquinha para expedições longas.`,
    'milestone'
  );
  emitEvent?.(
    'trade',
    `${agent.name} adquiriu uma barraca de acampamento na barraca por ${CAMP_TENT_PRICE} moedas.`,
    { agentId: agent.id, structureId: marketStall.id, x: agent.x, y: agent.y }
  );
  return true;
}

/**
 * Abastecimento autônomo de expedição na Barraquinha (barraca + pacote de ração de viagem).
 */
export function tryBuyExpeditionSupplies(
  agent: Agent,
  marketStall: Structure | undefined,
  world: WorldState,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): { boughtTent: boolean; boughtRations: boolean } {
  if (!marketStall?.complete || agent.lifeStage !== 'adult') {
    return { boughtTent: false, boughtRations: false };
  }
  const bag = ensureAgentBag(agent);
  const explorerAffinity =
    agent.profession === 'Caçador' ||
    agent.personality === 'Corajoso' ||
    agent.personality === 'Curioso' ||
    agent.personality === 'Ambicioso';

  let boughtTent = false;
  if (explorerAffinity || agent.coins >= CAMP_TENT_PRICE + TRAVEL_RATION_PACK_PRICE) {
    boughtTent = tryBuyCampTent(agent, marketStall, world, emitEvent);
  }

  let boughtRations = false;
  if (bag.travelRations <= 2) {
    boughtRations = tryBuyTravelRationPack(agent, marketStall);
  }

  return { boughtTent, boughtRations };
}

export interface GearUpgradeResult {
  upgraded: boolean;
  description: string | null;
  spentCoins: number;
}

function pickPreferredMeleeOrHunterWeapon(agent: Agent): WeaponKind {
  if (agent.profession === 'Caçador') {
    return getEffectiveWeaponKind(agent);
  }
  if (agent.profession === 'Mercador') return 'dagger';
  if (agent.profession === 'Construtor') return 'mace';
  if (agent.personality === 'Corajoso' || agent.personality === 'Ambicioso') return 'sword';
  if (agent.personality === 'Curioso') return 'dagger';
  return 'sword';
}

/**
 * Evolução autônoma de equipamento na barraquinha (sem UI de crafting manual):
 * - Crianças não compram equipamento bélico.
 * - Compra apenas quando há `stallGearStock` e moedas suficientes (preservando uma pequena reserva de 2 moedas para ração).
 */
export function tryAutonomousGearUpgrade(
  agent: Agent,
  marketStall: Structure | undefined,
  world: WorldState,
  _rng: () => number,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): GearUpgradeResult {
  if (!marketStall?.complete || marketStall.kind !== 'market_stall') {
    return { upgraded: false, description: null, spentCoins: 0 };
  }
  if (agent.lifeStage === 'child' || agent.lifeStage === 'youth') {
    return { upgraded: false, description: null, spentCoins: 0 };
  }

  const eq = ensureAgentEquipment(agent);
  const rationReserve = RATION_PRICE;
  const rules = getWorldRules(world);

  // 1. Item especial raro exposto na barraca
  if (
    marketStall.stallSpecialItem &&
    !eq.specialItem &&
    agent.coins >= SPECIAL_ITEM_PRICE + rationReserve
  ) {
    const relic = marketStall.stallSpecialItem;
    marketStall.stallSpecialItem = null;
    agent.coins -= SPECIAL_ITEM_PRICE;
    marketStall.stallCoins = (marketStall.stallCoins ?? 0) + SPECIAL_ITEM_PRICE;
    eq.specialItem = relic;
    if (
      relic.weaponKind &&
      (!rules.strictClassProficiency || canAgentUseWeaponKind(agent, relic.weaponKind)) &&
      !isWeaponTwoHanded(getEffectiveWeaponKind(agent), eq.weaponTwoHanded)
    ) {
      eq.weaponKind = relic.weaponKind;
      if (eq.weaponTier === 'wood') eq.weaponTier = 'stone';
    }
    if (
      relic.effect === 'thorns' &&
      (!rules.strictClassProficiency || canAgentUseShield(agent, 'shield')) &&
      !isWeaponTwoHanded(eq.weaponKind, eq.weaponTwoHanded)
    ) {
      eq.hasShield = true;
    }

    addDiaryEntry(
      agent,
      world.time,
      `Adquiriu o item raro ${relic.name} na barraquinha da aldeia.`,
      'milestone'
    );
    notifyProtagonistEvent(
      world,
      agent,
      'milestone',
      `${agent.name} adquiriu a relíquia ${relic.name}!`
    );
    emitEvent?.(
      'trade',
      `${agent.name} comprou ${relic.name} na barraca por ${SPECIAL_ITEM_PRICE} moedas!`,
      { agentId: agent.id, structureId: marketStall.id, x: agent.x, y: agent.y }
    );
    return { upgraded: true, description: relic.name, spentCoins: SPECIAL_ITEM_PRICE };
  }

  // 1b. Vitrine unificada de itens forjados na Barraquinha (inclui consumo real de `slot: 'tool'`)
  if (Array.isArray(marketStall.stallCraftedItems) && marketStall.stallCraftedItems.length > 0) {
    let bestIdx = -1;
    let bestGain = 0;
    for (let i = 0; i < marketStall.stallCraftedItems.length; i++) {
      const item = marketStall.stallCraftedItems[i];
      if (agent.coins < item.price + rationReserve) continue;
      if (item.slot === 'tool') {
        const canBenefit =
          (item.bonuses.maxHpBonus && agent.stats.vig < 10) ||
          (item.bonuses.workSpeedBonus && agent.stats.ast < 10) ||
          Boolean(item.specialEffect && !eq.specialItem);
        if (!canBenefit) continue;
        const toolGain = 14 + (item.rarity === 'Lendário' ? 12 : item.rarity === 'Raro' ? 6 : 0);
        if (toolGain > bestGain) {
          bestGain = toolGain;
          bestIdx = i;
        }
        continue;
      }
      if (!canEquip(agent, item, { strictClassProficiency: rules.strictClassProficiency }).ok) continue;
      const gain = scoreCraftedItemForAgent(agent, item) - scoreEquippedSlotForAgent(agent, item.slot);
      if (gain > bestGain) {
        bestGain = gain;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      const [chosen] = marketStall.stallCraftedItems.splice(bestIdx, 1);
      agent.coins -= chosen.price;
      marketStall.stallCoins = (marketStall.stallCoins ?? 0) + chosen.price;

      if (chosen.slot === 'tool') {
        const prevMax = agent.maxHp;
        if (chosen.bonuses.maxHpBonus && agent.stats.vig < 10) {
          agent.stats.vig = Math.min(10, agent.stats.vig + 1);
        }
        if (chosen.bonuses.workSpeedBonus && agent.stats.ast < 10) {
          agent.stats.ast = Math.min(10, agent.stats.ast + 1);
        }
        agent.maxHp = computeAgentMaxHp(agent);
        const healBoost = Math.max(
          chosen.bonuses.maxHpBonus ?? 0,
          agent.maxHp > prevMax ? agent.maxHp - prevMax : 6
        );
        applyAgentHpDelta(agent, healBoost);
        agent.needs.energy = Math.min(100, agent.needs.energy + 25);
        if (chosen.specialEffect && !eq.specialItem) {
          eq.specialItem = {
            id: `eff_${chosen.id}`,
            name: chosen.name,
            effect: chosen.specialEffect,
          };
        }
      } else if (chosen.slot === 'weapon') {
        const replacingSpecial = Boolean(
          eq.specialItem &&
            (eq.specialItem.id.startsWith('eff_') || eq.specialItem.name === eq.weaponName)
        );
        clearEquipmentSlotMetadata(eq, 'weapon');
        eq.weaponTier = chosen.tier;
        if (chosen.weaponKind) {
          eq.weaponKind = chosen.weaponKind;
        }
        const twoHanded = isWeaponTwoHanded(chosen.weaponKind, chosen.twoHanded);
        eq.weaponTwoHanded = twoHanded;
        eq.weaponDamageDie = chosen.damageDie;
        if (twoHanded) {
          clearEquipmentSlotMetadata(eq, 'shield');
        }
        eq.weaponRarity = chosen.rarity;
        eq.weaponName = chosen.name;
        eq.weaponCraftedBy = chosen.craftedByName;
        eq.weaponDurability = chosen.durability;
        eq.weaponMaxDurability = chosen.maxDurability;
        eq.weaponBonuses = { ...chosen.bonuses };
        eq.weaponRequirements = { ...chosen.requirements };
        eq.weaponSpriteKey = chosen.spriteKey;
        eq.weaponHeirloomFrom = chosen.heirloomFromName;
        if (chosen.specialEffect && (!eq.specialItem || replacingSpecial)) {
          eq.specialItem = {
            id: `eff_${chosen.id}`,
            name: chosen.name,
            effect: chosen.specialEffect,
            weaponKind:
              chosen.weaponKind === 'sword' ||
              chosen.weaponKind === 'dagger' ||
              chosen.weaponKind === 'mace'
                ? chosen.weaponKind
                : undefined,
          };
        } else if (replacingSpecial) {
          eq.specialItem = null;
        }
        syncAgentEquipmentSlots(agent, 'weapon');
      } else if (chosen.slot === 'armor') {
        clearEquipmentSlotMetadata(eq, 'armor');
        eq.armorTier = chosen.tier;
        eq.armorCategory = inferArmorCategory(chosen);
        eq.armorSpriteKey = chosen.spriteKey;
        eq.armorRarity = chosen.rarity;
        eq.armorName = chosen.name;
        eq.armorCraftedBy = chosen.craftedByName;
        eq.armorDurability = chosen.durability;
        eq.armorMaxDurability = chosen.maxDurability;
        eq.armorBonuses = { ...chosen.bonuses };
        eq.armorRequirements = { ...chosen.requirements };
        eq.armorHeirloomFrom = chosen.heirloomFromName;
        syncAgentEquipmentSlots(agent, 'armor');
        const prevMax = agent.maxHp;
        agent.maxHp = computeAgentMaxHp(agent);
        if (agent.maxHp > prevMax) {
          applyAgentHpDelta(agent, agent.maxHp - prevMax);
        } else if (agent.hp > agent.maxHp) {
          agent.hp = agent.maxHp;
          syncAgentHealthPct(agent);
        }
      } else if (chosen.slot === 'shield') {
        clearEquipmentSlotMetadata(eq, 'shield');
        eq.hasShield = true;
        eq.shieldKind =
          chosen.shieldKind ??
          (chosen.spriteKey === 'offhand_buckler' ? 'buckler' : 'shield');
        eq.shieldSpriteKey = chosen.spriteKey ?? 'offhand_shield';
        eq.shieldRarity = chosen.rarity;
        eq.shieldName = chosen.name;
        eq.shieldCraftedBy = chosen.craftedByName;
        eq.shieldDurability = chosen.durability;
        eq.shieldMaxDurability = chosen.maxDurability;
        eq.shieldBonuses = { ...chosen.bonuses };
        eq.shieldRequirements = { ...chosen.requirements };
        eq.shieldHeirloomFrom = chosen.heirloomFromName;
        syncAgentEquipmentSlots(agent, 'shield');
      }

      const byLabel = chosen.craftedByName ? ` (Forjado por ${chosen.craftedByName})` : '';
      addDiaryEntry(
        agent,
        world.time,
        `Equipou ${chosen.name} [${chosen.rarity}]${byLabel} na barraquinha.`,
        'milestone'
      );
      if (chosen.rarity !== 'Comum') {
        emitEvent?.(
          'trade',
          `${agent.name} comprou ${chosen.name} (${chosen.rarity})${byLabel} por ${chosen.price} moedas!`,
          { agentId: agent.id, structureId: marketStall.id, x: agent.x, y: agent.y }
        );
      }
      return { upgraded: true, description: chosen.name, spentCoins: chosen.price };
    }
  }

  const inv = ensureMarketGearInventory(marketStall);
  const gearStock = getMarketGearInventoryTotal(inv);
  if (gearStock <= 0) {
    return { upgraded: false, description: null, spentCoins: 0 };
  }

  const effectiveWeapon = getEffectiveWeaponKind(agent);

  // 2. Evolução de arma: wood -> stone (consome stoneWeapons)
  if (
    eq.weaponTier === 'wood' &&
    inv.stoneWeapons > 0 &&
    agent.coins >= STONE_GEAR_COST + rationReserve &&
    canEquip(
      agent,
      {
        slot: 'weapon',
        tier: 'stone',
        requirements: getCommonGearRequirements('weapon', 'stone', effectiveWeapon),
      },
      { strictClassProficiency: rules.strictClassProficiency }
    ).ok
  ) {
    agent.coins -= STONE_GEAR_COST;
    marketStall.stallCoins = (marketStall.stallCoins ?? 0) + STONE_GEAR_COST;
    inv.stoneWeapons -= 1;
    syncMarketGearStockTotal(marketStall);
    clearEquipmentSlotMetadata(eq, 'weapon');
    eq.weaponTier = 'stone';
    eq.weaponRarity = 'Comum';
    if (eq.weaponKind === 'spear' && effectiveWeapon !== 'bow' && effectiveWeapon !== 'crossbow') {
      eq.weaponKind = pickPreferredMeleeOrHunterWeapon(agent);
    }
    if (isWeaponTwoHanded(eq.weaponKind, eq.weaponTwoHanded)) {
      eq.weaponTwoHanded = true;
      clearEquipmentSlotMetadata(eq, 'shield');
    }
    addDiaryEntry(
      agent,
      world.time,
      `Equipou armamento de pedra na barraca do mercador.`,
      'milestone'
    );
    return { upgraded: true, description: 'Arma de Pedra', spentCoins: STONE_GEAR_COST };
  }

  // 3. Armadura leve lógica (wood -> stone) para proteção antes da malha/placas
  const nextArmor: Exclude<ArmorTier, 'none'> | null =
    eq.armorTier === 'none'
      ? 'wood'
      : eq.armorTier === 'wood'
        ? 'stone'
        : eq.armorTier === 'stone'
          ? 'iron'
          : null;

  const nextArmorKey: keyof MarketGearInventory | null =
    nextArmor === 'wood' ? 'woodArmor' : nextArmor === 'stone' ? 'stoneArmor' : null;

  const nextArmorCategory = nextArmor === 'wood' ? 'light' : nextArmor === 'stone' ? 'light' : 'heavy';
  if (
    !isSacredProphet(agent) &&
    nextArmor &&
    nextArmor !== 'iron' &&
    nextArmorKey &&
    inv[nextArmorKey] > 0 &&
    agent.coins >= ARMOR_COST_BY_TIER[nextArmor] + rationReserve &&
    canEquip(
      agent,
      {
        slot: 'armor',
        tier: nextArmor,
        armorCategory: nextArmorCategory,
      },
      { strictClassProficiency: rules.strictClassProficiency }
    ).ok
  ) {
    const cost = ARMOR_COST_BY_TIER[nextArmor];
    agent.coins -= cost;
    marketStall.stallCoins = (marketStall.stallCoins ?? 0) + cost;
    inv[nextArmorKey] -= 1;
    syncMarketGearStockTotal(marketStall);
    const prevMax = agent.maxHp;
    clearEquipmentSlotMetadata(eq, 'armor');
    eq.armorTier = nextArmor;
    eq.armorCategory = nextArmorCategory;
    eq.armorRarity = 'Comum';
    syncAgentEquipmentSlots(agent, 'armor');
    agent.maxHp = computeAgentMaxHp(agent);
    if (agent.hp > agent.maxHp) {
      agent.hp = agent.maxHp;
      syncAgentHealthPct(agent);
    } else if (agent.maxHp > prevMax) {
      applyAgentHpDelta(agent, agent.maxHp - prevMax);
    }
    return {
      upgraded: true,
      description: nextArmor === 'wood' ? 'Proteção de Madeira' : 'Couro Reforçado',
      spentCoins: cost,
    };
  }

  // 4. Escudo na mão secundária (+1/+2 CA) respeitando proficiência de classe e armas de 2 mãos
  const marketShieldKind: ShieldKind = canAgentUseShield(agent, 'shield') ? 'shield' : 'buckler';
  if (
    !eq.hasShield &&
    inv.shields > 0 &&
    agent.coins >= SHIELD_COST + rationReserve &&
    canEquip(
      agent,
      {
        slot: 'shield',
        shieldKind: marketShieldKind,
        requiresShieldProficiency: true,
      },
      { strictClassProficiency: rules.strictClassProficiency }
    ).ok
  ) {
    agent.coins -= SHIELD_COST;
    marketStall.stallCoins = (marketStall.stallCoins ?? 0) + SHIELD_COST;
    inv.shields -= 1;
    syncMarketGearStockTotal(marketStall);
    clearEquipmentSlotMetadata(eq, 'shield');
    eq.hasShield = true;
    eq.shieldKind = marketShieldKind;
    eq.shieldSpriteKey = marketShieldKind === 'buckler' ? 'offhand_buckler' : 'offhand_shield';
    eq.shieldRarity = 'Comum';
    syncAgentEquipmentSlots(agent, 'shield');
    addDiaryEntry(
      agent,
      world.time,
      `Adquiriu um ${marketShieldKind === 'buckler' ? 'broquel' : 'escudo'} para se proteger nas expedições.`,
      'milestone'
    );
    return {
      upgraded: true,
      description: marketShieldKind === 'buckler' ? 'Broquel' : 'Escudo',
      spentCoins: SHIELD_COST,
    };
  }

  // 5. Arma de ferro
  if (
    eq.weaponTier === 'stone' &&
    inv.ironWeapons > 0 &&
    agent.coins >= IRON_GEAR_COST + rationReserve &&
    canEquip(
      agent,
      {
        slot: 'weapon',
        tier: 'iron',
        weaponKind: effectiveWeapon,
        requirements: getCommonGearRequirements('weapon', 'iron', effectiveWeapon),
      },
      { strictClassProficiency: rules.strictClassProficiency }
    ).ok
  ) {
    agent.coins -= IRON_GEAR_COST;
    marketStall.stallCoins = (marketStall.stallCoins ?? 0) + IRON_GEAR_COST;
    inv.ironWeapons -= 1;
    syncMarketGearStockTotal(marketStall);
    clearEquipmentSlotMetadata(eq, 'weapon');
    eq.weaponTier = 'iron';
    eq.weaponRarity = 'Comum';
    if (eq.weaponKind === 'spear' && effectiveWeapon !== 'bow' && effectiveWeapon !== 'crossbow') {
      eq.weaponKind = pickPreferredMeleeOrHunterWeapon(agent);
    }
    if (isWeaponTwoHanded(eq.weaponKind, eq.weaponTwoHanded)) {
      eq.weaponTwoHanded = true;
      clearEquipmentSlotMetadata(eq, 'shield');
    }
    syncAgentEquipmentSlots(agent, 'weapon');
    withBackstageCause(
      'economy',
      'stall_gear_upgrade',
      {
        actorId: agent.id,
        targetId: marketStall.id,
        villageId: agent.villageId,
        time: world.time,
        summary: `${agent.name} equipou armamento de ferro (${IRON_GEAR_COST} moedas)`,
        data: { cost: IRON_GEAR_COST, tier: 'iron' },
      },
      () => {
        addDiaryEntry(
          agent,
          world.time,
          `Forjou e equipou armamento de ferro de alta qualidade.`,
          'milestone'
        );
        emitEvent?.(
          'trade',
          `${agent.name} equipou armamento de ferro na barraca (${IRON_GEAR_COST} moedas).`,
          { agentId: agent.id, structureId: marketStall.id, x: agent.x, y: agent.y }
        );
      }
    );
    return { upgraded: true, description: 'Arma de Ferro', spentCoins: IRON_GEAR_COST };
  }

  // 6. Armadura de ferro (pesada — exige proficiência de armadura pesada)
  if (
    !isSacredProphet(agent) &&
    eq.armorTier === 'stone' &&
    inv.ironArmor > 0 &&
    agent.coins >= ARMOR_COST_BY_TIER.iron + rationReserve &&
    canEquip(
      agent,
      {
        slot: 'armor',
        tier: 'iron',
        armorCategory: 'heavy',
        requirements: getCommonGearRequirements('armor', 'iron'),
      },
      { strictClassProficiency: rules.strictClassProficiency }
    ).ok
  ) {
    const cost = ARMOR_COST_BY_TIER.iron;
    agent.coins -= cost;
    marketStall.stallCoins = (marketStall.stallCoins ?? 0) + cost;
    inv.ironArmor -= 1;
    syncMarketGearStockTotal(marketStall);
    const prevMax = agent.maxHp;
    clearEquipmentSlotMetadata(eq, 'armor');
    eq.armorTier = 'iron';
    eq.armorCategory = 'heavy';
    eq.armorRarity = 'Comum';
    syncAgentEquipmentSlots(agent, 'armor');
    agent.maxHp = computeAgentMaxHp(agent);
    if (agent.hp > agent.maxHp) {
      agent.hp = agent.maxHp;
      syncAgentHealthPct(agent);
    } else if (agent.maxHp > prevMax) {
      applyAgentHpDelta(agent, agent.maxHp - prevMax);
    }
    return { upgraded: true, description: 'Proteção de Ferro', spentCoins: cost };
  }

  return { upgraded: false, description: null, spentCoins: 0 };
}

/**
 * Recicla excedente de cópias comuns T1/T2 (> 4 unidades) na vitrine da Barraca,
 * devolvendo ~45% dos materiais ao estoque da aldeia.
 */
export function recycleExcessMarketItems(
  stall: Structure | undefined,
  village: Village
): { recycledCount: number; returnedMaterials: number } {
  if (!stall?.complete || stall.kind !== 'market_stall') {
    return { recycledCount: 0, returnedMaterials: 0 };
  }
  const showcase = stall.stallCraftedItems ?? [];
  const commonIndices = showcase
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => item.rarity === 'Comum');

  let recycledCount = 0;
  let returnedMaterials = 0;
  const maxCopies = PRICE_ANCHORS.maxCommonStallCopiesBeforeRecycle;

  if (commonIndices.length > maxCopies) {
    const excess = commonIndices.length - maxCopies;
    // Remove as mais antigas primeiro
    const toRemove = commonIndices.slice(0, excess).map((e) => e.idx).reverse();
    for (const idx of toRemove) {
      const [removed] = showcase.splice(idx, 1);
      if (!removed) continue;
      recycledCount += 1;
      const recipe = getForgeRecipeById(removed.recipeId);
      const entries = recipe ? Object.entries(recipe.materialCost) : [];
      if (entries.length > 0) {
        for (const [matKey, qty] of entries as Array<[BiomeMaterialId, number]>) {
          if (!qty || qty <= 0) continue;
          const refund =
            qty <= 1 ? 0 : Math.max(1, Math.round(qty * PRICE_ANCHORS.recycleMaterialReturnRatio));
          if (refund <= 0) continue;
          addVillageMaterial(village, matKey, refund);
          returnedMaterials += refund;
        }
      } else {
        const matId: BiomeMaterialId = removed.tier === 'iron' ? 'ironOre' : 'stone';
        const refund = Math.max(1, Math.round(2 * PRICE_ANCHORS.recycleMaterialReturnRatio));
        if (refund > 0) {
          addVillageMaterial(village, matId, refund);
          returnedMaterials += refund;
        }
      }
    }
  }

  stall.stallCraftedItems = showcase;
  return { recycledCount, returnedMaterials };
}

export function canForgeAnyRecipe(
  forge: Structure | undefined,
  village: Village
): boolean {
  if (!forge?.complete || forge.kind !== 'blacksmith_forge') return false;
  const recipes = getActiveForgeRecipes(forge.level >= 2 ? 2 : 1);
  return recipes.some(
    (r) => village.wood >= r.woodCost && hasVillageMaterials(village, r.materialCost)
  );
}

/**
 * Forja autônoma realizada pelo Ferreiro (Lv.1 ou Lv.2):
 * - Consome madeira + materiais do bioma em `village.materials`.
 * - Amostragem ponderada real entre todas as receitas elegíveis considerando carências da vila.
 * - Rola raridade (`Comum / Raro / Lendário`) + bônus equilibrados respeitando o teto saudável de CA (10–16).
 * - Assina `craftedByName` ("Forjado por [Nome]") e deposita na vitrine unificada da Barraca.
 */
/**
 * Constrói um `CraftedItem` a partir de uma receita e raridade (reutilizado pela Forja e marcos de Dungeon v0.28.2).
 */
export function buildCraftedItemFromRecipe(
  world: WorldState,
  chosen: ForgeRecipe,
  rarity: ItemRarity,
  craftedByName: string | undefined,
  rng: () => number
): CraftedItem {
  const mult = RARITY_PRICE_MULTIPLIER[rarity];
  const maxDur = RARITY_DURABILITY[rarity];
  const reqs =
    rarity === 'Lendário'
      ? chosen.legendaryRequirements ?? chosen.rareRequirements ?? chosen.baseRequirements
      : rarity === 'Raro'
        ? chosen.rareRequirements ?? chosen.baseRequirements
        : chosen.baseRequirements;

  const bonuses = { ...chosen.baseBonuses };
  if (rarity === 'Raro') {
    if (chosen.slot === 'weapon') {
      bonuses.attackBonus = (bonuses.attackBonus ?? 0) + 1;
      bonuses.damageBonus = (bonuses.damageBonus ?? 0) + 1;
    } else if (chosen.slot === 'armor') {
      bonuses.maxHpBonus = (bonuses.maxHpBonus ?? 0) + 4;
      bonuses.coldResist = Math.min(0.6, (bonuses.coldResist ?? 0) + 0.12);
    } else if (chosen.slot === 'shield') {
      bonuses.maxHpBonus = (bonuses.maxHpBonus ?? 0) + 3;
    }
  } else if (rarity === 'Lendário') {
    if (chosen.slot === 'weapon') {
      bonuses.attackBonus = (bonuses.attackBonus ?? 0) + 2;
      bonuses.damageBonus = (bonuses.damageBonus ?? 0) + 2;
    } else if (chosen.slot === 'armor') {
      bonuses.maxHpBonus = (bonuses.maxHpBonus ?? 0) + 8;
      bonuses.damageReduction = Math.min(3, (bonuses.damageReduction ?? 0) + 1);
      bonuses.coldResist = Math.min(0.65, (bonuses.coldResist ?? 0) + 0.2);
    } else if (chosen.slot === 'shield') {
      bonuses.damageReduction = Math.min(3, (bonuses.damageReduction ?? 0) + 1);
      bonuses.maxHpBonus = (bonuses.maxHpBonus ?? 0) + 5;
    }
  }

  const raritySuffix = rarity === 'Lendário' ? ' Magistral' : rarity === 'Raro' ? ' Refinada' : '';
  const specialEffect =
    rarity === 'Lendário' && chosen.allowedEffects && chosen.allowedEffects.length > 0
      ? chosen.allowedEffects[Math.floor(rng() * chosen.allowedEffects.length)]
      : undefined;

  return {
    id: `craft_${world.nextId++}`,
    recipeId: chosen.id,
    name: `${chosen.name}${raritySuffix}`,
    slot: chosen.slot,
    weaponKind: chosen.weaponKind,
    tier: chosen.tier,
    rarity,
    ...(craftedByName ? { craftedByName } : {}),
    durability: maxDur,
    maxDurability: maxDur,
    baseValue: chosen.baseValue,
    price: Math.round(chosen.baseValue * mult),
    bonuses,
    requirements: { ...reqs },
    specialEffect,
    spriteKey: chosen.spriteKey,
    ...(chosen.armorCategory ? { armorCategory: chosen.armorCategory } : {}),
    ...(chosen.twoHanded ? { twoHanded: chosen.twoHanded } : {}),
    ...(chosen.requiresShieldProficiency
      ? { requiresShieldProficiency: chosen.requiresShieldProficiency }
      : {}),
    ...(chosen.shieldKind ? { shieldKind: chosen.shieldKind } : {}),
    ...(chosen.damageDie ? { damageDie: chosen.damageDie } : {}),
  };
}

export function craftItemAtForge(
  blacksmith: Agent,
  forge: Structure,
  village: Village,
  stall: Structure | undefined,
  world: WorldState,
  rng: () => number,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): CraftedItem | null {
  if (!forge.complete || forge.kind !== 'blacksmith_forge') return null;

  const forgeLvl: 1 | 2 = forge.level >= 2 ? 2 : 1;
  const activeRecipes = getActiveForgeRecipes(forgeLvl).filter(
    (r) => village.wood >= r.woodCost && hasVillageMaterials(village, r.materialCost)
  );
  if (activeRecipes.length === 0) return null;

  const villagers = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      a.villageId === village.id &&
      a.lifeStage !== 'child' &&
      a.lifeStage !== 'youth'
  );
  const needsWeapon = villagers.filter((a) => !a.equipment || a.equipment.weaponTier === 'wood').length;
  const needsArmor = villagers.filter(
    (a) => !isSacredProphet(a) && (!a.equipment || a.equipment.armorTier === 'none')
  ).length;
  const needsShield = villagers.filter(
    (a) =>
      !a.equipment?.hasShield &&
      (a.guildClass === 'Cavaleiro' || a.guildClass === 'Paladino' || a.guildClass === 'Clérigo')
  ).length;
  const needsLightArmor = villagers.filter(
    (a) =>
      !isSacredProphet(a) &&
      (a.guildClass === 'Ladrão' || a.guildClass === 'Arqueiro') &&
      (!a.equipment || a.equipment.armorTier === 'none')
  ).length;
  const needsArcaneOrRanged = villagers.filter(
    (a) =>
      (a.guildClass === 'Mago' || a.guildClass === 'Clérigo' || a.guildClass === 'Arqueiro') &&
      (!a.equipment || a.equipment.weaponTier === 'wood')
  ).length;

  const craftPriority = world.macroDirector?.activeDirective?.craftPriority;
  const scored: Array<{ recipe: ForgeRecipe; weight: number }> = activeRecipes.map((r) => {
    let weight = r.forgeLevelRequired === 2 ? 14 : 11;
    if (craftPriority === 'weapons' && r.slot === 'weapon') weight += 14;
    if (craftPriority === 'armor' && (r.slot === 'armor' || r.slot === 'shield')) weight += 14;
    if (craftPriority === 'legendary' && r.forgeLevelRequired === 2) weight += 18;
    if (r.slot === 'weapon' && needsWeapon > 0) weight += Math.min(10, needsWeapon * 2);
    if (r.slot === 'armor' && needsArmor > 0) weight += Math.min(10, needsArmor * 2);
    if (r.slot === 'shield' && needsShield > 0) weight += Math.min(9, needsShield * 3);
    if (r.armorCategory === 'light' && needsLightArmor > 0) weight += 6;
    if ((r.weaponKind === 'staff' || r.weaponKind === 'crossbow') && needsArcaneOrRanged > 0) {
      weight += 6;
    }
    return { recipe: r, weight: Math.max(1, weight) };
  });

  const totalWeight = scored.reduce((sum, entry) => sum + entry.weight, 0);
  let pick = rng() * totalWeight;
  let chosen = scored[scored.length - 1].recipe;
  for (const entry of scored) {
    pick -= entry.weight;
    if (pick <= 0) {
      chosen = entry.recipe;
      break;
    }
  }

  if (chosen.woodCost > 0) {
    const prevWood = village.wood;
    village.wood = Math.max(0, village.wood - chosen.woodCost);
    recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', prevWood - village.wood, 'forge_craft', {
      villageId: village.id,
    });
  }
  consumeVillageMaterials(village, chosen.materialCost);

  // Probabilidade de raridade guiada por Maestria + Nível da Forja + AST do Ferreiro + Inspiração (6A.1)
  const hasMasterworkInspiration = Boolean(
    blacksmith.inspiration?.kind === 'forge_masterwork' &&
      world.time.totalDays <= blacksmith.inspiration.expiresDay
  );
  const masteryBonus =
    blacksmith.mastery === 'Mestre' ? 0.22 : blacksmith.mastery === 'Experiente' ? 0.1 : 0;
  const forgeBonus = forgeLvl === 2 ? 0.14 : 0;
  const astBonus = Math.max(0, (blacksmith.stats.ast - 4) * 0.015);
  const dwarfForgeBonus = getRaceForgeRarityBonus(blacksmith);
  const earlyYear1Factor = world.time.totalDays < 20 && !hasMasterworkInspiration ? 0.35 : 1;
  const legChance =
    Math.min(
      0.58,
      0.03 +
        masteryBonus * 0.5 +
        (forgeLvl === 2 ? 0.09 : 0) +
        astBonus +
        dwarfForgeBonus * 0.5 +
        (hasMasterworkInspiration ? 0.22 : 0)
    ) * earlyYear1Factor;
  const rareChance = Math.min(0.5, 0.18 + masteryBonus + forgeBonus + astBonus + dwarfForgeBonus);

  const roll = rng();
  const rarity: ItemRarity =
    roll < legChance
      ? 'Lendário'
      : hasMasterworkInspiration || roll < legChance + rareChance
        ? 'Raro'
        : 'Comum';

  if (hasMasterworkInspiration) {
    blacksmith.inspiration = null;
    addMoodMemory(blacksmith, 'inspired_work', world.time.totalDays);
  }

  const item = buildCraftedItemFromRecipe(world, chosen, rarity, blacksmith.name, rng);

  if (stall?.complete) {
    stall.stallCraftedItems = stall.stallCraftedItems ?? [];
    recycleExcessMarketItems(stall, village);
    if (stall.stallCraftedItems.length >= PRICE_ANCHORS.maxStallCraftedShowcase) {
      let evictIdx = stall.stallCraftedItems.findIndex((c) => c.rarity === 'Comum');
      if (evictIdx < 0) {
        evictIdx = stall.stallCraftedItems.findIndex((c) => c.rarity === 'Raro');
      }
      if (evictIdx < 0) {
        evictIdx = 0;
      }
      const [evicted] = stall.stallCraftedItems.splice(evictIdx, 1);
      if (evicted) {
        const evictedRecipe = getForgeRecipeById(evicted.recipeId);
        if (evictedRecipe) {
          for (const [matKey, qty] of Object.entries(evictedRecipe.materialCost) as Array<
            [BiomeMaterialId, number]
          >) {
            const q = qty ?? 0;
            const refund =
              q <= 1 ? 0 : Math.max(1, Math.round(q * PRICE_ANCHORS.recycleMaterialReturnRatio));
            if (refund > 0) addVillageMaterial(village, matKey, refund);
          }
        }
      }
    }
    stall.stallCraftedItems.push(item);
    // Pequeno pagamento de ofício para o Ferreiro
    const wage = Math.min(stall.stallCoins ?? 0, rarity === 'Lendário' ? 5 : rarity === 'Raro' ? 3 : 2);
    if (wage > 0) {
      stall.stallCoins = (stall.stallCoins ?? 0) - wage;
      blacksmith.coins += wage;
    }
  } else if (
    canEquip(blacksmith, item, {
      strictClassProficiency: getWorldRules(world).strictClassProficiency,
    }).ok
  ) {
    // Sem barraca pronta ainda: o próprio Ferreiro pode guardar/usar
    blacksmith.bag = ensureAgentBag(blacksmith);
    blacksmith.bag.spareCraftedItem = item;
  }

  forge.lastForgeCycleDay = world.time.totalDays;
  blacksmith.lastForgeDay = world.time.totalDays;

  if (rarity !== 'Comum') {
    const msg = `${blacksmith.name} forjou ${item.name} [${rarity}] na ${forge.name}!`;
    const forgeVillage = world.villages.find((v) => v.id === forge.villageId) ?? world.villages[0];
    withBackstageCause(
      'economy',
      'forge_craft_rare',
      {
        actorId: blacksmith.id,
        targetId: forge.id,
        villageId: forgeVillage?.id,
        summary: msg,
        data: { itemName: item.name, rarity, recipeId: item.recipeId },
        time: world.time,
      },
      () => {
        addDiaryEntry(blacksmith, world.time, msg, 'milestone');
        pushVillageHistory(
          forgeVillage,
          `Ano ${world.time.year}: ${blacksmith.name} forjou ${item.name} [${rarity}].`
        );
        emitEvent?.('construction', msg, {
          agentId: blacksmith.id,
          structureId: forge.id,
          x: forge.x,
          y: forge.y,
        });
      }
    );
  } else {
    emitBackstageEvent('economy', 'forge_craft_common', {
      actorId: blacksmith.id,
      targetId: forge.id,
      villageId: forge.villageId,
      data: { recipeId: item.recipeId },
      time: world.time,
    });
  }

  return item;
}

/**
 * Conserto na Forja por `15%` do valor base quando algum equipamento cai abaixo de 50% de durabilidade.
 */
export function tryRepairEquipmentAtForge(
  agent: Agent,
  forge: Structure | undefined,
  stall: Structure | undefined,
  _world: WorldState
): { repaired: boolean; cost: number } {
  if (!forge?.complete || forge.kind !== 'blacksmith_forge') {
    return { repaired: false, cost: 0 };
  }
  const eq = ensureAgentEquipment(agent);
  let totalCost = 0;
  let repaired = false;

  const trySlot = (
    dur: number | undefined,
    maxDur: number | undefined,
    baseVal: number,
    restore: () => void
  ) => {
    if (typeof dur !== 'number' || typeof maxDur !== 'number' || maxDur <= 0) return;
    if (dur >= maxDur * 0.5) return;
    const cost = computeRepairCost(baseVal);
    if (agent.coins < cost) return;
    agent.coins -= cost;
    if (stall?.complete) {
      stall.stallCoins = (stall.stallCoins ?? 0) + cost;
    } else {
      recordCoinDelta('stall_trade', -cost);
    }
    restore();
    totalCost += cost;
    repaired = true;
  };

  const estimateSlotBaseValue = (
    name: string | undefined,
    tier: EquipmentTier | ArmorTier,
    slot: 'weapon' | 'armor' | 'shield'
  ): number => {
    if (name) {
      const normalized = name.replace(/\s+(Refinada|Magistral|da Caravana)$/i, '').trim();
      const matched = getActiveForgeRecipes(2).find(
        (r) => r.slot === slot && r.name === normalized
      );
      if (matched) return matched.baseValue;
    }
    if (slot === 'shield') return 16;
    if (slot === 'armor') return tier === 'iron' ? 24 : 14;
    return tier === 'iron' ? 22 : 12;
  };

  trySlot(
    eq.weaponDurability,
    eq.weaponMaxDurability,
    estimateSlotBaseValue(eq.weaponName, eq.weaponTier, 'weapon'),
    () => {
      eq.weaponDurability = eq.weaponMaxDurability;
      clearHeirloomBreakFlag(agent, 'weapon');
    }
  );
  if (!isSacredProphet(agent)) {
    trySlot(
      eq.armorDurability,
      eq.armorMaxDurability,
      estimateSlotBaseValue(eq.armorName, eq.armorTier, 'armor'),
      () => {
        eq.armorDurability = eq.armorMaxDurability;
        clearHeirloomBreakFlag(agent, 'armor');
      }
    );
  }
  trySlot(
    eq.shieldDurability,
    eq.shieldMaxDurability,
    estimateSlotBaseValue(eq.shieldName, 'iron', 'shield'),
    () => {
      eq.shieldDurability = eq.shieldMaxDurability;
      clearHeirloomBreakFlag(agent, 'shield');
    }
  );

  return { repaired, cost: totalCost };
}
