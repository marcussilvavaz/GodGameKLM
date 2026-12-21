import { getCenterChunk } from '../types/world';
import type {
  Agent,
  BiomeMaterialId,
  CraftedItem,
  MerchantCaravanState,
  Structure,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import { CHUNK_HEIGHT, CHUNK_WIDTH } from '../types/world';
import { createRng, isPointInWater, MOUNTAIN_BAND_Y, moveEntityTowardWithBridge } from './mapGenerator';
import { overlapsBuiltObjects } from './placement';
import {
  getActiveForgeRecipes,
  MATERIAL_CATALOG,
  PRICE_ANCHORS,
} from './economyTable';
import { buildCraftedItemFromRecipe, PELT_PRICE, rollSpecialItem } from './economy';
import { addVillageMaterial } from './inventory';
import { applyAgentHpDelta, canEquip, pushVisualEffectCue } from './combat';
import { handleAgentLoss } from './social';
import {
  createInitialFog,
  getCachedFogBytes,
  isCellExplored,
  revealFogAroundPosition,
  uint8ArrayToBase64,
} from './fogOfWar';
import { MAX_HERBALIST_MEDICINE } from './medicine';
import {
  getCrisisProbabilityMultiplier,
  getPositiveEventProbabilityMultiplier,
  getStorytellerId,
} from './storytellers';
import { getAgentVillage } from './villages';
import { applyCraftedItemToAgent, createMonsterEntity, handleMonsterDefeated } from './monsters';
import { formAdventurerParty } from './guild';
import { handleBanditDefeatedByHuman, tryBanditAmbushCaravan } from './bandits';
import { getTreasurerCaravanModifiers } from './council';
import { getWorldRules } from './worldRules';

/**
 * Sincroniza o multiplicador de ágio da Caravana conforme escolta ativa da Guilda:
 * sob escolta ativa de um grupo híbrido, o ágio zera (`1.2 -> 1.0`).
 */
export function syncCaravanEscortMarkup(world: WorldState): boolean {
  const caravan = world.merchantCaravan;
  if (!caravan) return false;
  const activeEscortParty = (world.adventurerParties ?? []).find((p) => {
    if (p.state === 'returning' || p.state === 'retreating') return false;
    const quest = (world.guildQuests ?? []).find((q) => q.id === p.questId);
    if (!quest || quest.kind !== 'escort') return false;
    if (quest.status !== 'active') return false;
    return quest.targetId === 'caravan' || quest.targetId === caravan.id;
  });

  if (activeEscortParty) {
    caravan.escortPartyId = activeEscortParty.id;
    caravan.markupMultiplier = 1.0;
    return true;
  }
  // Também respeita escolta manual explicitamente vinculada a uma GuildParty ativa
  if (caravan.escortPartyId) {
    const manualParty = (world.guildParties ?? []).find(
      (gp) =>
        gp.id === caravan.escortPartyId &&
        (gp.status === 'marching' || gp.status === 'fighting')
    );
    if (manualParty) {
      caravan.markupMultiplier = 1.0;
      return true;
    }
  }
  caravan.escortPartyId = null;
  caravan.markupMultiplier = CARAVAN_DEFAULT_MARKUP;
  return false;
}

/**
 * Publica um contrato de escolta da Caravana no mural da Guilda (sem duplicar).
 */
export function postCaravanEscortContract(
  world: WorldState,
  emitEvent?: CaravanEventEmitter
): string | null {
  const caravan = world.merchantCaravan;
  if (!caravan || caravan.travelerAlive === false) return null;
  const guild = world.structures.find((s) => s.kind === 'adventurer_guild' && s.complete);
  if (!guild) return null;
  if (!Array.isArray(world.guildQuests)) world.guildQuests = [];
  const existing = world.guildQuests.find(
    (q) =>
      q.kind === 'escort' &&
      (q.targetId === caravan.id || q.targetId === 'caravan') &&
      (q.status === 'open' || q.status === 'active')
  );
  if (existing) {
    existing.targetX = caravan.x;
    existing.targetY = caravan.y;
    return existing.id;
  }
  const questId = `quest_escort_${world.nextId++}`;
  world.guildQuests.push({
    id: questId,
    kind: 'escort',
    title: `Escoltar Caravana de ${caravan.merchantName.split(',')[0]}`,
    dangerTier: 1,
    targetId: caravan.id,
    targetX: caravan.x,
    targetY: caravan.y,
    rewardCoins: 24,
    rewardXp: 42,
    createdDay: world.time.totalDays,
    expiresDay: world.time.totalDays + 3,
    status: 'open',
    source: 'auto',
  });
  emitEvent?.(
    'guild',
    `Contrato de escolta publicado: "${caravan.merchantName.split(',')[0]}" oferece isenção de ágio.`,
    { structureId: guild.id, x: caravan.x, y: caravan.y }
  );
  return questId;
}

export const CARAVAN_MIN_DAY = 8;
export const CARAVAN_STAY_MIN_DAYS = 2;
export const CARAVAN_STAY_MAX_DAYS = 3;
export const CARAVAN_SURPLUS_BUY_RATIO = 0.65;
export const CARAVAN_DEFAULT_MARKUP = 1.2;
export const CARAVAN_FOG_MAP_BASE_PRICE = 25;
export const CARAVAN_TREASURE_BASE_VALUE = 14;
export const CARAVAN_MEDICINE_BASE_PRICE = Math.round(PRICE_ANCHORS.rationPack * 1.5); // 9 moedas base
export const CARAVAN_MOVE_SPEED = 42;

const CARAVAN_MERCHANT_NAMES = [
  'Bram, Mercador da Estrada',
  'Mirella da Caravana Dourada',
  'Orin, Viajante das Terras Altas',
  'Talia das Rotas Antigas',
  'Dorian, Comerciante Errante',
];

export type CaravanEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget
) => void;

export function getCaravanCooldownDays(world: WorldState): number {
  const storyteller = getStorytellerId(world);
  if (storyteller === 'serene') return 5;
  if (storyteller === 'chaos') return 11;
  return 9;
}

export function getCaravanArrivalChance(world: WorldState): number {
  const baseChance = 0.24;
  return Math.min(0.75, baseChance * getPositiveEventProbabilityMultiplier(world));
}

export function getCaravanEffectivePrice(
  basePrice: number,
  markupMultiplier: number,
  discountMultiplier = 1.0
): number {
  const safeMarkup =
    Number.isFinite(markupMultiplier) && markupMultiplier > 0
      ? markupMultiplier
      : CARAVAN_DEFAULT_MARKUP;
  const safeDiscount =
    Number.isFinite(discountMultiplier) && discountMultiplier > 0 ? discountMultiplier : 1.0;
  return Math.max(1, Math.round(Math.max(1, basePrice) * safeMarkup * safeDiscount));
}

export function getCaravanBuybackPrice(baseValue: number, bonusRatio = 0): number {
  const safeBonus = Number.isFinite(bonusRatio) && bonusRatio > 0 ? bonusRatio : 0;
  return Math.max(
    1,
    Math.round(Math.max(1, baseValue) * (CARAVAN_SURPLUS_BUY_RATIO + safeBonus))
  );
}

/**
 * Escolhe a vila alvo da Caravana priorizando vilas com `market_stall` concluída
 * e rotacionando organicamente entre vilas elegíveis quando há múltiplas vilas.
 */
