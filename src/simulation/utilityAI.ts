import type { Agent, FarmPlot, WorldState } from '../types/world';
import { hasInnateTrait, hasMagicAffinity } from './traits';
import {
  HOUSE_STONE_UPGRADE_WOOD_COST,
  HOUSE_WOOD_COST,
  HUT_WOOD_COST,
  MAX_VILLAGE_HOUSES,
  UPGRADE_WOOD_COST,
} from './villages';
import { getTreasurerCaravanModifiers } from './council';
import {
  canForgeAnyRecipe,
  FORGE_LV1_MIN_POPULATION,
  FORGE_LV1_WOOD_COST,
  FORGE_LV2_MIN_POPULATION,
  FORGE_LV2_WOOD_COST,
  getCompletedBlacksmithForge,
  getCompletedMarketStall,
  getVillageFoodCap,
  MARKET_MIN_COMPLETED_HOUSES,
  MARKET_MIN_POPULATION,
  MARKET_WOOD_COST,
  MAX_STALL_PELTS,
  TRAVEL_RATION_PACK_PRICE,
  WELL_WOOD_COST,
} from './economy';
import { STRUCTURE_ECONOMY_COSTS } from './economyTable';
import {
  GUILD_LV1_MIN_POPULATION,
  GUILD_LV1_WOOD_COST,
  GUILD_LV2_MIN_POPULATION,
  GUILD_LV2_WOOD_COST,
} from './guild';
import {
  ensureAgentBag,
  hasDeliverableBagGoods,
  hasVillageMaterials,
  isAgentBagFull,
} from './inventory';
import {
  getCompletedHerbalistHut,
  HERBALIST_HUT_MIN_POP,
  HERBALIST_HUT_WOOD_COST,
  MAX_HERBALIST_MEDICINE,
  MAX_HERBALIST_POTIONS,
} from './medicine';
import {
  findMemorialToVisit,
  MAX_VILLAGE_WATCHTOWERS,
  WATCHTOWER_MIN_POP,
  WATCHTOWER_WOOD_COST,
} from './settlement6A';
import { getDailyRhythmBonus, getTimeOfDayPeriod } from './dailyLife';
import { getLifeGoalUtilityBonus } from './lifeMilestones';
import { getCaravanTargetVillage } from './caravan';

export type UtilityIntent =
  | 'building'
  | 'hunting'
  | 'exploring'
  | 'fishing'
  | 'farming'
  | 'healing'
  | 'herbalism'
  | 'visiting_memorial'
  | 'trading'
  | 'forging'
  | 'mining'
  | 'chopping'
  | 'foraging'
  | 'socializing'
  | 'wandering';

export interface UtilityScores {
  building: number;
  hunting: number;
  exploring: number;
  fishing: number;
  farming: number;
  healing: number;
  herbalism: number;
  visiting_memorial: number;
  trading: number;
  forging: number;
  mining: number;
  chopping: number;
  foraging: number;
  socializing: number;
  wandering: number;
}

/**
 * Limiar de energia para descansar durante o dia — impactado diretamente
 * por Preguiçoso (descansa bem antes) e Trabalhador / Vigoroso (aguenta mais).
 */
export function getDayRestEnergyThreshold(agent: Pick<Agent, 'innateTraits' | 'lifeStage'>): number {
  let threshold = 28;
  if (hasInnateTrait(agent, 'Preguiçoso')) threshold += 14;
  if (hasInnateTrait(agent, 'Trabalhador')) threshold -= 7;
  if (hasInnateTrait(agent, 'Vigoroso')) threshold -= 5;
  if (agent.lifeStage === 'elder') threshold += 6;
  return Math.max(16, Math.min(48, threshold));
}

function isNonCombatantForDangerFilter(agent: Agent): boolean {
  return (
    agent.profession !== 'Caçador' &&
    !agent.guildMember &&
    !agent.acquiredTraits.includes('Veterano') &&
    agent.equipment?.weaponTier !== 'iron'
  );
}

function isPointInsideActiveDangerZone(world: WorldState, x: number, y: number): boolean {
  const zones = world.dangerZones;
  if (!zones || zones.length === 0) return false;
  const totalDays = world.time.totalDays;
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (z.expiresDay >= totalDays && Math.hypot(x - z.x, y - z.y) <= z.radius) {
      return true;
    }
  }
  return false;
}

export function findFarmPlotNeedingCare(world: WorldState, villageId: string): FarmPlot | null {
  const plots = world.farmPlots.filter((p) => p.villageId === villageId);
  if (plots.length === 0) return null;

  // Prioriza colheita madura, depois canteiro vazio, depois irrigação/cuidado
  const ripe = plots.find((p) => p.stage === 'ripe');
  if (ripe) return ripe;

  if (world.time.season === 'Inverno') return null;

  const empty = plots.find((p) => p.stage === 'empty');
  if (empty) return empty;

  const untended = plots.find((p) => p.tended < 65);
  return untended ?? plots[0];
}

export function findHealingPatient(agent: Agent, world: WorldState): Agent | null {
  const village = world.villages.find((v) => v.id === agent.villageId) ?? world.villages[0];
  let best: Agent | null = null;
  let worstScore = 0;

  for (const other of world.agents) {
    if (
      !other.alive ||
      other.species !== 'human' ||
      other.id === agent.id ||
      other.isInsideHouse ||
      other.inDungeonId ||
      other.captiveInStructureId ||
      other.diplomaticMission ||
      other.vendettaMission ||
      other.partyId
    ) {
      continue;
    }
    if (other.villageId !== agent.villageId) continue;
    if ((other.healCooldown ?? 0) > 0) continue;

    // Evita que o Curandeiro persiga caçadores ou exploradores em combate ativo longe da aldeia
    if (
      (other.action === 'hunting' || other.action === 'exploring') &&
      village &&
      Math.hypot(other.x - village.centerX, other.y - village.centerY) > 260
    ) {
      continue;
    }

    const hasCondition = Boolean(other.condition);
    if (!other.unconscious && !hasCondition && other.needs.health >= 85 && other.needs.energy >= 42) {
      continue;
    }

    const healthMissing = Math.max(0, 92 - other.needs.health);
    // Ferimentos reais (HP < 75%) têm peso 3× sobre cansaço comum; doenças/ferimentos graves e inconscientes têm prioridade máxima
    const injuryScore = other.needs.health < 75 ? healthMissing * 3.0 : healthMissing;
    const unconsciousBonus = other.unconscious ? 160 : 0;
    const conditionBonus = hasCondition ? 110 : 0;
    const energyMissing = Math.max(0, 52 - other.needs.energy) * 0.55;
    const need = injuryScore + energyMissing + unconsciousBonus + conditionBonus;
    if (need > 14 && need > worstScore) {
      worstScore = need;
      best = other;
    }
  }

  return best;
}

