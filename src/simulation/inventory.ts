import type {
  Agent,
  AgentBag,
  BiomeMaterialId,
  CraftedItem,
  SpecialItem,
  Village,
} from '../types/world';
import { getMaterialLabel, MATERIAL_CATALOG } from './economyTable';
import { getRaceCarryBonus } from './races';

export const BASE_BAG_CAPACITY = 6;
export const RESOURCE_STACK_SIZE = 4;
export const MATERIAL_STACK_SIZE = 8;
export const RATION_PACK_CHARGES = 4;
export const MAX_TRAVEL_RATIONS = 8;
export const MAX_AGENT_POTIONS = 2;
export const DUNGEON_LOOT_STACK_SIZE = 2;

export const ALL_BIOME_MATERIAL_IDS: readonly BiomeMaterialId[] = [
  'stone',
  'fiber',
  'hardwood',
  'ironOre',
  'granite',
  'arcaneCrystal',
  'monsterPart',
];

export type BagDisplayItemKind =
  | 'camp_tent'
  | 'rations'
  | 'meat'
  | 'food'
  | 'pelts'
  | 'wood'
  | 'material'
  | 'loot'
  | 'relic'
  | 'crafted';

export interface BagDisplayItem {
  key: string;
  kind: BagDisplayItemKind;
  label: string;
  quantityText?: string;
  slots: number;
}

export function createDefaultBag(): AgentBag {
  return {
    hasCampTent: false,
    travelRations: 0,
    dungeonLoot: 0,
    spareRelic: null,
    materials: {},
    spareCraftedItem: null,
    potions: 0,
  };
}

export function createDefaultAgentPersistenceFields(): Pick<
  Agent,
  | 'activeCamp'
  | 'captiveInStructureId'
  | 'carryingHerbs'
  | 'condition'
  | 'guildMember'
  | 'guildQuestsCompleted'
  | 'inDungeonId'
  | 'inspiration'
  | 'lastAmbushDay'
  | 'lastDangerAlertDay'
  | 'lastMentalBreakDay'
  | 'lowMoodSustainedSec'
  | 'magicHealCooldown'
  | 'mentalBreak'
  | 'moodMemories'
  | 'moodScore'
  | 'partyId'
  | 'toughnessXp'
  | 'unconscious'
  | 'unconsciousTimer'
> {
  return {
    activeCamp: null,
    captiveInStructureId: null,
    carryingHerbs: 0,
    condition: null,
    guildMember: false,
    guildQuestsCompleted: 0,
    inDungeonId: null,
    inspiration: null,
    lastAmbushDay: -99,
    lastDangerAlertDay: -999,
    lastMentalBreakDay: -999,
    lowMoodSustainedSec: 0,
    magicHealCooldown: 0,
    mentalBreak: null,
    moodMemories: [],
    moodScore: 60,
    partyId: null,
    toughnessXp: 0,
    unconscious: false,
    unconsciousTimer: 0,
  };
}

export function sanitizeMaterialsRecord(
  raw: Partial<Record<BiomeMaterialId, number>> | undefined
): Partial<Record<BiomeMaterialId, number>> {
  const clean: Partial<Record<BiomeMaterialId, number>> = {};
  if (!raw || typeof raw !== 'object') return clean;
  for (const key of ALL_BIOME_MATERIAL_IDS) {
    const val = raw[key];
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      const floored = Math.floor(val);
      if (floored > 0) {
        clean[key] = floored;
      }
    }
  }
  return clean;
}

