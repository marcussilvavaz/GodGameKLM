import type {
  Agent,
  Animal,
  ClanCrest,
  DangerZone,
  DayPhase,
  GuildQuest,
  HeldItem,
  LootPouch,
  MapArchetype,
  Monster,
  ResourceNode,
  Season,
  SimulationSpeed,
  StorytellerId,
  Structure,
  Village,
  VisualEffectCue,
  WorldEvent,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import {
  arePointsSameSideOfRiver,
  CHUNK_HEIGHT,
  CHUNK_WIDTH,
  createRng,
  generateValley,
  getBridgeCrossingAxis,
  getChunkBiomeAt,
  getRiverSignedDistance,
  isBridgeActive,
  isPointInCentralChunk,
  isPointInRiver,
  isPointInAnyVillageChunk,
  isPointInWater,
  isPointOnBridge,
  isRiverHorizontal,
  MOUNTAIN_BAND_Y,
  moveEntityTowardWithBridge,
  sampleRiverAtX,
  sampleRiverAtY,
  type GenerateValleyOptions,
} from './mapGenerator';
import {
  createInitialVillage,
  findNextHouseSite,
  getAgentVillage,
  getHouseDoorPosition,
  getLifeStage,
  HOUSE_CAPACITY,
  HOUSE_STONE_UPGRADE_WOOD_COST,
  HOUSE_WOOD_COST,
  HUT_CAPACITY,
  HUT_WOOD_COST,
  MAX_VILLAGE_HOUSES,
  pickHouseStyle,
  pushVillageHistory,
  rollAdultBeardStyle,
  STONE_HOUSE_CAPACITY,
  UPGRADE_WOOD_COST,
} from './villages';
import {
  clearNaturalObstaclesInFootprint,
  getDecorFootprintRadius,
  getResourceFootprintRadius,
  getResourceSpatialIndex,
  getSolidCollisionRadiusForDecor,
  getSolidCollisionRadiusForStructure,
  getStructureFootprintRadius,
  isBlockedForTreeRegrowth,
  markResourceSpatialIndexDirty,
} from './placement';
import { updateClansDaily } from './clans';
import {
  assignHouseBackyardKind,
  clearAgentMilitiaRally,
  isPositionInOwnClaimedTerritory,
  runDailyBackyardProduction,
  stepAgentMilitiaRally,
  triggerClanMilitiaRally,
  updateTerritorialInfluenceDaily,
} from './manorLords';
import {
  evaluateProphetCouncilClashesDaily,
  getTreasurerCaravanModifiers,
  updateCouncilsAndSplitsDaily,
} from './council';
import {
  areVillagesAtWar,
  maybeSpawnRacialSettlementDaily,
  spawnRacialSettlement,
  stepDiplomaticMissions,
  stepInterVillageCaravans,
  updateDiplomacyDaily,
} from './diplomacy';
import {
  evaluateBloodFeudDuelsDaily,
  expireDesecratedStatuesDaily,
  stepStatuePurificationByProphets,
  stepVendettaMissions,
  stepWildernessWarEncounters,
} from './warfareEthics';
import {
  getProtectedRecentDeadNemesisIds,
  isNemesisHidden,
  updateNemesisDaily,
} from './nemesis';
import {
  getRaceForgeSpeedMultiplier,
  getRaceGatherBonus,
  resetRelentlessEndurance,
} from './races';
import {
  beginBackstageStep,
  endBackstageStep,
  notifyBackstageYearClose,
  recordBackstageAttachment,
  recordCoinDelta,
  recordLedgerFlow,
  withBackstageCause,
} from './backstageHistory';
import { closeBackstageLedgerDay } from './backstageLedger';
import {
  getNaturalWeatherSpeedMultiplier,
  stepNaturalWeather,
  updateNaturalWeatherDaily,
} from './weather';
import {
  createInitialDiscoveries,
  getEraLabel,
  updateOrganicDiscoveries,
} from './discoveries';
import {
  assignOrSwitchProfession,
  ensureVillageFarmPlots,
  findNearestFishingSpot,
  getDefaultProfessionTool,
  getWorkSpeedMultiplier,
  grantMasteryXp,
  updateFarmPlots,
  updateVillageProfessions,
} from './professions';
import {
  adjustAffinity,
  handleAgentLoss,
  rebalanceVillageHousing,
  spawnChildForCouple,
  updateSocialLife,
} from './social';
import {
  classifyAndRecordWorldRumor,
  pruneExpiredRumors,
  triggerContextualSpeech,
  updateAgentDialogue,
} from './dialogue';
import {
  maybeGeneratePrayerDaily,
  pruneExpiredPrayers,
} from './prayers';
import {
  FAITH_SHRINE_MIN_HOUSES,
  FAITH_SHRINE_MIN_POPULATION,
  FAITH_SHRINE_WOOD_COST,
  canSafelyPilgrimageToStatue,
  ensureLostGodStatuesInWorld,
  findNearestSafeStatueForAgent,
  getVillageAnchoredFaith,
  getVillageFaithShrine,
  hasVillageDiscoveredLostGod,
  isSacredProphet,
  processLostGodSuccessionDaily,
  startFaithShrineConstruction,
  tryCompleteSilentSuccessionAtStatue,
  updateLostGodDiscovery,
} from './lostGod';
import { stepAgentDailyLife } from './dailyLife';
import {
  stepAgentLifeMilestones,
  stepVillageRites,
  triggerVillageRite,
} from './lifeMilestones';
import { stepValleyLife } from './valleyLife';
import {
  findFarmPlotNeedingCare,
  findHealingPatient,
  getDayRestEnergyThreshold,
  pickUtilityIntent,
} from './utilityAI';
import { addAcquiredTrait, addDiaryEntry, hasInnateTrait, hasMagicAffinity } from './traits';
import { checkProtagonistDanger, notifyProtagonistEvent } from './protagonists';
import {
  BOW_HUNTER_RANGE,
  HUNTER_RETREAT_HEALTH_PCT,
  RANGED_KITE_DISTANCE,
  SPEAR_HUNTER_RANGE,
  applyAgentHpDelta,
  beginWorldCooldownTick,
  canEquip,
  computeAgentMaxHp,
  endWorldCooldownTick,
  getAgentColdResist,
  getAnimalCombatProfile,
  getHunterWeapon,
  grantCharacterXp,
  isAnimalAirborne,
  isFlightCapableBirdSpecies,
  isValidHealingAlly,
  isWorldCooldownTickManaged,
  pushCombatTextCue,
  recoverFromUnconscious,
  resolveAgentWeaponAttack,
  resolveAnimalRetaliationAttack,
  resolveArcherWeaponStance,
  scoreCraftedItemForAgent,
  scoreEquippedSlotForAgent,
  stepRangedKiting,
  stepUnconsciousAgent,
  syncAgentHealthPct,
  syncAgentHpFromHealthPct,
  tickRangedShotMovePause,
  tickWarriorChargeCooldown,
  tryCastClericHealingPrayer,
} from './combat';
import {
  COMING_OF_AGE_COINS,
  FORGE_LV1_MIN_POPULATION,
  FORGE_LV1_WOOD_COST,
  FORGE_LV2_MIN_POPULATION,
  FORGE_LV2_WOOD_COST,
  MARKET_MIN_COMPLETED_HOUSES,
  MARKET_MIN_POPULATION,
  MARKET_WOOD_COST,
  RATION_PRICE,
  WELL_WOOD_COST,
  craftItemAtForge,
  ensureAgentEquipment,
  findBlacksmithForgeSite,
  findMarketStallSite,
  findWaterWellSite,
  getCompletedBlacksmithForge,
  getCompletedMarketStall,
  getCompletedWaterWell,
  initializeMarketStallInventory,
  isNearCompletedWaterWell,
  restockMarketStallDaily,
  rollSpecialItem,
  settleAgentDelivery,
  tryAutonomousGearUpgrade,
  tryBuyExpeditionSupplies,
  tryBuyReinforcedRation,
  tryRepairEquipmentAtForge,
} from './economy';
import { STRUCTURE_ECONOMY_COSTS, getBiomeTier } from './economyTable';
import {
  ALL_BIOME_MATERIAL_IDS,
  DUNGEON_LOOT_STACK_SIZE,
  MATERIAL_STACK_SIZE,
  addMaterialToBag,
  consumeTravelRationCharge,
  consumeVillageMaterials,
  ensureAgentBag,
  getAgentFreeBagSlots,
  getBagMaterialsTotal,
  hasDeliverableBagGoods,
  hasVillageMaterials,
  isAgentBagFull,
  packAgentCampTent,
} from './inventory';
import {
  createInitialFog,
  getCachedFogBytes,
  isWorldPointExplored,
  revealFogAroundPosition,
  uint8ArrayToBase64,
  updateFogOfWarAgents,
} from './fogOfWar';
import {
  claimLootPouch,
  cleanupExpiredLootPouchesDaily,
  hydratePeripheralWorld,
  pickExplorationTarget,
  recordMonsterCombatHeal,
  recordMonsterSightingRetreat,
  regenerateOreVeinsDaily,
  registerWorldCorpse,
  resolveAgentAttackMonster,
  shouldAgentFleeMonster,
  shouldIgnoreMonsterForExploration,
  stepMonsters,
  tryLootDungeonChest,
  tryTriggerNightAmbush,
  updateBossThreatDaily,
  updateDungeonsDaily,
  updateWorldCorpses,
} from './monsters';
import {
  resolveAgentVsAgentAttack,
  stepGoblinWorld,
  updateGoblinCampsDaily,
} from './goblins';
import {
  registerDefaultBanditHumanDamagedHandler,
  stepBanditWorld,
  updateBanditCampsDaily,
} from './bandits';
import {
  DANGER_ZONE_RADIUS,
  GUILD_LV1_MIN_POPULATION,
  GUILD_LV1_WOOD_COST,
  GUILD_LV2_MIN_POPULATION,
  GUILD_LV2_WOOD_COST,
  findAdventurerGuildSite,
  formAdventurerParty,
  handleGuildPartyMemberLoss,
  refreshGuildQuestBoard,
  stepAdventurerParties,
  syncVillageGuildMembership,
} from './guild';
import { stepDungeonRuns } from './dungeons';
import {
  getCaravanTargetVillage,
  maybeSpawnMerchantCaravan,
  stepMerchantCaravan,
  tradeAgentWithCaravan,
  tradeVillageWithCaravan,
  tryTriggerCaravanAmbush,
} from './caravan';
import { updateWorldEventsDaily } from './worldEvents';
import {
  buildDeterministicChronicleChapter,
  clearExpiredMacroDirective,
} from '../services/macroDirector';
import { compactChroniclesHistory, sanitizeStorytellerId } from './storytellers';
import {
  addMoodMemory,
  cancelMentalBreakOnEmergency,
  stepAgentMoodAndMentalBreak,
  updateAgentMoodDaily,
} from './mood';
import {
  brewMedicineAtHerbalistHut,
  canUseMagicHeal,
  ensureWildHerbPatches,
  findNearestWildHerbPatch,
  getCompletedHerbalistHut,
  HERBALIST_HUT_MIN_POP,
  HERBALIST_HUT_WOOD_COST,
  MAX_HERBALIST_HERBS,
  MAX_HERBALIST_MEDICINE,
  MAX_HERBALIST_POTIONS,
  shouldUseHerbalistMedicine,
  startHerbalistHutConstruction,
  stepAgentHealthCondition,
  tryInflictSevereWound,
  updateSeasonalDiseasesDaily,
} from './medicine';
import { getWorldRules } from './worldRules';
import {
  createOrganicTrailsForMap,
  decayOrganicTrailsDaily,
  getTrailSpeedMultiplier,
  recordTrailFootstep,
} from './trails';
import {
  assignOrRotateWatchtowerGuards,
  canStartSeasonalFestival,
  checkWatchtowerEarlyDetection,
  completeMemorialVisit,
  findMemorialToVisit,
  findNearestOutpostShelter,
  getWatchtowerDetectedMonsters,
  isNearCompletedOutpost,
  MAX_VILLAGE_WATCHTOWERS,
  startSeasonalFestival,
  startWatchtowerConstruction,
  stepSeasonalFestival,
  tryEstablishOutpostOnExpedition,
  WATCHTOWER_MIN_POP,
  WATCHTOWER_WOOD_COST,
} from './settlement6A';

export const SEASONS: Season[] = ['Primavera', 'Verão', 'Outono', 'Inverno'];
export const DAYS_PER_SEASON = 8;
/** ~2.5 minutos reais em 1x (30s em 5x) para observar manhã, meio-dia, pôr do sol e noite */
export const SECONDS_PER_DAY = 150;
export const DAYS_PER_YEAR = DAYS_PER_SEASON * SEASONS.length;

/** Tempo simulado como toco (~1.2 dia) e crescimento da muda até árvore adulta (~0.85 dia) */
export const TREE_STUMP_DURATION = SECONDS_PER_DAY * 1.2;
export const TREE_SAPLING_GROW_DURATION = SECONDS_PER_DAY * 0.85;
/** Passo máximo de sub-stepping em 3x/5x para evitar tunneling em combates e colisões (Passo 5A) */
export const MAX_SIM_SUBSTEP = 0.085;

const ELDER_SILVER_HAIR = '#CFCBC3';

export function getDayPhase(dayProgress: number): DayPhase {
  const p = ((dayProgress % 1) + 1) % 1;
  if (p < 0.19) return 'Madrugada';
  if (p < 0.34) return 'Manhã';
  if (p < 0.68) return 'Meio-Dia';
  if (p < 0.81) return 'Entardecer';
  return 'Noite';
}

export function isNightTime(dayProgress: number): boolean {
  const p = ((dayProgress % 1) + 1) % 1;
  return p >= 0.8 || p < 0.19;
}

export function createWorldState(
  seed?: number,
  forcedArchetype?: MapArchetype,
  storytellerId?: StorytellerId,
  valleyOptions?: GenerateValleyOptions
): WorldState {
  const actualSeed =
    seed !== undefined ? seed >>> 0 : Math.floor(Math.random() * 0xffffffff) >>> 0;

  const startingMode = valleyOptions?.startingMode ?? 'single_village';
  const isGenesis = startingMode === 'genesis';
  const valley = generateValley(actualSeed, forcedArchetype, valleyOptions);
  const bundle = isGenesis
    ? null
    : createInitialVillage(actualSeed, valley.villageCenter, valley.nextId, valley.map);
  const discoveries = createInitialDiscoveries();
  const initialDayProgress = 0.26; // Manhã dourada
  const resolvedStoryteller = sanitizeStorytellerId(storytellerId);
  const mapCenterX = valley.map.width * 0.5;
  const mapCenterY = valley.map.height * 0.5;

  const world: WorldState = {
    seed: actualSeed,
    seedCode: valley.seedCode,
    valleyName: valley.valleyName,
    startingMode,
    eraLabel: getEraLabel(discoveries),
    time: {
      totalDays: 1,
      dayOfSeason: 1,
      seasonIndex: 0,
      season: 'Primavera',
      year: 1,
      dayProgress: initialDayProgress,
      dayPhase: getDayPhase(initialDayProgress),
    },
    speed: 1,
    map: valley.map,
    villages: bundle ? [bundle.village] : [],
    structures: bundle ? bundle.structures : [],
    farmPlots: [],
    resources: valley.resources,
    animals: valley.animals,
    monsters: [],
    dungeons: [],
    lootPouches: [],
    agents: bundle ? bundle.agents : [],
    clans: [],
    lastRebellionDay: -999,
    divineWeather: null,
    naturalWeather: null,
    macroDirector: {
      enabled: true,
      lastEvaluatedDay: 1,
      activeDirective: null,
      aiChronicleEnabled: false,
    },
    activeBossThreat: null,
    lastLichDay: -999,
    firstVillageFoundedDay: isGenesis ? null : 1,
    lastNaturalWeatherDay: -999,
    guildQuests: [],
    adventurerParties: [],
    guildParties: [],
    uniqueItemsSpawned: [],
    lastWorldEventDay: -999,
    lastSalvationImmigrationDay: -999,
    lastStrayHumanDay: -999,
    storytellerId: resolvedStoryteller,
    globalCrisisCooldownUntilDay: -999,
    chronicles: [],
    corpses: [],
    consumedCorpseIds: [],
    organicTrails: createOrganicTrailsForMap(valley.map),
    activeFestival: null,
    lastFestivalYear: 0,
    activeWorldEvent: null,
    protagonistIds: [],
    protagonistAlerts: [],
    pendingPrayers: [],
    discoveries,
    events: [],
    pendingSounds: [],
    pendingVoices: [],
    pendingEffects: [],
    pendingCombatTexts: [],
    pendingSurfaceVfx: [],
    nextId: bundle ? bundle.nextId : valley.nextId,
    elapsedRealSeconds: 0,
    divineEyeActive: isGenesis,
    divineFaith: 100,
    freeFaithMode: isGenesis,
    fogOfWar: createInitialFog(
      bundle ? bundle.village.centerX : mapCenterX,
      bundle ? bundle.village.centerY : mapCenterY,
      undefined,
      valley.map
    ),
  };

  const isFourKingdoms = startingMode === 'four_kingdoms';
  if (isFourKingdoms) {
    const kingdomRng = createRng((actualSeed ^ 0x4b1d9c37) >>> 0);
    const startingRaces: Array<{ race: 'elf' | 'dwarf' | 'orc'; focus: 'balanced' | 'trade' | 'defense' | 'expansion' }> = [
      { race: 'elf', focus: 'balanced' },
      { race: 'dwarf', focus: 'defense' },
      { race: 'orc', focus: 'expansion' },
    ];
    for (const entry of startingRaces) {
      spawnRacialSettlement(world, entry.race, {
        rng: kingdomRng,
        updateCooldown: false,
        rulingFocus: entry.focus,
      });
    }
    if (world.fogOfWar) {
      const fogBytes = new Uint8Array(getCachedFogBytes(world.fogOfWar));
      let fogChanged = false;
      for (const v of world.villages) {
        if (
          revealFogAroundPosition(
            fogBytes,
            v.centerX,
            v.centerY,
            400,
            world.fogOfWar.cols,
            world.fogOfWar.rows,
            world.fogOfWar.cellSize
          )
        ) {
          fogChanged = true;
        }
      }
      if (fogChanged) {
        world.fogOfWar.exploredData = uint8ArrayToBase64(fogBytes);
      }
    }
  }

  hydratePeripheralWorld(world);
  ensureWildHerbPatches(world, createRng((actualSeed ^ 0x6a11) >>> 0));
  ensureLostGodStatuesInWorld(world);
  world.pendingEffects.length = 0;
  world.pendingSounds.length = 0;

  withBackstageCause(
    'engine',
    isGenesis ? 'world_genesis_created' : 'world_settlement_founded',
    {
      time: world.time,
      summary: isGenesis
        ? `Modo Gênesis iniciado no ${valley.valleyName}`
        : `Mundo iniciado no ${valley.valleyName}`,
      data: { startingMode: isGenesis ? 'genesis' : 'standard', isFourKingdoms },
    },
    () => {
      if (isGenesis) {
        pushWorldEvent(
          world,
          'divine',
          `Modo Gênesis iniciado no ${valley.valleyName} (${valley.map.archetypeLabel}): um continente virgem aguarda sua criação com Fé Livre e Olho Divino.`,
          { x: mapCenterX, y: mapCenterY }
        );
      } else {
        pushWorldEvent(
          world,
          'settlement',
          isFourKingdoms && world.villages.length >= 2
            ? `Quatro Reinos despertaram no ${valley.valleyName} (${valley.map.archetypeLabel}): Humanos, Elfos, Anões e Orcs iniciam sua história.`
            : `Um bando fundador de 5 humanos chegou ao ${valley.valleyName} (${valley.map.archetypeLabel}) na Era Primitiva.`,
          { x: bundle!.village.centerX, y: bundle!.village.centerY }
        );
      }
    }
  );

  return world;
}

export function classifyWorldEventMilestone(
  world: WorldState,
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget
): boolean {
  const lower = message.toLowerCase();
  if (type === 'discovery' || type === 'clan') return true;
  if (type === 'settlement') {
    return (
      lower.includes('bando fundador') ||
      lower.includes('quatro reinos') ||
      lower.includes('sobreviventes errantes') ||
      lower.includes('viajante perdido') ||
      lower.includes('cisão orgânica') ||
      lower.includes('declaração de guerra') ||
      lower.includes('guerra santa') ||
      lower.includes('tratado de paz') ||
      lower.includes('pacto comercial') ||
      lower.includes('aliança defensiva') ||
      lower.includes('aliança') ||
      lower.includes('fundaram') ||
      lower.includes('assentamento') ||
      lower.includes('profan') ||
      lower.includes('purific') ||
      lower.includes('duelo de vingança') ||
      lower.includes('wergild')
    );
  }
  if (type === 'construction') {
    const isSiteOpening =
      lower.includes('canteiro') ||
      lower.includes('iniciou a reforma') ||
      lower.includes('começou a escavar') ||
      lower.includes('iniciou a ampliação');
    if (isSiteOpening) return false;
    return (
      lower.includes('forja') ||
      lower.includes('forjou') ||
      lower.includes('guilda') ||
      lower.includes('[raro]') ||
      lower.includes('[lendário]')
    );
  }
  if (type === 'death') {
    const isProtagonist = Boolean(
      target?.agentId && world.protagonistIds.includes(target.agentId)
    );
    const targetAgent = target?.agentId
      ? world.agents.find((a) => a.id === target.agentId)
      : undefined;
    const isNotableRole = Boolean(
      targetAgent &&
        (targetAgent.prophet ||
          targetAgent.councilRole ||
          (targetAgent.clanId &&
            (world.clans ?? []).some((c) => c.leaderId === targetAgent.id)))
    );
    return (
      isProtagonist ||
      isNotableRole ||
      lower.includes('lich') ||
      lower.includes('dragão') ||
      lower.includes('golem') ||
      lower.includes('rei slime') ||
      lower.includes('líder') ||
      lower.includes('chefe') ||
      lower.includes('marechal') ||
      lower.includes('profeta') ||
      lower.includes('iluminado') ||
      lower.includes('no andar ')
    );
  }
  if (type === 'monster') {
    return (
      lower.includes('lich') ||
      lower.includes('fenda necromântica') ||
      lower.includes('dragão') ||
      lower.includes('golem') ||
      lower.includes('rei slime') ||
      lower.includes('abateu') ||
      lower.includes('derrotou')
    );
  }
  if (type === 'raid') {
    return (
      lower.includes('ataque') ||
      lower.includes('invasores') ||
      lower.includes('dispersado') ||
      lower.includes('recuam') ||
      lower.includes('dizimado') ||
      lower.includes('desmantelado') ||
      lower.includes('ritual') ||
      lower.includes('libert')
    );
  }
  if (type === 'dungeon') {
    return (
      lower.includes('desceu') ||
      lower.includes('alcançou o andar') ||
      lower.includes('novo recorde') ||
      lower.includes('rompeu o recorde') ||
      lower.includes('extraiu') ||
      lower.includes('recuou') ||
      lower.includes('aniquilad') ||
      lower.includes('dizimad') ||
      lower.includes('lâmina solar') ||
      lower.includes('limpou') ||
      lower.includes('covil') ||
      lower.includes('lendári')
    );
  }
  if (type === 'divine') {
    return true;
  }
  if (type === 'guild') {
    if (lower.startsWith('mural da guilda:')) {
      return false;
    }
    return (
      lower.includes('lâmina solar') ||
      lower.includes('prata') ||
      lower.includes('ouro') ||
      lower.includes('triunfante') ||
      lower.includes('guilda dos aventureiros') ||
      lower.includes('salão da guilda') ||
      lower.includes('contrato do jogador') ||
      (lower.includes('contrato') && lower.includes('concluído'))
    );
  }
  return false;
}

function trimWorldEvents(events: WorldEvent[], maxCount: number): WorldEvent[] {
  if (events.length <= maxCount) return events;
  const kept: WorldEvent[] = [];
  const milestones: WorldEvent[] = [];
  const routine: WorldEvent[] = [];
  for (const ev of events) {
    if (ev.isMilestone) milestones.push(ev);
    else routine.push(ev);
  }
  const milestoneQuota = Math.min(milestones.length, Math.ceil(maxCount * 0.65));
  const routineQuota = Math.max(0, maxCount - milestoneQuota);
  const selectedIds = new Set<string>();
  for (let i = 0; i < milestoneQuota; i++) selectedIds.add(milestones[i].id);
  for (let i = 0; i < Math.min(routine.length, routineQuota); i++) selectedIds.add(routine[i].id);
  for (const ev of events) {
    if (selectedIds.has(ev.id) && kept.length < maxCount) {
      kept.push(ev);
    }
  }
  return kept;
}

export function pushWorldEvent(
  world: WorldState,
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget,
  crest?: ClanCrest,
  options?: { isMilestone?: boolean }
): void {
  const isMilestone =
    options?.isMilestone ?? classifyWorldEventMilestone(world, type, message, target);

  world.events.unshift({
    id: `evt_${world.nextId++}`,
    day: world.time.dayOfSeason,
    year: world.time.year,
    season: world.time.season,
    type,
    message,
    ...(isMilestone ? { isMilestone: true } : {}),
    ...(target ? { target } : {}),
    ...(crest ? { crest } : {}),
  });
  if (world.events.length > 100) {
    world.events = trimWorldEvents(world.events, 95);
  }
  recordBackstageAttachment('world.events', message, {
    actorId: target?.agentId,
    targetId: target?.structureId,
    data: { type, ...(isMilestone ? { isMilestone: true } : {}) },
    time: world.time,
  });
  classifyAndRecordWorldRumor(world, type, message, target);
}

/**
 * Poda Silenciosa (Pruning) diária para manter memória e save localStorage leves sem apagar legado:
 * - Limita diary a 28 entradas por agente (priorizando marcos).
 * - Compacta world.events a 85 entradas (priorizando isMilestone).
 * - Limpa `relationships` de agentes mortos e remove relações fracas com mortos há > 3 anos
 *   (ou não-familiares antigos há > 15 anos), preservando família, cônjuge e Protagonistas.
 * - Remove goblins/bandidos mortos após expiração do corpo e humanos comuns mortos há > 2 anos sem parentesco direto vivo.
 * - Remove clãs extintos sem membros vivos, sem Protagonistas e sem túmulo/estandarte ativo.
 * - Compila crônicas antigas além dos últimos 40 capítulos detalhados em resumos de era.
 */
export function pruneWorldHistoryDaily(world: WorldState): {
  prunedDiaries: number;
  prunedEvents: number;
  prunedRelationships: number;
  prunedAgents: number;
  prunedClans: number;
  prunedChronicles: number;
} {
  let prunedDiaries = 0;
  let prunedEvents = 0;
  let prunedRelationships = 0;
  let prunedAgents = 0;
  let prunedClans = 0;
  let prunedChronicles = 0;

  const protagonistSet = new Set(world.protagonistIds);
  const agentById = new Map(world.agents.map((a) => [a.id, a]));
  const MAX_DIARY = 28;
  const MAX_EVENTS = 85;

  // Coleta parentes diretos de todos os agentes vivos antes de podar agentes mortos
  const livingKinIds = new Set<string>();
  const protectedClanIds = new Set<string>();
  for (const s of world.structures) {
    if (s.memorialClanId) protectedClanIds.add(s.memorialClanId);
    if (s.clanId) protectedClanIds.add(s.clanId);
  }

  for (const agent of world.agents) {
    if (agent.diary.length > MAX_DIARY) {
      const before = agent.diary.length;
      const keepCategories = new Set(['birth', 'milestone', 'loss', 'clan']);
      const important = agent.diary.filter((d) => keepCategories.has(d.category));
      const others = agent.diary.filter((d) => !keepCategories.has(d.category));
      const selectedIds = new Set<string>();
      for (const entry of important.slice(0, Math.ceil(MAX_DIARY * 0.6))) {
        selectedIds.add(entry.id);
      }
      for (const entry of others) {
        if (selectedIds.size >= MAX_DIARY) break;
        selectedIds.add(entry.id);
      }
      agent.diary = agent.diary.filter((d) => selectedIds.has(d.id)).slice(0, MAX_DIARY);
      prunedDiaries += before - agent.diary.length;
    }

    if (agent.alive) {
      if (agent.clanId) protectedClanIds.add(agent.clanId);
      const kinIds = new Set<string>([
        ...(agent.parents ?? []),
        ...(agent.partnerId ? [agent.partnerId] : []),
        ...agent.childrenIds,
      ]);
      for (const id of kinIds) {
        livingKinIds.add(id);
      }
      const relEntries = Object.entries(agent.relationships);
      for (const [targetId, rel] of relEntries) {
        if (rel.lastFriction && world.time.totalDays - rel.lastFriction.day > 30 && rel.affinity > -15) {
          delete rel.lastFriction;
        }
        if (kinIds.has(targetId) || protagonistSet.has(targetId)) continue;
        const target = agentById.get(targetId);
        if (!target) {
          delete agent.relationships[targetId];
          prunedRelationships += 1;
          continue;
        }
        if (target.alive || target.isProtagonist) continue;
        const yearsDead = world.time.year - (target.deathYear ?? 1);
        const isWeakStranger =
          yearsDead > 3 && rel.relation === 'stranger' && Math.abs(rel.affinity) < 25;
        const isAncientNonKin =
          yearsDead > 15 && rel.relation !== 'partner';
        if (isWeakStranger || isAncientNonKin) {
          delete agent.relationships[targetId];
          prunedRelationships += 1;
        }
      }
      const remainingEntries = Object.entries(agent.relationships);
      const MAX_LIVING_RELS = 28;
      if (remainingEntries.length > MAX_LIVING_RELS) {
        remainingEntries.sort((aEntry, bEntry) => {
          const [idA, rA] = aEntry;
          const [idB, rB] = bEntry;
          const scoreA =
            (kinIds.has(idA) || protagonistSet.has(idA) ? 1000 : 0) +
            (rA.relation !== 'stranger' ? 200 : 0) +
            (rA.lastFriction ? 80 : 0) +
            Math.abs(rA.affinity);
          const scoreB =
            (kinIds.has(idB) || protagonistSet.has(idB) ? 1000 : 0) +
            (rB.relation !== 'stranger' ? 200 : 0) +
            (rB.lastFriction ? 80 : 0) +
            Math.abs(rB.affinity);
          return scoreB - scoreA;
        });
        for (let ri = MAX_LIVING_RELS; ri < remainingEntries.length; ri++) {
          delete agent.relationships[remainingEntries[ri][0]];
          prunedRelationships += 1;
        }
      }
    } else {
      if ((protagonistSet.has(agent.id) || agent.isProtagonist) && agent.clanId) {
        protectedClanIds.add(agent.clanId);
      }
      const deadRelKeys = Object.keys(agent.relationships);
      if (deadRelKeys.length > 0) {
        prunedRelationships += deadRelKeys.length;
        agent.relationships = {};
      }
    }
  }

  // Poda de agentes mortos em world.agents preservando corpos ativos, Protagonistas, Nêmesis recentes e parentes diretos de vivos
  const activeCorpseEntityIds = new Set((world.corpses ?? []).map((c) => c.entityId));
  const protectedDeadNemesisIds = getProtectedRecentDeadNemesisIds(world);
  const beforeAgents = world.agents.length;
  world.agents = world.agents.filter((a) => {
    if (a.alive) return true;
    if (protagonistSet.has(a.id) || a.isProtagonist) return true;
    if (a.species === 'goblin' || a.species === 'bandit') {
      return activeCorpseEntityIds.has(a.id) || protectedDeadNemesisIds.has(a.id);
    }
    if (livingKinIds.has(a.id)) return true;
    const yearsDead = world.time.year - (a.deathYear ?? 1);
    return yearsDead <= 2;
  });
  prunedAgents = beforeAgents - world.agents.length;

  // Poda de clãs extintos sem membros vivos, sem Protagonistas e sem túmulo/estandarte ativo
  if (Array.isArray(world.clans) && world.clans.length > 0) {
    const beforeClans = world.clans.length;
    world.clans = world.clans.filter((clan) => {
      if (!clan.extinct) return true;
      return protectedClanIds.has(clan.id);
    });
    prunedClans = beforeClans - world.clans.length;
  }

  // Compactação de crônicas antigas além dos 40 capítulos detalhados
  if (Array.isArray(world.chronicles) && world.chronicles.length > 40) {
    const compacted = compactChroniclesHistory(world.chronicles);
    world.chronicles = compacted.chronicles;
    prunedChronicles = compacted.compactedCount;
  }

  if (world.events.length > MAX_EVENTS) {
    const before = world.events.length;
    world.events = trimWorldEvents(world.events, MAX_EVENTS);
    prunedEvents = before - world.events.length;
  }

  return {
    prunedDiaries,
    prunedEvents,
    prunedRelationships,
    prunedAgents,
    prunedClans,
    prunedChronicles,
  };
}

function pushVisualEffect(world: WorldState, effect: VisualEffectCue): void {
  world.pendingEffects.push(effect);
  if (world.pendingEffects.length > 60) {
    world.pendingEffects.splice(0, world.pendingEffects.length - 60);
  }
}

export function setSimulationSpeed(world: WorldState, speed: SimulationSpeed): void {
  world.speed = speed;
}

const lastWorldRngSeed = new WeakMap<WorldState, { base: number; salt: number }>();

function getWorldRng(world: WorldState): () => number {
  const base =
    (world.seed ^
      Math.imul(world.nextId + 17, 2654435761) ^
      Math.floor(world.time.totalDays * 97 + world.time.dayProgress * 100000)) >>>
    0;
  const prev = lastWorldRngSeed.get(world);
  if (prev && prev.base === base) {
    const salt = (prev.salt + 1) >>> 0;
    lastWorldRngSeed.set(world, { base, salt });
    return createRng((base ^ Math.imul(salt, 2246822519)) >>> 0);
  }
  lastWorldRngSeed.set(world, { base, salt: 0 });
  return createRng(base);
}

/**
 * Move uma entidade em direção ao alvo desviando de rios/lagos/costa pela ponte de pedra.
 */
function moveTowardWithBridge(
  entity: { x: number; y: number; vx: number; vy: number; facing: 1 | -1; walkPhase: number },
  targetX: number,
  targetY: number,
  speed: number,
  simDt: number,
  world: WorldState
): number {
  return moveEntityTowardWithBridge(entity, targetX, targetY, speed, simDt, world);
}

export function getAgentSpeed(agent: Agent, world?: WorldState): number {
  let base = 54;
  if (agent.lifeStage === 'child') base = 46;
  if (agent.lifeStage === 'youth') base = 51;
  if (agent.lifeStage === 'elder') base = 39;
  if (hasInnateTrait(agent, 'Vigoroso')) base *= 1.1;
  if (hasInnateTrait(agent, 'Preguiçoso')) base *= 0.9;
  if (agent.action === 'hunting' || agent.action === 'exploring') base *= 1.16;
  if (agent.equipment?.specialItem?.effect === 'swift') base *= 1.14;
  const armorSpeedPenalty = agent.equipment?.armorBonuses?.moveSpeedPenalty ?? 0;
  if (
    armorSpeedPenalty < 0 &&
    !(agent.race === 'orc' && agent.equipment?.armorSpriteKey === 'armor_orc_hide')
  ) {
    base *= Math.max(0.85, 1 + armorSpeedPenalty);
  }
  if ((agent.slowTimer ?? 0) > 0) base *= 0.7;
  if (agent.needs.energy < 22) base *= 0.78;
  if (world?.naturalWeather) {
    base *= getNaturalWeatherSpeedMultiplier(agent, world.naturalWeather);
  }
  if (world) {
    base *= getTrailSpeedMultiplier(world, agent.x, agent.y);
  }
  return base;
}

function getVillageById(world: WorldState, villageId: string): Village {
  return world.villages.find((v) => v.id === villageId) ?? world.villages[0];
}

function getCampfire(world: WorldState, villageId: string): Structure | undefined {
  return world.structures.find(
    (s) => s.villageId === villageId && s.kind === 'campfire'
  );
}

function getHouseSleepingCount(world: WorldState, houseId: string): number {
  let count = 0;
  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (a.alive && a.species === 'human' && a.isInsideHouse) {
      const activeHouseId = a.targetId?.startsWith('str_') ? a.targetId : a.homeId;
      if (activeHouseId === houseId) count++;
    }
  }
  return count;
}

function assignHomelessToHouse(world: WorldState, house: Structure): void {
  rebalanceVillageHousing(world);
  let occupants = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.homeId === house.id
  ).length;

  // Prioriza alocar casais juntos na mesma casa respeitando estritamente capacity
  for (const agent of world.agents) {
    if (!agent.alive || agent.species !== 'human' || agent.villageId !== house.villageId || agent.homeId) continue;
    if (agent.partnerId) {
      const partner = world.agents.find(
        (p) => p.id === agent.partnerId && p.alive && p.species === 'human'
      );
      if (partner && !partner.homeId && occupants + 2 <= house.capacity) {
        agent.homeId = house.id;
        partner.homeId = house.id;
        occupants += 2;
        continue;
      }
    }
    if (occupants < house.capacity) {
      agent.homeId = house.id;
      occupants++;
    }
  }
}

function exitHouseIfInside(world: WorldState, agent: Agent): void {
  if (!agent.isInsideHouse) return;
  agent.isInsideHouse = false;
  const activeHouseId = agent.targetId?.startsWith('str_') ? agent.targetId : agent.homeId;
  if (activeHouseId) {
    const home = world.structures.find((s) => s.id === activeHouseId);
    if (home) {
      const door = getHouseDoorPosition(home);
      agent.x = door.x;
      agent.y = door.y + 8;
    }
  }
}

function isSafeOutdoorRestSpot(
  world: WorldState,
  x: number,
  y: number
): boolean {
  if (x < 75 || x > world.map.width - 75) return false;
  if (y < MOUNTAIN_BAND_Y + 40 || y > world.map.height - 75) return false;
  if (isPointInWater(x, y, world.map, 26)) return false;
  if (isPointOnBridge(x, y, world.map.bridge)) return false;
  if (
    isBridgeActive(world.map.bridge) &&
    Math.hypot(x - world.map.bridge.x, y - world.map.bridge.y) < 72
  ) {
    return false;
  }
  for (const s of world.structures) {
    const minDist =
      s.kind === 'house'
        ? 74
        : s.kind === 'market_stall'
          ? 56
          : s.kind === 'water_well'
            ? 42
            : 0;
    if (minDist > 0 && Math.hypot(s.x - x, s.y - y) < minDist) {
      return false;
    }
  }
  return true;
}

const CAMPFIRE_EXCLUSION_RX = 46;
const CAMPFIRE_EXCLUSION_RY = 30;
const CAMPFIRE_SLOT_COUNT = 8;
const CAMPFIRE_OUTER_SLOT_COUNT = 12;
const CAMPFIRE_SOFT_CROWD_CAP = 6;
const CAMPFIRE_CROWD_RADIUS = 110;
export const WILDERNESS_MIN_VILLAGE_DIST = 420;

export function isPointInWilderness(
  world: Pick<WorldState, 'villages'>,
  x: number,
  y: number,
  minVillageDist = WILDERNESS_MIN_VILLAGE_DIST
): boolean {
  const villages = world.villages;
  if (!villages || villages.length === 0) return true;
  const minDistSq = minVillageDist * minVillageDist;
  for (let i = 0; i < villages.length; i++) {
    const v = villages[i];
    const dx = x - v.centerX;
    const dy = y - v.centerY;
    if (dx * dx + dy * dy <= minDistSq) return false;
  }
  return true;
}

export { isPointInAnyVillageChunk };

/**
 * Escolhe um slot radial limpo ao redor da elipse externa dos troncos da fogueira
 * (anel interno de 8 slots + 2º anel externo de 12 slots quando o interno fica cheio),
 * evitando empilhamento e mantendo todos fora do fogo e dos bancos.
 */
export function pickCampfireSlot(
  world: WorldState,
  village: Village,
  campfire: Structure | undefined,
  agent: Pick<Agent, 'id' | 'x' | 'y'>,
  ringBoost = 0
): { x: number; y: number } {
  const anchorX = campfire ? campfire.x : village.centerX;
  const anchorY = campfire ? campfire.y : village.centerY;
  const innerRx = (campfire ? 60 : 46) + ringBoost;
  const innerRy = (campfire ? 42 : 34) + ringBoost * 0.72;

  // Deslocamento determinístico por agente para distribuir empates de forma natural
  let hash = 0;
  for (let i = 0; i < agent.id.length; i++) {
    hash = (hash * 31 + agent.id.charCodeAt(i)) | 0;
  }
  const absHash = Math.abs(hash);

  const evalRing = (
    rx: number,
    ry: number,
    slotCount: number,
    angleOffset: number,
    currentBest: { x: number; y: number; score: number; crowding: number } | null
  ): { x: number; y: number; score: number; crowding: number } | null => {
    let localBest = currentBest;
    const startIdx = absHash % slotCount;
    for (let k = 0; k < slotCount; k++) {
      const idx = (startIdx + k) % slotCount;
      const angle = (idx / slotCount) * Math.PI * 2 + angleOffset;
      const sx = anchorX + Math.cos(angle) * rx;
      const sy = anchorY + Math.sin(angle) * ry;
      if (!isSafeOutdoorRestSpot(world, sx, sy)) continue;

      let crowding = 0;
      for (let i = 0; i < world.agents.length; i++) {
        const other = world.agents[i];
        if (!other.alive || other.isInsideHouse || other.inDungeonId || other.id === agent.id) continue;
        const ox = other.targetPos ? other.targetPos.x : other.x;
        const oy = other.targetPos ? other.targetPos.y : other.y;
        const d = Math.hypot(ox - sx, oy - sy);
        if (d < 34) {
          crowding += (34 - d) * 3.5;
        }
      }

      const distToAgent = Math.hypot(agent.x - sx, agent.y - sy);
      const score = crowding + distToAgent * 0.25;
      if (!localBest || score < localBest.score) {
        localBest = { x: sx, y: sy, score, crowding };
      }
    }
    return localBest;
  };

  let best = evalRing(innerRx, innerRy, CAMPFIRE_SLOT_COUNT, 0.28, null);
  // Se o anel interno já está cheio ou indisponível, expande para o 2º anel
  if (!best || best.crowding > 0) {
    best = evalRing(innerRx + 36, innerRy + 26, CAMPFIRE_OUTER_SLOT_COUNT, 0.14, best);
  }

  if (best) {
    return { x: best.x, y: best.y };
  }

  return { x: anchorX, y: anchorY + innerRy + 6 };
}

/**
 * Seleciona ponto de convivência distribuído na vila (O(n), zero alocações) com limite suave
 * de `CAMPFIRE_SOFT_CROWD_CAP` (~6) agentes a `<= 110 px` da fogueira. Quando cheia, espalha o
 * excedente para Poço, Mercado, frente da Guilda, Estandarte do Clã ou frente/quintal da própria casa.
 */
export function pickSocialHangoutSlot(
  world: WorldState,
  village: Village,
  campfire: Structure | undefined,
  agent: Pick<Agent, 'id' | 'x' | 'y' | 'clanId' | 'homeId'>,
  rng: () => number
): { x: number; y: number; targetId: string | null; label: string } {
  const anchorX = campfire ? campfire.x : village.centerX;
  const anchorY = campfire ? campfire.y : village.centerY;

  let campfireCrowd = 0;
  const crowdSq = CAMPFIRE_CROWD_RADIUS * CAMPFIRE_CROWD_RADIUS;
  for (let i = 0; i < world.agents.length; i++) {
    const other = world.agents[i];
    if (!other.alive || other.isInsideHouse || other.inDungeonId || other.id === agent.id) continue;
    const ox = other.targetPos ? other.targetPos.x : other.x;
    const oy = other.targetPos ? other.targetPos.y : other.y;
    const dx = ox - anchorX;
    const dy = oy - anchorY;
    if (dx * dx + dy * dy <= crowdSq) {
      campfireCrowd++;
      if (campfireCrowd >= CAMPFIRE_SOFT_CROWD_CAP) break;
    }
  }

  if (campfireCrowd < CAMPFIRE_SOFT_CROWD_CAP) {
    const slot = pickCampfireSlot(world, village, campfire, agent);
    return {
      x: slot.x,
      y: slot.y,
      targetId: campfire?.id ?? null,
      label: campfire ? 'Conversando na fogueira' : 'Conversando com o bando',
    };
  }

  // Busca âncoras alternativas em uma única passagem sobre world.structures (zero alocação)
  let well: Structure | undefined;
  let market: Structure | undefined;
  let guild: Structure | undefined;
  let clanBanner: Structure | undefined;
  let anyBanner: Structure | undefined;
  let ownHome: Structure | undefined;

  const structures = world.structures;
  for (let i = 0; i < structures.length; i++) {
    const s = structures[i];
    if (!s.complete || s.villageId !== village.id) continue;
    if (s.kind === 'water_well' && !well) {
      well = s;
    } else if (s.kind === 'market_stall' && !market) {
      market = s;
    } else if (s.kind === 'adventurer_guild' && !guild) {
      guild = s;
    } else if (s.kind === 'clan_banner') {
      if (agent.clanId && s.clanId === agent.clanId) {
        clanBanner = s;
      } else if (!anyBanner) {
        anyBanner = s;
      }
    } else if (s.kind === 'house' && !s.upgrading && agent.homeId && s.id === agent.homeId) {
      ownHome = s;
    }
  }
  const banner = clanBanner ?? anyBanner;

  // Ordem de teste rotacionada por hash do agente + rng (sem alocar arrays)
  let hash = 0;
  for (let i = 0; i < agent.id.length; i++) {
    hash = (hash * 31 + agent.id.charCodeAt(i)) | 0;
  }
  const startPick = Math.abs(hash + Math.floor(rng() * 5)) % 5;

  for (let attempt = 0; attempt < 5; attempt++) {
    const slotKind = (startPick + attempt) % 5;
    let st: Structure | undefined;
    let ox = 0;
    let oy = 0;
    let label = 'Conversando na praça';
    const side = rng() > 0.5 ? 1 : -1;

    if (slotKind === 0 && well) {
      st = well;
      ox = side * (46 + rng() * 12);
      oy = 12 + rng() * 18;
      label = 'Conversando junto ao poço';
    } else if (slotKind === 1 && market) {
      st = market;
      ox = side * (48 + rng() * 14);
      oy = 28 + rng() * 16;
      label = 'Conversando no mercado';
    } else if (slotKind === 2 && guild) {
      st = guild;
      ox = (rng() - 0.5) * 68;
      oy = 46 + rng() * 18;
      label = 'Conversando em frente à Guilda';
    } else if (slotKind === 3 && banner) {
      st = banner;
      ox = side * (36 + rng() * 14);
      oy = 14 + rng() * 16;
      label = 'Conversando junto ao estandarte';
    } else if (slotKind === 4 && ownHome) {
      const door = getHouseDoorPosition(ownHome);
      const sx = door.x + side * (26 + rng() * 16);
      const sy = door.y + 12 + rng() * 16;
      if (isSafeOutdoorRestSpot(world, sx, sy)) {
        const dx = sx - anchorX;
        const dy = sy - anchorY;
        if (dx * dx + dy * dy >= crowdSq * 0.85) {
          return { x: sx, y: sy, targetId: ownHome.id, label: 'Descansando no quintal' };
        }
      }
      continue;
    }

    if (!st) continue;
    const sx = st.x + ox;
    const sy = st.y + oy;
    if (!isSafeOutdoorRestSpot(world, sx, sy)) continue;
    return { x: sx, y: sy, targetId: st.id, label };
  }

  // Fallback seguro: 2º anel externo da fogueira
  const outerSlot = pickCampfireSlot(world, village, campfire, agent, 34);
  return {
    x: outerSlot.x,
    y: outerSlot.y,
    targetId: campfire?.id ?? null,
    label: campfire ? 'Conversando nos arredores da fogueira' : 'Conversando com o bando',
  };
}

function pickRestDestination(
  world: WorldState,
  agent: Agent,
  village: Village,
  campfire: Structure | undefined,
  rng: () => number
): { x: number; y: number; targetId: string | null; label: string; isHomeDoor: boolean } {
  const night = isNightTime(world.time.dayProgress);
  const canSleepInHouse = (house: Structure | undefined): house is Structure =>
    Boolean(
      house &&
        house.kind === 'house' &&
        house.complete &&
        !house.upgrading &&
        house.villageId === village.id &&
        getHouseSleepingCount(world, house.id) < house.capacity
    );

  // 0. Se estiver longe da aldeia, prioriza descansar no Posto Avançado mais próximo (seguro contra emboscadas)
  if (Math.hypot(agent.x - village.centerX, agent.y - village.centerY) > 500) {
    const outpost = findNearestOutpostShelter(world, agent.x, agent.y, undefined, agent.villageId);
    if (outpost) {
      return {
        x: outpost.x + (agent.x < outpost.x ? -24 : 24),
        y: outpost.y + 18,
        targetId: outpost.id,
        label: night ? 'Dormindo no posto avançado' : 'Descansando no posto avançado',
        isHomeDoor: false,
      };
    }
  }

  // 1. Prioridade máxima: a própria casa (homeId) se houver vaga física
  const ownHome = agent.homeId
    ? world.structures.find((s) => s.id === agent.homeId)
    : undefined;
  if (canSleepInHouse(ownHome)) {
    const door = getHouseDoorPosition(ownHome);
    return {
      x: door.x,
      y: door.y,
      targetId: ownHome.id,
      label: night ? 'Indo dormir em casa' : 'Indo descansar em casa',
      isHomeDoor: true,
    };
  }

  // 2. Prioridade secundária: casa do cônjuge ou família (pais/filhos) com vaga física
  const familyIds = [
    agent.partnerId,
    ...(agent.parents ?? []),
    ...agent.childrenIds,
  ].filter((id): id is string => Boolean(id));
  for (const relId of familyIds) {
    const rel = world.agents.find((a) => a.id === relId && a.alive && a.species === 'human');
    if (!rel?.homeId) continue;
    const relHome = world.structures.find((s) => s.id === rel.homeId);
    if (canSleepInHouse(relHome)) {
      const door = getHouseDoorPosition(relHome);
      return {
        x: door.x,
        y: door.y,
        targetId: relHome.id,
        label: night ? 'Indo dormir na casa da família' : 'Descansando na casa da família',
        isHomeDoor: true,
      };
    }
  }

  // 3. Fallback: outra casa concluída da vila com vaga disponível
  const fallbackHouses = world.structures
    .filter((s) => canSleepInHouse(s))
    .sort((a, b) => {
      const occA = world.agents.filter((ag) => ag.alive && ag.homeId === a.id).length;
      const occB = world.agents.filter((ag) => ag.alive && ag.homeId === b.id).length;
      const freeA = a.capacity - Math.max(occA, getHouseSleepingCount(world, a.id));
      const freeB = b.capacity - Math.max(occB, getHouseSleepingCount(world, b.id));
      return freeB - freeA;
    });
  if (fallbackHouses.length > 0) {
    const altHouse = fallbackHouses[0];
    const door = getHouseDoorPosition(altHouse);
    return {
      x: door.x,
      y: door.y,
      targetId: altHouse.id,
      label: night ? 'Indo dormir em abrigo livre' : 'Descansando em abrigo livre',
      isHomeDoor: true,
    };
  }

  const well = !night ? getCompletedWaterWell(world, village.id) : undefined;
  if (well && rng() < 0.35) {
    const side = rng() > 0.5 ? 48 : -48;
    const wx = well.x + side;
    const wy = well.y + 16;
    if (isSafeOutdoorRestSpot(world, wx, wy)) {
      return {
        x: wx,
        y: wy,
        targetId: well.id,
        label: 'Descansando junto ao poço',
        isHomeDoor: false,
      };
    }
  }

  if (!night) {
    const hangout = pickSocialHangoutSlot(world, village, campfire, agent, rng);
    return {
      x: hangout.x,
      y: hangout.y,
      targetId: hangout.targetId,
      label:
        hangout.targetId === campfire?.id
          ? campfire
            ? 'Descansando na fogueira'
            : 'Descansando na clareira'
          : hangout.label.replace(/^Conversando/, 'Descansando'),
      isHomeDoor: false,
    };
  }

  const slot = pickCampfireSlot(world, village, campfire, agent, 4);
  return {
    x: slot.x,
    y: slot.y,
    targetId: campfire?.id ?? null,
    label: campfire ? 'Dormindo junto à fogueira' : 'Dormindo na clareira',
    isHomeDoor: false,
  };
}

function tryAssignBuilding(
  world: WorldState,
  agent: Agent,
  village: Village,
  rng: () => number
): boolean {
  if (!world.discoveries.shelter || agent.lifeStage === 'child') return false;

  const isYouth = agent.lifeStage === 'youth';
  const aliveVillagers = world.agents.filter((a) => a.alive && a.villageId === village.id);
  const villageStructures = world.structures.filter((s) => s.villageId === village.id);
  const villageHouses = villageStructures.filter((s) => s.kind === 'house');
  const incompleteStructure = villageStructures.find((s) => !s.complete);

  if (incompleteStructure) {
    // Jovens/Aprendizes ajudam apenas na construção de casas dentro da aldeia
    if (isYouth && incompleteStructure.kind !== 'house') return false;
    const offsetX =
      incompleteStructure.kind === 'house' || incompleteStructure.kind === 'adventurer_guild'
        ? rng() > 0.5
          ? 54
          : -54
        : incompleteStructure.kind === 'blacksmith_forge'
          ? rng() > 0.5
            ? 48
            : -48
          : incompleteStructure.kind === 'market_stall'
            ? rng() > 0.5
              ? 42
              : -42
            : rng() > 0.5
              ? 32
              : -32;
    const offsetY =
      incompleteStructure.kind === 'house' || incompleteStructure.kind === 'adventurer_guild'
        ? 30
        : incompleteStructure.kind === 'blacksmith_forge'
          ? 26
          : 22;
    agent.action = 'building';
    agent.actionLabel = incompleteStructure.upgrading
      ? `Reformando ${incompleteStructure.name}`
      : `Construindo ${incompleteStructure.name}`;
    agent.heldItem = 'hammer';
    agent.targetId = incompleteStructure.id;
    agent.targetPos = {
      x: incompleteStructure.x + offsetX,
      y: incompleteStructure.y + offsetY,
    };
    return true;
  }

  const completedHouses = villageHouses.filter((h) => h.complete);
  const totalCapacity = villageHouses
    .filter((h) => h.complete || h.upgrading)
    .reduce((acc, h) => acc + h.capacity, 0);
  const desiredCapacity = aliveVillagers.length + 3;
  const housingDeficit = aliveVillagers.length > totalCapacity;
  const coupleNeedsHome = aliveVillagers.some((a) => Boolean(a.partnerId) && !a.homeId);

  // 1 a 2 primeiros abrigos nascem Nível 1 (Abrigo Primitivo); depois evolui e reforma para Casa de Madeira (Nível 2)
  const evolvedToTimber =
    completedHouses.length >= 2 ||
    (completedHouses.length >= 1 && village.wood >= HOUSE_WOOD_COST);

  const needNewShelterFirst =
    villageHouses.length < MAX_VILLAGE_HOUSES &&
    (villageHouses.length < 2 || housingDeficit || coupleNeedsHome);

  const targetLevel: 1 | 2 =
    completedHouses.length === 0 ? 1 : evolvedToTimber ? 2 : 1;
  const woodCost = targetLevel === 1 ? HUT_WOOD_COST : HOUSE_WOOD_COST;

  const startNewHouse = (): boolean => {
    const site = findNextHouseSite(
      village,
      world.structures,
      world.resources,
      world.map,
      rng,
      world.farmPlots
    );
    if (!site) return false;

    let actualWoodCost = woodCost;
    let initialProgress = 0;
    if (
      targetLevel === 2 &&
      hasVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.house_lv2_bonusMaterials)
    ) {
      consumeVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.house_lv2_bonusMaterials);
      actualWoodCost = Math.max(4, woodCost - 2);
      initialProgress = 14;
    }

    village.wood -= actualWoodCost;
    recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', actualWoodCost, 'build_house', {
      villageId: village.id,
      entityId: agent.id,
      time: world.time,
    });
    clearNaturalObstaclesInFootprint(world, site.x, site.y, 'house', village);
    const houseNum = village.nextHouseNumber++;
    const style = pickHouseStyle(houseNum - 1);
    const newHouse: Structure = {
      id: `str_${world.nextId++}`,
      kind: 'house',
      name:
        targetLevel === 1
          ? `Abrigo Primitivo ${houseNum}`
          : `Casa de Madeira ${houseNum}`,
      villageId: village.id,
      x: site.x,
      y: site.y,
      buildProgress: initialProgress,
      complete: false,
      level: targetLevel,
      targetLevel,
      upgrading: false,
      capacity: targetLevel === 1 ? HUT_CAPACITY : HOUSE_CAPACITY,
      roofColor: style.roofColor,
      woodTone: style.woodTone,
      variant: houseNum % 3,
    };
    world.structures.push(newHouse);

    agent.action = 'building';
    agent.actionLabel = `Construindo ${newHouse.name}`;
    agent.heldItem = 'hammer';
    agent.targetId = newHouse.id;
    agent.targetPos = { x: newHouse.x - 54, y: newHouse.y + 30 };
    return true;
  };

  // Prioridade #2: Déficit real de moradia, casal sem casa ou mínimo de 2 moradias têm prioridade absoluta
  if (needNewShelterFirst && village.wood >= woodCost && startNewHouse()) {
    return true;
  }

  // Jovens/Aprendizes limitam-se à construção de casas na vila (não iniciam obras cívicas/militares)
  if (isYouth) {
    return false;
  }

  // Caso ainda só exista 1 abrigo e falte madeira para o 2º, ou não haja lote livre, permite reforma Nv.1->Nv.2 se elegível
  const upgradeCandidate =
    completedHouses.length >= 1
      ? completedHouses.find((h) => h.level === 1)
      : undefined;
  const hasWaterWell = villageStructures.some((s) => s.kind === 'water_well');
  const hasMarketStall = villageStructures.some((s) => s.kind === 'market_stall');
  const existingForge = villageStructures.find((s) => s.kind === 'blacksmith_forge');
  const existingGuild = villageStructures.find((s) => s.kind === 'adventurer_guild');

  const startUpgradeToWood = (): boolean => {
    if (!upgradeCandidate || village.wood < UPGRADE_WOOD_COST) return false;
    let cost = UPGRADE_WOOD_COST;
    let initialProgress = 6;
    if (hasVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.house_lv2_bonusMaterials)) {
      consumeVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.house_lv2_bonusMaterials);
      cost = Math.max(4, cost - 2);
      initialProgress = 18;
    }
    village.wood -= cost;
    recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', cost, 'upgrade_house_lv2', {
      villageId: village.id,
      entityId: agent.id,
      time: world.time,
    });
    upgradeCandidate.upgrading = true;
    upgradeCandidate.complete = false;
    upgradeCandidate.targetLevel = 2;
    upgradeCandidate.buildProgress = initialProgress;

    for (const res of world.agents) {
      if ((res.homeId === upgradeCandidate.id || res.targetId === upgradeCandidate.id) && res.isInsideHouse) {
        exitHouseIfInside(world, res);
      }
    }

    agent.action = 'building';
    agent.actionLabel = `Reformando ${upgradeCandidate.name}`;
    agent.heldItem = 'hammer';
    agent.targetId = upgradeCandidate.id;
    agent.targetPos = { x: upgradeCandidate.x - 54, y: upgradeCandidate.y + 30 };
    return true;
  };

  const startWaterWell = (): boolean => {
    if (
      housingDeficit ||
      coupleNeedsHome ||
      completedHouses.length < 1 ||
      hasWaterWell ||
      village.wood < WELL_WOOD_COST
    ) {
      return false;
    }
    const wellSite = findWaterWellSite(
      village,
      world.structures,
      world.resources,
      world.map,
      rng,
      world.farmPlots
    );
    if (!wellSite) return false;
    let cost = WELL_WOOD_COST;
    let initialProgress = 0;
    if (hasVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.well_bonusMaterials)) {
      consumeVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.well_bonusMaterials);
      cost = Math.max(5, cost - 2);
      initialProgress = 16;
    }
    village.wood -= cost;
    recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', cost, 'build_water_well', {
      villageId: village.id,
      entityId: agent.id,
      time: world.time,
    });
    clearNaturalObstaclesInFootprint(world, wellSite.x, wellSite.y, 'water_well', village);
    const newWell: Structure = {
      id: `str_${world.nextId++}`,
      kind: 'water_well',
      name: 'Poço da Aldeia',
      villageId: village.id,
      x: wellSite.x,
      y: wellSite.y,
      buildProgress: initialProgress,
      complete: false,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 0,
      roofColor: '#9C8A74',
      woodTone: '#8C623D',
      variant: 0,
    };
    world.structures.push(newWell);
    agent.action = 'building';
    agent.actionLabel = `Construindo ${newWell.name}`;
    agent.heldItem = 'hammer';
    agent.targetId = newWell.id;
    agent.targetPos = { x: newWell.x - 32, y: newWell.y + 22 };
    return true;
  };

  const startMarketStall = (): boolean => {
    if (
      housingDeficit ||
      coupleNeedsHome ||
      !world.discoveries.tools ||
      completedHouses.length < MARKET_MIN_COMPLETED_HOUSES ||
      aliveVillagers.length < MARKET_MIN_POPULATION ||
      hasMarketStall ||
      village.wood < MARKET_WOOD_COST
    ) {
      return false;
    }
    const marketSite = findMarketStallSite(
      village,
      world.structures,
      world.resources,
      world.map,
      rng,
      world.farmPlots
    );
    if (!marketSite) return false;
    let cost = MARKET_WOOD_COST;
    let initialProgress = 0;
    if (hasVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.stall_bonusMaterials)) {
      consumeVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.stall_bonusMaterials);
      cost = Math.max(8, cost - 3);
      initialProgress = 16;
    }
    village.wood -= cost;
    recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', cost, 'build_market_stall', {
      villageId: village.id,
      entityId: agent.id,
      time: world.time,
    });
    clearNaturalObstaclesInFootprint(world, marketSite.x, marketSite.y, 'market_stall', village);
    const newStall: Structure = {
      id: `str_${world.nextId++}`,
      kind: 'market_stall',
      name: 'Barraquinha do Mercador',
      villageId: village.id,
      x: marketSite.x,
      y: marketSite.y,
      buildProgress: initialProgress,
      complete: false,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 0,
      roofColor: '#B85D3B',
      woodTone: '#8E623C',
      variant: 0,
      stallCoins: 0,
      stallFood: 0,
      stallPelts: 0,
      stallGearStock: 0,
      stallSpecialItem: null,
      stallCraftedItems: [],
    };
    world.structures.push(newStall);
    agent.action = 'building';
    agent.actionLabel = `Construindo ${newStall.name}`;
    agent.heldItem = 'hammer';
    agent.targetId = newStall.id;
    agent.targetPos = { x: newStall.x - 42, y: newStall.y + 24 };
    return true;
  };

  const canBuildForgeLv1 = Boolean(
    !housingDeficit &&
      !coupleNeedsHome &&
      world.discoveries.tools &&
      completedHouses.length >= 2 &&
      aliveVillagers.length >= FORGE_LV1_MIN_POPULATION &&
      !existingForge &&
      village.wood >= FORGE_LV1_WOOD_COST &&
      hasVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.blacksmith_forge_lv1.materials)
  );

  const startBlacksmithForge = (): boolean => {
    if (!canBuildForgeLv1) return false;
    const forgeSite = findBlacksmithForgeSite(
      village,
      world.structures,
      world.resources,
      world.map,
      rng,
      world.farmPlots
    );
    if (!forgeSite) return false;
    village.wood -= FORGE_LV1_WOOD_COST;
    recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', FORGE_LV1_WOOD_COST, 'build_forge_lv1', {
      villageId: village.id,
      entityId: agent.id,
      time: world.time,
    });
    consumeVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.blacksmith_forge_lv1.materials);
    clearNaturalObstaclesInFootprint(world, forgeSite.x, forgeSite.y, 'blacksmith_forge', village);
    const newForge: Structure = {
      id: `str_${world.nextId++}`,
      kind: 'blacksmith_forge',
      name: 'Forja da Aldeia',
      villageId: village.id,
      x: forgeSite.x,
      y: forgeSite.y,
      buildProgress: 0,
      complete: false,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 0,
      roofColor: '#6C594B',
      woodTone: '#7B5436',
      variant: 0,
      forgeWorkProgress: 0,
    };
    world.structures.push(newForge);
    agent.action = 'building';
    agent.actionLabel = `Construindo ${newForge.name}`;
    agent.heldItem = 'hammer';
    agent.targetId = newForge.id;
    agent.targetPos = { x: newForge.x - 48, y: newForge.y + 26 };
    return true;
  };

  const canUpgradeForgeLv2 = Boolean(
    !housingDeficit &&
      !coupleNeedsHome &&
      existingForge &&
      existingForge.complete &&
      !existingForge.upgrading &&
      existingForge.level === 1 &&
      aliveVillagers.length >= FORGE_LV2_MIN_POPULATION &&
      village.wood >= FORGE_LV2_WOOD_COST &&
      hasVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.blacksmith_forge_lv2.materials)
  );

  const startUpgradeForgeLv2 = (): boolean => {
    if (!canUpgradeForgeLv2 || !existingForge) return false;
    village.wood -= FORGE_LV2_WOOD_COST;
    recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', FORGE_LV2_WOOD_COST, 'upgrade_forge_lv2', {
      villageId: village.id,
      entityId: agent.id,
      time: world.time,
    });
    consumeVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.blacksmith_forge_lv2.materials);
    existingForge.upgrading = true;
    existingForge.complete = false;
    existingForge.targetLevel = 2;
    existingForge.buildProgress = 6;
    agent.action = 'building';
    agent.actionLabel = `Reformando ${existingForge.name}`;
    agent.heldItem = 'hammer';
    agent.targetId = existingForge.id;
    agent.targetPos = { x: existingForge.x - 48, y: existingForge.y + 26 };
    return true;
  };

  const canBuildGuildLv1 = Boolean(
    !housingDeficit &&
      !coupleNeedsHome &&
      world.discoveries.tools &&
      completedHouses.length >= 2 &&
      aliveVillagers.length >= GUILD_LV1_MIN_POPULATION &&
      !existingGuild &&
      village.wood >= GUILD_LV1_WOOD_COST &&
      hasVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.adventurer_guild_lv1.materials)
  );

  const startAdventurerGuild = (): boolean => {
    if (!canBuildGuildLv1) return false;
    const guildSite = findAdventurerGuildSite(
      village,
      world.structures,
      world.resources,
      world.map,
      rng,
      world.farmPlots
    );
    if (!guildSite) return false;
    village.wood -= GUILD_LV1_WOOD_COST;
    recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', GUILD_LV1_WOOD_COST, 'build_guild_lv1', {
      villageId: village.id,
      entityId: agent.id,
      time: world.time,
    });
    consumeVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.adventurer_guild_lv1.materials);
    clearNaturalObstaclesInFootprint(world, guildSite.x, guildSite.y, 'adventurer_guild', village);
    const newGuild: Structure = {
      id: `str_${world.nextId++}`,
      kind: 'adventurer_guild',
      name: 'Guilda dos Aventureiros',
      villageId: village.id,
      x: guildSite.x,
      y: guildSite.y,
      buildProgress: 0,
      complete: false,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 0,
      roofColor: '#4E5D7A',
      woodTone: '#7B5436',
      variant: 0,
      guildVault: [],
      guildVaultRelics: [],
      lastQuestRefreshDay: world.time.totalDays,
    };
    world.structures.push(newGuild);
    agent.action = 'building';
    agent.actionLabel = `Construindo ${newGuild.name}`;
    agent.heldItem = 'hammer';
    agent.targetId = newGuild.id;
    agent.targetPos = { x: newGuild.x - 54, y: newGuild.y + 30 };
    return true;
  };

  const canUpgradeGuildLv2 = Boolean(
    !housingDeficit &&
      !coupleNeedsHome &&
      existingGuild &&
      existingGuild.complete &&
      !existingGuild.upgrading &&
      existingGuild.level === 1 &&
      aliveVillagers.length >= GUILD_LV2_MIN_POPULATION &&
      village.wood >= GUILD_LV2_WOOD_COST &&
      hasVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.adventurer_guild_lv2.materials)
  );

  const startUpgradeGuildLv2 = (): boolean => {
    if (!canUpgradeGuildLv2 || !existingGuild) return false;
    village.wood -= GUILD_LV2_WOOD_COST;
    recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', GUILD_LV2_WOOD_COST, 'upgrade_guild_lv2', {
      villageId: village.id,
      entityId: agent.id,
      time: world.time,
    });
    consumeVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.adventurer_guild_lv2.materials);
    existingGuild.upgrading = true;
    existingGuild.complete = false;
    existingGuild.targetLevel = 2;
    existingGuild.buildProgress = 6;
    agent.action = 'building';
    agent.actionLabel = `Reformando ${existingGuild.name}`;
    agent.heldItem = 'hammer';
    agent.targetId = existingGuild.id;
    agent.targetPos = { x: existingGuild.x - 54, y: existingGuild.y + 30 };
    return true;
  };

  // Prioridade #3: Ordem dinâmica determinística pós-abrigo entre Reforma Nv.1->Nv.2, Poço, Barraquinha, Forja e Guilda
  const clanLeader = agent.clanId
    ? (() => {
        const clan = (world.clans ?? []).find((c) => c.id === agent.clanId);
        return clan ? world.agents.find((a) => a.id === clan.leaderId && a.alive) : undefined;
      })()
    : undefined;
  const activeProfile = clanLeader?.personality ?? agent.personality;
  const seedPhase = Math.abs((world.seed + village.nextHouseNumber * 17) | 0);
  const economyFocus = world.macroDirector?.activeDirective?.economyFocus;
  const focusGoal = world.macroDirector?.activeDirective?.focusGoal;

  const hasAnyHerbalistHut = world.structures.some(
    (s) => s.villageId === village.id && s.kind === 'herbalist_hut'
  );
  const canBuildHerbalistHut = Boolean(
    !housingDeficit &&
      !coupleNeedsHome &&
      completedHouses.length >= 2 &&
      aliveVillagers.length >= HERBALIST_HUT_MIN_POP &&
      (!world.discoveries.tools ||
        completedHouses.length < MARKET_MIN_COMPLETED_HOUSES ||
        aliveVillagers.length < MARKET_MIN_POPULATION ||
        hasMarketStall) &&
      !hasAnyHerbalistHut &&
      village.wood >= HERBALIST_HUT_WOOD_COST
  );
  const startHerbalistHut = (): boolean => {
    if (!canBuildHerbalistHut) return false;
    const hut = startHerbalistHutConstruction(world, village, rng);
    if (!hut) return false;
    agent.action = 'building';
    agent.actionLabel = `Construindo ${hut.name}`;
    agent.heldItem = 'hammer';
    agent.targetId = hut.id;
    agent.targetPos = { x: hut.x - 44, y: hut.y + 24 };
    return true;
  };

  const existingWatchtowerCount = world.structures.filter(
    (s) => s.villageId === village.id && s.kind === 'watchtower_wood'
  ).length;
  const aliveAdultsCount = aliveVillagers.filter(
    (a) => a.lifeStage !== 'child' && a.lifeStage !== 'youth'
  ).length;
  const requiredAdultsForTower = existingWatchtowerCount === 0 ? 4 : 8;
  const canBuildWatchtower = Boolean(
    !housingDeficit &&
      !coupleNeedsHome &&
      hasMarketStall &&
      completedHouses.length >= 2 &&
      aliveVillagers.length >= WATCHTOWER_MIN_POP &&
      aliveAdultsCount >= requiredAdultsForTower &&
      existingWatchtowerCount < MAX_VILLAGE_WATCHTOWERS &&
      village.wood >= WATCHTOWER_WOOD_COST
  );
  const startWatchtower = (): boolean => {
    if (!canBuildWatchtower) return false;
    const tower = startWatchtowerConstruction(world, village, rng);
    if (!tower) return false;
    agent.action = 'building';
    agent.actionLabel = `Construindo ${tower.name}`;
    agent.heldItem = 'hammer';
    agent.targetId = tower.id;
    agent.targetPos = { x: tower.x - 36, y: tower.y + 24 };
    return true;
  };

  const existingShrine = getVillageFaithShrine(world, village.id, false);
  const canBuildFaithShrine = Boolean(
    !housingDeficit &&
      !coupleNeedsHome &&
      hasWaterWell &&
      hasMarketStall &&
      world.time.season !== 'Inverno' &&
      village.food >= Math.max(24, aliveVillagers.length * 3) &&
      aliveVillagers.length >= FAITH_SHRINE_MIN_POPULATION &&
      completedHouses.length >= FAITH_SHRINE_MIN_HOUSES &&
      hasVillageDiscoveredLostGod(village, world) &&
      !existingShrine &&
      village.wood >= FAITH_SHRINE_WOOD_COST
  );
  const startFaithShrine = (): boolean => {
    if (!canBuildFaithShrine) return false;
    const shrine = startFaithShrineConstruction(world, village, rng);
    if (!shrine) return false;
    agent.action = 'building';
    agent.actionLabel = `Construindo ${shrine.name}`;
    agent.heldItem = 'hammer';
    agent.targetId = shrine.id;
    agent.targetPos = { x: shrine.x - 36, y: shrine.y + 24 };
    return true;
  };

  const postShelterOptions: Array<{
    kind:
      | 'upgrade'
      | 'well'
      | 'market'
      | 'forge_lv1'
      | 'forge_lv2'
      | 'guild_lv1'
      | 'guild_lv2'
      | 'herbalist_hut'
      | 'watchtower'
      | 'faith_shrine';
    eligible: boolean;
    score: number;
    run: () => boolean;
  }> = [
    {
      kind: 'upgrade',
      eligible: Boolean(upgradeCandidate && village.wood >= UPGRADE_WOOD_COST && (!needNewShelterFirst || completedHouses.length >= 2)),
      score:
        (activeProfile === 'Ambicioso' || activeProfile === 'Cauteloso' ? 24 : 18) +
        ((seedPhase + 3) % 9),
      run: startUpgradeToWood,
    },
    {
      kind: 'well',
      eligible:
        !housingDeficit &&
        !coupleNeedsHome &&
        completedHouses.length >= 1 &&
        !hasWaterWell &&
        village.wood >= WELL_WOOD_COST,
      score:
        (activeProfile === 'Pacífico' || activeProfile === 'Cauteloso' ? 26 : 18) +
        ((seedPhase + 5) % 9),
      run: startWaterWell,
    },
    {
      kind: 'market',
      eligible:
        !housingDeficit &&
        !coupleNeedsHome &&
        world.discoveries.tools &&
        completedHouses.length >= MARKET_MIN_COMPLETED_HOUSES &&
        aliveVillagers.length >= MARKET_MIN_POPULATION &&
        !hasMarketStall &&
        village.wood >= MARKET_WOOD_COST,
      score:
        (activeProfile === 'Sociável' || activeProfile === 'Ambicioso' || activeProfile === 'Curioso' ? 28 : 17) +
        ((seedPhase + 7) % 9),
      run: startMarketStall,
    },
    {
      kind: 'forge_lv1',
      eligible: canBuildForgeLv1,
      score:
        (economyFocus === 'forge' ? 34 : 25) +
        (activeProfile === 'Ambicioso' || activeProfile === 'Corajoso' ? 6 : 0) +
        ((seedPhase + 2) % 7),
      run: startBlacksmithForge,
    },
    {
      kind: 'forge_lv2',
      eligible: canUpgradeForgeLv2,
      score:
        (economyFocus === 'forge' ? 32 : 22) +
        (activeProfile === 'Ambicioso' || activeProfile === 'Curioso' ? 6 : 0) +
        ((seedPhase + 4) % 7),
      run: startUpgradeForgeLv2,
    },
    {
      kind: 'guild_lv1',
      eligible: canBuildGuildLv1,
      score:
        (focusGoal === 'expedition' ? 32 : 24) +
        (activeProfile === 'Corajoso' || activeProfile === 'Ambicioso' ? 6 : 0) +
        ((seedPhase + 1) % 7),
      run: startAdventurerGuild,
    },
    {
      kind: 'guild_lv2',
      eligible: canUpgradeGuildLv2,
      score:
        (focusGoal === 'expedition' ? 30 : 21) +
        (activeProfile === 'Corajoso' || activeProfile === 'Curioso' ? 6 : 0) +
        ((seedPhase + 6) % 7),
      run: startUpgradeGuildLv2,
    },
    {
      kind: 'herbalist_hut',
      eligible: canBuildHerbalistHut,
      score:
        (activeProfile === 'Pacífico' || activeProfile === 'Cauteloso' ? 26 : 21) +
        ((seedPhase + 4) % 7),
      run: startHerbalistHut,
    },
    {
      kind: 'watchtower',
      eligible: canBuildWatchtower,
      score:
        (focusGoal === 'fortify' ? 32 : 22) +
        (activeProfile === 'Cauteloso' || activeProfile === 'Corajoso' ? 5 : 0) +
        ((seedPhase + 2) % 6),
      run: startWatchtower,
    },
    {
      kind: 'faith_shrine',
      eligible: canBuildFaithShrine,
      score: 18 + ((seedPhase + 3) % 6),
      run: startFaithShrine,
    },
  ];

  postShelterOptions.sort((a, b) => b.score - a.score);
  for (const opt of postShelterOptions) {
    if (opt.eligible && opt.run()) {
      return true;
    }
  }

  const marketBlockedYet =
    world.discoveries.tools &&
    completedHouses.length >= MARKET_MIN_COMPLETED_HOUSES &&
    aliveVillagers.length >= MARKET_MIN_POPULATION &&
    !hasMarketStall;

  // Casa preventiva extra (margem futura de +3 vagas ou sobra de madeira >= 45) — sempre após Barraquinha se desbloqueada
  const needPreventiveHouse =
    !marketBlockedYet &&
    villageHouses.length < MAX_VILLAGE_HOUSES &&
    (totalCapacity < desiredCapacity ||
      (village.wood >= 45 && totalCapacity - aliveVillagers.length <= 3));

  const stoneUpgradeCandidate = completedHouses.find((h) => h.level === 2);
  const hasLevel1Pending = completedHouses.some((h) => h.level === 1);
  const canStoneUpgrade = Boolean(
    stoneUpgradeCandidate &&
      !housingDeficit &&
      !coupleNeedsHome &&
      !hasLevel1Pending &&
      hasWaterWell &&
      !marketBlockedYet &&
      completedHouses.filter((h) => h.level >= 2).length >= 2 &&
      village.wood >= HOUSE_STONE_UPGRADE_WOOD_COST
  );

  const startStoneUpgrade = (): boolean => {
    if (!canStoneUpgrade || !stoneUpgradeCandidate) return false;
    let cost = HOUSE_STONE_UPGRADE_WOOD_COST;
    let initialProgress = 6;
    if (hasVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.house_lv3_bonusMaterials)) {
      consumeVillageMaterials(village, STRUCTURE_ECONOMY_COSTS.house_lv3_bonusMaterials);
      cost = Math.max(10, cost - 3);
      initialProgress = 18;
    }
    village.wood -= cost;
    recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', cost, 'upgrade_house_lv3', {
      villageId: village.id,
      entityId: agent.id,
      time: world.time,
    });
    stoneUpgradeCandidate.upgrading = true;
    stoneUpgradeCandidate.complete = false;
    stoneUpgradeCandidate.targetLevel = 3;
    stoneUpgradeCandidate.buildProgress = initialProgress;
    for (const res of world.agents) {
      if ((res.homeId === stoneUpgradeCandidate.id || res.targetId === stoneUpgradeCandidate.id) && res.isInsideHouse) {
        exitHouseIfInside(world, res);
      }
    }
    agent.action = 'building';
    agent.actionLabel = `Reformando ${stoneUpgradeCandidate.name}`;
    agent.heldItem = 'hammer';
    agent.targetId = stoneUpgradeCandidate.id;
    agent.targetPos = { x: stoneUpgradeCandidate.x - 58, y: stoneUpgradeCandidate.y + 32 };
    return true;
  };

  const preferStoneFirst =
    activeProfile === 'Ambicioso' ||
    activeProfile === 'Cauteloso' ||
    (seedPhase % 2 === 1 && activeProfile !== 'Sociável');

  if (preferStoneFirst) {
    if (canStoneUpgrade && startStoneUpgrade()) return true;
    if (needPreventiveHouse && village.wood >= woodCost && startNewHouse()) return true;
  } else {
    if (needPreventiveHouse && village.wood >= woodCost && startNewHouse()) return true;
    if (canStoneUpgrade && startStoneUpgrade()) return true;
  }

  return false;
}

export function findSafeWildCampSpot(
  world: WorldState,
  x: number,
  y: number,
  rng: () => number
): { x: number; y: number } | null {
  const farmMinDist = getStructureFootprintRadius('farm_plot') + 36;
  const isClean = (cx: number, cy: number): boolean => {
    if (cx < 96 || cx > world.map.width - 96) return false;
    if (cy < MOUNTAIN_BAND_Y + 60 || cy > world.map.height - 96) return false;
    if (isPointInWater(cx, cy, world.map, 36)) return false;
    if (isPointOnBridge(cx, cy, world.map.bridge)) return false;
    for (let i = 0; i < world.structures.length; i++) {
      const s = world.structures[i];
      const minD = getStructureFootprintRadius(s.kind) + 36;
      if (Math.hypot(cx - s.x, cy - s.y) < minD) return false;
    }
    for (let i = 0; i < world.farmPlots.length; i++) {
      const f = world.farmPlots[i];
      if (Math.hypot(cx - f.x, cy - f.y) < farmMinDist) return false;
    }
    for (let i = 0; i < world.resources.length; i++) {
      const r = world.resources[i];
      if (r.amount <= 0) continue;
      if (r.kind === 'berry_bush' || r.kind === 'herb_patch_wild') continue;
      if (r.treeStage === 'stump' || r.treeStage === 'sapling') continue;
      const minD = getResourceFootprintRadius(r) + 22;
      if (Math.hypot(cx - r.x, cy - r.y) < minD) return false;
    }
    const decor = world.map.decor;
    for (let i = 0; i < decor.length; i++) {
      const dp = decor[i];
      const r = getDecorFootprintRadius(dp);
      if (r <= 0) continue;
      if (Math.hypot(cx - dp.x, cy - dp.y) < r + 22) return false;
    }
    for (const d of world.dungeons ?? []) {
      if (Math.hypot(cx - d.x, cy - d.y) < 125) return false;
    }
    for (const other of world.agents) {
      if (other.alive && other.activeCamp && Math.hypot(cx - other.activeCamp.x, cy - other.activeCamp.y) < 110) {
        return false;
      }
    }
    return true;
  };

  if (isClean(x, y)) return { x, y };
  for (const radius of [54, 96, 144, 196, 250]) {
    const startAngle = rng() * Math.PI * 2;
    for (let i = 0; i < 12; i++) {
      const ang = startAngle + (i / 12) * Math.PI * 2;
      const cx = x + Math.cos(ang) * radius;
      const cy = y + Math.sin(ang) * radius * 0.85;
      if (isClean(cx, cy)) return { x: cx, y: cy };
    }
  }
  return null;
}

function pitchAgentCampTent(world: WorldState, agent: Agent, rng: () => number): boolean {
  const bag = ensureAgentBag(agent);
  if (!bag.hasCampTent) return false;
  const spot = findSafeWildCampSpot(world, agent.x, agent.y, rng);
  if (!spot) return false;
  agent.x = spot.x;
  agent.y = spot.y;
  agent.vx = 0;
  agent.vy = 0;
  agent.isInsideHouse = false;
  agent.activeCamp = {
    x: spot.x,
    y: spot.y,
    pitchedDay: world.time.totalDays,
    cookedMeal: false,
  };
  agent.action = 'resting';
  agent.actionLabel = 'Acampado na barraca';
  agent.heldItem = 'none';
  agent.targetId = null;
  agent.targetPos = null;
  agent.actionTimer = 0;
  agent.thought = 'Armei minha barraca para descansar em segurança.';
  return true;
}

function performCampLongRestMeal(world: WorldState, agent: Agent): void {
  if (!agent.activeCamp || agent.activeCamp.cookedMeal) return;
  if (agent.needs.hunger < 28 && agent.needs.health > 82) return;

  if (agent.carryingFood > 0 && agent.carryingMeat) {
    const prevCF = agent.carryingFood;
    agent.carryingFood = Math.max(0, prevCF - 1);
    recordLedgerFlow('food', 'consumed', 'agent_carry', 'external', prevCF - agent.carryingFood, 'camp_meal_meat', {
      entityId: agent.id,
      villageId: agent.villageId,
      time: world.time,
    });
    if (agent.carryingFood === 0) agent.carryingMeat = false;
    agent.activeCamp.cookedMeal = true;
    agent.needs.hunger = Math.max(0, agent.needs.hunger - 60);
    agent.needs.energy = Math.min(100, agent.needs.energy + 12);
    agent.needs.health = Math.min(100, agent.needs.health + 22);
    syncAgentHpFromHealthPct(agent);
    agent.thought = 'Preparei carne assada na fogueira do acampamento.';
    pushVisualEffect(world, {
      kind: 'heal_sparkle',
      x: agent.activeCamp.x + 28,
      y: agent.activeCamp.y + 6,
      color: '#E88B38',
    });
    if (!agent.diary.some((d) => d.day === world.time.dayOfSeason && d.text.includes('acampamento'))) {
      addDiaryEntry(
        agent,
        world.time,
        'Acampou nas terras distantes e preparou carne assada na fogueira da barraca.',
        'milestone'
      );
    }
    return;
  }

  if (consumeTravelRationCharge(agent)) {
    agent.activeCamp.cookedMeal = true;
    agent.needs.hunger = Math.max(0, agent.needs.hunger - 52);
    agent.needs.energy = Math.min(100, agent.needs.energy + 10);
    agent.needs.health = Math.min(100, agent.needs.health + 12);
    syncAgentHpFromHealthPct(agent);
    agent.thought = 'Comi uma ração de viagem no abrigo da barraca.';
    return;
  }

  if (agent.carryingFood > 0) {
    const prevCF = agent.carryingFood;
    agent.carryingFood = Math.max(0, prevCF - 1);
    recordLedgerFlow('food', 'consumed', 'agent_carry', 'external', prevCF - agent.carryingFood, 'camp_meal_simple', {
      entityId: agent.id,
      villageId: agent.villageId,
      time: world.time,
    });
    agent.activeCamp.cookedMeal = true;
    agent.needs.hunger = Math.max(0, agent.needs.hunger - 45);
    agent.needs.health = Math.min(100, agent.needs.health + 8);
    syncAgentHpFromHealthPct(agent);
    agent.thought = 'Fiz uma refeição simples no acampamento.';
  }
}

function findImmediateHostileThreatNear(
  world: WorldState,
  agent: Agent,
  radius = 260
): CombatAttackerRef | null {
  let best: CombatAttackerRef | null = null;
  let bestDist = radius;

  for (const other of world.agents) {
    if (
      !other.alive ||
      other.unconscious ||
      other.isInsideHouse ||
      other.inDungeonId ||
      other.id === agent.id ||
      isNemesisHidden(other, world)
    ) {
      continue;
    }
    const isHostileGoblin =
      other.species === 'goblin' &&
      other.goblinRaidState !== 'retreating' &&
      other.action !== 'retreating';
    const isHostileBandit =
      other.species === 'bandit' &&
      (other.banditState === 'fighting' || other.banditState === 'extorting');
    const isHostileRaiderHuman =
      other.species === 'human' &&
      other.diplomaticMission?.kind === 'war_raid' &&
      other.villageId !== agent.villageId &&
      (other.diplomaticMission.targetVillageId === agent.villageId ||
        areVillagesAtWar(world, agent.villageId, other.villageId));

    if (!isHostileGoblin && !isHostileBandit && !isHostileRaiderHuman) continue;
    const d = Math.hypot(other.x - agent.x, other.y - agent.y);
    if (d <= bestDist) {
      bestDist = d;
      best = {
        kind: other.species === 'bandit' ? 'bandit' : 'goblin',
        id: other.id,
        x: other.x,
        y: other.y,
        name: other.name,
        dangerTier: 2,
      };
    }
  }

  for (const mon of world.monsters ?? []) {
    if (mon.state === 'dead' || mon.hp <= 0 || mon.dungeonId) continue;
    const isActivelyEngaging =
      mon.state === 'chasing' ||
      mon.state === 'fighting' ||
      mon.aggroTargetId === agent.id;
    const maxMonDist = isActivelyEngaging ? bestDist : Math.min(bestDist, 150);
    const d = Math.hypot(mon.x - agent.x, mon.y - agent.y);
    if (d <= maxMonDist) {
      bestDist = d;
      best = {
        kind: 'monster',
        id: mon.id,
        x: mon.x,
        y: mon.y,
        name: mon.name,
        dangerTier: mon.dangerTier,
      };
    }
  }

  for (const ani of world.animals) {
    if (ani.state !== 'fighting' || ani.health <= 0) continue;
    const d = Math.hypot(ani.x - agent.x, ani.y - agent.y);
    if (d <= Math.min(bestDist, 180)) {
      bestDist = d;
      best = {
        kind: 'animal',
        id: ani.id,
        x: ani.x,
        y: ani.y,
        name: getAnimalSpeciesStats(ani.species).label,
        dangerTier: 1,
      };
    }
  }

  return best;
}

export function chooseNextAction(world: WorldState, agent: Agent, rng: () => number): void {
  const immediateThreat =
    agent.species === 'human' ? findImmediateHostileThreatNear(world, agent) : null;
  const currentSafeHouse = agent.isInsideHouse
    ? world.structures.find(
        (s) =>
          (s.id === agent.targetId || s.id === agent.homeId) &&
          s.kind === 'house' &&
          s.complete &&
          !s.upgrading
      )
    : undefined;
  // Se já está dentro de abrigo realmente seguro (casa concluída) sob ameaça externa, mantém o abrigo
  if (currentSafeHouse && immediateThreat && agent.needs.hunger < 90) {
    agent.action = 'resting';
    agent.targetId = currentSafeHouse.id;
    agent.targetPos = null;
    agent.heldItem = 'none';
    agent.actionLabel = isNightTime(world.time.dayProgress)
      ? 'Dormindo em abrigo seguro'
      : 'Abrigo seguro';
    return;
  }

  exitHouseIfInside(world, agent);
  packAgentCampTent(agent);

  const village = getVillageById(world, agent.villageId);
  const campfire = getCampfire(world, agent.villageId);
  const marketStall = getCompletedMarketStall(world, agent.villageId);
  const campX = campfire ? campfire.x : village.centerX;
  const campY = campfire ? campfire.y : village.centerY;
  const night = isNightTime(world.time.dayProgress);
  const inWilderness = isPointInWilderness(world, agent.x, agent.y);
  const bag = ensureAgentBag(agent);

  // 1. Sobrevivência prioritária: fome (em campo: ração de viagem -> provisões -> caça/coleta local)
  if (agent.needs.hunger >= 64 || (agent.needs.hunger >= 48 && agent.carryingFood > 0)) {
    if (inWilderness) {
      if (consumeTravelRationCharge(agent)) {
        agent.action = 'eating';
        agent.actionLabel = 'Comendo ração de viagem';
        agent.heldItem = 'food';
        agent.targetId = null;
        agent.targetPos = null;
        agent.actionTimer = 2.2;
        agent.needs.energy = Math.min(100, agent.needs.energy + 6);
        return;
      }
      if (agent.carryingFood > 0) {
        agent.action = 'eating';
        agent.actionLabel = 'Comendo provisões';
        agent.heldItem = 'food';
        agent.targetId = null;
        agent.targetPos = null;
        agent.actionTimer = 2.4;
        return;
      }
      const distToHomeVillage = Math.hypot(agent.x - village.centerX, agent.y - village.centerY);
      if (
        agent.needs.hunger < 88 ||
        (distToHomeVillage > 600 && (agent.needs.hunger < 92 || village.food <= 0))
      ) {
        const isSameSideOfRiver = (tx: number, ty: number): boolean =>
          arePointsSameSideOfRiver(agent.x, agent.y, tx, ty, world.map);
        const searchRadius = distToHomeVillage > 600 ? 520 : 320;
        if (
          agent.lifeStage === 'adult' &&
          world.discoveries.tools &&
          (agent.needs.hunger < 88 || village.food <= 0)
        ) {
          const wildPrey = findNearestHuntableAnimal(world, agent.x, agent.y, searchRadius, agent);
          if (
            wildPrey &&
            isSameSideOfRiver(wildPrey.x, wildPrey.y) &&
            (wildPrey.species !== 'boar' || agent.needs.health >= 70) &&
            (wildPrey.species !== 'bear' || agent.needs.health >= 85)
          ) {
            const stats = getAnimalSpeciesStats(wildPrey.species);
            agent.action = 'hunting';
            agent.actionLabel = `Caçando ${stats.label} em campo`;
            agent.heldItem = getHunterWeapon(agent);
            agent.combatCooldown = 0;
            agent.targetId = wildPrey.id;
            agent.targetPos = { x: wildPrey.x, y: wildPrey.y };
            agent.actionTimer = 14;
            return;
          }
        }
        const wildForage = findNearestForageable(world.resources, agent.x, agent.y);
        if (
          wildForage &&
          isSameSideOfRiver(wildForage.x, wildForage.y) &&
          Math.hypot(wildForage.x - agent.x, wildForage.y - agent.y) <= searchRadius
        ) {
          const isFruitTree = wildForage.kind === 'fruit_tree';
          const keepingSameForage =
            agent.action === 'foraging' && agent.targetId === wildForage.id;
          agent.action = 'foraging';
          agent.actionLabel = 'Colhendo frutos em campo';
          agent.heldItem = 'basket';
          agent.targetId = wildForage.id;
          agent.targetPos = {
            x: wildForage.x + (agent.x < wildForage.x ? (isFruitTree ? -28 : -20) : isFruitTree ? 28 : 20),
            y: wildForage.y + (isFruitTree ? 12 : 8),
          };
          if (!keepingSameForage) {
            agent.actionTimer = 0;
          }
          return;
        }
      }
    }

    if (agent.needs.hunger >= 90 && (agent.bag?.travelRations ?? 0) > 0) {
      const bag = ensureAgentBag(agent);
      bag.travelRations = Math.max(0, (bag.travelRations ?? 0) - 1);
      agent.needs.hunger = Math.max(0, agent.needs.hunger - 35);
      agent.action = 'eating';
      agent.actionLabel = 'Comendo ração de viagem';
      agent.heldItem = 'food';
      agent.targetId = null;
      agent.targetPos = null;
      agent.actionTimer = 2.4;
      return;
    }
    if (agent.carryingFood > 0) {
      agent.action = 'eating';
      agent.actionLabel = 'Comendo provisões';
      agent.heldItem = 'food';
      agent.targetId = null;
      agent.targetPos = null;
      agent.actionTimer = 2.4;
      return;
    }
    const canBuyRation =
      Boolean(marketStall) &&
      (marketStall?.stallFood ?? 0) > 0 &&
      (agent.coins ?? 0) >= RATION_PRICE;
    if (canBuyRation && marketStall) {
      agent.action = 'eating';
      agent.actionLabel = 'Comprando ração reforçada';
      agent.heldItem = night && world.discoveries.fire ? 'torch' : 'none';
      agent.targetId = marketStall.id;
      agent.targetPos = {
        x: marketStall.x + (rng() > 0.5 ? 24 : -24),
        y: marketStall.y + 32,
      };
      agent.actionTimer = 0;
      return;
    }
    const distToHomeV = Math.hypot(agent.x - village.centerX, agent.y - village.centerY);
    const effectiveVillage =
      distToHomeV > 700
        ? world.villages
            .filter(
              (v) =>
                v.food > 0 &&
                !areVillagesAtWar(world, village.id, v.id) &&
                Math.hypot(agent.x - v.centerX, agent.y - v.centerY) <= 850
            )
            .sort(
              (a, b) =>
                Math.hypot(agent.x - a.centerX, agent.y - a.centerY) -
                Math.hypot(agent.x - b.centerX, agent.y - b.centerY)
            )[0] ?? village
        : village;
    if (effectiveVillage.food > 0) {
      const effectiveCampfire = getCampfire(world, effectiveVillage.id);
      agent.action = 'eating';
      agent.actionLabel = effectiveCampfire ? 'Indo comer na fogueira' : 'Indo comer no acampamento';
      agent.heldItem = night && world.discoveries.fire ? 'torch' : 'none';
      agent.targetId = effectiveCampfire?.id ?? null;
      agent.targetPos = pickCampfireSlot(world, effectiveVillage, effectiveCampfire, agent);
      agent.actionTimer = 0;
      return;
    }
  }

  // 2. Recolhimento noturno (bloqueado fora de abrigo seguro se houver ameaça hostil imediata próxima)
  if (night) {
    if (immediateThreat) {
      const combatDecision = evaluateCombatDecision(world, agent, immediateThreat);
      if (combatDecision.decision === 'flee') {
        agent.action = 'fleeing';
        agent.actionLabel = 'Fugindo do perigo';
        agent.targetId = immediateThreat.id;
        agent.targetPos = null;
        agent.actionTimer = 4.5;
        agent.heldItem = 'none';
        agent.thought = 'Há inimigos por perto — não posso dormir agora!';
      } else {
        agent.action = 'defending';
        agent.actionLabel = 'Defendendo a aldeia';
        agent.targetId = immediateThreat.id;
        agent.targetPos = null;
        agent.actionTimer = 0;
        agent.heldItem = getDefenseHeldItem(agent);
        agent.thought = 'Ameaça imediata próxima — impossível descansar agora!';
      }
      return;
    }

    if (inWilderness && agent.lifeStage === 'adult') {
      if (bag.hasCampTent && pitchAgentCampTent(world, agent, rng)) {
        return;
      }
      if (Math.hypot(agent.x - village.centerX, agent.y - village.centerY) > 650) {
        agent.action = 'resting';
        agent.actionLabel = 'Dormindo ao relento';
        agent.heldItem = 'none';
        agent.targetId = null;
        agent.targetPos = null;
        agent.actionTimer = 0;
        agent.thought = 'Sem barraca longe da aldeia... espero passar a noite em paz.';
        return;
      }
    }

    if (hasDeliverableBagGoods(agent)) {
      agent.action = 'delivering';
      agent.actionLabel = 'Guardando suprimentos antes de dormir';
      agent.heldItem = world.discoveries.fire
        ? 'torch'
        : agent.carryingWood >= agent.carryingFood
          ? 'wood'
          : agent.carryingMeat
            ? 'meat'
            : 'basket';
      agent.targetId = campfire?.id ?? marketStall?.id ?? null;
      agent.targetPos = pickCampfireSlot(world, village, campfire, agent);
      return;
    }

    const rest = pickRestDestination(world, agent, village, campfire, rng);
    agent.action = 'resting';
    agent.actionLabel = rest.label;
    agent.heldItem = world.discoveries.fire ? 'torch' : 'none';
    agent.targetId = rest.targetId;
    agent.targetPos = { x: rest.x, y: rest.y };
    agent.actionTimer = 0;
    return;
  }

  // 3. Descanso diurno (bloqueado fora de abrigo seguro se houver ameaça hostil imediata próxima)
  if (agent.needs.energy <= getDayRestEnergyThreshold(agent)) {
    if (immediateThreat) {
      const combatDecision = evaluateCombatDecision(world, agent, immediateThreat);
      if (combatDecision.decision === 'flee') {
        agent.action = 'fleeing';
        agent.actionLabel = 'Fugindo do perigo';
        agent.targetId = immediateThreat.id;
        agent.targetPos = null;
        agent.actionTimer = 4.5;
        agent.heldItem = 'none';
        agent.thought = 'Perigo por perto — fugindo antes de descansar!';
      } else {
        agent.action = 'defending';
        agent.actionLabel = 'Defendendo a aldeia';
        agent.targetId = immediateThreat.id;
        agent.targetPos = null;
        agent.actionTimer = 0;
        agent.heldItem = getDefenseHeldItem(agent);
        agent.thought = 'Não posso descansar com inimigos por perto!';
      }
      return;
    }
    if (inWilderness && agent.lifeStage === 'adult' && bag.hasCampTent && pitchAgentCampTent(world, agent, rng)) {
      return;
    }
    const rest = pickRestDestination(world, agent, village, campfire, rng);
    agent.action = 'resting';
    agent.actionLabel = rest.label;
    agent.heldItem = 'none';
    agent.targetId = rest.targetId;
    agent.targetPos = { x: rest.x, y: rest.y };
    agent.actionTimer = 0;
    return;
  }

  // 4. Entregar recursos coletados ou retornar quando a bolsa encher
  const bagFullReturn = isAgentBagFull(agent) && hasDeliverableBagGoods(agent);
  const bagMatsTotal = getBagMaterialsTotal(agent);
  const localDeliveryReady =
    !inWilderness &&
    (agent.carryingFood >= 3 ||
      agent.carryingWood >= 3 ||
      (agent.carryingPelts ?? 0) >= 2 ||
      bagMatsTotal >= 3 ||
      bag.dungeonLoot > 0 ||
      bag.spareRelic !== null ||
      bag.spareCraftedItem !== null);

  if (bagFullReturn || localDeliveryReady) {
    const carryingWoodMostly = agent.carryingWood >= agent.carryingFood;
    agent.action = 'delivering';
    agent.actionLabel = bagFullReturn
      ? 'Retornando com a bolsa cheia'
      : bagMatsTotal >= 3
        ? 'Levando minérios para a aldeia'
        : carryingWoodMostly
          ? 'Levando madeira para a clareira'
          : agent.carryingMeat
            ? 'Levando carne e peles para a aldeia'
            : bag.dungeonLoot > 0 || bag.spareRelic || bag.spareCraftedItem
              ? 'Levando tesouros para a barraquinha'
              : 'Levando alimento para a clareira';
    agent.heldItem = carryingWoodMostly
      ? 'wood'
      : agent.carryingMeat
        ? 'meat'
        : 'basket';
    agent.targetId = campfire?.id ?? marketStall?.id ?? null;
    agent.targetPos = pickCampfireSlot(world, village, campfire, agent);
    return;
  }

  // 4b. Saquinho físico de loot próximo no chão (<= 145px) — coleta rápida respeitando espaço na bolsa
  if (agent.lifeStage !== 'child' && (world.lootPouches?.length ?? 0) > 0) {
    const nearestPouch = findNearbyCollectibleLootPouch(world, agent, EN_ROUTE_LOOT_RADIUS);
    if (nearestPouch) {
      agent.action = 'looting';
      agent.actionLabel = nearestPouch.isHighRarity
        ? 'Recolhendo saque lendário'
        : 'Recolhendo saque';
      agent.heldItem = 'none';
      agent.targetId = nearestPouch.id;
      agent.targetPos = { x: nearestPouch.x, y: nearestPouch.y };
      agent.actionTimer = 10;
      return;
    }
  }

  // 5. Utility AI dirigida por Personalidade Base + Traços + Profissão + Necessidade da Vila
  let intent = pickUtilityIntent(agent, world, rng);

  if (intent === 'building') {
    if (tryAssignBuilding(world, agent, village, rng)) {
      return;
    }
    intent = pickUtilityIntent(agent, world, rng, { excludeBuilding: true });
  }

  if (intent === 'forging') {
    const forge = getCompletedBlacksmithForge(world, village.id);
    if (forge) {
      agent.action = 'forging';
      agent.actionLabel = forge.level >= 2 ? 'Forjando na Forja Rúnica' : 'Forjando na Forja';
      agent.heldItem = 'hammer';
      agent.targetId = forge.id;
      agent.targetPos = {
        x: forge.x + (rng() > 0.5 ? -30 : 30),
        y: forge.y + 24,
      };
      agent.actionTimer = 4.6 + rng() * 1.4;
      return;
    }
  }

  if (intent === 'mining' && agent.lifeStage !== 'child') {
    const forge = getCompletedBlacksmithForge(world, village.id);
    const wantArcane = Boolean(forge && (village.materials?.arcaneCrystal ?? 0) < 4);
    const preferredKind = wantArcane ? 'ore_vein_arcane' : 'ore_vein_iron';
    const fallbackKind = wantArcane ? 'ore_vein_iron' : 'ore_vein_arcane';
    const dangerFilterWorld = isCombatProfileForRisk(agent) ? null : world;
    const vein =
      findNearestResource(world.resources, preferredKind, agent.x, agent.y, dangerFilterWorld) ??
      findNearestResource(world.resources, fallbackKind, agent.x, agent.y, dangerFilterWorld);
    const veinDist = vein ? Math.hypot(vein.x - agent.x, vein.y - agent.y) : Infinity;
    const tooHungryForFarMine =
      veinDist > 1400 && agent.carryingFood <= 0 && agent.needs.hunger >= 35;
    if (vein && !tooHungryForFarMine) {
      agent.action = 'mining';
      agent.actionLabel =
        vein.kind === 'ore_vein_arcane' ? 'Extraindo cristal arcano' : 'Minerando veio de ferro';
      agent.heldItem = 'hammer';
      agent.targetId = vein.id;
      agent.targetPos = {
        x: vein.x + (agent.x < vein.x ? -24 : 24),
        y: vein.y + 10,
      };
      agent.actionTimer = 0;
      return;
    }
  }

  if (intent === 'trading') {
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
    const preferCaravan =
      Boolean(parkedCaravan) &&
      (agent.profession !== 'Mercador' ||
        !marketStall ||
        parkedCaravan!.lastTradeDay !== world.time.totalDays ||
        rng() < 0.45);
    if (parkedCaravan && preferCaravan) {
      agent.action = 'trading';
      agent.actionLabel = 'Negociando com a Caravana';
      agent.heldItem = getDefaultProfessionTool(agent.profession, agent);
      agent.targetId = 'caravan';
      agent.targetPos = {
        x: parkedCaravan.x + 38 + (rng() - 0.5) * 20,
        y: parkedCaravan.y + 18 + (rng() - 0.5) * 12,
      };
      agent.actionTimer = 4.2 + rng() * 2.4;
      return;
    }
    if (marketStall) {
      agent.action = 'trading';
      agent.actionLabel = 'Atendendo na barraquinha';
      agent.heldItem = getDefaultProfessionTool(agent.profession, agent);
      agent.targetId = marketStall.id;
      agent.targetPos = {
        x: marketStall.x + (rng() > 0.5 ? -22 : 22),
        y: marketStall.y + 26,
      };
      agent.actionTimer = 5.5 + rng() * 3.5;
      return;
    }
  }

  if (intent === 'healing') {
    const patient = findHealingPatient(agent, world);
    if (patient) {
      agent.action = 'healing';
      agent.actionLabel = `Cuidando de ${patient.name}`;
      agent.heldItem = 'staff';
      agent.targetId = patient.id;
      agent.targetPos = { x: patient.x, y: patient.y };
      agent.actionTimer = 0;
      return;
    }
  }

  if (intent === 'herbalism') {
    const hut = getCompletedHerbalistHut(world, village.id);
    if (
      hut &&
      ((hut.medicineStock ?? 0) < MAX_HERBALIST_MEDICINE ||
        (hut.potionStock ?? 0) < MAX_HERBALIST_POTIONS)
    ) {
      if ((agent.carryingHerbs ?? 0) > 0 || (hut.herbStock ?? 0) >= 2) {
        agent.action = 'herbalism';
        agent.actionLabel = 'Preparando remédios na Botica';
        agent.heldItem = 'basket';
        agent.targetId = hut.id;
        agent.targetPos = { x: hut.x + (rng() > 0.5 ? -26 : 26), y: hut.y + 22 };
        agent.actionTimer = 0;
        return;
      }
      const patch = findNearestWildHerbPatch(
        world,
        agent.x,
        agent.y,
        1150,
        !isCombatProfileForRisk(agent)
      );
      if (patch) {
        agent.action = 'herbalism';
        agent.actionLabel = 'Colhendo ervas medicinais';
        agent.heldItem = 'basket';
        agent.targetId = patch.id;
        agent.targetPos = { x: patch.x + (agent.x < patch.x ? -16 : 16), y: patch.y + 6 };
        agent.actionTimer = 0;
        return;
      }
    }
  }

  if (intent === 'visiting_memorial') {
    const stone = findMemorialToVisit(world, village.id, agent);
    if (stone) {
      agent.action = 'visiting_memorial';
      agent.actionLabel = 'Homenageando no memorial';
      agent.heldItem = 'none';
      agent.targetId = stone.id;
      agent.targetPos = { x: stone.x + (agent.x < stone.x ? -20 : 20), y: stone.y + 14 };
      agent.actionTimer = 3.5;
      return;
    }
  }

  // Oração e peregrinação segura às Estátuas do Deus Perdido (somente após descoberta pela vila)
  if (
    agent.lifeStage !== 'child' &&
    hasVillageDiscoveredLostGod(village, world) &&
    ((world.pendingPrayers ?? []).some((p) => p.agentId === agent.id) ||
      ((isSacredProphet(agent) || agent.acquiredTraits.includes('Devoto')) &&
        intent === 'socializing' &&
        rng() < 0.35) ||
      (intent === 'wandering' && rng() < (isSacredProphet(agent) ? 0.28 : 0.08)))
  ) {
    const safeStatue = findNearestSafeStatueForAgent(agent, world, village);
    const hasDesecratedToPurify =
      isSacredProphet(agent) &&
      Boolean(
        safeStatue?.desecratedByVillageId &&
          safeStatue.desecratedByVillageId !== village.id &&
          safeStatue.discoveredByVillageIds.includes(village.id)
      );
    const villageShrine = getVillageFaithShrine(world, village.id, true);
    if (villageShrine && !hasDesecratedToPurify && (!safeStatue || !isSacredProphet(agent) || rng() < 0.65)) {
      agent.action = 'praying';
      agent.actionLabel = `Rezando no ${villageShrine.name}`;
      agent.heldItem = 'none';
      agent.targetId = villageShrine.id;
      agent.targetPos = {
        x: villageShrine.x + (agent.x < villageShrine.x ? -26 : 26),
        y: villageShrine.y + 22,
      };
      agent.actionTimer = 3.8;
      return;
    }
    if (safeStatue) {
      agent.action = 'praying';
      agent.actionLabel = `Peregrinando até ${safeStatue.name}`;
      agent.heldItem = 'none';
      agent.targetId = safeStatue.id;
      agent.targetPos = {
        x: safeStatue.x + (agent.x < safeStatue.x ? -28 : 28),
        y: safeStatue.y + 18,
      };
      agent.actionTimer = 4.2;
      return;
    }
    if ((world.pendingPrayers ?? []).some((p) => p.agentId === agent.id) || isSacredProphet(agent)) {
      agent.action = 'praying';
      agent.actionLabel = campfire ? 'Rezando junto à fogueira' : 'Rezando na aldeia';
      agent.heldItem = 'none';
      agent.targetId = campfire?.id ?? null;
      agent.targetPos = pickCampfireSlot(world, village, campfire, agent);
      agent.actionTimer = 3.8;
      return;
    }
  }

  if (intent === 'farming' && world.discoveries.agriculture) {
    const plot = findFarmPlotNeedingCare(world, village.id);
    if (plot) {
      agent.action = 'farming';
      agent.actionLabel =
        plot.stage === 'ripe'
          ? 'Colhendo da horta'
          : plot.stage === 'empty'
            ? 'Plantando sementes'
            : 'Cuidando da horta';
      agent.heldItem = 'hoe';
      agent.targetId = plot.id;
      agent.targetPos = {
        x: plot.x + (rng() - 0.5) * 20,
        y: plot.y + 12,
      };
      agent.actionTimer = 0;
      return;
    }
  }

  if (intent === 'fishing' && world.discoveries.tools) {
    const spot = findNearestFishingSpot(agent.x, agent.y, world.map);
    if (spot) {
      agent.action = 'fishing';
      agent.actionLabel = 'Pescando na margem';
      agent.heldItem = 'fishing_rod';
      agent.targetId = null;
      agent.targetPos = spot.standPos;
      agent.facing = spot.waterPos.x >= spot.standPos.x ? 1 : -1;
      agent.actionTimer = 0;
      return;
    }
  }

  if (intent === 'hunting' && world.discoveries.tools) {
    const prey = findNearestHuntableAnimal(world, agent.x, agent.y, 980, agent);
    if (prey) {
      const stats = getAnimalSpeciesStats(prey.species);
      agent.action = 'hunting';
      agent.actionLabel = `Caçando ${stats.label}`;
      agent.heldItem = getHunterWeapon(agent);
      agent.combatCooldown = 0;
      agent.targetId = prey.id;
      agent.targetPos = { x: prey.x, y: prey.y };
      agent.actionTimer = 18;
      return;
    }
  }

  if (intent === 'exploring' && agent.lifeStage === 'adult') {
    // Antes de partir da aldeia, tenta abastecer a bolsa na Barraquinha (barraca + ração de viagem)
    if (!inWilderness && marketStall) {
      tryBuyExpeditionSupplies(agent, marketStall, world, (t, msg, tgt) =>
        pushWorldEvent(world, t, msg, tgt)
      );
    }

    // v0.40.7: Agrupamento espontâneo leve de 2–3 novatos de nível parecido (±1) rumo ao mesmo campo de Slimes/alvo T1
    let expTarget = null as ReturnType<typeof pickExplorationTarget>;
    if ((agent.level ?? 1) <= 2 && !inWilderness) {
      const peersExploring = world.agents.filter(
        (other) =>
          other.alive &&
          other.id !== agent.id &&
          other.species === 'human' &&
          other.villageId === agent.villageId &&
          other.action === 'exploring' &&
          other.targetPos &&
          Math.abs((other.level ?? 1) - (agent.level ?? 1)) <= 1
      );
      if (peersExploring.length >= 1 && peersExploring.length < 3) {
        const leaderPeer = peersExploring[0];
        const peerMonster = leaderPeer.targetId
          ? (world.monsters ?? []).find(
              (m) =>
                m.id === leaderPeer.targetId &&
                m.state !== 'dead' &&
                m.hp > 0 &&
                m.dangerTier <= 1
            )
          : undefined;
        if (peerMonster && leaderPeer.targetPos) {
          expTarget = {
            kind: 'monster',
            x: peerMonster.x,
            y: peerMonster.y,
            targetId: peerMonster.id,
          };
        } else if (leaderPeer.targetPos) {
          const ownField = world.slimeFields?.[agent.villageId];
          if (
            ownField &&
            Math.hypot(leaderPeer.targetPos.x - ownField.centerX, leaderPeer.targetPos.y - ownField.centerY) <= 460
          ) {
            expTarget = {
              kind: 'scout',
              x: leaderPeer.targetPos.x,
              y: leaderPeer.targetPos.y,
            };
          }
        }
      }
    }

    if (!expTarget) {
      expTarget = pickExplorationTarget(agent, world, rng);
    }
    if (expTarget) {
      agent.action = 'exploring';
      agent.heldItem = getHunterWeapon(agent);
      agent.targetId = expTarget.targetId ?? null;
      agent.targetPos = { x: expTarget.x, y: expTarget.y };
      agent.actionTimer = 32;
      agent.actionLabel =
        expTarget.kind === 'chest'
          ? 'Buscando tesouro em covil'
          : expTarget.kind === 'monster'
            ? 'Caçando ameaça nas fronteiras'
            : 'Explorando terras distantes';
      return;
    }
  }

  if (intent === 'chopping' && agent.lifeStage !== 'child') {
    const dangerFilterWorld = isCombatProfileForRisk(agent) ? null : world;
    const nearestTree = findNearestResource(
      world.resources,
      'tree',
      agent.x,
      agent.y,
      dangerFilterWorld
    );
    if (nearestTree) {
      agent.action = 'chopping';
      agent.actionLabel = world.discoveries.tools
        ? 'Cortando madeira'
        : 'Catando galhos secos';
      // Sempre empunha o machado rústico durante o corte (madeira só aparece no transporte `delivering`)
      agent.heldItem = 'axe';
      agent.targetId = nearestTree.id;
      agent.targetPos = {
        x: nearestTree.x + (agent.x < nearestTree.x ? -32 : 32),
        y: nearestTree.y + 10,
      };
      agent.actionTimer = 0;
      return;
    }
  }

  if (intent === 'socializing') {
    const partner = agent.partnerId
      ? world.agents.find((a) => a.id === agent.partnerId && a.alive && !a.isInsideHouse)
      : undefined;
    let sx: number;
    let sy: number;
    let targetId: string | null = campfire?.id ?? null;
    let label = campfire ? 'Conversando na fogueira' : 'Conversando com o bando';

    if (partner && rng() < 0.55) {
      const angle = rng() * Math.PI * 2;
      const dist = 30 + rng() * 14;
      sx = partner.x + Math.cos(angle) * dist;
      sy = partner.y + Math.sin(angle) * dist * 0.72;
      targetId = partner.id;
      label = `Conversando com ${partner.name}`;
      if (!isSafeOutdoorRestSpot(world, sx, sy)) {
        const hangout = pickSocialHangoutSlot(world, village, campfire, agent, rng);
        sx = hangout.x;
        sy = hangout.y;
        targetId = hangout.targetId;
        label = hangout.label;
      }
    } else {
      const hangout = pickSocialHangoutSlot(world, village, campfire, agent, rng);
      sx = hangout.x;
      sy = hangout.y;
      targetId = hangout.targetId;
      label = partner ? `Conversando com ${partner.name}` : hangout.label;
    }

    agent.action = 'socializing';
    agent.actionLabel = label;
    agent.heldItem = getDefaultProfessionTool(agent.profession, agent);
    agent.targetId = targetId;
    agent.targetPos = { x: sx, y: sy };
    agent.actionTimer = 4.2 + rng() * 3.4;
    return;
  }

  // Coleta de frutas em arbustos e árvores frutíferas (fallback confiável)
  if (intent === 'foraging' || village.food < 12) {
    const dangerFilterWorld = isCombatProfileForRisk(agent) ? null : world;
    const nearestForage = findNearestForageable(
      world.resources,
      agent.x,
      agent.y,
      dangerFilterWorld
    );
    if (nearestForage) {
      const isFruitTree = nearestForage.kind === 'fruit_tree';
      agent.action = 'foraging';
      agent.actionLabel = isFruitTree ? 'Colhendo frutas da árvore' : 'Colhendo frutas';
      agent.heldItem = 'basket';
      agent.targetId = nearestForage.id;
      agent.targetPos = {
        x: nearestForage.x + (agent.x < nearestForage.x ? (isFruitTree ? -28 : -20) : isFruitTree ? 28 : 20),
        y: nearestForage.y + (isFruitTree ? 12 : 8),
      };
      agent.actionTimer = 0;
      return;
    }
  }

  // Atividades de fundo coerentes com profissão/perfil (reduz ócio genérico)
  let wx: number;
  let wy: number;
  let wanderLabel = 'Explorando o vale';

  const villagePlots = world.farmPlots.filter((p) => p.villageId === village.id);
  const villageStructuresList = world.structures.filter((s) => s.villageId === village.id && s.complete);

  if (agent.lifeStage === 'child') {
    const angle = rng() * Math.PI * 2;
    const dist = 42 + rng() * 115;
    wx = campX + Math.cos(angle) * dist;
    wy = campY + Math.sin(angle) * dist * 0.8;
    wanderLabel = 'Brincando no prado';
  } else if (agent.lifeStage === 'youth') {
    const trainingHub = villageStructuresList.find(
      (s) => s.kind === 'adventurer_guild' || s.kind === 'blacksmith_forge'
    );
    if (trainingHub && rng() < 0.72) {
      const side = rng() > 0.5 ? 1 : -1;
      wx = trainingHub.x + side * (36 + rng() * 24);
      wy = trainingHub.y + 24 + (rng() - 0.5) * 18;
      wanderLabel =
        trainingHub.kind === 'adventurer_guild' ? 'Treinando na Guilda' : 'Treinando na Forja';
    } else {
      const angle = rng() * Math.PI * 2;
      const dist = 48 + rng() * 120;
      wx = campX + Math.cos(angle) * dist;
      wy = campY + Math.sin(angle) * dist * 0.8;
      wanderLabel = 'Ajudando na aldeia';
    }
  } else if (agent.profession === 'Fazendeiro' && villagePlots.length > 0 && rng() < 0.7) {
    const plot = villagePlots[Math.floor(rng() * villagePlots.length)];
    wx = plot.x + (rng() - 0.5) * 44;
    wy = plot.y + 18 + (rng() - 0.5) * 24;
    wanderLabel = 'Vistoriando as hortas';
  } else if (
    (agent.profession === 'Construtor' || agent.personality === 'Ambicioso') &&
    villageStructuresList.length > 0 &&
    rng() < 0.68
  ) {
    const st = villageStructuresList[Math.floor(rng() * villageStructuresList.length)];
    wx = st.x + (rng() > 0.5 ? 58 : -58);
    wy = st.y + 34;
    wanderLabel = 'Inspecionando estruturas da aldeia';
  } else if (agent.profession === 'Mercador' && marketStall && rng() < 0.68) {
    wx = marketStall.x + (rng() - 0.5) * 65;
    wy = marketStall.y + 28 + (rng() - 0.5) * 24;
    wanderLabel = 'Movimentando a praça';
  } else if (
    agent.profession === 'Caçador' ||
    agent.personality === 'Corajoso' ||
    agent.acquiredTraits.includes('Veterano')
  ) {
    const angle = rng() * Math.PI * 2;
    const dist = 190 + rng() * 150;
    wx = campX + Math.cos(angle) * dist;
    wy = campY + Math.sin(angle) * dist * 0.82;
    wanderLabel = 'Fazendo ronda no perímetro';
  } else {
    const wanderRadius =
      agent.personality === 'Cauteloso' || agent.personality === 'Pacífico'
        ? 155
        : 225;
    const angle = rng() * Math.PI * 2;
    const dist = 48 + rng() * wanderRadius;
    wx = campX + Math.cos(angle) * dist;
    wy = campY + Math.sin(angle) * dist * 0.8;
    wanderLabel =
      agent.personality === 'Curioso' || agent.acquiredTraits.includes('Cético')
        ? 'Investigando os arredores'
        : agent.profession === 'Curandeiro' || agent.acquiredTraits.includes('Devoto')
          ? 'Zelando pelo bem-estar do bando'
          : agent.lifeStage === 'elder'
            ? 'Caminhando calmamente'
            : 'Circulando pela aldeia';
  }

  wx = Math.max(95, Math.min(world.map.width - 95, wx));
  wy = Math.max(MOUNTAIN_BAND_Y + 45, Math.min(world.map.height - 95, wy));
  if (isPointInWater(wx, wy, world.map, 30) || isPointOnBridge(wx, wy, world.map.bridge)) {
    wx = campX + (rng() - 0.5) * 90;
    wy = campY + 42 + (rng() - 0.5) * 40;
  }

  agent.action = 'wandering';
  agent.actionLabel = wanderLabel;
  agent.heldItem =
    wanderLabel === 'Fazendo ronda no perímetro'
      ? getHunterWeapon(agent)
      : getDefaultProfessionTool(agent.profession, agent);
  agent.targetId = null;
  agent.targetPos = { x: wx, y: wy };
  agent.actionTimer = 2.8 + rng() * 3.0;
}

export const MAX_DANGER_ZONES = 12;
export { DANGER_ZONE_RADIUS };

export function isCombatProfileForRisk(agent: Agent): boolean {
  return (
    agent.profession === 'Caçador' ||
    Boolean(agent.guildMember) ||
    agent.acquiredTraits.includes('Veterano') ||
    agent.equipment?.weaponTier === 'iron'
  );
}

export function isPointInActiveDangerZone(world: WorldState, x: number, y: number): boolean {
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

export function pruneExpiredDangerZonesDaily(world: WorldState): void {
  if (!world.dangerZones || world.dangerZones.length === 0) return;
  const totalDays = world.time.totalDays;
  world.dangerZones = world.dangerZones.filter((z) => z.expiresDay >= totalDays);
}

export function recordDangerZone(
  world: WorldState,
  x: number,
  y: number,
  threatTier = 1
): DangerZone | null {
  if (
    (world.villages ?? []).some(
      (v) => Math.hypot(x - v.centerX, y - v.centerY) <= 260
    )
  ) {
    return null;
  }

  if (!Array.isArray(world.dangerZones)) {
    world.dangerZones = [];
  }
  const totalDays = world.time.totalDays;
  world.dangerZones = world.dangerZones.filter((z) => z.expiresDay >= totalDays);

  const clampedTier = Math.max(1, Math.min(4, Math.round(threatTier)));
  const durationDays = clampedTier >= 2 ? 3 : 2;
  let zone = world.dangerZones.find((z) => Math.hypot(z.x - x, z.y - y) <= 220);

  if (zone) {
    zone.hits += 1;
    zone.threatTier = Math.max(zone.threatTier, clampedTier);
    zone.expiresDay = Math.max(zone.expiresDay, totalDays + durationDays);
  } else {
    if (world.dangerZones.length >= MAX_DANGER_ZONES) {
      let evictIdx = 0;
      for (let i = 1; i < world.dangerZones.length; i++) {
        const cur = world.dangerZones[i];
        const best = world.dangerZones[evictIdx];
        if (cur.expiresDay < best.expiresDay || (cur.expiresDay === best.expiresDay && cur.hits < best.hits)) {
          evictIdx = i;
        }
      }
      world.dangerZones.splice(evictIdx, 1);
    }
    zone = {
      id: `dz_${world.nextId++}`,
      x: Math.round(x),
      y: Math.round(y),
      radius: DANGER_ZONE_RADIUS,
      expiresDay: totalDays + durationDays,
      threatTier: clampedTier,
      hits: 1,
    };
    world.dangerZones.push(zone);
  }

  // Conexão automática com a Guilda: 2+ incidentes na mesma área geram contrato único de limpeza
  if (zone.hits >= 2) {
    const nearestGuildVillage = getAgentVillage(world, { x: zone.x, y: zone.y });
    const completedGuild =
      (nearestGuildVillage
        ? world.structures.find(
            (s) =>
              s.kind === 'adventurer_guild' &&
              s.complete &&
              s.villageId === nearestGuildVillage.id
          )
        : undefined) ??
      world.structures.find((s) => s.kind === 'adventurer_guild' && s.complete);
    if (completedGuild) {
      if (!Array.isArray(world.guildQuests)) {
        world.guildQuests = [];
      }
      const alreadyHasContract = world.guildQuests.some(
        (q) =>
          (q.status === 'open' || q.status === 'active') &&
          (q.targetId === zone!.id ||
            (q.title === 'Limpar área de extração' &&
              Math.hypot(q.targetX - zone!.x, q.targetY - zone!.y) <= 280))
      );
      if (!alreadyHasContract) {
        const tier = Math.max(1, Math.min(4, zone.threatTier)) as 1 | 2 | 3 | 4;
        const contract: GuildQuest = {
          id: `quest_${world.nextId++}`,
          kind: 'hunt',
          title: 'Limpar área de extração',
          villageId: completedGuild.villageId,
          dangerTier: tier,
          targetX: zone.x,
          targetY: zone.y,
          targetId: zone.id,
          targetZoneId: zone.id,
          targetEntityKind: 'zone',
          rewardCoins: 14 + tier * 6,
          rewardXp: 28 + tier * 12,
          createdDay: totalDays,
          expiresDay: Math.max(zone.expiresDay + 2, totalDays + 4),
          status: 'open',
          source: 'board',
        };
        world.guildQuests.unshift(contract);
        pushWorldEvent(
          world,
          'guild',
          `Mural da Guilda: novo contrato "Limpar área de extração" devido a ataques recorrentes!`,
          { structureId: completedGuild.id, x: zone.x, y: zone.y }
        );
      }
    }
  }

  return zone;
}

export function findNearestResource(
  resources: ResourceNode[],
  kind: ResourceNode['kind'],
  x: number,
  y: number,
  dangerFilterWorld?: WorldState | null
): ResourceNode | null {
  let best: ResourceNode | null = null;
  let bestDistSq = Infinity;
  for (let i = 0; i < resources.length; i++) {
    const r = resources[i];
    if (r.kind !== kind || r.amount <= 0) continue;
    if (kind === 'tree' && r.treeStage !== 'adult') continue;
    if (dangerFilterWorld && isPointInActiveDangerZone(dangerFilterWorld, r.x, r.y)) {
      continue;
    }
    const dx = r.x - x;
    const dy = r.y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      best = r;
    }
  }
  return best;
}

export interface AnimalSpeciesStats {
  label: string;
  meatYield: number;
  peltYield: number;
  xpReward: number;
  maxHealth: number;
  wanderSpeed: number;
  fleeSpeed: number;
  threatDist: number;
  scarChance: number;
}

export const EN_ROUTE_LOOT_RADIUS = 145;
export const EN_ROUTE_LOOT_CHECK_INTERVAL_SEC = 1.0;

const enRouteLootCheckCooldownByAgent = new WeakMap<Agent, number>();

/**
 * Verifica se o agente consegue comportar o conteúdo de um saquinho de loot
 * sem desperdiçar itens por bolsa cheia ou slot reserva já ocupado.
 */
export function canAgentFitLootPouch(
  agent: Agent,
  pouch: LootPouch,
  world: WorldState
): boolean {
  if (pouch.claimed) return false;
  const bag = ensureAgentBag(agent);
  const eq = ensureAgentEquipment(agent);
  const freeSlots = getAgentFreeBagSlots(agent);
  let extraSlots = 0;

  if ((pouch.dungeonLoot ?? 0) > 0) {
    const curSlots = Math.ceil((bag.dungeonLoot ?? 0) / DUNGEON_LOOT_STACK_SIZE);
    const nextSlots = Math.ceil(((bag.dungeonLoot ?? 0) + pouch.dungeonLoot) / DUNGEON_LOOT_STACK_SIZE);
    extraSlots += Math.max(0, nextSlots - curSlots);
  }

  if (pouch.materials) {
    for (const matId of ALL_BIOME_MATERIAL_IDS) {
      const qty = pouch.materials[matId] ?? 0;
      if (qty <= 0) continue;
      const cur = bag.materials?.[matId] ?? 0;
      const curSlots = Math.ceil(cur / MATERIAL_STACK_SIZE);
      const nextSlots = Math.ceil((cur + qty) / MATERIAL_STACK_SIZE);
      extraSlots += Math.max(0, nextSlots - curSlots);
    }
  }

  if (pouch.craftedItem) {
    const item = pouch.craftedItem;
    const rules = getWorldRules(world);
    const equipCheck = canEquip(agent, item, { strictClassProficiency: rules.strictClassProficiency });
    const willEquipDirectly =
      equipCheck.ok &&
      scoreCraftedItemForAgent(agent, item) > scoreEquippedSlotForAgent(agent, item.slot);
    if (!willEquipDirectly) {
      if (bag.spareCraftedItem !== null) return false;
      extraSlots += 1;
    }
  }

  if (pouch.specialItem) {
    if (eq.specialItem) {
      if (bag.spareRelic !== null) return false;
      extraSlots += 1;
    }
  }

  return extraSlots <= freeSlots;
}

export function findNearbyCollectibleLootPouch(
  world: WorldState,
  agent: Agent,
  maxDist = EN_ROUTE_LOOT_RADIUS
): LootPouch | null {
  if (agent.lifeStage === 'child') return null;
  const pouches = world.lootPouches;
  if (!pouches || pouches.length === 0) return null;
  let nearest: LootPouch | null = null;
  let bestDist = maxDist;
  for (let i = 0; i < pouches.length; i++) {
    const p = pouches[i];
    if (p.claimed) continue;
    const d = Math.hypot(p.x - agent.x, p.y - agent.y);
    if (d <= bestDist && canAgentFitLootPouch(agent, p, world)) {
      bestDist = d;
      nearest = p;
    }
  }
  return nearest;
}

function isUrgentAgentDelivery(world: WorldState, agent: Agent, village: Village): boolean {
  if (isAgentBagFull(agent)) return true;
  if (
    agent.needs.hunger >= 65 ||
    agent.needs.energy <= 28 ||
    agent.needs.health <= 55 ||
    Boolean(agent.condition)
  ) {
    return true;
  }
  if (agent.carryingFood > 0) {
    let aliveVillageHumans = 0;
    for (let i = 0; i < world.agents.length; i++) {
      const a = world.agents[i];
      if (
        a.alive &&
        a.species === 'human' &&
        !a.isUnsettled &&
        (a.villageId || world.villages[0]?.id) === village.id
      ) {
        aliveVillageHumans++;
      }
    }
    if (village.food < Math.max(10, aliveVillageHumans * 2)) return true;
  }
  if (agent.carryingWood > 0 && village.wood < 6) return true;
  if ((agent.carryingPelts ?? 0) > 0 && world.time.season === 'Inverno') return true;
  return false;
}

function tryPeriodicEnRouteLootPickup(
  world: WorldState,
  agent: Agent,
  village: Village,
  night: boolean,
  simDt: number
): boolean {
  if (!world.lootPouches || world.lootPouches.length === 0) return false;
  if (
    agent.lifeStage === 'child' ||
    night ||
    agent.unconscious ||
    agent.isInsideHouse ||
    Boolean(agent.inDungeonId) ||
    Boolean(agent.captiveInStructureId)
  ) {
    return false;
  }
  if (
    agent.needs.hunger >= 70 ||
    agent.needs.energy <= 28 ||
    agent.needs.health <= 55 ||
    Boolean(agent.condition)
  ) {
    return false;
  }

  // Apenas ações rotineiras de deslocamento; nunca interrompe combate, fuga, resgate nem entrega urgente
  let eligibleRoutineTravel = false;
  if (agent.action === 'wandering') {
    eligibleRoutineTravel = true;
  } else if (agent.action === 'delivering') {
    eligibleRoutineTravel = !isUrgentAgentDelivery(world, agent, village);
  } else if (
    (agent.action === 'foraging' ||
      agent.action === 'chopping' ||
      agent.action === 'mining' ||
      agent.action === 'fishing' ||
      agent.action === 'farming' ||
      agent.action === 'herbalism') &&
    agent.targetPos !== null &&
    agent.actionTimer <= 0.05
  ) {
    eligibleRoutineTravel = true;
  } else if (
    (agent.action === 'trading' || agent.action === 'socializing') &&
    agent.targetPos !== null &&
    Math.hypot(agent.targetPos.x - agent.x, agent.targetPos.y - agent.y) > 36
  ) {
    eligibleRoutineTravel = true;
  }

  if (!eligibleRoutineTravel) return false;

  const prevCd = enRouteLootCheckCooldownByAgent.get(agent) ?? 0;
  const nextCd = prevCd - simDt;
  if (nextCd > 0) {
    enRouteLootCheckCooldownByAgent.set(agent, nextCd);
    return false;
  }
  enRouteLootCheckCooldownByAgent.set(agent, EN_ROUTE_LOOT_CHECK_INTERVAL_SEC);

  // Não desviar sob ameaça imediata ou raid ativa contra a própria aldeia
  if (
    world.activeGoblinRaid &&
    world.activeGoblinRaid.targetVillageId === village.id &&
    Math.hypot(agent.x - village.centerX, agent.y - village.centerY) <= 650
  ) {
    return false;
  }
  if (findImmediateHostileThreatNear(world, agent, 220) !== null) {
    return false;
  }

  const nearbyPouch = findNearbyCollectibleLootPouch(world, agent, EN_ROUTE_LOOT_RADIUS);
  if (!nearbyPouch) return false;

  agent.action = 'looting';
  agent.actionLabel = nearbyPouch.isHighRarity
    ? 'Recolhendo saque lendário'
    : 'Recolhendo saque';
  agent.heldItem = 'none';
  agent.targetId = nearbyPouch.id;
  agent.targetPos = { x: nearbyPouch.x, y: nearbyPouch.y };
  agent.actionTimer = 10;
  return true;
}

export function getAnimalSpeciesStats(species: Animal['species']): AnimalSpeciesStats {
  switch (species) {
    case 'rabbit':
      return {
        label: 'coelho',
        meatYield: 3,
        peltYield: 1,
        xpReward: 5,
        maxHealth: 7,
        wanderSpeed: 38,
        fleeSpeed: 58,
        threatDist: 168,
        scarChance: 0,
      };
    case 'duck':
      return {
        label: 'pato',
        meatYield: 2,
        peltYield: 0,
        xpReward: 5,
        maxHealth: 6,
        wanderSpeed: 32,
        fleeSpeed: 96,
        threatDist: 150,
        scarChance: 0,
      };
    case 'pheasant':
      return {
        label: 'faisão',
        meatYield: 3,
        peltYield: 0,
        xpReward: 6,
        maxHealth: 6,
        wanderSpeed: 34,
        fleeSpeed: 102,
        threatDist: 158,
        scarChance: 0,
      };
    case 'goat':
      return {
        label: 'cabra',
        meatYield: 5,
        peltYield: 2,
        xpReward: 9,
        maxHealth: 18,
        wanderSpeed: 34,
        fleeSpeed: 64,
        threatDist: 145,
        scarChance: 0.04,
      };
    case 'elk':
      return {
        label: 'alce',
        meatYield: 9,
        peltYield: 3,
        xpReward: 15,
        maxHealth: 34,
        wanderSpeed: 28,
        fleeSpeed: 62,
        threatDist: 142,
        scarChance: 0.1,
      };
    case 'bear':
      return {
        label: 'urso',
        meatYield: 12,
        peltYield: 4,
        xpReward: 24,
        maxHealth: 55,
        wanderSpeed: 24,
        fleeSpeed: 52,
        threatDist: 95,
        scarChance: 0.2,
      };
    case 'boar':
      return {
        label: 'javali',
        meatYield: 8,
        peltYield: 2,
        xpReward: 16,
        maxHealth: 30,
        wanderSpeed: 26,
        fleeSpeed: 54,
        threatDist: 132,
        scarChance: 0.14,
      };
    case 'deer':
    default:
      return {
        label: 'cervo',
        meatYield: 6,
        peltYield: 2,
        xpReward: 10,
        maxHealth: 20,
        wanderSpeed: 30,
        fleeSpeed: 60,
        threatDist: 148,
        scarChance: 0.06,
      };
  }
}

/**
 * Rendimento sazonal de carne na caça:
 * no Inverno a fauna magra rende ~25–33% menos.
 */
export function getSeasonalMeatYield(
  species: Animal['species'],
  season: Season
): number {
  const base = getAnimalSpeciesStats(species).meatYield;
  if (season !== 'Inverno') return base;
  switch (species) {
    case 'rabbit':
    case 'duck':
    case 'pheasant':
      return 2;
    case 'goat':
    case 'deer':
      return 4;
    case 'boar':
      return 6;
    case 'elk':
      return 7;
    case 'bear':
      return 9;
    default:
      return 4;
  }
}

/**
 * Rendimento de peles ao abater fauna:
 * aves pequenas (`duck`, `pheasant`) sempre rendem 0 peles para não inflar o mercado de couro.
 */
export function getAnimalPeltYield(
  species: Animal['species'],
  huntBonus = 0
): number {
  const base = getAnimalSpeciesStats(species).peltYield;
  if (base <= 0) return 0;
  return base + Math.max(0, huntBonus);
}

export const GOBLIN_CAMP_FAUNA_RADIUS = 720;
export const GOBLIN_CAMP_FAUNA_MAX_PER_CAMP = 4;
export const GOBLIN_CAMP_FAUNA_GLOBAL_CAP = 100;

/**
 * v0.41.2c: Reposição diária leve de fauna ancorada aos acampamentos goblins ativos.
 * Mantém a reposição normal das vilas e o limite de segurança de 120 da invocação divina intactos.
 */
export function spawnFaunaNearGoblinCamps(
  world: WorldState,
  rng: () => number
): number {
  const camps = (world.goblinCamps ?? []).filter((c) => c.state === 'active');
  if (camps.length === 0) return 0;

  let aliveTotal = world.animals.filter((a) => a.state !== 'dead' && a.health > 0).length;
  if (aliveTotal >= GOBLIN_CAMP_FAUNA_GLOBAL_CAP) return 0;

  const isWinter = world.time.season === 'Inverno';
  const targetFloor = Math.min(GOBLIN_CAMP_FAUNA_MAX_PER_CAMP, isWinter ? 2 : 3);
  let spawned = 0;

  for (const camp of camps) {
    if (aliveTotal >= GOBLIN_CAMP_FAUNA_GLOBAL_CAP) break;

    const localAlive = world.animals.filter(
      (a) =>
        a.state !== 'dead' &&
        a.health > 0 &&
        Math.hypot(a.x - camp.centerX, a.y - camp.centerY) <= GOBLIN_CAMP_FAUNA_RADIUS
    ).length;
    if (localAlive >= targetFloor || localAlive >= GOBLIN_CAMP_FAUNA_MAX_PER_CAMP) continue;

    let spawnPos: { x: number; y: number } | null = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      const angle = rng() * Math.PI * 2;
      const dist = 160 + rng() * 380;
      const x = Math.max(
        120,
        Math.min(world.map.width - 120, camp.centerX + Math.cos(angle) * dist)
      );
      const y = Math.max(
        MOUNTAIN_BAND_Y + 90,
        Math.min(world.map.height - 120, camp.centerY + Math.sin(angle) * dist * 0.8)
      );
      if (isPointInWater(x, y, world.map, 45)) continue;
      if (Math.hypot(x - camp.centerX, y - camp.centerY) > GOBLIN_CAMP_FAUNA_RADIUS) continue;
      spawnPos = { x, y };
      break;
    }
    if (!spawnPos) continue;

    const roll = rng();
    const species: Animal['species'] = roll < 0.55 ? 'rabbit' : roll < 0.85 ? 'deer' : 'boar';
    const stats = getAnimalSpeciesStats(species);
    world.animals.push({
      id: `ani_${world.nextId++}`,
      species,
      x: spawnPos.x,
      y: spawnPos.y,
      vx: 0,
      vy: 0,
      facing: rng() > 0.5 ? 1 : -1,
      walkPhase: 0,
      state: 'grazing',
      stateTimer: 2,
      targetPos: null,
      health: stats.maxHealth,
      maxHealth: stats.maxHealth,
      armorClass: getAnimalCombatProfile(species).armorClass,
      combatCooldown: 0,
      aggroTargetId: null,
      chargeTimer: 0,
      hasAntlers: species === 'deer' && rng() > 0.5,
      scale: species === 'rabbit' ? 0.9 + rng() * 0.18 : 0.94 + rng() * 0.16,
      coatColor: species === 'boar' ? '#5D4432' : species === 'rabbit' ? '#C29A70' : '#AE7549',
      fadeTimer: 0,
    });
    aliveTotal += 1;
    spawned += 1;
  }

  return spawned;
}

function findNearestForageable(
  resources: ResourceNode[],
  x: number,
  y: number,
  dangerFilterWorld?: WorldState | null
): ResourceNode | null {
  let best: ResourceNode | null = null;
  let bestDistSq = Infinity;
  for (let i = 0; i < resources.length; i++) {
    const r = resources[i];
    if ((r.kind !== 'berry_bush' && r.kind !== 'fruit_tree') || r.amount <= 0) continue;
    if (dangerFilterWorld && isPointInActiveDangerZone(dangerFilterWorld, r.x, r.y)) {
      continue;
    }
    const dx = r.x - x;
    const dy = r.y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      best = r;
    }
  }
  return best;
}

export function canAgentHuntAnimal(agent: Agent | undefined, animal: Animal): boolean {
  if (animal.state === 'dead' || animal.health <= 0) return false;
  const weapon = agent ? getHunterWeapon(agent) : 'spear';
  const isRanged = weapon === 'bow' || weapon === 'crossbow';
  // Caçadores corpo a corpo não escolhem aves em pleno voo
  if (!isRanged && isAnimalAirborne(animal)) return false;
  // Proteção justa do urso: caçadores comuns Lv. 1 ignoram ursos
  if (animal.species === 'bear') {
    if (!agent) return false;
    const isExperienced =
      (agent.level ?? 1) >= 2 ||
      agent.acquiredTraits.includes('Veterano') ||
      agent.guildRank === 'Prata' ||
      agent.guildRank === 'Ouro';
    if (!isExperienced || agent.needs.health < 75) return false;
  }
  return true;
}

function findNearestHuntableAnimal(
  world: WorldState,
  x: number,
  y: number,
  maxDist: number,
  hunter?: Agent
): Animal | null {
  const weapon = hunter ? getHunterWeapon(hunter) : 'spear';
  const isRanged = weapon === 'bow' || weapon === 'crossbow';
  const avoidBirdsInMelee = !isRanged && (hunter?.needs.hunger ?? 0) >= 60;

  let bestPrimary: Animal | null = null;
  let bestPrimaryDistSq = maxDist * maxDist;
  let bestBirdFallback: Animal | null = null;
  let bestBirdDistSq = maxDist * maxDist;

  for (let i = 0; i < world.animals.length; i++) {
    const a = world.animals[i];
    if (!canAgentHuntAnimal(hunter, a)) continue;
    const dx = a.x - x;
    const dy = a.y - y;
    const d2 = dx * dx + dy * dy;
    if (!isRanged && isFlightCapableBirdSpecies(a.species)) {
      if (avoidBirdsInMelee) continue;
      if (d2 < bestBirdDistSq) {
        bestBirdDistSq = d2;
        bestBirdFallback = a;
      }
      continue;
    }
    if (d2 < bestPrimaryDistSq) {
      bestPrimaryDistSq = d2;
      bestPrimary = a;
    }
  }
  return bestPrimary ?? bestBirdFallback;
}

/**
 * IA autônoma leve para habitante provisório invocado longe de vilas (`isUnsettled: true`, `villageId: ''`) (v0.40.8):
 * - Nunca é puxado para `villages[0]`.
 * - Vaga pelos arredores, colhe frutinhas quando sente fome, descansa quando cansado
 *   e entra em combate 1v1 limpo contra monstros, goblins ou bandidos próximos.
 */
function stepUnsettledAgent(
  world: WorldState,
  agent: Agent,
  simDt: number,
  rng: () => number
): void {
  agent.combatCooldown = Math.max(0, (agent.combatCooldown ?? 0) - simDt);
  tickWarriorChargeCooldown(agent, simDt);
  tickRangedShotMovePause(agent, simDt);
  if (agent.speech) {
    agent.speech.timer -= simDt;
    if (agent.speech.timer <= 0) agent.speech = null;
  }

  // Estado Inconsciente (Death Saves)
  if (agent.unconscious || agent.action === 'unconscious') {
    agent.vx = 0;
    agent.vy = 0;
    agent.isInsideHouse = false;
    agent.heldItem = 'none';
    const outcome = stepUnconsciousAgent(agent, simDt, world, rng);
    if (outcome === 'died') {
      agent.alive = false;
      agent.unconscious = false;
      registerWorldCorpse(world, {
        entityId: agent.id,
        kind: 'human',
        x: agent.x,
        y: agent.y,
      });
      handleAgentLoss(
        agent,
        world,
        (type, msg, target, crest) => pushWorldEvent(world, type, msg, target, crest),
        { deathCause: 'downed', rng }
      );
      pushWorldEvent(world, 'death', `${agent.name} tombou nos ermos sem conseguir se reerguer.`, {
        agentId: agent.id,
        x: agent.x,
        y: agent.y,
      });
    } else if (outcome === 'woke') {
      agent.action = 'resting';
      agent.actionLabel = 'Recuperando o fôlego';
    }
    return;
  }

  // Necessidades suaves de sobrevivência
  agent.needs.hunger = Math.min(92, agent.needs.hunger + 0.28 * simDt);
  if (agent.action === 'resting') {
    agent.needs.energy = Math.min(100, agent.needs.energy + 6.5 * simDt);
    if (agent.needs.hunger < 65 && agent.needs.health < 100) {
      agent.needs.health = Math.min(100, agent.needs.health + 1.8 * simDt);
      syncAgentHpFromHealthPct(agent);
    }
  } else {
    agent.needs.energy = Math.max(8, agent.needs.energy - 0.35 * simDt);
  }

  // 1. Defesa / combate 1v1 contra ameaça hostil próxima (<= 240 px): monstro, goblin ou bandido
  let nearestMonster: Monster | null = null;
  let bestMonsterDist = 240;
  for (const m of world.monsters ?? []) {
    if (m.state === 'dead' || m.hp <= 0) continue;
    const d = Math.hypot(m.x - agent.x, m.y - agent.y);
    if (d < bestMonsterDist) {
      bestMonsterDist = d;
      nearestMonster = m;
    }
  }

  let nearestHostileAgent: Agent | null = null;
  let bestHostileDist = 240;
  for (const other of world.agents) {
    if (
      !other.alive ||
      other.unconscious ||
      other.id === agent.id ||
      (other.species !== 'goblin' && other.species !== 'bandit')
    ) {
      continue;
    }
    const d = Math.hypot(other.x - agent.x, other.y - agent.y);
    if (d < bestHostileDist) {
      bestHostileDist = d;
      nearestHostileAgent = other;
    }
  }

  if (nearestMonster && (!nearestHostileAgent || bestMonsterDist <= bestHostileDist)) {
    const weapon = getHunterWeapon(agent);
    const isRanged = weapon === 'bow' || weapon === 'crossbow';
    const stance = isRanged
      ? resolveArcherWeaponStance(agent, world, { extraTarget: nearestMonster })
      : 'bow';
    const useDagger = isRanged && stance === 'dagger';
    const range = useDagger
      ? SPEAR_HUNTER_RANGE + 12
      : isRanged
        ? BOW_HUNTER_RANGE
        : SPEAR_HUNTER_RANGE + 12;

    agent.action = 'defending';
    agent.actionLabel = `Enfrentando ${nearestMonster.name}`;
    agent.targetId = nearestMonster.id;
    agent.heldItem = weapon === 'bow' ? 'bow' : weapon === 'crossbow' ? 'crossbow' : 'spear';

    if (bestMonsterDist > range) {
      moveTowardWithBridge(
        agent,
        nearestMonster.x,
        nearestMonster.y,
        getAgentSpeed(agent, world) * 1.12,
        simDt,
        world
      );
    } else {
      agent.vx = 0;
      agent.vy = 0;
      agent.facing = nearestMonster.x >= agent.x ? 1 : -1;
      if ((agent.combatCooldown ?? 0) <= 0) {
        agent.combatCooldown = isRanged && !useDagger ? 1.15 : 0.95;
        agent.actionProgress += 2.6;
        resolveAgentAttackMonster(
          agent,
          nearestMonster,
          weapon,
          world,
          rng,
          (type, msg, tgt) => pushWorldEvent(world, type, msg, tgt)
        );
      }
    }
    return;
  }

  if (nearestHostileAgent) {
    const weapon = getHunterWeapon(agent);
    const isRanged = weapon === 'bow' || weapon === 'crossbow';
    const stance = isRanged
      ? resolveArcherWeaponStance(agent, world, { extraTarget: nearestHostileAgent })
      : 'bow';
    const useDagger = isRanged && stance === 'dagger';
    const range = useDagger
      ? SPEAR_HUNTER_RANGE + 12
      : isRanged
        ? BOW_HUNTER_RANGE
        : SPEAR_HUNTER_RANGE + 12;

    agent.action = 'defending';
    agent.actionLabel = `Enfrentando ${nearestHostileAgent.name}`;
    agent.targetId = nearestHostileAgent.id;
    agent.heldItem = weapon === 'bow' ? 'bow' : weapon === 'crossbow' ? 'crossbow' : 'spear';

    if (bestHostileDist > range) {
      moveTowardWithBridge(
        agent,
        nearestHostileAgent.x,
        nearestHostileAgent.y,
        getAgentSpeed(agent, world) * 1.12,
        simDt,
        world
      );
    } else {
      agent.vx = 0;
      agent.vy = 0;
      agent.facing = nearestHostileAgent.x >= agent.x ? 1 : -1;
      if ((agent.combatCooldown ?? 0) <= 0) {
        agent.combatCooldown = isRanged && !useDagger ? 1.15 : 0.95;
        agent.actionProgress += 2.6;
        resolveAgentVsAgentAttack(agent, nearestHostileAgent, world, rng, {
          isRanged: isRanged && !useDagger,
          implicitDagger: useDagger,
        });
      }
    }
    return;
  }

  // 2. Descanso local quando cansado
  if (agent.needs.energy <= 28 || (agent.action === 'resting' && agent.needs.energy < 78)) {
    agent.action = 'resting';
    agent.actionLabel = 'Descansando nos ermos';
    agent.vx = 0;
    agent.vy = 0;
    agent.heldItem = 'none';
    return;
  }

  // 3. Colher frutinhas próximas quando com fome
  if (agent.needs.hunger >= 55) {
    let bush: ResourceNode | null = null;
    let bestBushDist = 320;
    for (const r of world.resources) {
      if (r.kind !== 'berry_bush' || r.amount <= 0) continue;
      const d = Math.hypot(r.x - agent.x, r.y - agent.y);
      if (d < bestBushDist) {
        bestBushDist = d;
        bush = r;
      }
    }
    if (bush) {
      agent.action = 'foraging';
      agent.actionLabel = 'Colhendo frutos nos ermos';
      if (bestBushDist > 26) {
        moveTowardWithBridge(agent, bush.x, bush.y, getAgentSpeed(agent, world), simDt, world);
      } else {
        agent.vx = 0;
        agent.vy = 0;
        agent.needs.hunger = Math.max(8, agent.needs.hunger - 38);
        bush.amount = Math.max(0, bush.amount - 1);
      }
      return;
    }
    // Sem arbusto próximo: coleta raízes simples no local para não morrer de fome enquanto espera parceiro
    agent.needs.hunger = Math.max(25, agent.needs.hunger - 12 * simDt);
  }

  // 4. Caminhada calma pelos arredores da posição atual (sem jamais puxar para villages[0])
  agent.action = 'wandering';
  agent.actionLabel = 'Explorando os ermos';
  agent.heldItem = 'none';
  agent.actionTimer = Math.max(0, agent.actionTimer - simDt);

  if (!agent.targetPos || Math.hypot(agent.targetPos.x - agent.x, agent.targetPos.y - agent.y) < 14) {
    agent.vx = 0;
    agent.vy = 0;
    if (agent.actionTimer <= 0) {
      const ang = rng() * Math.PI * 2;
      const dist = 45 + rng() * 95;
      const candX = Math.max(80, Math.min(world.map.width - 80, agent.x + Math.cos(ang) * dist));
      const candY = Math.max(
        MOUNTAIN_BAND_Y + 40,
        Math.min(world.map.height - 80, agent.y + Math.sin(ang) * dist)
      );
      if (!isPointInWater(candX, candY, world.map, 16)) {
        agent.targetPos = { x: candX, y: candY };
      }
      agent.actionTimer = 2.2 + rng() * 2.5;
    }
    return;
  }

  moveTowardWithBridge(
    agent,
    agent.targetPos.x,
    agent.targetPos.y,
    getAgentSpeed(agent, world) * 0.72,
    simDt,
    world
  );
}

function updateAgent(
  world: WorldState,
  agent: Agent,
  simDt: number,
  rng: () => number,
  aliveHumansByVillage?: Map<string, number>
): void {
  if (!agent.alive || agent.inDungeonId) return;

  if (agent.isUnsettled || agent.villageId === '') {
    stepUnsettledAgent(world, agent, simDt, rng);
    return;
  }

  const village = getAgentVillage(world, agent) ?? world.villages[0];
  if (!village) {
    stepUnsettledAgent(world, agent, simDt, rng);
    return;
  }
  const night = isNightTime(world.time.dayProgress);
  const territoryWorkBonus = isPositionInOwnClaimedTerritory(world, agent) ? 1.1 : 1.0;
  const workMult = getWorkSpeedMultiplier(agent) * territoryWorkBonus;

  // Cativeiro em jaula goblin: trava movimento/IA até ser resgatada ou o acampamento cair
  if (agent.captiveInStructureId || agent.action === 'captive') {
    const cage = agent.captiveInStructureId
      ? world.structures.find(
          (s) => s.id === agent.captiveInStructureId && s.kind === 'goblin_cage' && s.captiveAgentId === agent.id
        )
      : undefined;
    if (!cage) {
      agent.captiveInStructureId = null;
      agent.action = 'retreating';
      agent.actionLabel = 'Fugindo do cativeiro';
      agent.targetPos = { x: village.centerX, y: village.centerY };
      return;
    }
    agent.x = cage.x;
    agent.y = cage.y + 8;
    agent.vx = 0;
    agent.vy = 0;
    agent.isInsideHouse = false;
    agent.heldItem = 'none';
    agent.action = 'captive';
    agent.actionLabel = 'Presa em jaula goblin';
    agent.needs.hunger = Math.min(72, agent.needs.hunger);
    agent.needs.health = Math.max(25, agent.needs.health);
    syncAgentHpFromHealthPct(agent);
    if (agent.speech) {
      agent.speech.timer -= simDt;
      if (agent.speech.timer <= 0) {
        agent.speech = null;
      }
    }
    const idSeed = agent.id.charCodeAt(agent.id.length - 1) || 0;
    const cryPhase = (world.elapsedRealSeconds + (idSeed % 9)) % 9;
    if (!agent.speech && cryPhase < 1.1) {
      agent.speech = {
        text: 'Socorro!',
        timer: 3.4,
        priority: 10,
      };
    }
    return;
  }

  // Estado Inconsciente (Death Saves / Toughness estilo Kenshi + D&D 5e)
  if (agent.unconscious || agent.action === 'unconscious') {
    agent.vx = 0;
    agent.vy = 0;
    agent.isInsideHouse = false;
    agent.heldItem = 'none';
    agent.speech = null;
    agent.pendingReply = null;
    const outcome = stepUnconsciousAgent(agent, simDt, world, rng);
    if (outcome === 'died') {
      agent.alive = false;
      agent.unconscious = false;
      packAgentCampTent(agent);
      registerWorldCorpse(world, {
        entityId: agent.id,
        kind: 'human',
        x: agent.x,
        y: agent.y,
      });
      const cause = agent.downedByLabel || 'ferimentos graves';
      withBackstageCause(
        'combat',
        'agent_died_downed',
        {
          actorId: agent.id,
          villageId: agent.villageId,
          time: world.time,
          summary: `${agent.name} sucumbiu aos ferimentos (${cause})`,
          data: { cause },
        },
        () => {
          addDiaryEntry(
            agent,
            world.time,
            `Não resistiu aos ferimentos após cair diante de ${cause}.`,
            'loss'
          );
          notifyProtagonistEvent(
            world,
            agent,
            'death',
            `${agent.name} sucumbiu aos ferimentos (${cause}).`
          );
          handleAgentLoss(
            agent,
            world,
            (type, msg, target, crest) => pushWorldEvent(world, type, msg, target, crest),
            { deathCause: 'downed', rng }
          );
          handleGuildPartyMemberLoss(world, agent.id, cause, (type, msg, target) =>
            pushWorldEvent(world, type, msg, target)
          );
          updateVillageProfessions(world, (type, msg, target) =>
            pushWorldEvent(world, type, msg, target)
          );
          pushWorldEvent(
            world,
            'death',
            `${agent.name} sucumbiu aos ferimentos (${cause}).`,
            { agentId: agent.id, x: agent.x, y: agent.y }
          );
        }
      );
      return;
    }

    // Aliado consciente muito próximo (dentro da vila) pode estabilizar e reanimar
    if (outcome === 'none' && agent.deathSaves && !agent.deathSaves.stable) {
      const nearbyHelper = world.agents.find(
        (a) =>
          a.alive &&
          a.species === 'human' &&
          a.id !== agent.id &&
          !a.unconscious &&
          !a.captiveInStructureId &&
          a.lifeStage !== 'child' &&
          a.action !== 'defending' &&
          Math.hypot(a.x - agent.x, a.y - agent.y) <= 34
      );
      if (nearbyHelper && (nearbyHelper.profession === 'Curandeiro' || isPointInAnyVillageChunk(world, agent.x, agent.y))) {
        agent.deathSaves.stable = true;
        agent.actionLabel = 'Estabilizado por aliado';
        if (nearbyHelper.profession === 'Curandeiro') {
          recoverFromUnconscious(agent, world, rng, nearbyHelper.name);
          addMoodMemory(agent, 'rescued', world.time.totalDays);
        }
      }
    }
    return;
  }

  // Envelhecimento gradual sincronizado com o calendário:
  // child (3->8 anos) ~33 dias (4.2x), youth (8->14 anos) ~37 dias (4.5x), adult/elder 1x
  const stageAgeRate =
    agent.lifeStage === 'child' ? 4.2 : agent.lifeStage === 'youth' ? 4.5 : 1;
  const ageDelta = (simDt / (SECONDS_PER_DAY * DAYS_PER_YEAR)) * stageAgeRate;
  agent.age += ageDelta;
  const newStage = getLifeStage(agent.age);
  if (newStage !== agent.lifeStage) {
    const prevStage = agent.lifeStage;
    agent.lifeStage = newStage;
    withBackstageCause(
      'social',
      'life_stage_transition',
      {
        actorId: agent.id,
        villageId: agent.villageId,
        time: world.time,
        summary: `${agent.name}: ${prevStage} → ${newStage}`,
        data: { prevStage, newStage, age: Math.floor(agent.age) },
      },
      () => {
        if (prevStage === 'child' && newStage === 'youth') {
          agent.maxHp = computeAgentMaxHp(agent);
          syncAgentHpFromHealthPct(agent);
          addDiaryEntry(
            agent,
            world.time,
            'Cresceu e tornou-se um jovem aprendiz da aldeia.',
            'milestone'
          );
        } else if ((prevStage === 'child' || prevStage === 'youth') && newStage === 'adult') {
          agent.stats.vig = Math.min(10, agent.stats.vig + 1);
          agent.stats.cor = Math.min(10, agent.stats.cor + 1);
          agent.maxHp = computeAgentMaxHp(agent);
          syncAgentHpFromHealthPct(agent);
          agent.coins = (agent.coins ?? 0) + COMING_OF_AGE_COINS;
          recordCoinDelta('lifecycle_spawn', COMING_OF_AGE_COINS);
          if (agent.gender === 'male' && agent.appearance.beardStyle === 'none') {
            const beardRng = createRng(
              (world.seed ^ (agent.id.length * 2654435761) ^ Math.floor(world.time.totalDays * 97)) >>> 0
            );
            agent.appearance.beardStyle = rollAdultBeardStyle(agent.appearance.hairStyle, beardRng);
          }
          ensureAgentEquipment(agent);
          assignOrSwitchProfession(agent, world, 'coming_of_age', (type, msg, target) =>
            pushWorldEvent(world, type, msg, target)
          );
          triggerVillageRite(
            world,
            getAgentVillage(world, agent),
            'coming_of_age',
            `Maioridade de ${agent.name}`
          );
        } else if (newStage === 'elder') {
          agent.appearance.hairColor = ELDER_SILVER_HAIR;
          agent.maxHp = computeAgentMaxHp(agent);
          agent.hp = Math.min(agent.maxHp, agent.hp);
          syncAgentHealthPct(agent);
          if (agent.profession === 'Caçador') {
            assignOrSwitchProfession(agent, world, 'retirement', (type, msg, target) =>
              pushWorldEvent(world, type, msg, target)
            );
          }
          if (agent.guildMember) {
            handleGuildPartyMemberLoss(world, agent.id, 'aposentadoria', (type, msg, target) =>
              pushWorldEvent(world, type, msg, target)
            );
          }
        }
      }
    );
  }

  // Pensamento vivo, falas contextuais, rotina/hobbies v0.29.1 e marcos v0.29.2 (sub-RNG isolado)
  updateAgentDialogue(agent, world, simDt, rng);
  stepAgentDailyLife(agent, world, simDt);
  stepAgentLifeMilestones(agent, world, simDt);

  // Necessidades fisiológicas (Vigoroso gasta menos energia; Preguiçoso cansa um pouco antes)
  // No Inverno, fome drena +15% ao ar livre no frio (mitigado por coldResist de armadura) e 1.0x dentro de casa.
  const isWorking =
    agent.action === 'chopping' ||
    agent.action === 'hunting' ||
    agent.action === 'exploring' ||
    agent.action === 'building' ||
    agent.action === 'farming' ||
    agent.action === 'mining' ||
    agent.action === 'forging';
  const baseHungerRate = agent.action === 'resting' ? 0.3 : isWorking ? 0.85 : 0.58;
  const coldResist = getAgentColdResist(agent);
  const winterColdHungerFactor =
    world.time.season === 'Inverno' && !agent.isInsideHouse && !agent.activeCamp
      ? 1 + 0.15 * (1 - coldResist)
      : 1.0;
  const hungerRate = baseHungerRate * winterColdHungerFactor;
  const staminaFactor = hasInnateTrait(agent, 'Vigoroso')
    ? 0.82
    : hasInnateTrait(agent, 'Preguiçoso')
      ? 1.15
      : 1.0;
  const prophetNatureFactor =
    isSacredProphet(agent) && agent.prophet?.aspect === 'nature' ? 0.85 : 1.0;
  const energyDrain =
    (agent.action === 'resting' || agent.action === 'socializing'
      ? 0
      : agent.action === 'praying'
        ? 0.2
        : isWorking
          ? 1.0
          : agent.action === 'wandering'
            ? 0.36
            : 0.6) *
    staminaFactor *
    prophetNatureFactor;

  if ((agent.healCooldown ?? 0) > 0) {
    agent.healCooldown = Math.max(0, (agent.healCooldown ?? 0) - simDt);
  }
  if ((agent.magicHealCooldown ?? 0) > 0) {
    agent.magicHealCooldown = Math.max(0, (agent.magicHealCooldown ?? 0) - simDt);
  }
  if ((agent.slowTimer ?? 0) > 0) {
    agent.slowTimer = Math.max(0, (agent.slowTimer ?? 0) - simDt);
  }
  if ((agent.shortRestTimer ?? 0) > 0) {
    agent.shortRestTimer = Math.max(0, (agent.shortRestTimer ?? 0) - simDt);
  }
  if ((agent.classSkillCooldown ?? 0) > 0) {
    agent.classSkillCooldown = Math.max(0, (agent.classSkillCooldown ?? 0) - simDt);
  }
  if ((agent.disadvantageTimer ?? 0) > 0) {
    agent.disadvantageTimer = Math.max(0, (agent.disadvantageTimer ?? 0) - simDt);
  }
  if ((agent.combatCooldown ?? 0) > 0) {
    agent.combatCooldown = Math.max(0, (agent.combatCooldown ?? 0) - simDt);
  }
  tickRangedShotMovePause(agent, simDt);
  tickWarriorChargeCooldown(agent, simDt);
  if ((agent.potionCooldownSec ?? 0) > 0) {
    agent.potionCooldownSec = Math.max(0, (agent.potionCooldownSec ?? 0) - simDt);
  }

  agent.needs.hunger = Math.min(100, agent.needs.hunger + hungerRate * simDt);
  agent.needs.energy = Math.max(0, agent.needs.energy - energyDrain * simDt);

  if (!agent.unconscious && agent.needs.hunger >= 95) {
    const targetStruct =
      agent.action === 'eating' && agent.targetId
        ? world.structures.find((s) => s.id === agent.targetId)
        : undefined;
    const eatingTargetVillage =
      targetStruct && targetStruct.villageId
        ? world.villages.find((v) => v.id === targetStruct.villageId)
        : village;
    const eatingHasFood =
      agent.action === 'eating' &&
      (!agent.targetPos ||
        agent.carryingFood > 0 ||
        (targetStruct?.kind === 'market_stall' && (targetStruct.stallFood ?? 0) > 0) ||
        (Boolean(eatingTargetVillage) &&
          !areVillagesAtWar(world, village.id, eatingTargetVillage!.id) &&
          eatingTargetVillage!.food > 0));
    if (!eatingHasFood) {
      agent.needs.health = Math.max(0, agent.needs.health - 3.6 * simDt);
    }
  } else if (
    !agent.condition &&
    !agent.unconscious &&
    agent.needs.hunger < 55 &&
    agent.needs.energy > 28 &&
    agent.needs.health < 100
  ) {
    agent.needs.health = Math.min(100, agent.needs.health + 0.25 * simDt);
  }
  const agentVillageId = agent.villageId || world.villages[0]?.id;
  const aliveHumansCount =
    (agentVillageId ? aliveHumansByVillage?.get(agentVillageId) : undefined) ??
    world.agents.filter(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        !a.isUnsettled &&
        (a.villageId || world.villages[0]?.id) === agentVillageId
    ).length;
  stepAgentHealthCondition(agent, simDt, aliveHumansCount);
  syncAgentHpFromHealthPct(agent);

  // Humor RimWorld, inspirações e colapsos leves (com proteção para Dias 1–7 e <= 6 vivos)
  stepAgentMoodAndMentalBreak(agent, world, simDt, rng, aliveHumansCount, (type, msg, target) =>
    withBackstageCause(
      'social',
      'mood_or_mental_event',
      {
        actorId: agent.id,
        villageId: agent.villageId,
        time: world.time,
        summary: msg,
        data: { eventType: type },
      },
      () => pushWorldEvent(world, type, msg, target)
    )
  );

  // Morte por velhice ou fome extrema — dispara Luto nos entes queridos, sucessão de clã e reposição de vagas
  if (agent.age >= agent.maxAge) {
    agent.alive = false;
    agent.isInsideHouse = false;
    packAgentCampTent(agent);
    registerWorldCorpse(world, {
      entityId: agent.id,
      kind: 'human',
      x: agent.x,
      y: agent.y,
    });
    agent.vx = 0;
    agent.vy = 0;
    withBackstageCause(
      'social',
      'agent_died_old_age',
      {
        actorId: agent.id,
        villageId: agent.villageId,
        time: world.time,
        summary: `${agent.name} descansou em paz aos ${Math.floor(agent.age)} anos`,
        data: { age: Math.floor(agent.age) },
      },
      () => {
        addDiaryEntry(
          agent,
          world.time,
          `Partiu em paz após uma longa vida aos ${Math.floor(agent.age)} anos.`,
          'loss'
        );
        notifyProtagonistEvent(
          world,
          agent,
          'death',
          `${agent.name} descansou em paz aos ${Math.floor(agent.age)} anos.`
        );
        handleAgentLoss(
          agent,
          world,
          (type, msg, target, crest) => pushWorldEvent(world, type, msg, target, crest),
          { deathCause: 'natural', rng }
        );
        handleGuildPartyMemberLoss(world, agent.id, 'velhice', (type, msg, target) =>
          pushWorldEvent(world, type, msg, target)
        );
        updateVillageProfessions(world, (type, msg, target) =>
          pushWorldEvent(world, type, msg, target)
        );
        pushWorldEvent(
          world,
          'death',
          `${agent.name} descansou em paz aos ${Math.floor(agent.age)} anos.`,
          { agentId: agent.id, x: agent.x, y: agent.y }
        );
      }
    );
    return;
  }
  if (!agent.unconscious && agent.needs.health <= 0) {
    const condKind = agent.condition?.kind;
    const isStarvation = agent.needs.hunger >= 95 && !condKind;
    const deathCause =
      condKind === 'winter_fever'
        ? 'febre de inverno'
        : condKind === 'swamp_rot'
          ? 'podridão do pântano'
          : condKind === 'wound_severe'
            ? 'ferimentos graves'
            : isStarvation
              ? 'fome extrema'
              : 'doença ou exaustão';
    const diaryCause =
      condKind === 'winter_fever'
        ? 'Não resistiu à febre de inverno'
        : condKind === 'swamp_rot'
          ? 'Sucumbiu à podridão do pântano'
          : condKind === 'wound_severe'
            ? 'Não resistiu aos ferimentos graves'
            : isStarvation
              ? 'Não resistiu à fome extrema'
              : 'Não resistiu à enfermidade';
    agent.alive = false;
    agent.unconscious = false;
    agent.unconsciousTimer = 0;
    agent.deathSaves = null;
    agent.downedByLabel = null;
    agent.isInsideHouse = false;
    packAgentCampTent(agent);
    registerWorldCorpse(world, {
      entityId: agent.id,
      kind: 'human',
      x: agent.x,
      y: agent.y,
    });
    agent.vx = 0;
    agent.vy = 0;
    withBackstageCause(
      condKind ? 'medicine' : 'social',
      isStarvation ? 'agent_died_starvation' : 'agent_died_illness',
      {
        actorId: agent.id,
        villageId: agent.villageId,
        time: world.time,
        summary: `${agent.name} faleceu de ${deathCause} aos ${Math.floor(agent.age)} anos`,
        data: { deathCause, condKind: condKind ?? null },
      },
      () => {
        addDiaryEntry(
          agent,
          world.time,
          `${diaryCause} aos ${Math.floor(agent.age)} anos.`,
          'loss'
        );
        notifyProtagonistEvent(
          world,
          agent,
          'death',
          `${agent.name} faleceu de ${deathCause} aos ${Math.floor(agent.age)} anos.`
        );
        handleAgentLoss(
          agent,
          world,
          (type, msg, target, crest) => pushWorldEvent(world, type, msg, target, crest),
          {
            deathCause:
              condKind === 'wound_severe'
                ? 'downed'
                : isStarvation
                  ? 'starvation'
                  : 'disease',
            rng,
          }
        );
        handleGuildPartyMemberLoss(world, agent.id, deathCause, (type, msg, target) =>
          pushWorldEvent(world, type, msg, target)
        );
        updateVillageProfessions(world, (type, msg, target) =>
          pushWorldEvent(world, type, msg, target)
        );
        pushWorldEvent(
          world,
          'death',
          `${agent.name} faleceu de ${deathCause} aos ${Math.floor(agent.age)} anos.`,
          { agentId: agent.id, x: agent.x, y: agent.y }
        );
      }
    );
    return;
  }

  checkProtagonistDanger(world, agent);

  // Blindagem de partyId e missão diplomática (v0.25.3 / v0.28.0c): mantém necessidades vitais passivas, timers e morte/inconsciência,
  // delegando integralmente movimento, descanso, fuga e combate ao stepAdventurerParties / diplomacy.
  if (agent.partyId || agent.diplomaticMission || agent.vendettaMission) {
    return;
  }

  // Recolhimento noturno ou interrupção de emergência
  agent.thoughtCooldown = Math.max(0, agent.thoughtCooldown - simDt);
  if (
    agent.thoughtCooldown <= 0 &&
    agent.action !== 'eating' &&
    agent.action !== 'resting' &&
    agent.action !== 'discovering' &&
    agent.action !== 'fleeing'
  ) {
    const raidThreatActive =
      Boolean(world.activeGoblinRaid) &&
      world.agents.some(
        (g) =>
          g.alive &&
          g.species === 'goblin' &&
          !isNemesisHidden(g, world) &&
          g.goblinRaidState === 'raiding' &&
          Math.hypot(g.x - village.centerX, g.y - village.centerY) <= 580
      );
    const monsterThreatActive = (world.monsters ?? []).some(
      (m) =>
        m.state !== 'dead' &&
        m.hp > 0 &&
        Math.hypot(m.x - village.centerX, m.y - village.centerY) <= 560
    );
    const defendingLiveTarget =
      agent.action === 'defending' &&
      Boolean(agent.targetId) &&
      (raidThreatActive ||
        monsterThreatActive ||
        (world.monsters ?? []).some(
          (m) => m.id === agent.targetId && m.state !== 'dead' && m.hp > 0
        ) ||
        world.animals.some(
          (an) => an.id === agent.targetId && an.state !== 'dead' && an.health > 0
        ));
    if (
      night &&
      agent.action !== 'delivering' &&
      !defendingLiveTarget
    ) {
      chooseNextAction(world, agent, rng);
      agent.thoughtCooldown = 2.0;
      return;
    }
    const stallFoodAvail =
      (getCompletedMarketStall(world, village.id)?.stallFood ?? 0) > 0 &&
      (agent.coins ?? 0) >= RATION_PRICE;
    const bagRationsAvail = (ensureAgentBag(agent).travelRations ?? 0) > 0;
    const inWildernessNow = isPointInWilderness(world, agent.x, agent.y);
    const alreadySeekingWildFood =
      inWildernessNow &&
      agent.needs.hunger < 78 &&
      (agent.action === 'hunting' || agent.action === 'foraging');
    const hungerReturnThreshold = agent.action === 'exploring' ? 62 : 78;
    if (
      !defendingLiveTarget &&
      agent.needs.hunger >= hungerReturnThreshold &&
      (bagRationsAvail ||
        agent.carryingFood > 0 ||
        (!alreadySeekingWildFood && (village.food > 0 || stallFoodAvail || inWildernessNow)))
    ) {
      chooseNextAction(world, agent, rng);
      agent.thoughtCooldown = 1.5;
      return;
    }
    if (!defendingLiveTarget && agent.needs.energy <= 15) {
      chooseNextAction(world, agent, rng);
      agent.thoughtCooldown = 1.5;
      return;
    }
  }

  const moveSpeed = getAgentSpeed(agent, world);

  // Checagem periódica leve de saque no percurso (<= 145px, somente deslocamento rotineiro)
  tryPeriodicEnRouteLootPickup(world, agent, village, night, simDt);

  switch (agent.action) {
    case 'discovering': {
      agent.vx = 0;
      agent.vy = 0;
      agent.actionTimer -= simDt;
      agent.actionProgress += simDt * 5;
      if (agent.actionTimer <= 0) {
        chooseNextAction(world, agent, rng);
      }
      break;
    }

    case 'eating': {
      if (agent.targetPos) {
        const dist = moveTowardWithBridge(
          agent,
          agent.targetPos.x,
          agent.targetPos.y,
          moveSpeed,
          simDt,
          world
        );
        if (dist <= 24) {
          agent.targetPos = null;
          const targetStruct = agent.targetId
            ? world.structures.find((s) => s.id === agent.targetId)
            : undefined;
          const targetVillage =
            (targetStruct?.villageId
              ? world.villages.find((v) => v.id === targetStruct.villageId)
              : undefined) ??
            world.villages
              .filter(
                (v) =>
                  !areVillagesAtWar(world, village.id, v.id) &&
                  Math.hypot(agent.x - v.centerX, agent.y - v.centerY) <= 320
              )
              .sort(
                (a, b) =>
                  Math.hypot(agent.x - a.centerX, agent.y - a.centerY) -
                  Math.hypot(agent.x - b.centerX, agent.y - b.centerY)
              )[0] ??
            village;
          const eatingVillage = areVillagesAtWar(world, village.id, targetVillage.id)
            ? village
            : targetVillage;
          const marketStall =
            targetStruct?.kind === 'market_stall'
              ? targetStruct
              : getCompletedMarketStall(world, eatingVillage.id);
          if (agent.carryingFood > 0) {
            const eatAmt = Math.min(1, agent.carryingFood);
            agent.carryingFood -= 1;
            if (agent.carryingFood <= 0) {
              agent.carryingFood = 0;
              agent.carryingMeat = false;
            }
            recordLedgerFlow('food', 'consumed', 'agent_carry', 'external', eatAmt, 'eat_carry', {
              entityId: agent.id,
              villageId: agent.villageId,
              time: world.time,
            });
            agent.heldItem = 'food';
            agent.actionLabel = 'Comendo';
            agent.actionTimer = 2.4;
          } else if (
            marketStall &&
            agent.targetId === marketStall.id &&
            tryBuyReinforcedRation(agent, marketStall)
          ) {
            agent.heldItem = 'food';
            agent.actionLabel = 'Comendo ração reforçada';
            agent.actionTimer = 2.4;
            agent.needs.energy = Math.min(100, agent.needs.energy + 8);
            agent.needs.health = Math.min(100, agent.needs.health + 5);
            syncAgentHpFromHealthPct(agent);
          } else if (eatingVillage.food > 0) {
            const eatV = Math.min(1, eatingVillage.food);
            eatingVillage.food -= 1;
            recordLedgerFlow('food', 'consumed', 'village_stock', 'external', eatV, 'eat_village', {
              entityId: agent.id,
              villageId: eatingVillage.id,
              time: world.time,
            });
            agent.heldItem = 'food';
            agent.actionLabel =
              eatingVillage.id === village.id
                ? 'Comendo junto à fogueira'
                : `Comendo em ${eatingVillage.name}`;
            agent.actionTimer = 2.6;
          } else {
            chooseNextAction(world, agent, rng);
          }
        }
      } else {
        agent.vx = 0;
        agent.vy = 0;
        agent.heldItem = 'food';
        agent.actionTimer -= simDt;
        agent.needs.hunger = Math.max(0, agent.needs.hunger - 22 * simDt);
        if (agent.actionTimer <= 0 || agent.needs.hunger <= 8) {
          agent.needs.hunger = Math.max(0, agent.needs.hunger - 12);
          addMoodMemory(agent, 'good_meal', world.time.totalDays);
          chooseNextAction(world, agent, rng);
        }
      }
      break;
    }

    case 'resting': {
      // Nunca deixar aldeão morrer de fome extrema indo/ficando em abrigo quando há comida na vila ou ração na bolsa
      if (
        agent.needs.hunger >= 90 &&
        !agent.unconscious &&
        (village.food > 0 || (agent.bag?.travelRations ?? 0) > 0)
      ) {
        if (agent.isInsideHouse) exitHouseIfInside(world, agent);
        if (agent.activeCamp) packAgentCampTent(agent);
        chooseNextAction(world, agent, rng);
        break;
      }
      if (agent.targetPos) {
        const dist = moveTowardWithBridge(
          agent,
          agent.targetPos.x,
          agent.targetPos.y,
          moveSpeed,
          simDt,
          world
        );
        if (dist <= 22) {
          agent.targetPos = null;
          agent.heldItem = 'none';
          const targetHouse = agent.targetId?.startsWith('str_')
            ? world.structures.find(
                (s) =>
                  s.id === agent.targetId &&
                  s.kind === 'house' &&
                  s.complete &&
                  !s.upgrading
              )
            : undefined;
          if (targetHouse && getHouseSleepingCount(world, targetHouse.id) < targetHouse.capacity) {
            agent.isInsideHouse = true;
            agent.targetId = targetHouse.id;
            agent.x = targetHouse.x;
            agent.y = targetHouse.y + 8;
            agent.vx = 0;
            agent.vy = 0;
            agent.actionLabel = night
              ? targetHouse.id === agent.homeId
                ? 'Dormindo dentro de casa'
                : 'Dormindo em abrigo livre'
              : targetHouse.id === agent.homeId
                ? 'Descansando em casa'
                : 'Descansando em abrigo livre';
          } else if (targetHouse) {
            // Casa lotou no caminho: busca próximo abrigo na hierarquia (família / outra casa / fogueira)
            const fallback = pickRestDestination(
              world,
              agent,
              village,
              getCampfire(world, agent.villageId),
              rng
            );
            agent.isInsideHouse = false;
            agent.targetId = fallback.targetId;
            if (fallback.isHomeDoor && fallback.targetId) {
              agent.targetPos = { x: fallback.x, y: fallback.y };
              agent.actionLabel = fallback.label;
            } else {
              const distFallback = Math.hypot(fallback.x - agent.x, fallback.y - agent.y);
              if (distFallback > 36) {
                agent.targetPos = { x: fallback.x, y: fallback.y };
              }
              agent.actionLabel = night
                ? getCampfire(world, agent.villageId)
                  ? 'Dormindo junto à fogueira'
                  : 'Dormindo na clareira'
                : isNearCompletedWaterWell(world, agent.villageId, fallback.x, fallback.y, 120)
                  ? 'Descansando junto ao poço'
                  : 'Descansando';
            }
          } else {
            agent.isInsideHouse = false;
            agent.actionLabel = night
              ? getCampfire(world, agent.villageId)
                ? 'Dormindo junto à fogueira'
                : 'Dormindo na clareira'
              : isNearCompletedWaterWell(world, agent.villageId, agent.x, agent.y, 120)
                ? 'Descansando junto ao poço'
                : 'Descansando';
          }
        }
      } else {
        agent.vx = 0;
        agent.vy = 0;
        agent.heldItem = 'none';

        // Descanso Longo D&D dentro da barraca montável (prepara carne crua ou ração, imune a emboscadas)
        if (agent.activeCamp) {
          performCampLongRestMeal(world, agent);
          resetRelentlessEndurance(agent);
          agent.needs.energy = Math.min(100, agent.needs.energy + 15 * simDt);
          if (agent.needs.hunger < 75 && agent.needs.health < 100) {
            agent.needs.health = Math.min(100, agent.needs.health + 2.2 * simDt);
            syncAgentHpFromHealthPct(agent);
          }
          agent.actionProgress += simDt * 2.0;

          if (!night && agent.needs.energy >= 90 && agent.needs.health >= 86) {
            packAgentCampTent(agent);
            chooseNextAction(world, agent, rng);
          } else if (agent.needs.hunger >= 85) {
            packAgentCampTent(agent);
            chooseNextAction(world, agent, rng);
          }
          break;
        }

        // Emboscada noturna ao dormir ao relento (sem casa e sem barraca) fora da zona segura de qualquer vila
        if (night && !agent.isInsideHouse && !isPointInAnyVillageChunk(world, agent.x, agent.y)) {
          const ambusher = tryTriggerNightAmbush(agent, world, rng, (t, msg, tgt) =>
            pushWorldEvent(world, t, msg, tgt)
          );
          if (ambusher) {
            break;
          }
        }

        const nearWell =
          !agent.isInsideHouse &&
          isNearCompletedWaterWell(world, agent.villageId, agent.x, agent.y, 120);
        const nearOutpost =
          !agent.isInsideHouse &&
          isNearCompletedOutpost(world, agent.x, agent.y, 120, agent.villageId);
        const activeHouseId = agent.isInsideHouse
          ? agent.targetId?.startsWith('str_')
            ? agent.targetId
            : agent.homeId
          : undefined;
        const activeHouse = activeHouseId
          ? world.structures.find(
              (s) => s.id === activeHouseId && s.complete && !s.upgrading
            )
          : undefined;

        if (agent.isInsideHouse && !activeHouse) {
          exitHouseIfInside(world, agent);
          chooseNextAction(world, agent, rng);
          break;
        }

        // Benefícios reais por nível de casa (Lv.1 / Lv.2 / Lv.3), Posto Avançado e Poço da Aldeia
        const houseLevel = activeHouse?.level ?? 1;
        const recoveryRate = agent.isInsideHouse
          ? houseLevel >= 3
            ? 19.8
            : houseLevel === 2
              ? 16.8
              : 14.0
          : nearOutpost
            ? 14.2
            : nearWell
              ? 12.6
              : 10.5;
        const hpRegenRate = agent.isInsideHouse
          ? houseLevel >= 3
            ? 1.85
            : houseLevel === 2
              ? 1.35
              : 0.9
          : nearOutpost
            ? 2.0
            : nearWell
              ? 0.65
              : 0;

        agent.needs.energy = Math.min(100, agent.needs.energy + recoveryRate * simDt);
        if (hpRegenRate > 0 && agent.needs.hunger < (nearWell ? 70 : 68) && agent.needs.health < 100) {
          agent.needs.health = Math.min(100, agent.needs.health + hpRegenRate * simDt);
          syncAgentHpFromHealthPct(agent);
        }
        agent.actionProgress += simDt * 2.0;

        if (!night && (agent.needs.energy >= 86 || agent.needs.hunger >= 78)) {
          if (agent.isInsideHouse || nearOutpost) {
            resetRelentlessEndurance(agent);
          }
          if (!agent.isInsideHouse && !nearOutpost && agent.actionLabel.includes('Dormindo')) {
            addMoodMemory(agent, 'slept_outdoors', world.time.totalDays);
          }
          exitHouseIfInside(world, agent);
          chooseNextAction(world, agent, rng);
        } else if (
          night &&
          agent.needs.hunger >= 85 &&
          (village.food > 0 ||
            ((getCompletedMarketStall(world, village.id)?.stallFood ?? 0) > 0 &&
              agent.coins >= RATION_PRICE))
        ) {
          exitHouseIfInside(world, agent);
          chooseNextAction(world, agent, rng);
        }
      }
      break;
    }

    case 'socializing': {
      agent.actionTimer -= simDt;
      if (agent.targetPos) {
        const dist = moveTowardWithBridge(
          agent,
          agent.targetPos.x,
          agent.targetPos.y,
          moveSpeed * 0.85,
          simDt,
          world
        );
        if (dist <= 20) {
          agent.targetPos = null;
          agent.vx = 0;
          agent.vy = 0;
        }
      } else {
        agent.vx = 0;
        agent.vy = 0;
        agent.needs.energy = Math.min(100, agent.needs.energy + 3.2 * simDt);
        agent.actionProgress += simDt * 3.0;
      }
      if (agent.actionTimer <= 0) {
        chooseNextAction(world, agent, rng);
      }
      break;
    }

    case 'delivering': {
      if (!agent.targetPos) {
        chooseNextAction(world, agent, rng);
        break;
      }
      const dist = moveTowardWithBridge(
        agent,
        agent.targetPos.x,
        agent.targetPos.y,
        moveSpeed,
        simDt,
        world
      );
      if (dist <= 32) {
        const marketStall = getCompletedMarketStall(world, village.id);
        const forge = getCompletedBlacksmithForge(world, village.id);
        settleAgentDelivery(agent, village, marketStall, world, rng, (t, msg, tgt) =>
          pushWorldEvent(world, t, msg, tgt)
        );
        agent.carryingMeat = false;
        tryRepairEquipmentAtForge(agent, forge, marketStall, world);
        tryAutonomousGearUpgrade(agent, marketStall, world, rng, (t, msg, tgt) =>
          pushWorldEvent(world, t, msg, tgt)
        );
        tryBuyExpeditionSupplies(agent, marketStall, world, (t, msg, tgt) =>
          pushWorldEvent(world, t, msg, tgt)
        );
        chooseNextAction(world, agent, rng);
      }
      break;
    }

    case 'trading': {
      if (agent.targetId === 'caravan') {
        const caravan = world.merchantCaravan;
        if (!caravan || caravan.phase !== 'parked' || caravan.travelerAlive === false) {
          chooseNextAction(world, agent, rng);
          break;
        }
        const tx = agent.targetPos?.x ?? caravan.x + 38;
        const ty = agent.targetPos?.y ?? caravan.y + 18;
        const dist = moveTowardWithBridge(
          agent,
          tx,
          ty,
          moveSpeed * 0.92,
          simDt,
          world
        );
        if (dist <= 32) {
          agent.vx = 0;
          agent.vy = 0;
          agent.facing = caravan.x >= agent.x ? 1 : -1;
          agent.actionTimer -= simDt;
          agent.actionProgress += simDt * 3.4;
          if (agent.actionTimer <= 0) {
            tradeAgentWithCaravan(agent, world, rng, (t, msg, tgt) =>
              pushWorldEvent(world, t, msg, tgt)
            );
            grantMasteryXp(agent, 3, world, (t, msg, tgt) => pushWorldEvent(world, t, msg, tgt));
            chooseNextAction(world, agent, rng);
          }
        }
        break;
      }

      const stall = world.structures.find(
        (s) => s.id === agent.targetId && s.kind === 'market_stall' && s.complete
      );
      if (!stall || !agent.targetPos) {
        chooseNextAction(world, agent, rng);
        break;
      }
      agent.actionTimer -= simDt;
      const dist = moveTowardWithBridge(
        agent,
        agent.targetPos.x,
        agent.targetPos.y,
        moveSpeed * 0.88,
        simDt,
        world
      );
      if (dist <= 24) {
        agent.vx = 0;
        agent.vy = 0;
        agent.facing = stall.x >= agent.x ? 1 : -1;
        agent.actionProgress += simDt * 3.4;
      }
      if (agent.actionTimer <= 0) {
        if ((stall.stallPelts ?? 0) > 0 && rng() < 0.55) {
          const prevSP = stall.stallPelts ?? 0;
          stall.stallPelts = Math.max(0, prevSP - 1);
          recordLedgerFlow('pelts', 'consumed', 'stall', 'external', prevSP - stall.stallPelts, 'stall_merchant_sell_pelt', {
            entityId: agent.id,
            villageId: stall.villageId,
            time: world.time,
          });
          stall.stallCoins = (stall.stallCoins ?? 0) + 4;
          agent.coins = (agent.coins ?? 0) + 1;
          recordCoinDelta('stall_trade', 5);
        }
        grantMasteryXp(agent, 4, world, (t, msg, tgt) => pushWorldEvent(world, t, msg, tgt));
        tryAutonomousGearUpgrade(agent, stall, world, rng, (t, msg, tgt) =>
          pushWorldEvent(world, t, msg, tgt)
        );
        chooseNextAction(world, agent, rng);
      }
      break;
    }

    case 'foraging': {
      const node = world.resources.find(
        (r) =>
          r.id === agent.targetId &&
          (r.kind === 'berry_bush' || r.kind === 'fruit_tree') &&
          r.amount > 0
      );
      if (!node) {
        chooseNextAction(world, agent, rng);
        break;
      }
      const isFruitTree = node.kind === 'fruit_tree';
      const standOffset = isFruitTree ? 28 : 18;
      const dist = moveTowardWithBridge(
        agent,
        node.x + (agent.x < node.x ? -standOffset : standOffset),
        node.y + (isFruitTree ? 12 : 8),
        moveSpeed,
        simDt,
        world
      );
      if (dist <= (isFruitTree ? 30 : 24)) {
        agent.vx = 0;
        agent.vy = 0;
        agent.facing = node.x >= agent.x ? 1 : -1;
        agent.actionTimer += simDt * workMult;
        agent.actionProgress += simDt * 5.2;
        if (agent.actionTimer >= 2.0) {
          agent.actionTimer = 0;
          node.amount = Math.max(0, node.amount - 1);
          node.hitFlash = 0.28;
          node.shakeTimer = 0.3;
          const forageYield = isFruitTree ? 3 : 2;
          agent.carryingFood += forageYield;
          recordLedgerFlow('food', 'created', 'external', 'agent_carry', forageYield, 'forage', {
            entityId: agent.id,
            villageId: agent.villageId,
            time: world.time,
          });
          if (rng() < 0.32) {
            addMaterialToBag(agent, 'fiber', 1);
          }
          world.pendingSounds.push('forage');
          pushVisualEffect(world, {
            kind: 'forage_leaves',
            x: node.x,
            y: node.y - (isFruitTree ? 46 : 16),
          });
          if (
            agent.carryingFood >= 4 ||
            node.amount === 0 ||
            (agent.needs.hunger >= 78 && agent.carryingFood > 0)
          ) {
            chooseNextAction(world, agent, rng);
          }
        }
      }
      break;
    }

    case 'fishing': {
      if (!agent.targetPos) {
        chooseNextAction(world, agent, rng);
        break;
      }
      const dist = moveTowardWithBridge(
        agent,
        agent.targetPos.x,
        agent.targetPos.y,
        moveSpeed,
        simDt,
        world
      );
      if (dist <= 18) {
        agent.vx = 0;
        agent.vy = 0;
        agent.heldItem = 'fishing_rod';
        agent.actionTimer += simDt * workMult;
        agent.actionProgress += simDt * 3.4;

        // Onda suave na água enquanto pesca
        if (Math.floor((agent.actionProgress - simDt * 3.4) * 0.5) < Math.floor(agent.actionProgress * 0.5)) {
          pushVisualEffect(world, {
            kind: 'water_ripple',
            x: agent.x + agent.facing * 26,
            y: agent.y + 6,
          });
        }

        const isWinter = world.time.season === 'Inverno';
        const fishDuration = isWinter ? 4.2 : 3.2;
        if (agent.actionTimer >= fishDuration) {
          agent.actionTimer = 0;
          const baseFishYield = agent.profession === 'Pescador' ? 3 : 2;
          const fishYield = isWinter ? Math.max(1, baseFishYield - 1) : baseFishYield;
          agent.carryingFood += fishYield;
          recordLedgerFlow('food', 'created', 'external', 'agent_carry', fishYield, 'fishing', {
            entityId: agent.id,
            villageId: agent.villageId,
            time: world.time,
          });
          world.pendingSounds.push('splash');
          if (agent.profession === 'Pescador') {
            grantMasteryXp(agent, 4, world, (type, msg, target) =>
              pushWorldEvent(world, type, msg, target)
            );
          }
          if (agent.carryingFood >= 4) {
            chooseNextAction(world, agent, rng);
          }
        }
      }
      break;
    }

    case 'farming': {
      const plot = world.farmPlots.find((p) => p.id === agent.targetId);
      if (!plot) {
        chooseNextAction(world, agent, rng);
        break;
      }
      const dist = moveTowardWithBridge(
        agent,
        plot.x,
        plot.y + 12,
        moveSpeed,
        simDt,
        world
      );
      if (dist <= 26) {
        agent.vx = 0;
        agent.vy = 0;
        agent.heldItem = 'hoe';
        agent.actionTimer += simDt * workMult;
        agent.actionProgress += simDt * 5.8;

        if (agent.actionTimer >= 2.2) {
          agent.actionTimer = 0;
          if (plot.stage === 'ripe') {
            const cropYield = agent.profession === 'Fazendeiro' ? 5 : 3;
            const cropKinds: Array<'wheat' | 'greens' | 'roots'> = ['wheat', 'greens', 'roots'];
            agent.carryingFood += cropYield;
            recordLedgerFlow('food', 'created', 'external', 'agent_carry', cropYield, 'farming_harvest', {
              entityId: agent.id,
              villageId: agent.villageId,
              time: world.time,
            });
            plot.stage = world.time.season === 'Inverno' ? 'empty' : 'planted';
            plot.growth = world.time.season === 'Inverno' ? 0 : 10;
            plot.tended = 75;
            if (world.time.season !== 'Inverno') {
              plot.cropKind = cropKinds[Math.floor(rng() * cropKinds.length) % cropKinds.length];
            }
            world.pendingSounds.push('forage');
            if (agent.profession === 'Fazendeiro') {
              grantMasteryXp(agent, 7, world, (type, msg, target) =>
                pushWorldEvent(world, type, msg, target)
              );
            }
            withBackstageCause(
              'economy',
              'farming_harvest',
              {
                actorId: agent.id,
                villageId: agent.villageId,
                time: world.time,
                summary: `${agent.name} colheu safra (${cropYield} comida)`,
                data: { cropYield, profession: agent.profession },
              },
              () => {
                pushWorldEvent(
                  world,
                  'harvest',
                  `${agent.name} colheu uma safra farta na horta da aldeia.`,
                  { agentId: agent.id, x: plot.x, y: plot.y }
                );
              }
            );
            chooseNextAction(world, agent, rng);
          } else if (plot.stage === 'empty') {
            const cropKinds: Array<'wheat' | 'greens' | 'roots'> = ['wheat', 'greens', 'roots'];
            plot.stage = 'planted';
            plot.growth = 10;
            plot.tended = 100;
            plot.cropKind = cropKinds[Math.floor(rng() * cropKinds.length) % cropKinds.length];
            world.pendingSounds.push('forage');
            if (agent.profession === 'Fazendeiro') {
              grantMasteryXp(agent, 4, world, (type, msg, target) =>
                pushWorldEvent(world, type, msg, target)
              );
            }
            chooseNextAction(world, agent, rng);
          } else {
            plot.tended = 100;
            plot.growth = Math.min(100, plot.growth + 10);
            if (plot.growth >= 100) plot.stage = 'ripe';
            world.pendingSounds.push('forage');
            if (agent.profession === 'Fazendeiro') {
              grantMasteryXp(agent, 3, world, (type, msg, target) =>
                pushWorldEvent(world, type, msg, target)
              );
            }
            chooseNextAction(world, agent, rng);
          }
        }
      }
      break;
    }

    case 'healing': {
      const patient = world.agents.find(
        (a) =>
          a.id === agent.targetId &&
          isValidHealingAlly(agent, a, world) &&
          !a.diplomaticMission &&
          !a.vendettaMission &&
          !a.partyId
      );
      const patientFarInCombat =
        Boolean(patient) &&
        !patient!.unconscious &&
        patient!.action === 'hunting' &&
        Math.hypot(patient!.x - village.centerX, patient!.y - village.centerY) > 260;
      if (
        !patient ||
        patientFarInCombat ||
        (!patient.unconscious && (patient.healCooldown ?? 0) > 0) ||
        (!patient.unconscious && !patient.condition && patient.needs.health >= 94 && patient.needs.energy >= 72)
      ) {
        chooseNextAction(world, agent, rng);
        break;
      }
      const dist = moveTowardWithBridge(
        agent,
        patient.x + (agent.x < patient.x ? -24 : 24),
        patient.y + 4,
        moveSpeed,
        simDt,
        world
      );
      if (dist <= 36) {
        agent.vx = 0;
        agent.vy = 0;
        agent.facing = patient.x >= agent.x ? 1 : -1;
        agent.heldItem = 'staff';
        agent.actionTimer += simDt;
        agent.actionProgress += simDt * 4.5;

        if (agent.actionTimer >= 1.6) {
          agent.actionTimer = 0;
          if (patient.unconscious) {
            const prevReviveHp = patient.hp;
            const inCombatRescue = Boolean(
              findImmediateHostileThreatNear(world, patient, 260) ||
                findImmediateHostileThreatNear(world, agent, 260)
            );
            recoverFromUnconscious(patient, world, rng, agent.name);
            const revivedHeal = Math.max(0, patient.hp - prevReviveHp);
            if (revivedHeal > 0) {
              recordMonsterCombatHeal(world, agent, patient, revivedHeal);
            }
            addMoodMemory(patient, 'rescued', world.time.totalDays);
            patient.healCooldown = 15;
            agent.magicHealCooldown = 6 + rng() * 2;
            world.pendingSounds.push('heal');
            pushVisualEffect(world, {
              kind: 'heal_sparkle',
              x: patient.x,
              y: patient.y - 24,
              color: '#F5D57A',
            });
            adjustAffinity(agent, patient, 10, world, 'heal');
            if (inCombatRescue) {
              grantCharacterXp(agent, 5, world, (type, msg, target) =>
                pushWorldEvent(world, type, msg, target)
              );
            }
            if (agent.profession === 'Curandeiro') {
              grantMasteryXp(agent, 8, world, (type, msg, target) =>
                pushWorldEvent(world, type, msg, target)
              );
            }
            chooseNextAction(world, agent, rng);
            break;
          }

          const hut = getCompletedHerbalistHut(world, village.id);
          const needsNaturalMed = shouldUseHerbalistMedicine(patient);
          const hasMedicine = Boolean(hut && (hut.medicineStock ?? 0) > 0);
          const canMagic =
            (hasMagicAffinity(agent) || agent.profession === 'Curandeiro') &&
            canUseMagicHeal(agent, patient);

          let power = agent.profession === 'Curandeiro' ? 18 * workMult : 12;
          let sparkleColor = '#F5D57A';

          if (needsNaturalMed && hasMedicine && hut) {
            // Medicina Natural (Botica): cura doenças/ferimentos graves e restaura bastante HP (sem exigir Afinidade Mágica)
            const prevMed = hut.medicineStock ?? 0;
            hut.medicineStock = Math.max(0, prevMed - 1);
            recordLedgerFlow('medicine', 'consumed', 'apothecary', 'external', prevMed - hut.medicineStock, 'heal_use_medicine', {
              entityId: patient.id,
              villageId: hut.villageId,
              time: world.time,
            });
            if (patient.condition) {
              patient.condition = null;
              addMoodMemory(patient, 'recovered_illness', world.time.totalDays);
            }
            power = Math.max(power, 28 * workMult);
            sparkleColor = '#5EEAD4';
          } else if (canMagic) {
            // Cura Mágica em emergência (HP < 65%), com bônus adicional para portadores de Afinidade Mágica
            agent.magicHealCooldown = 6 + rng() * 2;
            if (hasMagicAffinity(agent)) {
              power = Math.max(power, 22 * workMult);
            }
            sparkleColor = '#F5D57A';
          } else {
            // Cuidado restaurativo leve / fadiga (sem gastar magia)
            power = agent.profession === 'Curandeiro' ? 12 * workMult : 8;
          }

          const prevHp = patient.hp;
          patient.needs.health = Math.min(100, patient.needs.health + power);
          syncAgentHpFromHealthPct(patient);
          patient.needs.energy = Math.min(100, patient.needs.energy + power * 1.1);
          patient.healCooldown = 15;
          const effectiveHealed = Math.max(0, patient.hp - prevHp);
          if (effectiveHealed > 0) {
            recordMonsterCombatHeal(world, agent, patient, effectiveHealed);
          }
          const healedHp = Math.max(1, Math.round(effectiveHealed));
          pushCombatTextCue(world, {
            x: patient.x,
            y: patient.y - 34,
            text: `+${healedHp}`,
            outcome: 'heal',
            targetAgentId: patient.id,
          });
          world.pendingSounds.push('heal');
          pushVisualEffect(world, {
            kind: 'heal_sparkle',
            x: patient.x,
            y: patient.y - 24,
            color: sparkleColor,
          });
          adjustAffinity(agent, patient, 6, world, 'heal');
          if (agent.profession === 'Curandeiro') {
            grantMasteryXp(agent, 5, world, (type, msg, target) =>
              pushWorldEvent(world, type, msg, target)
            );
          }
          chooseNextAction(world, agent, rng);
        }
      }
      break;
    }

    case 'chopping': {
      const tree = world.resources.find(
        (r) =>
          r.id === agent.targetId &&
          r.kind === 'tree' &&
          r.treeStage === 'adult' &&
          r.amount > 0
      );
      if (!tree) {
        chooseNextAction(world, agent, rng);
        break;
      }
      const dist = moveTowardWithBridge(
        agent,
        tree.x + (agent.x < tree.x ? -32 : 32),
        tree.y + 10,
        moveSpeed,
        simDt,
        world
      );
      if (dist <= 32) {
        agent.vx = 0;
        agent.vy = 0;
        agent.facing = tree.x >= agent.x ? 1 : -1;
        agent.heldItem = 'axe';
        agent.actionTimer += simDt * workMult;
        agent.actionProgress += simDt * 6.5;

        const chopDuration = world.discoveries.tools ? 1.7 : 2.5;
        const woodYield = (world.discoveries.tools ? 2 : 1) + getRaceGatherBonus(agent, 'wood');

        if (agent.actionTimer >= chopDuration) {
          agent.actionTimer = 0;
          tree.amount = Math.max(0, tree.amount - 1);
          tree.hitFlash = 0.34;
          tree.shakeTimer = 0.36;
          agent.carryingWood += woodYield;
          recordLedgerFlow('wood', 'created', 'external', 'agent_carry', woodYield, 'chop_wood', {
            entityId: agent.id,
            villageId: agent.villageId,
            time: world.time,
          });
          const chopBiome = getChunkBiomeAt(tree.x, tree.y, world.map)?.theme;
          if (getBiomeTier(chopBiome) >= 2 && rng() < 0.45) {
            addMaterialToBag(agent, 'hardwood', 1);
          } else if (rng() < 0.16) {
            addMaterialToBag(agent, 'stone', 1);
          }
          world.pendingSounds.push('chop');
          pushVisualEffect(world, {
            kind: 'chop_chips',
            x: tree.x,
            y: tree.y - 26,
            color:
              tree.variant === 'amber'
                ? '#D18936'
                : tree.variant === 'ash'
                  ? '#7D746B'
                  : tree.variant === 'pine'
                    ? '#466D42'
                    : '#6C8E46',
          });

          if (tree.amount === 0) {
            tree.treeStage = 'falling';
            markResourceSpatialIndexDirty(world.resources);
            tree.fallProgress = 0;
            tree.fallDirection = agent.x <= tree.x ? 1 : -1;
            tree.regenTimer = 0;
            if (agent.profession === 'Construtor') {
              grantMasteryXp(agent, 3, world, (type, msg, target) =>
                pushWorldEvent(world, type, msg, target)
              );
            }
            pushVisualEffect(world, {
              kind: 'tree_fall',
              x: tree.x,
              y: tree.y - 34,
              color:
                tree.variant === 'amber'
                  ? '#D8933C'
                  : tree.variant === 'ash'
                    ? '#857C73'
                    : tree.variant === 'pine'
                      ? '#466D42'
                      : '#73984A',
            });
          }

          if (agent.carryingWood >= 4 || tree.amount === 0) {
            chooseNextAction(world, agent, rng);
          }
        }
      }
      break;
    }

    case 'hunting': {
      const prey = world.animals.find(
        (a) => a.id === agent.targetId && a.state !== 'dead'
      );
      if (agent.needs.health <= HUNTER_RETREAT_HEALTH_PCT) {
        if (prey && prey.aggroTargetId === agent.id) {
          prey.aggroTargetId = null;
        }
        agent.thought = 'Estou ferido demais, preciso recuar!';
        agent.speech = { text: 'Melhor recuar!', timer: 2.4, priority: 3 };
        chooseNextAction(world, agent, rng);
        break;
      }

      agent.actionTimer -= simDt;
      if (!prey || agent.actionTimer <= 0) {
        if (prey && prey.aggroTargetId === agent.id) {
          prey.aggroTargetId = null;
        }
        chooseNextAction(world, agent, rng);
        break;
      }

      const weapon = getHunterWeapon(agent);
      const isRangedHunt = weapon === 'bow' || weapon === 'crossbow';
      const preyAirborne = isAnimalAirborne(prey);

      // Caçador corpo a corpo desiste imediatamente se a ave alçou voo, evitando travamento embaixo dela
      if (preyAirborne && !isRangedHunt) {
        agent.targetId = null;
        agent.targetPos = null;
        const altPrey = findNearestHuntableAnimal(world, agent.x, agent.y, 520, agent);
        if (altPrey) {
          const altStats = getAnimalSpeciesStats(altPrey.species);
          agent.targetId = altPrey.id;
          agent.targetPos = { x: altPrey.x, y: altPrey.y };
          agent.actionLabel = `Caçando ${altStats.label}`;
          agent.actionTimer = 14;
        } else {
          chooseNextAction(world, agent, rng);
        }
        break;
      }

      const huntStance =
        isRangedHunt && !preyAirborne
          ? resolveArcherWeaponStance(agent, world, { extraTarget: prey })
          : 'bow';
      const useHuntDagger = isRangedHunt && !preyAirborne && huntStance === 'dagger';
      agent.heldItem = weapon;
      const attackRange = useHuntDagger
        ? SPEAR_HUNTER_RANGE
        : isRangedHunt
          ? BOW_HUNTER_RANGE
          : SPEAR_HUNTER_RANGE;

      if (isRangedHunt && !useHuntDagger) {
        stepRangedKiting(agent, prey.x, prey.y, attackRange, simDt, world, {
          kiteDist: RANGED_KITE_DISTANCE,
          kiteSpeed: Math.max(50, moveSpeed * 0.92),
          chaseSpeed: moveSpeed,
          stopDist: attackRange * 0.88,
        });
      } else {
        const currentDist = Math.hypot(prey.x - agent.x, prey.y - agent.y);
        if (currentDist > attackRange * 0.88) {
          moveTowardWithBridge(
            agent,
            prey.x,
            prey.y,
            moveSpeed,
            simDt,
            world
          );
        } else {
          agent.vx = 0;
          agent.vy = 0;
          agent.facing = prey.x >= agent.x ? 1 : -1;
        }
      }

      const distAfterMove = Math.hypot(prey.x - agent.x, prey.y - agent.y);

      if (distAfterMove <= attackRange && (agent.combatCooldown ?? 0) <= 0) {
        agent.facing = prey.x >= agent.x ? 1 : -1;
        agent.actionTimer = Math.max(agent.actionTimer, 5);
        agent.actionProgress += 2.6;
        const baseCd = weapon === 'bow' || weapon === 'crossbow' ? 1.45 : 1.35;
        agent.combatCooldown =
          agent.equipment?.specialItem?.effect === 'swift' ? baseCd * 0.82 : baseCd;

        const atkRes = resolveAgentWeaponAttack(agent, prey, weapon, world, rng, {
          implicitDagger: useHuntDagger,
        });
        const stats = getAnimalSpeciesStats(prey.species);

        // Ave atingida ou atacada no chão alça voo em pânico
        if (
          isFlightCapableBirdSpecies(prey.species) &&
          prey.health > 0 &&
          (prey.flightTimer ?? 0) <= 0
        ) {
          prey.state = 'fleeing';
          prey.flightTimer = 3.2 + rng() * 1.3;
          prey.altitude = Math.max(prey.altitude ?? 0, 10);
          prey.stateTimer = prey.flightTimer;
        }

        if (atkRes.damage > 0) {
          // v0.40.7 / v0.41.3: XP de combate por golpe apenas em caça perigosa (javali/urso)
          if (prey.species === 'boar' || prey.species === 'bear') {
            grantCharacterXp(agent, 1, world, (type, msg, target) =>
              pushWorldEvent(world, type, msg, target)
            );
          }
          if ((prey.species === 'boar' || prey.species === 'bear') && prey.health > 0) {
            prey.aggroTargetId = agent.id;
            prey.state = 'fighting';
            prey.stateTimer = 4.5;
            if (isRangedHunt) {
              prey.chargeTimer = 3.6;
            }
          }
        }

        if (prey.health <= 0) {
          prey.health = 0;
          prey.state = 'dead';
          prey.altitude = 0;
          prey.flightTimer = 0;
          prey.fadeTimer = 2.6;
          prey.aggroTargetId = null;
          prey.chargeTimer = 0;
          registerWorldCorpse(world, {
            entityId: prey.id,
            kind: 'animal',
            subKind: prey.species,
            x: prey.x,
            y: prey.y,
          });
          const huntBonus = getRaceGatherBonus(agent, 'hunting');
          const meatYield = getSeasonalMeatYield(prey.species, world.time.season) + huntBonus;
          const peltYield = getAnimalPeltYield(prey.species, huntBonus);
          agent.carryingFood += meatYield;
          recordLedgerFlow('food', 'created', 'external', 'agent_carry', meatYield, 'hunt', {
            entityId: agent.id,
            villageId: agent.villageId,
            time: world.time,
          });
          if (peltYield > 0) {
            agent.carryingPelts = (agent.carryingPelts ?? 0) + peltYield;
            recordLedgerFlow('pelts', 'created', 'external', 'agent_carry', peltYield, 'hunt', {
              entityId: agent.id,
              villageId: agent.villageId,
              time: world.time,
            });
          }
          agent.carryingMeat = true;
          world.pendingSounds.push('hunt');
          if (agent.profession === 'Caçador') {
            grantMasteryXp(agent, 12, world, (type, msg, target) =>
              pushWorldEvent(world, type, msg, target)
            );
          }
          grantCharacterXp(
            agent,
            stats.xpReward,
            world,
            (type, msg, target) => pushWorldEvent(world, type, msg, target)
          );

          // Troféu raro ao abater um javali bravo ou urso feroz
          withBackstageCause(
            'fauna',
            'hunt_kill',
            {
              actorId: agent.id,
              targetId: prey.id,
              villageId: agent.villageId,
              time: world.time,
              summary: `${agent.name} caçou um ${stats.label} (+${meatYield} carne, +${peltYield} peles)`,
              data: { species: prey.species, meatYield, peltYield, ranged: isRangedHunt },
            },
            () => {
              ensureAgentEquipment(agent);
              if (
                (prey.species === 'boar' || prey.species === 'bear') &&
                agent.equipment &&
                !agent.equipment.specialItem &&
                rng() < (prey.species === 'bear' ? 0.16 : 0.08)
              ) {
                const trophy = rollSpecialItem(world, rng);
                agent.equipment.specialItem = trophy;
                if (trophy.weaponKind && !isRangedHunt) {
                  agent.equipment.weaponKind = trophy.weaponKind;
                }
                if (trophy.effect === 'thorns' && !isRangedHunt) {
                  agent.equipment.hasShield = true;
                }
                addDiaryEntry(
                  agent,
                  world.time,
                  `Encontrou a relíquia ${trophy.name} após abater um ${stats.label} feroz.`,
                  'milestone'
                );
                notifyProtagonistEvent(
                  world,
                  agent,
                  'milestone',
                  `${agent.name} conquistou a relíquia ${trophy.name}!`
                );
              }

              pushWorldEvent(
                world,
                'hunt',
                `${agent.name} caçou um ${stats.label} e trouxe carne (+${meatYield}) e peles (+${peltYield}) para o bando.`,
                { agentId: agent.id, x: agent.x, y: agent.y }
              );
            }
          );
          chooseNextAction(world, agent, rng);
        }
      } else if (distAfterMove <= attackRange) {
        agent.actionProgress += simDt * 3.5;
      }
      break;
    }

    case 'exploring': {
      agent.actionTimer -= simDt;
      const emitEvent = (type: WorldEventType, msg: string, target?: WorldEventTarget) =>
        pushWorldEvent(world, type, msg, target);

      const monsters = world.monsters ?? [];
      const dungeons = world.dungeons ?? [];
      const nearbyAllies = world.agents.filter(
        (other) =>
          other.alive &&
          other.species === 'human' &&
          other.id !== agent.id &&
          !other.isInsideHouse &&
          other.lifeStage === 'adult' &&
          Math.hypot(other.x - agent.x, other.y - agent.y) < 180
      ).length;

      // Verifica se há um monstro perigoso próximo exigindo recuo tático ou engajamento oportunista
      // v0.40.7: Veteranos Nv. 4+ ignoram Slimes comuns passivos no trajeto (mas sempre reagem em autodefesa ou contra Rei Slime)
      let nearestThreat = null as (typeof monsters)[number] | null;
      let nearestThreatDist = 175;
      for (const m of monsters) {
        if (m.state === 'dead' || m.hp <= 0) continue;
        if (shouldIgnoreMonsterForExploration(agent, m)) continue;
        const d = Math.hypot(m.x - agent.x, m.y - agent.y);
        if (d < nearestThreatDist) {
          nearestThreatDist = d;
          nearestThreat = m;
        }
      }

      // Descanso Curto (Short Rest) em expedição: 1 ração de viagem -> ~30% HP quando sem ameaça imediata
      if ((agent.shortRestTimer ?? 0) > 0 && !nearestThreat) {
        agent.vx = 0;
        agent.vy = 0;
        agent.actionLabel = 'Descanso curto em expedição';
        agent.actionProgress += simDt * 2.2;
        break;
      }

      if (
        !nearestThreat &&
        !isPointInAnyVillageChunk(world, agent.x, agent.y) &&
        agent.needs.health <= 60 &&
        agent.needs.health > HUNTER_RETREAT_HEALTH_PCT &&
        (ensureAgentBag(agent).travelRations ?? 0) >= 1 &&
        consumeTravelRationCharge(agent)
      ) {
        const healAmt = Math.max(4, Math.round(agent.maxHp * 0.3));
        applyAgentHpDelta(agent, healAmt);
        agent.needs.energy = Math.min(100, agent.needs.energy + 12);
        agent.shortRestTimer = 3.0;
        agent.vx = 0;
        agent.vy = 0;
        agent.actionLabel = 'Descanso curto em expedição';
        pushCombatTextCue(world, {
          x: agent.x,
          y: agent.y - 26,
          text: `+${healAmt} HP`,
          outcome: 'heal',
          targetAgentId: agent.id,
        });
        break;
      }

      if (
        agent.needs.health <= HUNTER_RETREAT_HEALTH_PCT ||
        (nearestThreat && shouldAgentFleeMonster(agent, nearestThreat, nearbyAllies))
      ) {
        if (nearestThreat) {
          recordMonsterSightingRetreat(agent, nearestThreat, world, emitEvent);
          if (nearestThreat.aggroTargetId === agent.id && nearestThreatDist > 120) {
            nearestThreat.aggroTargetId = null;
          }
        }
        agent.action = 'wandering';
        agent.actionLabel = 'Recuando para a aldeia';
        agent.targetId = null;
        agent.targetPos = { x: village.centerX, y: village.centerY };
        agent.actionTimer = 6;
        agent.thought = nearestThreat?.isBoss
          ? `Avistei ${nearestThreat.name}! Preciso avisar a aldeia!`
          : 'Ameaça forte demais — melhor recuar!';
        agent.speech = {
          text: nearestThreat?.isBoss ? 'Um monstro colossal!' : 'Recuar!',
          timer: 2.6,
          priority: 3,
        };
        break;
      }

      // 1. Alvo é um baú de dungeon
      if (agent.targetId && agent.targetId.startsWith('dng_')) {
        const dungeon = dungeons.find((d) => d.id === agent.targetId && !d.chest.opened);
        if (!dungeon || agent.actionTimer <= 0) {
          chooseNextAction(world, agent, rng);
          break;
        }
        const distChest = moveTowardWithBridge(
          agent,
          dungeon.chest.x,
          dungeon.chest.y,
          moveSpeed,
          simDt,
          world
        );
        if (distChest <= 34) {
          const looted = tryLootDungeonChest(agent, dungeon, world, emitEvent);
          if (!looted) {
            // Ainda há guardião vivo: pivota para combatê-lo se compatível
            const guard = monsters.find(
              (m) =>
                m.state !== 'dead' &&
                m.hp > 0 &&
                (m.dungeonId === dungeon.id ||
                  Math.hypot(m.x - dungeon.chest.x, m.y - dungeon.chest.y) < 180)
            );
            if (guard && !shouldAgentFleeMonster(agent, guard, nearbyAllies)) {
              agent.targetId = guard.id;
              agent.targetPos = { x: guard.x, y: guard.y };
              agent.actionLabel = `Enfrentando ${guard.name}`;
              break;
            }
          }
          chooseNextAction(world, agent, rng);
        }
        break;
      }

      // 2. Alvo é um monstro (mon_*, boss_lich_*, min_* ou invocação divina)
      let targetMonster =
        agent.targetId && !agent.targetId.startsWith('dng_')
          ? monsters.find((m) => m.id === agent.targetId && m.state !== 'dead' && m.hp > 0) ?? null
          : null;

      if (!targetMonster && nearestThreat && !shouldAgentFleeMonster(agent, nearestThreat, nearbyAllies)) {
        targetMonster = nearestThreat;
        agent.targetId = nearestThreat.id;
        agent.actionLabel = `Enfrentando ${nearestThreat.name}`;
      }

      if (targetMonster) {
        const weapon = getHunterWeapon(agent);
        const isRangedMon = weapon === 'bow' || weapon === 'crossbow';
        const monStance = isRangedMon
          ? resolveArcherWeaponStance(agent, world, { extraTarget: targetMonster })
          : 'bow';
        const useMonDagger = isRangedMon && monStance === 'dagger';
        agent.heldItem = weapon;
        const attackRange = useMonDagger
          ? SPEAR_HUNTER_RANGE + 8
          : isRangedMon
            ? BOW_HUNTER_RANGE
            : SPEAR_HUNTER_RANGE + 8;

        if (isRangedMon && !useMonDagger) {
          stepRangedKiting(agent, targetMonster.x, targetMonster.y, attackRange, simDt, world, {
            kiteDist: RANGED_KITE_DISTANCE,
            kiteSpeed: Math.max(50, moveSpeed * 0.92),
            chaseSpeed: moveSpeed,
            stopDist: attackRange * 0.88,
          });
        } else {
          const distToMonster = Math.hypot(targetMonster.x - agent.x, targetMonster.y - agent.y);
          if (distToMonster > attackRange * 0.88) {
            moveTowardWithBridge(
              agent,
              targetMonster.x,
              targetMonster.y,
              moveSpeed,
              simDt,
              world
            );
          } else {
            agent.vx = 0;
            agent.vy = 0;
            agent.facing = targetMonster.x >= agent.x ? 1 : -1;
          }
        }

        const distAfter = Math.hypot(targetMonster.x - agent.x, targetMonster.y - agent.y);
        if (distAfter <= attackRange && (agent.combatCooldown ?? 0) <= 0) {
          agent.facing = targetMonster.x >= agent.x ? 1 : -1;
          agent.actionTimer = Math.max(agent.actionTimer, 8);
          agent.actionProgress += 2.6;
          const baseCd = weapon === 'bow' ? 1.45 : 1.35;
          agent.combatCooldown =
            agent.equipment?.specialItem?.effect === 'swift' ? baseCd * 0.82 : baseCd;

          resolveAgentAttackMonster(agent, targetMonster, weapon, world, rng, emitEvent, {
            implicitDagger: useMonDagger,
          });

          if (targetMonster.hp <= 0) {
            // Se caiu um saquinho de loot físico próximo, pivota para coletá-lo
            const droppedPouch = (world.lootPouches ?? []).find(
              (p) => !p.claimed && Math.hypot(p.x - targetMonster.x, p.y - targetMonster.y) < 120
            );
            // Se era guardião de uma dungeon com baú fechado, já pivota para saquear o baú
            const dng = targetMonster.dungeonId
              ? dungeons.find((d) => d.id === targetMonster.dungeonId && !d.chest.opened)
              : undefined;
            if (droppedPouch) {
              agent.action = 'looting';
              agent.targetId = droppedPouch.id;
              agent.targetPos = { x: droppedPouch.x, y: droppedPouch.y };
              agent.actionLabel = droppedPouch.isHighRarity
                ? 'Recolhendo saque lendário'
                : 'Recolhendo saque';
              agent.actionTimer = 10;
            } else if (dng) {
              agent.targetId = dng.id;
              agent.targetPos = { x: dng.chest.x, y: dng.chest.y };
              agent.actionLabel = `Saqueando ${dng.name}`;
              agent.actionTimer = 14;
            } else {
              chooseNextAction(world, agent, rng);
            }
          }
        } else if (distAfter <= attackRange) {
          agent.actionProgress += simDt * 3.2;
        }

        if (agent.actionTimer <= 0) {
          chooseNextAction(world, agent, rng);
        }
        break;
      }

      // 3. Reconhecimento / patrulha periférica
      if (!agent.targetPos || agent.actionTimer <= 0) {
        chooseNextAction(world, agent, rng);
        break;
      }
      const distScout = moveTowardWithBridge(
        agent,
        agent.targetPos.x,
        agent.targetPos.y,
        moveSpeed,
        simDt,
        world
      );
      // Se passou perto de um saquinho de loot no chão (<= 145px) e tem espaço, pivota para recolher
      const nearbyPouch =
        findImmediateHostileThreatNear(world, agent, 220) === null
          ? findNearbyCollectibleLootPouch(world, agent, EN_ROUTE_LOOT_RADIUS)
          : null;
      if (nearbyPouch) {
        agent.action = 'looting';
        agent.targetId = nearbyPouch.id;
        agent.targetPos = { x: nearbyPouch.x, y: nearbyPouch.y };
        agent.actionLabel = nearbyPouch.isHighRarity
          ? 'Recolhendo saque lendário'
          : 'Recolhendo saque';
        agent.actionTimer = 10;
        break;
      }
      // Se passou perto de um baú desprotegido durante a patrulha, pivota para abri-lo
      const openableDungeon = dungeons.find(
        (d) =>
          !d.chest.opened &&
          Math.hypot(d.chest.x - agent.x, d.chest.y - agent.y) < 160 &&
          !monsters.some(
            (m) =>
              m.state !== 'dead' &&
              m.hp > 0 &&
              Math.hypot(m.x - d.chest.x, m.y - d.chest.y) < 180
          )
      );
      if (openableDungeon) {
        agent.targetId = openableDungeon.id;
        agent.targetPos = { x: openableDungeon.chest.x, y: openableDungeon.chest.y };
        agent.actionLabel = `Saqueando ${openableDungeon.name}`;
        break;
      }
      if (distScout <= 24) {
        if (Math.hypot(agent.x - village.centerX, agent.y - village.centerY) > 900 && rng() < 0.25) {
          tryEstablishOutpostOnExpedition(world, agent, emitEvent);
        }
        chooseNextAction(world, agent, rng);
      }
      break;
    }

    case 'building': {
      const structure = world.structures.find(
        (s) => s.id === agent.targetId && !s.complete
      );
      if (!structure) {
        chooseNextAction(world, agent, rng);
        break;
      }
      const standX =
        structure.kind === 'house' || structure.kind === 'adventurer_guild'
          ? structure.x + (agent.x < structure.x ? -54 : 54)
          : structure.kind === 'blacksmith_forge'
            ? structure.x + (agent.x < structure.x ? -48 : 48)
            : structure.kind === 'market_stall'
              ? structure.x + (agent.x < structure.x ? -42 : 42)
              : structure.x + (agent.x < structure.x ? -32 : 32);
      const standY =
        structure.y +
        (structure.kind === 'house' || structure.kind === 'adventurer_guild'
          ? 30
          : structure.kind === 'blacksmith_forge'
            ? 26
            : 22);
      const dist = moveTowardWithBridge(
        agent,
        standX,
        standY,
        moveSpeed,
        simDt,
        world
      );
      if (dist <= 34) {
        agent.vx = 0;
        agent.vy = 0;
        agent.facing = structure.x >= agent.x ? 1 : -1;
        agent.actionProgress += simDt * 7.2;
        agent.actionTimer += simDt;

        if (agent.actionTimer >= 0.72) {
          agent.actionTimer = 0;
          world.pendingSounds.push('build');
          pushVisualEffect(world, {
            kind: 'build_dust',
            x: structure.x + (agent.x < structure.x ? -18 : 18),
            y: structure.y + 6,
          });
        }

        const baseBuildRate =
          structure.kind === 'water_well'
            ? 15.0
            : structure.kind === 'market_stall'
              ? 13.0
              : structure.kind === 'blacksmith_forge' || structure.kind === 'adventurer_guild'
                ? 11.5
                : structure.upgrading
                  ? 15.5
                  : 12.0;
        const buildRate = baseBuildRate * workMult;
        structure.buildProgress = Math.min(100, structure.buildProgress + buildRate * simDt);

        if (structure.buildProgress >= 100) {
          const wasUpgrade = structure.upgrading;
          structure.complete = true;
          structure.upgrading = false;
          structure.buildProgress = 100;

          withBackstageCause(
            'economy',
            wasUpgrade ? 'structure_upgraded' : 'structure_completed',
            {
              actorId: agent.id,
              targetId: structure.id,
              villageId: structure.villageId,
              time: world.time,
              summary: `${structure.name} (${structure.kind}) ${wasUpgrade ? 'reformada' : 'concluída'} por ${agent.name}`,
              data: { kind: structure.kind, level: structure.targetLevel, wasUpgrade },
            },
            () => {
              if (agent.profession === 'Construtor') {
                grantMasteryXp(agent, 18, world, (type, msg, target) =>
                  pushWorldEvent(world, type, msg, target)
                );
              }

              if (structure.kind === 'house') {
                structure.level = structure.targetLevel;
                structure.capacity =
                  structure.level >= 3
                    ? STONE_HOUSE_CAPACITY
                    : structure.level === 2
                      ? HOUSE_CAPACITY
                      : HUT_CAPACITY;
                if (structure.level >= 2) {
                  assignHouseBackyardKind(structure);
                }

                const structVillage =
                  world.villages.find((v) => v.id === structure.villageId) ??
                  getAgentVillage(world, agent);
                if (wasUpgrade && structure.level >= 3) {
                  const numMatch = structure.name.match(/\d+/);
                  const num = numMatch ? numMatch[0] : '';
                  structure.name = num ? `Casa de Pedra ${num}` : 'Casa de Pedra';
                  addDiaryEntry(
                    agent,
                    world.time,
                    `Ergueu as paredes de pedra de ${structure.name}, ampliando a moradia.`,
                    'milestone'
                  );
                  pushVillageHistory(
                    structVillage,
                    `Ano ${world.time.year}: ${structure.name} reformada em pedra por ${agent.name}.`
                  );
                } else if (wasUpgrade && structure.level === 2) {
                  const numMatch = structure.name.match(/\d+/);
                  const num = numMatch ? numMatch[0] : '';
                  structure.name = num ? `Casa de Madeira ${num}` : 'Casa de Madeira';
                  if (!world.discoveries.agriculture) {
                    world.eraLabel = 'Aldeia de Madeira';
                  }
                  addDiaryEntry(
                    agent,
                    world.time,
                    `Concluiu a reforma de ${structure.name} para madeira firme.`,
                    'milestone'
                  );
                  pushVillageHistory(
                    structVillage,
                    `Ano ${world.time.year}: ${structure.name} reformada em madeira por ${agent.name}.`
                  );
                } else {
                  if (structure.level === 2 && !world.discoveries.agriculture) {
                    world.eraLabel = 'Aldeia de Madeira';
                  }
                  addDiaryEntry(
                    agent,
                    world.time,
                    `Ergueu ${structure.name} para abrigar os moradores da aldeia.`,
                    'milestone'
                  );
                  pushVillageHistory(
                    structVillage,
                    `Ano ${world.time.year}: ${structure.name} concluída por ${agent.name}.`
                  );
                }

                assignHomelessToHouse(world, structure);
              } else if (structure.kind === 'water_well') {
                const structVillage =
                  world.villages.find((v) => v.id === structure.villageId) ??
                  getAgentVillage(world, agent);
                addDiaryEntry(
                  agent,
                  world.time,
                  `Concluiu o ${structure.name}, trazendo água fresca e vigor às hortas.`,
                  'milestone'
                );
                pushVillageHistory(
                  structVillage,
                  `Ano ${world.time.year}: ${structure.name} concluído por ${agent.name}.`
                );
              } else if (structure.kind === 'market_stall') {
                const structVillage =
                  world.villages.find((v) => v.id === structure.villageId) ??
                  getAgentVillage(world, agent);
                initializeMarketStallInventory(structure, world, rng);
                addDiaryEntry(
                  agent,
                  world.time,
                  `Inaugurou a ${structure.name}, abrindo o comércio na praça da aldeia.`,
                  'milestone'
                );
                pushVillageHistory(
                  structVillage,
                  `Ano ${world.time.year}: ${structure.name} inaugurada por ${agent.name}.`
                );
                updateVillageProfessions(world, (type, msg, target) =>
                  pushWorldEvent(world, type, msg, target)
                );
              } else if (structure.kind === 'blacksmith_forge') {
                const structVillage =
                  world.villages.find((v) => v.id === structure.villageId) ??
                  getAgentVillage(world, agent);
                structure.level = structure.targetLevel;
                if (wasUpgrade && structure.level >= 2) {
                  structure.name = 'Forja Rúnica';
                  addDiaryEntry(
                    agent,
                    world.time,
                    `Ampliou a forja da aldeia em uma ${structure.name} capaz de trabalhar aço e cristal arcano.`,
                    'milestone'
                  );
                  pushVillageHistory(
                    structVillage,
                    `Ano ${world.time.year}: ${structure.name} (Nv.2) concluída por ${agent.name}.`
                  );
                  pushWorldEvent(
                    world,
                    'construction',
                    `${structure.name} (Nv.2) foi concluída por ${agent.name}!`,
                    { structureId: structure.id, x: structure.x, y: structure.y }
                  );
                } else {
                  addDiaryEntry(
                    agent,
                    world.time,
                    `Ergueu a ${structure.name}, inaugurando o ofício de Ferreiro na aldeia.`,
                    'milestone'
                  );
                  pushVillageHistory(
                    structVillage,
                    `Ano ${world.time.year}: ${structure.name} concluída por ${agent.name}.`
                  );
                  pushWorldEvent(
                    world,
                    'construction',
                    `${structure.name} foi concluída por ${agent.name}!`,
                    { structureId: structure.id, x: structure.x, y: structure.y }
                  );
                }
                updateVillageProfessions(world, (type, msg, target) =>
                  pushWorldEvent(world, type, msg, target)
                );
              } else if (structure.kind === 'adventurer_guild') {
                const structVillage =
                  world.villages.find((v) => v.id === structure.villageId) ??
                  getAgentVillage(world, agent);
                structure.level = structure.targetLevel;
                structure.guildVault = structure.guildVault ?? [];
                structure.guildVaultRelics = structure.guildVaultRelics ?? [];
                if (wasUpgrade && structure.level >= 2) {
                  structure.name = 'Salão da Guilda';
                  addDiaryEntry(
                    agent,
                    world.time,
                    `Ampliou a guilda da aldeia para o imponente ${structure.name} (Nv.2)!`,
                    'milestone'
                  );
                  pushVillageHistory(
                    structVillage,
                    `Ano ${world.time.year}: ${structure.name} (Nv.2) concluído por ${agent.name}.`
                  );
                  pushWorldEvent(
                    world,
                    'guild',
                    `${structure.name} (Nv.2) foi concluído por ${agent.name}!`,
                    { structureId: structure.id, x: structure.x, y: structure.y }
                  );
                } else {
                  addDiaryEntry(
                    agent,
                    world.time,
                    `Fundou a ${structure.name}, abrindo missões e expedições organizadas.`,
                    'milestone'
                  );
                  pushVillageHistory(
                    structVillage,
                    `Ano ${world.time.year}: ${structure.name} inaugurada por ${agent.name}.`
                  );
                  pushWorldEvent(
                    world,
                    'guild',
                    `${structure.name} foi inaugurada por ${agent.name}!`,
                    { structureId: structure.id, x: structure.x, y: structure.y }
                  );
                }
                syncVillageGuildMembership(world);
                refreshGuildQuestBoard(world, rng, (t, msg, tgt) => pushWorldEvent(world, t, msg, tgt));
              } else if (structure.kind === 'watchtower_wood') {
                const structVillage =
                  world.villages.find((v) => v.id === structure.villageId) ??
                  getAgentVillage(world, agent);
                addDiaryEntry(
                  agent,
                  world.time,
                  `Concluiu a ${structure.name}, fortalecendo a vigilância do perímetro.`,
                  'milestone'
                );
                pushVillageHistory(
                  structVillage,
                  `Ano ${world.time.year}: ${structure.name} concluída por ${agent.name}.`
                );
                assignOrRotateWatchtowerGuards(world);
              } else if (structure.kind === 'herbalist_hut') {
                const structVillage =
                  world.villages.find((v) => v.id === structure.villageId) ??
                  getAgentVillage(world, agent);
                if (!wasUpgrade) {
                  if ((structure.herbStock ?? 0) > 0) {
                    recordLedgerFlow('herbs', 'created', 'external', 'apothecary', structure.herbStock!, 'herbalist_hut_initial_stock', {
                      villageId: structVillage?.id,
                    });
                  }
                  if ((structure.medicineStock ?? 0) > 0) {
                    recordLedgerFlow('medicine', 'created', 'external', 'apothecary', structure.medicineStock!, 'herbalist_hut_initial_stock', {
                      villageId: structVillage?.id,
                    });
                  }
                }
                addDiaryEntry(
                  agent,
                  world.time,
                  `Concluiu a ${structure.name}, ampliando os cuidados e ervas medicinais da aldeia.`,
                  'milestone'
                );
                pushVillageHistory(
                  structVillage,
                  `Ano ${world.time.year}: ${structure.name} concluída por ${agent.name}.`
                );
                updateVillageProfessions(world, (type, msg, target) =>
                  pushWorldEvent(world, type, msg, target)
                );
              } else if (structure.kind === 'faith_shrine') {
                const structVillage =
                  world.villages.find((v) => v.id === structure.villageId) ??
                  getAgentVillage(world, agent);
                if (!structure.shrineAspect) {
                  const anchored = getVillageAnchoredFaith(world, structVillage);
                  if (anchored) structure.shrineAspect = anchored;
                }
                addDiaryEntry(
                  agent,
                  world.time,
                  `Consagrou o ${structure.name}, oferecendo um local seguro de recolhimento.`,
                  'milestone'
                );
                pushVillageHistory(
                  structVillage,
                  `Ano ${world.time.year}: ${structure.name} concluído por ${agent.name}.`
                );
              }
            }
          );

          chooseNextAction(world, agent, rng);
        }
      }
      break;
    }

    case 'mining': {
      const vein = world.resources.find(
        (r) =>
          r.id === agent.targetId &&
          (r.kind === 'ore_vein_iron' || r.kind === 'ore_vein_arcane') &&
          r.amount > 0
      );
      if (!vein) {
        chooseNextAction(world, agent, rng);
        break;
      }
      if (agent.needs.hunger >= 75 && agent.carryingFood <= 0 && village.food > 0) {
        chooseNextAction(world, agent, rng);
        break;
      }
      const dist = moveTowardWithBridge(
        agent,
        vein.x + (agent.x < vein.x ? -24 : 24),
        vein.y + 10,
        moveSpeed,
        simDt,
        world
      );
      if (dist <= 30) {
        agent.vx = 0;
        agent.vy = 0;
        agent.facing = vein.x >= agent.x ? 1 : -1;
        agent.heldItem = 'hammer';
        agent.actionTimer += simDt * workMult;
        agent.actionProgress += simDt * 6.0;
        if (agent.actionTimer >= 2.2) {
          agent.actionTimer = 0;
          vein.amount = Math.max(0, vein.amount - 1);
          vein.hitFlash = 0.3;
          vein.shakeTimer = 0.3;
          world.pendingSounds.push('build');
          pushVisualEffect(world, {
            kind: 'chop_chips',
            x: vein.x,
            y: vein.y - 14,
            color: vein.kind === 'ore_vein_arcane' ? '#7CE8FF' : '#9AA4B2',
          });
          const miningBonus = getRaceGatherBonus(agent, 'mining');
          if (vein.kind === 'ore_vein_arcane') {
            addMaterialToBag(agent, 'arcaneCrystal', 1 + miningBonus);
            if (rng() < 0.45) addMaterialToBag(agent, 'granite', 1);
          } else {
            addMaterialToBag(agent, 'ironOre', 1 + miningBonus);
            if (rng() < 0.45) addMaterialToBag(agent, 'stone', 1);
          }
          if (vein.amount <= 0) {
            // Veio entra em Exaurido/Recarregando (12–18 dias) em vez de sumir do mapa
            vein.depletedUntilDay = world.time.totalDays + 12 + Math.floor(rng() * 7);
          }
          if (isAgentBagFull(agent) || getBagMaterialsTotal(agent) >= 6 || vein.amount <= 0) {
            chooseNextAction(world, agent, rng);
          }
        }
      }
      break;
    }

    case 'forging': {
      const forge = world.structures.find(
        (s) => s.id === agent.targetId && s.kind === 'blacksmith_forge' && s.complete
      );
      if (!forge || !agent.targetPos) {
        chooseNextAction(world, agent, rng);
        break;
      }
      const dist = moveTowardWithBridge(
        agent,
        agent.targetPos.x,
        agent.targetPos.y,
        moveSpeed * 0.9,
        simDt,
        world
      );
      if (dist <= 32) {
        agent.vx = 0;
        agent.vy = 0;
        agent.facing = forge.x >= agent.x ? 1 : -1;
        agent.heldItem = 'hammer';
        const forgeSpeedBonus =
          getTreasurerCaravanModifiers(world, village.id).forgeSpeedMultiplier *
          getRaceForgeSpeedMultiplier(agent) *
          getWorldRules(world).forgeSpeedMultiplier;
        agent.actionTimer -= simDt * workMult * forgeSpeedBonus;
        agent.actionProgress += simDt * 7.2 * forgeSpeedBonus;
        if (Math.floor((agent.actionProgress - simDt * 7.2) * 0.25) < Math.floor(agent.actionProgress * 0.25)) {
          world.pendingSounds.push('build');
          pushVisualEffect(world, {
            kind: 'build_dust',
            x: forge.x,
            y: forge.y - 8,
            color: '#FFB347',
          });
        }
        if (agent.actionTimer <= 0) {
          const marketStall = getCompletedMarketStall(world, village.id);
          const crafted = craftItemAtForge(
            agent,
            forge,
            village,
            marketStall,
            world,
            rng,
            (t, msg, tgt) => pushWorldEvent(world, t, msg, tgt)
          );
          if (crafted) {
            grantMasteryXp(agent, 12, world, (t, msg, tgt) => pushWorldEvent(world, t, msg, tgt));
          }
          chooseNextAction(world, agent, rng);
        }
      }
      break;
    }

    case 'looting': {
      const pouch = (world.lootPouches ?? []).find(
        (p) => p.id === agent.targetId && !p.claimed
      );
      if (!pouch) {
        chooseNextAction(world, agent, rng);
        break;
      }
      agent.actionTimer -= simDt;
      const dist = moveTowardWithBridge(
        agent,
        pouch.x,
        pouch.y,
        moveSpeed,
        simDt,
        world
      );
      if (dist <= 28) {
        claimLootPouch(world, agent, pouch, (t, msg, tgt) => pushWorldEvent(world, t, msg, tgt));
        chooseNextAction(world, agent, rng);
      } else if (agent.actionTimer <= 0) {
        chooseNextAction(world, agent, rng);
      }
      break;
    }

    case 'fleeing': {
      agent.actionTimer -= simDt;
      agent.heldItem = 'none';
      agent.actionLabel = 'Fugindo do ataque';

      const threatPos = resolveThreatPosition(world, agent.targetId);
      const distFromThreat = threatPos
        ? Math.hypot(agent.x - threatPos.x, agent.y - threatPos.y)
        : 999;

      if (!threatPos || distFromThreat >= 270 || agent.actionTimer <= 0) {
        const stillImmediateThreat = findImmediateHostileThreatNear(world, agent, 220);
        agent.targetId = null;
        agent.targetPos = null;
        if (agent.needs.health <= 40) {
          const rest = pickRestDestination(
            world,
            agent,
            village,
            getCampfire(world, village.id),
            rng
          );
          if (rest.isHomeDoor || !stillImmediateThreat) {
            agent.action = 'resting';
            agent.targetId = rest.targetId;
            agent.targetPos = { x: rest.x, y: rest.y };
            agent.actionLabel = 'Buscando abrigo';
            agent.thought = 'Consegui me afastar — preciso me abrigar e recuperar fôlego.';
          } else {
            agent.action = 'fleeing';
            agent.targetId = stillImmediateThreat.id;
            agent.actionTimer = 3.5;
            agent.actionLabel = 'Fugindo do ataque';
            agent.thought = 'Ainda sem abrigo seguro — mantendo distância do perigo!';
          }
        } else {
          chooseNextAction(world, agent, rng);
        }
        break;
      }

      const dx = agent.x - threatPos.x;
      const dy = agent.y - threatPos.y;
      const len = Math.max(1, Math.hypot(dx, dy));
      // Prefere fugir em direção à Torre de Vigia próxima ou ao centro da vila mantendo distância da ameaça
      const nearestTower = world.structures
        .filter((s) => s.villageId === village.id && s.kind === 'watchtower_wood' && s.complete)
        .sort((a, b) => Math.hypot(a.x - agent.x, a.y - agent.y) - Math.hypot(b.x - agent.x, b.y - agent.y))[0];
      const safeHubX =
        nearestTower && Math.hypot(nearestTower.x - threatPos.x, nearestTower.y - threatPos.y) > distFromThreat
          ? nearestTower.x
          : village.centerX;
      const safeHubY =
        nearestTower && Math.hypot(nearestTower.x - threatPos.x, nearestTower.y - threatPos.y) > distFromThreat
          ? nearestTower.y
          : village.centerY;
      const hubDx = safeHubX - agent.x;
      const hubDy = safeHubY - agent.y;
      const hubLen = Math.max(1, Math.hypot(hubDx, hubDy));
      const inWildernessFlee = Math.hypot(agent.x - village.centerX, agent.y - village.centerY) > 260;
      const awayWeight = inWildernessFlee ? 0.2 : distFromThreat < 75 ? 0.85 : 0.4;
      const hubWeight = 1 - awayWeight;
      let blendX = (dx / len) * awayWeight + (hubDx / hubLen) * hubWeight;
      let blendY = (dy / len) * awayWeight + (hubDy / hubLen) * hubWeight;
      // Se a ameaça bloqueia o caminho direto ao abrigo na selva, contorna lateralmente rumo à vila
      if (inWildernessFlee && distFromThreat < 85 && (dx / len) * (hubDx / hubLen) + (dy / len) * (hubDy / hubLen) < -0.55) {
        const perpX = -hubDy / hubLen;
        const perpY = hubDx / hubLen;
        const sideSign = perpX * dx + perpY * dy >= 0 ? 1 : -1;
        blendX = (hubDx / hubLen) * 0.65 + perpX * sideSign * 0.55;
        blendY = (hubDy / hubLen) * 0.65 + perpY * sideSign * 0.55;
      }
      const baseAngle = Math.atan2(blendY, blendX);
      let fleeX = safeHubX;
      let fleeY = safeHubY;
      for (const offset of [0, 0.55, -0.55, 1.1, -1.1, 1.75, -1.75]) {
        const ang = baseAngle + offset;
        const cx = Math.max(85, Math.min(world.map.width - 85, agent.x + Math.cos(ang) * 140));
        const cy = Math.max(
          MOUNTAIN_BAND_Y + 45,
          Math.min(world.map.height - 85, agent.y + Math.sin(ang) * 140)
        );
        if (!isPointInWater(cx, cy, world.map, 26) || isPointOnBridge(cx, cy, world.map.bridge)) {
          fleeX = cx;
          fleeY = cy;
          break;
        }
      }
      agent.targetPos = { x: fleeX, y: fleeY };
      moveTowardWithBridge(agent, fleeX, fleeY, moveSpeed * 1.24, simDt, world);
      break;
    }

    case 'defending':
    case 'raiding':
    case 'retreating': {
      // Controlado por updateHumanDefenseVsMonsters / updateHumanDefenseVsGoblins / stepGoblinWorld
      break;
    }

    case 'wandering':
    default: {
      agent.actionTimer -= simDt;
      if (agent.targetPos) {
        const dist = moveTowardWithBridge(
          agent,
          agent.targetPos.x,
          agent.targetPos.y,
          moveSpeed * 0.78,
          simDt,
          world
        );
        if (dist <= 16) {
          agent.targetPos = null;
          agent.vx = 0;
          agent.vy = 0;
          agent.actionTimer = Math.min(agent.actionTimer, 1.1);
        }
      }
      if (agent.actionTimer <= 0) {
        // Treino leve de Jovem/Aprendiz próximo à Guilda ou Forja: ganha XP leve e evolui atributos iniciais
        if (
          agent.lifeStage === 'youth' &&
          (agent.actionLabel === 'Treinando na Guilda' || agent.actionLabel === 'Treinando na Forja')
        ) {
          if (agent.actionLabel === 'Treinando na Guilda') {
            grantCharacterXp(agent, 2, world, (type, msg, target) =>
              pushWorldEvent(world, type, msg, target)
            );
          }
          if (rng() < 0.16) {
            const statKey: keyof Agent['stats'] =
              agent.actionLabel === 'Treinando na Forja'
                ? rng() < 0.55
                  ? 'vig'
                  : 'ast'
                : rng() < 0.55
                  ? 'agi'
                  : 'cor';
            if ((agent.stats[statKey] ?? 4) < 6) {
              agent.stats[statKey] = Math.min(6, (agent.stats[statKey] ?? 4) + 1);
              if (statKey === 'vig') {
                const prevMax = agent.maxHp;
                agent.maxHp = computeAgentMaxHp(agent);
                if (agent.maxHp > prevMax) {
                  applyAgentHpDelta(agent, agent.maxHp - prevMax);
                }
              }
            }
          }
        }
        chooseNextAction(world, agent, rng);
      }
      break;
    }

    case 'herbalism': {
      const hut = getCompletedHerbalistHut(world, village.id);
      if (!hut) {
        chooseNextAction(world, agent, rng);
        break;
      }
      if (agent.targetId === hut.id) {
        const dist = moveTowardWithBridge(
          agent,
          hut.x + (agent.x < hut.x ? -26 : 26),
          hut.y + 22,
          moveSpeed,
          simDt,
          world
        );
        if (dist <= 30) {
          agent.vx = 0;
          agent.vy = 0;
          agent.heldItem = 'basket';
          if ((agent.carryingHerbs ?? 0) > 0) {
            const carriedHerbs = agent.carryingHerbs ?? 0;
            const prevHerbs = hut.herbStock ?? 0;
            const nextHerbs = Math.min(MAX_HERBALIST_HERBS, prevHerbs + carriedHerbs);
            hut.herbStock = nextHerbs;
            const acceptedHerbs = nextHerbs - prevHerbs;
            if (acceptedHerbs > 0) {
              recordLedgerFlow('herbs', 'created', 'external', 'apothecary', acceptedHerbs, 'herbalist_deposit_herbs', {
                entityId: agent.id,
                villageId: hut.villageId,
                time: world.time,
              });
            }
            agent.carryingHerbs = 0;
          }
          agent.actionTimer += simDt * workMult;
          agent.actionProgress += simDt * 4;
          if (agent.actionTimer >= 2.2) {
            agent.actionTimer = 0;
            const brewed = brewMedicineAtHerbalistHut(hut);
            if (brewed) {
              pushVisualEffect(world, {
                kind: 'heal_sparkle',
                x: hut.x,
                y: hut.y - 16,
                color: '#5EEAD4',
              });
              if (agent.profession === 'Curandeiro') {
                grantMasteryXp(agent, 6, world, (type, msg, target) =>
                  pushWorldEvent(world, type, msg, target)
                );
              }
            }
            chooseNextAction(world, agent, rng);
          }
        }
      } else {
        const patch = world.resources.find(
          (r) => r.id === agent.targetId && r.kind === 'herb_patch_wild' && r.amount > 0
        );
        if (!patch) {
          chooseNextAction(world, agent, rng);
          break;
        }
        const dist = moveTowardWithBridge(
          agent,
          patch.x + (agent.x < patch.x ? -16 : 16),
          patch.y + 6,
          moveSpeed,
          simDt,
          world
        );
        if (dist <= 26) {
          agent.vx = 0;
          agent.vy = 0;
          agent.heldItem = 'basket';
          agent.actionTimer += simDt * workMult;
          agent.actionProgress += simDt * 5;
          if (agent.actionTimer >= 1.8) {
            agent.actionTimer = 0;
            patch.amount = Math.max(0, patch.amount - 1);
            agent.carryingHerbs = (agent.carryingHerbs ?? 0) + 2 + getRaceGatherBonus(agent, 'herbs');
            agent.actionLabel = 'Levando ervas para a Botica';
            agent.targetId = hut.id;
            agent.targetPos = { x: hut.x, y: hut.y + 22 };
          }
        }
      }
      break;
    }

    case 'mental_break': {
      const brk = agent.mentalBreak;
      if (!brk || brk.remainingSec <= 0) {
        agent.mentalBreak = null;
        chooseNextAction(world, agent, rng);
        break;
      }
      if (brk.kind === 'hide_in_room') {
        const home = agent.homeId
          ? world.structures.find((s) => s.id === agent.homeId && s.complete && !s.upgrading)
          : undefined;
        if (home) {
          const door = getHouseDoorPosition(home);
          const dist = moveTowardWithBridge(agent, door.x, door.y + 4, moveSpeed * 0.8, simDt, world);
          if (dist <= 20) {
            agent.vx = 0;
            agent.vy = 0;
            agent.isInsideHouse = true;
            agent.x = door.x;
            agent.y = door.y;
          }
        } else {
          agent.vx = 0;
          agent.vy = 0;
        }
      } else if (brk.kind === 'binge_eat') {
        const cf = getCampfire(world, village.id);
        const tx = cf?.x ?? village.centerX;
        const ty = (cf?.y ?? village.centerY) + 22;
        const dist = moveTowardWithBridge(agent, tx, ty, moveSpeed * 0.9, simDt, world);
        if (dist <= 28) {
          agent.vx = 0;
          agent.vy = 0;
          if (village.food > 0 && agent.needs.hunger > 10) {
            village.food -= 1;
            recordLedgerFlow('food', 'consumed', 'village_stock', 'external', 1, 'binge_eat_mental_break', {
              entityId: agent.id,
              villageId: village.id,
              time: world.time,
            });
            agent.needs.hunger = Math.max(0, agent.needs.hunger - 35);
            addMoodMemory(agent, 'good_meal', world.time.totalDays);
            agent.mentalBreak = null;
            chooseNextAction(world, agent, rng);
          }
        }
      } else {
        // daze_wander: caminha devagar em torno da clareira
        if (!agent.targetPos || Math.hypot(agent.targetPos.x - agent.x, agent.targetPos.y - agent.y) < 16) {
          const angle = rng() * Math.PI * 2;
          const r = 45 + rng() * 90;
          const nx = village.centerX + Math.cos(angle) * r;
          const ny = village.centerY + Math.sin(angle) * r * 0.8;
          if (!isPointInWater(nx, ny, world.map, 24)) {
            agent.targetPos = { x: nx, y: ny };
          }
        }
        if (agent.targetPos) {
          moveTowardWithBridge(agent, agent.targetPos.x, agent.targetPos.y, moveSpeed * 0.55, simDt, world);
        }
      }
      break;
    }

    case 'watching': {
      const tower = world.structures.find(
        (s) => s.id === agent.targetId && s.kind === 'watchtower_wood' && s.complete
      );
      if (
        !tower ||
        agent.needs.energy < 26 ||
        agent.needs.hunger >= 76 ||
        agent.needs.health < 55
      ) {
        if (tower && tower.assignedWatcherId === agent.id) {
          tower.assignedWatcherId = null;
        }
        chooseNextAction(world, agent, rng);
        assignOrRotateWatchtowerGuards(world, agent.id);
        break;
      }

      const dist = moveTowardWithBridge(
        agent,
        tower.x,
        tower.y + 16,
        moveSpeed * 0.92,
        simDt,
        world
      );
      if (dist <= 28) {
        agent.vx = 0;
        agent.vy = 0;
        agent.heldItem = getHunterWeapon(agent);
        agent.actionTimer -= simDt;
        agent.actionProgress += simDt * 1.4;
        if (agent.actionTimer <= 0) {
          if (tower.assignedWatcherId === agent.id) {
            tower.assignedWatcherId = null;
          }
          chooseNextAction(world, agent, rng);
          assignOrRotateWatchtowerGuards(world, agent.id);
        }
      }
      break;
    }

    case 'visiting_memorial': {
      const stone = world.structures.find(
        (s) => s.id === agent.targetId && s.kind === 'memorial_gravestone' && s.complete
      );
      if (!stone) {
        chooseNextAction(world, agent, rng);
        break;
      }
      const dist = moveTowardWithBridge(
        agent,
        stone.x + (agent.x < stone.x ? -18 : 18),
        stone.y + 14,
        moveSpeed * 0.78,
        simDt,
        world
      );
      if (dist <= 28) {
        agent.vx = 0;
        agent.vy = 0;
        agent.facing = stone.x >= agent.x ? 1 : -1;
        agent.actionTimer -= simDt;
        agent.actionProgress += simDt * 1.6;
        if (agent.actionTimer <= 0) {
          completeMemorialVisit(agent, stone, world);
          chooseNextAction(world, agent, rng);
        }
      }
      break;
    }

    case 'praying': {
      const campfire = getCampfire(world, village.id);
      const campX = campfire?.x ?? village.centerX;
      const campY = campfire?.y ?? village.centerY;
      const statue = agent.targetId?.startsWith('statue_lost_god_')
        ? (world.lostGodStatues ?? []).find((s) => s.id === agent.targetId)
        : undefined;
      if (statue) {
        if (!canSafelyPilgrimageToStatue(agent, statue, world, village)) {
          // Fallback seguro junto à fogueira se surgir cerco/monstro/exaustão
          agent.actionLabel = campfire ? 'Rezando junto à fogueira' : 'Rezando na aldeia';
          agent.targetId = campfire?.id ?? null;
          agent.targetPos = pickCampfireSlot(world, village, campfire, agent);
          agent.actionTimer = Math.min(agent.actionTimer, 3.2);
          break;
        }
        const tx = statue.x + (agent.x < statue.x ? -28 : 28);
        const ty = statue.y + 18;
        const dist = moveTowardWithBridge(agent, tx, ty, moveSpeed * 0.85, simDt, world);
        if (dist <= 32) {
          agent.vx = 0;
          agent.vy = 0;
          agent.facing = statue.x >= agent.x ? 1 : -1;
          agent.actionLabel = `Rezando diante da ${statue.name}`;
          agent.actionTimer -= simDt;
          agent.actionProgress += simDt * 1.8;
          if (agent.actionTimer <= 0) {
            tryCompleteSilentSuccessionAtStatue(agent, statue, world, (t, msg, tgt) =>
              pushWorldEvent(world, t, msg, tgt)
            );
            addMoodMemory(agent, 'miracle_awe', world.time.totalDays, {
              label: `Paz junto à ${statue.name}`,
              delta: 5,
              durationDays: 2,
            });
            chooseNextAction(world, agent, rng);
          }
        }
        break;
      }

      const shrine = !statue && agent.targetId
        ? world.structures.find(
            (s) => s.id === agent.targetId && s.kind === 'faith_shrine' && s.complete
          )
        : undefined;
      if (shrine) {
        const tx = shrine.x + (agent.x < shrine.x ? -26 : 26);
        const ty = shrine.y + 22;
        const dist = moveTowardWithBridge(agent, tx, ty, moveSpeed * 0.85, simDt, world);
        if (dist <= 32) {
          agent.vx = 0;
          agent.vy = 0;
          agent.facing = shrine.x >= agent.x ? 1 : -1;
          agent.actionLabel = `Rezando no ${shrine.name}`;
          agent.actionTimer -= simDt;
          agent.actionProgress += simDt * 1.8;
          if (agent.actionTimer <= 0) {
            addMoodMemory(agent, 'miracle_awe', world.time.totalDays, {
              label: 'Serenidade no Santuário',
              delta: 4,
              durationDays: 2,
            });
            world.divineFaith = Math.max(0, Math.min(100, (world.divineFaith ?? 100) + 1));
            chooseNextAction(world, agent, rng);
          }
        }
        break;
      }

      const fallbackPos = agent.targetPos ?? { x: campX, y: campY + 26 };
      const dist = moveTowardWithBridge(
        agent,
        fallbackPos.x,
        fallbackPos.y,
        moveSpeed * 0.8,
        simDt,
        world
      );
      if (dist <= 28) {
        agent.vx = 0;
        agent.vy = 0;
        agent.facing = fallbackPos.x >= agent.x ? 1 : -1;
        agent.actionTimer -= simDt;
        agent.actionProgress += simDt * 1.6;
        if (agent.actionTimer <= 0) {
          chooseNextAction(world, agent, rng);
        }
      }
      break;
    }

    case 'celebrating': {
      if (!world.activeFestival) {
        chooseNextAction(world, agent, rng);
        break;
      }
      if (agent.targetPos) {
        const dist = moveTowardWithBridge(
          agent,
          agent.targetPos.x,
          agent.targetPos.y,
          moveSpeed * 0.9,
          simDt,
          world
        );
        if (dist <= 26) {
          agent.vx = 0;
          agent.vy = 0;
          agent.actionProgress += simDt * 4.5;
        }
      } else {
        agent.vx = 0;
        agent.vy = 0;
        agent.actionProgress += simDt * 4.5;
      }
      break;
    }
  }
}

function applyCombatHitConsequences(
  world: WorldState,
  animal: Animal,
  target: Agent,
  hit: ReturnType<typeof resolveAnimalRetaliationAttack>,
  rng: () => number
): void {
  const speciesLabel = getAnimalSpeciesStats(animal.species).label;

  if (hit.died) {
    target.alive = false;
    target.isInsideHouse = false;
    packAgentCampTent(target);
    registerWorldCorpse(world, {
      entityId: target.id,
      kind: 'human',
      x: target.x,
      y: target.y,
    });
    target.vx = 0;
    target.vy = 0;
    withBackstageCause(
      'fauna',
      'animal_killed_agent',
      {
        actorId: animal.id,
        targetId: target.id,
        villageId: target.villageId,
        time: world.time,
        summary: `${target.name} caiu em combate contra um ${speciesLabel}`,
        data: { species: animal.species },
      },
      () => {
        addDiaryEntry(
          target,
          world.time,
          `Caiu em combate ao enfrentar um ${speciesLabel} no vale.`,
          'loss'
        );
        notifyProtagonistEvent(
          world,
          target,
          'death',
          `${target.name} morreu enfrentando um ${speciesLabel}.`
        );
        target.lastAttackerId = null;
        handleAgentLoss(
          target,
          world,
          (type, msg, t, crest) => pushWorldEvent(world, type, msg, t, crest),
          { deathCause: 'animal', rng }
        );
        handleGuildPartyMemberLoss(world, target.id, `combate contra ${speciesLabel}`, (type, msg, t) =>
          pushWorldEvent(world, type, msg, t)
        );
        updateVillageProfessions(world, (type, msg, t) =>
          pushWorldEvent(world, type, msg, t)
        );
        pushWorldEvent(
          world,
          'death',
          `${target.name} caiu em combate contra um ${speciesLabel}.`,
          { agentId: target.id, x: target.x, y: target.y }
        );
      }
    );
    animal.aggroTargetId = null;
    animal.chargeTimer = 0;
    animal.state = 'grazing';
    animal.stateTimer = 2.5;
    return;
  }

  if (target.unconscious) {
    animal.aggroTargetId = null;
    animal.chargeTimer = 0;
    animal.state = 'grazing';
    animal.stateTimer = 3.0;
    return;
  }

  if (hit.resolution.damage > 0) {
    tryInflictSevereWound(target, hit.resolution.damage, world, rng);
    const heavyOrCritical =
      hit.resolution.outcome === 'crit' ||
      hit.resolution.damage >= 4 ||
      target.needs.health < 55 ||
      hit.preventedDeath;
    if (
      heavyOrCritical &&
      !target.acquiredTraits.includes('Cicatrizado') &&
      (hit.preventedDeath || rng() < 0.48)
    ) {
      if (addAcquiredTrait(target, 'Cicatrizado')) {
        addDiaryEntry(
          target,
          world.time,
          `Sobreviveu a uma investida feroz de ${speciesLabel} e ganhou uma cicatriz.`,
          'milestone'
        );
        notifyProtagonistEvent(
          world,
          target,
          'danger',
          `${target.name} foi ferido por um ${speciesLabel} e ganhou uma cicatriz de combate!`
        );
      }
    }

    if (
      (hit.preventedDeath || target.needs.health <= HUNTER_RETREAT_HEALTH_PCT) &&
      target.action === 'hunting'
    ) {
      animal.aggroTargetId = null;
      animal.chargeTimer = 0;
      target.thought = 'Estou ferido demais, preciso recuar!';
      target.speech = { text: 'Melhor recuar!', timer: 2.4, priority: 3 };
    }

    triggerAgentAttackedResponse(
      world,
      target,
      {
        kind: 'animal',
        id: animal.id,
        x: animal.x,
        y: animal.y,
        name: speciesLabel,
      },
      rng
    );
  }
}

const DISTRESS_HELP_RADIUS = 250;
const DISTRESS_FLEE_HEALTH_PCT = 40;

function getDefenseHeldItem(agent: Agent): HeldItem {
  const eqWeapon = agent.equipment?.weaponKind;
  const eqTier = agent.equipment?.weaponTier ?? 'none';
  if (
    agent.profession === 'Caçador' ||
    eqTier === 'stone' ||
    eqTier === 'iron' ||
    eqWeapon === 'sword' ||
    eqWeapon === 'bow' ||
    eqWeapon === 'crossbow' ||
    eqWeapon === 'greataxe' ||
    eqWeapon === 'staff' ||
    eqWeapon === 'mace' ||
    eqWeapon === 'spear'
  ) {
    return getHunterWeapon(agent);
  }
  const profTool = getDefaultProfessionTool(agent.profession, agent);
  if (profTool !== 'none') return profTool;
  return getHunterWeapon(agent);
}

function resolveThreatPosition(
  world: WorldState,
  targetId: string | null
): { x: number; y: number } | null {
  if (!targetId) return null;
  const monster = (world.monsters ?? []).find(
    (m) => m.id === targetId && m.state !== 'dead' && m.hp > 0
  );
  if (monster) return { x: monster.x, y: monster.y };
  const animal = world.animals.find(
    (an) => an.id === targetId && an.state !== 'dead' && an.health > 0
  );
  if (animal) return { x: animal.x, y: animal.y };
  const foe = world.agents.find((a) => a.id === targetId && a.alive);
  if (foe) return { x: foe.x, y: foe.y };
  return null;
}

function isCloseKinOrClan(a: Agent, b: Agent): boolean {
  if (a.partnerId && a.partnerId === b.id) return true;
  if (a.clanId && b.clanId && a.clanId === b.clanId) return true;
  if (a.childrenIds.includes(b.id) || b.childrenIds.includes(a.id)) return true;
  if (a.parents && (a.parents[0] === b.id || a.parents[1] === b.id)) return true;
  if (b.parents && (b.parents[0] === a.id || b.parents[1] === a.id)) return true;
  return false;
}

const COMBAT_EVAL_RADIUS = 220;

export interface CombatAttackerRef {
  kind: 'animal' | 'monster' | 'goblin' | 'bandit';
  id: string;
  x: number;
  y: number;
  name: string;
  dangerTier?: number;
}

export interface CombatDecision {
  decision: 'fight' | 'flee';
  myPower: number;
  alliesPower: number;
  enemiesPower: number;
  reason: 'non_combatant' | 'unarmed' | 'outmatched' | 'monster_tier' | 'advantaged';
}

function computeAgentCombatPower(agent: Agent): number {
  const hpFactor = Math.max(0.25, Math.min(1, agent.needs.health / 100));
  const eq = agent.equipment;
  const hasRealCombatWeapon =
    agent.profession === 'Caçador' ||
    Boolean(agent.guildMember) ||
    eq?.weaponTier === 'stone' ||
    eq?.weaponTier === 'iron' ||
    Boolean(eq?.specialItem);
  const baseBodyPower = agent.lifeStage === 'youth' ? 4 : agent.lifeStage === 'elder' ? 5 : 6;
  const weaponPower =
    eq?.weaponTier === 'iron'
      ? 18
      : eq?.weaponTier === 'stone'
        ? 11
        : hasRealCombatWeapon
          ? 7
          : agent.personality === 'Corajoso'
            ? 5
            : 2;
  const armorPower =
    (eq?.armorTier === 'iron'
      ? 8
      : eq?.armorTier === 'stone'
        ? 5
        : eq?.armorTier === 'wood'
          ? 2
          : 0) + (eq?.hasShield ? 3 : 0);
  const expPower =
    Math.max(0, (agent.level ?? 1) - 1) * 2.5 +
    Math.max(0, (agent.stats?.vig ?? 4) - 4) * 1.1 +
    (agent.acquiredTraits.includes('Veterano') ? 5 : 0) +
    (agent.personality === 'Corajoso' ? 3 : 0);
  return Number(((baseBodyPower + weaponPower + armorPower + expPower) * hpFactor).toFixed(2));
}

function isCombatReadyAlly(agent: Agent): boolean {
  return (
    agent.alive &&
    agent.species === 'human' &&
    !agent.unconscious &&
    !agent.isInsideHouse &&
    !agent.captiveInStructureId &&
    agent.lifeStage !== 'child' &&
    agent.personality !== 'Pacífico' &&
    agent.needs.health > DISTRESS_FLEE_HEALTH_PCT &&
    (agent.profession === 'Caçador' ||
      Boolean(agent.guildMember) ||
      agent.equipment?.weaponTier === 'stone' ||
      agent.equipment?.weaponTier === 'iron' ||
      agent.personality === 'Corajoso' ||
      agent.acquiredTraits.includes('Veterano') ||
      agent.action === 'defending')
  );
}

/**
 * Avaliação tática real de luta vs. fuga num raio de 220px:
 * compara poder relativo (HP%, arma/armadura, nível) + aliados combativos próximos
 * contra inimigos próximos ponderados por dangerTier, integrada a shouldAgentFleeMonster.
 */
export function evaluateCombatDecision(
  world: WorldState,
  agent: Agent,
  attacker: CombatAttackerRef
): CombatDecision {
  const myPower = computeAgentCombatPower(agent);

  if (
    agent.lifeStage === 'child' ||
    agent.personality === 'Pacífico' ||
    agent.needs.health <= DISTRESS_FLEE_HEALTH_PCT
  ) {
    return {
      decision: 'flee',
      myPower,
      alliesPower: 0,
      enemiesPower: 14,
      reason: 'non_combatant',
    };
  }

  const combatAllies = world.agents.filter(
    (other) =>
      other.id !== agent.id &&
      isCombatReadyAlly(other) &&
      Math.hypot(other.x - agent.x, other.y - agent.y) <= COMBAT_EVAL_RADIUS
  );
  const alliesPower = combatAllies.reduce((sum, ally) => sum + computeAgentCombatPower(ally), 0);
  const totalAllyPower = myPower + alliesPower;

  let enemiesPower = 0;
  let primaryMonster: Monster | undefined;
  let countedAttacker = false;

  for (const m of world.monsters ?? []) {
    if (m.state === 'dead' || m.hp <= 0) continue;
    const isTarget = m.id === attacker.id;
    const dist = Math.hypot(m.x - agent.x, m.y - agent.y);
    if (!isTarget && dist > COMBAT_EVAL_RADIUS) continue;
    if (isTarget) {
      primaryMonster = m;
      countedAttacker = true;
    }
    const tierBase =
      m.dangerTier >= 4 ? 62 : m.dangerTier === 3 ? 38 : m.dangerTier === 2 ? 24 : 14;
    const hpScale = 0.55 + 0.45 * (m.hp / Math.max(1, m.maxHp));
    enemiesPower += tierBase * hpScale;
  }

  for (const g of world.agents) {
    if (!g.alive || (g.species !== 'goblin' && g.species !== 'bandit') || isNemesisHidden(g, world)) continue;
    const isTarget = g.id === attacker.id;
    const dist = Math.hypot(g.x - agent.x, g.y - agent.y);
    if (
      !isTarget &&
      (dist > COMBAT_EVAL_RADIUS ||
        (g.species === 'goblin'
          ? g.action !== 'raiding' && g.action !== 'defending'
          : g.banditState !== 'fighting' && g.banditState !== 'extorting'))
    ) {
      continue;
    }
    if (isTarget) countedAttacker = true;
    const rolePower =
      g.species === 'bandit'
        ? g.banditRole === 'leader'
          ? 20
          : g.banditRole === 'archer'
            ? 15
            : 14
        : g.lifeStage === 'child'
          ? 7
          : g.goblinRole === 'warrior' || g.goblinRole === 'shaman'
            ? 16
            : 12;
    enemiesPower += rolePower * Math.max(0.4, g.needs.health / 100);
  }

  if (!countedAttacker) {
    const tier = attacker.dangerTier ?? (attacker.kind === 'monster' ? 2 : 1);
    const fallbackEnemy =
      attacker.kind === 'animal'
        ? attacker.name.toLowerCase().includes('javali')
          ? 10
          : 4
        : attacker.kind === 'goblin'
          ? 14
          : attacker.kind === 'bandit'
            ? 15
            : tier >= 4
              ? 62
              : tier === 3
                ? 38
                : tier === 2
                  ? 24
                  : 14;
    enemiesPower += fallbackEnemy;
  }

  const eq = agent.equipment;
  const isUnarmedCivilian =
    agent.profession !== 'Caçador' &&
    !agent.guildMember &&
    agent.personality !== 'Corajoso' &&
    !agent.acquiredTraits.includes('Veterano') &&
    eq?.weaponTier !== 'stone' &&
    eq?.weaponTier !== 'iron' &&
    !eq?.specialItem;

  if (isUnarmedCivilian && combatAllies.length === 0 && attacker.kind !== 'animal') {
    return {
      decision: 'flee',
      myPower,
      alliesPower,
      enemiesPower,
      reason: 'unarmed',
    };
  }

  if (primaryMonster && shouldAgentFleeMonster(agent, primaryMonster, combatAllies.length)) {
    return {
      decision: 'flee',
      myPower,
      alliesPower,
      enemiesPower,
      reason: 'monster_tier',
    };
  }

  if (totalAllyPower < enemiesPower * 0.85) {
    return {
      decision: 'flee',
      myPower,
      alliesPower,
      enemiesPower,
      reason: 'outmatched',
    };
  }

  return {
    decision: 'fight',
    myPower,
    alliesPower,
    enemiesPower,
    reason: 'advantaged',
  };
}

/**
 * Interrupção imediata da vítima atacada usando evaluateCombatDecision (luta coordenada
 * quando armados/em vantagem ou fuga imediata se desarmados/em desvantagem), além de
 * registrar dangerZone fora do centro e disparar alerta coletivo para aliados próximos.
 */
function triggerAgentAttackedResponse(
  world: WorldState,
  victim: Agent,
  attacker: CombatAttackerRef,
  rng: () => number
): void {
  if (
    !victim.alive ||
    victim.species !== 'human' ||
    victim.unconscious ||
    victim.captiveInStructureId ||
    victim.inDungeonId ||
    victim.partyId ||
    victim.diplomaticMission ||
    victim.vendettaMission
  ) {
    return;
  }

  // Registra ou renova memória de perigo se o incidente ocorrer fora do centro da vila
  const attackerMonster =
    attacker.kind === 'monster'
      ? (world.monsters ?? []).find((m) => m.id === attacker.id)
      : undefined;
  const incidentTier =
    attacker.dangerTier ??
    attackerMonster?.dangerTier ??
    (attacker.kind === 'goblin' || attacker.kind === 'bandit' ? 2 : 1);
  recordDangerZone(world, victim.x, victim.y, incidentTier);

  // Cancela qualquer colapso leve imediatamente sob perigo
  cancelMentalBreakOnEmergency(victim);

  // 1. Reação imediata da vítima baseada em evaluateCombatDecision
  const wasRestingOrWorking =
    victim.isInsideHouse ||
    victim.action === 'resting' ||
    (victim.action !== 'defending' &&
      victim.action !== 'fleeing' &&
      victim.action !== 'hunting');

  const combatDecision = evaluateCombatDecision(world, victim, attacker);
  const huntingOwnPrey =
    victim.action === 'hunting' &&
    attacker.kind === 'animal' &&
    victim.personality !== 'Pacífico' &&
    victim.needs.health > DISTRESS_FLEE_HEALTH_PCT;
  const victimMustFlee = combatDecision.decision === 'flee' && !huntingOwnPrey;

  if (wasRestingOrWorking || victimMustFlee) {
    exitHouseIfInside(world, victim);
    packAgentCampTent(victim);
    victim.actionTimer = 0;
    victim.targetPos = null;
  }

  if (victimMustFlee) {
    victim.action = 'fleeing';
    victim.targetId = attacker.id;
    victim.actionTimer = 4.5;
    victim.heldItem = 'none';
    victim.actionLabel = 'Fugindo do ataque';
    victim.thought = `Fui atacado por ${attacker.name}! Preciso fugir para a aldeia!`;
    victim.speech = { text: 'Socorro!', timer: 2.5, priority: 9 };
  } else if (victim.action !== 'hunting' || victim.targetId !== attacker.id) {
    victim.action = 'defending';
    victim.targetId = attacker.id;
    victim.targetPos = null;
    victim.actionTimer = 0;
    victim.combatCooldown = Math.min(victim.combatCooldown ?? 0, 0.25);
    victim.heldItem = getDefenseHeldItem(victim);
    victim.actionLabel =
      attacker.kind === 'animal' ? 'Se defendendo' : 'Defendendo a aldeia';
    victim.thought = `${attacker.name} me atacou! Vou me defender!`;
    victim.speech = { text: 'Socorro! Às armas!', timer: 2.5, priority: 9 };
  }

  // 2. Ajuda coletiva dos aldeões próximos (~250px)
  const night = isNightTime(world.time.dayProgress);
  const nearbyAllies = world.agents
    .filter(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        a.id !== victim.id &&
        !a.unconscious &&
        !a.captiveInStructureId &&
        !a.inDungeonId &&
        !a.partyId &&
        !a.diplomaticMission &&
        !a.vendettaMission &&
        Math.hypot(a.x - victim.x, a.y - victim.y) <= DISTRESS_HELP_RADIUS
    )
    .sort((a, b) => {
      const kinDiff = (isCloseKinOrClan(b, victim) ? 1 : 0) - (isCloseKinOrClan(a, victim) ? 1 : 0);
      if (kinDiff !== 0) return kinDiff;
      return (
        Math.hypot(a.x - victim.x, a.y - victim.y) -
        Math.hypot(b.x - victim.x, b.y - victim.y)
      );
    });

  for (const ally of nearbyAllies) {
    if (ally.isInsideHouse) {
      // Crianças, Pacíficos ou feridos abrigados permanecem em segurança dentro da casa;
      // à noite ou durante cerco de Chefe, quem já está abrigado não sai para não ping-pongar.
      if (
        night ||
        Boolean(world.activeBossThreat && world.activeBossThreat.state !== 'defeated') ||
        ally.lifeStage === 'child' ||
        ally.personality === 'Pacífico' ||
        ally.needs.health <= DISTRESS_FLEE_HEALTH_PCT ||
        !isCloseKinOrClan(ally, victim)
      ) {
        continue;
      }
    }

    if (ally.action === 'rescuing' || ally.action === 'fleeing') {
      continue;
    }

    // Não interrompe quem já está enfrentando outro agressor próximo, salvo se este for parente/cônjuge/clã
    if (ally.action === 'defending') {
      if (ally.targetId === attacker.id) continue;
      if (!isCloseKinOrClan(ally, victim)) continue;
      const curThreat = resolveThreatPosition(world, ally.targetId);
      if (
        curThreat &&
        Math.hypot(curThreat.x - ally.x, curThreat.y - ally.y) <=
          Math.hypot(attacker.x - ally.x, attacker.y - ally.y)
      ) {
        continue;
      }
    }

    // Curandeiro próximo prioriza curar aliado ferido antes de apoiar o combate
    if (
      ally.profession === 'Curandeiro' &&
      ally.needs.health > DISTRESS_FLEE_HEALTH_PCT &&
      isValidHealingAlly(ally, victim, world)
    ) {
      if (
        victim.needs.health < 75 &&
        (victim.healCooldown ?? 0) <= 0
      ) {
        exitHouseIfInside(world, ally);
        packAgentCampTent(ally);
        ally.action = 'healing';
        ally.targetId = victim.id;
        ally.targetPos = null;
        ally.actionTimer = 0;
        ally.heldItem = 'staff';
        ally.actionLabel = `Socorrendo ${victim.name}`;
        ally.thought = `${victim.name} foi ferido! Correndo para curar!`;
        ally.speech = { text: 'Vou curar você!', timer: 2.2, priority: 8 };
        continue;
      }
    }

    // Avalia se o aliado deve fugir ou engajar em grupo
    const allyEval = evaluateCombatDecision(world, ally, attacker);
    if (
      ally.lifeStage === 'child' ||
      ally.personality === 'Pacífico' ||
      ally.needs.health <= DISTRESS_FLEE_HEALTH_PCT ||
      allyEval.decision === 'flee'
    ) {
      const distToAttacker = Math.hypot(ally.x - attacker.x, ally.y - attacker.y);
      if (distToAttacker <= 145) {
        exitHouseIfInside(world, ally);
        packAgentCampTent(ally);
        ally.action = 'fleeing';
        ally.targetId = attacker.id;
        ally.targetPos = null;
        ally.actionTimer = 4.0;
        ally.heldItem = 'none';
        ally.actionLabel = 'Fugindo do perigo';
        ally.thought = `${attacker.name} atacou perto de mim! Preciso fugir!`;
      }
      continue;
    }

    // Adulto apto e em condição de combate: corre para defender o aliado
    exitHouseIfInside(world, ally);
    packAgentCampTent(ally);
    ally.action = 'defending';
    ally.targetId = attacker.id;
    ally.targetPos = null;
    ally.actionTimer = 0;
    ally.combatCooldown = Math.min(ally.combatCooldown ?? 0, 0.25);
    ally.heldItem = getDefenseHeldItem(ally);
    ally.actionLabel =
      attacker.kind === 'animal' ? 'Ajudando aliado' : 'Defendendo a aldeia';
    ally.thought = `Correndo para ajudar ${victim.name} contra ${attacker.name}!`;
    if (!ally.speech || ally.speech.priority < 8) {
      triggerContextualSpeech(ally, { kind: 'defending' }, world, rng);
    }
  }
}

registerDefaultBanditHumanDamagedHandler((world, victim, attackerBandit, rng) => {
  triggerAgentAttackedResponse(
    world,
    victim,
    {
      kind: 'bandit',
      id: attackerBandit.id,
      x: attackerBandit.x,
      y: attackerBandit.y,
      name: attackerBandit.name,
      dangerTier: 2,
    },
    rng
  );
});

const animalFogHibernationAccum = new WeakMap<Animal, number>();
const ANIMAL_FOG_HIBERNATION_INTERVAL_SEC = 1.5;

interface UpdateAnimalsOptions {
  skipDistantPassive?: boolean;
  onlyDistantPassive?: boolean;
}

function isAnimalDistantPassive(world: WorldState, animal: Animal): boolean {
  if (world.divineEyeActive) return false;
  if (animal.state === 'fighting' || animal.aggroTargetId) return false;
  const radiusSq = 900 * 900;
  for (let vi = 0; vi < world.villages.length; vi++) {
    const v = world.villages[vi];
    const dxV = v.centerX - animal.x;
    const dyV = v.centerY - animal.y;
    if (dxV * dxV + dyV * dyV <= radiusSq) return false;
  }
  for (let ai = 0; ai < world.agents.length; ai++) {
    const ag = world.agents[ai];
    if (!ag.alive || ag.species !== 'human') continue;
    const dxA = ag.x - animal.x;
    const dyA = ag.y - animal.y;
    if (dxA * dxA + dyA * dyA <= radiusSq) return false;
  }
  const activeCaravan = world.merchantCaravan ?? null;
  if (activeCaravan) {
    const dxC = activeCaravan.x - animal.x;
    const dyC = activeCaravan.y - animal.y;
    if (dxC * dxC + dyC * dyC <= radiusSq) return false;
  }
  return true;
}

function updateAnimals(
  world: WorldState,
  simDt: number,
  rng: () => number,
  options?: UpdateAnimalsOptions
): void {
  const hunters = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.action === 'hunting'
  );
  const isExpandedMap = world.map.width > 7200;
  const activeCaravan = world.merchantCaravan ?? null;
  const fogBytes =
    isExpandedMap && world.fogOfWar ? getCachedFogBytes(world.fogOfWar) : undefined;
  const skipDistant = Boolean(options?.skipDistantPassive);
  const onlyDistant = Boolean(options?.onlyDistantPassive);

  for (let i = world.animals.length - 1; i >= 0; i--) {
    const animal = world.animals[i];
    if (skipDistant || onlyDistant) {
      const distantPassive = isAnimalDistantPassive(world, animal);
      if (skipDistant && distantPassive) continue;
      if (onlyDistant && !distantPassive) continue;
    }

    if (animal.state === 'dead') {
      animal.fadeTimer -= simDt;
      if (animal.fadeTimer <= 0) {
        world.animals.splice(i, 1);
      }
      continue;
    }

    animal.combatCooldown = Math.max(0, (animal.combatCooldown ?? 0) - simDt);
    animal.chargeTimer = Math.max(0, (animal.chargeTimer ?? 0) - simDt);
    if ((animal.hitAnimTimer ?? 0) > 0) {
      animal.hitAnimTimer = Math.max(0, (animal.hitAnimTimer ?? 0) - simDt);
    }

    // Fauna nos chunks periféricos: simula continuamente quando Olho Divino estiver ativo,
    // em área explorada ou com humanos próximos. Em névoa profunda não explorada, roda em cadência
    // controlada suave (sem congelamento permanente de animais).
    let animalDt = onlyDistant ? Math.min(0.25, simDt) : simDt;
    if (
      !onlyDistant &&
      !isPointInAnyVillageChunk(world, animal.x, animal.y) &&
      animal.state !== 'fighting' &&
      !animal.aggroTargetId
    ) {
      let hasNearbyCivilized = false;
      for (let ai = 0; ai < world.agents.length; ai++) {
        const a = world.agents[ai];
        if (!a.alive || a.species !== 'human') continue;
        const dx = a.x - animal.x;
        const dy = a.y - animal.y;
        if (dx * dx + dy * dy <= 720 * 720) {
          hasNearbyCivilized = true;
          break;
        }
      }
      if (!hasNearbyCivilized && activeCaravan) {
        const dxC = activeCaravan.x - animal.x;
        const dyC = activeCaravan.y - animal.y;
        if (dxC * dxC + dyC * dyC <= 720 * 720) hasNearbyCivilized = true;
      }

      if (!hasNearbyCivilized && !world.divineEyeActive) {
        const isExplored =
          !world.fogOfWar || isWorldPointExplored(world.fogOfWar, animal.x, animal.y, fogBytes);
        if (!isExplored) {
          const accum = (animalFogHibernationAccum.get(animal) ?? 0) + simDt;
          if (accum < 0.35) {
            animalFogHibernationAccum.set(animal, accum);
            animal.vx = 0;
            animal.vy = 0;
            continue;
          }
          animalFogHibernationAccum.set(animal, 0);
          animalDt = Math.min(0.2, accum);
        }
      }
    }

    const stats = getAnimalSpeciesStats(animal.species);

    // ── Aves híbridas chão/voo (`duck`, `pheasant`): decolagem rápida, voo sobre água e pouso suave ──
    if (isFlightCapableBirdSpecies(animal.species)) {
      const hasFlightTime = (animal.flightTimer ?? 0) > 0;
      const curAlt = animal.altitude ?? 0;

      if (hasFlightTime || curAlt > 0) {
        const nextFlightTimer = Math.max(0, (animal.flightTimer ?? 0) - animalDt);
        animal.flightTimer = nextFlightTimer;
        const targetAlt = 36 + ((animal.id.charCodeAt(animal.id.length - 1) || 0) % 10);

        if (nextFlightTimer > 0) {
          animal.state = 'fleeing';
          // Decolagem rápida: 0 → 28px em ~0.35s (80px/s), seguindo suave até 36..45px
          const climbRate = curAlt < 28 ? 80 : 34;
          animal.altitude = Math.min(targetAlt, curAlt + climbRate * animalDt);
          if (!animal.targetPos || Math.hypot(animal.targetPos.x - animal.x, animal.targetPos.y - animal.y) < 36) {
            const ang = rng() * Math.PI * 2;
            animal.targetPos = {
              x: Math.max(90, Math.min(world.map.width - 90, animal.x + Math.cos(ang) * 280)),
              y: Math.max(MOUNTAIN_BAND_Y + 45, Math.min(world.map.height - 90, animal.y + Math.sin(ang) * 240)),
            };
          }
          const dx = animal.targetPos.x - animal.x;
          const dy = animal.targetPos.y - animal.y;
          const len = Math.max(1, Math.hypot(dx, dy));
          const vx = (dx / len) * stats.fleeSpeed;
          const vy = (dy / len) * stats.fleeSpeed;
          animal.vx = vx;
          animal.vy = vy;
          // Enquanto voa, ignora colisão com rios e lagos
          animal.x = Math.max(80, Math.min(world.map.width - 80, animal.x + vx * animalDt));
          animal.y = Math.max(
            MOUNTAIN_BAND_Y + 38,
            Math.min(world.map.height - 80, animal.y + vy * animalDt)
          );
          if (Math.abs(vx) > 1) animal.facing = vx >= 0 ? 1 : -1;
          animal.walkPhase += animalDt * 9;
        } else {
          // Pouso suave somente sobre terreno seco válido
          const overWater = isPointInWater(animal.x, animal.y, world.map, 14);
          if (overWater) {
            animal.flightTimer = 0.55;
            animal.altitude = Math.max(curAlt, 14);
            const ang = rng() * Math.PI * 2;
            animal.targetPos = {
              x: Math.max(90, Math.min(world.map.width - 90, animal.x + Math.cos(ang) * 180)),
              y: Math.max(MOUNTAIN_BAND_Y + 45, Math.min(world.map.height - 90, animal.y + Math.sin(ang) * 160)),
            };
          } else {
            const nextAlt = Math.max(0, curAlt - 54 * animalDt);
            animal.altitude = nextAlt;
            animal.x = Math.max(80, Math.min(world.map.width - 80, animal.x + animal.vx * 0.45 * animalDt));
            animal.y = Math.max(
              MOUNTAIN_BAND_Y + 38,
              Math.min(world.map.height - 80, animal.y + animal.vy * 0.45 * animalDt)
            );
            animal.walkPhase += animalDt * 6;
            if (nextAlt <= 0.4) {
              animal.altitude = 0;
              animal.flightTimer = 0;
              animal.state = 'grazing';
              animal.stateTimer = 2 + rng() * 3.2;
              animal.targetPos = null;
              animal.vx = 0;
              animal.vy = 0;
            }
          }
        }
        continue;
      }

      // Verifica se algum caçador/agente próximo assustou a ave pousada → decolagem imediata
      let birdThreat: Agent | null = null;
      let birdThreatDist = stats.threatDist;
      for (let hi = 0; hi < world.agents.length; hi++) {
        const ag = world.agents[hi];
        if (!ag.alive || ag.unconscious || ag.isInsideHouse || ag.inDungeonId) continue;
        const limit = ag.action === 'hunting' ? stats.threatDist : stats.threatDist * 0.56;
        const d = Math.hypot(ag.x - animal.x, ag.y - animal.y);
        if (d < limit && d < birdThreatDist) {
          birdThreatDist = d;
          birdThreat = ag;
        }
      }
      if (birdThreat) {
        const dx = animal.x - birdThreat.x;
        const dy = animal.y - birdThreat.y;
        const len = Math.max(1, Math.hypot(dx, dy));
        const flyDist = 290 + rng() * 90;
        animal.state = 'fleeing';
        animal.flightTimer = 3.2 + rng() * 1.3;
        animal.stateTimer = animal.flightTimer;
        animal.altitude = Math.min(28, Math.max(animal.altitude ?? 0, 80 * Math.max(animalDt, 0.14)));
        animal.targetPos = {
          x: Math.max(90, Math.min(world.map.width - 90, animal.x + (dx / len) * flyDist)),
          y: Math.max(MOUNTAIN_BAND_Y + 45, Math.min(world.map.height - 90, animal.y + (dy / len) * flyDist)),
        };
        animal.vx = (dx / len) * stats.fleeSpeed;
        animal.vy = (dy / len) * stats.fleeSpeed;
        animal.facing = animal.vx >= 0 ? 1 : -1;
        animal.x = Math.max(80, Math.min(world.map.width - 80, animal.x + animal.vx * animalDt));
        animal.y = Math.max(MOUNTAIN_BAND_Y + 38, Math.min(world.map.height - 80, animal.y + animal.vy * animalDt));
        animal.walkPhase += animalDt * 9;
        continue;
      }
    }

    // ── Urso territorial (`bear`): leash curto ~280px sobre homeX/homeY, aggro < 95px ou atacado, nunca entra no vale central (salvo isDivineSummon) ──
    if (animal.species === 'bear') {
      const homeX = animal.homeX ?? animal.x;
      const homeY = animal.homeY ?? animal.y;
      if (animal.homeX === undefined) animal.homeX = homeX;
      if (animal.homeY === undefined) animal.homeY = homeY;
      const isDivine = Boolean(animal.isDivineSummon);
      const BEAR_LEASH_RADIUS = 280;
      const BEAR_AGGRO_RADIUS = 95;
      const distHome = Math.hypot(animal.x - homeX, animal.y - homeY);

      if (!isDivine && distHome > BEAR_LEASH_RADIUS) {
        animal.aggroTargetId = null;
        animal.state = 'wandering';
        animal.targetPos = { x: homeX, y: homeY };
        moveTowardWithBridge(animal, homeX, homeY, stats.wanderSpeed * 1.35, animalDt, world);
        continue;
      }

      const canBearTarget = (ag: Agent): boolean => {
        if (!ag.alive || ag.unconscious || ag.isInsideHouse || ag.inDungeonId) return false;
        if (!isDivine && isPointInCentralChunk(ag.x, ag.y, 0, world.map)) return false;
        if (!isDivine && Math.hypot(ag.x - homeX, ag.y - homeY) > BEAR_LEASH_RADIUS + 40) return false;
        return Math.hypot(ag.x - animal.x, ag.y - animal.y) <= 230;
      };

      let aggroTarget = animal.aggroTargetId
        ? world.agents.find((a) => a.id === animal.aggroTargetId && canBearTarget(a)) ?? null
        : null;

      if (!aggroTarget) {
        animal.aggroTargetId = null;
        let closestDist = BEAR_AGGRO_RADIUS;
        for (let ai = 0; ai < world.agents.length; ai++) {
          const ag = world.agents[ai];
          if (ag.lifeStage === 'child' && animal.health >= animal.maxHealth) continue;
          if (!canBearTarget(ag)) continue;
          const d = Math.hypot(ag.x - animal.x, ag.y - animal.y);
          if (d < closestDist) {
            closestDist = d;
            aggroTarget = ag;
          }
        }
        if (aggroTarget) {
          animal.aggroTargetId = aggroTarget.id;
          animal.state = 'fighting';
          animal.stateTimer = 4.5;
        }
      }

      if (aggroTarget) {
        animal.state = 'fighting';
        animal.stateTimer = Math.max(animal.stateTimer, 1.5);
        const distToTarget = Math.hypot(aggroTarget.x - animal.x, aggroTarget.y - animal.y);
        if (distToTarget > 34) {
          const chargeMult = (animal.chargeTimer ?? 0) > 0 ? 1.22 : 1.05;
          moveTowardWithBridge(
            animal,
            aggroTarget.x,
            aggroTarget.y,
            stats.fleeSpeed * chargeMult,
            animalDt,
            world
          );
        } else {
          animal.vx = 0;
          animal.vy = 0;
          animal.facing = aggroTarget.x >= animal.x ? 1 : -1;
        }
        const updatedDist = Math.hypot(aggroTarget.x - animal.x, aggroTarget.y - animal.y);
        if (updatedDist <= 38 && (animal.combatCooldown ?? 0) <= 0) {
          animal.facing = aggroTarget.x >= animal.x ? 1 : -1;
          animal.combatCooldown = getAnimalCombatProfile('bear').cooldown;
          animal.walkPhase += 0.9;
          const hit = resolveAnimalRetaliationAttack(animal, aggroTarget, world, rng);
          applyCombatHitConsequences(world, animal, aggroTarget, hit, rng);
        }
        continue;
      }
    }

    // Javali em combate ativo ('fighting') quando atacado ou encurralado por caçador/defensor
    if (animal.species === 'boar') {
      let aggroTarget = animal.aggroTargetId
        ? world.agents.find(
            (a) =>
              a.id === animal.aggroTargetId &&
              a.alive &&
              !a.unconscious &&
              !a.isInsideHouse &&
              Math.hypot(a.x - animal.x, a.y - animal.y) <= 220
          ) ?? null
        : null;

      if (aggroTarget && aggroTarget.action === 'fleeing') {
        const closeDefender = world.agents.find(
          (d) =>
            d.alive &&
            d.species === 'human' &&
            !d.unconscious &&
            !d.isInsideHouse &&
            d.action === 'defending' &&
            d.targetId === animal.id &&
            Math.hypot(d.x - animal.x, d.y - animal.y) <= 75
        );
        if (closeDefender) {
          aggroTarget = closeDefender;
          animal.aggroTargetId = closeDefender.id;
        }
      }

      if (!aggroTarget) {
        animal.aggroTargetId = null;
        const closeCombatant =
          world.agents.find(
            (d) =>
              d.alive &&
              d.species === 'human' &&
              !d.unconscious &&
              !d.isInsideHouse &&
              d.action === 'defending' &&
              d.targetId === animal.id &&
              Math.hypot(d.x - animal.x, d.y - animal.y) <= 95
          ) ??
          hunters.find(
            (h) =>
              !h.isInsideHouse &&
              (h.targetId === animal.id || animal.health < animal.maxHealth) &&
              Math.hypot(h.x - animal.x, h.y - animal.y) <= 48
          );
        if (closeCombatant) {
          aggroTarget = closeCombatant;
          animal.aggroTargetId = closeCombatant.id;
          animal.state = 'fighting';
          animal.stateTimer = 4.2;
        }
      }

      if (aggroTarget) {
        animal.state = 'fighting';
        animal.stateTimer = Math.max(animal.stateTimer, 1.5);
        const distToTarget = Math.hypot(aggroTarget.x - animal.x, aggroTarget.y - animal.y);
        if (distToTarget > 30) {
          const chargeMult = (animal.chargeTimer ?? 0) > 0 ? 1.25 : 1.05;
          moveTowardWithBridge(
            animal,
            aggroTarget.x,
            aggroTarget.y,
            stats.fleeSpeed * chargeMult,
            animalDt,
            world
          );
        } else {
          animal.vx = 0;
          animal.vy = 0;
          animal.facing = aggroTarget.x >= animal.x ? 1 : -1;
        }

        const updatedDist = Math.hypot(aggroTarget.x - animal.x, aggroTarget.y - animal.y);
        if (updatedDist <= 34 && (animal.combatCooldown ?? 0) <= 0) {
          animal.facing = aggroTarget.x >= animal.x ? 1 : -1;
          animal.combatCooldown = getAnimalCombatProfile('boar').cooldown;
          animal.walkPhase += 0.9;
          const hit = resolveAnimalRetaliationAttack(animal, aggroTarget, world, rng);
          applyCombatHitConsequences(world, animal, aggroTarget, hit, rng);
        }
        continue;
      }
    }

    let threat: Agent | null = null;
    let threatDist = stats.threatDist;
    if (animal.species !== 'bear') {
      for (const hunter of hunters) {
        const d = Math.hypot(hunter.x - animal.x, hunter.y - animal.y);
        if (d < threatDist) {
          threatDist = d;
          threat = hunter;
        }
      }
    }

    if (threat) {
      animal.state = 'fleeing';
      animal.stateTimer = animal.species === 'rabbit' ? 2.8 : 2.4;
      const dx = animal.x - threat.x;
      const dy = animal.y - threat.y;
      const len = Math.max(1, Math.hypot(dx, dy));
      const fleeDist = animal.species === 'rabbit' ? 210 : 190;
      const tx = Math.max(
        80,
        Math.min(world.map.width - 80, animal.x + (dx / len) * fleeDist)
      );
      const ty = Math.max(
        MOUNTAIN_BAND_Y + 38,
        Math.min(world.map.height - 80, animal.y + (dy / len) * fleeDist)
      );
      const prevX = animal.x;
      const prevY = animal.y;
      moveTowardWithBridge(animal, tx, ty, stats.fleeSpeed, animalDt, world);
      const moved = Math.hypot(animal.x - prevX, animal.y - prevY);

      // Cervo, cabra e alce encurralados podem desferir coice/investida defensiva
      const canCorneredRetaliate =
        (animal.species === 'deer' && animal.health < animal.maxHealth * 0.7) ||
        (animal.species === 'goat' && animal.health <= animal.maxHealth) ||
        (animal.species === 'elk' && animal.health < animal.maxHealth * 0.85);
      if (
        canCorneredRetaliate &&
        moved < 0.35 * stats.fleeSpeed * animalDt &&
        threatDist <= 44 &&
        (animal.combatCooldown ?? 0) <= 0
      ) {
        animal.combatCooldown = getAnimalCombatProfile(animal.species).cooldown;
        animal.facing = threat.x >= animal.x ? 1 : -1;
        const hit = resolveAnimalRetaliationAttack(animal, threat, world, rng);
        applyCombatHitConsequences(world, animal, threat, hit, rng);
      }
      continue;
    }

    animal.stateTimer -= animalDt;

    if (animal.state === 'fleeing' || animal.state === 'fighting') {
      if (animal.stateTimer <= 0) {
        animal.state = 'grazing';
        animal.stateTimer = 2 + rng() * 3;
        animal.vx = 0;
        animal.vy = 0;
      }
    } else if (animal.state === 'wandering') {
      if (animal.targetPos) {
        const dist = moveTowardWithBridge(
          animal,
          animal.targetPos.x,
          animal.targetPos.y,
          stats.wanderSpeed,
          animalDt,
          world
        );
        if (dist <= 16 || animal.stateTimer <= 0) {
          animal.state = 'grazing';
          animal.stateTimer = (animal.species === 'rabbit' ? 1.8 : 2.8) + rng() * 4.0;
          animal.targetPos = null;
          animal.vx = 0;
          animal.vy = 0;
        }
      } else {
        animal.state = 'grazing';
        animal.stateTimer = 2.5;
      }
    } else {
      animal.vx = 0;
      animal.vy = 0;
      if (animal.stateTimer <= 0) {
        const angle = rng() * Math.PI * 2;
        const dist = (animal.species === 'rabbit' ? 52 : 70) + rng() * 130;
        const anchorX = animal.species === 'bear' && !animal.isDivineSummon ? (animal.homeX ?? animal.x) : animal.x;
        const anchorY = animal.species === 'bear' && !animal.isDivineSummon ? (animal.homeY ?? animal.y) : animal.y;
        const nx = Math.max(
          90,
          Math.min(world.map.width - 90, anchorX + Math.cos(angle) * dist)
        );
        const ny = Math.max(
          MOUNTAIN_BAND_Y + 45,
          Math.min(world.map.height - 90, anchorY + Math.sin(angle) * dist)
        );
        const waterPad = animal.species === 'duck' ? 12 : 32;
        if (!isPointInWater(nx, ny, world.map, waterPad)) {
          animal.targetPos = { x: nx, y: ny };
          animal.state = 'wandering';
          animal.stateTimer = (animal.species === 'rabbit' ? 2.8 : 4) + rng() * 3.8;
        } else {
          animal.stateTimer = 2;
        }
      }
    }
  }
}

function updateResources(world: WorldState, simDt: number): void {
  const isFertileRain = world.divineWeather?.kind === 'fertile_rain';
  const treeWinterFactor = world.time.season === 'Inverno' ? 0.5 : 1;
  const baseForageFactor =
    world.time.season === 'Primavera'
      ? 1.35
      : world.time.season === 'Verão'
        ? 1.2
        : world.time.season === 'Outono'
          ? 0.65
          : 0; // Inverno: arbustos e frutíferas entram em dormência
  const forageSeasonFactor = isFertileRain
    ? Math.max(0.65, baseForageFactor) * 2.2
    : baseForageFactor;

  for (let i = world.resources.length - 1; i >= 0; i--) {
    const r = world.resources[i];
    if (r.hitFlash > 0) {
      r.hitFlash = Math.max(0, r.hitFlash - simDt);
    }
    if (r.shakeTimer > 0) {
      r.shakeTimer = Math.max(0, r.shakeTimer - simDt);
    }

    if ((r.kind === 'berry_bush' || r.kind === 'fruit_tree') && r.amount < r.maxAmount) {
      if (forageSeasonFactor > 0) {
        const isDrought = world.naturalWeather?.kind === 'heatwave_drought';
        const nearWell = isDrought
          ? world.villages.some((v) => isNearCompletedWaterWell(world, v.id, r.x, r.y, 160))
          : false;
        const droughtFactor = isDrought && !nearWell && !isFertileRain ? 0.45 : 1.0;
        const regenDuration = r.kind === 'fruit_tree' ? 22 : 18;
        r.regenTimer += simDt * forageSeasonFactor * droughtFactor;
        if (r.regenTimer >= regenDuration) {
          r.regenTimer = 0;
          r.amount = Math.min(r.maxAmount, r.amount + 1);
        }
      }
    } else if (r.kind === 'tree') {
      if (r.treeStage === 'falling') {
        r.fallProgress = Math.min(1, r.fallProgress + simDt * 1.15);
        if (r.fallProgress >= 1) {
          r.treeStage = 'stump';
          markResourceSpatialIndexDirty(world.resources);
          r.regenTimer = 0;
        }
      } else if (r.treeStage === 'stump') {
        if (isBlockedForTreeRegrowth(r.x, r.y, world.structures, world.farmPlots)) {
          world.resources.splice(i, 1);
          markResourceSpatialIndexDirty(world.resources);
          continue;
        }
        r.regenTimer += simDt * treeWinterFactor;
        if (r.regenTimer >= TREE_STUMP_DURATION) {
          r.treeStage = 'sapling';
          markResourceSpatialIndexDirty(world.resources);
          r.growthProgress = 0.14;
          r.regenTimer = 0;
        }
      } else if (r.treeStage === 'sapling') {
        if (isBlockedForTreeRegrowth(r.x, r.y, world.structures, world.farmPlots)) {
          world.resources.splice(i, 1);
          markResourceSpatialIndexDirty(world.resources);
          continue;
        }
        r.growthProgress = Math.min(
          1,
          r.growthProgress + (simDt * treeWinterFactor) / TREE_SAPLING_GROW_DURATION
        );
        if (r.growthProgress >= 1) {
          r.treeStage = 'adult';
          markResourceSpatialIndexDirty(world.resources);
          r.growthProgress = 1;
          r.amount = r.maxAmount;
        }
      }
    }
  }
}

function tryNudgeEntity(
  entity: { x: number; y: number },
  dx: number,
  dy: number,
  world: WorldState
): void {
  const nx = Math.max(52, Math.min(world.map.width - 52, entity.x + dx));
  const ny = Math.max(MOUNTAIN_BAND_Y + 20, Math.min(world.map.height - 58, entity.y + dy));
  if (
    isPointInWater(nx, ny, world.map, 4) &&
    !isPointOnBridge(nx, ny, world.map.bridge)
  ) {
    return;
  }
  entity.x = nx;
  entity.y = ny;
}

const SEPARATION_CELL_SIZE = 64;
const sepAgentBuckets = new Map<number, number[]>();
const sepAnimalBuckets = new Map<number, number[]>();
const sepMonsterBuckets = new Map<number, number[]>();

function sepCellKey(x: number, y: number): number {
  const cx = Math.floor(x / SEPARATION_CELL_SIZE) + 512;
  const cy = Math.floor(y / SEPARATION_CELL_SIZE) + 512;
  return cx * 2048 + cy;
}

function isSeparableAgent(a: Agent): boolean {
  return Boolean(
    a.alive &&
      !a.isInsideHouse &&
      !a.activeCamp &&
      !a.unconscious &&
      !a.captiveInStructureId &&
      !a.inDungeonId
  );
}

function applyGentleSeparation(world: WorldState, simDt: number): void {
  const { agents, animals, structures } = world;

  sepAgentBuckets.clear();
  for (let i = 0; i < agents.length; i++) {
    const a = agents[i];
    if (!isSeparableAgent(a)) continue;
    const key = sepCellKey(a.x, a.y);
    let bucket = sepAgentBuckets.get(key);
    if (!bucket) {
      bucket = [];
      sepAgentBuckets.set(key, bucket);
    }
    bucket.push(i);
  }

  sepAnimalBuckets.clear();
  for (let i = 0; i < animals.length; i++) {
    const an = animals[i];
    if (an.state === 'dead') continue;
    const key = sepCellKey(an.x, an.y);
    let bucket = sepAnimalBuckets.get(key);
    if (!bucket) {
      bucket = [];
      sepAnimalBuckets.set(key, bucket);
    }
    bucket.push(i);
  }

  const monsters = world.monsters ?? [];
  sepMonsterBuckets.clear();
  for (let i = 0; i < monsters.length; i++) {
    const m = monsters[i];
    if (m.state === 'dead' || m.dungeonId) continue;
    const key = sepCellKey(m.x, m.y);
    let bucket = sepMonsterBuckets.get(key);
    if (!bucket) {
      bucket = [];
      sepMonsterBuckets.set(key, bucket);
    }
    bucket.push(i);
  }

  // 1. Separação suave entre habitantes via grade espacial O(n)
  const agentMinDist = 28;
  const agentMinDistSq = agentMinDist * agentMinDist;
  for (let i = 0; i < agents.length; i++) {
    const a = agents[i];
    if (!isSeparableAgent(a) || a.action === 'resting') continue;
    const cx = Math.floor(a.x / SEPARATION_CELL_SIZE) + 512;
    const cy = Math.floor(a.y / SEPARATION_CELL_SIZE) + 512;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const bucket = sepAgentBuckets.get((cx + ox) * 2048 + (cy + oy));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const j = bucket[k];
          if (j <= i) continue;
          const b = agents[j];
          if (b.action === 'resting') continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < agentMinDistSq) {
            const d = Math.sqrt(d2);
            const nx = d > 0.01 ? dx / d : Math.cos(i * 1.7 + j);
            const ny = d > 0.01 ? dy / d : Math.sin(i * 1.7 + j);
            const push = ((agentMinDist - d) / agentMinDist) * 36 * simDt;
            tryNudgeEntity(a, -nx * push, -ny * push, world);
            tryNudgeEntity(b, nx * push, ny * push, world);
          }
        }
      }
    }
  }

  // 2. Separação suave entre habitantes e animais via grade espacial
  for (let i = 0; i < agents.length; i++) {
    const ag = agents[i];
    if (!isSeparableAgent(ag)) continue;
    const cx = Math.floor(ag.x / SEPARATION_CELL_SIZE) + 512;
    const cy = Math.floor(ag.y / SEPARATION_CELL_SIZE) + 512;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const bucket = sepAnimalBuckets.get((cx + ox) * 2048 + (cy + oy));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const an = animals[bucket[k]];
          if (isAnimalAirborne(an)) continue;
          if (ag.action === 'hunting' && ag.targetId === an.id) continue;
          const isSmall = an.species === 'rabbit' || an.species === 'duck' || an.species === 'pheasant';
          const minDist = isSmall ? 18 : 24;
          const dx = an.x - ag.x;
          const dy = an.y - ag.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > 0.01 && d2 < minDist * minDist) {
            const d = Math.sqrt(d2);
            const push = ((minDist - d) / minDist) * 32 * simDt;
            const nx = dx / d;
            const ny = dy / d;
            tryNudgeEntity(ag, -nx * push * 0.45, -ny * push * 0.45, world);
            tryNudgeEntity(an, nx * push * 0.55, ny * push * 0.55, world);
          }
        }
      }
    }
  }

  // 3. Separação leve entre animais via grade espacial
  for (let i = 0; i < animals.length; i++) {
    const a = animals[i];
    if (a.state === 'dead' || isAnimalAirborne(a)) continue;
    const cx = Math.floor(a.x / SEPARATION_CELL_SIZE) + 512;
    const cy = Math.floor(a.y / SEPARATION_CELL_SIZE) + 512;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const bucket = sepAnimalBuckets.get((cx + ox) * 2048 + (cy + oy));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const j = bucket[k];
          if (j <= i) continue;
          const b = animals[j];
          if (isAnimalAirborne(b)) continue;
          const isSmall =
            a.species === 'rabbit' ||
            b.species === 'rabbit' ||
            a.species === 'duck' ||
            b.species === 'duck' ||
            a.species === 'pheasant' ||
            b.species === 'pheasant';
          const minDist = isSmall ? 15 : 20;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > 0.01 && d2 < minDist * minDist) {
            const d = Math.sqrt(d2);
            const push = ((minDist - d) / minDist) * 24 * simDt;
            const nx = dx / d;
            const ny = dy / d;
            tryNudgeEntity(a, -nx * push, -ny * push, world);
            tryNudgeEntity(b, nx * push, ny * push, world);
          }
        }
      }
    }
  }

  // 4. Zona de exclusão elíptica da fogueira e afastamento leve de pegadas sólidas
  for (let sIdx = 0; sIdx < structures.length; sIdx++) {
    const s = structures[sIdx];
    if (s.kind === 'campfire') {
      const cx = Math.floor(s.x / SEPARATION_CELL_SIZE) + 512;
      const cy = Math.floor(s.y / SEPARATION_CELL_SIZE) + 512;
      const pushOutOfCampfire = (entity: { x: number; y: number }, seed: number) => {
        const dx = entity.x - s.x;
        const dy = entity.y - s.y;
        const ex = dx / CAMPFIRE_EXCLUSION_RX;
        const ey = dy / CAMPFIRE_EXCLUSION_RY;
        const norm = Math.hypot(ex, ey);
        if (norm < 1) {
          const dirX = norm > 0.01 ? ex / norm : Math.cos(seed * 1.9);
          const dirY = norm > 0.01 ? ey / norm : Math.sin(seed * 1.9);
          const strength = (1 - norm) * 65 * simDt;
          tryNudgeEntity(entity, dirX * strength, dirY * strength * 0.72, world);
        }
      };
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const key = (cx + ox) * 2048 + (cy + oy);
          const ab = sepAgentBuckets.get(key);
          if (ab) {
            for (let k = 0; k < ab.length; k++) {
              const ag = agents[ab[k]];
              if (ag.action === 'resting') continue;
              pushOutOfCampfire(ag, ab[k] + 1);
            }
          }
          const anb = sepAnimalBuckets.get(key);
          if (anb) {
            for (let k = 0; k < anb.length; k++) {
              pushOutOfCampfire(animals[anb[k]], anb[k] + 17);
            }
          }
        }
      }
    } else {
      const solidR = getSolidCollisionRadiusForStructure(s);
      if (solidR > 0) {
        const coreY = s.y - 4;
        const cx = Math.floor(s.x / SEPARATION_CELL_SIZE) + 512;
        const cy = Math.floor(coreY / SEPARATION_CELL_SIZE) + 512;
        const pushCircleOut = (entity: { x: number; y: number }, eR: number, mult: number) => {
          const dx = entity.x - s.x;
          const dy = entity.y - coreY;
          const minR = solidR + eR;
          const d = Math.hypot(dx, dy);
          if (d > 0.001 && d < minR) {
            const strength = (minR - d) * mult * simDt;
            tryNudgeEntity(entity, (dx / d) * strength, (dy / d) * strength, world);
          }
        };
        for (let ox = -1; ox <= 1; ox++) {
          for (let oy = -1; oy <= 1; oy++) {
            const key = (cx + ox) * 2048 + (cy + oy);
            const ab = sepAgentBuckets.get(key);
            if (ab) {
              for (let k = 0; k < ab.length; k++) {
                const ag = agents[ab[k]];
                if (
                  ag.action === 'building' ||
                  ag.action === 'resting' ||
                  ag.action === 'eating' ||
                  ag.action === 'chopping' ||
                  ag.action === 'mining' ||
                  ag.action === 'foraging' ||
                  ag.action === 'farming' ||
                  ag.action === 'fishing'
                ) {
                  continue;
                }
                pushCircleOut(ag, 6, 4.5);
              }
            }
            const mb = sepMonsterBuckets.get(key);
            if (mb) {
              for (let k = 0; k < mb.length; k++) {
                pushCircleOut(monsters[mb[k]], 8, 4.0);
              }
            }
          }
        }
      }
    }
  }

  // 5. Separação suave entre monstros ativos e entre monstros e habitantes
  const monsterMinDist = 26;
  const monsterMinDistSq = monsterMinDist * monsterMinDist;
  for (let i = 0; i < monsters.length; i++) {
    const m = monsters[i];
    if (m.state === 'dead' || m.dungeonId) continue;
    const cx = Math.floor(m.x / SEPARATION_CELL_SIZE) + 512;
    const cy = Math.floor(m.y / SEPARATION_CELL_SIZE) + 512;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const key = (cx + ox) * 2048 + (cy + oy);
        const mb = sepMonsterBuckets.get(key);
        if (mb) {
          for (let k = 0; k < mb.length; k++) {
            const j = mb[k];
            if (j <= i) continue;
            const b = monsters[j];
            const dx = b.x - m.x;
            const dy = b.y - m.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < monsterMinDistSq) {
              const d = Math.sqrt(d2);
              const nx = d > 0.01 ? dx / d : Math.cos(i * 2.1 + j);
              const ny = d > 0.01 ? dy / d : Math.sin(i * 2.1 + j);
              const push = ((monsterMinDist - d) / monsterMinDist) * 38 * simDt;
              tryNudgeEntity(m, -nx * push, -ny * push, world);
              tryNudgeEntity(b, nx * push, ny * push, world);
            }
          }
        }
        const ab = sepAgentBuckets.get(key);
        if (ab) {
          for (let k = 0; k < ab.length; k++) {
            const ag = agents[ab[k]];
            const dx = ag.x - m.x;
            const dy = ag.y - m.y;
            const d2 = dx * dx + dy * dy;
            if (d2 > 0.01 && d2 < 22 * 22) {
              const d = Math.sqrt(d2);
              const push = ((22 - d) / 22) * 28 * simDt;
              const nx = dx / d;
              const ny = dy / d;
              tryNudgeEntity(m, -nx * push * 0.5, -ny * push * 0.5, world);
              tryNudgeEntity(ag, nx * push * 0.5, ny * push * 0.5, world);
            }
          }
        }
      }
    }
  }

  // 6. Afastamento suave de troncos de árvores adultas, veios de minério e rochas grandes
  const resources = world.resources;
  const resIndex = getResourceSpatialIndex(resources);
  for (let p = 0; p < resIndex.solidIndices.length; p++) {
    const r = resources[resIndex.solidIndices[p]];
    const solidR = resIndex.solidRadii[p];
    const cx = Math.floor(r.x / SEPARATION_CELL_SIZE) + 512;
    const cy = Math.floor(r.y / SEPARATION_CELL_SIZE) + 512;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const ab = sepAgentBuckets.get((cx + ox) * 2048 + (cy + oy));
        if (!ab) continue;
        for (let k = 0; k < ab.length; k++) {
          const ag = agents[ab[k]];
          if (ag.targetId === r.id || ag.action === 'chopping' || ag.action === 'mining' || ag.action === 'foraging') {
            continue;
          }
          const dx = ag.x - r.x;
          const dy = ag.y - r.y;
          const minR = solidR + 6;
          const d = Math.hypot(dx, dy);
          if (d > 0.001 && d < minR) {
            const strength = (minR - d) * 3.5 * simDt;
            tryNudgeEntity(ag, (dx / d) * strength, (dy / d) * strength, world);
          }
        }
      }
    }
  }

  const decor = world.map.decor;
  for (let i = 0; i < decor.length; i++) {
    const dProp = decor[i];
    const solidR = getSolidCollisionRadiusForDecor(dProp);
    if (solidR <= 0) continue;
    const cx = Math.floor(dProp.x / SEPARATION_CELL_SIZE) + 512;
    const cy = Math.floor(dProp.y / SEPARATION_CELL_SIZE) + 512;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const ab = sepAgentBuckets.get((cx + ox) * 2048 + (cy + oy));
        if (!ab) continue;
        for (let k = 0; k < ab.length; k++) {
          const ag = agents[ab[k]];
          const dx = ag.x - dProp.x;
          const dy = ag.y - dProp.y;
          const minR = solidR + 6;
          const d = Math.hypot(dx, dy);
          if (d > 0.001 && d < minR) {
            const strength = (minR - d) * 3.8 * simDt;
            tryNudgeEntity(ag, (dx / d) * strength, (dy / d) * strength, world);
          }
        }
      }
    }
  }
}

function handleNewDayEcosystem(world: WorldState, rng: () => number): void {
  pruneExpiredRumors(world);
  pruneExpiredPrayers(world);
  processLostGodSuccessionDaily(world, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  maybeGeneratePrayerDaily(world);
  for (const a of world.agents) {
    if (a.alive) resetRelentlessEndurance(a);
  }
  // Repovoamento suave da fauna respeitando orçamento natural global (< 95) e proteção contra ursos no vale central
  const NATURAL_ANIMAL_GLOBAL_CAP = 92;
  let totalNaturalAlive = world.animals.filter((a) => a.state !== 'dead' && a.health > 0).length;
  const spawnSpeciesIfLow = (
    species: Animal['species'],
    minCount: number,
    chance: number,
    minDist: number,
    maxDist: number
  ) => {
    if (totalNaturalAlive >= NATURAL_ANIMAL_GLOBAL_CAP) return;
    if (rng() >= chance || world.villages.length === 0) return;
    const village = world.villages[Math.floor(rng() * world.villages.length)] ?? world.villages[0];
    const localRadius = maxDist + 240;
    const live = world.animals.filter(
      (a) =>
        a.species === species &&
        a.state !== 'dead' &&
        Math.hypot(a.x - village.centerX, a.y - village.centerY) <= localRadius
    ).length;
    if (live >= minCount) return;
    const angle = rng() * Math.PI * 2;
    const dist = minDist + rng() * (maxDist - minDist);
    const x = Math.max(
      120,
      Math.min(world.map.width - 120, village.centerX + Math.cos(angle) * dist)
    );
    const y = Math.max(
      MOUNTAIN_BAND_Y + 90,
      Math.min(world.map.height - 120, village.centerY + Math.sin(angle) * dist * 0.8)
    );
    if (species === 'bear') {
      if (isPointInCentralChunk(x, y, 0, world.map)) return;
      if (world.villages.some((v) => Math.hypot(x - v.centerX, y - v.centerY) < 650)) return;
    }
    if (isPointInWater(x, y, world.map, species === 'duck' ? 14 : 45)) return;
    const stats = getAnimalSpeciesStats(species);
    const coatColor =
      species === 'bear'
        ? '#4A3426'
        : species === 'elk'
          ? '#7D5B3E'
          : species === 'goat'
            ? '#D8D0C0'
            : species === 'duck'
              ? '#3B6E4C'
              : species === 'pheasant'
                ? '#9E532E'
                : species === 'boar'
                  ? '#5D4432'
                  : species === 'rabbit'
                    ? '#C29A70'
                    : '#AE7549';
    const spawned: Animal = {
      id: `ani_${world.nextId++}`,
      species,
      x,
      y,
      vx: 0,
      vy: 0,
      facing: rng() > 0.5 ? 1 : -1,
      walkPhase: 0,
      state: 'grazing',
      stateTimer: 2,
      targetPos: null,
      health: stats.maxHealth,
      maxHealth: stats.maxHealth,
      armorClass: getAnimalCombatProfile(species).armorClass,
      combatCooldown: 0,
      aggroTargetId: null,
      chargeTimer: 0,
      hasAntlers: species === 'elk' || (species === 'deer' && rng() > 0.5),
      scale:
        species === 'rabbit' || species === 'duck' || species === 'pheasant'
          ? 0.9 + rng() * 0.18
          : 0.94 + rng() * 0.16,
      coatColor,
      fadeTimer: 0,
    };
    if (species === 'bear') {
      spawned.homeX = x;
      spawned.homeY = y;
    }
    world.animals.push(spawned);
    totalNaturalAlive += 1;
  };

  const isWinter = world.time.season === 'Inverno';
  const winterSpawnMult = isWinter ? 0.55 : 1.0;
  spawnSpeciesIfLow('deer', isWinter ? 5 : 8, 0.5 * winterSpawnMult, 300, 620);
  spawnSpeciesIfLow('rabbit', isWinter ? 3 : 5, 0.5 * winterSpawnMult, 190, 440);
  spawnSpeciesIfLow('boar', isWinter ? 3 : 4, 0.45 * winterSpawnMult, 320, 640);
  spawnSpeciesIfLow('pheasant', isWinter ? 2 : 3, 0.35 * winterSpawnMult, 240, 540);
  spawnSpeciesIfLow('duck', isWinter ? 1 : 2, 0.3 * winterSpawnMult, 200, 520);
  spawnFaunaNearGoblinCamps(world, rng);

  // Reavaliação diária orgânica de profissões, hortas e clãs (fundação & rebelião interna)
  updateVillageProfessions(world, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  if (
    world.discoveries.agriculture &&
    world.villages.some((v) => world.farmPlots.filter((p) => p.villageId === v.id).length < 9)
  ) {
    ensureVillageFarmPlots(world, rng);
  }
  // Fase 5A (Manor Lords): produção diária passiva dos quintais produtivos (Lv.2/Lv.3) e influência territorial 3×3
  runDailyBackyardProduction(world);
  updateTerritorialInfluenceDaily(world);
  if (world.time.season !== 'Inverno') {
    for (const r of world.resources) {
      if (r.kind === 'herb_patch_wild' && r.amount < r.maxAmount) {
        r.amount = Math.min(r.maxAmount, r.amount + 1);
      }
    }
  }
  const activeHerbPatches = world.resources.filter(
    (r) => r.kind === 'herb_patch_wild' && r.amount > 0
  ).length;
  if (activeHerbPatches < 4) {
    ensureWildHerbPatches(world, rng);
  }
  updateAgentMoodDaily(world, rng, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  updateSeasonalDiseasesDaily(world, rng, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  updateClansDaily(world, rng, (type, message, target, crest) =>
    pushWorldEvent(world, type, message, target, crest)
  );
  // Fase 5B (The Guild): Conselho da Vila, rivalidade dinástica e Cisão Orgânica (1×/dia)
  updateCouncilsAndSplitsDaily(world, (type, message, target, crest) =>
    pushWorldEvent(world, type, message, target, crest)
  );
  // Fase 8A Cut 1: Choque de Rumo entre Profeta e Conselho (1×/dia, antes da diplomacia)
  evaluateProphetCouncilClashesDaily(world, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  // Fase 5C + 8A Cut 2: Diplomacia em 4 estados, Terra Santa e Guerra Santa (1×/dia)
  updateDiplomacyDaily(world, (type, message, target, options) =>
    pushWorldEvent(world, type, message, target, undefined, options)
  );
  evaluateBloodFeudDuelsDaily(world, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  expireDesecratedStatuesDaily(world, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  maybeSpawnRacialSettlementDaily(world, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  updateDungeonsDaily(world, rng, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  clearExpiredMacroDirective(world);
  pruneExpiredDangerZonesDaily(world);
  updateGoblinCampsDaily(
    world,
    rng,
    (type, message, target) => pushWorldEvent(world, type, message, target),
    { respectGlobalCrisisGate: true }
  );
  updateBanditCampsDaily(
    world,
    rng,
    (type, message, target) => pushWorldEvent(world, type, message, target)
  );
  updateNemesisDaily(
    world,
    rng,
    (type, message, target, opts) => pushWorldEvent(world, type, message, target, undefined, opts),
    (dead) =>
      handleAgentLoss(
        dead,
        world,
        (type, msg, target, crest, opts) => pushWorldEvent(world, type, msg, target, crest, opts),
        { deathCause: 'combat', rng }
      )
  );
  updateNaturalWeatherDaily(
    world,
    rng,
    (type, message, target) => pushWorldEvent(world, type, message, target),
    { respectGlobalCrisisGate: true }
  );
  updateBossThreatDaily(
    world,
    rng,
    (type, message, target) => pushWorldEvent(world, type, message, target),
    { respectGlobalCrisisGate: true }
  );
  regenerateOreVeinsDaily(world);
  cleanupExpiredLootPouchesDaily(world);
  syncVillageGuildMembership(world);
  refreshGuildQuestBoard(world, rng, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  formAdventurerParty(world, rng, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  updateWorldEventsDaily(world, rng, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  decayOrganicTrailsDaily(world);
  assignOrRotateWatchtowerGuards(world);
  maybeSpawnMerchantCaravan(world, rng, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  if (
    world.merchantCaravan &&
    world.merchantCaravan.phase === 'parked' &&
    world.merchantCaravan.lastTradeDay !== world.time.totalDays
  ) {
    tradeVillageWithCaravan(world, rng, (type, message, target) =>
      pushWorldEvent(world, type, message, target)
    );
  }
  if (canStartSeasonalFestival(world) && world.time.dayOfSeason <= 3 && rng() < 0.45) {
    startSeasonalFestival(world, (type, message, target) =>
      pushWorldEvent(world, type, message, target)
    );
  }

  // Saneia eventual superlotação de moradias antes de avaliar novos nascimentos
  rebalanceVillageHousing(world);

  // Reposição diária das barraquinhas do mercador em todas as vilas (natalidade unificada em updateSocialLife)
  for (const village of world.villages) {
    for (const s of world.structures) {
      if (s.villageId === village.id && s.kind === 'market_stall' && s.complete) {
        restockMarketStallDaily(s, village, world, rng);
      }
    }
  }
}

const monsterDefenseRecruitTimer = new WeakMap<WorldState, number>();
const MONSTER_DEFENSE_RECRUIT_THROTTLE_SEC = 0.5;
// Detector transitório de impasse para defensores perseguindo monstros (0 bytes no save)
const defenderChaseStallByRef = new WeakMap<
  Agent,
  { targetId: string; timer: number; lastDist: number }
>();
const DEFENDER_CHASE_STALL_TIMEOUT_SEC = 3.2;

/**
 * Defesa orgânica de cada aldeia contra monstros hostis no perímetro (<= 540px por vila ou detectados por torre de vigia).
 */
function updateHumanDefenseVsMonsters(
  world: WorldState,
  simDt: number,
  rng: () => number
): void {
  if (!world.villages || world.villages.length === 0) return;

  const activeMonsters: Monster[] = [];
  const activeMonsterIds = new Set<string>();
  const monstersList = world.monsters ?? [];
  for (let i = 0; i < monstersList.length; i++) {
    const m = monstersList[i];
    if (m.state !== 'dead' && m.hp > 0) {
      activeMonsters.push(m);
      activeMonsterIds.add(m.id);
    }
  }
  const watchtowerDetected = getWatchtowerDetectedMonsters(world);
  const threatsByVillageId = new Map<string, Monster[]>();
  const allVillageThreats: Monster[] = [];
  const globalSeenIds = new Set<string>();

  for (const v of world.villages) {
    const vThreats: Monster[] = [];
    const seen = new Set<string>();
    for (const m of activeMonsters) {
      if (Math.hypot(m.x - v.centerX, m.y - v.centerY) <= 540) {
        vThreats.push(m);
        seen.add(m.id);
        if (!globalSeenIds.has(m.id)) {
          globalSeenIds.add(m.id);
          allVillageThreats.push(m);
        }
      }
    }
    for (const m of watchtowerDetected) {
      const nearest = getAgentVillage(world, { x: m.x, y: m.y }) ?? world.villages[0];
      if (nearest?.id === v.id && !seen.has(m.id)) {
        vThreats.push(m);
        seen.add(m.id);
        if (!globalSeenIds.has(m.id)) {
          globalSeenIds.add(m.id);
          allVillageThreats.push(m);
        }
      }
    }
    threatsByVillageId.set(v.id, vThreats);
  }
  const fallbackVillage = world.villages[0];

  // 1. Atualiza defensores que já estão engajando monstros e libera quem perdeu o alvo
  for (let i = 0; i < world.agents.length; i++) {
    const h = world.agents[i];
    if (
      !h.alive ||
      h.species !== 'human' ||
      h.unconscious ||
      h.action !== 'defending' ||
      h.isInsideHouse ||
      h.inDungeonId ||
      h.captiveInStructureId ||
      h.partyId ||
      h.diplomaticMission ||
      h.vendettaMission
    ) {
      continue;
    }
    if (h.isUnsettled || h.villageId === '') continue;
    const hVillage = getAgentVillage(world, h) ?? fallbackVillage;
    if (!hVillage) continue;

    if (h.guildClass === 'Clérigo' && tryCastClericHealingPrayer(h, world, rng)) {
      continue;
    }

    const targetMonster = h.targetId
      ? activeMonsters.find((m) => m.id === h.targetId)
      : undefined;

    if (targetMonster) {
      const dist = Math.hypot(targetMonster.x - h.x, targetMonster.y - h.y);
      const monsterDistToVillage = Math.hypot(
        targetMonster.x - hVillage.centerX,
        targetMonster.y - hVillage.centerY
      );
      const monsterDisengagedFar =
        targetMonster.state === 'patrolling' &&
        !targetMonster.aggroTargetId &&
        monsterDistToVillage > 560;
      const criticallyExhaustedAndSafe =
        h.needs.energy <= 5 &&
        (dist > 95 || (targetMonster.state !== 'fighting' && targetMonster.aggroTargetId !== h.id));

      if (
        h.needs.health <= HUNTER_RETREAT_HEALTH_PCT ||
        h.personality === 'Pacífico' ||
        h.lifeStage === 'child' ||
        criticallyExhaustedAndSafe
      ) {
        defenderChaseStallByRef.delete(h);
        clearAgentMilitiaRally(h);
        const rest = pickRestDestination(
          world,
          h,
          hVillage,
          getCampfire(world, hVillage.id),
          rng
        );
        h.action = 'resting';
        h.targetId = rest.targetId;
        h.targetPos = { x: rest.x, y: rest.y };
        h.actionLabel = criticallyExhaustedAndSafe ? 'Recuando por exaustão' : 'Recuando de monstro';
        h.thought = criticallyExhaustedAndSafe
          ? 'Minhas forças acabaram, preciso descansar!'
          : 'Estou ferido, preciso buscar abrigo!';
        continue;
      }

      if (monsterDisengagedFar) {
        defenderChaseStallByRef.delete(h);
        clearAgentMilitiaRally(h);
        h.targetId = null;
        h.targetPos = null;
        chooseNextAction(world, h, rng);
        continue;
      }

      // Reunião breve de milícia no clan_banner da própria vila (máx. 3.5s; cancela imediatamente se ameaça < 220px)
      const rally = stepAgentMilitiaRally(world, h, targetMonster.x, targetMonster.y);
      if (rally.mode === 'rallying' && rally.banner) {
        h.heldItem = getDefenseHeldItem(h);
        h.actionLabel = 'Reunindo milícia no estandarte';
        if (Math.hypot(rally.banner.x - h.x, rally.banner.y - h.y) > 34) {
          moveTowardWithBridge(
            h,
            rally.banner.x,
            rally.banner.y,
            getAgentSpeed(h, world) * 1.18,
            simDt,
            world
          );
        } else {
          h.vx = 0;
          h.vy = 0;
          h.facing = targetMonster.x >= h.x ? 1 : -1;
        }
        continue;
      }

      const weapon = getHunterWeapon(h);
      const isPhysicalRangedDef = weapon === 'bow' || weapon === 'crossbow';
      const isRangedDefender = isPhysicalRangedDef || h.guildClass === 'Mago';
      const defStance = isPhysicalRangedDef
        ? resolveArcherWeaponStance(h, world, { extraTarget: targetMonster })
        : 'bow';
      const useDefDagger = isPhysicalRangedDef && defStance === 'dagger';
      h.heldItem = getDefenseHeldItem(h);
      h.actionLabel = 'Defendendo a aldeia';
      const attackRange = useDefDagger
        ? SPEAR_HUNTER_RANGE + 12
        : isRangedDefender
          ? BOW_HUNTER_RANGE
          : SPEAR_HUNTER_RANGE + 12;
      if (!isWorldCooldownTickManaged(world)) {
        h.combatCooldown = Math.max(0, (h.combatCooldown ?? 0) - simDt);
      }

      if (isRangedDefender && !useDefDagger) {
        const moveState = stepRangedKiting(h, targetMonster.x, targetMonster.y, attackRange, simDt, world, {
          kiteDist: RANGED_KITE_DISTANCE,
          kiteSpeed: Math.max(52, getAgentSpeed(h, world) * 0.96),
          chaseSpeed: getAgentSpeed(h, world) * 1.15,
        });
        const distAfter = Math.hypot(targetMonster.x - h.x, targetMonster.y - h.y);
        if (
          (moveState === 'hold' || moveState === 'kiting' || moveState === 'paused' || distAfter <= attackRange) &&
          (h.combatCooldown ?? 0) <= 0
        ) {
          defenderChaseStallByRef.delete(h);
          h.combatCooldown = 1.15;
          h.actionProgress += 2.6;
          resolveAgentAttackMonster(h, targetMonster, weapon, world, rng, (type, msg, tgt) =>
            pushWorldEvent(world, type, msg, tgt)
          );
        }
      } else if (dist > attackRange) {
        moveTowardWithBridge(
          h,
          targetMonster.x,
          targetMonster.y,
          getAgentSpeed(h, world) * 1.15,
          simDt,
          world
        );
        const distAfter = Math.hypot(targetMonster.x - h.x, targetMonster.y - h.y);
        const prevStall = defenderChaseStallByRef.get(h);
        const madeProgress =
          prevStall && prevStall.targetId === targetMonster.id
            ? distAfter < prevStall.lastDist - 0.5
            : distAfter < dist - 0.5;
        if (distAfter <= attackRange) {
          defenderChaseStallByRef.delete(h);
          h.vx = 0;
          h.vy = 0;
          h.facing = targetMonster.x >= h.x ? 1 : -1;
          if ((h.combatCooldown ?? 0) <= 0) {
            h.combatCooldown = isRangedDefender && !useDefDagger ? 1.15 : 0.95;
            h.actionProgress += 2.6;
            resolveAgentAttackMonster(
              h,
              targetMonster,
              weapon,
              world,
              rng,
              (type, msg, tgt) => pushWorldEvent(world, type, msg, tgt),
              { implicitDagger: useDefDagger }
            );
          }
        } else if (madeProgress) {
          defenderChaseStallByRef.set(h, {
            targetId: targetMonster.id,
            timer: 0,
            lastDist: distAfter,
          });
        } else {
          const nextTimer =
            (prevStall && prevStall.targetId === targetMonster.id ? prevStall.timer : 0) + simDt;
          if (nextTimer >= 1.5 && nextTimer < DEFENDER_CHASE_STALL_TIMEOUT_SEC) {
            // Desvio perpendicular para contornar obstáculos sólidos/quinas
            const dx = targetMonster.x - h.x;
            const dy = targetMonster.y - h.y;
            const inv = distAfter > 0.01 ? 1 / distAfter : 1;
            moveTowardWithBridge(
              h,
              h.x - dy * inv * 48,
              h.y + dx * inv * 48,
              getAgentSpeed(h, world) * 1.05,
              simDt,
              world
            );
          }
          if (nextTimer >= DEFENDER_CHASE_STALL_TIMEOUT_SEC) {
            defenderChaseStallByRef.delete(h);
            clearAgentMilitiaRally(h);
            h.targetId = null;
            h.targetPos = null;
            chooseNextAction(world, h, rng);
          } else {
            defenderChaseStallByRef.set(h, {
              targetId: targetMonster.id,
              timer: nextTimer,
              lastDist: Math.min(
                prevStall && prevStall.targetId === targetMonster.id ? prevStall.lastDist : dist,
                distAfter
              ),
            });
          }
        }
      } else {
        defenderChaseStallByRef.delete(h);
        h.vx = 0;
        h.vy = 0;
        h.facing = targetMonster.x >= h.x ? 1 : -1;
        if ((h.combatCooldown ?? 0) <= 0) {
          h.combatCooldown = isRangedDefender && !useDefDagger ? 1.15 : 0.95;
          h.actionProgress += 2.6;
          resolveAgentAttackMonster(
            h,
            targetMonster,
            weapon,
            world,
            rng,
            (type, msg, tgt) => pushWorldEvent(world, type, msg, tgt),
            { implicitDagger: useDefDagger }
          );
        }
      }
      continue;
    }

    const targetAnimal = h.targetId
      ? world.animals.find(
          (an) => an.id === h.targetId && an.state !== 'dead' && an.health > 0
        )
      : undefined;

    if (targetAnimal) {
      if (
        h.needs.health <= DISTRESS_FLEE_HEALTH_PCT ||
        h.personality === 'Pacífico' ||
        h.lifeStage === 'child'
      ) {
        h.action = 'fleeing';
        h.targetId = targetAnimal.id;
        h.actionTimer = 4.2;
        h.heldItem = 'none';
        h.actionLabel = 'Fugindo do ataque';
        h.thought = 'Estou ferido, preciso me afastar!';
        continue;
      }

      if (h.profession === 'Curandeiro') {
        const woundedAlly = world.agents.find(
          (a) =>
            a.id !== h.id &&
            isValidHealingAlly(h, a, world) &&
            !a.unconscious &&
            !a.partyId &&
            !a.diplomaticMission &&
            !a.vendettaMission &&
            a.needs.health < 75 &&
            (a.healCooldown ?? 0) <= 0 &&
            Math.hypot(a.x - h.x, a.y - h.y) <= 220
        );
        if (woundedAlly) {
          h.action = 'healing';
          h.targetId = woundedAlly.id;
          h.targetPos = null;
          h.actionTimer = 0;
          h.heldItem = 'staff';
          h.actionLabel = `Curando ${woundedAlly.name}`;
          continue;
        }
      }

      const weapon = getHunterWeapon(h);
      const isRangedAnimalDef = weapon === 'bow' || weapon === 'crossbow';
      const animalStance = isRangedAnimalDef
        ? resolveArcherWeaponStance(h, world, { extraTarget: targetAnimal })
        : 'bow';
      const useAnimalDagger = isRangedAnimalDef && animalStance === 'dagger';
      h.heldItem = getDefenseHeldItem(h);
      h.actionLabel = 'Defendendo aliado';
      const attackRange = useAnimalDagger
        ? SPEAR_HUNTER_RANGE + 10
        : isRangedAnimalDef
          ? BOW_HUNTER_RANGE
          : SPEAR_HUNTER_RANGE + 10;
      if (isAnimalAirborne(targetAnimal) && !isRangedAnimalDef) {
        h.targetId = null;
        h.targetPos = null;
        chooseNextAction(world, h, rng);
        continue;
      }
      const dist = Math.hypot(targetAnimal.x - h.x, targetAnimal.y - h.y);
      if (isRangedAnimalDef && (!useAnimalDagger || isAnimalAirborne(targetAnimal))) {
        const moveState = stepRangedKiting(h, targetAnimal.x, targetAnimal.y, attackRange, simDt, world, {
          kiteDist: RANGED_KITE_DISTANCE,
          kiteSpeed: Math.max(52, getAgentSpeed(h, world) * 0.96),
          chaseSpeed: getAgentSpeed(h, world) * 1.18,
        });
        if (!isWorldCooldownTickManaged(world)) {
          h.combatCooldown = Math.max(0, (h.combatCooldown ?? 0) - simDt);
        }
        if (
          (moveState === 'hold' || moveState === 'kiting' || moveState === 'paused') &&
          (h.combatCooldown ?? 0) <= 0
        ) {
          h.combatCooldown = 1.15;
          h.actionProgress += 2.6;
          const atkRes = resolveAgentWeaponAttack(h, targetAnimal, weapon, world, rng);
          if (
            isFlightCapableBirdSpecies(targetAnimal.species) &&
            targetAnimal.health > 0 &&
            (targetAnimal.flightTimer ?? 0) <= 0
          ) {
            targetAnimal.state = 'fleeing';
            targetAnimal.flightTimer = 3.2 + rng() * 1.3;
            targetAnimal.altitude = Math.max(targetAnimal.altitude ?? 0, 10);
          }
          if (
            atkRes.damage > 0 &&
            (targetAnimal.species === 'boar' || targetAnimal.species === 'bear') &&
            targetAnimal.health > 0
          ) {
            const currentAggro = targetAnimal.aggroTargetId
              ? world.agents.find((a) => a.id === targetAnimal.aggroTargetId)
              : null;
            if (
              !currentAggro ||
              !currentAggro.alive ||
              currentAggro.unconscious ||
              currentAggro.isInsideHouse ||
              currentAggro.action === 'fleeing' ||
              Math.hypot(currentAggro.x - targetAnimal.x, currentAggro.y - targetAnimal.y) >
                dist + 28
            ) {
              targetAnimal.aggroTargetId = h.id;
              targetAnimal.state = 'fighting';
              targetAnimal.stateTimer = 4.5;
            }
          }
          if (targetAnimal.health <= 0) {
            targetAnimal.health = 0;
            targetAnimal.state = 'dead';
            targetAnimal.altitude = 0;
            targetAnimal.flightTimer = 0;
            targetAnimal.fadeTimer = 2.6;
            targetAnimal.aggroTargetId = null;
            targetAnimal.chargeTimer = 0;
            registerWorldCorpse(world, {
              entityId: targetAnimal.id,
              kind: 'animal',
              subKind: targetAnimal.species,
              x: targetAnimal.x,
              y: targetAnimal.y,
            });
            const huntBonus = getRaceGatherBonus(h, 'hunting');
            const meatYield = getSeasonalMeatYield(targetAnimal.species, world.time.season) + huntBonus;
            const peltYield = getAnimalPeltYield(targetAnimal.species, huntBonus);
            h.carryingFood += meatYield;
            recordLedgerFlow('food', 'created', 'external', 'agent_carry', meatYield, 'hunter_defend_kill', {
              entityId: h.id,
              villageId: h.villageId,
              time: world.time,
            });
            if (peltYield > 0) {
              h.carryingPelts = (h.carryingPelts ?? 0) + peltYield;
              recordLedgerFlow('pelts', 'created', 'external', 'agent_carry', peltYield, 'hunter_defend_kill', {
                entityId: h.id,
                villageId: h.villageId,
                time: world.time,
              });
            }
            h.carryingMeat = true;
            h.action = 'wandering';
            h.targetId = null;
            h.targetPos = null;
          }
        }
      } else if (dist > attackRange) {
        moveTowardWithBridge(
          h,
          targetAnimal.x,
          targetAnimal.y,
          getAgentSpeed(h, world) * 1.18,
          simDt,
          world
        );
      } else {
        h.vx = 0;
        h.vy = 0;
        h.facing = targetAnimal.x >= h.x ? 1 : -1;
        if (!isWorldCooldownTickManaged(world)) {
          h.combatCooldown = Math.max(0, (h.combatCooldown ?? 0) - simDt);
        }
        if ((h.combatCooldown ?? 0) <= 0) {
          h.combatCooldown = isRangedAnimalDef && !useAnimalDagger ? 1.15 : 0.95;
          h.actionProgress += 2.6;
          const atkRes = resolveAgentWeaponAttack(h, targetAnimal, weapon, world, rng, {
            implicitDagger: useAnimalDagger,
          });
          if (
            isFlightCapableBirdSpecies(targetAnimal.species) &&
            targetAnimal.health > 0 &&
            (targetAnimal.flightTimer ?? 0) <= 0
          ) {
            targetAnimal.state = 'fleeing';
            targetAnimal.flightTimer = 3.2 + rng() * 1.3;
            targetAnimal.altitude = Math.max(targetAnimal.altitude ?? 0, 10);
          }
          if (
            atkRes.damage > 0 &&
            (targetAnimal.species === 'boar' || targetAnimal.species === 'bear') &&
            targetAnimal.health > 0
          ) {
            const currentAggro = targetAnimal.aggroTargetId
              ? world.agents.find((a) => a.id === targetAnimal.aggroTargetId)
              : null;
            if (
              !currentAggro ||
              !currentAggro.alive ||
              currentAggro.unconscious ||
              currentAggro.isInsideHouse ||
              currentAggro.action === 'fleeing' ||
              Math.hypot(currentAggro.x - targetAnimal.x, currentAggro.y - targetAnimal.y) >
                dist + 28
            ) {
              targetAnimal.aggroTargetId = h.id;
              targetAnimal.state = 'fighting';
              targetAnimal.stateTimer = 4.5;
            }
          }
          if (targetAnimal.health <= 0) {
            targetAnimal.health = 0;
            targetAnimal.state = 'dead';
            targetAnimal.altitude = 0;
            targetAnimal.flightTimer = 0;
            targetAnimal.fadeTimer = 2.6;
            targetAnimal.aggroTargetId = null;
            targetAnimal.chargeTimer = 0;
            registerWorldCorpse(world, {
              entityId: targetAnimal.id,
              kind: 'animal',
              subKind: targetAnimal.species,
              x: targetAnimal.x,
              y: targetAnimal.y,
            });
            const huntBonus = getRaceGatherBonus(h, 'hunting');
            const meatYield = getSeasonalMeatYield(targetAnimal.species, world.time.season) + huntBonus;
            const peltYield = getAnimalPeltYield(targetAnimal.species, huntBonus);
            const animalStats = getAnimalSpeciesStats(targetAnimal.species);
            h.carryingFood += meatYield;
            recordLedgerFlow('food', 'created', 'external', 'agent_carry', meatYield, 'hunter_attack_kill', {
              entityId: h.id,
              villageId: h.villageId,
              time: world.time,
            });
            if (peltYield > 0) {
              h.carryingPelts = (h.carryingPelts ?? 0) + peltYield;
              recordLedgerFlow('pelts', 'created', 'external', 'agent_carry', peltYield, 'hunter_attack_kill', {
                entityId: h.id,
                villageId: h.villageId,
                time: world.time,
              });
            }
            h.carryingMeat = true;
            world.pendingSounds.push('hunt');
            if (h.profession === 'Caçador') {
              grantMasteryXp(h, 12, world, (type, msg, tgt) =>
                pushWorldEvent(world, type, msg, tgt)
              );
            }
            grantCharacterXp(
              h,
              animalStats.xpReward,
              world,
              (type, msg, tgt) => pushWorldEvent(world, type, msg, tgt)
            );
            ensureAgentEquipment(h);
            if (
              (targetAnimal.species === 'boar' || targetAnimal.species === 'bear') &&
              h.equipment &&
              !h.equipment.specialItem &&
              rng() < (targetAnimal.species === 'bear' ? 0.16 : 0.08)
            ) {
              const trophy = rollSpecialItem(world, rng);
              h.equipment.specialItem = trophy;
              if (trophy.weaponKind && getHunterWeapon(h) !== 'bow') {
                h.equipment.weaponKind = trophy.weaponKind;
              }
              if (trophy.effect === 'thorns' && getHunterWeapon(h) !== 'bow') {
                h.equipment.hasShield = true;
              }
              addDiaryEntry(
                h,
                world.time,
                `Encontrou a relíquia ${trophy.name} após abater um ${animalStats.label} feroz.`,
                'milestone'
              );
              notifyProtagonistEvent(
                world,
                h,
                'milestone',
                `${h.name} conquistou a relíquia ${trophy.name}!`
              );
            }
            const peltNote = peltYield > 0 ? `, +${peltYield} peles` : '';
            pushWorldEvent(
              world,
              'hunt',
              `${h.name} abateu um ${animalStats.label} ao defender a aldeia (+${meatYield} carne${peltNote}).`,
              { agentId: h.id, x: h.x, y: h.y }
            );
            h.targetId = null;
            h.targetPos = null;
            chooseNextAction(world, h, rng);
          }
        }
      }
      continue;
    }

    // Caso o alvo não seja um goblin vivo em combate, retargeta ameaça ativa ou volta à rotina
    const targetingLivingGoblin =
      Boolean(h.targetId) &&
      world.agents.some(
        (g) => g.alive && g.species === 'goblin' && !isNemesisHidden(g, world) && g.id === h.targetId
      );
    if (!targetingLivingGoblin) {
      const ownThreats = threatsByVillageId.get(hVillage.id) ?? [];
      if (
        ownThreats.length > 0 &&
        h.needs.health > HUNTER_RETREAT_HEALTH_PCT &&
        h.personality !== 'Pacífico' &&
        h.lifeStage !== 'child'
      ) {
        let closest = ownThreats[0];
        let bestDist = Math.hypot(closest.x - h.x, closest.y - h.y);
        for (let j = 1; j < ownThreats.length; j++) {
          const d = Math.hypot(ownThreats[j].x - h.x, ownThreats[j].y - h.y);
          if (d < bestDist) {
            bestDist = d;
            closest = ownThreats[j];
          }
        }
        h.targetId = closest.id;
        h.targetPos = null;
        h.actionLabel = 'Defendendo a aldeia';
      } else if (!world.activeGoblinRaid) {
        clearAgentMilitiaRally(h);
        h.targetId = null;
        h.targetPos = null;
        chooseNextAction(world, h, rng);
      }
    }
  }

  if (allVillageThreats.length === 0) return;

  const prevRecruitWait = monsterDefenseRecruitTimer.get(world) ?? 0;
  if (prevRecruitWait > 0) {
    monsterDefenseRecruitTimer.set(world, Math.max(0, prevRecruitWait - simDt));
    return;
  }
  monsterDefenseRecruitTimer.set(world, MONSTER_DEFENSE_RECRUIT_THROTTLE_SEC);

  // 2. Crianças e Pacíficos expostos perto de monstros recuam para abrigo
  for (let i = 0; i < world.agents.length; i++) {
    const h = world.agents[i];
    if (
      !h.alive ||
      h.species !== 'human' ||
      h.unconscious ||
      h.isInsideHouse ||
      h.inDungeonId ||
      h.captiveInStructureId ||
      h.partyId ||
      h.diplomaticMission ||
      h.vendettaMission ||
      h.action === 'resting' ||
      (h.action === 'eating' && h.needs.hunger >= 60)
    ) {
      continue;
    }
    if (h.lifeStage !== 'child' && h.personality !== 'Pacífico') continue;
    const hVillage = getAgentVillage(world, h) ?? fallbackVillage;
    const ownThreats = threatsByVillageId.get(hVillage.id) ?? allVillageThreats;
    const nearThreat = ownThreats.find(
      (m) => Math.hypot(m.x - h.x, m.y - h.y) <= 260
    );
    if (nearThreat) {
      const rest = pickRestDestination(
        world,
        h,
        hVillage,
        getCampfire(world, hVillage.id),
        rng
      );
      if (rest.isHomeDoor) {
        h.action = 'resting';
        h.targetId = rest.targetId;
        h.targetPos = { x: rest.x, y: rest.y };
        h.actionLabel = 'Buscando abrigo';
        h.thought = 'Há monstros perto da aldeia, preciso me proteger!';
      } else {
        h.action = 'fleeing';
        h.targetId = nearThreat.id;
        h.targetPos = null;
        h.actionTimer = 4.5;
        h.heldItem = 'none';
        h.actionLabel = 'Fugindo do perigo';
        h.thought = 'Sem abrigo livre — fugindo dos monstros!';
      }
    }
  }

  // 3. Recruta defensores saudáveis POR VILA proporcionais ao número de monstros no perímetro de cada vila
  const night = isNightTime(world.time.dayProgress);
  for (const v of world.villages) {
    const vThreats = threatsByVillageId.get(v.id) ?? [];
    if (vThreats.length === 0) continue;

    let currentMonsterDefenders = 0;
    for (let i = 0; i < world.agents.length; i++) {
      const h = world.agents[i];
      if (
        h.alive &&
        h.species === 'human' &&
        (getAgentVillage(world, h) ?? fallbackVillage)?.id === v.id &&
        !h.inDungeonId &&
        !h.partyId &&
        h.action === 'defending' &&
        Boolean(h.targetId) &&
        activeMonsterIds.has(h.targetId!)
      ) {
        currentMonsterDefenders++;
      }
    }
    const desiredDefenders = Math.min(5, Math.max(2, vThreats.length * 2));
    if (currentMonsterDefenders >= desiredDefenders) continue;

    const candidates = world.agents
      .filter(
        (h) =>
          h.alive &&
          h.species === 'human' &&
          (getAgentVillage(world, h) ?? fallbackVillage)?.id === v.id &&
          !h.isInsideHouse &&
          !h.inDungeonId &&
          !h.partyId &&
          !h.unconscious &&
          !h.captiveInStructureId &&
          !h.diplomaticMission &&
          !h.vendettaMission &&
          h.lifeStage !== 'child' &&
          h.personality !== 'Pacífico' &&
          h.action !== 'defending' &&
          h.needs.health > Math.max(HUNTER_RETREAT_HEALTH_PCT + 12, 42) &&
          Math.hypot(h.x - v.centerX, h.y - v.centerY) <= 560
      )
      .sort((a, b) => {
        const sa =
          (a.profession === 'Caçador' ? 40 : 0) +
          (a.personality === 'Corajoso' ? 20 : 0) +
          (a.acquiredTraits.includes('Veterano') ? 15 : 0) +
          a.stats.vig +
          a.stats.cor -
          (a.action === 'resting' && night ? 15 : 0);
        const sb =
          (b.profession === 'Caçador' ? 40 : 0) +
          (b.personality === 'Corajoso' ? 20 : 0) +
          (b.acquiredTraits.includes('Veterano') ? 15 : 0) +
          b.stats.vig +
          b.stats.cor -
          (b.action === 'resting' && night ? 15 : 0);
        return sb - sa;
      });

    const needed = desiredDefenders - currentMonsterDefenders;
    for (let i = 0; i < needed && i < candidates.length; i++) {
      const defender = candidates[i];
      const threat = vThreats[i % vThreats.length];
      defender.action = 'defending';
      defender.targetId = threat.id;
      defender.targetPos = null;
      defender.actionLabel = 'Defendendo a aldeia';
      defender.heldItem = getHunterWeapon(defender);
      defender.thought = 'Defendendo a aldeia contra a ameaça!';
      triggerClanMilitiaRally(world, defender, threat.x, threat.y);
      triggerContextualSpeech(defender, { kind: 'defending' }, world, rng);
    }
  }
}

export function stepWorld(world: WorldState, rawDt: number): void {
  if (!Number.isFinite(rawDt)) return;
  const clampedDt = Math.min(Math.max(rawDt, 0), 0.05);
  if (world.speed === 0 || clampedDt === 0) return;

  const simDt = clampedDt * world.speed;
  world.elapsedRealSeconds += clampedDt;
  beginBackstageStep(world);
  try {

  if (world.divineWeather) {
    world.divineWeather.remainingSeconds -= simDt;
    if (world.divineWeather.remainingSeconds <= 0) {
      world.divineWeather = null;
    }
  }

  const rng = getWorldRng(world);

  stepNaturalWeather(world, simDt, rng, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );

  // Avanço contínuo do ciclo Dia/Noite, estações e anos
  world.time.dayProgress += simDt / SECONDS_PER_DAY;
  while (world.time.dayProgress >= 1) {
    world.time.dayProgress -= 1;
    world.time.totalDays += 1;
    world.time.dayOfSeason += 1;

    let ledgerClosedForDay = false;
    if (world.time.dayOfSeason > DAYS_PER_SEASON) {
      world.time.dayOfSeason = 1;
      world.time.seasonIndex = (world.time.seasonIndex + 1) % SEASONS.length;
      world.time.season = SEASONS[world.time.seasonIndex];
      if (world.time.seasonIndex === 0) {
        const completedYear = world.time.year;
        // Pré-fecha o ledger ANTES de pruneWorldHistoryDaily para liquidar mortos/acampamentos antes da poda
        closeBackstageLedgerDay(world, { checkpoint: true });
        ledgerClosedForDay = true;
        withBackstageCause(
          'engine',
          'year_rollover',
          {
            summary: `Virada do Ano ${completedYear} -> ${completedYear + 1}`,
            data: { completedYear, nextYear: completedYear + 1 },
            time: world.time,
          },
          () => {
            world.chronicles = world.chronicles ?? [];
            if (!world.chronicles.some((c) => c.year === completedYear)) {
              const chapter = buildDeterministicChronicleChapter(world, completedYear);
              world.chronicles.push(chapter);
              recordBackstageAttachment('world.chronicles', chapter.title, {
                data: { year: completedYear },
                time: world.time,
              });
            }
            world.time.year += 1;
            pruneWorldHistoryDaily(world);
          }
        );
        notifyBackstageYearClose(completedYear, world);
      }
      const centerVillage = world.villages[0];
      pushWorldEvent(
        world,
        'season',
        `Chegou ${world.time.season === 'Primavera' ? 'o florescer da Primavera' : `o ${world.time.season}`} do Ano ${world.time.year}.`,
        centerVillage ? { x: centerVillage.centerX, y: centerVillage.centerY } : undefined,
        undefined,
        world.time.seasonIndex === 0 ? { isMilestone: true } : undefined
      );
    }

    handleNewDayEcosystem(world, rng);
    if (!ledgerClosedForDay) {
      closeBackstageLedgerDay(world);
    }
  }
  world.time.dayPhase = getDayPhase(world.time.dayProgress);

  // Descobertas orgânicas (Fogo -> Ferramentas -> Abrigos -> Agricultura)
  updateOrganicDiscoveries(
    world,
    simDt,
    (type, message, target) => pushWorldEvent(world, type, message, target),
    rng
  );

  // Atualiza recursos, hortas e vida social (baixa frequência, fora do sub-stepping)
  updateResources(world, simDt);
  updateFarmPlots(world, simDt);
  updateSocialLife(world, simDt, rng, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );

  // Sub-stepping seguro em 3x/5x (MAX_SIM_SUBSTEP = 0.085, máx. 3 substeps) para movimento/combate sem tunneling
  const substeps = Math.max(1, Math.min(3, Math.ceil(simDt / MAX_SIM_SUBSTEP)));
  const stepDt = simDt / substeps;

  const onMonsterKilledAgent = (deadAgent: Agent, killerMonster: NonNullable<WorldState['monsters']>[number]) => {
    deadAgent.alive = false;
    deadAgent.unconscious = false;
    deadAgent.deathSaves = undefined;
    deadAgent.isInsideHouse = false;
    packAgentCampTent(deadAgent);
    registerWorldCorpse(world, {
      entityId: deadAgent.id,
      kind: 'human',
      x: deadAgent.x,
      y: deadAgent.y,
    });
    recordDangerZone(world, deadAgent.x, deadAgent.y, killerMonster.dangerTier);
    deadAgent.vx = 0;
    deadAgent.vy = 0;
    const deathMsg = `${deadAgent.name} tombou em combate contra ${killerMonster.name} aos ${Math.floor(deadAgent.age)} anos.`;
    withBackstageCause(
      'monsters',
      'monster_killed_agent',
      {
        actorId: killerMonster.id,
        targetId: deadAgent.id,
        villageId: deadAgent.villageId,
        time: world.time,
        summary: deathMsg,
        data: { monsterSpecies: killerMonster.species, dangerTier: killerMonster.dangerTier },
      },
      () => {
        addDiaryEntry(deadAgent, world.time, deathMsg, 'loss');
        notifyProtagonistEvent(world, deadAgent, 'death', deathMsg);
        handleAgentLoss(
          deadAgent,
          world,
          (type, msg, target, crest) => pushWorldEvent(world, type, msg, target, crest),
          { deathCause: 'monster', rng }
        );
        handleGuildPartyMemberLoss(world, deadAgent.id, `combate contra ${killerMonster.name}`, (type, msg, target) =>
          pushWorldEvent(world, type, msg, target)
        );
        updateVillageProfessions(world, (type, msg, target) =>
          pushWorldEvent(world, type, msg, target)
        );
        pushWorldEvent(world, 'death', deathMsg, {
          agentId: deadAgent.id,
          monsterId: killerMonster.id,
          x: deadAgent.x,
          y: deadAgent.y,
        });
      }
    );

    const nearbyWitness = world.agents.find(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        a.id !== deadAgent.id &&
        Math.hypot(a.x - deadAgent.x, a.y - deadAgent.y) < 240
    );
    if (nearbyWitness) {
      triggerContextualSpeech(
        nearbyWitness,
        { kind: 'ally_death', targetName: deadAgent.name },
        world,
        rng
      );
    }
  };

  const onMonsterDamagedAgent = (victim: Agent, attackerMonster: Monster) => {
    triggerAgentAttackedResponse(
      world,
      victim,
      {
        kind: 'monster',
        id: attackerMonster.id,
        x: attackerMonster.x,
        y: attackerMonster.y,
        name: attackerMonster.name,
        dangerTier: attackerMonster.dangerTier,
      },
      rng
    );
  };

  const onGoblinDamagedHuman = (victim: Agent, attackerGoblin: Agent) => {
    triggerAgentAttackedResponse(
      world,
      victim,
      {
        kind: 'goblin',
        id: attackerGoblin.id,
        x: attackerGoblin.x,
        y: attackerGoblin.y,
        name: attackerGoblin.name,
        dangerTier: 2,
      },
      rng
    );
  };

  const onBanditDamagedHuman = (victim: Agent, attackerBandit: Agent) => {
    triggerAgentAttackedResponse(
      world,
      victim,
      {
        kind: 'bandit',
        id: attackerBandit.id,
        x: attackerBandit.x,
        y: attackerBandit.y,
        name: attackerBandit.name,
        dangerTier: 2,
      },
      rng
    );
  };

  const onHumanKilledByGoblin = (victim: Agent, attackerGoblin: Agent) => {
    recordDangerZone(world, victim.x, victim.y, 2);
    handleGuildPartyMemberLoss(world, victim.id, `ataque de ${attackerGoblin.name}`, (type, msg, target) =>
      pushWorldEvent(world, type, msg, target)
    );
  };

  const useSpatialHibernation =
    world.map.width >= 16800 && world.speed >= 5 && !world.divineEyeActive;
  const aliveHumansByVillage = new Map<string, number>();
  beginWorldCooldownTick(world);
  try {
    for (let s = 0; s < substeps; s++) {
      updateAnimals(
        world,
        stepDt,
        rng,
        useSpatialHibernation ? { skipDistantPassive: true } : undefined
      );
      stepMonsters(
        world,
        stepDt,
        rng,
        onMonsterKilledAgent,
        onMonsterDamagedAgent,
        useSpatialHibernation ? { skipDistantPassive: true } : undefined
      );

      aliveHumansByVillage.clear();
      const fallbackVid = world.villages[0]?.id;
      for (let i = 0; i < world.agents.length; i++) {
        const ag = world.agents[i];
        if (!ag.alive || ag.species !== 'human' || ag.isUnsettled || ag.villageId === '') continue;
        const vid = ag.villageId || fallbackVid;
        if (vid) {
          aliveHumansByVillage.set(vid, (aliveHumansByVillage.get(vid) ?? 0) + 1);
        }
      }

      for (let i = 0; i < world.agents.length; i++) {
        const ag = world.agents[i];
        if (ag.species === 'human') {
          updateAgent(world, ag, stepDt, rng, aliveHumansByVillage);
        }
      }

      stepAdventurerParties(world, stepDt, rng, (type, message, target) =>
        pushWorldEvent(world, type, message, target)
      );

      stepDungeonRuns(world, stepDt, rng, (type, message, target) =>
        pushWorldEvent(world, type, message, target)
      );

      stepGoblinWorld(
        world,
        stepDt,
        rng,
        (type, message, target) => pushWorldEvent(world, type, message, target),
        onGoblinDamagedHuman,
        onHumanKilledByGoblin
      );

      stepBanditWorld(
        world,
        stepDt,
        rng,
        (type, message, target) => pushWorldEvent(world, type, message, target),
        onBanditDamagedHuman
      );

      stepDiplomaticMissions(world, stepDt, rng, (type, message, target) =>
        pushWorldEvent(world, type, message, target)
      );

      stepVendettaMissions(world, stepDt, rng, (type, message, target) =>
        pushWorldEvent(world, type, message, target)
      );

      stepInterVillageCaravans(world, stepDt, (type, message, target) =>
        pushWorldEvent(world, type, message, target)
      );
    }

    // Hibernação espacial em 5× no 7×7: fauna/monstros passivos distantes de vilas/humanos/combate
    // atualizam fora dos substeps em cadência de 0.8 Hz (intervalo real 1.25s) via WeakMap, sem acoplar à câmera.
    if (useSpatialHibernation) {
      const prevHib = spatialHibernationAccumByWorld.get(world) ?? { realDt: 0, simDt: 0 };
      const nextReal = prevHib.realDt + clampedDt;
      const nextSim = prevHib.simDt + simDt;
      if (nextReal >= SPATIAL_HIBERNATION_INTERVAL_SEC) {
        spatialHibernationAccumByWorld.set(world, { realDt: 0, simDt: 0 });
        updateAnimals(world, nextSim, rng, { onlyDistantPassive: true });
        stepMonsters(
          world,
          nextSim,
          rng,
          onMonsterKilledAgent,
          onMonsterDamagedAgent,
          { onlyDistantPassive: true }
        );
      } else {
        spatialHibernationAccumByWorld.set(world, { realDt: nextReal, simDt: nextSim });
      }
    }

    updateHumanDefenseVsMonsters(world, simDt, rng);
  } finally {
    endWorldCooldownTick(world);
  }

  // Despacho diurno da Guilda dos Aventureiros (Manhã e Meio-Dia/Tarde, a cada ~30s simulados),
  // eliminando o travamento em GRUPOS: 0 quando há contratos abertos durante o dia.
  const hasOpenRescueQuest = (world.guildQuests ?? []).some(
    (q) => q.status === 'open' && q.kind === 'rescue_captive'
  );
  const isGuildDispatchHours =
    world.time.dayPhase === 'Manhã' ||
    world.time.dayPhase === 'Meio-Dia' ||
    (hasOpenRescueQuest && world.time.dayPhase === 'Entardecer');
  if (isGuildDispatchHours) {
    const prevGuildAccum = guildDispatchAccumByWorld.get(world) ?? 0;
    const nextGuildAccum = prevGuildAccum + simDt;
    const dispatchInterval = hasOpenRescueQuest ? 12 : 30;
    if (nextGuildAccum >= dispatchInterval) {
      guildDispatchAccumByWorld.set(world, 0);
      const hasGuild = world.structures.some(
        (st) => st.kind === 'adventurer_guild' && st.complete
      );
      if (hasGuild) {
        syncVillageGuildMembership(world);
        if (world.villages.length <= 1) {
          formAdventurerParty(world, rng, (type, message, target) =>
            pushWorldEvent(world, type, message, target)
          );
        } else {
          for (const v of world.villages) {
            formAdventurerParty(
              world,
              rng,
              (type, message, target) => pushWorldEvent(world, type, message, target),
              v.id
            );
          }
        }
      }
    } else {
      guildDispatchAccumByWorld.set(world, nextGuildAccum);
    }
  }

  // Separação suave, festival sazonal, ritos breves v0.29.2, caravana física, vigilância das torres, decaimento de corpos transitórios e névoa de guerra 1x por frame
  stepSeasonalFestival(world, simDt);
  stepVillageRites(world, simDt);
  stepValleyLife(world, simDt, (type, message, target) =>
    pushWorldEvent(world, type, message, target)
  );
  stepMerchantCaravan(world, simDt, (type, message, target, opts) =>
    pushWorldEvent(world, type, message, target, undefined, opts)
  );
  if (
    world.merchantCaravan &&
    world.merchantCaravan.travelerAlive !== false &&
    !world.merchantCaravan.ambushActive &&
    (world.merchantCaravan.phase === 'arriving' || world.merchantCaravan.phase === 'departing')
  ) {
    const prevAmbushAccum = caravanAmbushAccumByWorld.get(world) ?? 0;
    const nextAmbushAccum = prevAmbushAccum + simDt;
    if (nextAmbushAccum >= 18) {
      caravanAmbushAccumByWorld.set(world, 0);
      tryTriggerCaravanAmbush(world, rng, (type, message, target) =>
        pushWorldEvent(world, type, message, target)
      );
    } else {
      caravanAmbushAccumByWorld.set(world, nextAmbushAccum);
    }
  }
  const prevWatchAccum = watchtowerAccumByWorld.get(world) ?? 0.6;
  const nextWatchAccum = prevWatchAccum + simDt;
  if (nextWatchAccum >= 0.6) {
    checkWatchtowerEarlyDetection(world, (type, message, target) =>
      pushWorldEvent(world, type, message, target)
    );
    assignOrRotateWatchtowerGuards(world);
    watchtowerAccumByWorld.set(world, 0);
  } else {
    watchtowerAccumByWorld.set(world, nextWatchAccum);
  }
  updateWorldCorpses(world, simDt);
  applyGentleSeparation(world, simDt);

  const prevWildAccum = wildernessEncounterAccumByWorld.get(world) ?? 0.75;
  const nextWildAccum = prevWildAccum + simDt;
  if (nextWildAccum >= 0.75) {
    stepWildernessWarEncounters(world, nextWildAccum, rng, (type, message, target) =>
      pushWorldEvent(world, type, message, target)
    );
    wildernessEncounterAccumByWorld.set(world, 0);
  } else {
    wildernessEncounterAccumByWorld.set(world, nextWildAccum);
  }

  const prevAccum = fogUpdateAccumByWorld.get(world);
  const nextAccum = (prevAccum ?? 0.5) + simDt;
  if (nextAccum >= 0.5) {
    if (world.fogOfWar) {
      updateFogOfWarAgents(world);
    }
    updateLostGodDiscovery(world, (type, message, target) =>
      pushWorldEvent(world, type, message, target)
    );
    stepStatuePurificationByProphets(world, (type, message, target) =>
      pushWorldEvent(world, type, message, target)
    );
    fogUpdateAccumByWorld.set(world, 0);
  } else {
    fogUpdateAccumByWorld.set(world, nextAccum);
  }
  } finally {
    endBackstageStep();
  }
}

const fogUpdateAccumByWorld = new WeakMap<WorldState, number>();
const wildernessEncounterAccumByWorld = new WeakMap<WorldState, number>();
const watchtowerAccumByWorld = new WeakMap<WorldState, number>();
const guildDispatchAccumByWorld = new WeakMap<WorldState, number>();
const caravanAmbushAccumByWorld = new WeakMap<WorldState, number>();
const SPATIAL_HIBERNATION_INTERVAL_SEC = 1.25;
const spatialHibernationAccumByWorld = new WeakMap<WorldState, { realDt: number; simDt: number }>();