export function pickCaravanTargetVillage(
  world: WorldState,
  rng: () => number
): WorldState['villages'][number] | null {
  if (!world.villages || world.villages.length === 0) return null;
  if (world.villages.length === 1) return world.villages[0];

  const withMarket = world.villages.filter((v) =>
    world.structures.some((s) => s.kind === 'market_stall' && s.complete && s.villageId === v.id)
  );
  const pool = withMarket.length > 0 ? withMarket : world.villages;
  const rotationIdx =
    Math.floor((world.time.totalDays + Math.floor(rng() * pool.length)) % pool.length);
  return pool[Math.max(0, Math.min(pool.length - 1, rotationIdx))] ?? pool[0];
}

export function getCaravanTargetVillage(world: WorldState): WorldState['villages'][number] | null {
  const caravan = world.merchantCaravan;
  if (!caravan) return world.villages[0] ?? null;
  return (
    getAgentVillage(world, { x: caravan.anchorX, y: caravan.anchorY }) ??
    world.villages[0] ??
    null
  );
}

/**
 * Localiza um ponto seco e plano próximo à vila alvo (160..340px)
 * livre de rios, lagos, costa e estruturas construídas para estacionar a carroça.
 */
export function findCaravanParkingSpot(
  world: WorldState,
  rng: () => number,
  targetVillage?: WorldState['villages'][number] | null
): { x: number; y: number } | null {
  const village = targetVillage ?? pickCaravanTargetVillage(world, rng);
  if (!village) return null;

  const rings = [185, 235, 285, 335, 145];
  const angleSteps = 20;
  const startOffset = rng() * Math.PI * 2;

  for (const radius of rings) {
    for (let i = 0; i < angleSteps; i++) {
      const angle = startOffset + (i / angleSteps) * Math.PI * 2;
      const cx = Math.round(village.centerX + Math.cos(angle) * radius);
      const cy = Math.round(village.centerY + Math.sin(angle) * radius * 0.78);

      if (cx < 140 || cx > world.map.width - 140) continue;
      if (cy < MOUNTAIN_BAND_Y + 80 || cy > world.map.height - 140) continue;
      if (isPointInWater(cx, cy, world.map, 36)) continue;
      if (overlapsBuiltObjects(cx, cy, 'market_stall', world.structures, world.farmPlots)) {
        continue;
      }

      return { x: cx, y: cy };
    }
  }

  // Fallback seguro próximo ao centro seco
  if (!isPointInWater(village.centerX + 95, village.centerY + 75, world.map, 24)) {
    return { x: Math.round(village.centerX + 95), y: Math.round(village.centerY + 75) };
  }
  return null;
}

const RACIAL_RECIPE_IDS_BY_RACE: Record<'elf' | 'dwarf' | 'orc', readonly string[]> = {
  elf: ['forge_elven_cloak'],
  dwarf: ['forge_light_crossbow', 'forge_battle_greataxe'],
  orc: ['forge_orc_hide'],
};

const ALL_RACIAL_EXCLUSIVE_RECIPE_IDS = new Set<string>([
  ...RACIAL_RECIPE_IDS_BY_RACE.elf,
  ...RACIAL_RECIPE_IDS_BY_RACE.dwarf,
  ...RACIAL_RECIPE_IDS_BY_RACE.orc,
]);

export function buildCaravanCraftedOffer(world: WorldState, rng: () => number): CraftedItem[] {
  const isEarlyYear1 = world.time.totalDays < 24;
  const racialEnabled = getWorldRules(world).caravanRacialItemsEnabled;
  const activeRaces = Array.from(
    new Set(
      (world.villages ?? [])
        .map((v) => v.race)
        .filter((r): r is 'elf' | 'dwarf' | 'orc' => r === 'elf' || r === 'dwarf' || r === 'orc')
    )
  );

  const baseRecipes = getActiveForgeRecipes(isEarlyYear1 ? 1 : 2).filter(
    (r) =>
      (r.slot === 'weapon' || r.slot === 'armor' || r.slot === 'shield') &&
      (!isEarlyYear1 || r.armorCategory !== 'heavy') &&
      (racialEnabled || !ALL_RACIAL_EXCLUSIVE_RECIPE_IDS.has(r.id))
  );

  const racialCandidates =
    racialEnabled && activeRaces.length > 0
      ? getActiveForgeRecipes(2).filter((r) =>
          activeRaces.some((race) => RACIAL_RECIPE_IDS_BY_RACE[race].includes(r.id))
        )
      : [];

  const activeRecipes =
    baseRecipes.length > 0 ? baseRecipes : racialCandidates;
  if (activeRecipes.length === 0) return [];

  const count = rng() < 0.55 || racialCandidates.length > 0 ? 2 : 1;
  const items: CraftedItem[] = [];
  const usedRecipes = new Set<string>();

  for (let i = 0; i < count; i++) {
    let recipePool = activeRecipes.filter((r) => !usedRecipes.has(r.id));
    if (i === 0 && racialCandidates.length > 0) {
      const availRacial = racialCandidates.filter((r) => !usedRecipes.has(r.id));
      if (availRacial.length > 0) {
        recipePool = availRacial;
      }
    }
    const pool = recipePool.length > 0 ? recipePool : activeRecipes;
    const recipe = pool[Math.floor(rng() * pool.length)];
    usedRecipes.add(recipe.id);

    const rarity = rng() < (isEarlyYear1 ? 0.08 : 0.22) ? 'Lendário' : 'Raro';
    const baseItem = buildCraftedItemFromRecipe(
      world,
      recipe,
      rarity,
      'Caravana do Mercador',
      rng
    );
    const allowedEffects = recipe.allowedEffects ?? [];
    const specialEffect =
      baseItem.specialEffect ??
      (allowedEffects.length > 0 && rng() < 0.45
        ? allowedEffects[Math.floor(rng() * allowedEffects.length)]
        : undefined);

    items.push({
      ...baseItem,
      id: `caravan_item_${baseItem.id.replace(/^craft_/, '')}`,
      name: `${recipe.name} da Caravana`,
      ...(specialEffect ? { specialEffect } : {}),
    });
  }

  return items;
}

/**
 * Encontra o índice mais próximo na Estrada Comercial (`map.tradeRoad`) para um ponto dado.
 */