export function ensureVillageMaterials(village: Village): Record<BiomeMaterialId, number> {
  const cur = village.materials ?? {};
  const normalized: Record<BiomeMaterialId, number> = {
    stone: typeof cur.stone === 'number' && Number.isFinite(cur.stone) ? Math.max(0, Math.floor(cur.stone)) : 0,
    fiber: typeof cur.fiber === 'number' && Number.isFinite(cur.fiber) ? Math.max(0, Math.floor(cur.fiber)) : 0,
    hardwood:
      typeof cur.hardwood === 'number' && Number.isFinite(cur.hardwood)
        ? Math.max(0, Math.floor(cur.hardwood))
        : 0,
    ironOre:
      typeof cur.ironOre === 'number' && Number.isFinite(cur.ironOre)
        ? Math.max(0, Math.floor(cur.ironOre))
        : 0,
    granite:
      typeof cur.granite === 'number' && Number.isFinite(cur.granite)
        ? Math.max(0, Math.floor(cur.granite))
        : 0,
    arcaneCrystal:
      typeof cur.arcaneCrystal === 'number' && Number.isFinite(cur.arcaneCrystal)
        ? Math.max(0, Math.floor(cur.arcaneCrystal))
        : 0,
    monsterPart:
      typeof cur.monsterPart === 'number' && Number.isFinite(cur.monsterPart)
        ? Math.max(0, Math.floor(cur.monsterPart))
        : 0,
  };
  village.materials = normalized;
  return normalized;
}

export function addVillageMaterial(
  village: Village,
  materialId: BiomeMaterialId,
  amount: number
): number {
  const delta = Math.max(0, Math.floor(amount));
  if (delta <= 0) return 0;
  const mats = ensureVillageMaterials(village);
  mats[materialId] = Math.min(999, mats[materialId] + delta);
  return delta;
}

export function hasVillageMaterials(
  village: Village,
  cost: Partial<Record<BiomeMaterialId, number>>
): boolean {
  const mats = ensureVillageMaterials(village);
  for (const key of ALL_BIOME_MATERIAL_IDS) {
    const req = cost[key] ?? 0;
    if (req > 0 && mats[key] < req) return false;
  }
  return true;
}

export function consumeVillageMaterials(
  village: Village,
  cost: Partial<Record<BiomeMaterialId, number>>
): boolean {
  if (!hasVillageMaterials(village, cost)) return false;
  const mats = ensureVillageMaterials(village);
  for (const key of ALL_BIOME_MATERIAL_IDS) {
    const req = cost[key] ?? 0;
    if (req > 0) {
      mats[key] = Math.max(0, mats[key] - req);
    }
  }
  return true;
}

export function ensureAgentBag(agent: Agent): AgentBag {
  if (!agent.bag) {
    agent.bag = createDefaultBag();
  }
  agent.bag.hasCampTent = Boolean(agent.bag.hasCampTent);
  agent.bag.travelRations =
    typeof agent.bag.travelRations === 'number' && Number.isFinite(agent.bag.travelRations)
      ? Math.max(0, Math.min(MAX_TRAVEL_RATIONS, Math.floor(agent.bag.travelRations)))
      : 0;
  agent.bag.dungeonLoot =
    typeof agent.bag.dungeonLoot === 'number' && Number.isFinite(agent.bag.dungeonLoot)
      ? Math.max(0, Math.floor(agent.bag.dungeonLoot))
      : 0;
  if (agent.bag.spareRelic === undefined) {
    agent.bag.spareRelic = null;
  }
  agent.bag.materials = sanitizeMaterialsRecord(agent.bag.materials);
  if (agent.bag.spareCraftedItem === undefined) {
    agent.bag.spareCraftedItem = null;
  }
  agent.bag.potions =
    typeof agent.bag.potions === 'number' && Number.isFinite(agent.bag.potions)
      ? Math.max(0, Math.min(MAX_AGENT_POTIONS, Math.floor(agent.bag.potions)))
      : 0;
  return agent.bag;
}

/**
 * Capacidade total de slots da bolsa individual:
 * Base 6 + bônus leve por Vigor (`VIG 1–6 → 6`, `7–8 → 7`, `9–10 → 8`).
 */
export function getAgentBagCapacity(agent: Pick<Agent, 'stats'> & Partial<Pick<Agent, 'race' | 'species'>>): number {
  const vig = agent.stats?.vig ?? 4;
  return BASE_BAG_CAPACITY + Math.floor(Math.max(0, vig - 5) / 2) + getRaceCarryBonus(agent);
}

export function getBagMaterialsTotal(agent: Agent): number {
  const mats = ensureAgentBag(agent).materials ?? {};
  let total = 0;
  for (const key of ALL_BIOME_MATERIAL_IDS) {
    total += Math.max(0, Math.floor(mats[key] ?? 0));
  }
  return total;
}