/**
 * Utility AI enxuta: pontua ações produtivas e sociais combinando
 * Personalidade Base, Traços Inatos/Adquiridos, Profissão e necessidade da aldeia.
 */
export function scoreProductiveActivities(agent: Agent, world: WorldState): UtilityScores {
  const village = world.villages.find((v) => v.id === agent.villageId) ?? world.villages[0];
  const aliveVillagers = world.agents.filter((a) => a.alive && a.villageId === village.id);
  const villageHouses = world.structures.filter(
    (s) => s.villageId === village.id && s.kind === 'house'
  );
  const campfire = world.structures.find(
    (s) => s.villageId === village.id && s.kind === 'campfire'
  );
  const completedStall = getCompletedMarketStall(world, village.id);

  const isAutumn = world.time.season === 'Outono';
  const isWinter = world.time.season === 'Inverno';
  const totalAvailableFood = village.food + (completedStall?.stallFood ?? 0);
  const seasonalFoodCap = getVillageFoodCap(aliveVillagers.length, world.time.season);
  const lowThresholdPerCapita = isAutumn ? 6.0 : isWinter ? 4.6 : 3.6;

  const villageFoodLow =
    totalAvailableFood < aliveVillagers.length * lowThresholdPerCapita ||
    village.food < Math.max(8, aliveVillagers.length * 2.4);
  const foodLow = villageFoodLow || agent.needs.hunger > 44;
  const foodAtCap = totalAvailableFood >= seasonalFoodCap && agent.needs.hunger < 45;
  const foodAbundant =
    totalAvailableFood >= Math.round(seasonalFoodCap * 0.85) && agent.needs.hunger < 45;
  const autumnStockpileNeeded = isAutumn && !foodAtCap;
  const peltsLow = (completedStall?.stallPelts ?? village.pelts ?? 0) < MAX_STALL_PELTS;

  const completedHouses = villageHouses.filter((h) => h.complete);
  const totalCap = villageHouses
    .filter((h) => h.complete || h.upgrading)
    .reduce((acc, h) => acc + h.capacity, 0);
  const hasIncompleteHouse = villageHouses.some((h) => !h.complete);
  const hasLevel1ToUpgrade = completedHouses.some((h) => h.level === 1);
  const housingDeficitCount = Math.max(0, aliveVillagers.length - totalCap);
  const housingDeficit = housingDeficitCount > 0;
  const coupleNeedsHome = aliveVillagers.some((a) => Boolean(a.partnerId) && !a.homeId);
  const wantsMoreHousing =
    world.discoveries.shelter &&
    villageHouses.length < MAX_VILLAGE_HOUSES &&
    (villageHouses.length < 2 ||
      housingDeficit ||
      coupleNeedsHome ||
      totalCap < aliveVillagers.length + 3 ||
      (village.wood >= 45 && totalCap - aliveVillagers.length <= 3));
  const wantsUpgrade =
    world.discoveries.shelter && completedHouses.length >= 1 && hasLevel1ToUpgrade;
  const evolvedToTimber =
    completedHouses.length >= 2 ||
    (completedHouses.length >= 1 && village.wood >= HOUSE_WOOD_COST);
  const nextHouseWoodCost =
    completedHouses.length === 0 || !evolvedToTimber ? HUT_WOOD_COST : HOUSE_WOOD_COST;
  const urgentWoodForShelter =
    (wantsMoreHousing && village.wood < nextHouseWoodCost) ||
    (wantsUpgrade && village.wood < UPGRADE_WOOD_COST);

  const isEvening = world.time.dayProgress >= 0.62 && world.time.dayProgress < 0.8;
  const isDayWorkHours =
    world.time.dayPhase === 'Manhã' || world.time.dayPhase === 'Meio-Dia';
  const hasFestival = Boolean(world.activeFestival);
  const isChild = agent.lifeStage === 'child';
  const isYouth = agent.lifeStage === 'youth';

  const hasWaterWell = world.structures.some(
    (s) => s.villageId === village.id && s.kind === 'water_well'
  );
  const hasMarketStall = world.structures.some(
    (s) => s.villageId === village.id && s.kind === 'market_stall'
  );
  const hasIncompleteStructure = world.structures.some(
    (s) => s.villageId === village.id && !s.complete
  );
  const canStartWell =
    world.discoveries.shelter &&
    !housingDeficit &&
    !coupleNeedsHome &&
    !hasIncompleteStructure &&
    completedHouses.length >= 1 &&
    !hasWaterWell &&
    village.wood >= WELL_WOOD_COST;
  const canStartMarket =
    world.discoveries.shelter &&
    world.discoveries.tools &&
    !housingDeficit &&
    !coupleNeedsHome &&
    !hasIncompleteStructure &&
    completedHouses.length >= MARKET_MIN_COMPLETED_HOUSES &&
    aliveVillagers.length >= MARKET_MIN_POPULATION &&
    !hasMarketStall &&
    village.wood >= MARKET_WOOD_COST;
  const canStartStoneUpgrade =
    world.discoveries.shelter &&
    !housingDeficit &&
    !coupleNeedsHome &&
    !hasIncompleteStructure &&
    !hasIncompleteHouse &&
    !hasLevel1ToUpgrade &&
    hasWaterWell &&
    (!world.discoveries.tools ||
      completedHouses.length < MARKET_MIN_COMPLETED_HOUSES ||
      aliveVillagers.length < MARKET_MIN_POPULATION ||
      hasMarketStall) &&
    completedHouses.filter((h) => h.level >= 2).length >= 2 &&
    completedHouses.some((h) => h.level === 2) &&
    village.wood >= HOUSE_STONE_UPGRADE_WOOD_COST;
  const needWoodForCivic =
    (!hasWaterWell && completedHouses.length >= 1 && village.wood < WELL_WOOD_COST) ||
    (!hasMarketStall &&
      world.discoveries.tools &&
      completedHouses.length >= MARKET_MIN_COMPLETED_HOUSES &&
      aliveVillagers.length >= MARKET_MIN_POPULATION &&
      village.wood < MARKET_WOOD_COST);
  const completedForge = getCompletedBlacksmithForge(world, village.id);
  const hasAnyForge = world.structures.some(
    (s) => s.villageId === village.id && s.kind === 'blacksmith_forge'
  );
  const canStartForgeLv1 =
    world.discoveries.shelter &&
    world.discoveries.tools &&
    !housingDeficit &&
    !coupleNeedsHome &&
    !hasIncompleteStructure &&
    completedHouses.length >= 2 &&
    aliveVillagers.length >= FORGE_LV1_MIN_POPULATION &&
    !hasAnyForge &&
    village.wood >= FORGE_LV1_WOOD_COST &&
    hasVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.blacksmith_forge_lv1.materials);
  const canUpgradeForgeLv2 =
    Boolean(completedForge && completedForge.level === 1 && !completedForge.upgrading) &&
    !housingDeficit &&
    !coupleNeedsHome &&
    !hasIncompleteStructure &&
    aliveVillagers.length >= FORGE_LV2_MIN_POPULATION &&
    village.wood >= FORGE_LV2_WOOD_COST &&
    hasVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.blacksmith_forge_lv2.materials);

  const completedGuild = world.structures.find(
    (s) => s.villageId === village.id && s.kind === 'adventurer_guild' && s.complete
  );
  const hasAnyGuild = world.structures.some(
    (s) => s.villageId === village.id && s.kind === 'adventurer_guild'
  );
  const canStartGuildLv1 =
    world.discoveries.shelter &&
    world.discoveries.tools &&
    !housingDeficit &&
    !coupleNeedsHome &&
    !hasIncompleteStructure &&
    completedHouses.length >= 2 &&
    aliveVillagers.length >= GUILD_LV1_MIN_POPULATION &&
    !hasAnyGuild &&
    village.wood >= GUILD_LV1_WOOD_COST &&
    hasVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.adventurer_guild_lv1.materials);
  const canUpgradeGuildLv2 =
    Boolean(completedGuild && completedGuild.level === 1 && !completedGuild.upgrading) &&
    !housingDeficit &&
    !coupleNeedsHome &&
    !hasIncompleteStructure &&
    aliveVillagers.length >= GUILD_LV2_MIN_POPULATION &&
    village.wood >= GUILD_LV2_WOOD_COST &&
    hasVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.adventurer_guild_lv2.materials);

  const completedHerbalist = getCompletedHerbalistHut(world, village.id);
  const hasAnyHerbalist = world.structures.some(
    (s) => s.villageId === village.id && s.kind === 'herbalist_hut'
  );
  const canStartHerbalistHut =
    world.discoveries.shelter &&
    !housingDeficit &&
    !coupleNeedsHome &&
    !hasIncompleteStructure &&
    completedHouses.length >= 2 &&
    aliveVillagers.length >= HERBALIST_HUT_MIN_POP &&
    (!world.discoveries.tools ||
      completedHouses.length < MARKET_MIN_COMPLETED_HOUSES ||
      aliveVillagers.length < MARKET_MIN_POPULATION ||
      hasMarketStall) &&
    !hasAnyHerbalist &&
    village.wood >= HERBALIST_HUT_WOOD_COST;

  const watchtowerCount = world.structures.filter(
    (s) => s.villageId === village.id && s.kind === 'watchtower_wood'
  ).length;
  const aliveAdultsCount = aliveVillagers.filter(
    (a) => a.lifeStage !== 'child' && a.lifeStage !== 'youth'
  ).length;
  const requiredAdultsForTower = watchtowerCount === 0 ? 4 : 8;
  const canStartWatchtower =
    world.discoveries.shelter &&
    world.discoveries.tools &&
    !housingDeficit &&
    !coupleNeedsHome &&
    !hasIncompleteStructure &&
    completedHouses.length >= 2 &&
    aliveVillagers.length >= WATCHTOWER_MIN_POP &&
    aliveAdultsCount >= requiredAdultsForTower &&
    hasMarketStall &&
    watchtowerCount < MAX_VILLAGE_WATCHTOWERS &&
    village.wood >= WATCHTOWER_WOOD_COST;

  const hasPendingConstructionNeed =
    hasIncompleteStructure ||
    wantsMoreHousing ||
    wantsUpgrade ||
    canStartWell ||
    canStartMarket ||
    canStartForgeLv1 ||
    canUpgradeForgeLv2 ||
    canStartGuildLv1 ||
    canUpgradeGuildLv2 ||
    canStartHerbalistHut ||
    canStartWatchtower ||
    canStartStoneUpgrade ||
    needWoodForCivic;
  const woodSurplusIdle = village.wood >= 55 && !hasPendingConstructionNeed;
  const needWood =
    urgentWoodForShelter ||
    needWoodForCivic ||
    (village.wood < HOUSE_WOOD_COST + 14 && villageHouses.length < MAX_VILLAGE_HOUSES) ||
    (hasLevel1ToUpgrade && village.wood < UPGRADE_WOOD_COST + 10);

  const scores: UtilityScores = {
    building: 0,
    hunting: 0,
    exploring: 0,
    fishing: 0,
    farming: 0,
    healing: 0,
    herbalism: 0,
    visiting_memorial: 0,
    trading: 0,
    forging: 0,
    mining: 0,
    chopping: 0,
    foraging: 22,
    socializing: 16,
    wandering: 18,
  };

  if (isChild) {
    scores.foraging = foodLow ? 34 : foodAtCap ? 6 : 18;
    scores.socializing = campfire
      ? isEvening || hasFestival
        ? 46
        : isDayWorkHours
          ? 20
          : 34
      : 20;
    scores.wandering = 36;
    if (agent.personality === 'Sociável') scores.socializing += isDayWorkHours && !hasFestival ? 10 : 18;
    if (agent.personality === 'Curioso') scores.wandering += 16;
    return scores;
  }

  // Jovem/Aprendiz (8–14 anos): ajuda em tarefas seguras no chunk central (colheita, agricultura, madeira, casas)
  // e treina perto da Guilda/Forja no tempo livre, sem expedições periféricas T2/T3
  if (isYouth) {
    const canYouthBuildHouse =
      world.discoveries.shelter &&
      (hasIncompleteHouse ||
        (!hasIncompleteStructure && wantsMoreHousing && village.wood >= nextHouseWoodCost));
    if (canYouthBuildHouse) {
      scores.building = hasIncompleteHouse ? 82 : housingDeficit || coupleNeedsHome ? 76 : 56;
      if (housingDeficitCount >= 2 && (hasIncompleteHouse || village.wood >= nextHouseWoodCost)) {
        scores.building += 38;
      }
      if (hasInnateTrait(agent, 'Trabalhador')) scores.building += 10;
      if (hasInnateTrait(agent, 'Preguiçoso')) scores.building -= 8;
    }

    scores.foraging = foodAtCap ? 6 : foodLow ? 42 : 24;
    if (world.discoveries.agriculture) {
      const plot = findFarmPlotNeedingCare(world, village.id);
      if (plot && (!isWinter || plot.stage === 'ripe')) {
        scores.farming = foodAtCap
          ? plot.stage === 'ripe'
            ? 12
            : 6
          : plot.stage === 'ripe'
            ? 42
            : 26;
      }
    }
    if (!woodSurplusIdle && (urgentWoodForShelter || needWood)) {
      scores.chopping = urgentWoodForShelter ? 44 : 26;
      if (hasInnateTrait(agent, 'Trabalhador')) scores.chopping += 10;
    }

    scores.socializing = campfire
      ? isEvening || hasFestival
        ? 54
        : isDayWorkHours
          ? 12
          : 26
      : 10;
    if (agent.personality === 'Sociável') scores.socializing += isDayWorkHours && !hasFestival ? 8 : 18;

    scores.wandering = completedGuild || completedForge ? 38 : 28;
    if (agent.personality === 'Curioso' || agent.personality === 'Corajoso') scores.wandering += 12;
    return scores;
  }

  // 1. Construção / Obras (casas, reformas Nv.1->Nv.2->Nv.3, Poço de Água e Barraquinha do Mercador)
  if (world.discoveries.shelter) {
    const canStartHouse =
      !hasIncompleteStructure &&
      !hasIncompleteHouse &&
      wantsMoreHousing &&
      village.wood >= nextHouseWoodCost;
    const canUpgrade =
      !hasIncompleteStructure &&
      !hasIncompleteHouse &&
      wantsUpgrade &&
      village.wood >= UPGRADE_WOOD_COST;

    if (
      hasIncompleteStructure ||
      canStartHouse ||
      canUpgrade ||
      canStartWell ||
      canStartMarket ||
      canStartForgeLv1 ||
      canUpgradeForgeLv2 ||
      canStartGuildLv1 ||
      canUpgradeGuildLv2 ||
      canStartHerbalistHut ||
      canStartWatchtower ||
      canStartStoneUpgrade
    ) {
      scores.building = hasIncompleteStructure
        ? 92
        : housingDeficit || coupleNeedsHome
          ? 84
          : canStartForgeLv1 || canUpgradeForgeLv2 || canStartGuildLv1 || canUpgradeGuildLv2
            ? 80
            : 74;
      // Sob déficit habitacional real (>= 2 moradores sem vaga) com madeira para nova casa,
      // qualquer adulto livre recebe impulso forte (+38) para priorizar obra habitacional
      if (
        housingDeficitCount >= 2 &&
        (hasIncompleteHouse || (wantsMoreHousing && village.wood >= nextHouseWoodCost))
      ) {
        scores.building += 38;
      }
      if (agent.profession === 'Construtor') scores.building += 34;
      if (agent.personality === 'Ambicioso') scores.building += 16;
      if (hasInnateTrait(agent, 'Trabalhador')) scores.building += 12;
      if (hasInnateTrait(agent, 'Preguiçoso')) scores.building -= 10;
      if (agent.acquiredTraits.includes('Cicatrizado')) scores.building += 4;
      if (agent.acquiredTraits.includes('Luto')) scores.building += 6;
    }
  }

  // 2. Caça (após Ferramentas — pausa naturalmente no teto alimentar, exceto demanda leve por peles)
  if (world.discoveries.tools && world.animals.some((a) => a.state !== 'dead')) {
    const activeHunters = aliveVillagers.filter((a) => a.action === 'hunting').length;
    if (foodAtCap) {
      scores.hunting = agent.profession === 'Caçador' && peltsLow && activeHunters === 0 ? 20 : 6;
      if (scores.hunting > 6 && agent.acquiredTraits.includes('Veterano')) scores.hunting += 4;
    } else {
      scores.hunting = activeHunters < 2 ? (foodLow ? 40 : foodAbundant ? 14 : 24) : 8;
      if (autumnStockpileNeeded) scores.hunting += 6;
      if (agent.profession === 'Caçador') scores.hunting += foodAbundant ? 22 : 34;
      if (agent.personality === 'Corajoso') scores.hunting += 22;
      if (hasInnateTrait(agent, 'Vigoroso')) scores.hunting += 10;
      if ((agent.stats?.agi ?? 4) >= 6 || (agent.stats?.vig ?? 4) >= 6) scores.hunting += 5;
      if (agent.acquiredTraits.includes('Veterano')) scores.hunting += 10;
      if (agent.acquiredTraits.includes('Cicatrizado')) scores.hunting += 6;
      if (agent.acquiredTraits.includes('Traumatizado')) scores.hunting -= 8;
    }
    if (agent.personality === 'Pacífico') scores.hunting -= 28;
    if (agent.personality === 'Cauteloso') scores.hunting -= 16;
    if (agent.lifeStage === 'elder') scores.hunting -= 30;
    if (agent.needs.health < 55) scores.hunting -= 45;
  }

  // 2b. Exploração periférica / dungeons (v0.19.0–v0.19.7)
  const hasWorldFrontiers =
    (world.monsters?.some((m) => m.state !== 'dead' && m.hp > 0) ?? false) ||
    (world.dungeons?.length ?? 0) > 0;
  const bag = ensureAgentBag(agent);
  const bagFullToReturn = isAgentBagFull(agent) && hasDeliverableBagGoods(agent);
  const isAdventurousProfile =
    agent.personality === 'Corajoso' ||
    agent.personality === 'Curioso' ||
    agent.acquiredTraits.includes('Veterano') ||
    agent.personality === 'Ambicioso';
  // Porta suave de partida: sem barraquinha e com <= 6 vivos não sai sem ração;
  // após barraquinha pronta ou com ração na bolsa, perfis aventureiros têm gates relaxados
  const rigidNoRationBlock = isAdventurousProfile
    ? aliveVillagers.length <= 6 && !completedStall && bag.travelRations <= 0
    : (aliveVillagers.length <= 6 || !completedStall) && bag.travelRations <= 0;

  const aliveAdults = aliveVillagers.filter((a) => a.lifeStage === 'adult');
  const activeBuilders = aliveVillagers.filter((a) => a.profession === 'Construtor').length;
  const isSoleBuilder = agent.profession === 'Construtor' && activeBuilders <= 1;

  const minExpPop = isAdventurousProfile ? 4 : 6;
  const minExpHealth = isAdventurousProfile ? 65 : 80;
  const minExpEnergy = isAdventurousProfile ? 55 : 65;
  const maxExpHunger = isAdventurousProfile ? 52 : 45;

  if (
    world.discoveries.tools &&
    hasWorldFrontiers &&
    !bagFullToReturn &&
    !rigidNoRationBlock &&
    !isSoleBuilder &&
    aliveVillagers.length >= minExpPop &&
    !villageFoodLow &&
    !housingDeficit &&
    (!isWinter || foodAbundant) &&
    agent.lifeStage === 'adult' &&
    agent.needs.health >= minExpHealth &&
    agent.needs.energy >= minExpEnergy &&
    agent.needs.hunger < maxExpHunger &&
    agent.profession !== 'Mercador' &&
    agent.profession !== 'Curandeiro' &&
    agent.profession !== 'Ferreiro'
  ) {
    const maxExplorers =
      aliveAdults.length >= 18
        ? 4
        : aliveAdults.length >= 11
          ? 3
          : aliveAdults.length >= 5
            ? 2
            : 1;
    const activeExplorers = aliveVillagers.filter((a) => a.action === 'exploring').length;
    if (activeExplorers < maxExplorers) {
      let expScore = foodAbundant ? 28 : 20;
      if (foodAtCap && woodSurplusIdle) expScore += 8;
      if (bag.travelRations > 0) expScore += 8;
      if (bag.hasCampTent) expScore += 8;
      if (
        bag.travelRations <= 0 &&
        agent.coins >= TRAVEL_RATION_PACK_PRICE &&
        agent.mastery !== 'Aprendiz' &&
        agent.personality !== 'Corajoso' &&
        agent.personality !== 'Curioso'
      ) {
        expScore -= 6;
      }
      if (agent.profession === 'Caçador') expScore += 18;
      if (agent.personality === 'Corajoso') expScore += 18;
      if (agent.personality === 'Curioso') expScore += 16;
      if (agent.personality === 'Ambicioso') expScore += 10;
      if (agent.acquiredTraits.includes('Veterano')) expScore += 12;
      if (agent.acquiredTraits.includes('Cicatrizado')) expScore += 6;
      if (agent.acquiredTraits.includes('Cético')) expScore += 8;
      if (agent.acquiredTraits.includes('Traumatizado')) expScore -= 18;
      if (agent.stats.cor >= 7) expScore += 6;
      if (agent.equipment?.weaponTier === 'stone') expScore += 6;
      if (agent.equipment?.weaponTier === 'iron') expScore += 12;
      if (agent.equipment?.specialItem) expScore += 8;
      if (agent.personality === 'Pacífico') expScore -= 24;
      if (agent.personality === 'Cauteloso') expScore -= 16;
      if (hasInnateTrait(agent, 'Preguiçoso')) expScore -= 14;
      if (
        world.naturalWeather?.kind === 'severe_storm' ||
        world.naturalWeather?.kind === 'passing_hurricane'
      ) {
        expScore -= 22;
      }
      scores.exploring = Math.max(0, expScore);
    }
  }

  // 3. Pesca nas margens (após Ferramentas — pausa naturalmente quando o estoque está no teto)
  if (world.discoveries.tools) {
    const activeFishers = aliveVillagers.filter((a) => a.action === 'fishing').length;
    if (foodAtCap) {
      scores.fishing = agent.profession === 'Pescador' ? 10 : 4;
    } else {
      scores.fishing = activeFishers < 2 ? (foodLow ? 40 : foodAbundant ? 16 : 26) : 12;
      if (autumnStockpileNeeded) scores.fishing += 7;
      if (agent.profession === 'Pescador') scores.fishing += foodAbundant ? 22 : 34;
      if (agent.personality === 'Pacífico') scores.fishing += 18;
      if (agent.personality === 'Cauteloso') scores.fishing += 16;
      if (agent.lifeStage === 'elder') scores.fishing += 14;
      if (agent.personality === 'Corajoso') scores.fishing -= 8;
    }
  }

  // 4. Agricultura / Horta (após Agricultura — essencial no Outono; pausa no teto alimentar)
  if (world.discoveries.agriculture) {
    const plot = findFarmPlotNeedingCare(world, village.id);
    if (plot) {
      if (foodAtCap) {
        scores.farming =
          isWinter && plot.stage !== 'ripe'
            ? 0
            : agent.profession === 'Fazendeiro'
              ? plot.stage === 'ripe'
                ? 18
                : 14
              : plot.stage === 'ripe'
                ? 10
                : 6;
      } else {
        scores.farming = plot.stage === 'ripe' ? (foodAbundant ? 34 : 48) : foodAbundant ? 20 : 30;
        if (autumnStockpileNeeded) scores.farming += 10;
        if (agent.profession === 'Fazendeiro') scores.farming += foodAbundant ? 22 : 34;
        if (agent.personality === 'Pacífico') scores.farming += 20;
        if (agent.personality === 'Cauteloso') scores.farming += 16;
        if (hasInnateTrait(agent, 'Generoso')) scores.farming += 10;
        if (agent.acquiredTraits.includes('Traumatizado')) scores.farming += 5;
        if (agent.acquiredTraits.includes('Devoto')) scores.farming += 4;
        if (agent.acquiredTraits.includes('Luto')) scores.farming += 4;
        if (foodLow) scores.farming += 12;
        if (isWinter && plot.stage !== 'ripe') scores.farming = 0;
      }
    }
  }

  // 5. Cura (Afinidade Mágica/Curandeiro para cura mágica; qualquer adulto com remédios da Botica quando não há Curandeiro)
  const hasAliveHealer = aliveVillagers.some(
    (a) => a.profession === 'Curandeiro' || hasMagicAffinity(a)
  );
  const canProvideNaturalCare =
    Boolean(completedHerbalist && (completedHerbalist.medicineStock ?? 0) > 0) &&
    !hasAliveHealer &&
    agent.profession !== 'Mercador' &&
    agent.profession !== 'Ferreiro';

  if (agent.profession === 'Curandeiro' || hasMagicAffinity(agent) || canProvideNaturalCare) {
    const patient = findHealingPatient(agent, world);
    if (patient) {
      const injuredUrgency = patient.needs.health < 75 || Boolean(patient.condition) ? 18 : 0;
      const isNaturalOnly = agent.profession !== 'Curandeiro' && !hasMagicAffinity(agent);
      if (!isNaturalOnly || Boolean(patient.condition) || patient.needs.health < 65 || patient.unconscious) {
        scores.healing =
          (isNaturalOnly ? 42 : 46) +
          injuredUrgency +
          (agent.profession === 'Curandeiro' ? 28 : hasMagicAffinity(agent) ? 10 : 4);
        if (hasInnateTrait(agent, 'Generoso')) scores.healing += 12;
        if (agent.acquiredTraits.includes('Devoto')) scores.healing += 6;
        if (agent.personality === 'Sociável' || agent.personality === 'Pacífico') {
          scores.healing += 8;
        }
      }
    }
  }

  // 5a. Herbalismo & Botica (desvinculado de Afinidade Mágica: qualquer adulto apto abastece ervas e remédios naturais)
  const skipDangerResources = isNonCombatantForDangerFilter(agent);
  if (
    completedHerbalist &&
    ((completedHerbalist.medicineStock ?? 0) < MAX_HERBALIST_MEDICINE ||
      (completedHerbalist.potionStock ?? 0) < MAX_HERBALIST_POTIONS)
  ) {
    const herbsNeeded = (completedHerbalist.herbStock ?? 0) < 8;
    const hasReadyHerbs = (agent.carryingHerbs ?? 0) > 0 || (completedHerbalist.herbStock ?? 0) >= 2;
    const hasWildHerbs =
      herbsNeeded &&
      world.resources.some(
        (r) =>
          r.kind === 'herb_patch_wild' &&
          r.amount > 0 &&
          (!skipDangerResources || !isPointInsideActiveDangerZone(world, r.x, r.y))
      );
    const activeHerbalists = aliveVillagers.filter(
      (a) => a.id !== agent.id && a.action === 'herbalism'
    ).length;
    const maxConcurrentHerbalists = (completedHerbalist.medicineStock ?? 0) < 2 ? 2 : 1;

    const isEligibleHerbalistRole =
      agent.profession === 'Curandeiro' ||
      agent.profession === 'Sobrevivente' ||
      agent.profession === 'Fazendeiro' ||
      (!hasAliveHealer &&
        agent.profession !== 'Mercador' &&
        agent.profession !== 'Ferreiro');

    if (
      isEligibleHerbalistRole &&
      (hasReadyHerbs || hasWildHerbs) &&
      (agent.profession === 'Curandeiro' || activeHerbalists < maxConcurrentHerbalists)
    ) {
      const medLow = (completedHerbalist.medicineStock ?? 0) < 3;
      scores.herbalism =
        (medLow ? 52 : 34) +
        (agent.profession === 'Curandeiro' ? 20 : 8) +
        (hasReadyHerbs ? 12 : 0);
      if (foodLow) scores.herbalism -= 14;
    }
  }

  // 5b. Comércio na Barraquinha ou Caravana estacionada (com viajante vivo na vila-alvo)
  const parkedCaravanRaw =
    world.merchantCaravan &&
    world.merchantCaravan.phase === 'parked' &&
    world.merchantCaravan.travelerAlive !== false
      ? world.merchantCaravan
      : null;
  const caravanTargetVillage = parkedCaravanRaw ? getCaravanTargetVillage(world) : null;
  const parkedCaravan =
    parkedCaravanRaw &&
    (!caravanTargetVillage ||
      caravanTargetVillage.id === village.id ||
      Math.hypot(agent.x - parkedCaravanRaw.x, agent.y - parkedCaravanRaw.y) <= 460)
      ? parkedCaravanRaw
      : null;
  if (agent.profession === 'Mercador' && (completedStall || parkedCaravan)) {
    scores.trading = isEvening ? 34 : 62;
    if (parkedCaravan) scores.trading += 10;
    if (agent.personality === 'Sociável') scores.trading += 12;
    if (agent.personality === 'Ambicioso') scores.trading += 10;
    if (hasInnateTrait(agent, 'Ganancioso')) scores.trading += 10;
    if (foodLow) scores.trading -= 16;
  } else if (
    parkedCaravan &&
    agent.lifeStage !== 'child' &&
    !foodLow &&
    agent.needs.health >= 55 &&
    agent.needs.energy >= 35
  ) {
    const hasLootToSell = (agent.bag?.dungeonLoot ?? 0) > 0 || (agent.carryingPelts ?? 0) > 0;
    const canBuyUpgrade = (agent.coins ?? 0) >= 18 && parkedCaravan.craftedStock.length > 0;
    const isCraftOrHealRole =
      agent.profession === 'Ferreiro' || agent.profession === 'Curandeiro';
    const activeCaravanShoppers = aliveVillagers.filter(
      (a) => a.id !== agent.id && a.action === 'trading' && a.targetId === 'caravan'
    ).length;
    if ((hasLootToSell || canBuyUpgrade || isCraftOrHealRole) && activeCaravanShoppers < 3) {
      let caravanTradeScore = hasLootToSell ? 52 : canBuyUpgrade ? 40 : 32;
      if (isEvening) caravanTradeScore -= 12;
      if (agent.personality === 'Sociável' || agent.personality === 'Ambicioso') {
        caravanTradeScore += 6;
      }
      scores.trading = Math.max(scores.trading, caravanTradeScore);
    }
  }

  // 5c. Trabalho na Forja (Ferreiro forja e abastece vitrine unificada da Barraca)
  if (agent.profession === 'Ferreiro' && completedForge) {
    const canCraft = canForgeAnyRecipe(completedForge, village);
    scores.forging = canCraft ? (isEvening ? 42 : 76) : isEvening ? 16 : 30;
    if (hasInnateTrait(agent, 'Trabalhador')) scores.forging += 10;
    if (agent.personality === 'Ambicioso') scores.forging += 8;
    const treasurerMod = getTreasurerCaravanModifiers(world, village.id);
    if (treasurerMod.active) scores.forging += treasurerMod.forgeUtilityBonus;
    if (foodLow) scores.forging -= 18;
  }

  // 5d. Mineração em veios de Ferro (T2) / Cristal Arcano (T3) fora do vale central
  const hasAvailableOreVein = world.resources.some(
    (r) =>
      (r.kind === 'ore_vein_iron' || r.kind === 'ore_vein_arcane') &&
      r.amount > 0 &&
      (!skipDangerResources || !isPointInsideActiveDangerZone(world, r.x, r.y))
  );
  if (
    world.discoveries.tools &&
    hasAvailableOreVein &&
    !bagFullToReturn &&
    aliveVillagers.length >= 6 &&
    !villageFoodLow &&
    !housingDeficit &&
    agent.lifeStage === 'adult' &&
    agent.needs.health >= 72 &&
    agent.needs.energy >= 55 &&
    agent.profession !== 'Mercador' &&
    agent.profession !== 'Curandeiro' &&
    !(isWinter && !foodAbundant)
  ) {
    const activeMiners = aliveVillagers.filter((a) => a.action === 'mining').length;
    if (activeMiners < 2) {
      const ironLow = (village.materials?.ironOre ?? 0) < 6;
      const arcaneLow = Boolean(completedForge) && (village.materials?.arcaneCrystal ?? 0) < 4;
      if (ironLow || arcaneLow) {
        let mineScore = ironLow ? 34 : 26;
        if (agent.profession === 'Ferreiro' && !canForgeAnyRecipe(completedForge, village)) {
          mineScore += 22;
        }
        if (agent.profession === 'Construtor' && !isSoleBuilder) mineScore += 14;
        if (agent.profession === 'Caçador') mineScore += 8;
        if (hasInnateTrait(agent, 'Trabalhador') || hasInnateTrait(agent, 'Vigoroso')) mineScore += 10;
        if (agent.personality === 'Corajoso' || agent.personality === 'Ambicioso') mineScore += 8;
        if (agent.personality === 'Pacífico' || agent.acquiredTraits.includes('Traumatizado')) {
          mineScore -= 14;
        }
        scores.mining = Math.max(0, mineScore);
      }
    }
  }

  // 6. Corte de madeira / lenha (com teto suave em wood >= 55 sem obras pendentes)
  const hasSafeTree =
    !skipDangerResources ||
    world.resources.some(
      (r) =>
        r.kind === 'tree' &&
        r.treeStage === 'adult' &&
        r.amount > 0 &&
        !isPointInsideActiveDangerZone(world, r.x, r.y)
    );
  const activeChoppers = aliveVillagers.filter((a) => a.action === 'chopping').length;
  if (!hasSafeTree) {
    scores.chopping = 0;
  } else if (woodSurplusIdle) {
    scores.chopping = agent.profession === 'Construtor' ? 10 : 6;
  } else {
    scores.chopping = urgentWoodForShelter
      ? housingDeficit || coupleNeedsHome
        ? 68
        : 56
      : needWood
        ? 44
        : activeChoppers < 2
          ? 26
          : 14;
    if (agent.profession === 'Construtor') {
      scores.chopping += urgentWoodForShelter ? 32 : 24;
    }
    if (hasInnateTrait(agent, 'Trabalhador')) scores.chopping += 14;
    if (hasInnateTrait(agent, 'Preguiçoso')) scores.chopping -= 10;
    if (agent.acquiredTraits.includes('Luto')) scores.chopping += 6;
    if (agent.acquiredTraits.includes('Traumatizado')) scores.chopping += 4;
  }

  // 7. Coleta de frutas (pausa naturalmente no teto alimentar; reforçada no Outono)
  const hasSafeForage =
    !skipDangerResources ||
    world.resources.some(
      (r) =>
        (r.kind === 'berry_bush' || r.kind === 'fruit_tree') &&
        r.amount > 0 &&
        !isPointInsideActiveDangerZone(world, r.x, r.y)
    );
  if (!hasSafeForage) {
    scores.foraging = 0;
  } else if (foodAtCap) {
    scores.foraging = 4;
  } else {
    scores.foraging = foodLow ? 42 : foodAbundant ? 12 : 22;
    if (autumnStockpileNeeded) scores.foraging += 6;
    if (agent.profession === 'Sobrevivente') scores.foraging += 10;
    if (agent.personality === 'Cauteloso') scores.foraging += 8;
    if (agent.acquiredTraits.includes('Traumatizado')) scores.foraging += 6;
  }

  // 8. Socializar perto da fogueira / praça (concentrado no Entardecer/Noite/Festivais; reduzido no expediente diurno)
  const daytimeSocialThrottle = isDayWorkHours && !hasFestival;
  scores.socializing = campfire
    ? isEvening || hasFestival
      ? 64
      : daytimeSocialThrottle
        ? foodAtCap && woodSurplusIdle
          ? 16
          : 8
        : foodAtCap && woodSurplusIdle
          ? 30
          : 22
    : daytimeSocialThrottle
      ? 5
      : 14;
  if (agent.personality === 'Sociável') scores.socializing += daytimeSocialThrottle ? 8 : 24;
  if (hasInnateTrait(agent, 'Generoso')) scores.socializing += daytimeSocialThrottle ? 3 : 8;
  if (hasInnateTrait(agent, 'Preguiçoso')) scores.socializing += daytimeSocialThrottle ? 5 : 8;
  if (agent.acquiredTraits.includes('Luto')) scores.socializing -= 8;
  if (agent.acquiredTraits.includes('Traumatizado')) scores.socializing += daytimeSocialThrottle ? 3 : 8;
  if (agent.acquiredTraits.includes('Devoto')) scores.socializing += daytimeSocialThrottle ? 4 : 10;
  if (agent.acquiredTraits.includes('Cético')) scores.socializing -= 4;
  if (world.naturalWeather?.kind === 'severe_storm') scores.socializing += 12;
  if (!agent.partnerId && campfire && world.time.totalDays >= 1) {
    scores.socializing += isEvening || hasFestival ? 18 : daytimeSocialThrottle ? 2 : 8;
  }

  // 8b. Visita de luto ao memorial (quando em Luto ou perdeu ente querido e ainda sem conforto)
  const hasGrief =
    agent.acquiredTraits.includes('Luto') ||
    (agent.moodMemories ?? []).some(
      (m) => m.kind === 'lost_loved_one' && m.expiresDay >= world.time.totalDays
    );
  const alreadyComforted = (agent.moodMemories ?? []).some(
    (m) => m.kind === 'memorial_comfort' && m.expiresDay >= world.time.totalDays
  );
  if (
    hasGrief &&
    !alreadyComforted &&
    agent.needs.hunger < 70 &&
    findMemorialToVisit(world, village.id, agent)
  ) {
    scores.visiting_memorial = 54 + (agent.acquiredTraits.includes('Devoto') ? 10 : 0);
  }

  // 9. Ronda local / vistoria / observação de arredores (atividades de fundo por perfil/ofício)
  scores.wandering = foodAtCap && woodSurplusIdle ? 22 : 16;
  if (agent.personality === 'Curioso') scores.wandering += 18;
  if (agent.personality === 'Corajoso') scores.wandering += 12;
  if (agent.acquiredTraits.includes('Cético')) scores.wandering += 6;
  if (agent.acquiredTraits.includes('Veterano')) scores.wandering -= 4;
  if (hasInnateTrait(agent, 'Preguiçoso')) scores.wandering += 8;
  if (agent.personality === 'Ambicioso') {
    scores.wandering += foodAtCap && woodSurplusIdle ? 4 : -6;
  }
  if (
    foodAtCap &&
    woodSurplusIdle &&
    (agent.profession === 'Construtor' || agent.profession === 'Caçador' || agent.profession === 'Fazendeiro')
  ) {
    scores.wandering += 6;
  }
  if (
    world.naturalWeather?.kind === 'severe_storm' ||
    world.naturalWeather?.kind === 'passing_hurricane'
  ) {
    scores.wandering = Math.max(0, scores.wandering - 16);
  }

  // 10. Modulação suave do Diretor Macro (quando ativo)
  const directive = world.macroDirector?.activeDirective;
  if (directive && directive.expiresDay >= world.time.totalDays) {
    if (directive.focusGoal === 'expand' && scores.building > 0) {
      scores.building += 14;
      scores.chopping += 6;
    } else if (directive.focusGoal === 'fortify' && scores.building > 0) {
      scores.building += 12;
    } else if (directive.focusGoal === 'expedition' && scores.exploring > 0) {
      scores.exploring += 16;
    } else if (directive.focusGoal === 'trade' && scores.trading > 0) {
      scores.trading += 16;
    } else if (directive.focusGoal === 'prepare_winter' && !foodAtCap) {
      scores.foraging += 8;
      scores.fishing += 8;
      scores.farming += 8;
    }

    if (directive.economyFocus === 'forge') {
      if (scores.forging > 0) scores.forging += 18;
      if (scores.mining > 0) scores.mining += 14;
      if (scores.building > 0 && (canStartForgeLv1 || canUpgradeForgeLv2)) scores.building += 16;
    } else if (directive.economyFocus === 'harvest') {
      if (scores.mining > 0) scores.mining += 12;
      if (scores.chopping > 0) scores.chopping += 10;
      if (scores.foraging > 0 && !foodAtCap) scores.foraging += 10;
    } else if (directive.economyFocus === 'expansion') {
      if (scores.building > 0) scores.building += 12;
      if (scores.exploring > 0) scores.exploring += 12;
    }

    if (
      directive.questFocus === 'clear_dungeon' ||
      directive.questFocus === 'clear_camp' ||
      directive.questFocus === 'rescue_captive' ||
      directive.questFocus === 'hunt'
    ) {
      if (scores.exploring > 0) scores.exploring += 14;
      if (scores.building > 0 && (canStartGuildLv1 || canUpgradeGuildLv2)) scores.building += 12;
    } else if (directive.questFocus === 'mining' || directive.questFocus === 'escort') {
      if (scores.mining > 0) scores.mining += 14;
    }
  }

  // 11. Ritmo suave do dia (Manhã / Tarde / Fim de Tarde / Noite — protegido nos Dias 1–7)
  if (world.time.totalDays > 7) {
    const period = getTimeOfDayPeriod(world.time.dayProgress);
    const rhythmKeys: Array<
      | 'building'
      | 'hunting'
      | 'exploring'
      | 'fishing'
      | 'farming'
      | 'forging'
      | 'mining'
      | 'chopping'
      | 'trading'
      | 'herbalism'
      | 'visiting_memorial'
      | 'socializing'
      | 'wandering'
    > = [
      'building',
      'hunting',
      'exploring',
      'fishing',
      'farming',
      'forging',
      'mining',
      'chopping',
      'trading',
      'herbalism',
      'visiting_memorial',
      'socializing',
      'wandering',
    ];
    for (let i = 0; i < rhythmKeys.length; i++) {
      const k = rhythmKeys[i];
      if (scores[k] > 0) {
        const delta = getDailyRhythmBonus(period, k) + getLifeGoalUtilityBonus(agent, world, k);
        if (delta !== 0) {
          scores[k] = Math.max(1, scores[k] + delta);
        }
      }
    }
  }

  return scores;
}

/**
 * Seleciona a melhor intenção produtiva com leve variância orgânica para manter
 * o comportamento vivo e natural sem virar robô determinístico rígido.
 */
export function pickUtilityIntent(
  agent: Agent,
  world: WorldState,
  rng: () => number,
  options?: { excludeBuilding?: boolean }
): UtilityIntent {
  const scores = scoreProductiveActivities(agent, world);
  const entries = Object.entries(scores) as Array<[UtilityIntent, number]>;

  let bestIntent: UtilityIntent = 'wandering';
  let bestScore = -Infinity;

  for (const [intent, score] of entries) {
    if (options?.excludeBuilding && intent === 'building') continue;
    if (score <= 0) continue;

    // Histerese suave: bônus de continuidade se o habitante já está na tarefa ativa
    let momentumBonus = 0;
    if (agent.action === intent) {
      momentumBonus = 6.0;
    }

    const noisy = score + momentumBonus + rng() * 12;
    if (noisy > bestScore) {
      bestScore = noisy;
      bestIntent = intent;
    }
  }

  return bestIntent;
}