function findClosestTradeRoadIndex(world: WorldState, x: number, y: number): number {
  const road = world.map.tradeRoad;
  if (!road || road.length === 0) return -1;
  let bestIdx = 0;
  let bestDistSq = Infinity;
  for (let i = 0; i < road.length; i++) {
    const dx = road[i].x - x;
    const dy = road[i].y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Instancia uma Caravana do Mercador no vale, percorrendo a Estrada Comercial (`map.tradeRoad`)
 * e estacionando em ponto seco próximo à aldeia.
 */
export function spawnMerchantCaravan(
  world: WorldState,
  rng: () => number,
  emitEvent?: CaravanEventEmitter,
  startParked = false
): MerchantCaravanState | null {
  const spot = findCaravanParkingSpot(world, rng);
  if (!spot) return null;

  const stayDays =
    CARAVAN_STAY_MIN_DAYS +
    Math.floor(rng() * (CARAVAN_STAY_MAX_DAYS - CARAVAN_STAY_MIN_DAYS + 1));
  const merchantName =
    CARAVAN_MERCHANT_NAMES[Math.floor(rng() * CARAVAN_MERCHANT_NAMES.length)];

  const road = world.map.tradeRoad;
  const hasTradeRoad = Boolean(road && road.length >= 3);
  const parkIdx = hasTradeRoad ? findClosestTradeRoadIndex(world, spot.x, spot.y) : -1;
  let roadDirection: 1 | -1 = rng() > 0.5 ? 1 : -1;
  if (hasTradeRoad && road) {
    if (parkIdx <= 1) roadDirection = -1;
    else if (parkIdx >= road.length - 2) roadDirection = 1;
  }

  let spawnX = spot.x + (rng() > 0.5 ? 240 : -240);
  let spawnY = spot.y + Math.round((rng() - 0.5) * 90);
  let initialRoadIndex = parkIdx;

  if (hasTradeRoad && road && parkIdx >= 0) {
    // Inicia 2 waypoints antes da vila ao longo da Estrada Comercial (ou no extremo se perto da borda)
    const entryOffset = roadDirection === 1 ? -2 : 2;
    const startIdx = Math.max(0, Math.min(road.length - 1, parkIdx + entryOffset));
    const startPt = road[startIdx];
    spawnX = startPt.x;
    spawnY = startPt.y;
    initialRoadIndex = startParked ? parkIdx : Math.max(0, Math.min(road.length - 1, startIdx + roadDirection));
  } else {
    if (isPointInWater(spawnX, spawnY, world.map, 20)) {
      spawnX = spot.x + (spawnX > spot.x ? -160 : 160);
    }
    if (isPointInWater(spawnX, spawnY, world.map, 20)) {
      spawnX = spot.x;
      spawnY = spot.y;
    }
  }

  const materialsOffer: Partial<Record<BiomeMaterialId, number>> = {
    ironOre: 2 + Math.floor(rng() * 3),
    hardwood: 2 + Math.floor(rng() * 2),
    granite: 1 + Math.floor(rng() * 2),
    ...(rng() < 0.65 ? { arcaneCrystal: 1 + Math.floor(rng() * 2) } : {}),
  };

  const initialFacing: 1 | -1 = spot.x >= spawnX ? 1 : -1;
  const caravan: MerchantCaravanState = {
    id: `caravan_${world.nextId++}`,
    merchantName,
    x: startParked ? spot.x : spawnX,
    y: startParked ? spot.y : spawnY,
    anchorX: spot.x,
    anchorY: spot.y,
    facing: initialFacing,
    phase: startParked ? 'parked' : 'arriving',
    arrivedDay: world.time.totalDays,
    departDay: world.time.totalDays + stayDays,
    coins: 95 + Math.floor(rng() * 45),
    markupMultiplier: CARAVAN_DEFAULT_MARKUP,
    craftedStock: buildCaravanCraftedOffer(world, rng),
    materialsOffer,
    medicineOffer: 1 + Math.floor(rng() * 3),
    fogMapOffer: 1,
    specialItem: rng() < 0.55 ? rollSpecialItem(world, rng) : null,
    lastTradeDay: -1,
    ...(hasTradeRoad
      ? {
          roadIndex: initialRoadIndex,
          roadDirection,
        }
      : {}),
    travelerAlive: true,
    travelerHp: 36,
    travelerMaxHp: 36,
    travelerFacing: initialFacing,
    travelerCombatCooldown: 0,
    travelerWalkPhase: 0,
    ambushActive: false,
  };

  world.merchantCaravan = caravan;
  world.lastCaravanDay = world.time.totalDays;

  emitEvent?.(
    'trade',
    `A Caravana de ${merchantName} entrou pela Estrada Comercial trazendo mercadorias raras e mapas!`,
    { x: caravan.x, y: caravan.y }
  );

  return caravan;
}

/**
 * Avalia diariamente se uma Caravana do Mercador chega ao vale.
 * Respeita proteção inicial (Dia >= 8) e favorece frequência maior em Vale Sereno.
 */
export function maybeSpawnMerchantCaravan(
  world: WorldState,
  rng: () => number,
  emitEvent?: CaravanEventEmitter
): MerchantCaravanState | null {
  if (world.merchantCaravan) {
    // Limpa carroça abandonada após término da estadia para evitar softlock permanente
    if (
      world.merchantCaravan.travelerAlive === false &&
      world.time.totalDays >= Math.max(world.merchantCaravan.departDay, world.merchantCaravan.arrivedDay + 2)
    ) {
      world.merchantCaravan = null;
    } else {
      return null;
    }
  }
  if (world.time.totalDays < CARAVAN_MIN_DAY) return null;

  const cooldown = getCaravanCooldownDays(world);
  const lastDay = world.lastCaravanDay ?? -999;
  if (world.time.totalDays - lastDay < cooldown) return null;

  const chance = getCaravanArrivalChance(world);
  if (rng() >= chance) return null;

  return spawnMerchantCaravan(world, rng, emitEvent, false);
}

/**
 * Revela 1 setor/chunk periférico menos explorado na Névoa de Guerra ao comprar um Mapa da Névoa.
 */
export function revealRandomUnexploredFogSector(
  world: WorldState,
  rng: () => number
): { revealed: boolean; chunkName: string; x: number; y: number } {
  if (!world.fogOfWar) {
    const focusVillage = getCaravanTargetVillage(world);
    world.fogOfWar = createInitialFog(
      focusVillage?.centerX ?? world.map.width * 0.5,
      focusVillage?.centerY ?? world.map.height * 0.5,
      undefined,
      world.map
    );
  }
  const fog = world.fogOfWar;
  const bytes = getCachedFogBytes(fog);

  const centerChunk = getCenterChunk(world.map);
  const chunks = (world.map.chunks ?? []).filter(
    (c) => !(c.col === centerChunk.col && c.row === centerChunk.row)
  );
  const candidates: Array<{
    name: string;
    cx: number;
    cy: number;
    unexploredCells: number;
  }> = [];

  for (const ch of chunks) {
    const cx = ch.col * CHUNK_WIDTH + CHUNK_WIDTH * 0.5;
    const cy = ch.row * CHUNK_HEIGHT + CHUNK_HEIGHT * 0.5;
    const minC = Math.max(0, Math.floor((ch.col * CHUNK_WIDTH) / fog.cellSize));
    const maxC = Math.min(fog.cols - 1, Math.floor(((ch.col + 1) * CHUNK_WIDTH - 1) / fog.cellSize));
    const minR = Math.max(0, Math.floor((ch.row * CHUNK_HEIGHT) / fog.cellSize));
    const maxR = Math.min(fog.rows - 1, Math.floor(((ch.row + 1) * CHUNK_HEIGHT - 1) / fog.cellSize));

    let unexplored = 0;
    for (let r = minR; r <= maxR; r += 2) {
      for (let c = minC; c <= maxC; c += 2) {
        if (!isCellExplored(fog, c, r, bytes)) unexplored++;
      }
    }
    candidates.push({ name: ch.name, cx, cy, unexploredCells: unexplored });
  }

  candidates.sort((a, b) => b.unexploredCells - a.unexploredCells);
  const topPool = candidates.filter((c) => c.unexploredCells > 0).slice(0, 3);
  const picked =
    topPool.length > 0
      ? topPool[Math.floor(rng() * topPool.length)]
      : candidates[0] ?? { name: 'Terras Periféricas', cx: 1200, cy: 800, unexploredCells: 1 };

  const changed = revealFogAroundPosition(
    bytes,
    picked.cx,
    picked.cy,
    720,
    fog.cols,
    fog.rows,
    fog.cellSize
  );
  if (changed) {
    fog.exploredData = uint8ArrayToBase64(bytes);
  }

  return {
    revealed: changed,
    chunkName: picked.name,
    x: picked.cx,
    y: picked.cy,
  };
}

/**
 * Compra de Mapa da Névoa da Caravana (25 moedas base × markupMultiplier).
 */
export function buyCaravanFogMap(
  world: WorldState,
  buyer: Agent | Structure,
  rng: () => number,
  emitEvent?: CaravanEventEmitter
): { ok: boolean; cost: number; chunkName?: string } {
  const caravan = world.merchantCaravan;
  if (!caravan || caravan.phase !== 'parked' || caravan.travelerAlive === false || caravan.fogMapOffer <= 0) {
    return { ok: false, cost: 0 };
  }

  const buyerVillage =
    'kind' in buyer
      ? world.villages.find((v) => v.id === buyer.villageId) ?? getCaravanTargetVillage(world)
      : getAgentVillage(world, buyer) ?? getCaravanTargetVillage(world);
  const treasurerMod = buyerVillage
    ? getTreasurerCaravanModifiers(world, buyerVillage.id)
    : { purchaseDiscountMultiplier: 1.0 };
  const price = getCaravanEffectivePrice(
    CARAVAN_FOG_MAP_BASE_PRICE,
    caravan.markupMultiplier,
    treasurerMod.purchaseDiscountMultiplier
  );
  const isStructure = 'kind' in buyer;
  const availableCoins = isStructure ? (buyer.stallCoins ?? 0) : (buyer.coins ?? 0);
  if (availableCoins < price) {
    return { ok: false, cost: price };
  }

  if (isStructure) {
    buyer.stallCoins = availableCoins - price;
  } else {
    buyer.coins = availableCoins - price;
  }
  caravan.coins += price;
  caravan.fogMapOffer -= 1;

  const reveal = revealRandomUnexploredFogSector(world, rng);
  emitEvent?.(
    'trade',
    `A aldeia comprou um Mapa da Névoa da Caravana (${price} moedas), revelando ${reveal.chunkName}!`,
    { x: reveal.x, y: reveal.y }
  );

  return { ok: true, cost: price, chunkName: reveal.chunkName };
}

/**
 * Vende excedentes (peles, comida extra e tesouros como Coroa Amassada) para a Caravana a 65% do valor base.
 */
export function sellSurplusToCaravan(
  world: WorldState,
  emitEvent?: CaravanEventEmitter
): { coinsEarned: number; peltsSold: number; foodSold: number; treasuresSold: number } {
  const caravan = world.merchantCaravan;
  const village = getCaravanTargetVillage(world);
  if (!caravan || caravan.phase !== 'parked' || caravan.travelerAlive === false || !village || caravan.coins <= 0) {
    return { coinsEarned: 0, peltsSold: 0, foodSold: 0, treasuresSold: 0 };
  }

  const stall = world.structures.find(
    (s) => s.kind === 'market_stall' && s.complete && s.villageId === village.id
  );
  const merchantAgent =
    world.agents.find(
      (a) => a.alive && a.species === 'human' && a.villageId === village.id && a.profession === 'Mercador'
    ) ??
    world.agents.find(
      (a) => a.alive && a.species === 'human' && a.villageId === village.id && a.lifeStage !== 'child'
    );

  let coinsEarned = 0;
  let peltsSold = 0;
  let foodSold = 0;
  let treasuresSold = 0;

  const treasurerMod = getTreasurerCaravanModifiers(world, village.id);

  // 1. Peles excedentes (da barraquinha ou aldeia) compradas a 65% do valor base (+ bônus do Tesoureiro)
  const peltBuyPrice = getCaravanBuybackPrice(PELT_PRICE, treasurerMod.buybackBonusRatio);
  const availPelts = (stall?.stallPelts ?? 0) + (village.pelts ?? 0);
  if (availPelts > 2 && caravan.coins >= peltBuyPrice) {
    const toSell = Math.min(availPelts - 2, 6, Math.floor(caravan.coins / peltBuyPrice));
    if (toSell > 0) {
      let rem = toSell;
      if (stall && (stall.stallPelts ?? 0) > 0) {
        const fromStall = Math.min(rem, stall.stallPelts ?? 0);
        stall.stallPelts = (stall.stallPelts ?? 0) - fromStall;
        rem -= fromStall;
      }
      if (rem > 0 && (village.pelts ?? 0) > 0) {
        const fromVillage = Math.min(rem, village.pelts ?? 0);
        village.pelts = (village.pelts ?? 0) - fromVillage;
      }
      const payout = toSell * peltBuyPrice;
      caravan.coins -= payout;
      coinsEarned += payout;
      peltsSold = toSell;
    }
  }

  // 2. Excedente alimentar seguro (somente acima de pop * 10 para nunca arriscar fome)
  const aliveHumans = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === village.id
  ).length;
  const safeReserve = Math.max(24, aliveHumans * 10);
  const foodBuyPrice = getCaravanBuybackPrice(2, treasurerMod.buybackBonusRatio);
  if (village.food > safeReserve + 4 && caravan.coins >= foodBuyPrice) {
    const excess = Math.floor(village.food - safeReserve);
    const toSell = Math.min(excess, 8, Math.floor(caravan.coins / foodBuyPrice));
    if (toSell > 0) {
      village.food -= toSell;
      const payout = toSell * foodBuyPrice;
      caravan.coins -= payout;
      coinsEarned += payout;
      foodSold = toSell;
    }
  }

  // 3. Tesouros de masmorra (ex.: Coroa Amassada / dungeonLoot) carregados por habitantes a 65% (+ bônus do Tesoureiro)
  const treasureBuyPrice = getCaravanBuybackPrice(
    CARAVAN_TREASURE_BASE_VALUE,
    treasurerMod.buybackBonusRatio
  );
  for (const ag of world.agents) {
    if (!ag.alive || ag.species !== 'human') continue;
    const lootQty = ag.bag?.dungeonLoot ?? 0;
    if (lootQty <= 0 || caravan.coins < treasureBuyPrice) continue;
    const toSell = Math.min(lootQty, Math.floor(caravan.coins / treasureBuyPrice));
    if (toSell > 0 && ag.bag) {
      ag.bag.dungeonLoot = Math.max(0, lootQty - toSell);
      const payout = toSell * treasureBuyPrice;
      caravan.coins -= payout;
      ag.coins = (ag.coins ?? 0) + payout;
      coinsEarned += payout;
      treasuresSold += toSell;
    }
  }

  const villagePayout = coinsEarned - treasuresSold * treasureBuyPrice;
  if (villagePayout > 0) {
    if (stall) {
      stall.stallCoins = (stall.stallCoins ?? 0) + villagePayout;
    } else if (merchantAgent) {
      merchantAgent.coins = (merchantAgent.coins ?? 0) + villagePayout;
    }
  }

  if (coinsEarned > 0) {
    emitEvent?.(
      'trade',
      `A vila vendeu excedentes${treasuresSold > 0 ? ' e tesouros (Coroa Amassada)' : ''} para ${caravan.merchantName} por ${coinsEarned} moedas.`,
      { x: caravan.x, y: caravan.y }
    );
  }

  return { coinsEarned, peltsSold, foodSold, treasuresSold };
}

/**
 * Executa a rodada diária de comércio orgânico entre a aldeia e a Caravana estacionada.
 */
export function tradeVillageWithCaravan(
  world: WorldState,
  rng: () => number,
  emitEvent?: CaravanEventEmitter
): {
  soldCoins: number;
  boughtMaterials: number;
  boughtMedicine: number;
  boughtCrafted: boolean;
  boughtFogMap: boolean;
} {
  const caravan = world.merchantCaravan;
  const village = getCaravanTargetVillage(world);
  if (!caravan || caravan.phase !== 'parked' || caravan.travelerAlive === false || !village) {
    return {
      soldCoins: 0,
      boughtMaterials: 0,
      boughtMedicine: 0,
      boughtCrafted: false,
      boughtFogMap: false,
    };
  }

  const stall = world.structures.find(
    (s) => s.kind === 'market_stall' && s.complete && s.villageId === village.id
  );
  const herbalist = world.structures.find(
    (s) => s.kind === 'herbalist_hut' && s.complete && s.villageId === village.id
  );

  // 1. Vila vende excedentes e tesouros (65% do valor base)
  const sold = sellSurplusToCaravan(world, emitEvent);

  let boughtMaterials = 0;
  let boughtMedicine = 0;
  let boughtCrafted = false;
  let boughtFogMap = false;

  const treasurerMod = getTreasurerCaravanModifiers(world, village.id);

  // 2. Compra de Mapa da Névoa pela barraquinha ou adulto mais próspero
  if (caravan.fogMapOffer > 0) {
    const targetVillageId = stall?.villageId ?? world.villages[0]?.id;
    const mapBuyer =
      stall &&
      (stall.stallCoins ?? 0) >=
        getCaravanEffectivePrice(
          CARAVAN_FOG_MAP_BASE_PRICE,
          caravan.markupMultiplier,
          treasurerMod.purchaseDiscountMultiplier
        )
        ? stall
        : world.agents
            .filter(
              (a) =>
                a.alive &&
                a.species === 'human' &&
                a.lifeStage !== 'child' &&
                (!targetVillageId || (a.villageId || world.villages[0]?.id) === targetVillageId)
            )
            .sort((a, b) => (b.coins ?? 0) - (a.coins ?? 0))[0];
    if (mapBuyer) {
      const res = buyCaravanFogMap(world, mapBuyer, rng, emitEvent);
      boughtFogMap = res.ok;
    }
  }

  // 3. Compra de materiais T2/T3 pela barraquinha (usando markupMultiplier e desconto do Tesoureiro)
  if (stall && (stall.stallCoins ?? 0) >= 12) {
    const materialIds = Object.keys(caravan.materialsOffer) as BiomeMaterialId[];
    for (const matId of materialIds) {
      const qty = caravan.materialsOffer[matId] ?? 0;
      if (qty <= 0) continue;
      const entry = MATERIAL_CATALOG[matId];
      if (!entry) continue;
      const unitPrice = getCaravanEffectivePrice(
        entry.baseValue,
        caravan.markupMultiplier,
        treasurerMod.purchaseDiscountMultiplier
      );
      if ((stall.stallCoins ?? 0) < unitPrice) continue;
      const buyQty = Math.min(qty, 2, Math.floor((stall.stallCoins ?? 0) / unitPrice));
      if (buyQty > 0) {
        stall.stallCoins = (stall.stallCoins ?? 0) - buyQty * unitPrice;
        caravan.coins += buyQty * unitPrice;
        caravan.materialsOffer[matId] = qty - buyQty;
        addVillageMaterial(village, matId, buyQty);
        boughtMaterials += buyQty;
      }
    }
  }

  // 4. Compra de remédios naturais para a Botica (se houver Botica e estoque baixo)
  if (
    herbalist &&
    stall &&
    caravan.medicineOffer > 0 &&
    (herbalist.medicineStock ?? 0) < MAX_HERBALIST_MEDICINE
  ) {
    const medPrice = getCaravanEffectivePrice(
      CARAVAN_MEDICINE_BASE_PRICE,
      caravan.markupMultiplier,
      treasurerMod.purchaseDiscountMultiplier
    );
    const space = MAX_HERBALIST_MEDICINE - (herbalist.medicineStock ?? 0);
    const buyQty = Math.min(caravan.medicineOffer, space, Math.floor((stall.stallCoins ?? 0) / medPrice));
    if (buyQty > 0) {
      stall.stallCoins = (stall.stallCoins ?? 0) - buyQty * medPrice;
      caravan.coins += buyQty * medPrice;
      caravan.medicineOffer -= buyQty;
      herbalist.medicineStock = (herbalist.medicineStock ?? 0) + buyQty;
      boughtMedicine = buyQty;
    }
  }

  // 5. Compra de 1 item Raro/Lendário por herói elegível (`canEquip`) ou vitrine da Barraca
  if (caravan.craftedStock.length > 0) {
    for (let i = 0; i < caravan.craftedStock.length; i++) {
      const item = caravan.craftedStock[i];
      const itemPrice = getCaravanEffectivePrice(
        item.price,
        caravan.markupMultiplier,
        treasurerMod.purchaseDiscountMultiplier
      );

      const strictProficiency = getWorldRules(world).strictClassProficiency;
      // Tenta primeiro um herói adulto que cumpra `canEquip` e tenha moedas
      const hero = world.agents
        .filter(
          (a) =>
            a.alive &&
            a.species === 'human' &&
            a.lifeStage !== 'child' &&
            (a.coins ?? 0) >= itemPrice &&
            canEquip(a, item, { strictClassProficiency: strictProficiency }).ok
        )
        .sort((a, b) => (b.coins ?? 0) - (a.coins ?? 0))[0];

      if (hero && applyCraftedItemToAgent(hero, item, world)) {
        hero.coins = (hero.coins ?? 0) - itemPrice;
        caravan.coins += itemPrice;
        caravan.craftedStock.splice(i, 1);
        boughtCrafted = true;
        emitEvent?.(
          'trade',
          `${hero.name} adquiriu ${item.name} (${item.rarity}) na Caravana por ${itemPrice} moedas!`,
          { agentId: hero.id, x: caravan.x, y: caravan.y }
        );
        break;
      }
    }
  }

  caravan.lastTradeDay = world.time.totalDays;
  return {
    soldCoins: sold.coinsEarned,
    boughtMaterials,
    boughtMedicine,
    boughtCrafted,
    boughtFogMap,
  };
}

/**
 * Executa uma negociação física individual entre um habitante que caminhou até a Caravana estacionada
 * e o Viajante da Caravana (venda de tesouros/peles, compra de equipamento/remédio ou negócio do Mercador).
 */
export function tradeAgentWithCaravan(
  agent: Agent,
  world: WorldState,
  rng: () => number,
  emitEvent?: CaravanEventEmitter
): { traded: boolean; coinsDelta: number; summary?: string } {
  const caravan = world.merchantCaravan;
  if (!caravan || caravan.phase !== 'parked' || caravan.travelerAlive === false) {
    return { traded: false, coinsDelta: 0 };
  }

  let traded = false;
  let coinsDelta = 0;
  let summary: string | undefined;

  const agentVillage = getAgentVillage(world, agent) ?? world.villages[0];
  const treasurerMod = agentVillage
    ? getTreasurerCaravanModifiers(world, agentVillage.id)
    : { buybackBonusRatio: 0, purchaseDiscountMultiplier: 1.0 };

  // 1. Venda de tesouros de masmorra carregados pelo habitante
  const lootQty = agent.bag?.dungeonLoot ?? 0;
  const treasureBuyPrice = getCaravanBuybackPrice(
    CARAVAN_TREASURE_BASE_VALUE,
    treasurerMod.buybackBonusRatio
  );
  if (lootQty > 0 && caravan.coins >= treasureBuyPrice && agent.bag) {
    const qty = Math.min(lootQty, Math.floor(caravan.coins / treasureBuyPrice));
    if (qty > 0) {
      const payout = qty * treasureBuyPrice;
      agent.bag.dungeonLoot = Math.max(0, lootQty - qty);
      caravan.coins -= payout;
      agent.coins = (agent.coins ?? 0) + payout;
      coinsDelta += payout;
      traded = true;
      summary = `vendeu ${qty} tesouro(s) por ${payout} moedas`;
    }
  }

  // 2. Venda de peles carregadas
  const peltQty = agent.carryingPelts ?? 0;
  const peltBuyPrice = getCaravanBuybackPrice(PELT_PRICE, treasurerMod.buybackBonusRatio);
  if (peltQty > 0 && caravan.coins >= peltBuyPrice) {
    const qty = Math.min(peltQty, Math.floor(caravan.coins / peltBuyPrice));
    if (qty > 0) {
      const payout = qty * peltBuyPrice;
      agent.carryingPelts = Math.max(0, peltQty - qty);
      caravan.coins -= payout;
      agent.coins = (agent.coins ?? 0) + payout;
      coinsDelta += payout;
      traded = true;
      summary = summary ?? `vendeu ${qty} pele(s) por ${payout} moedas`;
    }
  }

  // 3. Compra de equipamento Raro/Lendário se o habitante puder equipar e pagar
  if (caravan.craftedStock.length > 0) {
    for (let i = 0; i < caravan.craftedStock.length; i++) {
      const item = caravan.craftedStock[i];
      const itemPrice = getCaravanEffectivePrice(
        item.price,
        caravan.markupMultiplier,
        treasurerMod.purchaseDiscountMultiplier
      );
      if (
        (agent.coins ?? 0) < itemPrice ||
        !canEquip(agent, item, {
          strictClassProficiency: getWorldRules(world).strictClassProficiency,
        }).ok
      ) {
        continue;
      }
      if (!applyCraftedItemToAgent(agent, item, world)) continue;
      agent.coins = (agent.coins ?? 0) - itemPrice;
      caravan.coins += itemPrice;
      coinsDelta -= itemPrice;
      caravan.craftedStock.splice(i, 1);
      traded = true;
      summary = `adquiriu ${item.name} por ${itemPrice} moedas`;
      break;
    }
  }

  // 4. Curandeiro reabastecendo remédio da Botica direto da Caravana
  if (!traded && agent.profession === 'Curandeiro' && caravan.medicineOffer > 0) {
    const village = agentVillage;
    const hut = village
      ? world.structures.find(
          (s) => s.villageId === village.id && s.kind === 'herbalist_hut' && s.complete
        )
      : undefined;
    const medPrice = getCaravanEffectivePrice(
      CARAVAN_MEDICINE_BASE_PRICE,
      caravan.markupMultiplier,
      treasurerMod.purchaseDiscountMultiplier
    );
    if (hut && (hut.medicineStock ?? 0) < MAX_HERBALIST_MEDICINE && (agent.coins ?? 0) >= medPrice) {
      agent.coins = (agent.coins ?? 0) - medPrice;
      caravan.coins += medPrice;
      caravan.medicineOffer -= 1;
      hut.medicineStock = (hut.medicineStock ?? 0) + 1;
      coinsDelta -= medPrice;
      traded = true;
      summary = `comprou remédios raros para a Botica`;
    }
  }

  // 5. Mercador da vila coordena a rodada de atacado ou recebe comissão de intermediação
  if (!traded && agent.profession === 'Mercador') {
    if (caravan.lastTradeDay !== world.time.totalDays) {
      const bulk = tradeVillageWithCaravan(world, rng, emitEvent);
      if (
        bulk.soldCoins > 0 ||
        bulk.boughtMaterials > 0 ||
        bulk.boughtMedicine > 0 ||
        bulk.boughtCrafted ||
        bulk.boughtFogMap
      ) {
        traded = true;
        summary = 'negociou mercadorias da vila com a Caravana';
      }
    }
    if (!traded && caravan.coins >= 2) {
      caravan.coins -= 2;
      agent.coins = (agent.coins ?? 0) + 2;
      coinsDelta += 2;
      traded = true;
      summary = 'trocou especiarias na Caravana (+2 moedas)';
    }
  }

  if (traded) {
    caravan.lastTradeDay = world.time.totalDays;
    agent.thought = `Fiz bons negócios com ${caravan.merchantName}!`;
    pushVisualEffectCue(world, {
      kind: 'mastery_glow',
      x: caravan.x + 28,
      y: caravan.y - 12,
      color: '#E7B94C',
    });
    if (summary) {
      emitEvent?.('trade', `${agent.name} ${summary} na Caravana de ${caravan.merchantName}.`, {
        agentId: agent.id,
        x: caravan.x,
        y: caravan.y,
      });
    }
  }

  return { traded, coinsDelta, summary };
}

/**
 * Emboscada rara e calibrada na Estrada Comercial durante `arriving` ou `departing`.
 * Spawna 2–3 ameaças T1–T2 (lobos/slimes ou invasores goblins — nunca T3/Chefe) e cria contrato
 * de escolta de emergência na Guilda dos Aventureiros.
 */
export function tryTriggerCaravanAmbush(
  world: WorldState,
  rng: () => number,
  emitEvent?: CaravanEventEmitter,
  force = false
): { triggered: boolean; ambusherCount: number; escortQuestId?: string } {
  const caravan = world.merchantCaravan;
  if (
    !caravan ||
    caravan.travelerAlive === false ||
    caravan.ambushActive ||
    (caravan.phase !== 'arriving' && caravan.phase !== 'departing')
  ) {
    return { triggered: false, ambusherCount: 0 };
  }

  if (!force) {
    if (world.time.totalDays < 10) return { triggered: false, ambusherCount: 0 };
    const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human').length;
    if (aliveHumans < 7) return { triggered: false, ambusherCount: 0 };
    if (world.time.totalDays - (caravan.ambushedDay ?? -999) < 4) {
      return { triggered: false, ambusherCount: 0 };
    }
    const chance = Math.min(0.18, 0.065 * getCrisisProbabilityMultiplier(world));
    if (rng() >= chance) return { triggered: false, ambusherCount: 0 };
  }

  const tooCloseToVillage = world.villages.some(
    (v) => Math.hypot(caravan.x - v.centerX, caravan.y - v.centerY) < 240
  );
  if (!force && tooCloseToVillage) {
    return { triggered: false, ambusherCount: 0 };
  }

  const ambusherCount = 2 + (rng() < 0.45 ? 1 : 0);
  let spawned = 0;

  // 1) Prioriza patrulha real de Bandidos (Passo 6B.2)
  const banditAmbush = tryBanditAmbushCaravan(world, caravan.x, caravan.y);
  if (banditAmbush && banditAmbush.bandits.length > 0) {
    spawned += banditAmbush.bandits.length;
  }

  // 2) Se não houve bandidos, tenta Goblins reais de acampamento ativo
  const hostileCamp = (world.goblinCamps ?? []).find((c) => c.state === 'active');
  const useGoblins = spawned === 0 && Boolean(hostileCamp && rng() < 0.55);

  if (useGoblins && hostileCamp) {
    const goblins = world.agents
      .filter((a) => a.alive && a.species === 'goblin' && a.goblinCampId === hostileCamp.id && !a.inDungeonId)
      .slice(0, ambusherCount);
    for (let i = 0; i < goblins.length; i++) {
      const ang = (i / Math.max(1, goblins.length)) * Math.PI * 2 + rng() * 0.5;
      const gx = caravan.x + Math.cos(ang) * 95;
      const gy = caravan.y + Math.sin(ang) * 75;
      if (!isPointInWater(gx, gy, world.map, 14)) {
        goblins[i].x = gx;
        goblins[i].y = gy;
        goblins[i].goblinRaidState = 'raiding';
        goblins[i].action = 'raiding';
        goblins[i].actionLabel = 'Emboscar caravana';
        goblins[i].targetPos = { x: caravan.x, y: caravan.y };
        spawned++;
      }
    }
  }

  // Completa ou gera 2–3 predadores/slimes T1–T2 secos ao redor da caravana (NUNCA T3/Chefe)
  if (!Array.isArray(world.monsters)) {
    world.monsters = [];
  }
  const speciesPool: Array<'wolf' | 'slime'> = ['wolf', 'slime'];
  for (let i = spawned; i < ambusherCount; i++) {
    const sp = speciesPool[i % speciesPool.length];
    let sx = caravan.x;
    let sy = caravan.y;
    for (let tries = 0; tries < 10; tries++) {
      const ang = (i / ambusherCount) * Math.PI * 2 + tries * 0.65;
      const dist = 70 + tries * 12;
      const cx = Math.max(100, Math.min(world.map.width - 100, caravan.x + Math.cos(ang) * dist));
      const cy = Math.max(MOUNTAIN_BAND_Y + 70, Math.min(world.map.height - 100, caravan.y + Math.sin(ang) * dist));
      if (!isPointInWater(cx, cy, world.map, 16)) {
        sx = cx;
        sy = cy;
        break;
      }
    }
    const mon = createMonsterEntity(
      `mon_ambush_${world.nextId++}`,
      sp,
      sx,
      sy,
      null,
      rng
    );
    mon.leashRadius = 420;
    mon.state = 'chasing';
    world.monsters.push(mon);
    spawned++;
  }

  if (spawned === 0) return { triggered: false, ambusherCount: 0 };

  caravan.ambushActive = true;
  caravan.ambushedDay = world.time.totalDays;
  caravan.travelerHp = caravan.travelerHp ?? 36;
  caravan.travelerMaxHp = caravan.travelerMaxHp ?? 36;
  caravan.travelerCombatCooldown = 0.6;

  emitEvent?.(
    'raid',
    `Emboscada na Estrada Comercial! A Caravana de ${caravan.merchantName} foi cercada e pede escolta urgente!`,
    { x: caravan.x, y: caravan.y }
  );

  // Gera contrato automático de escolta na Guilda e tenta despachar um grupo imediatamente
  let escortQuestId: string | undefined;
  const guild = world.structures.find((s) => s.kind === 'adventurer_guild' && s.complete);
  if (guild) {
    if (!Array.isArray(world.guildQuests)) {
      world.guildQuests = [];
    }
    const existing = world.guildQuests.find(
      (q) => q.kind === 'escort' && (q.status === 'open' || q.status === 'active')
    );
    if (existing) {
      existing.targetX = caravan.x;
      existing.targetY = caravan.y;
      escortQuestId = existing.id;
    } else {
      escortQuestId = `quest_escort_${world.nextId++}`;
      world.guildQuests.push({
        id: escortQuestId,
        kind: 'escort',
        title: `Escoltar Caravana de ${caravan.merchantName.split(',')[0]}`,
        dangerTier: 1,
        targetId: caravan.id,
        targetX: caravan.x,
        targetY: caravan.y,
        rewardCoins: 24,
        rewardXp: 42,
        createdDay: world.time.totalDays,
        expiresDay: world.time.totalDays + 3,
        status: 'open',
        source: 'auto',
      });
    }
    formAdventurerParty(world, rng, emitEvent);
  }

  return { triggered: true, ambusherCount: spawned, escortQuestId };
}

/**
 * Atualiza a movimentação contínua pela Estrada Comercial (`arriving -> parked -> departing`),
 * a presença física do viajante e eventual combate de emboscada.
 */
export function stepMerchantCaravan(
  world: WorldState,
  dt: number,
  emitEvent?: CaravanEventEmitter
): void {
  const caravan = world.merchantCaravan;
  if (!caravan) return;

  // Regra física absoluta (v0.25.3): sem o viajante vivo, a carroça permanece parada na estrada.
  // Após encerrar o prazo de permanência, é removida para não causar softlock de caravanas futuras.
  if (caravan.travelerAlive === false) {
    caravan.ambushActive = false;
    if (world.time.totalDays >= Math.max(caravan.departDay, caravan.arrivedDay + 2)) {
      emitEvent?.(
        'trade',
        `A carroça abandonada de ${caravan.merchantName} foi recolhida da Estrada Comercial.`,
        { x: caravan.x, y: caravan.y }
      );
      world.merchantCaravan = null;
    }
    return;
  }

  // Sincroniza desconto de escolta (1.2 -> 1.0 quando há grupo da Guilda escoltando)
  const hasActiveEscort = syncCaravanEscortMarkup(world);

  // Combate de emboscada na estrada: caravana para e o viajante (+ escolta se houver) se defende
  if (caravan.ambushActive) {
    const nearbyMonsters = (world.monsters ?? []).filter(
      (m) => m.state !== 'dead' && m.hp > 0 && Math.hypot(m.x - caravan.x, m.y - caravan.y) <= 260
    );
    const nearbyGoblins = world.agents.filter(
      (g) =>
        g.alive &&
        g.species === 'goblin' &&
        !g.inDungeonId &&
        Math.hypot(g.x - caravan.x, g.y - caravan.y) <= 260
    );
    const nearbyBandits = world.agents.filter(
      (b) =>
        b.alive &&
        b.species === 'bandit' &&
        b.banditState !== 'retreating' &&
        Math.hypot(b.x - caravan.x, b.y - caravan.y) <= 260
    );

    if (nearbyMonsters.length === 0 && nearbyGoblins.length === 0 && nearbyBandits.length === 0) {
      caravan.ambushActive = false;
      emitEvent?.(
        'trade',
        `A emboscada contra ${caravan.merchantName} foi contida e a caravana retomou a viagem!`,
        { x: caravan.x, y: caravan.y }
      );
    } else {
      // Aproxima hostis próximos e resolve troca lenta de golpes com o viajante e escolta
      const closeHostileDist = 62;
      for (const m of nearbyMonsters) {
        const d = Math.hypot(caravan.x - m.x, caravan.y - m.y);
        if (d > closeHostileDist && !m.aggroTargetId) {
          moveEntityTowardWithBridge(m, caravan.x, caravan.y, 36, dt, world);
        }
      }
      const engagingMonsters = nearbyMonsters.filter(
        (m) => Math.hypot(m.x - caravan.x, m.y - caravan.y) <= closeHostileDist + 16
      );
      const engagingGoblins = nearbyGoblins.filter(
        (g) => Math.hypot(g.x - caravan.x, g.y - caravan.y) <= closeHostileDist + 16
      );
      const engagingBandits = nearbyBandits.filter(
        (b) => Math.hypot(b.x - caravan.x, b.y - caravan.y) <= closeHostileDist + 24
      );
      caravan.travelerCombatCooldown = Math.max(0, (caravan.travelerCombatCooldown ?? 0) - dt);
      if (
        (engagingMonsters.length > 0 || engagingGoblins.length > 0 || engagingBandits.length > 0) &&
        caravan.travelerCombatCooldown <= 0
      ) {
        caravan.travelerCombatCooldown = 1.65;
        const rawIncoming =
          engagingMonsters.length * 2 + engagingGoblins.length * 2 + engagingBandits.length * 2;
        const incoming = Math.min(6, hasActiveEscort ? Math.max(1, Math.floor(rawIncoming * 0.5)) : rawIncoming);
        caravan.travelerHp = Math.max(0, (caravan.travelerHp ?? 36) - incoming);
        const defenseDmg = hasActiveEscort ? 5 : 2;
        // Contra-ataque defensivo do viajante (e reforço se escoltado)
        const ambushRng = createRng(
          world.seed + world.time.totalDays * 131 + Math.floor(world.elapsedRealSeconds * 10) + world.nextId
        );
        if (engagingBandits[0]) {
          const b = engagingBandits[0];
          applyAgentHpDelta(b, -defenseDmg, hasActiveEscort ? 0 : 1);
          caravan.travelerFacing = b.x >= caravan.x ? 1 : -1;
          if (b.hp <= 0) {
            b.alive = false;
            b.vx = 0;
            b.vy = 0;
            handleBanditDefeatedByHuman(world, b, ambushRng, false, (t, msg, tgt) =>
              emitEvent?.(t, msg, tgt)
            );
            handleAgentLoss(b, world, (t, msg, tgt) => emitEvent?.(t, msg, tgt));
          }
        } else if (engagingMonsters[0]) {
          const mon = engagingMonsters[0];
          mon.hp = Math.max(hasActiveEscort ? 0 : 1, mon.hp - defenseDmg);
          caravan.travelerFacing = mon.x >= caravan.x ? 1 : -1;
          if (mon.hp <= 0) {
            handleMonsterDefeated(mon, null, world, ambushRng, (t, msg, tgt) =>
              emitEvent?.(t, msg, tgt)
            );
          }
        } else if (engagingGoblins[0]) {
          const gob = engagingGoblins[0];
          applyAgentHpDelta(gob, -defenseDmg, hasActiveEscort ? 0 : 1);
          caravan.travelerFacing = gob.x >= caravan.x ? 1 : -1;
          if (gob.hp <= 0) {
            gob.alive = false;
            gob.vx = 0;
            gob.vy = 0;
            handleAgentLoss(gob, world, (t, msg, tgt) => emitEvent?.(t, msg, tgt));
          }
        }
        if (caravan.travelerHp <= 0) {
          caravan.travelerAlive = false;
          caravan.ambushActive = false;
          emitEvent?.(
            'death',
            `${caravan.merchantName} caiu em uma emboscada na Estrada Comercial! A carroça ficou parada na estrada.`,
            { x: caravan.x, y: caravan.y }
          );
          return;
        }
      }
      return;
    }
  }

  const road = world.map.tradeRoad;
  const hasRoad = Boolean(road && road.length >= 3);

  if (caravan.phase === 'arriving') {
    const parkIdx = hasRoad ? findClosestTradeRoadIndex(world, caravan.anchorX, caravan.anchorY) : -1;
    const dir = caravan.roadDirection ?? 1;
    let targetX = caravan.anchorX;
    let targetY = caravan.anchorY;
    let advancingWaypoint = false;

    if (hasRoad && road && parkIdx >= 0 && typeof caravan.roadIndex === 'number') {
      const idx = Math.max(0, Math.min(road.length - 1, caravan.roadIndex));
      const reachedParkWaypoint =
        (dir === 1 && idx >= parkIdx) || (dir === -1 && idx <= parkIdx);
      if (!reachedParkWaypoint) {
        targetX = road[idx].x;
        targetY = road[idx].y;
        advancingWaypoint = true;
      }
    }

    const dx = targetX - caravan.x;
    const dy = targetY - caravan.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= 10) {
      caravan.x = targetX;
      caravan.y = targetY;
      if (advancingWaypoint && hasRoad && road && typeof caravan.roadIndex === 'number') {
        caravan.roadIndex = Math.max(0, Math.min(road.length - 1, caravan.roadIndex + dir));
      } else {
        caravan.x = caravan.anchorX;
        caravan.y = caravan.anchorY;
        caravan.phase = 'parked';
        if (parkIdx >= 0) caravan.roadIndex = parkIdx;
      }
    } else if (!hasRoad) {
      const proxy = {
        x: caravan.x,
        y: caravan.y,
        vx: 0,
        vy: 0,
        facing: caravan.facing,
        walkPhase: caravan.travelerWalkPhase ?? 0,
      };
      moveEntityTowardWithBridge(proxy, targetX, targetY, CARAVAN_MOVE_SPEED, dt, world);
      caravan.x = proxy.x;
      caravan.y = proxy.y;
      caravan.facing = proxy.facing;
      caravan.travelerFacing = proxy.facing;
      caravan.travelerWalkPhase = proxy.walkPhase;
    } else {
      const step = Math.min(dist, CARAVAN_MOVE_SPEED * dt);
      caravan.x += (dx / dist) * step;
      caravan.y += (dy / dist) * step;
      if (Math.abs(dx) > 1) {
        caravan.facing = dx >= 0 ? 1 : -1;
        caravan.travelerFacing = caravan.facing;
      }
      caravan.travelerWalkPhase = (caravan.travelerWalkPhase ?? 0) + step * 0.19;
    }
    return;
  }

  if (caravan.phase === 'parked') {
    if (world.time.totalDays >= caravan.departDay) {
      caravan.phase = 'departing';
      if (hasRoad && road) {
        const parkIdx = findClosestTradeRoadIndex(world, caravan.anchorX, caravan.anchorY);
        const dir = caravan.roadDirection ?? (parkIdx < road.length - 1 ? 1 : -1);
        caravan.roadDirection = dir;
        caravan.roadIndex = Math.max(0, Math.min(road.length - 1, parkIdx + dir));
      }
      emitEvent?.(
        'trade',
        `A Caravana de ${caravan.merchantName} levantou acampamento e segue viagem pela Estrada Comercial.`,
        { x: caravan.x, y: caravan.y }
      );
    }
    return;
  }

  if (caravan.phase === 'departing') {
    const dir = caravan.roadDirection ?? caravan.facing;
    let targetX = caravan.anchorX + (caravan.facing >= 0 ? 280 : -280);
    let targetY = caravan.anchorY;
    let usingRoad = false;

    if (hasRoad && road && typeof caravan.roadIndex === 'number') {
      const idx = Math.max(0, Math.min(road.length - 1, caravan.roadIndex));
      targetX = road[idx].x;
      targetY = road[idx].y;
      usingRoad = true;
    }

    const dx = targetX - caravan.x;
    const dy = targetY - caravan.y;
    const dist = Math.hypot(dx, dy);
    const distFromAnchor = Math.hypot(caravan.x - caravan.anchorX, caravan.y - caravan.anchorY);

    if (
      distFromAnchor >= 720 ||
      caravan.x < 100 ||
      caravan.x > world.map.width - 100 ||
      (!usingRoad && dist <= 10)
    ) {
      world.merchantCaravan = null;
      return;
    }

    if (usingRoad && road && dist <= 12) {
      const nextIdx = (caravan.roadIndex ?? 0) + dir;
      if (nextIdx < 0 || nextIdx >= road.length) {
        world.merchantCaravan = null;
        return;
      }
      caravan.roadIndex = nextIdx;
      return;
    }

    if (!usingRoad) {
      const proxy = {
        x: caravan.x,
        y: caravan.y,
        vx: 0,
        vy: 0,
        facing: caravan.facing,
        walkPhase: caravan.travelerWalkPhase ?? 0,
      };
      moveEntityTowardWithBridge(proxy, targetX, targetY, CARAVAN_MOVE_SPEED, dt, world);
      caravan.x = proxy.x;
      caravan.y = proxy.y;
      caravan.facing = proxy.facing;
      caravan.travelerFacing = proxy.facing;
      caravan.travelerWalkPhase = proxy.walkPhase;
      return;
    }

    const step = Math.min(dist, CARAVAN_MOVE_SPEED * dt);
    caravan.x += (dx / Math.max(1, dist)) * step;
    caravan.y += (dy / Math.max(1, dist)) * step;
    if (Math.abs(dx) > 1) {
      caravan.facing = dx >= 0 ? 1 : -1;
      caravan.travelerFacing = caravan.facing;
    }
    caravan.travelerWalkPhase = (caravan.travelerWalkPhase ?? 0) + step * 0.19;
  }
}