/**
 * Calcula quantos slots da bolsa estão ocupados no momento.
 * - `hasCampTent` reserva 1 slot permanente mesmo enquanto armada no chão.
 * - `travelRations` ocupa 1 slot por pacote de até 4 cargas.
 * - `dungeonLoot` ocupa 1 slot por até 2 itens.
 * - `spareRelic` e `spareCraftedItem` ocupam 1 slot cada.
 * - Recursos clássicos (`carryingFood`, `carryingWood`, `carryingPelts`) empilham até 4/slot (Teste 41).
 * - Materiais por bioma (`bag.materials`) empilham até 8/slot (`MATERIAL_STACK_SIZE`).
 */
export function getAgentUsedBagSlots(agent: Agent): number {
  const bag = ensureAgentBag(agent);
  let slots = 0;
  if (bag.hasCampTent) slots += 1;
  if (bag.travelRations > 0) {
    slots += Math.ceil(bag.travelRations / RATION_PACK_CHARGES);
  }
  if (bag.dungeonLoot > 0) {
    slots += Math.ceil(bag.dungeonLoot / DUNGEON_LOOT_STACK_SIZE);
  }
  if (bag.spareRelic) slots += 1;
  if (bag.spareCraftedItem) slots += 1;

  const food = Math.max(0, Math.floor(agent.carryingFood ?? 0));
  const wood = Math.max(0, Math.floor(agent.carryingWood ?? 0));
  const pelts = Math.max(0, Math.floor(agent.carryingPelts ?? 0));

  if (food > 0) slots += Math.ceil(food / RESOURCE_STACK_SIZE);
  if (wood > 0) slots += Math.ceil(wood / RESOURCE_STACK_SIZE);
  if (pelts > 0) slots += Math.ceil(pelts / RESOURCE_STACK_SIZE);

  const mats = bag.materials ?? {};
  for (const key of ALL_BIOME_MATERIAL_IDS) {
    const qty = Math.max(0, Math.floor(mats[key] ?? 0));
    if (qty > 0) {
      const stackSize = MATERIAL_CATALOG[key]?.stackSize ?? MATERIAL_STACK_SIZE;
      slots += Math.ceil(qty / stackSize);
    }
  }

  return slots;
}

export function getAgentFreeBagSlots(agent: Agent): number {
  return Math.max(0, getAgentBagCapacity(agent) - getAgentUsedBagSlots(agent));
}

export function isAgentBagFull(agent: Agent): boolean {
  return getAgentUsedBagSlots(agent) >= getAgentBagCapacity(agent);
}

export function hasDeliverableBagGoods(agent: Agent): boolean {
  const bag = ensureAgentBag(agent);
  return (
    agent.carryingFood > 0 ||
    agent.carryingWood > 0 ||
    (agent.carryingPelts ?? 0) > 0 ||
    bag.dungeonLoot > 0 ||
    bag.spareRelic !== null ||
    bag.spareCraftedItem !== null ||
    getBagMaterialsTotal(agent) > 0
  );
}

/**
 * Verifica se há espaço na bolsa para adicionar o item/pilha informada sem estourar a capacidade.
 */
export function canFitInAgentBag(
  agent: Agent,
  kind:
    | 'food'
    | 'wood'
    | 'pelts'
    | 'dungeonLoot'
    | 'rations'
    | 'tent'
    | 'spareRelic'
    | 'spareCraftedItem',
  amount = 1
): boolean {
  const bag = ensureAgentBag(agent);
  const cap = getAgentBagCapacity(agent);
  const used = getAgentUsedBagSlots(agent);
  const delta = Math.max(1, Math.floor(amount));

  switch (kind) {
    case 'tent':
      if (bag.hasCampTent) return false;
      return used + 1 <= cap;
    case 'spareRelic':
      if (bag.spareRelic) return false;
      return used + 1 <= cap;
    case 'spareCraftedItem':
      if (bag.spareCraftedItem) return false;
      return used + 1 <= cap;
    case 'rations': {
      if (bag.travelRations >= MAX_TRAVEL_RATIONS) return false;
      const curSlots = bag.travelRations > 0 ? Math.ceil(bag.travelRations / RATION_PACK_CHARGES) : 0;
      const nextCount = Math.min(MAX_TRAVEL_RATIONS, bag.travelRations + delta);
      const nextSlots = Math.ceil(nextCount / RATION_PACK_CHARGES);
      return used + (nextSlots - curSlots) <= cap;
    }
    case 'dungeonLoot': {
      const curSlots = bag.dungeonLoot > 0 ? Math.ceil(bag.dungeonLoot / DUNGEON_LOOT_STACK_SIZE) : 0;
      const nextSlots = Math.ceil((bag.dungeonLoot + delta) / DUNGEON_LOOT_STACK_SIZE);
      return used + (nextSlots - curSlots) <= cap;
    }
    case 'food': {
      const cur = Math.max(0, Math.floor(agent.carryingFood ?? 0));
      const curSlots = cur > 0 ? Math.ceil(cur / RESOURCE_STACK_SIZE) : 0;
      const nextSlots = Math.ceil((cur + delta) / RESOURCE_STACK_SIZE);
      return used + (nextSlots - curSlots) <= cap;
    }
    case 'wood': {
      const cur = Math.max(0, Math.floor(agent.carryingWood ?? 0));
      const curSlots = cur > 0 ? Math.ceil(cur / RESOURCE_STACK_SIZE) : 0;
      const nextSlots = Math.ceil((cur + delta) / RESOURCE_STACK_SIZE);
      return used + (nextSlots - curSlots) <= cap;
    }
    case 'pelts': {
      const cur = Math.max(0, Math.floor(agent.carryingPelts ?? 0));
      const curSlots = cur > 0 ? Math.ceil(cur / RESOURCE_STACK_SIZE) : 0;
      const nextSlots = Math.ceil((cur + delta) / RESOURCE_STACK_SIZE);
      return used + (nextSlots - curSlots) <= cap;
    }
  }
}

export function canFitMaterialInAgentBag(
  agent: Agent,
  materialId: BiomeMaterialId,
  amount = 1
): boolean {
  const bag = ensureAgentBag(agent);
  const cap = getAgentBagCapacity(agent);
  const used = getAgentUsedBagSlots(agent);
  const delta = Math.max(1, Math.floor(amount));
  const stackSize = MATERIAL_CATALOG[materialId]?.stackSize ?? MATERIAL_STACK_SIZE;
  const cur = Math.max(0, Math.floor(bag.materials?.[materialId] ?? 0));
  const curSlots = cur > 0 ? Math.ceil(cur / stackSize) : 0;
  const nextSlots = Math.ceil((cur + delta) / stackSize);
  return used + (nextSlots - curSlots) <= cap;
}

export function addMaterialToBag(
  agent: Agent,
  materialId: BiomeMaterialId,
  amount: number
): number {
  const bag = ensureAgentBag(agent);
  if (!bag.materials) bag.materials = {};
  let added = 0;
  for (let i = 0; i < Math.max(0, Math.floor(amount)); i++) {
    if (!canFitMaterialInAgentBag(agent, materialId, 1)) break;
    bag.materials[materialId] = (bag.materials[materialId] ?? 0) + 1;
    added += 1;
  }
  return added;
}

export function addDungeonLootToBag(agent: Agent, count: number): number {
  const bag = ensureAgentBag(agent);
  let added = 0;
  for (let i = 0; i < Math.max(0, Math.floor(count)); i++) {
    if (!canFitInAgentBag(agent, 'dungeonLoot', 1)) break;
    bag.dungeonLoot += 1;
    added += 1;
  }
  return added;
}

export function addSpareRelicToBag(agent: Agent, relic: SpecialItem): boolean {
  const bag = ensureAgentBag(agent);
  if (bag.spareRelic || !canFitInAgentBag(agent, 'spareRelic', 1)) return false;
  bag.spareRelic = relic;
  return true;
}

export function addSpareCraftedItemToBag(agent: Agent, item: CraftedItem): boolean {
  const bag = ensureAgentBag(agent);
  if (bag.spareCraftedItem || !canFitInAgentBag(agent, 'spareCraftedItem', 1)) return false;
  bag.spareCraftedItem = item;
  return true;
}

export function consumeTravelRationCharge(agent: Agent): boolean {
  const bag = ensureAgentBag(agent);
  if (bag.travelRations <= 0) return false;
  bag.travelRations -= 1;
  return true;
}

/**
 * Desmonta imediatamente qualquer barraca armada pelo agente e a devolve à bolsa.
 * Chamada única garantida ao despertar, trocar de ação, entrar em combate/fuga ou falecer,
 * assegurando zero barracas abandonadas espalhadas pelo mapa.
 */
export function packAgentCampTent(agent: Agent): boolean {
  if (!agent.activeCamp) return false;
  agent.activeCamp = null;
  return true;
}

/**
 * Retorna os itens visíveis na bolsa para renderização enxuta na aba `Ficha` do Inspetor.
 */
export function getAgentBagDisplayItems(agent: Agent): BagDisplayItem[] {
  const bag = ensureAgentBag(agent);
  const items: BagDisplayItem[] = [];

  if (bag.hasCampTent) {
    items.push({
      key: 'camp_tent',
      kind: 'camp_tent',
      label: agent.activeCamp ? 'Barraca (armada)' : 'Barraca',
      slots: 1,
    });
  }

  if (bag.travelRations > 0) {
    items.push({
      key: 'rations',
      kind: 'rations',
      label: 'Ração',
      quantityText: `×${bag.travelRations}`,
      slots: Math.ceil(bag.travelRations / RATION_PACK_CHARGES),
    });
  }

  if ((bag.potions ?? 0) > 0) {
    items.push({
      key: 'potions',
      kind: 'rations',
      label: 'Poção de Cura',
      quantityText: `×${bag.potions}`,
      slots: 0,
    });
  }

  const food = Math.max(0, Math.floor(agent.carryingFood ?? 0));
  if (food > 0) {
    items.push({
      key: agent.carryingMeat ? 'meat' : 'food',
      kind: agent.carryingMeat ? 'meat' : 'food',
      label: agent.carryingMeat ? 'Carne' : 'Comida',
      quantityText: `×${food}`,
      slots: Math.ceil(food / RESOURCE_STACK_SIZE),
    });
  }

  const pelts = Math.max(0, Math.floor(agent.carryingPelts ?? 0));
  if (pelts > 0) {
    items.push({
      key: 'pelts',
      kind: 'pelts',
      label: 'Peles',
      quantityText: `×${pelts}`,
      slots: Math.ceil(pelts / RESOURCE_STACK_SIZE),
    });
  }

  const wood = Math.max(0, Math.floor(agent.carryingWood ?? 0));
  if (wood > 0) {
    items.push({
      key: 'wood',
      kind: 'wood',
      label: 'Madeira',
      quantityText: `×${wood}`,
      slots: Math.ceil(wood / RESOURCE_STACK_SIZE),
    });
  }

  const mats = bag.materials ?? {};
  for (const key of ALL_BIOME_MATERIAL_IDS) {
    const qty = Math.max(0, Math.floor(mats[key] ?? 0));
    if (qty > 0) {
      const stackSize = MATERIAL_CATALOG[key]?.stackSize ?? MATERIAL_STACK_SIZE;
      items.push({
        key: `mat_${key}`,
        kind: 'material',
        label: getMaterialLabel(key),
        quantityText: `×${qty}`,
        slots: Math.ceil(qty / stackSize),
      });
    }
  }

  if (bag.dungeonLoot > 0) {
    items.push({
      key: 'loot',
      kind: 'loot',
      label: 'Tesouro',
      quantityText: `×${bag.dungeonLoot}`,
      slots: Math.ceil(bag.dungeonLoot / DUNGEON_LOOT_STACK_SIZE),
    });
  }

  if (bag.spareCraftedItem) {
    items.push({
      key: 'crafted',
      kind: 'crafted',
      label: bag.spareCraftedItem.name,
      slots: 1,
    });
  }

  if (bag.spareRelic) {
    items.push({
      key: 'relic',
      kind: 'relic',
      label: bag.spareRelic.name,
      slots: 1,
    });
  }

  return items;
}

