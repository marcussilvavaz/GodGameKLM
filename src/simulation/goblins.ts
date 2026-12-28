import type {
  Agent,
  AgentEquipment,
  AgentStats,
  AnimalSpecies,
  BasePersonality,
  ChronicleChapter,
  ChunkBiomeRegion,
  CraftedItem,
  GoblinCamp,
  GoblinRaidState,
  GoblinRole,
  GuildQuest,
  HeldItem,
  LootPouch,
  SpecialItem,
  Structure,
  WeaponKind,
  WorldCorpse,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import {
  CHUNK_HEIGHT,
  CHUNK_WIDTH,
  getCenterChunk,
  getMapGridDims,
} from '../types/world';
import {
  recordBackstageAttachment,
  recordCoinDelta,
  recordLedgerFlow,
  withBackstageCause,
} from './backstageHistory';
import { handleBanditDefeatedByHuman } from './bandits';
import {
  computeSafeRepelStep,
  getActiveWhisperOverride,
} from './whisperUniversal';
import {
  arePointsSameSideOfRiver,
  createRng,
  getBridgeCrossingAxis,
  getChunkBiomeAt,
  getNearestVillageDistance,
  getRiverSignedDistance,
  isBridgeActive,
  isPointInAnyVillageChunk,
  isPointInRiver,
  isPointInWater,
  isPointOnBridge,
  isRiverHorizontal,
  MOUNTAIN_BAND_Y,
  moveEntityTowardWithBridge,
  sampleRiverAtX,
  sampleRiverAtY,
} from './mapGenerator';
import {
  clearNaturalObstaclesInFootprint,
  evaluateNaturalObstacles,
  overlapsBuiltObjects,
} from './placement';
import {
  applyAgentHpDelta,
  applyHitToUnconsciousAgent,
  applyNpcValuableCraftedItemToSlot,
  applyPointBlankDisadvantage,
  computeAgentArmorClass,
  computeAgentMaxHp,
  computeEffectiveTargetAc,
  enterUnconsciousState,
  equipValuableLootOnNpc,
  getAgentDamageReduction,
  getAgentEquipmentDefense,
  getStatModifier,
  GOBLIN_ARCHER_KITE_DISTANCE,
  grantCharacterXp,
  HUNTER_RETREAT_HEALTH_PCT,
  isAgentHoldingSunblade,
  isAnimalAirborne,
  isEquipmentSlotIntact,
  isFlightCapableBirdSpecies,
  isLootPouchMissionBlocked,
  isPointBlankHostileNearby,
  isValidHealingAlly,
  isValuableCraftedItem,
  isWorldCooldownTickManaged,
  LOW_POP_PROTECTION_MAX_ALIVE,
  LOW_POP_SAFE_HP_FLOOR_PCT,
  POINT_BLANK_RANGED_DIST,
  prepareGuildClassSkillOnAttack,
  pushCombatTextCue,
  pushSurfaceCombatVfxCue,
  pushVisualEffectCue,
  RANGED_KITE_DISTANCE,
  RANGED_SHOT_MOVE_PAUSE_SEC,
  resolveArcherWeaponStance,
  resolveAttackRoll,
  resolveGuildSkillSurfaceVfx,
  resolveHeroAttackMetrics,
  resolveWeaponVfxKind,
  reviveOrHealAgent,
  rollDie,
  stepRangedKiting,
  syncAgentHpFromHealthPct,
  tickRangedShotMovePause,
  tickWarriorChargeCooldown,
  triggerRangedShotMovePause,
  tryCastClericHealingPrayer,
  tryWarriorGapCloserCharge,
  wearEquipmentDurability,
} from './combat';
export { RANGED_KITE_DISTANCE, stepRangedKiting };
import { areVillagesAllied, getHolyWarCombatBonus } from './diplomacy';
import { detachAgentFromParty } from './guild';
import {
  checkAndTriggerMountDismount,
  clampNemesisTargetAc,
  getFactionPersonalityCombatInitiative,
  getNemesisCombatModifiers,
  getNemesisSpeedMultiplier,
  isNemesisHidden,
  NEMESIS_MAX_PER_CAMP,
  recordNemesisDeed,
  rollFactionPersonality,
  shouldFactionPersonalityRetreat,
  shouldNemesisRetreatEarly,
  tryTriggerNemesisCheatedDeath,
} from './nemesis';
import {
  createDefaultAgentPersistenceFields,
  createDefaultBag,
  addDungeonLootToBag,
} from './inventory';
import { getDefaultProfessionTool } from './professions';
import { addDiaryEntry } from './traits';
import { notifyProtagonistEvent } from './protagonists';
import { handleAgentLoss } from './social';
import { getAgentVillage, getHouseDoorPosition, pushVillageHistory } from './villages';
import {
  canStartMajorCrisis,
  getCrisisProbabilityMultiplier,
  markMajorCrisisTriggered,
} from './storytellers';
import {
  getDarknessCombatAttackDelta,
  getRaceBowAttackBonus,
  getRaceBowDamageBonus,
  getRaceMeleeDamageBonus,
  tryTriggerRelentlessEndurance,
} from './races';
import { getWorldRules } from './worldRules';
import { stepAgentMilitiaRally } from './manorLords';
import {
  cancelSquadRallyOnDamage,
  classifyVillageDefenderRole,
  clearSquadRuntime,
  evaluateSquadRuntime,
  getDoctrineForRace,
  SQUAD_IMMEDIATE_CANCEL_DIST,
  SQUAD_MIN_SIZE,
  type SquadEvalView,
} from './squads';
import { syncAgentEquipmentSlots } from './equipmentSets';

export const GOBLIN_ADULT_HEIGHT = 44;
export const GOBLIN_CAMP_INITIAL_COUNT = 5;
export const GOBLIN_CAMP_MAX_POP = 12;
export const GOBLIN_CAMP_SPLIT_POP_THRESHOLD = 10;
export const GOBLIN_CAMP_MAX_ACTIVE_NATURAL = 3;
export const GOBLIN_CAMP_SPLIT_MIN_CAMP_DIST = 800;
export const GOBLIN_CAMP_MAX_TENTS = 5;
export const GOBLIN_TENT_WOOD_COST = 10;
export const GOBLIN_TENT_CAPACITY = 3;

export const GOBLIN_RAID_MIN_HUMAN_POP = 7;
export const GOBLIN_RAID_MIN_DAY = 10;
export const GOBLIN_RAID_MIN_HOUSES = 2;
export const GOBLIN_RAID_MIN_COOLDOWN_DAYS = 8;
export const GOBLIN_RAID_MAX_COOLDOWN_DAYS = 12;

export const GOBLIN_CAMP_RESPAWN_MIN_DAYS = 25;
export const GOBLIN_CAMP_RESPAWN_MAX_DAYS = 30;
export const GOBLIN_CAMP_MIN_VILLAGE_DIST = 1150;

export const GOBLIN_BUILDER_HUNGER_PAUSE = 75;
export const GOBLIN_BUILDER_FAMINE_HUNGER_PAUSE = 70;
export const GOBLIN_STARVATION_HUNGER_THRESHOLD = 95;
export const GOBLIN_STARVATION_HP_PCT_PER_SEC = 3.0;

/** v0.41.4: Escala de carne goblin por porte de presa, carcaça e cativo humanoide */
export const GOBLIN_CAPTIVE_DEVOUR_FOOD = 16;
export const GOBLIN_EXTENDED_HUNT_RADIUS = 2200;
export const GOBLIN_EXTENDED_HUNT_MAX_LEASH = 2480;
export const GOBLIN_EXTENDED_HUNT_VILLAGE_BUFFER = 700;
export const GOBLIN_EXTENDED_HUNT_MAX_HUNTERS_PER_CAMP = 2;
export const GOBLIN_EXTENDED_HUNT_FOOD_THRESHOLD = 12;
export const GOBLIN_OPPORTUNISTIC_CAPTURE_MIN_VILLAGE_DIST = 650;

export const GOBLIN_CANNIBALISM_FOOD_GAIN = 6;
export const GOBLIN_CANNIBALISM_FOOD_CAP = 10;
export const GOBLIN_CANNIBALISM_COOLDOWN_DAYS = 4;
export const GOBLIN_CANNIBALISM_RECRUIT_LOCK_DAYS = 6;

export const GOBLIN_ANIMAL_MEAT_TABLE: Readonly<Record<AnimalSpecies, number>> = {
  rabbit: 2,
  duck: 2,
  pheasant: 3,
  goat: 5,
  deer: 6,
  boar: 7,
  elk: 10,
  bear: 14,
};

const GOBLIN_CORPSE_ANIMAL_MEAT_TABLE: Readonly<Record<AnimalSpecies, number>> = {
  rabbit: 2,
  duck: 2,
  pheasant: 2,
  goat: 4,
  deer: 4,
  boar: 5,
  elk: 7,
  bear: 9,
};

const GOBLIN_CARCASS_SPECIES_LABEL: Readonly<Record<AnimalSpecies, string>> = {
  rabbit: 'coelho',
  duck: 'pato',
  pheasant: 'faisão',
  goat: 'cabra',
  deer: 'cervo',
  boar: 'javali',
  elk: 'alce',
  bear: 'urso',
};

export function getGoblinAnimalMeatYield(species: AnimalSpecies): number {
  return GOBLIN_ANIMAL_MEAT_TABLE[species] ?? 4;
}

export function getGoblinCorpseMeatYield(corpse: Pick<WorldCorpse, 'kind' | 'subKind'>): number {
  if (corpse.kind === 'animal' && corpse.subKind) {
    const key = corpse.subKind.toLowerCase() as AnimalSpecies;
    if (key in GOBLIN_CORPSE_ANIMAL_MEAT_TABLE) {
      return GOBLIN_CORPSE_ANIMAL_MEAT_TABLE[key];
    }
  }
  if (corpse.kind === 'human') return 8;
  if (corpse.kind === 'monster') return 5;
  if (corpse.kind === 'goblin') return 4;
  return 3;
}

export function isGoblinCarcassCarrySpecies(species: AnimalSpecies): boolean {
  return getGoblinAnimalMeatYield(species) >= 6;
}

export function getGoblinCarcassDragSpeedMult(species: AnimalSpecies): number {
  if (species === 'bear') return 0.68;
  if (species === 'elk') return 0.72;
  if (species === 'boar') return 0.78;
  if (species === 'deer') return 0.82;
  return 0.88;
}

export type GoblinEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget,
  options?: { isMilestone?: boolean }
) => void;

/**
 * Goblins bloqueiam coleta APENAS de bolsinhas já coletadas ou que contenham item de missão
 * (`tornMap`, `questItem`, `missionItem`). Se uma bolsinha misturar item valioso + item de missão,
 * ela é ignorada por inteiro. Itens Únicos, Relíquias e equipamentos Raros/T3 SÃO elegíveis e são
 * preservados/equipados de verdade pelo goblin coletor.
 */
export function isLootPouchEligibleForGoblin(pouch: LootPouch): boolean {
  return !isLootPouchMissionBlocked(pouch);
}

export interface GoblinPouchCollectResult {
  collected: boolean;
  ascended: boolean;
  equippedCrafted: CraftedItem | null;
  equippedRelic: SpecialItem | null;
}

/**
 * Coleta uma `LootPouch` por um goblin, preservando e equipando de verdade itens valiosos
 * (Único, Lendário, Raro, T3) e Relíquias (sem converter em sucata). Se um goblin não-hobgoblin
 * equipar Arma Única ou Relíquia, ascende a `hobgoblin` com capítulo memorável na Crônica,
 * coexistindo com o Chefe de Guerra do acampamento sem substituí-lo nem rebaixá-lo.
 */
export function collectLootPouchByGoblin(
  goblin: Agent,
  pouch: LootPouch,
  camp: GoblinCamp | undefined,
  world: WorldState,
  rng: () => number,
  options?: {
    mode?: 'raid' | 'camp';
    raid?: GoblinRaidState;
    emitEvent?: GoblinEventEmitter;
  }
): GoblinPouchCollectResult {
  if (!isLootPouchEligibleForGoblin(pouch)) {
    return { collected: false, ascended: false, equippedCrafted: null, equippedRelic: null };
  }
  pouch.claimed = true;
  if (Array.isArray(world.lootPouches)) {
    const idx = world.lootPouches.indexOf(pouch);
    if (idx >= 0) {
      world.lootPouches.splice(idx, 1);
      recordLedgerFlow('pouch_count', 'consumed', 'loot_pouch', 'external', 1, 'goblin_collect_pouch', {
        entityId: goblin.id,
        campId: camp?.id,
        time: world.time,
      });
    }
  }

  const preserved = equipValuableLootOnNpc(goblin, pouch);

  // Espólio comum (moedas, loot de masmorra, materiais e equipamentos comuns) segue fluxo normal
  const materialUnits = pouch.materials
    ? Object.values(pouch.materials).reduce((acc, v) => acc + Math.max(0, v ?? 0), 0)
    : 0;
  const commonItemBonus =
    pouch.craftedItem && !preserved.equippedCrafted
      ? Math.max(1, Math.round(pouch.craftedItem.baseValue / 8))
      : 0;
  const rawCommon =
    Math.max(0, Math.floor(pouch.coins ?? 0)) +
    Math.max(0, Math.floor(pouch.dungeonLoot ?? 0)) * 3 +
    materialUnits * 2 +
    commonItemBonus;
  const plunderGain = rawCommon > 0 ? Math.max(1, Math.min(4, Math.round(rawCommon / 6))) : 0;

  if (plunderGain > 0) {
    if (camp) {
      camp.plunder += plunderGain;
      recordLedgerFlow('plunder', 'created', 'external', 'camp_stock', plunderGain, 'goblin_pouch_plunder', {
        campId: camp.id,
        entityId: goblin.id,
        time: world.time,
      });
      if (options?.mode === 'camp') {
        const prevFood = camp.food;
        camp.food = Math.min(80, camp.food + 2);
        const accepted = camp.food - prevFood;
        if (accepted > 0) {
          recordLedgerFlow('food', 'created', 'external', 'camp_stock', accepted, 'goblin_pouch_food', {
            campId: camp.id,
            entityId: goblin.id,
            time: world.time,
          });
        }
      }
    }
    if (options?.raid) {
      options.raid.lootStolen += plunderGain;
    }
    if (options?.mode === 'raid' && goblin.goblinRole === 'scavenger' && !preserved.triggersGoblinAscension) {
      goblin.carryingFood += 3;
      recordLedgerFlow('food', 'created', 'external', 'agent_carry', 3, 'goblin_raid_pouch_food', {
        entityId: goblin.id,
        campId: camp?.id,
        time: world.time,
      });
    }
  } else if (!preserved.equippedCrafted && !preserved.equippedRelic) {
    if (camp) {
      camp.plunder += 1;
      recordLedgerFlow('plunder', 'created', 'external', 'camp_stock', 1, 'goblin_pouch_plunder_min', {
        campId: camp.id,
        entityId: goblin.id,
        time: world.time,
      });
      if (options?.mode === 'camp') {
        const prevFood = camp.food;
        camp.food = Math.min(80, camp.food + 2);
        const accepted = camp.food - prevFood;
        if (accepted > 0) {
          recordLedgerFlow('food', 'created', 'external', 'camp_stock', accepted, 'goblin_pouch_food', {
            campId: camp.id,
            entityId: goblin.id,
            time: world.time,
          });
        }
      }
    }
    if (options?.raid) {
      options.raid.lootStolen += 1;
    }
    if (options?.mode === 'raid' && goblin.goblinRole === 'scavenger') {
      goblin.carryingFood += 3;
      recordLedgerFlow('food', 'created', 'external', 'agent_carry', 3, 'goblin_raid_pouch_food', {
        entityId: goblin.id,
        campId: camp?.id,
        time: world.time,
      });
    }
  }

  let ascended = false;
  if (preserved.triggersGoblinAscension) {
    ascended = true;
    const prevMax = goblin.maxHp;
    const hobGear = buildGoblinRoleStatsAndGear('hobgoblin', rng);
    goblin.goblinRole = 'hobgoblin';
    goblin.goblinRelicAscended = true;
    goblin.stats = {
      vig: Math.max(goblin.stats.vig, hobGear.stats.vig),
      agi: Math.max(goblin.stats.agi, hobGear.stats.agi),
      ast: Math.max(goblin.stats.ast, hobGear.stats.ast),
      cor: Math.max(goblin.stats.cor, hobGear.stats.cor),
    };
    const eq = (goblin.equipment ??= { ...hobGear.equipment });
    // Aplica equipamento base de hobgoblin APENAS nos slots que não guardam item valioso
    if (!goblin.equippedValuableItems?.weapon) {
      eq.weaponTier = hobGear.equipment.weaponTier;
      eq.weaponKind = hobGear.equipment.weaponKind;
      eq.weaponRarity = hobGear.equipment.weaponRarity;
    }
    if (!goblin.equippedValuableItems?.armor) {
      eq.armorTier = hobGear.equipment.armorTier;
      eq.armorRarity = hobGear.equipment.armorRarity;
    }
    if (!goblin.equippedValuableItems?.shield && !eq.weaponTwoHanded) {
      eq.hasShield = hobGear.equipment.hasShield;
      eq.shieldRarity = hobGear.equipment.shieldRarity;
    }
    syncAgentEquipmentSlots(goblin, 'all');
    goblin.heldItem = getGoblinHeldItem(goblin);
    goblin.level = Math.max(goblin.level, 3);
    goblin.maxHp = Math.max(36, Math.round(computeAgentMaxHp(goblin) * 1.15));
    const hpGain = Math.max(0, goblin.maxHp - prevMax);
    goblin.hp = Math.min(goblin.maxHp, goblin.hp + hpGain);
    goblin.needs.health = Math.round((goblin.hp / Math.max(1, goblin.maxHp)) * 100);

    const artifactName =
      preserved.equippedCrafted?.name ?? preserved.equippedRelic?.name ?? 'uma relíquia antiga';
    goblin.thought = `Empunho ${artifactName}! Ascendi como Hobgoblin!`;
    goblin.speech = { text: `${artifactName}! Poder supremo!`, timer: 4.5, priority: 3 };
    recordNemesisDeed(
      world,
      goblin,
      'relic_loot',
      `Ascendeu como Hobgoblin ao empunhar ${artifactName}`,
      rng,
      (type, msg, target) => options?.emitEvent?.(type, msg, target)
    );

    const campName = camp?.name ?? 'as terras selvagens';
    const aliveHumans = world.agents.filter(
      (a) => a.alive && a.species === 'human' && !a.isUnsettled && a.villageId !== ''
    ).length;
    const completedHouses = world.structures.filter(
      (s) => s.kind === 'house' && s.complete
    ).length;
    const chapter: ChronicleChapter = {
      id: `chron_goblin_asc_${world.nextId++}`,
      year: world.time.year,
      eraLabel: `Ano ${world.time.year} · Dia ${world.time.totalDays}`,
      title: `A Ascensão de ${goblin.name}`,
      summary: `Ao apoderar-se de ${artifactName} no campo de batalha, o goblin ${goblin.name} (${campName}) despertou uma fúria ancestral e ascendeu como um temível Hobgoblin.`,
      highlights: [
        `${goblin.name} empunhou ${artifactName} e ascendeu a Hobgoblin`,
        `Acampamento: ${campName}`,
      ],
      vignetteKind: 'raid',
      statsSnapshot: {
        population: aliveHumans,
        birthsOrNewcomers: 0,
        deaths: 0,
        houses: completedHouses,
        clans: (world.clans ?? []).length,
      },
    };
    if (!Array.isArray(world.chronicles)) {
      world.chronicles = [];
    }
    const chronicles = world.chronicles;
    withBackstageCause(
      'goblins',
      'goblin_relic_ascension',
      {
        actorId: goblin.id,
        campId: camp?.id,
        summary: `${goblin.name} ascendeu a Hobgoblin com ${artifactName}`,
        data: { artifactName, campName },
        time: world.time,
      },
      () => {
        chronicles.push(chapter);
        recordBackstageAttachment('world.chronicles', chapter.title, {
          actorId: goblin.id,
          campId: camp?.id,
          data: { year: chapter.year, artifactName },
          time: world.time,
        });
        options?.emitEvent?.(
          'raid',
          `${goblin.name} apoderou-se de ${artifactName} e ascendeu a Hobgoblin (${campName})!`,
          { agentId: goblin.id, x: goblin.x, y: goblin.y }
        );
      }
    );

    pushCombatTextCue(world, {
      x: goblin.x,
      y: goblin.y - 32,
      text: `ASCENSÃO: ${artifactName}!`,
      outcome: 'crit',
      targetAgentId: goblin.id,
    });
    pushVisualEffectCue(world, {
      kind: 'mastery_glow',
      x: goblin.x,
      y: goblin.y - 16,
      color: '#F59E0B',
    });
  } else {
    const label = preserved.equippedCrafted?.name ?? preserved.equippedRelic?.name;
    pushCombatTextCue(world, {
      x: pouch.x,
      y: pouch.y - 20,
      text: label
        ? `Equipou ${label}`
        : options?.mode === 'raid'
          ? '+espólio!'
          : `+${Math.max(1, plunderGain)} saque`,
      outcome: 'hit',
    });
  }

  return {
    collected: true,
    ascended,
    equippedCrafted: preserved.equippedCrafted,
    equippedRelic: preserved.equippedRelic,
  };
}

export const GOBLIN_DEVOUR_CHANNEL_SECONDS = 2.5;

interface GoblinDevourChannelState {
  cageId: string;
  captiveId: string;
  progress: number;
}

export interface GoblinCarcassCarryState {
  species: AnimalSpecies;
  meat: number;
  speedMult: number;
}

export interface GoblinExtendedHuntState {
  campId: string;
  animalId: string | null;
  targetX: number;
  targetY: number;
  expiresAtSec: number;
}

const goblinDevourChannelMap = new WeakMap<Agent, GoblinDevourChannelState>();
const goblinCarcassCarryMap = new WeakMap<Agent, GoblinCarcassCarryState>();
const goblinExtendedHuntMap = new WeakMap<Agent, GoblinExtendedHuntState>();

export function getGoblinCarcassCarryState(goblin: Agent): GoblinCarcassCarryState | null {
  return goblinCarcassCarryMap.get(goblin) ?? null;
}

export function getGoblinExtendedHuntState(goblin: Agent): GoblinExtendedHuntState | null {
  return goblinExtendedHuntMap.get(goblin) ?? null;
}

/**
 * Larga a carcaça arrastada por um goblin (em caso de dano/combate/recuo),
 * gerando um `WorldCorpse` real no chão e descontando a carne correspondente
 * de `goblin.carryingFood` (e limpando `carryingMeat` se zerar) para impedir duplicação.
 */
export function dropGoblinCarriedCarcass(goblin: Agent, world: WorldState): boolean {
  const carried = goblinCarcassCarryMap.get(goblin);
  if (!carried) return false;
  goblinCarcassCarryMap.delete(goblin);
  const prevCarry = goblin.carryingFood ?? 0;
  goblin.carryingFood = Math.max(0, prevCarry - carried.meat);
  const droppedMeat = prevCarry - goblin.carryingFood;
  if (droppedMeat > 0) {
    recordLedgerFlow('food', 'discarded_overflow', 'agent_carry', 'external', droppedMeat, 'carcass_dropped', {
      entityId: goblin.id,
      campId: goblin.goblinCampId ?? undefined,
      time: world.time,
    });
  }
  if (goblin.carryingFood <= 0) {
    goblin.carryingFood = 0;
    goblin.carryingMeat = false;
  }
  world.corpses = world.corpses ?? [];
  const entityKey = `dropped_carcass_${world.nextId++}`;
  world.corpses.push({
    id: `corp_${entityKey}`,
    entityId: entityKey,
    x: Math.round(goblin.x),
    y: Math.round(goblin.y),
    kind: 'animal',
    subKind: carried.species,
    ttl: 90,
  });
  if (world.corpses.length > 48) {
    world.corpses.splice(0, world.corpses.length - 48);
  }
  return true;
}

function expireRescueQuestsForLostCage(
  world: WorldState,
  cage: Structure,
  captiveId: string | null,
  _captiveName: string,
  _reasonLabel: string,
  _emitEvent?: GoblinEventEmitter
): void {
  const quests = world.guildQuests ?? [];
  for (const quest of quests) {
    if (
      quest.kind !== 'rescue_captive' ||
      quest.targetId !== cage.id ||
      (quest.status !== 'open' && quest.status !== 'active')
    ) {
      continue;
    }
    if (quest.captiveAgentId && captiveId && quest.captiveAgentId !== captiveId) {
      continue;
    }
    if (!quest.captiveAgentId && captiveId) {
      quest.captiveAgentId = captiveId;
    }

    // Opção B (sem telepatia): se já houver equipe de resgate vinculada/a caminho,
    // mantém o contrato ativo vinculado àquele captiveAgentId até chegarem à jaula.
    const hasLinkedPartyEnRoute = (world.adventurerParties ?? []).some(
      (party) =>
        (party.questId === quest.id || (quest.assignedPartyId && party.id === quest.assignedPartyId)) &&
        (party.state === 'forming' || party.state === 'departing' || party.state === 'executing') &&
        party.memberIds.some((id) => {
          const ag = world.agents.find((a) => a.id === id);
          return Boolean(ag && ag.alive);
        })
    );

    if (hasLinkedPartyEnRoute) {
      continue;
    }

    // Nenhuma equipe vinculada/a caminho: expira normalmente o contrato aberto no mural
    quest.status = 'expired';
    quest.assignedPartyId = null;
  }
}

const GOBLIN_CAMP_NAMES = [
  'Acampamento Presa-Verde',
  'Toca do Estandarte Roto',
  'Clã Dente-de-Ferro',
  'Acampamento Raiz-Sombria',
  'Covil da Lança Torta',
];

const GOBLIN_NAMES = [
  'Grak',
  'Sniv',
  'Zug',
  'Vex',
  'Morka',
  'Kriz',
  'Brug',
  'Skar',
  'Niz',
  'Torg',
  'Razz',
  'Drek',
  'Glim',
  'Vrak',
  'Snik',
  'Pox',
  'Gorg',
  'Zik',
  'Krag',
  'Vrik',
];

const GOBLIN_PERSONALITIES: BasePersonality[] = [
  'Ambicioso',
  'Corajoso',
  'Curioso',
  'Cauteloso',
  'Sociável',
];

export function isHumanAgent(agent: Pick<Agent, 'species'>): boolean {
  return agent.species === 'human';
}

export function isGoblinAgent(agent: Pick<Agent, 'species'>): boolean {
  return agent.species === 'goblin';
}

export function getGoblinRoleLabel(role?: GoblinRole): string {
  switch (role) {
    case 'scavenger':
      return 'Catador Goblin';
    case 'tent_builder':
      return 'Construtor de Tendas';
    case 'warrior':
      return 'Goblin Guerreiro';
    case 'archer':
      return 'Goblin Arqueiro';
    case 'shaman':
      return 'Goblin Xamã';
    case 'hobgoblin':
      return 'Hobgoblin Chefe de Guerra';
    default:
      return 'Goblin';
  }
}

export function getGoblinHeldItem(agent: Agent): HeldItem {
  if (agent.equippedValuableItems?.weapon?.weaponKind) {
    return agent.equippedValuableItems.weapon.weaponKind;
  }
  if (agent.goblinRole === 'shaman') return 'staff';
  if (agent.goblinRole === 'archer') return 'bow';
  if (agent.goblinRole === 'tent_builder') {
    return agent.action === 'building' ? 'hammer' : agent.action === 'chopping' ? 'axe' : 'mace';
  }
  if (agent.goblinRole === 'scavenger') {
    if (agent.action === 'delivering' && agent.carryingWood > 0) return 'wood';
    if (agent.action === 'delivering' && agent.carryingFood > 0) return 'food';
    return 'dagger';
  }
  const wk = agent.equipment?.weaponKind ?? 'sword';
  return wk;
}

function pickUniqueGoblinName(world: WorldState, rng: () => number): string {
  const used = new Set(world.agents.filter((a) => a.species === 'goblin').map((a) => a.name));
  const free = GOBLIN_NAMES.filter((n) => !used.has(n));
  if (free.length > 0) {
    return free[Math.floor(rng() * free.length)];
  }
  const base = GOBLIN_NAMES[Math.floor(rng() * GOBLIN_NAMES.length)];
  return `${base}-${world.nextId % 97}`;
}

export function findDryGoblinCampSite(
  world: WorldState,
  rng: () => number,
  avoidChunk?: { col: number; row: number } | null,
  minCampDistance = 600
): { x: number; y: number; col: number; row: number; biomeTheme: ChunkBiomeRegion['theme'] } | null {
  const { cols, rows } = getMapGridDims(world.map);
  const centerChunk = getCenterChunk(world.map);
  const is7x7 = cols >= 7 && rows >= 7;
  const effectiveMinCampDist = is7x7 ? Math.max(minCampDistance, 2200) : minCampDistance;
  const activeCamps = (world.goblinCamps ?? []).filter((c) => c.state === 'active');
  const hasVillages = world.villages.length > 0;

  const getQuadrant = (col: number, row: number): number =>
    (col < centerChunk.col ? 0 : 1) + (row < centerChunk.row ? 0 : 2);

  let ordered: Array<[number, number]>;
  if (cols === 3 && rows === 3) {
    const preferred3x3: Array<[number, number]> = [
      [2, 1], // Bosque Sussurrante
      [2, 2], // Planície das Feras
      [0, 2], // Pântano Submerso
      [0, 1], // Encosta Rochosa
      [1, 2], // Costa Sul
      [1, 0], // Terras Altas
      [0, 0],
      [2, 0],
    ];
    const filtered = preferred3x3.filter(
      ([c, r]) => !(avoidChunk && avoidChunk.col === c && avoidChunk.row === r)
    );
    if (avoidChunk) {
      filtered.push([avoidChunk.col, avoidChunk.row]);
    }
    const startOffset = Math.floor(rng() * Math.min(4, filtered.length));
    ordered = [...filtered.slice(startOffset), ...filtered.slice(0, startOffset)];
  } else if (is7x7) {
    // v0.41.4: Em 7x7, equilibra acampamentos entre quadrantes e vilas menos pressionadas
    const quadrantCampCounts = [0, 0, 0, 0];
    const villageCampCounts = new Map<string, number>();
    for (const v of world.villages) {
      villageCampCounts.set(v.id, 0);
    }
    for (const camp of activeCamps) {
      quadrantCampCounts[getQuadrant(camp.chunkCol, camp.chunkRow)] += 1;
      if (hasVillages) {
        let nearestV = world.villages[0];
        let bestD = Infinity;
        for (const v of world.villages) {
          const d = Math.hypot(camp.centerX - v.centerX, camp.centerY - v.centerY);
          if (d < bestD) {
            bestD = d;
            nearestV = v;
          }
        }
        villageCampCounts.set(nearestV.id, (villageCampCounts.get(nearestV.id) ?? 0) + 1);
      }
    }

    const villageChunkKeys = new Set(
      world.villages.map(
        (v) => `${Math.floor(v.centerX / CHUNK_WIDTH)},${Math.floor(v.centerY / CHUNK_HEIGHT)}`
      )
    );

    const scored: Array<{ col: number; row: number; score: number }> = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (c === centerChunk.col && r === centerChunk.row) continue;
        if (villageChunkKeys.has(`${c},${r}`)) continue;
        const cx = (c + 0.5) * CHUNK_WIDTH;
        const cy = (r + 0.5) * CHUNK_HEIGHT;
        const qCount = quadrantCampCounts[getQuadrant(c, r)];
        let vPressure = 0;
        let distPenalty = 0;
        if (hasVillages) {
          let nearestV = world.villages[0];
          let bestD = Infinity;
          for (const v of world.villages) {
            const d = Math.hypot(cx - v.centerX, cy - v.centerY);
            if (d < bestD) {
              bestD = d;
              nearestV = v;
            }
          }
          vPressure = villageCampCounts.get(nearestV.id) ?? 0;
          // Prefere chunks a 1–2 chunks da vila alvo (~1.200–3.200 px)
          if (bestD >= 1200 && bestD <= 3200) {
            distPenalty = 0;
          } else if (bestD <= 4400) {
            distPenalty = 1.5;
          } else {
            distPenalty = 4.0;
          }
        }
        const avoidPenalty = avoidChunk && avoidChunk.col === c && avoidChunk.row === r ? 12 : 0;
        const score = qCount * 5 + vPressure * 6 + distPenalty + avoidPenalty + rng() * 1.25;
        scored.push({ col: c, row: r, score });
      }
    }
    scored.sort((a, b) => a.score - b.score);
    ordered = scored.map((entry) => [entry.col, entry.row]);
  } else {
    const inner: Array<[number, number]> = [];
    const outer: Array<[number, number]> = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (c === centerChunk.col && r === centerChunk.row) continue;
        if (Math.abs(c - centerChunk.col) <= 1 && Math.abs(r - centerChunk.row) <= 1) {
          inner.push([c, r]);
        } else {
          outer.push([c, r]);
        }
      }
    }
    const base = [...inner, ...outer].filter(
      ([c, r]) => !(avoidChunk && avoidChunk.col === c && avoidChunk.row === r)
    );
    if (avoidChunk) {
      base.push([avoidChunk.col, avoidChunk.row]);
    }
    const startOffset = Math.floor(rng() * Math.min(4, base.length));
    ordered = [...base.slice(startOffset), ...base.slice(0, startOffset)];
  }

  const isSiteValid = (
    x: number,
    y: number,
    pass: 'ideal' | 'fallback' | 'emergency'
  ): boolean => {
    if (x < 220 || x > world.map.width - 220) return false;
    if (y < MOUNTAIN_BAND_Y + 160 || y > world.map.height - 220) return false;
    if (isPointInAnyVillageChunk(world, x, y, 120)) return false;
    if (hasVillages) {
      const dVillage = getNearestVillageDistance(world, x, y);
      if (is7x7) {
        if (pass === 'ideal') {
          if (dVillage < 1200 || dVillage > 3000) return false;
        } else if (pass === 'fallback') {
          if (dVillage < 960 || dVillage > 4200) return false;
        } else {
          if (dVillage < 940) return false;
        }
      } else {
        const minDist = pass === 'ideal' ? GOBLIN_CAMP_MIN_VILLAGE_DIST : 940;
        if (dVillage < minDist) return false;
      }
    }
    if (isPointInWater(x, y, world.map, 95)) return false;
    if (isBridgeActive(world.map.bridge) && Math.hypot(x - world.map.bridge.x, y - world.map.bridge.y) < 220) {
      return false;
    }
    if ((world.dungeons ?? []).some((d) => Math.hypot(d.x - x, d.y - y) < 340)) return false;
    const passCampDist = pass === 'emergency' ? minCampDistance : effectiveMinCampDist;
    if (
      activeCamps.some(
        (c) => Math.hypot(c.centerX - x, c.centerY - y) < passCampDist
      )
    ) {
      return false;
    }
    if (overlapsBuiltObjects(x, y, 'goblin_banner', world.structures, world.farmPlots)) {
      return false;
    }
    return true;
  };

  const passes: Array<'ideal' | 'fallback' | 'emergency'> = is7x7
    ? ['ideal', 'fallback', 'emergency']
    : ['ideal', 'fallback'];

  for (const pass of passes) {
    for (const [col, row] of ordered) {
      const cLeft = col * CHUNK_WIDTH;
      const cTop = row * CHUNK_HEIGHT;
      const minX = Math.max(220, cLeft + 240);
      const maxX = Math.min(world.map.width - 220, cLeft + CHUNK_WIDTH - 240);
      const minY = Math.max(MOUNTAIN_BAND_Y + 160, cTop + 220);
      const maxY = Math.min(world.map.height - 220, cTop + CHUNK_HEIGHT - 220);
      if (maxX <= minX || maxY <= minY) continue;

      for (let attempt = 0; attempt < 36; attempt++) {
        const x = Math.round(minX + rng() * (maxX - minX));
        const y = Math.round(minY + rng() * (maxY - minY));
        if (!isSiteValid(x, y, pass)) continue;
        const biomeTheme = getChunkBiomeAt(x, y, world.map)?.theme ?? 'whispering_woods';
        return { x, y, col, row, biomeTheme };
      }
    }
  }

  return null;
}

function violatesGoblinCageTentSpacing(
  tentX: number,
  tentY: number,
  cageX: number,
  cageY: number
): boolean {
  const dx = tentX - cageX;
  const dy = tentY - cageY;
  if (Math.hypot(dx, dy) < 138) return true;
  // Evita tendas logo abaixo da jaula ocultando a frente/porta ou balões "Z" / "Socorro!"
  if (dy > -12 && dy < 156 && Math.abs(dx) < 96) return true;
  return false;
}

export function findGoblinTentSite(
  camp: GoblinCamp,
  world: WorldState,
  rng: () => number
): { x: number; y: number } | null {
  const rings = [116, 152, 192, 232];
  const slots = 16;
  const cages = world.structures.filter((s) => s.kind === 'goblin_cage');

  for (const strictClear of [true, false]) {
    let found = false;
    let bestX = 0;
    let bestY = 0;
    let bestCost = Infinity;
    for (const radius of rings) {
      for (let i = 0; i < slots; i++) {
        const angle = (i / slots) * Math.PI * 2 + (rng() - 0.5) * 0.25;
        const x = Math.round(camp.centerX + Math.cos(angle) * radius);
        const y = Math.round(camp.centerY + Math.sin(angle) * radius * 0.78);
        if (x < 160 || x > world.map.width - 160) continue;
        if (y < MOUNTAIN_BAND_Y + 110 || y > world.map.height - 160) continue;
        if (isPointInAnyVillageChunk(world, x, y, 70)) continue;
        if (isPointInWater(x, y, world.map, 56)) continue;
        if (overlapsBuiltObjects(x, y, 'goblin_tent', world.structures, world.farmPlots)) {
          continue;
        }
        if (cages.some((c) => violatesGoblinCageTentSpacing(x, y, c.x, c.y))) {
          continue;
        }
        const obs = evaluateNaturalObstacles(x, y, 'goblin_tent', world.resources, world.map.decor);
        if (strictClear && obs.count > 0) continue;
        if (!found || obs.costScore < bestCost) {
          found = true;
          bestX = x;
          bestY = y;
          bestCost = obs.costScore;
        }
      }
      if (found && strictClear) return { x: bestX, y: bestY };
    }
    if (found) return { x: bestX, y: bestY };
  }

  return null;
}

function buildGoblinRoleStatsAndGear(
  role: GoblinRole,
  rng: () => number
): {
  stats: AgentStats;
  equipment: AgentEquipment;
  heldItem: HeldItem;
  innateTraits: Agent['innateTraits'];
  personality: BasePersonality;
} {
  const roll = (min: number, max: number) => min + Math.floor(rng() * (max - min + 1));

  if (role === 'hobgoblin') {
    const weaponKind: WeaponKind = 'mace';
    return {
      stats: { vig: roll(7, 9), agi: roll(5, 6), ast: roll(4, 5), cor: roll(7, 9) },
      equipment: {
        weaponKind,
        weaponTier: 'iron',
        armorTier: 'stone',
        hasShield: true,
        specialItem: null,
      },
      heldItem: weaponKind,
      innateTraits: ['Vigoroso'],
      personality: 'Corajoso',
    };
  }

  if (role === 'warrior') {
    const weaponKind: WeaponKind = rng() < 0.5 ? 'sword' : rng() < 0.8 ? 'mace' : 'dagger';
    return {
      stats: { vig: roll(5, 7), agi: roll(4, 6), ast: roll(2, 4), cor: roll(5, 7) },
      equipment: {
        weaponKind,
        weaponTier: rng() < 0.55 ? 'stone' : 'wood',
        armorTier: 'wood',
        hasShield: rng() < 0.65,
        specialItem: null,
      },
      heldItem: weaponKind,
      innateTraits: rng() < 0.35 ? ['Vigoroso'] : [],
      personality: 'Corajoso',
    };
  }

  if (role === 'archer') {
    return {
      stats: { vig: roll(3, 5), agi: roll(6, 8), ast: roll(3, 5), cor: roll(4, 6) },
      equipment: {
        weaponKind: 'bow',
        weaponTwoHanded: true,
        weaponTier: rng() < 0.45 ? 'stone' : 'wood',
        armorTier: 'none',
        hasShield: false,
        specialItem: null,
      },
      heldItem: 'bow',
      innateTraits: [],
      personality: 'Cauteloso',
    };
  }

  if (role === 'shaman') {
    return {
      stats: { vig: roll(3, 5), agi: roll(4, 6), ast: roll(6, 8), cor: roll(5, 7) },
      equipment: {
        weaponKind: 'dagger',
        weaponTier: 'wood',
        armorTier: 'none',
        hasShield: false,
        specialItem: null,
      },
      heldItem: 'staff',
      innateTraits: ['Afinidade Mágica'],
      personality: 'Curioso',
    };
  }

  if (role === 'tent_builder') {
    return {
      stats: { vig: roll(5, 6), agi: roll(4, 5), ast: roll(3, 5), cor: roll(4, 6) },
      equipment: {
        weaponKind: 'mace',
        weaponTier: 'wood',
        armorTier: 'none',
        hasShield: false,
        specialItem: null,
      },
      heldItem: 'hammer',
      innateTraits: ['Trabalhador'],
      personality: 'Ambicioso',
    };
  }

  return {
    stats: { vig: roll(3, 5), agi: roll(5, 7), ast: roll(4, 6), cor: roll(4, 5) },
    equipment: {
      weaponKind: 'dagger',
      weaponTier: 'wood',
      armorTier: 'none',
      hasShield: false,
      specialItem: null,
    },
    heldItem: 'dagger',
    innateTraits: rng() < 0.3 ? ['Ganancioso'] : [],
    personality: GOBLIN_PERSONALITIES[Math.floor(rng() * GOBLIN_PERSONALITIES.length)],
  };
}

export function createGoblinAgent(
  world: WorldState,
  camp: GoblinCamp,
  role: GoblinRole,
  x: number,
  y: number,
  homeId: string | null,
  rng: () => number,
  lifeStage: 'adult' | 'child' = 'adult'
): Agent {
  const { stats, equipment, heldItem, innateTraits, personality } = buildGoblinRoleStatsAndGear(
    role,
    rng
  );
  const isChild = lifeStage === 'child';
  const name = pickUniqueGoblinName(world, rng);
  const gender = rng() > 0.4 ? 'male' : 'female';
  const id = `gob_${world.nextId++}`;

  const draft: Agent = {
    ...createDefaultAgentPersistenceFields(),
    id,
    name,
    gender,
    species: 'goblin',
    goblinRole: role,
    goblinCampId: camp.id,
    goblinRaidState: 'idle',
    factionPersonality: rollFactionPersonality('goblin', role, rng),
    isProtagonist: false,
    traits: [personality, ...innateTraits],
    personality,
    innateTraits,
    acquiredTraits: [],
    profession: 'Sobrevivente',
    mastery: 'Aprendiz',
    masteryXp: 0,
    careerHistory: [],
    tasksCompleted: 0,
    villageId: camp.id,
    homeId,
    isInsideHouse: false,
    age: isChild ? 4 + Math.floor(rng() * 4) : 16 + Math.floor(rng() * 14),
    maxAge: 52 + Math.floor(rng() * 14),
    lifeStage: isChild ? 'child' : 'adult',
    alive: true,
    x: Math.round(x),
    y: Math.round(y),
    vx: 0,
    vy: 0,
    facing: rng() > 0.5 ? 1 : -1,
    walkPhase: rng() * Math.PI * 2,
    action: 'wandering',
    actionLabel: isChild ? 'Rondando o acampamento' : 'Patrulhando o acampamento',
    actionTimer: 0,
    actionProgress: 0,
    targetPos: null,
    targetId: null,
    carryingWood: 0,
    carryingFood: 0,
    carryingMeat: false,
    carryingPelts: 0,
    coins: isChild ? 1 + Math.floor(rng() * 3) : 4 + Math.floor(rng() * 7),
    equipment: isChild
      ? {
          weaponKind: 'dagger',
          weaponTier: 'wood',
          armorTier: 'none',
          hasShield: false,
          specialItem: null,
        }
      : equipment,
    bag: createDefaultBag(),
    activeCamp: null,
    lastAmbushDay: 0,
    stats,
    level: 1,
    xp: 0,
    hp: 18,
    maxHp: 18,
    combatCooldown: 0,
    heldItem: isChild ? 'dagger' : heldItem,
    thought: isChild ? `Espreitando presas perto do ${camp.name}.` : `Vigiando o ${camp.name}.`,
    thoughtCooldown: 4 + rng() * 6,
    speech: null,
    speechCooldown: 6 + rng() * 10,
    needs: {
      hunger: 10 + rng() * 18,
      energy: 78 + rng() * 18,
      health: 100,
    },
    appearance: {
      skinTone: '#729A52',
      hairColor: '#2B241E',
      originalHairColor: '#2B241E',
      tunicColor: '#7A4F33',
      tunicAccent: '#A6462F',
      hairStyle: gender === 'female' ? 'female_bob' : 'short',
      beardStyle: 'none',
      outfitDetail: 'belt',
    },
    partnerId: null,
    parents: null,
    childrenIds: [],
    clanId: null,
    relationships: {},
    fertilityCooldown: 999,
    diary: [
      {
        id: `dia_${world.nextId++}`,
        day: world.time.dayOfSeason,
        year: world.time.year,
        season: world.time.season,
        category: 'birth',
        text: isChild
          ? `Nasceu nas tendas do ${camp.name} já rosnando para invasores.`
          : `Ergueu armas como ${getGoblinRoleLabel(role)} no ${camp.name}.`,
      },
    ],
  };

  // Goblins são mais ágeis e ligeiramente menos resistentes que humanos adultos no mesmo nível; filhotes têm 55% do HP
  const adultMaxHp = Math.max(14, Math.round(computeAgentMaxHp(draft) * 0.85));
  draft.maxHp = isChild ? Math.max(8, Math.round(adultMaxHp * 0.55)) : adultMaxHp;
  draft.hp = draft.maxHp;
  return draft;
}

export const GOBLIN_CAMP_INITIAL_ROLES: readonly GoblinRole[] = [
  'scavenger',
  'tent_builder',
  'warrior',
  'archer',
  'shaman',
];

export const GOBLIN_CAMP_INITIAL_POPULATION = GOBLIN_CAMP_INITIAL_ROLES.length;

export function isGoblinCombatantRole(role: GoblinRole | undefined): boolean {
  return role === 'warrior' || role === 'archer' || role === 'shaman' || role === 'hobgoblin';
}

export function foundGoblinCamp(
  world: WorldState,
  rng: () => number,
  avoidChunk?: { col: number; row: number } | null,
  emitEvent?: GoblinEventEmitter
): GoblinCamp | null {
  if (!Array.isArray(world.goblinCamps)) {
    world.goblinCamps = [];
  }

  const site = findDryGoblinCampSite(world, rng, avoidChunk);
  if (!site) return null;

  const campId = `gcamp_${world.nextId++}`;
  const usedNames = new Set(world.goblinCamps.map((c) => c.name));
  const availableNames = GOBLIN_CAMP_NAMES.filter((n) => !usedNames.has(n));
  const name =
    availableNames.length > 0
      ? availableNames[Math.floor(rng() * availableNames.length)]
      : GOBLIN_CAMP_NAMES[world.goblinCamps.length % GOBLIN_CAMP_NAMES.length];

  const camp: GoblinCamp = {
    id: campId,
    name,
    chunkCol: site.col,
    chunkRow: site.row,
    biomeTheme: site.biomeTheme,
    centerX: site.x,
    centerY: site.y,
    bannerId: null,
    food: 22,
    wood: 14,
    plunder: 0,
    foundedDay: world.time.totalDays,
    nextTentNumber: 1,
    state: 'active',
    destroyedDay: null,
    respawnAfterDays:
      GOBLIN_CAMP_RESPAWN_MIN_DAYS +
      Math.floor(rng() * (GOBLIN_CAMP_RESPAWN_MAX_DAYS - GOBLIN_CAMP_RESPAWN_MIN_DAYS + 1)),
    lastRaidDay: world.time.totalDays,
    lastSpawnDay: world.time.totalDays,
    lastHobgoblinDeathDay: null,
    lastHobgoblinDeathTime: null,
  };

  // Estandarte tribal central
  clearNaturalObstaclesInFootprint(world, camp.centerX, camp.centerY, 'goblin_banner');
  const banner: Structure = {
    id: `str_${world.nextId++}`,
    kind: 'goblin_banner',
    name: `Estandarte — ${camp.name}`,
    villageId: camp.id,
    x: camp.centerX,
    y: camp.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#9E3428',
    woodTone: '#5C402B',
    variant: 0,
  };
  camp.bannerId = banner.id;
  world.structures.push(banner);

  // Totem xamânico tribal e jaula de cativeiro próximos ao estandarte
  ensureCampTotem(world, camp);
  ensureCampCage(world, camp);

  // 2 Tendas Goblins iniciais
  const tents: Structure[] = [];
  for (let t = 0; t < 2; t++) {
    const tSite = findGoblinTentSite(camp, world, rng);
    if (!tSite) continue;
    clearNaturalObstaclesInFootprint(world, tSite.x, tSite.y, 'goblin_tent');
    const tent: Structure = {
      id: `str_${world.nextId++}`,
      kind: 'goblin_tent',
      name: `Tenda Goblin #${camp.nextTentNumber++}`,
      villageId: camp.id,
      x: tSite.x,
      y: tSite.y,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: GOBLIN_TENT_CAPACITY,
      roofColor: '#7B603F',
      woodTone: '#5A3E29',
      variant: t,
    };
    world.structures.push(tent);
    tents.push(tent);
  }

  // 5 Goblins iniciais: 2 econômicos + 3 classes de combate
  const initialRoles: GoblinRole[] = [...GOBLIN_CAMP_INITIAL_ROLES];
  for (let i = 0; i < initialRoles.length; i++) {
    const angle = (i / initialRoles.length) * Math.PI * 2 + 0.4;
    const gx = camp.centerX + Math.cos(angle) * 68;
    const gy = camp.centerY + Math.sin(angle) * 48;
    const homeId = tents.length > 0 ? tents[i % tents.length].id : null;
    const goblin = createGoblinAgent(world, camp, initialRoles[i], gx, gy, homeId, rng);
    world.agents.push(goblin);
  }

  world.goblinCamps.push(camp);
  if (camp.food > 0) {
    recordLedgerFlow('food', 'created', 'external', 'camp_stock', camp.food, 'goblin_camp_initial_stock', {
      campId: camp.id,
      time: world.time,
    });
  }
  if (camp.wood > 0) {
    recordLedgerFlow('wood', 'created', 'external', 'camp_stock', camp.wood, 'goblin_camp_initial_stock', {
      campId: camp.id,
      time: world.time,
    });
  }
  if (camp.plunder > 0) {
    recordLedgerFlow('plunder', 'created', 'external', 'camp_stock', camp.plunder, 'goblin_camp_initial_stock', {
      campId: camp.id,
      time: world.time,
    });
  }
  emitEvent?.(
    'raid',
    `Um bando nômade ergueu o ${camp.name} nas terras distantes.`,
    { structureId: banner.id, x: camp.centerX, y: camp.centerY }
  );

  return camp;
}

/**
 * v0.41.1: Expansão natural de acampamento goblin (`10 -> 5 + 5`).
 * Divide um acampamento ativo com `>= 10` goblins vivos quando o total de acampamentos
 * ativos no mapa for `< 3`, respeitando distância mínima de `800 px` entre centros.
 * Transfere 5 goblins existentes e metade de `food`/`wood` sem spawnar nenhum goblin novo,
 * preservando vínculos internos e o teto local de no máximo 2 Nêmesis por acampamento ativo.
 */
export function trySplitGoblinCamp(
  world: WorldState,
  sourceCamp: GoblinCamp,
  rng: () => number,
  emitEvent?: GoblinEventEmitter
): GoblinCamp | null {
  if (sourceCamp.state !== 'active') return null;
  if (!Array.isArray(world.goblinCamps)) {
    world.goblinCamps = [];
  }
  const activeCampsCount = world.goblinCamps.filter((c) => c.state === 'active').length;
  if (activeCampsCount >= GOBLIN_CAMP_MAX_ACTIVE_NATURAL) return null;

  const alive = getAliveCampGoblins(world, sourceCamp.id);
  if (alive.length < GOBLIN_CAMP_SPLIT_POP_THRESHOLD) return null;

  const { cols: splitCols, rows: splitRows } = getMapGridDims(world.map);
  const splitMinCampDist = Math.max(
    GOBLIN_CAMP_SPLIT_MIN_CAMP_DIST,
    splitCols >= 7 && splitRows >= 7 ? 2200 : 800
  );
  const site = findDryGoblinCampSite(
    world,
    rng,
    { col: sourceCamp.chunkCol, row: sourceCamp.chunkRow },
    splitMinCampDist
  );
  if (!site) return null;

  const transferCount = Math.floor(alive.length / 2); // 10 -> 5 + 5
  const activeRaiderIds = new Set(
    world.activeGoblinRaid?.campId === sourceCamp.id ? world.activeGoblinRaid.raiderIds : []
  );

  const isWarChief = (g: Agent): boolean =>
    g.goblinRole === 'hobgoblin' && !g.goblinRelicAscended;

  const nemeses = alive.filter((g) => Boolean(g.nemesis));
  const regulars = alive.filter((g) => !g.nemesis);

  // Equilibra Nêmesis entre os dois acampamentos para nenhum ultrapassar NEMESIS_MAX_PER_CAMP (2)
  const desiredNemesisMove =
    nemeses.length >= 2
      ? Math.min(
          NEMESIS_MAX_PER_CAMP,
          Math.max(nemeses.length - NEMESIS_MAX_PER_CAMP, Math.floor(nemeses.length / 2))
        )
      : 0;

  const sortForTransfer = (list: Agent[]): Agent[] =>
    [...list].sort((a, b) => {
      // Mantém Chefe de Guerra oficial e invasores em marcha no acampamento de origem
      const aKeep = (isWarChief(a) ? 4 : 0) + (activeRaiderIds.has(a.id) ? 2 : 0);
      const bKeep = (isWarChief(b) ? 4 : 0) + (activeRaiderIds.has(b.id) ? 2 : 0);
      if (aKeep !== bKeep) return aKeep - bKeep;
      const aChild = a.lifeStage === 'child' ? 1 : 0;
      const bChild = b.lifeStage === 'child' ? 1 : 0;
      if (aChild !== bChild) return aChild - bChild;
      return a.level - b.level;
    });

  const moved: Agent[] = [];
  const movedSet = new Set<string>();
  const pickMoved = (agent: Agent): void => {
    if (movedSet.has(agent.id) || moved.length >= transferCount) return;
    moved.push(agent);
    movedSet.add(agent.id);
  };

  const sortedNemeses = sortForTransfer(nemeses);
  for (let i = 0; i < desiredNemesisMove && i < sortedNemeses.length; i++) {
    pickMoved(sortedNemeses[i]);
  }

  // Equilibra combatentes e civis entre origem e novo acampamento
  const regularCombatants = sortForTransfer(
    regulars.filter((g) => isGoblinCombatantRole(g.goblinRole))
  );
  const regularCivilians = sortForTransfer(
    regulars.filter((g) => !isGoblinCombatantRole(g.goblinRole))
  );
  const targetCombatantMoves = Math.floor(
    alive.filter((g) => isGoblinCombatantRole(g.goblinRole)).length / 2
  );
  let movedCombatants = moved.filter((g) => isGoblinCombatantRole(g.goblinRole)).length;

  for (const cand of regularCombatants) {
    if (moved.length >= transferCount || movedCombatants >= targetCombatantMoves) break;
    pickMoved(cand);
    movedCombatants++;
  }
  for (const cand of regularCivilians) {
    if (moved.length >= transferCount) break;
    pickMoved(cand);
  }
  for (const cand of regularCombatants) {
    if (moved.length >= transferCount) break;
    pickMoved(cand);
  }
  // Fallback defensivo caso quase todos fossem Nêmesis (mantendo teto <= 2 no novo acampamento)
  for (const cand of sortedNemeses) {
    if (moved.length >= transferCount) break;
    const nemesisCountInMoved = moved.filter((g) => Boolean(g.nemesis)).length;
    if (nemesisCountInMoved >= NEMESIS_MAX_PER_CAMP) break;
    pickMoved(cand);
  }

  if (moved.length === 0) return null;

  const campId = `gcamp_${world.nextId++}`;
  const usedNames = new Set(world.goblinCamps.map((c) => c.name));
  const availableNames = GOBLIN_CAMP_NAMES.filter((n) => !usedNames.has(n));
  const name =
    availableNames.length > 0
      ? availableNames[Math.floor(rng() * availableNames.length)]
      : GOBLIN_CAMP_NAMES[world.goblinCamps.length % GOBLIN_CAMP_NAMES.length];

  const transferredFood = Math.floor(Math.max(0, sourceCamp.food) / 2);
  const transferredWood = Math.floor(Math.max(0, sourceCamp.wood) / 2);
  sourceCamp.food = Math.max(0, sourceCamp.food - transferredFood);
  sourceCamp.wood = Math.max(0, sourceCamp.wood - transferredWood);
  // Transferência interna entre acampamentos (net 0 no compartimento camp_stock)

  const newCamp: GoblinCamp = {
    id: campId,
    name,
    chunkCol: site.col,
    chunkRow: site.row,
    biomeTheme: site.biomeTheme,
    centerX: site.x,
    centerY: site.y,
    bannerId: null,
    food: transferredFood,
    wood: transferredWood,
    plunder: 0,
    foundedDay: world.time.totalDays,
    nextTentNumber: 1,
    state: 'active',
    destroyedDay: null,
    respawnAfterDays:
      GOBLIN_CAMP_RESPAWN_MIN_DAYS +
      Math.floor(rng() * (GOBLIN_CAMP_RESPAWN_MAX_DAYS - GOBLIN_CAMP_RESPAWN_MIN_DAYS + 1)),
    lastRaidDay: world.time.totalDays,
    lastSpawnDay: world.time.totalDays,
    lastHobgoblinDeathDay: null,
    lastHobgoblinDeathTime: null,
  };

  clearNaturalObstaclesInFootprint(world, newCamp.centerX, newCamp.centerY, 'goblin_banner');
  const banner: Structure = {
    id: `str_${world.nextId++}`,
    kind: 'goblin_banner',
    name: `Estandarte — ${newCamp.name}`,
    villageId: newCamp.id,
    x: newCamp.centerX,
    y: newCamp.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#9E3428',
    woodTone: '#5C402B',
    variant: 0,
  };
  newCamp.bannerId = banner.id;
  world.structures.push(banner);

  ensureCampTotem(world, newCamp);
  ensureCampCage(world, newCamp);

  const newTents: Structure[] = [];
  for (let t = 0; t < 2; t++) {
    const tSite = findGoblinTentSite(newCamp, world, rng);
    if (!tSite) continue;
    clearNaturalObstaclesInFootprint(world, tSite.x, tSite.y, 'goblin_tent');
    const tent: Structure = {
      id: `str_${world.nextId++}`,
      kind: 'goblin_tent',
      name: `Tenda Goblin #${newCamp.nextTentNumber++}`,
      villageId: newCamp.id,
      x: tSite.x,
      y: tSite.y,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: GOBLIN_TENT_CAPACITY,
      roofColor: '#7B603F',
      woodTone: '#5A3E29',
      variant: t,
    };
    world.structures.push(tent);
    newTents.push(tent);
  }

  // Transfere os goblins existentes preservando vínculos, equipamentos e perfil Nêmesis
  for (let idx = 0; idx < moved.length; idx++) {
    const g = moved[idx];
    const angle = (idx / Math.max(1, moved.length)) * Math.PI * 2 + 0.35;
    g.goblinCampId = newCamp.id;
    g.villageId = newCamp.id;
    g.homeId = newTents.length > 0 ? newTents[idx % newTents.length].id : null;
    g.isInsideHouse = false;
    g.x = Math.round(newCamp.centerX + Math.cos(angle) * 64);
    g.y = Math.round(newCamp.centerY + Math.sin(angle) * 46);
    g.vx = 0;
    g.vy = 0;
    g.targetId = null;
    g.targetPos = null;
    g.goblinRaidState = 'idle';
    g.action = 'wandering';
    g.actionLabel = 'Fundando novo acampamento';
    g.thought = `Ajudando a erguer o ${newCamp.name}.`;
    if (g.nemesis) {
      g.nemesis.lastCampName = newCamp.name;
      g.nemesis.fugitive = false;
    }
    if (world.activeGoblinRaid?.campId === sourceCamp.id) {
      world.activeGoblinRaid.raiderIds = world.activeGoblinRaid.raiderIds.filter(
        (id) => id !== g.id
      );
    }
    addDiaryEntry(
      g,
      world.time,
      `Partiu do ${sourceCamp.name} com seu bando para fundar o ${newCamp.name}.`,
      'milestone'
    );
  }

  world.goblinCamps.push(newCamp);
  emitEvent?.(
    'raid',
    `Superlotado, o ${sourceCamp.name} se dividiu: ${moved.length} goblins marcharam e fundaram o ${newCamp.name}!`,
    { structureId: banner.id, x: newCamp.centerX, y: newCamp.centerY }
  );
  return newCamp;
}

/**
 * Invocação divina de 1 único Goblin (v0.40.8):
 * - Se houver acampamento goblin ativo, vincula a unidade ao mais próximo (0 extras).
 * - Se não houver nenhum acampamento ativo, cria um acampamento âncora mínimo (`isDivineAnchor: true`)
 *   sem tendas, sem estandarte e sem goblins adicionais.
 */
export function summonSingleDivineGoblin(
  world: WorldState,
  x: number,
  y: number,
  rng: () => number
): { goblin: Agent; camp: GoblinCamp; createdAnchorCamp: boolean } {
  if (!Array.isArray(world.goblinCamps)) {
    world.goblinCamps = [];
  }

  const activeCamps = world.goblinCamps.filter((c) => c.state === 'active');
  let targetCamp: GoblinCamp | null = null;
  let bestDist = Infinity;
  for (const camp of activeCamps) {
    const d = Math.hypot(camp.centerX - x, camp.centerY - y);
    if (d > 600) continue;
    const hasAliveMember = world.agents.some(
      (a) => a.alive && a.species === 'goblin' && a.goblinCampId === camp.id
    );
    if (!hasAliveMember) continue;
    if (d < bestDist) {
      bestDist = d;
      targetCamp = camp;
    }
  }

  let createdAnchorCamp = false;
  if (!targetCamp) {
    const col = Math.max(0, Math.floor(x / CHUNK_WIDTH));
    const row = Math.max(0, Math.floor(y / CHUNK_HEIGHT));
    const biomeTheme = getChunkBiomeAt(x, y, world.map)?.theme ?? 'whispering_woods';
    const campId = `gcamp_${world.nextId++}`;
    const usedNames = new Set(world.goblinCamps.map((c) => c.name));
    const availableNames = GOBLIN_CAMP_NAMES.filter((n) => !usedNames.has(n));
    const name =
      availableNames.length > 0
        ? availableNames[Math.floor(rng() * availableNames.length)]
        : GOBLIN_CAMP_NAMES[world.goblinCamps.length % GOBLIN_CAMP_NAMES.length];

    targetCamp = {
      id: campId,
      name,
      chunkCol: col,
      chunkRow: row,
      biomeTheme,
      centerX: Math.round(x),
      centerY: Math.round(y),
      bannerId: null,
      food: 4,
      wood: 2,
      plunder: 0,
      foundedDay: world.time.totalDays,
      nextTentNumber: 1,
      state: 'active',
      destroyedDay: null,
      respawnAfterDays:
        GOBLIN_CAMP_RESPAWN_MIN_DAYS +
        Math.floor(rng() * (GOBLIN_CAMP_RESPAWN_MAX_DAYS - GOBLIN_CAMP_RESPAWN_MIN_DAYS + 1)),
      lastRaidDay: world.time.totalDays,
      lastSpawnDay: world.time.totalDays,
      lastHobgoblinDeathDay: null,
      lastHobgoblinDeathTime: null,
      isDivineAnchor: true,
    };
    world.goblinCamps.push(targetCamp);
    if (targetCamp.food > 0) {
      recordLedgerFlow('food', 'created', 'external', 'camp_stock', targetCamp.food, 'divine_goblin_anchor_initial', {
        campId: targetCamp.id,
        time: world.time,
      });
    }
    if (targetCamp.wood > 0) {
      recordLedgerFlow('wood', 'created', 'external', 'camp_stock', targetCamp.wood, 'divine_goblin_anchor_initial', {
        campId: targetCamp.id,
        time: world.time,
      });
    }
    createdAnchorCamp = true;
  }

  const role: GoblinRole = rng() < 0.65 ? 'warrior' : 'scavenger';
  const goblin = createGoblinAgent(world, targetCamp, role, x, y, null, rng, 'adult');
  world.agents.push(goblin);
  return { goblin, camp: targetCamp, createdAnchorCamp };
}

function findTotemSpotAroundBanner(
  world: WorldState,
  camp: GoblinCamp,
  bannerX: number,
  bannerY: number,
  ignoreStructureId?: string
): { x: number; y: number } {
  const candidateStructures = ignoreStructureId
    ? world.structures.filter((s) => s.id !== ignoreStructureId)
    : world.structures;

  const offsets: Array<[number, number]> = [
    [-108, -24],
    [108, -24],
    [-98, 42],
    [98, 42],
    [0, -90],
    [0, 86],
    [-132, 0],
    [132, 0],
  ];

  for (const [ox, oy] of offsets) {
    const cx = bannerX + ox;
    const cy = bannerY + oy;
    if (cx < 120 || cx > world.map.width - 120) continue;
    if (cy < MOUNTAIN_BAND_Y + 80 || cy > world.map.height - 120) continue;
    if (Math.hypot(cx - bannerX, cy - bannerY) < 92) continue;
    if (isPointInWater(cx, cy, world.map, 36)) continue;
    if (!overlapsBuiltObjects(cx, cy, 'goblin_totem', candidateStructures, world.farmPlots)) {
      return { x: Math.round(cx), y: Math.round(cy) };
    }
  }

  for (const radius of [104, 134, 168]) {
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2;
      const cx = camp.centerX + Math.cos(ang) * radius;
      const cy = camp.centerY + Math.sin(ang) * radius * 0.84;
      if (cx < 120 || cx > world.map.width - 120) continue;
      if (cy < MOUNTAIN_BAND_Y + 80 || cy > world.map.height - 120) continue;
      if (Math.hypot(cx - bannerX, cy - bannerY) < 92) continue;
      if (isPointInWater(cx, cy, world.map, 36)) continue;
      if (!overlapsBuiltObjects(cx, cy, 'goblin_totem', candidateStructures, world.farmPlots)) {
        return { x: Math.round(cx), y: Math.round(cy) };
      }
    }
  }

  return { x: Math.round(bannerX - 108), y: Math.round(bannerY - 24) };
}

function ensureCampTotem(world: WorldState, camp: GoblinCamp): boolean {
  const banner = world.structures.find(
    (s) => s.villageId === camp.id && s.kind === 'goblin_banner'
  );
  const bx = banner?.x ?? camp.centerX;
  const by = banner?.y ?? camp.centerY;

  const existing = world.structures.find(
    (s) => s.kind === 'goblin_totem' && s.villageId === camp.id
  );
  if (existing) {
    if (Math.hypot(existing.x - bx, existing.y - by) < 85) {
      const spot = findTotemSpotAroundBanner(world, camp, bx, by, existing.id);
      existing.x = spot.x;
      existing.y = spot.y;
      clearNaturalObstaclesInFootprint(world, existing.x, existing.y, 'goblin_totem');
      return true;
    }
    return false;
  }

  const spot = findTotemSpotAroundBanner(world, camp, bx, by);
  clearNaturalObstaclesInFootprint(world, spot.x, spot.y, 'goblin_totem');
  world.structures.push({
    id: `str_${world.nextId++}`,
    kind: 'goblin_totem',
    name: `Totem Tribal — ${camp.name}`,
    villageId: camp.id,
    x: spot.x,
    y: spot.y,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#6C5138',
    woodTone: '#4F3724',
    variant: 0,
  });
  return true;
}

function ensureCampCage(world: WorldState, camp: GoblinCamp): boolean {
  const existingCount = world.structures.filter(
    (s) => s.kind === 'goblin_cage' && s.villageId === camp.id
  ).length;
  const hasHobgoblin = world.agents.some(
    (a) =>
      a.alive &&
      a.species === 'goblin' &&
      a.goblinCampId === camp.id &&
      a.goblinRole === 'hobgoblin'
  );
  const maxCages = hasHobgoblin ? 2 : 1;
  if (existingCount >= maxCages) return false;

  const banner = world.structures.find(
    (s) => s.villageId === camp.id && s.kind === 'goblin_banner'
  );
  const bx = banner?.x ?? camp.centerX;
  const by = banner?.y ?? camp.centerY;
  const offsets: Array<[number, number]> = [
    [118, -42],
    [-118, 46],
    [136, 36],
    [-136, -42],
    [0, -138],
    [152, -12],
    [-152, 12],
    [98, -32],
    [-98, 44],
  ];
  const campTents = world.structures.filter((s) => s.kind === 'goblin_tent');
  let cx = bx + 118;
  let cy = by - 42;
  for (const [ox, oy] of offsets) {
    const px = Math.round(Math.max(120, Math.min(world.map.width - 120, bx + ox)));
    const py = Math.round(Math.max(MOUNTAIN_BAND_Y + 80, Math.min(world.map.height - 120, by + oy)));
    if (
      !isPointInWater(px, py, world.map, 32) &&
      !overlapsBuiltObjects(px, py, 'goblin_cage', world.structures, world.farmPlots) &&
      !campTents.some((t) => violatesGoblinCageTentSpacing(t.x, t.y, px, py))
    ) {
      cx = px;
      cy = py;
      break;
    }
  }
  clearNaturalObstaclesInFootprint(world, cx, cy, 'goblin_cage');
  world.structures.push({
    id: `str_${world.nextId++}`,
    kind: 'goblin_cage',
    name: `Jaula Tribal — ${camp.name}`,
    villageId: camp.id,
    x: cx,
    y: cy,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 1,
    roofColor: '#5C442E',
    woodTone: '#493524',
    variant: 0,
    captiveAgentId: null,
    captiveSinceDay: null,
  });
  return true;
}

/**
 * Hidratação idempotente dos acampamentos goblins em novos mundos ou saves antigos.
 */
export function hydrateGoblinCamps(world: WorldState, providedRng?: () => number): boolean {
  const rng = providedRng ?? createRng((world.seed ^ 0x195b0b11) >>> 0);
  let mutated = false;

  if (!Array.isArray(world.goblinCamps)) {
    world.goblinCamps = [];
    mutated = true;
  }
  if (world.activeGoblinRaid === undefined) {
    world.activeGoblinRaid = null;
    mutated = true;
  }
  if (typeof world.lastGoblinRaidDay !== 'number') {
    world.lastGoblinRaidDay = 0;
    mutated = true;
  }

  if (!getWorldRules(world).goblinsEnabled) {
    return mutated;
  }

  if (world.goblinCamps.length === 0) {
    if (world.startingMode === 'genesis') {
      return mutated;
    }
    const created = foundGoblinCamp(world, rng);
    if (created) mutated = true;
  } else {
    for (const camp of world.goblinCamps) {
      if (camp.state === 'active' && !camp.isDivineAnchor) {
        if (ensureCampTotem(world, camp)) mutated = true;
        if (ensureCampCage(world, camp)) mutated = true;
      }
    }
  }

  return mutated;
}

export function getAliveCampGoblins(world: WorldState, campId: string): Agent[] {
  return world.agents.filter(
    (a) => a.alive && a.species === 'goblin' && a.goblinCampId === campId
  );
}

export function getCampTents(world: WorldState, campId: string): Structure[] {
  return world.structures.filter(
    (s) => s.kind === 'goblin_tent' && s.villageId === campId
  );
}

/**
 * Seleciona a vila elegível mais próxima para uma raid goblin, protegendo vilas jovens
 * (< 8 habitantes vivos ou fundadas há menos de 10 dias no ano corrente).
 */
export function selectEligibleGoblinRaidVillage(
  world: WorldState,
  camp: GoblinCamp
): WorldState['villages'][number] | null {
  if (!world.villages || world.villages.length === 0) return null;
  if (!world.discoveries.shelter || !world.discoveries.tools) return null;
  if (world.time.totalDays < GOBLIN_RAID_MIN_DAY) return null;

  let bestVillage: WorldState['villages'][number] | null = null;
  let bestDist = Infinity;

  for (const village of world.villages) {
    // Proteção a vilas jovens: vilas secundárias recém-fundadas (< 10 dias ou < 8 hab.) não sofrem raids
    const isInitialVillage =
      village.id === world.villages[0]?.id ||
      (typeof village.foundedDay === 'number' && village.foundedDay <= 1);
    const dayOfYear = world.time.seasonIndex * 7 + world.time.dayOfSeason;
    const daysSinceFounded =
      typeof village.foundedDay === 'number'
        ? world.time.totalDays - village.foundedDay
        : typeof village.foundedYear === 'number' && world.time.year === village.foundedYear
          ? dayOfYear
          : 999;
    if (!isInitialVillage && daysSinceFounded < 10) {
      continue;
    }

    const aliveHumans = world.agents.filter(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        !a.isUnsettled &&
        a.villageId !== '' &&
        a.villageId === village.id
    );
    const minPop = isInitialVillage
      ? GOBLIN_RAID_MIN_HUMAN_POP
      : Math.max(GOBLIN_RAID_MIN_HUMAN_POP, 8);
    if (aliveHumans.length < minPop) continue;

    const completedHouses = world.structures.filter(
      (s) => s.villageId === village.id && s.kind === 'house' && s.complete
    ).length;
    if (completedHouses < GOBLIN_RAID_MIN_HOUSES) continue;

    const dist = Math.hypot(village.centerX - camp.centerX, village.centerY - camp.centerY);
    if (dist < bestDist) {
      bestDist = dist;
      bestVillage = village;
    }
  }

  return bestVillage;
}

export function canTriggerGoblinRaid(world: WorldState, camp: GoblinCamp): boolean {
  if (camp.state !== 'active') return false;
  if (world.activeGoblinRaid) return false;

  const targetVillage = selectEligibleGoblinRaidVillage(world, camp);
  if (!targetVillage) return false;

  const lastGlobalRaid = world.lastGoblinRaidDay ?? 0;
  if (lastGlobalRaid > 0 && world.time.totalDays - lastGlobalRaid < GOBLIN_RAID_MIN_COOLDOWN_DAYS) {
    return false;
  }
  if (
    camp.lastRaidDay > camp.foundedDay &&
    world.time.totalDays - camp.lastRaidDay < GOBLIN_RAID_MIN_COOLDOWN_DAYS
  ) {
    return false;
  }

  const readyCombatants = getAliveCampGoblins(world, camp.id).filter(
    (g) => g.needs.health >= 65 && g.goblinRaidState !== 'retreating'
  );
  return readyCombatants.length >= 3;
}

function findGoblinRaidTargetPoint(
  world: WorldState,
  camp: GoblinCamp,
  village: WorldState['villages'][number]
): { x: number; y: number } {
  const defaultVid = world.villages[0]?.id;
  // Prioridade 1: trabalhadores ou errantes da vila alvo expostos fora do miolo central
  let bestHuman: Agent | null = null;
  let bestHumanDist = Infinity;
  for (const h of world.agents) {
    if (
      !h.alive ||
      h.species !== 'human' ||
      h.isUnsettled ||
      h.villageId === '' ||
      (h.villageId || defaultVid) !== village.id ||
      h.isInsideHouse ||
      h.captiveInStructureId ||
      h.unconscious ||
      h.lifeStage === 'child' ||
      h.lifeStage === 'youth'
    ) {
      continue;
    }
    const distFromVillage = Math.hypot(h.x - village.centerX, h.y - village.centerY);
    if (distFromVillage < 150) continue;
    const dCamp = Math.hypot(h.x - camp.centerX, h.y - camp.centerY);
    if (dCamp < bestHumanDist) {
      bestHumanDist = dCamp;
      bestHuman = h;
    }
  }
  if (bestHuman) {
    return { x: bestHuman.x, y: bestHuman.y };
  }

  // Prioridade 2: Distrito Agrícola ou estruturas periféricas da vila alvo
  let bestSpot: { x: number; y: number } | null = null;
  let bestSpotDist = Infinity;
  for (const fp of world.farmPlots ?? []) {
    if (fp.villageId && fp.villageId !== village.id) continue;
    const distFromVillage = Math.hypot(fp.x - village.centerX, fp.y - village.centerY);
    if (distFromVillage < 110 || distFromVillage > 720) continue;
    const dCamp = Math.hypot(fp.x - camp.centerX, fp.y - camp.centerY);
    if (dCamp < bestSpotDist) {
      bestSpotDist = dCamp;
      bestSpot = { x: fp.x, y: fp.y };
    }
  }
  for (const st of world.structures) {
    if (!st.complete) continue;
    if ((st.villageId || defaultVid) !== village.id) continue;
    if (
      st.kind !== 'market_stall' &&
      st.kind !== 'house' &&
      st.kind !== 'watchtower_wood' &&
      st.kind !== 'outpost_shelter'
    ) {
      continue;
    }
    const distFromVillage = Math.hypot(st.x - village.centerX, st.y - village.centerY);
    if (distFromVillage < 150) continue;
    const dCamp = Math.hypot(st.x - camp.centerX, st.y - camp.centerY);
    if (dCamp < bestSpotDist) {
      bestSpotDist = dCamp;
      bestSpot = { x: st.x, y: st.y };
    }
  }

  return bestSpot ?? { x: village.centerX, y: village.centerY };
}

export function startGoblinRaid(
  world: WorldState,
  camp: GoblinCamp,
  rng: () => number,
  emitEvent?: GoblinEventEmitter,
  options?: { force?: boolean }
): GoblinRaidState | null {
  if (camp.state !== 'active' || world.activeGoblinRaid) return null;
  if (!world.villages || world.villages.length === 0) return null;

  const eligibleVillage = selectEligibleGoblinRaidVillage(world, camp);
  const village = options?.force
    ? eligibleVillage ??
      [...world.villages].sort(
        (a, b) =>
          Math.hypot(a.centerX - camp.centerX, a.centerY - camp.centerY) -
          Math.hypot(b.centerX - camp.centerX, b.centerY - camp.centerY)
      )[0]
    : eligibleVillage;
  if (!village) return null;

  // Reforço defensivo dos portões automáticos dentro de startGoblinRaid quando !options?.force
  if (!options?.force) {
    if (world.time.totalDays < GOBLIN_RAID_MIN_DAY) return null;
    if (!world.discoveries.shelter || !world.discoveries.tools) return null;
    const isInitialVillage =
      village.id === world.villages[0]?.id ||
      (typeof village.foundedDay === 'number' && village.foundedDay <= 1);
    const minPop = isInitialVillage
      ? GOBLIN_RAID_MIN_HUMAN_POP
      : Math.max(GOBLIN_RAID_MIN_HUMAN_POP, 8);
    const aliveInVillage = world.agents.filter(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        !a.isUnsettled &&
        a.villageId !== '' &&
        a.villageId === village.id
    ).length;
    if (aliveInVillage < minPop) return null;
    const completedHouses = world.structures.filter(
      (s) => s.villageId === village.id && s.kind === 'house' && s.complete
    ).length;
    if (completedHouses < GOBLIN_RAID_MIN_HOUSES) return null;
  }

  const aliveHumanAdults = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      !a.isUnsettled &&
      a.villageId !== '' &&
      a.villageId === village.id &&
      a.lifeStage !== 'child' &&
      a.lifeStage !== 'youth'
  ).length;
  const candidates = getAliveCampGoblins(world, camp.id).filter(
    (g) => g.lifeStage !== 'child' && g.needs.health >= 60 && !isNemesisHidden(g, world)
  );
  if (candidates.length < 2) return null;

  const targetSize = Math.min(7, candidates.length, Math.max(3, Math.floor(aliveHumanAdults / 2)));

  const rolePriority: Record<GoblinRole, number> = {
    hobgoblin: 6,
    warrior: 5,
    archer: 4,
    shaman: 4,
    scavenger: 2,
    tent_builder: 1,
  };
  // v0.41.1: Combatentes reais (warrior/archer/shaman/hobgoblin) têm prioridade estrita
  // sobre civis (scavenger/tent_builder), mesmo quando civis possuem nível mais alto.
  candidates.sort((a, b) => {
    const aComb = isGoblinCombatantRole(a.goblinRole) ? 1 : 0;
    const bComb = isGoblinCombatantRole(b.goblinRole) ? 1 : 0;
    if (aComb !== bComb) return bComb - aComb;
    const pa = rolePriority[a.goblinRole ?? 'scavenger'] + (a.level - 1) * 0.6;
    const pb = rolePriority[b.goblinRole ?? 'scavenger'] + (b.level - 1) * 0.6;
    return pb - pa;
  });

  // Garante diversidade de classes de combate (Hobgoblin + Guerreiro + Arqueiro + Xamã)
  // e preenche o restante com todos os combatentes saudáveis antes de recorrer a civis.
  const picked: Agent[] = [];
  const wantedOrder: GoblinRole[] = ['hobgoblin', 'warrior', 'archer', 'shaman'];
  for (const wanted of wantedOrder) {
    if (picked.length >= targetSize) break;
    const found = candidates.find((c) => c.goblinRole === wanted && !picked.includes(c));
    if (found) picked.push(found);
  }
  for (const cand of candidates) {
    if (picked.length >= targetSize) break;
    if (!picked.includes(cand)) picked.push(cand);
  }

  if (picked.length < 2) return null;

  const raid: GoblinRaidState = {
    id: `raid_${world.nextId++}`,
    campId: camp.id,
    targetVillageId: village.id,
    phase: 'marching',
    raiderIds: picked.map((g) => g.id),
    initialRaiderCount: picked.length,
    startedDay: world.time.totalDays,
    lootStolen: 0,
    alertedVillage: false,
  };

  const raidFocus = findGoblinRaidTargetPoint(world, camp, village);

  for (const raider of picked) {
    raider.isInsideHouse = false;
    raider.goblinRaidState = 'raiding';
    raider.action = 'raiding';
    raider.actionLabel = 'Invadindo a aldeia';
    raider.actionTimer = 0;
    raider.targetId = null;
    raider.targetPos = { x: raidFocus.x, y: raidFocus.y };
    raider.heldItem = getGoblinHeldItem(raider);
    raider.thought = `Marchando para saquear ${village.name}!`;
    addDiaryEntry(
      raider,
      world.time,
      `Partiu em bando de saque do ${camp.name} rumo a ${village.name}.`,
      'milestone'
    );
    notifyProtagonistEvent(
      world,
      raider,
      'milestone',
      `${raider.name} marchou com o bando de saque do ${camp.name}!`
    );
  }

  world.activeGoblinRaid = raid;
  camp.lastRaidDay = world.time.totalDays;
  world.lastGoblinRaidDay = world.time.totalDays;

  if (rng() < 0.0) {
    // keep rng param used
  }
  emitEvent?.(
    'raid',
    `Um bando de ${picked.length} goblins deixou o ${camp.name} rumo a ${village.name}!`,
    { agentId: picked[0].id, x: picked[0].x, y: picked[0].y }
  );

  return raid;
}

export function resolveAgentVsAgentAttack(
  attacker: Agent,
  defender: Agent,
  world: WorldState,
  rng: () => number,
  options?: {
    isMagic?: boolean;
    isRanged?: boolean;
    implicitDagger?: boolean;
    isCivilianTool?: boolean;
    isDuel?: boolean;
    sameFactionOnly?: boolean;
    extraAttackBonus?: number;
    extraDamageBonus?: number;
    isLeadershipDuel?: boolean;
    isDivineKill?: boolean;
    onHumanDamaged?: (victim: Agent, attacker: Agent) => void;
    onHumanKilled?: (victim: Agent, attacker: Agent) => void;
  },
  emitEvent?: GoblinEventEmitter
): { hit: boolean; damage: number; died: boolean } {
  const implicitDagger = Boolean(options?.implicitDagger);
  const isMagic = implicitDagger ? false : Boolean(options?.isMagic);
  const isRanged = implicitDagger ? false : Boolean(options?.isRanged);
  const isCivilianTool = Boolean(options?.isCivilianTool);
  const isDuel = Boolean(options?.isDuel);
  const sameFactionOnly = options?.sameFactionOnly ?? true;
  const extraAttackBonus = options?.extraAttackBonus ?? 0;
  const extraDamageBonus = options?.extraDamageBonus ?? 0;
  if (defender.species === 'goblin') {
    goblinDevourChannelMap.delete(defender);
  }
  if (attacker.species === 'goblin') {
    dropGoblinCarriedCarcass(attacker, world);
  }

  const sunbladeEquipped = implicitDagger ? false : isAgentHoldingSunblade(attacker);
  const weaponTier = attacker.equipment?.weaponTier ?? 'wood';
  const weaponDie = implicitDagger
    ? 4
    : isMagic
      ? 6
      : sunbladeEquipped
        ? 10
        : isCivilianTool
          ? 4
          : weaponTier === 'iron'
            ? 8
            : weaponTier === 'stone'
              ? 6
              : 4;
  const statMod = isMagic
    ? getStatModifier(attacker.stats.ast)
    : isRanged || implicitDagger
      ? getStatModifier(attacker.stats.agi)
      : getStatModifier(attacker.stats.vig);

  const ritualBonus =
    attacker.species === 'goblin' && (attacker.goblinRitualBuffUntilDay ?? -1) >= world.time.totalDays
      ? 1
      : 0;
  // Aura de liderança do Hobgoblin Chefe de Guerra (+1 ataque e dano para aliados próximos <= 180px)
  const hobgoblinAuraBonus =
    attacker.species === 'goblin' &&
    world.agents.some(
      (other) =>
        other.alive &&
        other.species === 'goblin' &&
        other.goblinRole === 'hobgoblin' &&
        other.goblinCampId === attacker.goblinCampId &&
        Math.hypot(other.x - attacker.x, other.y - attacker.y) <= 180
    )
      ? 1
      : 0;
  const isDarkCombat =
    world.time.dayPhase === 'Noite' &&
    !world.structures.some(
      (s) =>
        s.complete &&
        (s.kind === 'campfire' || s.kind === 'outpost_shelter' || s.kind === 'blacksmith_forge') &&
        Math.hypot(s.x - attacker.x, s.y - attacker.y) <= 260
    );
  const isHeroMetricsAttacker =
    (attacker.species === 'human' || attacker.species === 'bandit') &&
    !isCivilianTool &&
    !isMagic;
  const heroMetrics = isHeroMetricsAttacker
    ? resolveHeroAttackMetrics(attacker, {
        isDarkCombat,
        implicitDagger,
        weaponOverride: implicitDagger
          ? undefined
          : attacker.equipment?.weaponKind ??
            (isRanged ? (attacker.heldItem === 'crossbow' ? 'crossbow' : 'bow') : undefined),
      })
    : null;
  const banditLeaderBonus =
    attacker.species === 'bandit' && attacker.banditRole === 'leader' ? 1 : 0;
  const effectiveRanged = implicitDagger ? false : isRanged || Boolean(heroMetrics?.isRanged);
  const isBowAttack = implicitDagger
    ? false
    : heroMetrics
      ? heroMetrics.isBowAttack
      : effectiveRanged && attacker.equipment?.weaponKind === 'bow';
  const raceDarkAtk = heroMetrics ? 0 : getDarknessCombatAttackDelta(attacker, isDarkCombat);
  const raceBowAtk = heroMetrics ? 0 : isBowAttack ? getRaceBowAttackBonus(attacker) : 0;
  const raceWeaponDmg = heroMetrics
    ? 0
    : (isBowAttack ? getRaceBowDamageBonus(attacker) : 0) +
      getRaceMeleeDamageBonus(attacker, !effectiveRanged && !isMagic);

  const flankingAllies = isDuel
    ? 0
    : world.agents.filter((other) => {
        if (
          other.id === attacker.id ||
          other.id === defender.id ||
          !other.alive ||
          other.unconscious ||
          other.species !== attacker.species ||
          other.isInsideHouse ||
          other.captiveInStructureId ||
          other.inDungeonId
        ) {
          return false;
        }
        if (sameFactionOnly) {
          if (attacker.species === 'goblin') {
            if (attacker.goblinCampId && other.goblinCampId !== attacker.goblinCampId) {
              return false;
            }
          } else if (attacker.species === 'bandit') {
            if (attacker.banditCampId && other.banditCampId !== attacker.banditCampId) {
              return false;
            }
          } else {
            const sameVillage =
              other.villageId === attacker.villageId && Boolean(attacker.villageId);
            const alliedHuman =
              attacker.species === 'human' &&
              Boolean(other.villageId && attacker.villageId) &&
              Boolean(
                world.diplomacy &&
                  Object.values(world.diplomacy).some(
                    (rel) =>
                      rel.state === 'defensive_alliance' &&
                      ((rel.villageAId === other.villageId && rel.villageBId === attacker.villageId) ||
                        (rel.villageBId === other.villageId && rel.villageAId === attacker.villageId))
                  )
              );
            if (!sameVillage && !alliedHuman) return false;
          }
        }
        return Math.hypot(other.x - defender.x, other.y - defender.y) <= 95;
      }).length;
  const flankingAttackBonus = flankingAllies >= 1 ? 2 : 0;
  const attackBonus =
    (heroMetrics
      ? heroMetrics.attackBonus + heroMetrics.levelBonus
      : (isCivilianTool ? 1 : 2) +
        statMod +
        Math.floor((attacker.level - 1) / 2) +
        (attacker.mastery === 'Mestre' ? 2 : attacker.mastery === 'Experiente' ? 1 : 0)) +
    ritualBonus +
    hobgoblinAuraBonus +
    banditLeaderBonus +
    (heroMetrics ? 0 : raceDarkAtk + raceBowAtk) +
    flankingAttackBonus +
    extraAttackBonus;
  const willCastArcane =
    !implicitDagger &&
    attacker.species === 'human' &&
    attacker.guildClass === 'Mago' &&
    (attacker.classSkillCooldown ?? 0) <= 0;
  const isPointBlankShot =
    (effectiveRanged || isMagic || willCastArcane) &&
    isPointBlankHostileNearby(attacker, world, POINT_BLANK_RANGED_DIST, defender);
  const rawBaseAdvantage =
    (attacker.disadvantageTimer ?? 0) > 0
      ? ('disadvantage' as const)
      : flankingAllies >= 1
        ? ('advantage' as const)
        : ('normal' as const);
  const baseAdvantage = isPointBlankShot
    ? applyPointBlankDisadvantage(rawBaseAdvantage)
    : rawBaseAdvantage;

  const skill =
    attacker.species === 'human' && !implicitDagger
      ? prepareGuildClassSkillOnAttack({
          attacker,
          hasFlankingAlly: flankingAllies >= 1,
          isTargetUndead: false,
          baseAdvantage,
          rng,
          deferCooldown: true,
        })
      : null;

  const { armorBonus, shieldBonus } = getAgentEquipmentDefense(defender);
  const rawTargetAc = computeAgentArmorClass(defender);
  const isArcaneSkill = Boolean(skill && skill.arcaneMagicDamage > 0);
  // Regra D&D uniforme (v0.40.4): Raio Arcano usa Math.max(weaponArmorPiercing, 2) sem empilhar arma + magia
  const baseTargetAc = computeEffectiveTargetAc({
    rawTargetAc,
    weaponArmorPiercing: heroMetrics?.armorPiercing ?? 0,
    isArcaneBolt: isArcaneSkill,
    isMagic,
    targetArmorBonus: armorBonus,
    capPhysicalPiercingAtAc15: true,
  });
  const nemesisMods = getNemesisCombatModifiers(attacker, defender, world, {
    isRanged: effectiveRanged,
    isMagic: isMagic || isArcaneSkill,
    isHolySmite: skill?.skillUsed === 'Paladino',
    flankingAllies,
    hasHobgoblinAura: hobgoblinAuraBonus > 0,
    consumeMountedCharge: true,
  });
  const factionInit = getFactionPersonalityCombatInitiative(attacker, defender, world, {
    isRanged: effectiveRanged,
    isMagic: isMagic || isArcaneSkill,
  });
  const targetAc = clampNemesisTargetAc(baseTargetAc, nemesisMods.targetAcDelta);
  const effectiveAttackBonus =
    attackBonus + nemesisMods.attackBonusDelta + factionInit.attackBonusDelta;

  if (effectiveRanged || isMagic || isArcaneSkill || skill?.emitArrowShot) {
    triggerRangedShotMovePause(attacker, RANGED_SHOT_MOVE_PAUSE_SEC);
  }

  if (isMagic || skill?.emitMagicBolt) {
    pushVisualEffectCue(world, {
      kind: 'magic_bolt',
      x: attacker.x,
      y: attacker.y - 24,
      toX: defender.x,
      toY: defender.y - 22,
      color: isArcaneSkill ? '#A855F7' : '#4ADE80',
    });
  } else if (effectiveRanged || skill?.emitArrowShot) {
    pushVisualEffectCue(world, {
      kind: 'arrow_shot',
      x: attacker.x,
      y: attacker.y - 22,
      toX: defender.x,
      toY: defender.y - 22,
      color: skill?.emitArrowShot
        ? '#FBBF24'
        : attacker.species === 'goblin'
          ? '#5C7A42'
          : '#7C5430',
    });
  }

  const res = resolveAttackRoll(
    {
      attackBonus: effectiveAttackBonus,
      damageDie: heroMetrics ? heroMetrics.baseDie : weaponDie,
      damageBonus:
        (heroMetrics
          ? heroMetrics.damageBonus
          : (isCivilianTool ? Math.max(0, statMod - 1) : Math.max(0, statMod)) +
            (sunbladeEquipped ? 2 : 0) +
            raceWeaponDmg) +
        hobgoblinAuraBonus +
        banditLeaderBonus +
        nemesisMods.damageBonusDelta +
        factionInit.damageBonusDelta,
      targetAc,
      targetArmorAndShield: armorBonus + shieldBonus,
      targetAgiMod: getStatModifier(defender.stats.agi),
      advantage: skill ? skill.effectiveAdvantage : baseAdvantage,
      critMinRoll: heroMetrics ? heroMetrics.critMinRoll : 20,
    },
    rng
  );
  if ((attacker.species === 'human' || attacker.species === 'bandit') && !isCivilianTool && !implicitDagger) {
    wearEquipmentDurability(attacker, 'weapon', 1, world);
  }

  const landed = res.outcome === 'hit' || res.outcome === 'crit';
  let totalDamage = landed ? res.damage : 0;
  if (landed && skill) {
    totalDamage += skill.physicalBonusDamage;
    if (skill.arcaneMagicDamage > 0) {
      totalDamage += skill.arcaneMagicDamage;
    }
  }

  if (totalDamage <= 0) {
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
    if (!attacker.inDungeonId && !defender.inDungeonId && (res.outcome === 'block' || res.outcome === 'dodge')) {
      pushSurfaceCombatVfxCue(world, {
        kind: res.outcome === 'block' ? 'block_parry' : 'dodge_ghost',
        x: attacker.x,
        y: attacker.y,
        targetX: defender.x,
        targetY: defender.y,
        facing: defender.facing,
        targetEntityId: defender.id,
      });
    }
    return { hit: false, damage: 0, died: false };
  }

  if (defender.species === 'goblin') {
    dropGoblinCarriedCarcass(defender, world);
    goblinExtendedHuntMap.delete(defender);
  }

  if (!attacker.inDungeonId && !defender.inDungeonId) {
    const isSpellStrike = isMagic || Boolean(skill?.emitMagicBolt) || isArcaneSkill;
    const weaponKind = implicitDagger ? 'dagger' : heroMetrics?.weapon ?? attacker.equipment?.weaponKind;
    const skillVfx = skill ? resolveGuildSkillSurfaceVfx(skill.skillUsed) : null;
    pushSurfaceCombatVfxCue(world, {
      kind: skillVfx ? skillVfx.kind : resolveWeaponVfxKind(weaponKind, effectiveRanged, isSpellStrike),
      x: attacker.x,
      y: attacker.y,
      targetX: defender.x,
      targetY: defender.y,
      facing: defender.x >= attacker.x ? 1 : -1,
      isCrit: res.outcome === 'crit',
      element: skillVfx?.element ?? (isSpellStrike ? (isArcaneSkill ? 'arcane' : 'poison') : undefined),
      color: skillVfx?.color,
      targetEntityId: defender.id,
      skillLabel: skillVfx?.label,
    });
  }

  if (skill && skill.applyTargetDisadvantageSec > 0) {
    defender.disadvantageTimer = Math.max(
      defender.disadvantageTimer ?? 0,
      skill.applyTargetDisadvantageSec
    );
  }
  if (skill && skill.paladinSelfHeal > 0 && attacker.hp < attacker.maxHp) {
    const palHeal = applyAgentHpDelta(attacker, skill.paladinSelfHeal);
    if (palHeal > 0) {
      pushCombatTextCue(world, {
        x: attacker.x,
        y: attacker.y - 38,
        text: `+${Math.round(palHeal)}`,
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
  if (skill && skill.cooldownSec > 0) {
    attacker.classSkillCooldown = skill.cooldownSec;
  }
  if (
    !isMagic &&
    attacker.equipment?.specialItem?.effect === 'fire_damage' &&
    isEquipmentSlotIntact(attacker, 'weapon')
  ) {
    totalDamage += 2;
  }
  if (attacker.species === 'goblin' && attacker.lifeStage === 'child') {
    totalDamage = Math.max(1, Math.round(totalDamage * 0.6));
  }
  if (extraDamageBonus !== 0) {
    totalDamage = Math.max(1, totalDamage + extraDamageBonus);
  }

  const isDefenderSettled = Boolean(!defender.isUnsettled && defender.villageId !== '');
  const defenderVillageId = isDefenderSettled ? defender.villageId || world.villages[0]?.id : '';
  const aliveHumansInVillage = isDefenderSettled
    ? world.agents.filter(
        (a) =>
          a.alive &&
          a.species === 'human' &&
          !a.isUnsettled &&
          a.villageId !== '' &&
          (a.villageId || world.villages[0]?.id) === defenderVillageId
      ).length
    : 0;
  const aliveAdultHumans = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      !a.isUnsettled &&
      a.villageId !== '' &&
      (a.lifeStage === 'adult' || a.lifeStage === 'elder')
  ).length;
  const rules = getWorldRules(world);
  const lowPopProtected =
    isDefenderSettled &&
    rules.earlyDeathProtection &&
    defender.species === 'human' &&
    aliveHumansInVillage <= LOW_POP_PROTECTION_MAX_ALIVE;

  const tryCaptureDefenderInGoblinCage = (): boolean => {
    if (
      !rules.captivityEnabled ||
      !rules.goblinsEnabled ||
      lowPopProtected ||
      attacker.species !== 'goblin' ||
      defender.species !== 'human' ||
      defender.captiveInStructureId ||
      defender.isInsideHouse
    ) {
      return false;
    }
    const isRaidAttack = attacker.action === 'raiding' || attacker.goblinRaidState === 'raiding';
    const nearestVillageDist =
      world.villages.length > 0 ? getNearestVillageDistance(world, defender.x, defender.y) : Infinity;
    const isPeripheral =
      !isPointInAnyVillageChunk(world, defender.x, defender.y, 40) &&
      nearestVillageDist > GOBLIN_OPPORTUNISTIC_CAPTURE_MIN_VILLAGE_DIST;
    if (!isRaidAttack && !isPeripheral) return false;

    const isChildOrYouth = defender.lifeStage === 'child' || defender.lifeStage === 'youth';
    const defenderCompletedHouses = isDefenderSettled
      ? world.structures.filter(
          (s) =>
            s.kind === 'house' &&
            s.complete &&
            (s.villageId ?? world.villages[0]?.id) === defenderVillageId
        ).length
      : 0;
    const isVillageYoungForRaids =
      isDefenderSettled &&
      (world.time.totalDays < GOBLIN_RAID_MIN_DAY ||
        aliveHumansInVillage < GOBLIN_RAID_MIN_HUMAN_POP ||
        defenderCompletedHouses < GOBLIN_RAID_MIN_HOUSES);
    const attackerCamp = attacker.goblinCampId
      ? (world.goblinCamps ?? []).find((c) => c.id === attacker.goblinCampId && c.state === 'active') ?? null
      : null;
    const isNearAttackerCamp = Boolean(
      attackerCamp && Math.hypot(defender.x - attackerCamp.centerX, defender.y - attackerCamp.centerY) <= 360
    );

    const eligibleTarget = isRaidAttack
      ? isChildOrYouth
        ? world.time.totalDays > 7 && aliveAdultHumans > 5
        : true
      : !isChildOrYouth &&
        defender.lifeStage === 'adult' &&
        (!isVillageYoungForRaids || (defender.gender === 'female' && isNearAttackerCamp));
    if (!eligibleTarget) return false;

    const emptyCage = world.structures.find(
      (s) =>
        s.kind === 'goblin_cage' &&
        s.villageId === attacker.goblinCampId &&
        !s.captiveAgentId
    );
    if (!emptyCage) return false;

    defender.unconscious = false;
    defender.deathSaves = undefined;
    defender.downedByLabel = undefined;
    defender.downedByAgentId = null;
    defender.vendettaMission = undefined;
    defender.diplomaticMission = undefined;
    if (defender.partyId) {
      detachAgentFromParty(world, defender, {
        notifyLossReason: 'captura em jaula goblin',
        emitEvent,
      });
    }
    defender.hp = Math.max(2, Math.round(defender.maxHp * 0.25));
    defender.needs.health = Math.round((defender.hp / Math.max(1, defender.maxHp)) * 100);
    defender.action = 'captive';
    defender.actionLabel = 'Cativa em Jaula Goblin';
    defender.captiveInStructureId = emptyCage.id;
    defender.x = emptyCage.x;
    defender.y = emptyCage.y + 8;
    defender.vx = 0;
    defender.vy = 0;
    defender.targetPos = null;
    defender.targetId = null;
    defender.speech = {
      text: 'Socorro!',
      timer: 3.6,
      priority: 10,
    };
    emptyCage.captiveAgentId = defender.id;
    emptyCage.captiveSinceDay = world.time.totalDays;

    // Dispara imediatamente um contrato urgente de resgate na Guilda se ainda não existir
    if (!Array.isArray(world.guildQuests)) {
      world.guildQuests = [];
    }
    const hasExistingRescue = world.guildQuests.some(
      (q) =>
        q.kind === 'rescue_captive' &&
        q.targetId === emptyCage.id &&
        (q.status === 'open' || q.status === 'active') &&
        (!q.captiveAgentId || q.captiveAgentId === defender.id)
    );
    if (!hasExistingRescue) {
      const urgentQuest: GuildQuest = {
        id: `quest_${world.nextId++}`,
        kind: 'rescue_captive',
        title: `Resgatar ${defender.name}`,
        villageId: defenderVillageId,
        dangerTier: 2,
        targetX: emptyCage.x,
        targetY: emptyCage.y,
        targetId: emptyCage.id,
        captiveAgentId: defender.id,
        rewardCoins: 24,
        rewardXp: 45,
        createdDay: world.time.totalDays,
        expiresDay: world.time.totalDays + 5,
        status: 'open',
        source: 'board',
      };
      world.guildQuests.unshift(urgentQuest);
      const guild =
        world.structures.find(
          (s) =>
            s.kind === 'adventurer_guild' &&
            s.complete &&
            (s.villageId ?? world.villages[0]?.id) === defenderVillageId
        ) ?? world.structures.find((s) => s.kind === 'adventurer_guild' && s.complete);
      emitEvent?.('guild', `Mural da Guilda: contrato urgente "${urgentQuest.title}"!`, {
        structureId: guild?.id ?? emptyCage.id,
        x: emptyCage.x,
        y: emptyCage.y,
      });
    }

    addDiaryEntry(
      defender,
      world.time,
      `Foi capturado(a) por ${attacker.name} e trancado(a) numa jaula goblin.`,
      'loss'
    );
    notifyProtagonistEvent(world, defender, 'danger', `${defender.name} foi capturado(a) pelos goblins!`);
    emitEvent?.(
      'raid',
      `${defender.name} foi capturado(a) por ${attacker.name} e aprisionado(a) em ${emptyCage.name}!`,
      { agentId: defender.id, structureId: emptyCage.id, x: emptyCage.x, y: emptyCage.y }
    );
    return true;
  };

  const defenderDr = getAgentDamageReduction(defender) + nemesisMods.flatDamageReductionBonus;
  totalDamage = Math.max(1, totalDamage + nemesisMods.extraIncomingDamage - defenderDr);

  if (defender.unconscious) {
    if (tryCaptureDefenderInGoblinCage()) {
      defender.lastAttackerId = attacker.id;
      return { hit: true, damage: totalDamage, died: false };
    }
    if (lowPopProtected || isDuel) {
      return { hit: true, damage: totalDamage, died: false };
    }
    defender.lastAttackerId = attacker.id;
    const killedWhileDown = applyHitToUnconsciousAgent(defender, res.outcome === 'crit', world);
    if (killedWhileDown) {
      defender.alive = false;
      defender.unconscious = false;
      defender.isInsideHouse = false;
      defender.vx = 0;
      defender.vy = 0;
      defender.speech = null;
      handleAgentLoss(defender, world, emitEvent ? (t, m, tgt, _crest, opts) => emitEvent(t, m, tgt, opts) : undefined, { deathCause: 'downed', rng });
      if (defender.species === 'human') {
        options?.onHumanKilled?.(defender, attacker);
      }
      emitEvent?.(
        'death',
        `${defender.name} sucumbiu aos ferimentos após enfrentar ${defender.downedByLabel ?? attacker.name}.`,
        { agentId: attacker.id, x: defender.x, y: defender.y }
      );
    }
    return { hit: true, damage: totalDamage, died: killedWhileDown };
  }

  wearEquipmentDurability(defender, 'armor', 1, world);
  if (defender.equipment?.hasShield) {
    wearEquipmentDurability(defender, 'shield', 1, world);
  }

  const minFloor = lowPopProtected
    ? Math.max(1, Math.ceil((defender.maxHp * LOW_POP_SAFE_HP_FLOOR_PCT) / 100))
    : 0;

  applyAgentHpDelta(defender, -totalDamage, minFloor);
  if (totalDamage > 0) {
    defender.lastAttackerId = attacker.id;
    cancelSquadRallyOnDamage(world, defender.id);
    // v0.41.0: Marca dano real da Guilda em contratos de caça a Agente/Nêmesis (sem WeakMap)
    if (
      attacker.species === 'human' &&
      (defender.species === 'goblin' || defender.species === 'bandit') &&
      Array.isArray(world.guildQuests)
    ) {
      for (const q of world.guildQuests) {
        if (
          q.kind === 'hunt' &&
          q.targetEntityKind === 'agent' &&
          q.targetId === defender.id &&
          q.status === 'active'
        ) {
          const sameParty =
            Boolean(attacker.partyId && q.assignedPartyId && attacker.partyId === q.assignedPartyId);
          const sameVillage =
            !q.assignedPartyId &&
            Boolean(attacker.villageId && q.villageId && attacker.villageId === q.villageId);
          if (sameParty || sameVillage) {
            q.hasDealtDamageToTarget = true;
          }
        }
      }
    }
    // v0.41.0: Sobreviver a combate contra grupo da Guilda causando dano gera feito Nêmesis (1x/dia)
    if (
      (attacker.species === 'goblin' || attacker.species === 'bandit') &&
      defender.species === 'human' &&
      Boolean(defender.partyId) &&
      !isDuel
    ) {
      const alreadyRecordedToday = attacker.nemesis?.deeds.some(
        (d) => d.day === world.time.totalDays && d.text.includes('Guilda')
      );
      if (!alreadyRecordedToday) {
        recordNemesisDeed(
          world,
          attacker,
          'guild_survived',
          `Resistiu a uma incursão da Guilda contra ${defender.name}`,
          rng,
          (type, msg, target) => emitEvent?.(type, msg, target),
          { isGuildEncounter: true }
        );
      }
    }
  }

  pushCombatTextCue(world, {
    x: defender.x,
    y: defender.y - 34,
    text: res.outcome === 'crit' ? `-${totalDamage}!` : `-${totalDamage}`,
    outcome: res.outcome,
    targetAgentId: defender.id,
  });

  if (
    attacker.equipment?.specialItem?.effect === 'lifesteal' &&
    isEquipmentSlotIntact(attacker, 'weapon') &&
    attacker.hp < attacker.maxHp
  ) {
    applyAgentHpDelta(attacker, 2);
  }
  if (
    !effectiveRanged &&
    !isMagic &&
    defender.equipment?.specialItem?.effect === 'thorns' &&
    defender.equipment.hasShield &&
    isEquipmentSlotIntact(defender, 'shield')
  ) {
    const reflected = rollDie(2, rng);
    applyAgentHpDelta(attacker, -reflected, 1);
  }

  if (!lowPopProtected && defender.hp <= 0) {
    tryTriggerRelentlessEndurance(defender, world, lowPopProtected);
  }

  // v0.41.5: Desmontagem automática por HP <= 25%, crítico pesado ou inconsciência (montaria foge sem cadáver)
  if (defender.species === 'goblin' || defender.species === 'bandit') {
    const isHeavyCrit =
      res.outcome === 'crit' &&
      totalDamage >= Math.max(6, Math.round(defender.maxHp * 0.22));
    checkAndTriggerMountDismount(defender, world, {
      isHeavyCrit,
      force: Boolean(defender.unconscious),
    });
  }

  // Captura na Jaula Tribal exige alvo inconsciente (não captura defensor ainda de pé com <= 15% HP)
  if (defender.unconscious && tryCaptureDefenderInGoblinCage()) {
    return { hit: true, damage: totalDamage, died: false };
  }

  let died = !lowPopProtected && defender.hp <= 0;
  if (died && defender.species === 'human') {
    enterUnconsciousState(defender, world, attacker.name, undefined, attacker.id);
    if (tryCaptureDefenderInGoblinCage()) {
      return { hit: true, damage: totalDamage, died: false };
    }
    died = false;
  }

  if (died) {
    // v0.41.0: Cheated Death intercepta ANTES de alive=false, XP, loot, contrato e sucessão
    if (defender.species === 'goblin' || defender.species === 'bandit') {
      const cheated = tryTriggerNemesisCheatedDeath(defender, world, rng, {
        isLeadershipDuel: options?.isLeadershipDuel,
        isDivineKill: options?.isDivineKill,
        emitEvent: (type, msg, target, opts) => emitEvent?.(type, msg, target, opts),
      });
      if (cheated) {
        return { hit: true, damage: totalDamage, died: false };
      }
      // Montaria foge imediatamente na morte (zero cadáver de montaria em corpseManager)
      checkAndTriggerMountDismount(defender, world, { force: true });
    }

    defender.alive = false;
    defender.hp = 0;
    defender.needs.health = 0;
    defender.isInsideHouse = false;
    defender.vx = 0;
    defender.vy = 0;
    defender.speech = null;

    const xpReward =
      defender.species === 'goblin'
        ? defender.goblinRole === 'hobgoblin'
          ? 65
          : defender.goblinRole === 'shaman'
            ? 38
            : defender.goblinRole === 'warrior' || defender.goblinRole === 'archer'
              ? 30
              : 22
        : 32;
    grantCharacterXp(attacker, xpReward, world, emitEvent);

    if (defender.species === 'goblin' && attacker.species === 'human') {
      const lootCoins =
        defender.goblinRole === 'hobgoblin'
          ? 14 + Math.floor(rng() * 10)
          : 5 + Math.floor(rng() * 6);
      attacker.coins = (attacker.coins ?? 0) + lootCoins;
      recordCoinDelta('loot_and_dungeons', lootCoins);
      addDungeonLootToBag(attacker, defender.goblinRole === 'hobgoblin' ? 2 : 1);
      withBackstageCause(
        'goblins',
        'goblin_slain',
        {
          actorId: attacker.id,
          targetId: defender.id,
          villageId: attacker.villageId,
          campId: defender.goblinCampId ?? undefined,
          time: world.time,
          summary: `${attacker.name} derrotou ${defender.name}`,
          data: { role: defender.goblinRole, lootCoins },
        },
        () => {
          addDiaryEntry(
            attacker,
            world.time,
            `Derrotou ${defender.name} (${getGoblinRoleLabel(defender.goblinRole)}) em combate.`,
            'milestone'
          );
        }
      );
    } else if (defender.species === 'bandit' && attacker.species === 'human') {
      // Drop de bandidos derrotados por humanos (~15% Mapa Rasgado em loot_pouch)
      withBackstageCause(
        'bandits',
        'bandit_slain',
        {
          actorId: attacker.id,
          targetId: defender.id,
          villageId: attacker.villageId,
          campId: defender.banditCampId ?? undefined,
          time: world.time,
          summary: `${attacker.name} derrotou salteador ${defender.name}`,
          data: { role: defender.banditRole },
        },
        () => {
          handleBanditDefeatedByHuman(world, defender, rng, false, (t, msg, tgt) =>
            emitEvent?.(t, msg, tgt)
          );
          addDiaryEntry(
            attacker,
            world.time,
            `Derrotou o salteador ${defender.name} em combate.`,
            'milestone'
          );
        }
      );
    }

    // Registra queda do líder bandido para sucessão com cooldown de 2 dias
    if (
      defender.species === 'bandit' &&
      defender.banditRole === 'leader' &&
      defender.banditCampId
    ) {
      const fallenBanditCamp = world.banditCamps?.find((c) => c.id === defender.banditCampId);
      if (fallenBanditCamp) {
        fallenBanditCamp.lastLeaderDeathDay = world.time.totalDays;
      }
    }

    // Morte de um Hobgoblin Chefe de Guerra gera desordem/recuo temporário e registra dia para sucessão (cooldown 3 dias)
    // Um Hobgoblin ascendido por relíquia coexiste sem quebrar a sucessão do Chefe de Guerra do acampamento.
    if (
      defender.species === 'goblin' &&
      defender.goblinRole === 'hobgoblin' &&
      !defender.goblinRelicAscended &&
      defender.goblinCampId
    ) {
      const fallenCamp = world.goblinCamps?.find((c) => c.id === defender.goblinCampId);
      if (fallenCamp) {
        const clampedProgress = Math.max(0, Math.min(0.999999, world.time.dayProgress ?? 0));
        fallenCamp.lastHobgoblinDeathDay = world.time.totalDays;
        fallenCamp.lastHobgoblinDeathTime = world.time.totalDays + clampedProgress;
      }
      for (const ally of world.agents) {
        if (
          ally.alive &&
          ally.id !== defender.id &&
          ally.species === 'goblin' &&
          ally.goblinCampId === defender.goblinCampId
        ) {
          ally.goblinDisorderTimer = Math.max(ally.goblinDisorderTimer ?? 0, 18);
          ally.goblinRaidState = 'retreating';
          ally.action = 'retreating';
          ally.actionLabel = 'Em debandada';
          ally.speech = { text: 'O Chefe caiu! Fujam!', timer: 4, priority: 3 };
        }
      }
      emitEvent?.(
        'raid',
        `Com a queda do Hobgoblin Chefe de Guerra ${defender.name}, os goblins entraram em debandada!`,
        { agentId: defender.id, x: defender.x, y: defender.y }
      );
    }

    handleAgentLoss(defender, world, emitEvent ? (t, m, tgt, _crest, opts) => emitEvent(t, m, tgt, opts) : undefined, {
      deathCause: 'combat',
      killerAgent: attacker,
      rng,
    });
    if (defender.species === 'human') {
      options?.onHumanKilled?.(defender, attacker);
    }
    notifyProtagonistEvent(
      world,
      defender,
      'death',
      `${defender.name} tombou em combate contra ${attacker.name}.`
    );
    emitEvent?.(
      defender.species === 'goblin' ? 'raid' : 'death',
      `${defender.name} tombou em combate contra ${attacker.name}.`,
      { agentId: attacker.id, x: defender.x, y: defender.y }
    );
  }

  if (
    totalDamage > 0 &&
    !died &&
    defender.species === 'human' &&
    defender.alive &&
    !defender.unconscious &&
    !defender.captiveInStructureId
  ) {
    options?.onHumanDamaged?.(defender, attacker);
  }

  return { hit: true, damage: totalDamage, died };
}

function tryShamanHealAlly(
  shaman: Agent,
  world: WorldState,
  rng: () => number
): boolean {
  if (shaman.goblinRole !== 'shaman' || (shaman.combatCooldown ?? 0) > 0) return false;
  const allies = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'goblin' &&
      a.goblinCampId === shaman.goblinCampId &&
      a.id !== shaman.id &&
      !a.isInsideHouse &&
      a.needs.health < 75 &&
      Math.hypot(a.x - shaman.x, a.y - shaman.y) <= 185
  );
  if (allies.length === 0) return false;

  allies.sort((a, b) => a.needs.health - b.needs.health);
  const patient = allies[0];
  const healAmount = Math.max(4, Math.round(4 + getStatModifier(shaman.stats.ast) * 2 + rng() * 3));
  applyAgentHpDelta(patient, healAmount);
  shaman.combatCooldown = 2.6;
  shaman.facing = patient.x >= shaman.x ? 1 : -1;
  shaman.thought = `Canalizando cura xamânica em ${patient.name}!`;

  pushVisualEffectCue(world, {
    kind: 'heal_sparkle',
    x: patient.x,
    y: patient.y - 24,
    color: '#4ADE80',
  });
  pushSurfaceCombatVfxCue(world, {
    kind: 'heal_blessing',
    x: shaman.x,
    y: shaman.y,
    targetX: patient.x,
    targetY: patient.y,
    element: 'poison',
    color: '#4ADE80',
    targetEntityId: patient.id,
  });
  pushCombatTextCue(world, {
    x: patient.x,
    y: patient.y - 34,
    text: `+${healAmount}`,
    outcome: 'heal',
    targetAgentId: patient.id,
  });
  world.pendingSounds.push('heal');
  return true;
}

function moveGoblinToward(
  goblin: Agent,
  tx: number,
  ty: number,
  speed: number,
  dt: number,
  world: WorldState
): number {
  return moveEntityTowardWithBridge(
    goblin,
    tx,
    ty,
    speed * getNemesisSpeedMultiplier(goblin),
    dt,
    world
  );
}

function findNearestCombatableHuman(
  goblin: Agent,
  world: WorldState,
  radius: number
): Agent | null {
  const isRaidAttack = goblin.action === 'raiding' || goblin.goblinRaidState === 'raiding';
  const aliveAdults = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      !a.isUnsettled &&
      a.villageId !== '' &&
      (a.lifeStage === 'adult' || a.lifeStage === 'elder')
  ).length;
  const canTargetExposedYouth =
    isRaidAttack && world.time.totalDays > 7 && aliveAdults > 5;

  let best: Agent | null = null;
  let bestDist = radius;
  for (const h of world.agents) {
    // Nunca ataca inconscientes, cativos nem moradores protegidos dentro de casa fechada;
    // crianças/jovens expostos fora de casa só entram como alvos durante raids após Dia 7 e > 5 adultos
    if (
      !h.alive ||
      h.unconscious ||
      h.captiveInStructureId ||
      h.inDungeonId ||
      h.species !== 'human' ||
      h.isInsideHouse
    ) {
      continue;
    }
    if ((h.lifeStage === 'child' || h.lifeStage === 'youth') && !canTargetExposedYouth) {
      continue;
    }
    const d = Math.hypot(h.x - goblin.x, h.y - goblin.y);
    if (d < bestDist) {
      bestDist = d;
      best = h;
    }
  }
  return best;
}

function stepGoblinRaid(
  world: WorldState,
  raid: GoblinRaidState,
  dt: number,
  rng: () => number,
  emitEvent?: GoblinEventEmitter,
  onHumanDamaged?: (victim: Agent, attacker: Agent) => void,
  onHumanKilled?: (victim: Agent, attacker: Agent) => void
): void {
  const camp = world.goblinCamps?.find((c) => c.id === raid.campId);
  const village = world.villages.find((v) => v.id === raid.targetVillageId) ?? world.villages[0];
  if (!camp || !village) {
    world.activeGoblinRaid = null;
    return;
  }

  const raiders = raid.raiderIds
    .map((id) => world.agents.find((a) => a.id === id))
    .filter((a): a is Agent => Boolean(a));
  const aliveRaiders = raiders.filter((r) => r.alive && !isNemesisHidden(r, world));

  const raidSquadId = `raid_${raid.campId}`;
  if (aliveRaiders.length === 0) {
    clearSquadRuntime(world, raidSquadId);
    world.activeGoblinRaid = null;
    world.lastGoblinRaidDay = world.time.totalDays;
    camp.lastRaidDay = world.time.totalDays;
    emitEvent?.(
      'raid',
      `A invasão goblin do ${camp.name} foi completamente rechaçada pelos defensores!`,
      { x: village.centerX, y: village.centerY }
    );
    return;
  }

  const campfire = world.structures.find(
    (s) => s.villageId === village.id && s.kind === 'campfire'
  );
  const lootX = campfire?.x ?? village.centerX;
  const lootY = campfire?.y ?? village.centerY;

  // Verifica condição de fuga coordenada (Rout): moral da doutrina goblin (~48% / >=50% baixas ou <35% HP), morte do Xamã/Hobgoblin ou saque concluído
  const incapacitatedOrLow = raiders.filter((r) => !r.alive || r.needs.health < 35).length;
  const shamanDied = raiders.some((r) => r.goblinRole === 'shaman' && !r.alive);
  const hobgoblinDied = raiders.some((r) => r.goblinRole === 'hobgoblin' && !r.alive);
  const nearDefenderOnApproach =
    !raid.alertedVillage &&
    aliveRaiders.some(
      (r) => findNearestCombatableHuman(r, world, SQUAD_IMMEDIATE_CANCEL_DIST) !== null
    );
  const raidSquadView = evaluateSquadRuntime({
    world,
    squadId: raidSquadId,
    doctrineId: 'goblin',
    members: aliveRaiders,
    initialCount: raid.initialRaiderCount,
    targetX: lootX,
    targetY: lootY,
    immediateCancel: raid.alertedVillage || nearDefenderOnApproach,
    skipRally: raid.alertedVillage || raid.phase !== 'marching',
    leaderDead: shamanDied || hobgoblinDied,
  });
  const shouldRout =
    Boolean(raidSquadView?.routing) ||
    incapacitatedOrLow >= Math.ceil(raid.initialRaiderCount * 0.5) ||
    shamanDied ||
    hobgoblinDied ||
    raid.lootStolen >= 4 ||
    world.time.totalDays - raid.startedDay >= 2;

  if (raid.phase !== 'retreating' && shouldRout) {
    raid.phase = 'retreating';
    for (const r of aliveRaiders) {
      r.goblinRaidState = 'retreating';
      r.action = 'retreating';
      r.actionLabel =
        raid.lootStolen > 0 ? 'Fugindo com saque' : 'Recuando para o acampamento';
      r.targetId = null;
      r.targetPos = { x: camp.centerX, y: camp.centerY };
      r.thought = shamanDied
        ? 'O xamã caiu! Recuando em grupo!'
        : hobgoblinDied
          ? 'O Chefe caiu! Recuando em debandada!'
          : raid.lootStolen > 0
            ? 'Recuando para o acampamento com o saque!'
            : 'Muitas baixas! Recuando em fuga!';
    }
    emitEvent?.(
      'raid',
      shamanDied
        ? `Com a queda do xamã, o bando goblin do ${camp.name} recuou em retirada coordenada!`
        : hobgoblinDied
          ? `Com a queda do Hobgoblin chefe, o bando goblin do ${camp.name} entrou em debandada!`
          : raid.lootStolen > 0
            ? `Os invasores goblins fugiram com ${raid.lootStolen} recursos saqueados da aldeia!`
            : `Sob pressão dos defensores, o bando goblin recuou em fuga para o ${camp.name}!`,
      { agentId: aliveRaiders[0].id, x: aliveRaiders[0].x, y: aliveRaiders[0].y }
    );
  }

  // Alerta de chegada ao Chunk Central / aldeia (nunca sobrescreve retirada/rout em andamento)
  if (
    !raid.alertedVillage &&
    raid.phase !== 'retreating' &&
    aliveRaiders.some((r) => Math.hypot(r.x - village.centerX, r.y - village.centerY) < 680)
  ) {
    raid.alertedVillage = true;
    raid.phase = 'skirmishing';
    withBackstageCause(
      'goblins',
      'goblin_raid_alert',
      {
        actorId: aliveRaiders[0].id,
        villageId: village.id,
        campId: camp.id,
        time: world.time,
        summary: `Incursão do ${camp.name} avançou sobre ${village.name}`,
      },
      () => {
        pushVillageHistory(
          village,
          `Ano ${world.time.year}: Incursão do ${camp.name} avançou sobre ${village.name}.`
        );
        emitEvent?.(
          'raid',
          `Alerta na aldeia! Invasores do ${camp.name} avançam sobre ${village.name}!`,
          { agentId: aliveRaiders[0].id, x: aliveRaiders[0].x, y: aliveRaiders[0].y }
        );
      }
    );
  }

  const slotScratch = { x: 0, y: 0 };
  let allReturned = raid.phase === 'retreating';

  for (const raider of aliveRaiders) {
    raider.heldItem = getGoblinHeldItem(raider);

    if (raid.phase === 'retreating') {
      raider.goblinRaidState = 'retreating';
      raider.action = 'retreating';
      raider.actionLabel =
        raid.lootStolen > 0 ? 'Fugindo com saque' : 'Recuando para o acampamento';
      const distHome = moveGoblinToward(raider, camp.centerX, camp.centerY, 72, dt, world);
      if (distHome > 155) {
        allReturned = false;
      }
      continue;
    }

    // v0.41.2: Override individual temporário em raider (nunca altera raid.phase nem sobrescreve retirada do grupo)
    const raiderWhisperOv = getActiveWhisperOverride(raider, world);
    if (raiderWhisperOv?.kind === 'repel') {
      const nearFoe = findNearestCombatableHuman(raider, world, 360);
      const awayX = nearFoe?.x ?? raiderWhisperOv.anchorX;
      const awayY = nearFoe?.y ?? raiderWhisperOv.anchorY;
      const step = computeSafeRepelStep(world, raider.x, raider.y, awayX, awayY, 64 * Math.min(0.25, dt), {
        waterMargin: 20,
      });
      raider.action = 'fleeing';
      raider.actionLabel = 'Afastando-se assustado';
      if (step) {
        raider.x = step.x;
        raider.y = step.y;
        if (Math.abs(step.dx) > 0.5) raider.facing = step.dx >= 0 ? 1 : -1;
      } else {
        raider.vx = 0;
        raider.vy = 0;
      }
      continue;
    }

    const raidWhisperKind = raiderWhisperOv?.kind;
    // v0.41.5: Recuo individual tático por personalidade (Covarde recua cedo; Astuto recua flanqueado)
    if (!raidWhisperKind && raid.phase === 'skirmishing') {
      const nearbyRaidAllies = aliveRaiders.filter(
        (other) =>
          other.id !== raider.id &&
          other.goblinRaidState !== 'retreating' &&
          Math.hypot(other.x - raider.x, other.y - raider.y) <= 165
      ).length;
      const nearbyRaidEnemies = world.agents.filter(
        (h) =>
          h.alive &&
          !h.unconscious &&
          !h.isInsideHouse &&
          !h.inDungeonId &&
          h.species === 'human' &&
          h.lifeStage !== 'child' &&
          h.lifeStage !== 'youth' &&
          Math.hypot(h.x - raider.x, h.y - raider.y) <= 170
      ).length;
      if (shouldFactionPersonalityRetreat(world, raider, nearbyRaidEnemies, nearbyRaidAllies)) {
        raider.action = 'retreating';
        raider.actionLabel =
          raider.factionPersonality === 'cowardly'
            ? 'Recuando apavorado'
            : 'Recuo tático';
        moveGoblinToward(raider, camp.centerX, camp.centerY, 68, dt, world);
        continue;
      }
    }
    const personalityRaidAggroDelta =
      raider.factionPersonality === 'bloodthirsty'
        ? 45
        : raider.factionPersonality === 'ambitious'
          ? 20
          : raider.factionPersonality === 'cowardly'
            ? -20
            : 0;
    const raidAggroRadius =
      240 +
      personalityRaidAggroDelta +
      (raidWhisperKind === 'enrage' ? 120 : raidWhisperKind === 'alert_taunt' ? 60 : 0);

    raider.action = 'raiding';
    raider.actionLabel = raid.phase === 'skirmishing' ? 'Saqueando a aldeia' : 'Invadindo a aldeia';

    // Catador goblin: prioriza agarrar loot_pouch / carne / espólio exposto e fugir de volta ao acampamento
    // (Sussurros de Fúria/Provocar suspendem temporariamente a coleta de saque)
    if (raider.goblinRole === 'scavenger' && !raidWhisperKind) {
      if (raider.carryingFood >= 3 || raider.carryingWood >= 2) {
        raider.action = 'retreating';
        raider.actionLabel = 'Fugindo com espólio';
        raider.thought = 'Espólio garantido! Voltando para o acampamento!';
        const dCamp = moveGoblinToward(raider, camp.centerX, camp.centerY, 70, dt, world);
        if (dCamp <= 120) {
          if (raider.carryingFood > 0) {
            const carried = raider.carryingFood;
            const prevFood = camp.food;
            camp.food = Math.min(80, camp.food + carried);
            const accepted = camp.food - prevFood;
            if (accepted > 0) {
              recordLedgerFlow('food', 'transfer', 'agent_carry', 'camp_stock', accepted, 'goblin_raid_scav_deliver', {
                entityId: raider.id,
                campId: camp.id,
                time: world.time,
              });
            }
            if (carried - accepted > 0) {
              recordLedgerFlow('food', 'discarded_overflow', 'agent_carry', 'external', carried - accepted, 'goblin_camp_food_cap', {
                entityId: raider.id,
                campId: camp.id,
                time: world.time,
              });
            }
            raider.carryingFood = 0;
          }
          if (raider.carryingWood > 0) {
            const carriedW = raider.carryingWood;
            const prevWood = camp.wood;
            camp.wood = Math.min(60, camp.wood + carriedW);
            const acceptedW = camp.wood - prevWood;
            if (acceptedW > 0) {
              recordLedgerFlow('wood', 'transfer', 'agent_carry', 'camp_stock', acceptedW, 'goblin_raid_scav_deliver', {
                entityId: raider.id,
                campId: camp.id,
                time: world.time,
              });
            }
            if (carriedW - acceptedW > 0) {
              recordLedgerFlow('wood', 'discarded_overflow', 'agent_carry', 'external', carriedW - acceptedW, 'goblin_camp_wood_cap', {
                entityId: raider.id,
                campId: camp.id,
                time: world.time,
              });
            }
            raider.carryingWood = 0;
          }
          raider.action = 'raiding';
        }
        continue;
      }

      const lootPouchesList = world.lootPouches ?? [];
      const nearbyPouch = lootPouchesList.find(
        (p) =>
          isLootPouchEligibleForGoblin(p) &&
          Math.hypot(p.x - raider.x, p.y - raider.y) <= 280
      );
      if (nearbyPouch) {
        raider.actionLabel = 'Saqueando espólio';
        const dPouch = moveGoblinToward(raider, nearbyPouch.x, nearbyPouch.y, 68, dt, world);
        if (dPouch <= 28) {
          collectLootPouchByGoblin(raider, nearbyPouch, camp, world, rng, {
            mode: 'raid',
            raid,
            emitEvent,
          });
        }
        continue;
      }
    } else if (
      !raidWhisperKind &&
      raider.lifeStage !== 'child' &&
      Array.isArray(world.lootPouches) &&
      world.lootPouches.length > 0
    ) {
      // Qualquer goblin adulto em raid também pode agarrar uma bolsinha próxima com item valioso ou relíquia
      const nearbyValuable = world.lootPouches.find(
        (p) =>
          isLootPouchEligibleForGoblin(p) &&
          (isValuableCraftedItem(p.craftedItem) ||
            Boolean(p.specialItem && !p.specialItem.id.startsWith('eff_'))) &&
          Math.hypot(p.x - raider.x, p.y - raider.y) <= 150
      );
      if (nearbyValuable) {
        raider.actionLabel = 'Reivindicando artefato';
        const dPouch = moveGoblinToward(raider, nearbyValuable.x, nearbyValuable.y, 68, dt, world);
        if (dPouch <= 28) {
          collectLootPouchByGoblin(raider, nearbyValuable, camp, world, rng, {
            mode: 'raid',
            raid,
            emitEvent,
          });
        }
        continue;
      }
    }

    // Xamã prioriza curar aliado ferido e se posiciona atrás da linha de frente
    if (raider.goblinRole === 'shaman') {
      if (raidWhisperKind !== 'enrage' && tryShamanHealAlly(raider, world, rng)) {
        continue;
      }
      const foe = findNearestCombatableHuman(raider, world, raidAggroRadius);
      if (foe) {
        const dist = Math.hypot(foe.x - raider.x, foe.y - raider.y);
        const frontlineAlly = aliveRaiders.find(
          (a) =>
            a.id !== raider.id &&
            (a.goblinRole === 'warrior' || a.goblinRole === 'archer' || a.goblinRole === 'scavenger')
        );
        // Se inimigo colou (< 100px), Xamã recua atrás da linha via helper unificado
        const shamanMove = stepRangedKiting(raider, foe.x, foe.y, 155, dt, world, {
          kiteDist: 95,
          kiteSpeed: 62,
          chaseSpeed: 56,
        });
        if (shamanMove === 'kiting') {
          raider.actionLabel = 'Recuando atrás da linha';
          if (frontlineAlly) {
            const awayDx = raider.x - foe.x;
            const awayDy = raider.y - foe.y;
            const awayLen = Math.hypot(awayDx, awayDy) || 1;
            moveGoblinToward(
              raider,
              frontlineAlly.x + (awayDx / awayLen) * 55,
              frontlineAlly.y + (awayDy / awayLen) * 55,
              62,
              dt * 0.35,
              world
            );
          }
        } else if (shamanMove === 'hold' || shamanMove === 'paused') {
          raider.actionLabel = 'Lançando magia tribal';
        }

        if (dist <= 155 && (raider.combatCooldown ?? 0) <= 0) {
          raider.combatCooldown = 2.1;
          raider.facing = foe.x >= raider.x ? 1 : -1;
          resolveAgentVsAgentAttack(
            raider,
            foe,
            world,
            rng,
            {
              isMagic: true,
              onHumanDamaged,
              onHumanKilled,
            },
            emitEvent
          );
        }
        continue;
      }
    }

    const foe = findNearestCombatableHuman(raider, world, raidAggroRadius);

    // Arqueiro goblin mantém distância tática (110–170px) com kiting unificado e adaga secundária implícita (<=32 / <52px)
    if (raider.goblinRole === 'archer' && foe) {
      const dist = Math.hypot(foe.x - raider.x, foe.y - raider.y);
      const stance = resolveArcherWeaponStance(raider, world, { extraTarget: foe });
      const useDagger = stance === 'dagger';
      raider.actionLabel = useDagger ? 'Esgrima defensiva (adaga)' : 'Fustigando à distância';
      if (useDagger) {
        if (dist > 40) {
          moveGoblinToward(raider, foe.x, foe.y, 64, dt, world);
        } else {
          raider.vx = 0;
          raider.vy = 0;
          raider.facing = foe.x >= raider.x ? 1 : -1;
        }
        if (dist <= 40 && (raider.combatCooldown ?? 0) <= 0) {
          raider.combatCooldown = 1.45;
          resolveAgentVsAgentAttack(
            raider,
            foe,
            world,
            rng,
            {
              implicitDagger: true,
              onHumanDamaged,
              onHumanKilled,
            },
            emitEvent
          );
        }
      } else {
        stepRangedKiting(raider, foe.x, foe.y, 170, dt, world, {
          kiteDist: GOBLIN_ARCHER_KITE_DISTANCE,
          kiteSpeed: 64,
          chaseSpeed: 64,
        });
        if (dist <= 170 && (raider.combatCooldown ?? 0) <= 0) {
          raider.combatCooldown = 1.8;
          raider.facing = foe.x >= raider.x ? 1 : -1;
          resolveAgentVsAgentAttack(
            raider,
            foe,
            world,
            rng,
            {
              isRanged: true,
              onHumanDamaged,
              onHumanKilled,
            },
            emitEvent
          );
        }
      }
      continue;
    }

    const attackRange = 42;
    if (foe) {
      // Guerreiros feridos (<35% HP) recuam para trás da linha/xamã enquanto o esquadrão segura o moral
      // (Fúria individual ignora temporariamente o recuo por ferimento)
      if (
        raidWhisperKind !== 'enrage' &&
        raidSquadView &&
        raidSquadView.isWoundedRetreat(raider.id) &&
        raider.goblinRole !== 'scavenger'
      ) {
        raider.actionLabel = 'Recuando atrás da linha';
        const backAlly = aliveRaiders.find(
          (a) => a.id !== raider.id && a.goblinRole === 'shaman'
        );
        const awayDx = raider.x - foe.x;
        const awayDy = raider.y - foe.y;
        const awayLen = Math.hypot(awayDx, awayDy) || 1;
        const fallbackX = backAlly
          ? backAlly.x + (awayDx / awayLen) * 32
          : raider.x + (awayDx / awayLen) * 85;
        const fallbackY = backAlly
          ? backAlly.y + (awayDy / awayLen) * 32
          : raider.y + (awayDy / awayLen) * 85;
        moveGoblinToward(raider, fallbackX, fallbackY, 62, dt, world);
        continue;
      }
      raider.actionLabel =
        raidWhisperKind === 'enrage'
          ? 'Enfurecido atacando a aldeia'
          : raidWhisperKind === 'alert_taunt'
            ? 'Em alerta atacando a aldeia'
            : 'Atacando a aldeia';
      const dist = Math.hypot(foe.x - raider.x, foe.y - raider.y);
      if (dist <= attackRange) {
        raider.vx = 0;
        raider.vy = 0;
        raider.facing = foe.x >= raider.x ? 1 : -1;
        if ((raider.combatCooldown ?? 0) <= 0) {
          raider.combatCooldown = raidWhisperKind === 'enrage' ? 1.35 : 1.55;
          resolveAgentVsAgentAttack(
            raider,
            foe,
            world,
            rng,
            {
              onHumanDamaged,
              onHumanKilled,
            },
            emitEvent
          );
        }
      } else {
        if (raider.goblinRole === 'warrior' || raider.goblinRole === 'hobgoblin') {
          tryWarriorGapCloserCharge(raider, foe, world, dt);
        }
        moveGoblinToward(raider, foe.x, foe.y, raidWhisperKind === 'enrage' ? 74 : 64, dt, world);
      }
    } else if (raidWhisperKind === 'alert_taunt' && raiderWhisperOv) {
      // Provocação sem alvo imediato: para brevemente em alerta olhando a direção da âncora
      raider.action = 'raiding';
      raider.actionLabel = 'Em alerta pelo sussurro';
      const dxA = raiderWhisperOv.anchorX - raider.x;
      if (Math.abs(dxA) > 2) raider.facing = dxA >= 0 ? 1 : -1;
      raider.vx = 0;
      raider.vy = 0;
      continue;
    } else if (raidWhisperKind === 'enrage') {
      // Fúria sem alvo imediato: ignora espera de formação e avança direto contra o centro da aldeia
      raider.actionLabel = 'Enfurecido avançando na aldeia';
      moveGoblinToward(raider, lootX, lootY, 74, dt, world);
    } else if (raidSquadView && raidSquadView.phase === 'rallying') {
      // Rally Point (180–240px do alvo ou após saída da ponte): agrupa em meia-lua larga antes do assalto
      raider.actionLabel = 'Reagrupando o bando';
      raidSquadView.getSlotWorldPos(raider.id, raidSquadView.rallyX, raidSquadView.rallyY, slotScratch);
      moveGoblinToward(raider, slotScratch.x, slotScratch.y, 62, dt, world);
    } else {
      // Avança primeiro ao ponto periférico alvo (ou à fogueira) mantendo slots da meia-lua até o saque
      const marchTarget =
        raider.targetPos &&
        Math.hypot(raider.x - raider.targetPos.x, raider.y - raider.targetPos.y) > 48
          ? raider.targetPos
          : { x: lootX, y: lootY };
      if (marchTarget.x !== lootX || marchTarget.y !== lootY) {
        let moveX = marchTarget.x;
        let moveY = marchTarget.y;
        if (raidSquadView && Math.hypot(raider.x - marchTarget.x, raider.y - marchTarget.y) > 96) {
          raidSquadView.getSlotWorldPos(raider.id, marchTarget.x, marchTarget.y, slotScratch);
          moveX = slotScratch.x;
          moveY = slotScratch.y;
        }
        const dPerim = moveGoblinToward(raider, moveX, moveY, 62, dt, world);
        if (dPerim <= 54 || Math.hypot(raider.x - marchTarget.x, raider.y - marchTarget.y) <= 54) {
          raider.targetPos = { x: lootX, y: lootY };
        }
      } else {
        let moveX = lootX;
        let moveY = lootY;
        if (raidSquadView && Math.hypot(raider.x - lootX, raider.y - lootY) > 105) {
          raidSquadView.getSlotWorldPos(raider.id, lootX, lootY, slotScratch);
          moveX = slotScratch.x;
          moveY = slotScratch.y;
        }
        moveGoblinToward(raider, moveX, moveY, 62, dt, world);
        const distLoot = Math.hypot(raider.x - lootX, raider.y - lootY);
        if (distLoot <= 56 && raid.lootStolen < 4) {
          const stolenFood = Math.min(Math.floor(village.food * 0.25), 3 + Math.floor(rng() * 3));
          const stolenWood = Math.min(Math.floor(village.wood * 0.2), 2 + Math.floor(rng() * 2));
          const total = Math.max(0, stolenFood + stolenWood);
          if (total <= 0) {
            // Vila sem recursos disponíveis: não gera saque do nada; encerra tentativa de saque
            raid.phase = 'retreating';
            for (const r of aliveRaiders) {
              r.goblinRaidState = 'retreating';
            }
          } else {
            if (stolenFood > 0) {
              const prevVFood = village.food;
              village.food = Math.max(0, village.food - stolenFood);
              const actualFood = prevVFood - village.food;
              if (actualFood > 0) {
                recordLedgerFlow('food', 'transfer', 'village_stock', 'agent_carry', actualFood, 'goblin_raid_steal', {
                  entityId: raider.id,
                  villageId: village.id,
                  campId: camp.id,
                  time: world.time,
                });
              }
              if (stolenFood - actualFood > 0) {
                recordLedgerFlow('food', 'created', 'external', 'agent_carry', stolenFood - actualFood, 'goblin_raid_steal_clamp_diff', {
                  entityId: raider.id,
                  campId: camp.id,
                  time: world.time,
                });
              }
            }
            if (stolenWood > 0) {
              const prevVWood = village.wood;
              village.wood = Math.max(0, village.wood - stolenWood);
              const actualWood = prevVWood - village.wood;
              if (actualWood > 0) {
                recordLedgerFlow('wood', 'transfer', 'village_stock', 'agent_carry', actualWood, 'goblin_raid_steal', {
                  entityId: raider.id,
                  villageId: village.id,
                  campId: camp.id,
                  time: world.time,
                });
              }
              if (stolenWood - actualWood > 0) {
                recordLedgerFlow('wood', 'created', 'external', 'agent_carry', stolenWood - actualWood, 'goblin_raid_steal_clamp_diff', {
                  entityId: raider.id,
                  campId: camp.id,
                  time: world.time,
                });
              }
            }
            raid.lootStolen += Math.min(8, total);
            raider.carryingFood += stolenFood;
            raider.carryingWood += stolenWood;
            pushVisualEffectCue(world, {
              kind: 'build_dust',
              x: lootX,
              y: lootY - 8,
            });
          }
        }
      }
    }
  }

  if (raid.phase === 'retreating' && allReturned) {
    if (raid.lootStolen > 0) {
      const gainedRaidFood = Math.ceil(raid.lootStolen * 0.6);
      camp.food += gainedRaidFood;
      camp.plunder += raid.lootStolen;
      recordLedgerFlow('food', 'created', 'external', 'camp_stock', gainedRaidFood, 'goblin_raid_return_bonus', {
        campId: camp.id,
        time: world.time,
      });
      recordLedgerFlow('plunder', 'created', 'external', 'camp_stock', raid.lootStolen, 'goblin_raid_return_plunder', {
        campId: camp.id,
        time: world.time,
      });
      const raidLeader =
        aliveRaiders.find((r) => r.goblinRole === 'hobgoblin') ??
        [...aliveRaiders].sort((a, b) => (b.level ?? 1) - (a.level ?? 1))[0];
      if (raidLeader) {
        recordNemesisDeed(
          world,
          raidLeader,
          'raid_success',
          `Liderou saque bem-sucedido contra ${village.name}`,
          rng,
          (type, msg, target) => emitEvent?.(type, msg, target)
        );
      }
    }
    for (const r of aliveRaiders) {
      r.goblinRaidState = 'idle';
      r.action = 'wandering';
      r.actionLabel = 'Patrulhando o acampamento';
      if (r.carryingFood > 0) {
        recordLedgerFlow('food', 'discarded_overflow', 'agent_carry', 'external', r.carryingFood, 'goblin_raid_return_carry_clear', {
          entityId: r.id,
          campId: camp.id,
          time: world.time,
        });
      }
      if (r.carryingWood > 0) {
        recordLedgerFlow('wood', 'discarded_overflow', 'agent_carry', 'external', r.carryingWood, 'goblin_raid_return_carry_clear', {
          entityId: r.id,
          campId: camp.id,
          time: world.time,
        });
      }
      r.carryingFood = 0;
      r.carryingWood = 0;
      r.targetPos = null;
    }
    clearSquadRuntime(world, raidSquadId);
    world.activeGoblinRaid = null;
    world.lastGoblinRaidDay = world.time.totalDays;
    camp.lastRaidDay = world.time.totalDays;
  }
}

function tryHumanHealerRaidSupport(
  healer: Agent,
  world: WorldState,
  rng: () => number
): boolean {
  if (healer.guildClass === 'Clérigo' && tryCastClericHealingPrayer(healer, world, rng)) {
    return true;
  }
  if (healer.profession !== 'Curandeiro' || (healer.combatCooldown ?? 0) > 0) return false;
  const woundedAllies = world.agents.filter(
    (a) =>
      a.id !== healer.id &&
      isValidHealingAlly(healer, a, world) &&
      a.needs.health < 75 &&
      Math.hypot(a.x - healer.x, a.y - healer.y) <= 185
  );
  if (woundedAllies.length === 0) return false;

  woundedAllies.sort((a, b) => a.needs.health - b.needs.health);
  const patient = woundedAllies[0];
  const healAmount = Math.max(4, Math.round(4 + getStatModifier(healer.stats.ast) * 2 + rng() * 3));
  reviveOrHealAgent(patient, healAmount, {
    reviveAction: 'wandering',
    reviveActionLabel: `Socorrido por ${healer.name}`,
  });
  healer.combatCooldown = 2.4;
  healer.heldItem = 'staff';
  healer.facing = patient.x >= healer.x ? 1 : -1;
  healer.thought = `Curando ${patient.name} em meio ao combate!`;

  pushVisualEffectCue(world, {
    kind: 'heal_sparkle',
    x: patient.x,
    y: patient.y - 24,
    color: '#34D399',
  });
  pushSurfaceCombatVfxCue(world, {
    kind: 'heal_blessing',
    x: healer.x,
    y: healer.y,
    targetX: patient.x,
    targetY: patient.y,
    element: 'holy',
    color: '#34D399',
    targetEntityId: patient.id,
  });
  pushCombatTextCue(world, {
    x: patient.x,
    y: patient.y - 34,
    text: `+${healAmount}`,
    outcome: 'heal',
    targetAgentId: patient.id,
  });
  world.pendingSounds.push('heal');
  return true;
}

// RANGED_KITE_DISTANCE e stepRangedKiting agora são re-exportados de ./combat (v0.40.5).

// classifyVillageDefenderRole agora é compartilhado a partir de ./squads (Corte 4C).

/**
 * Postura defensiva humana (v0.19.5 + Corte 4B):
 * 1) Durante invasão próxima da aldeia, separa papéis locais `vanguard` / `ranged` / `support`
 *    e índices temporários `meleeThreats` vs `rangedSupportThreats` (zero estado persistido).
 * 2) Fora da aldeia, exploradores/caçadores reagem se esbarrarem com goblins (<145px).
 */
export function updateHumanDefenseVsGoblins(
  world: WorldState,
  dt: number,
  rng: () => number,
  emitEvent?: GoblinEventEmitter
): void {
  if (!world.villages || world.villages.length === 0) return;

  const activeHostiles = world.agents.filter(
    (a) =>
      a.alive &&
      !a.isInsideHouse &&
      !isNemesisHidden(a, world) &&
      (a.species === 'goblin' ||
        a.species === 'bandit' ||
        (a.species === 'human' && a.diplomaticMission?.kind === 'war_raid'))
  );
  if (activeHostiles.length === 0) {
    // Libera defensores humanos se não há mais ameaça de goblin/bandido/raid rival nem monstro alvo ativo
    for (const h of world.agents) {
      if (
        h.alive &&
        h.species === 'human' &&
        !h.unconscious &&
        !h.inDungeonId &&
        !h.captiveInStructureId &&
        !h.partyId &&
        !h.diplomaticMission &&
        !h.vendettaMission &&
        h.action === 'defending'
      ) {
        const fightingMonster =
          Boolean(h.targetId) &&
          (world.monsters ?? []).some((m) => m.id === h.targetId && m.state !== 'dead' && m.hp > 0);
        const fightingAnimal =
          Boolean(h.targetId) &&
          world.animals.some((an) => an.id === h.targetId && an.state !== 'dead' && an.health > 0);
        if (!fightingMonster && !fightingAnimal) {
          h.action = 'wandering';
          h.targetId = null;
          h.targetPos = null;
        }
      }
    }
    return;
  }

  const activeRaid = world.activeGoblinRaid;
  const activeRaidTargetVillageId = activeRaid?.targetVillageId ?? null;
  const activeRaidRaiderSet = activeRaid ? new Set(activeRaid.raiderIds) : null;
  const VILLAGE_TARGETED_RAID_RADIUS = 580;
  const VILLAGE_PROXIMITY_THREAT_RADIUS = 280;

  const isHostileThreatAgent = (a: Agent, villageId?: string): boolean =>
    (a.species === 'goblin' && a.goblinRaidState === 'raiding') ||
    (a.species === 'bandit' && a.banditState === 'fighting') ||
    (a.species === 'human' &&
      a.diplomaticMission?.kind === 'war_raid' &&
      (!villageId ||
        (a.villageId !== villageId &&
          (a.diplomaticMission.targetVillageId === villageId ||
            !areVillagesAllied(world, villageId, a.villageId)))));

  const getVillageThreatsFor = (villageX: number, villageY: number, villageId: string): Agent[] =>
    activeHostiles.filter((g) => {
      if (!isHostileThreatAgent(g, villageId)) return false;
      const dist = Math.hypot(g.x - villageX, g.y - villageY);
      if (g.species === 'goblin' && g.goblinRaidState === 'raiding') {
        if (activeRaidTargetVillageId && activeRaidRaiderSet?.has(g.id)) {
          const radius =
            activeRaidTargetVillageId === villageId
              ? VILLAGE_TARGETED_RAID_RADIUS
              : VILLAGE_PROXIMITY_THREAT_RADIUS;
          return dist <= radius;
        }
        return dist <= VILLAGE_TARGETED_RAID_RADIUS;
      }
      if (g.species === 'human' && g.diplomaticMission?.kind === 'war_raid') {
        const radius =
          g.diplomaticMission.targetVillageId === villageId
            ? VILLAGE_TARGETED_RAID_RADIUS
            : VILLAGE_PROXIMITY_THREAT_RADIUS;
        return dist <= radius;
      }
      return dist <= VILLAGE_TARGETED_RAID_RADIUS;
    });

  const findAccessibleSafeHouse = (
    agent: Agent,
    threat: Agent,
    villageId?: string
  ): { house: Structure; door: { x: number; y: number } } | null => {
    const bridgeReady = isBridgeActive(world.map.bridge);
    const getSleepingCount = (houseId: string): number =>
      world.agents.filter(
        (a) =>
          a.alive &&
          a.isInsideHouse &&
          (a.targetId === houseId || (!a.targetId && a.homeId === houseId))
      ).length;

    const isSafeAccessibleHouse = (s: Structure | undefined): s is Structure => {
      if (!s || s.kind !== 'house' || !s.complete || s.upgrading) return false;
      if (villageId && s.villageId !== villageId) return false;
      if (getSleepingCount(s.id) >= s.capacity) return false;
      const door = getHouseDoorPosition(s);
      if (!bridgeReady && !arePointsSameSideOfRiver(agent.x, agent.y, door.x, door.y, world.map)) {
        return false;
      }
      // Não mandar o morador direto para uma porta já bloqueada pelo agressor
      if (Math.hypot(threat.x - door.x, threat.y - door.y) <= 48) {
        return false;
      }
      return true;
    };

    const ownHome = agent.homeId
      ? world.structures.find((s) => s.id === agent.homeId)
      : undefined;
    if (isSafeAccessibleHouse(ownHome)) {
      return { house: ownHome, door: getHouseDoorPosition(ownHome) };
    }

    const familyIds = [
      agent.partnerId,
      ...(agent.parents ?? []),
      ...agent.childrenIds,
    ].filter((id): id is string => Boolean(id));
    for (const relId of familyIds) {
      const rel = world.agents.find((a) => a.id === relId && a.alive && a.species === 'human');
      if (!rel?.homeId) continue;
      const relHome = world.structures.find((s) => s.id === rel.homeId);
      if (isSafeAccessibleHouse(relHome)) {
        return { house: relHome, door: getHouseDoorPosition(relHome) };
      }
    }

    const candidates = world.structures
      .filter((s) => isSafeAccessibleHouse(s))
      .sort((a, b) => {
        const da = Math.hypot(a.x - agent.x, a.y - agent.y);
        const db = Math.hypot(b.x - agent.x, b.y - agent.y);
        return da - db;
      });
    if (candidates.length > 0) {
      return { house: candidates[0], door: getHouseDoorPosition(candidates[0]) };
    }
    return null;
  };

  const sendToSafeShelterOrFlee = (agent: Agent, threat: Agent, villageId?: string): void => {
    const safeHouse = findAccessibleSafeHouse(agent, threat, villageId);
    if (safeHouse) {
      agent.action = 'resting';
      agent.actionLabel = 'Buscando abrigo';
      agent.targetId = safeHouse.house.id;
      agent.targetPos = { x: safeHouse.door.x, y: safeHouse.door.y };
      agent.heldItem = 'none';
      agent.thought = 'Fugindo da invasão para um abrigo seguro!';
      return;
    }

    // Sem casa acessível: aciona fuga alternativa para longe da ameaça (sem ficar parado em resting no campo)
    const awayDx = agent.x - threat.x;
    const awayDy = agent.y - threat.y;
    const awayLen = Math.hypot(awayDx, awayDy) || 1;
    const awayX = Math.max(64, Math.min(world.map.width - 64, agent.x + (awayDx / awayLen) * 160));
    const awayY = Math.max(MOUNTAIN_BAND_Y + 40, Math.min(world.map.height - 64, agent.y + (awayDy / awayLen) * 160));
    agent.action = 'fleeing';
    agent.actionLabel = 'Fugindo do ataque';
    agent.targetId = threat.id;
    agent.targetPos = { x: awayX, y: awayY };
    agent.actionTimer = 4.5;
    agent.heldItem = 'none';
    agent.thought = 'Sem abrigo acessível — fugindo para longe da ameaça!';
    if (dt > 0) {
      moveEntityTowardWithBridge(agent, awayX, awayY, 64, dt, world);
    }
  };

  // 0b. Bandidos em negociação ('extorting'): defensores ficam alertas encarando, mas NÃO atacam
  const extortingBandits = activeHostiles.filter(
    (a) => a.species === 'bandit' && a.banditState === 'extorting'
  );
  if (extortingBandits.length > 0) {
    for (const b of extortingBandits) {
      for (const h of world.agents) {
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
          h.lifeStage === 'child' ||
          h.lifeStage === 'youth' ||
          h.personality === 'Pacífico'
        ) {
          continue;
        }
        if (Math.hypot(h.x - b.x, h.y - b.y) <= 220) {
          h.facing = b.x >= h.x ? 1 : -1;
          if (h.action === 'defending' && h.targetId === b.id) {
            h.action = 'wandering';
            h.targetId = null;
          }
        }
      }
    }
  }

  // 1. Invasores (goblins em raid, bandidos em combate ou war_raid rival direcionado à vila)
  for (const village of world.villages) {
    const villageThreats = getVillageThreatsFor(village.centerX, village.centerY, village.id);
    if (villageThreats.length === 0) continue;

    const potential = world.agents
      .filter((h) => {
        if (
          !h.alive ||
          h.species !== 'human' ||
          h.unconscious ||
          h.lifeStage === 'child' ||
          h.lifeStage === 'youth' ||
          h.isInsideHouse ||
          h.inDungeonId ||
          h.captiveInStructureId ||
          h.diplomaticMission ||
          h.vendettaMission ||
          h.partyId ||
          h.personality === 'Pacífico' ||
          h.action === 'defending' ||
          h.needs.health <= HUNTER_RETREAT_HEALTH_PCT
        ) {
          return false;
        }
        const hv = getAgentVillage(world, h);
        return (
          (!hv || hv.id === village.id) &&
          Math.hypot(h.x - village.centerX, h.y - village.centerY) <= 520
        );
      })
      .sort((a, b) => {
        const sa =
          (a.profession === 'Caçador' ? 30 : 0) +
          (a.personality === 'Corajoso' ? 15 : 0) +
          a.stats.cor * 2;
        const sb =
          (b.profession === 'Caçador' ? 30 : 0) +
          (b.personality === 'Corajoso' ? 15 : 0) +
          b.stats.cor * 2;
        return sb - sa;
      });

    const meleeThreats: Agent[] = [];
    const rangedSupportThreats: Agent[] = [];
    for (const t of villageThreats) {
      if (t.species === 'goblin' && (t.goblinRole === 'archer' || t.goblinRole === 'shaman')) {
        rangedSupportThreats.push(t);
      } else {
        meleeThreats.push(t);
      }
    }
    const pickNearest = (from: Agent, pool: Agent[]): Agent | undefined => {
      let best: Agent | undefined;
      let bestDist = Infinity;
      for (const candidate of pool) {
        const d = Math.hypot(candidate.x - from.x, candidate.y - from.y);
        if (d < bestDist) {
          bestDist = d;
          best = candidate;
        }
      }
      return best;
    };
    const hasVanguard = potential.some((d) => classifyVillageDefenderRole(d) === 'vanguard');

    for (let i = 0; i < potential.length; i++) {
      const defender = potential[i];
      const role = classifyVillageDefenderRole(defender);
      const chosen =
        role === 'ranged'
          ? (hasVanguard && rangedSupportThreats.length > 0
              ? pickNearest(defender, rangedSupportThreats)
              : pickNearest(defender, meleeThreats.length > 0 ? meleeThreats : rangedSupportThreats))
          : role === 'vanguard'
            ? pickNearest(defender, meleeThreats.length > 0 ? meleeThreats : rangedSupportThreats)
            : pickNearest(defender, villageThreats);
      defender.action = 'defending';
      defender.targetId = (chosen ?? villageThreats[i % villageThreats.length]).id;
      defender.thought =
        role === 'support'
          ? 'Apoiando os defensores da aldeia!'
          : role === 'ranged'
            ? 'Mantendo distância e mirando nos invasores!'
            : 'Defendendo a aldeia contra os invasores!';
    }

    // Moradores Pacíficos expostos perto da invasão recuam para casa acessível ou fogem da ameaça
    for (const h of world.agents) {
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
        h.personality !== 'Pacífico' ||
        h.action === 'fleeing' ||
        (h.action === 'resting' && Boolean(h.targetPos)) ||
        (h.action === 'eating' && h.needs.hunger >= 60) ||
        h.needs.hunger >= 85
      ) {
        continue;
      }
      const hv = getAgentVillage(world, h);
      if (hv && hv.id !== village.id) continue;
      let nearestThreat: Agent | null = null;
      let nearestThreatDist = 320;
      for (const g of villageThreats) {
        const d = Math.hypot(g.x - h.x, g.y - h.y);
        if (d <= nearestThreatDist) {
          nearestThreatDist = d;
          nearestThreat = g;
        }
      }
      if (nearestThreat) {
        sendToSafeShelterOrFlee(h, nearestThreat, hv?.id ?? village.id);
      }
    }
  }

  // 1a-bis. Percepção física imediata para moradores expostos caso um bando invasor desvie para outra vila
  for (const h of world.agents) {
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
      h.lifeStage === 'child' ||
      h.lifeStage === 'youth'
    ) {
      continue;
    }
    const hv = getAgentVillage(world, h);
    let immediateThreat: Agent | null = null;
    let bestDist = 180;
    for (const g of activeHostiles) {
      if (!isHostileThreatAgent(g, hv?.id)) continue;
      const d = Math.hypot(g.x - h.x, g.y - h.y);
      if (d <= bestDist) {
        bestDist = d;
        immediateThreat = g;
      }
    }
    if (!immediateThreat) continue;
    if (h.personality === 'Pacífico' || h.needs.health <= HUNTER_RETREAT_HEALTH_PCT) {
      if (h.action !== 'fleeing' && !(h.action === 'resting' && Boolean(h.targetPos))) {
        sendToSafeShelterOrFlee(h, immediateThreat, hv?.id);
      }
    } else if (h.action !== 'defending' && h.action !== 'fleeing') {
      h.action = 'defending';
      h.targetId = immediateThreat.id;
      h.targetPos = null;
      h.thought = 'Invasores próximos — defendendo a vizinhança!';
    }
  }

  // 1b. Avalia esquadrão defensivo leve em memória (grupos >= 3 defensores por vila, doutrina racial)
  const defenseSquadViews = new Map<string, SquadEvalView>();
  const localDefenders: Agent[] = [];
  const defenseSlotScratch = { x: 0, y: 0 };
  for (const village of world.villages) {
    const villageThreats = getVillageThreatsFor(village.centerX, village.centerY, village.id);
    if (villageThreats.length === 0) continue;
    localDefenders.length = 0;
    let hasBannerRally = false;
    for (const h of world.agents) {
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
        h.vendettaMission ||
        h.lifeStage === 'child' ||
        h.lifeStage === 'youth'
      ) {
        continue;
      }
      const hv = getAgentVillage(world, h);
      if (hv && hv.id !== village.id) continue;
      if (!hv && Math.hypot(h.x - village.centerX, h.y - village.centerY) > 580) continue;
      localDefenders.push(h);
      if (h.militiaRallyBannerId && h.militiaRallyUntilSec !== undefined) {
        hasBannerRally = true;
      }
    }
    if (localDefenders.length < SQUAD_MIN_SIZE) continue;
    let tx = 0;
    let ty = 0;
    for (const t of villageThreats) {
      tx += t.x;
      ty += t.y;
    }
    tx /= villageThreats.length;
    ty /= villageThreats.length;
    const view = evaluateSquadRuntime({
      world,
      squadId: `defense_${village.id}`,
      doctrineId: getDoctrineForRace(village.race),
      members: localDefenders,
      initialCount: localDefenders.length,
      targetX: tx,
      targetY: ty,
      // Precedência única: clan_banner vence enquanto longe
      skipRally: hasBannerRally,
    });
    if (view) {
      defenseSquadViews.set(village.id, view);
    }
  }

  // 2. Execução de combate de defensores e encontros casuais de exploradores
  for (const human of world.agents) {
    if (
      !human.alive ||
      human.species !== 'human' ||
      human.unconscious ||
      human.lifeStage === 'child' ||
      human.lifeStage === 'youth' ||
      human.isInsideHouse ||
      human.inDungeonId ||
      human.captiveInStructureId ||
      human.partyId ||
      human.diplomaticMission ||
      human.vendettaMission
    ) {
      continue;
    }

    const isDefender = human.action === 'defending';
    const isFieldEncounter =
      !isDefender &&
      human.personality !== 'Pacífico' &&
      (human.action === 'exploring' || human.action === 'hunting') &&
      human.needs.health > HUNTER_RETREAT_HEALTH_PCT;

    if (!isDefender && !isFieldEncounter) continue;

    let targetEnemy: Agent | undefined;
    let activeDefenseSquad: SquadEvalView | undefined;
    const defenderRole = isDefender ? classifyVillageDefenderRole(human) : 'vanguard';
    if (isDefender) {
      const humanVillage = getAgentVillage(world, human);
      const villageThreats = humanVillage
        ? getVillageThreatsFor(humanVillage.centerX, humanVillage.centerY, humanVillage.id)
        : [];
      const nearbyPhysicalThreat = activeHostiles.find(
        (g) => isHostileThreatAgent(g, humanVillage?.id) && Math.hypot(g.x - human.x, g.y - human.y) <= 220
      );
      if (human.needs.health <= HUNTER_RETREAT_HEALTH_PCT || human.personality === 'Pacífico') {
        const threatForRetreat =
          villageThreats.find((g) => g.id === human.targetId && g.alive) ??
          nearbyPhysicalThreat ??
          villageThreats[0];
        if (threatForRetreat) {
          sendToSafeShelterOrFlee(human, threatForRetreat, humanVillage?.id);
        } else {
          human.action = 'wandering';
          human.targetId = null;
          human.targetPos = null;
        }
        continue;
      }
      if (defenderRole === 'support') {
        const healed =
          human.guildClass === 'Clérigo'
            ? Boolean(tryCastClericHealingPrayer(human, world, rng))
            : human.profession === 'Curandeiro' && tryHumanHealerRaidSupport(human, world, rng);
        if (healed) continue;
      }
      targetEnemy =
        villageThreats.find((g) => g.id === human.targetId && g.alive) ??
        villageThreats[0] ??
        nearbyPhysicalThreat;
      if (!targetEnemy) {
        const fightingMonster =
          Boolean(human.targetId) &&
          (world.monsters ?? []).some(
            (m) => m.id === human.targetId && m.state !== 'dead' && m.hp > 0
          );
        const fightingAnimal =
          Boolean(human.targetId) &&
          world.animals.some(
            (an) => an.id === human.targetId && an.state !== 'dead' && an.health > 0
          );
        if (!fightingMonster && !fightingAnimal) {
          human.action = 'wandering';
          human.targetId = null;
        }
        continue;
      }
      // Precedência única de rally: clan_banner (stepAgentMilitiaRally) vence enquanto longe; < 220px cancela imediato
      const bannerRally = stepAgentMilitiaRally(world, human, targetEnemy.x, targetEnemy.y);
      if (bannerRally.mode === 'rallying' && bannerRally.banner) {
        human.actionLabel = 'Reunindo milícia no estandarte';
        if (Math.hypot(bannerRally.banner.x - human.x, bannerRally.banner.y - human.y) > 34) {
          moveEntityTowardWithBridge(human, bannerRally.banner.x, bannerRally.banner.y, 64, dt, world);
        } else {
          human.vx = 0;
          human.vy = 0;
          human.facing = targetEnemy.x >= human.x ? 1 : -1;
        }
        continue;
      }
      activeDefenseSquad = humanVillage ? defenseSquadViews.get(humanVillage.id) : undefined;
      if (
        activeDefenseSquad &&
        activeDefenseSquad.phase === 'rallying' &&
        !bannerRally.cohesionBonus &&
        Math.hypot(targetEnemy.x - human.x, targetEnemy.y - human.y) > SQUAD_IMMEDIATE_CANCEL_DIST
      ) {
        human.actionLabel = 'Formando linha defensiva';
        activeDefenseSquad.getSlotWorldPos(
          human.id,
          activeDefenseSquad.rallyX,
          activeDefenseSquad.rallyY,
          defenseSlotScratch
        );
        moveEntityTowardWithBridge(human, defenseSlotScratch.x, defenseSlotScratch.y, 64, dt, world);
        continue;
      }
      if (defenderRole === 'support' && Math.hypot(targetEnemy.x - human.x, targetEnemy.y - human.y) < 95) {
        stepRangedKiting(human, targetEnemy.x, targetEnemy.y, 140, dt, world, {
          kiteDist: 95,
          kiteSpeed: 54,
          chaseSpeed: 54,
        });
        continue;
      }
    } else {
      targetEnemy = activeHostiles.find(
        (g) =>
          !(g.species === 'bandit' && g.banditState !== 'fighting') &&
          Math.hypot(g.x - human.x, g.y - human.y) <= 145
      );
      if (!targetEnemy) continue;
    }

    const eqWeapon = human.equipment?.weaponKind;
    const eqTier = human.equipment?.weaponTier ?? 'none';
    const isTrainedFighter =
      human.profession === 'Caçador' ||
      eqTier === 'stone' ||
      eqTier === 'iron' ||
      eqWeapon === 'sword' ||
      eqWeapon === 'bow' ||
      eqWeapon === 'crossbow' ||
      eqWeapon === 'greataxe' ||
      eqWeapon === 'mace' ||
      eqWeapon === 'spear';
    const usesRanged =
      isTrainedFighter &&
      (eqWeapon === 'bow' ||
        eqWeapon === 'crossbow' ||
        human.heldItem === 'bow' ||
        human.heldItem === 'crossbow');
    const isMageDefender = human.guildClass === 'Mago';
    const range = usesRanged || isMageDefender ? 165 : 42;
    const dist = Math.hypot(targetEnemy.x - human.x, targetEnemy.y - human.y);
    if (!isWorldCooldownTickManaged(world) && (human.combatCooldown ?? 0) > 0) {
      human.combatCooldown = Math.max(0, (human.combatCooldown ?? 0) - dt);
    }

    const holyWarBonus =
      human.species === 'human' && targetEnemy.species === 'human'
        ? getHolyWarCombatBonus(world, human.villageId, targetEnemy.villageId)
        : { attack: 0, damage: 0 };

    if (usesRanged || isMageDefender) {
      const stance = usesRanged
        ? resolveArcherWeaponStance(human, world, { extraTarget: targetEnemy })
        : 'bow';
      const useDagger = usesRanged && stance === 'dagger';
      if (useDagger) {
        if (dist > 40) {
          moveEntityTowardWithBridge(human, targetEnemy.x, targetEnemy.y, 64, dt, world);
        } else {
          human.vx = 0;
          human.vy = 0;
          human.facing = targetEnemy.x >= human.x ? 1 : -1;
        }
        if (dist <= 40 && (human.combatCooldown ?? 0) <= 0) {
          human.combatCooldown = 1.4;
          resolveAgentVsAgentAttack(
            human,
            targetEnemy,
            world,
            rng,
            {
              implicitDagger: true,
              isCivilianTool: false,
              extraAttackBonus: holyWarBonus.attack,
              extraDamageBonus: holyWarBonus.damage,
            },
            emitEvent
          );
          if (targetEnemy.species === 'bandit' && !targetEnemy.alive) {
            handleBanditDefeatedByHuman(world, targetEnemy, rng, false, (t, msg, tgt) =>
              emitEvent?.(t, msg, tgt)
            );
          }
        }
      } else {
        const moveState = stepRangedKiting(human, targetEnemy.x, targetEnemy.y, range, dt, world, {
          kiteDist: RANGED_KITE_DISTANCE,
          kiteSpeed: 54,
          chaseSpeed: 64,
        });
        if (
          (moveState === 'hold' || moveState === 'kiting' || moveState === 'paused') &&
          (human.combatCooldown ?? 0) <= 0
        ) {
          human.combatCooldown = isMageDefender ? 1.55 : 1.65;
          if (usesRanged) {
            human.heldItem =
              eqWeapon === 'crossbow' || human.heldItem === 'crossbow' ? 'crossbow' : 'bow';
          }
          resolveAgentVsAgentAttack(
            human,
            targetEnemy,
            world,
            rng,
            {
              isRanged: usesRanged,
              isMagic: isMageDefender,
              isCivilianTool: false,
              extraAttackBonus: holyWarBonus.attack,
              extraDamageBonus: holyWarBonus.damage,
            },
            emitEvent
          );
          if (targetEnemy.species === 'bandit' && !targetEnemy.alive) {
            handleBanditDefeatedByHuman(world, targetEnemy, rng, false, (t, msg, tgt) =>
              emitEvent?.(t, msg, tgt)
            );
          }
        }
      }
    } else if (dist <= range) {
      human.vx = 0;
      human.vy = 0;
      human.facing = targetEnemy.x >= human.x ? 1 : -1;
      if ((human.combatCooldown ?? 0) <= 0) {
        human.combatCooldown = isTrainedFighter ? 1.4 : 1.55;
        const profTool = getDefaultProfessionTool(human.profession, human);
        human.heldItem = isTrainedFighter
          ? eqWeapon ?? 'spear'
          : profTool !== 'none'
            ? profTool
            : 'axe';
        resolveAgentVsAgentAttack(
          human,
          targetEnemy,
          world,
          rng,
          {
            isRanged: false,
            isCivilianTool: !isTrainedFighter,
            extraAttackBonus: holyWarBonus.attack,
            extraDamageBonus: holyWarBonus.damage,
          },
          emitEvent
        );
        if (targetEnemy.species === 'bandit' && !targetEnemy.alive) {
          handleBanditDefeatedByHuman(world, targetEnemy, rng, false, (t, msg, tgt) =>
            emitEvent?.(t, msg, tgt)
          );
        }
      }
    } else if (isDefender) {
      if (isTrainedFighter) {
        tryWarriorGapCloserCharge(human, targetEnemy, world, dt);
      }
      if (activeDefenseSquad && dist > 110) {
        activeDefenseSquad.getSlotWorldPos(
          human.id,
          targetEnemy.x,
          targetEnemy.y,
          defenseSlotScratch
        );
        moveEntityTowardWithBridge(human, defenseSlotScratch.x, defenseSlotScratch.y, 64, dt, world);
      } else {
        moveEntityTowardWithBridge(human, targetEnemy.x, targetEnemy.y, 64, dt, world);
      }
    }
  }
}

function findGoblinPatrolSpot(
  camp: GoblinCamp,
  world: WorldState,
  rng: () => number
): { x: number; y: number } {
  const tents = getCampTents(world, camp.id);
  const totemsAndBanners = world.structures.filter(
    (s) =>
      s.villageId === camp.id &&
      (s.kind === 'goblin_banner' || s.kind === 'goblin_totem')
  );

  for (let attempt = 0; attempt < 8; attempt++) {
    const angle = rng() * Math.PI * 2;
    const rad = 64 + rng() * 112;
    const x = Math.round(
      Math.max(100, Math.min(world.map.width - 100, camp.centerX + Math.cos(angle) * rad))
    );
    const y = Math.round(
      Math.max(
        MOUNTAIN_BAND_Y + 56,
        Math.min(world.map.height - 100, camp.centerY + Math.sin(angle) * rad * 0.78)
      )
    );
    if (isPointInWater(x, y, world.map, 24)) continue;
    if (isPointInAnyVillageChunk(world, x, y, 40)) continue;
    if (tents.some((t) => Math.hypot(x - t.x, y - t.y) < 76)) continue;
    if (totemsAndBanners.some((s) => Math.hypot(x - s.x, y - s.y) < 42)) continue;
    return { x, y };
  }

  return {
    x: Math.round(camp.centerX),
    y: Math.round(camp.centerY + 46),
  };
}

/**
 * v0.41.2c: Verifica se o `tent_builder` deve pausar obra e coleta de madeira por fome.
 */
export function shouldTentBuilderPauseForHunger(camp: GoblinCamp, goblin: Agent): boolean {
  return (
    goblin.needs.hunger >= GOBLIN_BUILDER_HUNGER_PAUSE ||
    (camp.food === 0 && goblin.needs.hunger >= GOBLIN_BUILDER_FAMINE_HUNGER_PAUSE)
  );
}

/**
 * v0.41.2c / v0.41.2d: Paridade de 2 goblins e sucessão de construtor para tendas incompletas.
 * - Promove 1 adulto quando o acampamento ativo tem >= 2 goblins vivos, sem tendas ou com alguma
 *   tenda incompleta, e sem nenhum `tent_builder` vivo (inclusive em raid/retirada, evitando duplicar o papel).
 * - Prioriza candidatos livres no acampamento (fora de raid/retirada) na ordem:
 *   scavenger comum → warrior comum → fallback comum (protegendo shaman e Nêmesis se houver comum).
 */
export function ensureFoundingTentBuilder(
  world: WorldState,
  camp: GoblinCamp,
  alive: Agent[]
): Agent | null {
  if (camp.state !== 'active' || alive.length < 2) return null;
  const tents = getCampTents(world, camp.id);
  if (tents.length > 0 && tents.every((t) => t.complete)) return null;
  // Qualquer tent_builder vivo (mesmo em raid/retirada) já ocupa o papel e não deve ser duplicado
  if (alive.some((g) => g.goblinRole === 'tent_builder')) return null;

  const pickCandidate = (pool: Agent[]): Agent | null =>
    pool.find((g) => !g.nemesis && g.goblinRole === 'scavenger') ??
    pool.find((g) => !g.nemesis && g.goblinRole === 'warrior') ??
    pool.find((g) => !g.nemesis && g.goblinRole !== 'shaman' && g.goblinRole !== 'hobgoblin') ??
    pool.find((g) => !g.nemesis && g.goblinRole !== 'shaman') ??
    pool.find((g) => g.goblinRole !== 'shaman') ??
    null;

  const adults = alive.filter((g) => g.lifeStage !== 'child');
  if (adults.length === 0) return null;

  const availableAtCamp = adults.filter(
    (g) => g.goblinRaidState !== 'raiding' && g.goblinRaidState !== 'retreating'
  );
  const candidate = pickCandidate(availableAtCamp) ?? pickCandidate(adults);

  if (!candidate) return null;
  candidate.goblinRole = 'tent_builder';
  return candidate;
}

/**
 * Atualização contínua dos goblins e acampamentos a cada tick de simulação.
 */
export function stepGoblinWorld(
  world: WorldState,
  simDt: number,
  rng: () => number,
  emitEvent?: GoblinEventEmitter,
  onHumanDamaged?: (victim: Agent, attacker: Agent) => void,
  onHumanKilled?: (victim: Agent, attacker: Agent) => void
): void {
  if (!getWorldRules(world).goblinsEnabled) return;
  const camps = world.goblinCamps ?? [];

  const isNight = world.time.dayProgress >= 0.8 || world.time.dayProgress < 0.22;

  // 1. Passo dos cooldowns, falas e necessidades de todos os goblins vivos e visíveis
  for (const goblin of world.agents) {
    if (!goblin.alive || goblin.species !== 'goblin' || isNemesisHidden(goblin, world)) continue;
    if ((goblin.combatCooldown ?? 0) > 0) {
      goblin.combatCooldown = Math.max(0, (goblin.combatCooldown ?? 0) - simDt);
    }
    tickRangedShotMovePause(goblin, simDt);
    tickWarriorChargeCooldown(goblin, simDt);
    if (goblin.speech) {
      goblin.speech.timer -= simDt;
      if (goblin.speech.timer <= 0) {
        goblin.speech = null;
      }
    }
    if ((goblin.speechCooldown ?? 0) > 0) {
      goblin.speechCooldown = Math.max(0, (goblin.speechCooldown ?? 0) - simDt);
    }
    if ((goblin.goblinDisorderTimer ?? 0) > 0) {
      goblin.goblinDisorderTimer = Math.max(0, (goblin.goblinDisorderTimer ?? 0) - simDt);
      if (goblin.goblinDisorderTimer === 0 && goblin.goblinRaidState === 'retreating' && !world.activeGoblinRaid) {
        goblin.goblinRaidState = 'idle';
      }
    }
    goblin.needs.hunger = Math.min(100, goblin.needs.hunger + simDt * 0.42);
    const goblinCamp = goblin.goblinCampId
      ? camps.find((c) => c.id === goblin.goblinCampId)
      : undefined;

    // Alimentação autônoma no estoque do acampamento antes da checagem de inanição
    if (goblin.needs.hunger >= 68 && goblinCamp && goblinCamp.state === 'active' && goblinCamp.food >= 1) {
      goblinCamp.food -= 1;
      recordLedgerFlow('food', 'consumed', 'camp_stock', 'external', 1, 'goblin_eat_camp', {
        entityId: goblin.id,
        campId: goblinCamp.id,
        time: world.time,
      });
      goblin.needs.hunger = Math.max(0, goblin.needs.hunger - 48);
    }

    const isStarving = Boolean(
      goblinCamp &&
        goblinCamp.state === 'active' &&
        goblinCamp.food === 0 &&
        goblin.needs.hunger >= GOBLIN_STARVATION_HUNGER_THRESHOLD
    );

    if (goblin.isInsideHouse) {
      goblin.needs.energy = Math.min(100, goblin.needs.energy + simDt * 6.5);
      // Cura dentro da tenda não pode anular o dano real de inanição
      if (!isStarving) {
        goblin.needs.health = Math.min(100, goblin.needs.health + simDt * 2.2);
        syncAgentHpFromHealthPct(goblin);
      }
    } else {
      goblin.needs.energy = Math.max(0, goblin.needs.energy - simDt * 0.55);
    }

    // v0.41.2c: Dano gradual real de inanição apenas em acampamentos ativos (fugitivos seguem isentos)
    if (isStarving) {
      goblin.needs.health = Math.max(
        0,
        goblin.needs.health - simDt * GOBLIN_STARVATION_HP_PCT_PER_SEC
      );
      syncAgentHpFromHealthPct(goblin);
      if (goblin.needs.health <= 0) {
        goblin.alive = false;
        goblin.unconscious = false;
        goblin.deathSaves = null;
        goblin.deathYear = world.time.year;
        goblin.downedByLabel = 'Inanição';
        goblin.vx = 0;
        goblin.vy = 0;
        goblin.hp = 0;
        goblin.needs.health = 0;
        handleAgentLoss(goblin, world, emitEvent ? (t, m, tgt, _crest, opts) => emitEvent(t, m, tgt, opts) : undefined, {
          deathCause: 'starvation',
          rng,
        });
        emitEvent?.(
          'death',
          `${goblin.name} morreu de inanição no ${goblinCamp?.name ?? 'acampamento'}.`,
          { agentId: goblin.id, x: goblin.x, y: goblin.y }
        );
        continue;
      }
    }
  }

  const activeCampIds = new Set(camps.filter((c) => c.state === 'active').map((c) => c.id));
  const fugitiveGoblins = world.agents.filter(
    (g) =>
      g.alive &&
      g.species === 'goblin' &&
      !isNemesisHidden(g, world) &&
      (!g.goblinCampId || !activeCampIds.has(g.goblinCampId))
  );

  if (camps.length === 0 && fugitiveGoblins.length === 0) return;

  // 2. Raid ativo (se houver)
  if (world.activeGoblinRaid) {
    stepGoblinRaid(
      world,
      world.activeGoblinRaid,
      simDt,
      rng,
      emitEvent,
      onHumanDamaged,
      onHumanKilled
    );
  }

  // 3. Rotina local de acampamento para goblins fora de raid
  for (const camp of camps) {
    if (camp.state !== 'active') continue;
    const goblins = getAliveCampGoblins(world, camp.id).filter((g) => !isNemesisHidden(g, world));
    if (goblins.length === 0) continue;

    ensureFoundingTentBuilder(world, camp, goblins);

    const tents = getCampTents(world, camp.id);
    const unfinishedTent = tents.find((t) => !t.complete);
    const minFoodReserve = Math.max(16, Math.ceil(goblins.length * 2.5));

    for (const goblin of goblins) {
      if (!goblin.alive) continue;
      if (goblin.goblinRaidState === 'raiding' || goblin.goblinRaidState === 'retreating') {
        goblinDevourChannelMap.delete(goblin);
        goblinExtendedHuntMap.delete(goblin);
        dropGoblinCarriedCarcass(goblin, world);
        continue;
      }
      if (goblin.isInsideHouse && goblin.nemesis?.mountKind) {
        checkAndTriggerMountDismount(goblin, world, { force: true });
      }
      const campNearbyAllies = goblins.filter(
        (other) =>
          other.id !== goblin.id &&
          other.alive &&
          other.action !== 'retreating' &&
          other.action !== 'fleeing' &&
          Math.hypot(other.x - goblin.x, other.y - goblin.y) <= 165
      ).length;
      const campNearbyHostiles = world.agents.filter(
        (other) =>
          other.alive &&
          !other.unconscious &&
          !other.isInsideHouse &&
          !other.inDungeonId &&
          (other.species === 'human' || other.species === 'bandit') &&
          Math.hypot(other.x - goblin.x, other.y - goblin.y) <= 175
      ).length;
      if (
        (shouldNemesisRetreatEarly(world, goblin) ||
          (campNearbyHostiles > 0 &&
            shouldFactionPersonalityRetreat(world, goblin, campNearbyHostiles, campNearbyAllies))) &&
        Math.hypot(goblin.x - camp.centerX, goblin.y - camp.centerY) > 70
      ) {
        goblinDevourChannelMap.delete(goblin);
        goblinExtendedHuntMap.delete(goblin);
        dropGoblinCarriedCarcass(goblin, world);
        goblin.isInsideHouse = false;
        goblin.action = 'retreating';
        goblin.actionLabel = 'Recuando acuado';
        moveGoblinToward(goblin, camp.centerX, camp.centerY, 64, simDt, world);
        continue;
      }

      const distFromCamp = Math.hypot(goblin.x - camp.centerX, goblin.y - camp.centerY);
      const carriedCarcass = goblinCarcassCarryMap.get(goblin) ?? null;
      const activeExtHunt = goblinExtendedHuntMap.get(goblin) ?? null;
      const goblinHpRatio = goblin.hp / Math.max(1, goblin.maxHp);
      if (
        activeExtHunt &&
        (activeExtHunt.campId !== camp.id ||
          world.elapsedRealSeconds >= activeExtHunt.expiresAtSec ||
          goblinHpRatio < 0.35 ||
          distFromCamp > GOBLIN_EXTENDED_HUNT_MAX_LEASH ||
          camp.food >= GOBLIN_EXTENDED_HUNT_FOOD_THRESHOLD)
      ) {
        goblinExtendedHuntMap.delete(goblin);
      }
      const hasValidExtHunt = goblinExtendedHuntMap.has(goblin);

      // v0.41.4: Leash rígido respeita patrulha de caça estendida (até ~2.480px) e arrasto de carcaça,
      // mantendo recuo imediato por baixa vida (< 35%) ou estouro do teto de segurança.
      const exceedsSafetyLeash =
        (distFromCamp > GOBLIN_EXTENDED_HUNT_MAX_LEASH || (hasValidExtHunt && goblinHpRatio < 0.35)) &&
        !carriedCarcass;
      if (
        exceedsSafetyLeash ||
        (distFromCamp > 560 &&
          goblin.carryingFood === 0 &&
          goblin.carryingWood === 0 &&
          !carriedCarcass &&
          !hasValidExtHunt)
      ) {
        goblinDevourChannelMap.delete(goblin);
        goblinExtendedHuntMap.delete(goblin);
        goblin.isInsideHouse = false;
        goblin.action = goblinHpRatio < 0.35 ? 'retreating' : 'wandering';
        goblin.actionLabel = 'Voltando ao acampamento';
        moveGoblinToward(goblin, camp.centerX, camp.centerY, 62, simDt, world);
        continue;
      }

      // Desordem pós-morte do Hobgoblin Chefe de Guerra: recua para o centro do acampamento
      if ((goblin.goblinDisorderTimer ?? 0) > 0) {
        goblinDevourChannelMap.delete(goblin);
        goblinExtendedHuntMap.delete(goblin);
        dropGoblinCarriedCarcass(goblin, world);
        goblin.isInsideHouse = false;
        goblin.action = 'retreating';
        goblin.actionLabel = 'Em debandada';
        moveGoblinToward(goblin, camp.centerX, camp.centerY, 64, simDt, world);
        continue;
      }

      // v0.41.2: Override tático individual temporário do Sussurro Universal (abaixo de recuo/debandada natural)
      const campGoblinWhisperOv = getActiveWhisperOverride(goblin, world);
      if (campGoblinWhisperOv?.kind === 'repel') {
        goblinDevourChannelMap.delete(goblin);
        goblinExtendedHuntMap.delete(goblin);
        dropGoblinCarriedCarcass(goblin, world);
        goblin.isInsideHouse = false;
        goblin.action = 'fleeing';
        goblin.actionLabel = 'Assustado pelo sussurro';
        const nearHuman = findNearestCombatableHuman(goblin, world, 360);
        const awayX = nearHuman?.x ?? campGoblinWhisperOv.anchorX;
        const awayY = nearHuman?.y ?? campGoblinWhisperOv.anchorY;
        const step = computeSafeRepelStep(world, goblin.x, goblin.y, awayX, awayY, 58 * Math.min(0.25, simDt), {
          waterMargin: 20,
        });
        if (step) {
          goblin.x = step.x;
          goblin.y = step.y;
          if (Math.abs(step.dx) > 0.5) goblin.facing = step.dx >= 0 ? 1 : -1;
        } else {
          goblin.vx = 0;
          goblin.vy = 0;
        }
        continue;
      }

      // Defesa imediata do acampamento dentro do raio territorial (<= 520px do estandarte; inclui escaramuça contra Bandidos)
      const whisperBonusRadius = campGoblinWhisperOv?.kind === 'enrage' ? 120 : campGoblinWhisperOv?.kind === 'alert_taunt' ? 60 : 0;
      const personalityAggroDelta =
        goblin.factionPersonality === 'bloodthirsty'
          ? 45
          : goblin.factionPersonality === 'cowardly'
            ? -20
            : 0;
      const rawIntruder =
        distFromCamp <= 520 + whisperBonusRadius
          ? findNearestCombatableHuman(goblin, world, 280 + whisperBonusRadius + personalityAggroDelta)
          : null;
      const humanIntruder =
        rawIntruder && Math.hypot(rawIntruder.x - camp.centerX, rawIntruder.y - camp.centerY) <= 520 + whisperBonusRadius
          ? rawIntruder
          : null;
      const banditIntruder =
        !humanIntruder && distFromCamp <= 520 + whisperBonusRadius
          ? world.agents.find(
              (a) =>
                a.alive &&
                a.species === 'bandit' &&
                Math.hypot(a.x - goblin.x, a.y - goblin.y) <= 240 + whisperBonusRadius
            ) ?? null
          : null;
      const intruder = humanIntruder ?? banditIntruder;
      if (!intruder && campGoblinWhisperOv?.kind === 'alert_taunt') {
        goblin.isInsideHouse = false;
        goblin.action = 'wandering';
        goblin.actionLabel = 'Em alerta pelo sussurro';
        const dxA = campGoblinWhisperOv.anchorX - goblin.x;
        if (Math.abs(dxA) > 2) goblin.facing = dxA >= 0 ? 1 : -1;
        goblin.vx = 0;
        goblin.vy = 0;
        continue;
      }
      if (intruder) {
        goblinDevourChannelMap.delete(goblin);
        goblinExtendedHuntMap.delete(goblin);
        dropGoblinCarriedCarcass(goblin, world);
        goblin.isInsideHouse = false;
        goblin.action = 'defending';
        goblin.actionLabel = 'Defendendo o acampamento';
        goblin.heldItem = goblin.lifeStage === 'child' ? 'dagger' : getGoblinHeldItem(goblin);
        if (goblin.goblinRole === 'shaman' && tryShamanHealAlly(goblin, world, rng)) {
          continue;
        }
        const isAdultArcher = goblin.lifeStage !== 'child' && goblin.goblinRole === 'archer';
        const isAdultShaman = goblin.lifeStage !== 'child' && goblin.goblinRole === 'shaman';
        const range =
          goblin.lifeStage === 'child'
            ? 38
            : isAdultArcher
              ? 170
              : isAdultShaman
                ? 145
                : 42;
        const dist = Math.hypot(intruder.x - goblin.x, intruder.y - goblin.y);
        if (isAdultArcher) {
          const stance = resolveArcherWeaponStance(goblin, world, { extraTarget: intruder });
          const useDagger = stance === 'dagger';
          if (useDagger) {
            if (dist > 40) {
              moveGoblinToward(goblin, intruder.x, intruder.y, 60, simDt, world);
            } else {
              goblin.vx = 0;
              goblin.vy = 0;
              goblin.facing = intruder.x >= goblin.x ? 1 : -1;
            }
            if (dist <= 40 && (goblin.combatCooldown ?? 0) <= 0) {
              goblin.combatCooldown = 1.45;
              resolveAgentVsAgentAttack(
                goblin,
                intruder,
                world,
                rng,
                { implicitDagger: true, onHumanDamaged, onHumanKilled },
                emitEvent
              );
            }
          } else {
            stepRangedKiting(goblin, intruder.x, intruder.y, range, simDt, world, {
              kiteDist: GOBLIN_ARCHER_KITE_DISTANCE,
              kiteSpeed: 60,
              chaseSpeed: 60,
            });
            if (dist <= range && (goblin.combatCooldown ?? 0) <= 0) {
              goblin.combatCooldown = 1.6;
              goblin.facing = intruder.x >= goblin.x ? 1 : -1;
              resolveAgentVsAgentAttack(
                goblin,
                intruder,
                world,
                rng,
                { isRanged: true, onHumanDamaged, onHumanKilled },
                emitEvent
              );
            }
          }
        } else if (isAdultShaman) {
          stepRangedKiting(goblin, intruder.x, intruder.y, range, simDt, world, {
            kiteDist: 95,
            kiteSpeed: 56,
            chaseSpeed: 60,
          });
          if (dist <= range && (goblin.combatCooldown ?? 0) <= 0) {
            goblin.combatCooldown = 2.1;
            goblin.facing = intruder.x >= goblin.x ? 1 : -1;
            resolveAgentVsAgentAttack(
              goblin,
              intruder,
              world,
              rng,
              { isMagic: true, onHumanDamaged, onHumanKilled },
              emitEvent
            );
          }
        } else {
          if (dist <= range) {
            goblin.vx = 0;
            goblin.vy = 0;
            goblin.facing = intruder.x >= goblin.x ? 1 : -1;
          } else {
            if (goblin.goblinRole === 'warrior' || goblin.goblinRole === 'hobgoblin') {
              tryWarriorGapCloserCharge(goblin, intruder, world, simDt);
            }
            moveGoblinToward(
              goblin,
              intruder.x,
              intruder.y,
              goblin.lifeStage === 'child' ? 54 : 60,
              simDt,
              world
            );
          }
          if (dist <= range && (goblin.combatCooldown ?? 0) <= 0) {
            goblin.combatCooldown = 1.6;
            goblin.facing = intruder.x >= goblin.x ? 1 : -1;
            resolveAgentVsAgentAttack(
              goblin,
              intruder,
              world,
              rng,
              { onHumanDamaged, onHumanKilled },
              emitEvent
            );
          }
        }
        continue;
      }

      // Descanso noturno nas tendas goblins (aproxima pela entrada frontal inferior y + 24)
      if (isNight || goblin.needs.energy < 25) {
        const tent =
          tents.find((t) => t.id === goblin.homeId && t.complete) ??
          tents.find((t) => t.complete);
        if (tent) {
          goblin.homeId = tent.id;
          if (goblin.isInsideHouse) {
            goblin.action = 'resting';
            goblin.vx = 0;
            goblin.vy = 0;
            if (!isNight && goblin.needs.energy >= 88) {
              goblin.isInsideHouse = false;
            }
            continue;
          }
          const dTent = moveGoblinToward(goblin, tent.x, tent.y + 24, 52, simDt, world);
          if (dTent <= 28) {
            goblin.isInsideHouse = true;
            goblin.action = 'resting';
            goblin.vx = 0;
            goblin.vy = 0;
          }
          continue;
        }
      } else if (goblin.isInsideHouse) {
        goblin.isInsideHouse = false;
      }

      // Xamã cura feridos no acampamento ou realiza ritual diante do Totem Tribal
      if (goblin.goblinRole === 'shaman') {
        if (tryShamanHealAlly(goblin, world, rng)) {
          goblin.action = 'healing';
          continue;
        }
        const totem = world.structures.find(
          (s) => s.kind === 'goblin_totem' && s.villageId === camp.id
        );
        if (totem && goblins.some((g) => (g.goblinRitualBuffUntilDay ?? -1) < world.time.totalDays)) {
          const dTotem = moveGoblinToward(goblin, totem.x, totem.y + 20, 44, simDt, world);
          goblin.action = 'ritual';
          goblin.actionLabel = 'Ritual xamânico';
          if (dTotem <= 30) {
            goblin.vx = 0;
            goblin.vy = 0;
            goblin.actionTimer += simDt;
            if (goblin.actionTimer >= 2.2) {
              goblin.actionTimer = 0;
              for (const ally of goblins) {
                ally.goblinRitualBuffUntilDay = world.time.totalDays + 2;
              }
              pushVisualEffectCue(world, {
                kind: 'heal_sparkle',
                x: totem.x,
                y: totem.y - 24,
                color: '#A855F7',
              });
              pushCombatTextCue(world, {
                x: totem.x,
                y: totem.y - 38,
                text: 'Bênção do Totem',
                outcome: 'heal',
              });
            }
          }
          continue;
        }
      }

      // Construtor de Tendas: ergue tenda pendente ou inicia nova tenda se precisar de abrigo
      // (pausado quando atinge os limites combinados de fome)
      const builderPausedForHunger =
        goblin.goblinRole === 'tent_builder' && shouldTentBuilderPauseForHunger(camp, goblin);
      if (goblin.goblinRole === 'tent_builder' && !builderPausedForHunger) {
        if (unfinishedTent) {
          goblin.action = 'building';
          goblin.heldItem = 'hammer';
          const d = moveGoblinToward(goblin, unfinishedTent.x, unfinishedTent.y + 24, 52, simDt, world);
          if (d <= 36) {
            goblin.vx = 0;
            goblin.vy = 0;
            goblin.actionProgress += simDt * 5.2;
            unfinishedTent.buildProgress = Math.min(100, unfinishedTent.buildProgress + simDt * 18);
            if (unfinishedTent.buildProgress >= 100) {
              unfinishedTent.complete = true;
              goblin.tasksCompleted += 1;
              goblin.thought = `Concluiu a ${unfinishedTent.name}!`;
              pushVisualEffectCue(world, {
                kind: 'build_dust',
                x: unfinishedTent.x,
                y: unfinishedTent.y,
              });
            }
          }
          continue;
        }

        if (
          camp.wood >= GOBLIN_TENT_WOOD_COST &&
          tents.length < GOBLIN_CAMP_MAX_TENTS &&
          goblins.length >= tents.length * 2
        ) {
          const tSite = findGoblinTentSite(camp, world, rng);
          if (tSite) {
            camp.wood -= GOBLIN_TENT_WOOD_COST;
            recordLedgerFlow('wood', 'consumed', 'camp_stock', 'external', GOBLIN_TENT_WOOD_COST, 'goblin_build_tent', {
              entityId: goblin.id,
              campId: camp.id,
              time: world.time,
            });
            clearNaturalObstaclesInFootprint(world, tSite.x, tSite.y, 'goblin_tent');
            world.structures.push({
              id: `str_${world.nextId++}`,
              kind: 'goblin_tent',
              name: `Tenda Goblin #${camp.nextTentNumber++}`,
              villageId: camp.id,
              x: tSite.x,
              y: tSite.y,
              buildProgress: 10,
              complete: false,
              level: 1,
              targetLevel: 1,
              upgrading: false,
              capacity: GOBLIN_TENT_CAPACITY,
              roofColor: '#7B603F',
              woodTone: '#5A3E29',
              variant: tents.length % 2,
            });
            continue;
          }
        }
      }

      // Catador goblin coleta bolsinhas elegíveis (exceto bolsinhas com item de missão);
      // qualquer adulto goblin também recolhe bolsinhas com item valioso/relíquia perto do acampamento
      if (goblin.lifeStage !== 'child' && Array.isArray(world.lootPouches) && world.lootPouches.length > 0) {
        const isScavenger = goblin.goblinRole === 'scavenger';
        const nearbyPouch = world.lootPouches.find((p) => {
          if (!isLootPouchEligibleForGoblin(p)) return false;
          const isValuable =
            isValuableCraftedItem(p.craftedItem) ||
            Boolean(p.specialItem && !p.specialItem.id.startsWith('eff_'));
          if (!isScavenger && !isValuable) return false;
          const radius = isScavenger ? 680 : 220;
          return Math.hypot(p.x - camp.centerX, p.y - camp.centerY) <= radius;
        });
        if (nearbyPouch) {
          goblin.action = 'foraging';
          goblin.actionLabel = 'Saqueando espólio';
          if (isScavenger && !goblin.equippedValuableItems?.weapon) {
            goblin.heldItem = 'dagger';
          }
          const dPouch = moveGoblinToward(goblin, nearbyPouch.x, nearbyPouch.y, 56, simDt, world);
          if (dPouch <= 26) {
            collectLootPouchByGoblin(goblin, nearbyPouch, camp, world, rng, {
              mode: 'camp',
              emitEvent,
            });
          }
          continue;
        }
      }

      // Entrega de carne/madeira coletada ou carcaça arrastada ao acampamento
      // (construtor pausado por fome entrega comida já carregada, preservando carga parcial de lenha)
      const deliverFoodForHunger = builderPausedForHunger && goblin.carryingFood > 0;
      const carcassCarryNow = goblinCarcassCarryMap.get(goblin) ?? null;
      if (
        Boolean(carcassCarryNow) ||
        goblin.carryingFood >= 2 ||
        (!builderPausedForHunger && goblin.carryingWood >= 3) ||
        deliverFoodForHunger
      ) {
        goblin.action = 'delivering';
        const deliveringWood =
          !carcassCarryNow && !deliverFoodForHunger && goblin.carryingWood > 0 && goblin.carryingFood < 2;
        goblin.actionLabel = carcassCarryNow
          ? `Arrastando carcaça de ${GOBLIN_CARCASS_SPECIES_LABEL[carcassCarryNow.species] ?? carcassCarryNow.species}`
          : deliveringWood
            ? 'Levando lenha ao acampamento'
            : 'Levando carne ao acampamento';
        goblin.heldItem = deliveringWood ? 'wood' : 'food';
        const moveSpeed = carcassCarryNow ? Math.max(32, Math.round(54 * carcassCarryNow.speedMult)) : 54;
        const dHome = moveGoblinToward(goblin, camp.centerX, camp.centerY + 16, moveSpeed, simDt, world);
        if (dHome <= 36) {
          if (goblin.carryingFood > 0) {
            const carriedF = goblin.carryingFood;
            const prevFood = camp.food;
            camp.food = Math.min(80, camp.food + carriedF);
            const acceptedF = camp.food - prevFood;
            if (acceptedF > 0) {
              recordLedgerFlow('food', 'transfer', 'agent_carry', 'camp_stock', acceptedF, 'goblin_deliver_food', {
                entityId: goblin.id,
                campId: camp.id,
                time: world.time,
              });
            }
            if (carriedF - acceptedF > 0) {
              recordLedgerFlow('food', 'discarded_overflow', 'agent_carry', 'external', carriedF - acceptedF, 'goblin_camp_food_cap', {
                entityId: goblin.id,
                campId: camp.id,
                time: world.time,
              });
            }
            goblin.carryingFood = 0;
            goblin.carryingMeat = false;
          }
          goblinCarcassCarryMap.delete(goblin);
          goblinExtendedHuntMap.delete(goblin);
          if (!builderPausedForHunger && goblin.carryingWood > 0) {
            const carriedW = goblin.carryingWood;
            const prevWood = camp.wood;
            camp.wood = Math.min(60, camp.wood + carriedW);
            const acceptedW = camp.wood - prevWood;
            if (acceptedW > 0) {
              recordLedgerFlow('wood', 'transfer', 'agent_carry', 'camp_stock', acceptedW, 'goblin_deliver_wood', {
                entityId: goblin.id,
                campId: camp.id,
                time: world.time,
              });
            }
            if (carriedW - acceptedW > 0) {
              recordLedgerFlow('wood', 'discarded_overflow', 'agent_carry', 'external', carriedW - acceptedW, 'goblin_camp_wood_cap', {
                entityId: goblin.id,
                campId: camp.id,
                time: world.time,
              });
            }
            goblin.carryingWood = 0;
          }
          goblin.tasksCompleted += 1;
          goblin.action = 'wandering';
          goblin.actionLabel =
            goblin.lifeStage === 'child' ? 'Rondando o acampamento' : 'Patrulhando o acampamento';
        }
        continue;
      }

      // Ecologia estritamente carnívora: NUNCA colhe frutas, ervas nem minérios!
      // Prioridade 1: Caça ativa à fauna (local <= 720px; patrulha estendida <= 2200px em escassez)
      // Prioridade 2: Devorar carcaças frescas (world.corpses) com escala por espécie
      const needsMeat = camp.food < minFoodReserve || goblin.needs.hunger >= 55;
      const canHuntCarnivore =
        goblin.lifeStage === 'child' ||
        goblin.goblinRole === 'scavenger' ||
        goblin.goblinRole === 'warrior' ||
        goblin.goblinRole === 'archer' ||
        (goblin.goblinRole === 'tent_builder' && (camp.food < 10 || builderPausedForHunger));

      const isGoblinRangedHunter =
        goblin.lifeStage !== 'child' && goblin.goblinRole === 'archer';
      const isGoblinBearCombatant =
        goblin.lifeStage !== 'child' &&
        (goblin.goblinRole === 'warrior' ||
          goblin.goblinRole === 'archer' ||
          goblin.goblinRole === 'hobgoblin');

      const canGoblinTargetAnimal = (an: (typeof world.animals)[number]): boolean => {
        if (an.state === 'dead' || an.health <= 0) return false;
        // Aves voando só podem ser caçadas por arqueiros goblins
        if (isAnimalAirborne(an) && !isGoblinRangedHunter) return false;
        if (an.species === 'bear') {
          const bearHealthy = an.health >= an.maxHealth * 0.5;
          if (!isGoblinBearCombatant) return false;
          const bearNearCamp = Math.hypot(an.x - camp.centerX, an.y - camp.centerY) < 260;
          if (bearHealthy) {
            if (bearNearCamp && goblin.hp >= goblin.maxHp * 0.5) return true;
            if (goblin.hp < goblin.maxHp * 0.75) return false;
            const healthyPartner = goblins.some(
              (ally) =>
                ally.id !== goblin.id &&
                ally.alive &&
                ally.lifeStage !== 'child' &&
                (ally.goblinRole === 'warrior' ||
                  ally.goblinRole === 'archer' ||
                  ally.goblinRole === 'hobgoblin') &&
                ally.hp >= ally.maxHp * 0.75 &&
                (Math.hypot(ally.x - goblin.x, ally.y - goblin.y) <= 320 ||
                  Math.hypot(ally.x - an.x, ally.y - an.y) <= 320)
            );
            return healthyPartner;
          }
          return goblin.hp >= goblin.maxHp * 0.5;
        }
        return true;
      };

      if (needsMeat && canHuntCarnivore) {
        // Prioridade 1A: Caça local (<= 720px do acampamento)
        let bestAnimal: (typeof world.animals)[number] | null = null;
        let bestAnimalDist = 1500;
        let usingExtendedHunt = false;
        for (const an of world.animals) {
          if (!canGoblinTargetAnimal(an)) continue;
          const dCamp = Math.hypot(an.x - camp.centerX, an.y - camp.centerY);
          if (dCamp > 720) continue;
          const dGob = Math.hypot(an.x - goblin.x, an.y - goblin.y);
          if (dGob < bestAnimalDist) {
            bestAnimalDist = dGob;
            bestAnimal = an;
          }
        }

        // Prioridade 1B (v0.41.4): Patrulha de caça estendida (até 1 chunk vizinho = 2200px)
        // Somente em escassez (camp.food < 12 e zero presas em 720px), máx. 2 adultos por acampamento,
        // e ignorando presas dentro de 700px de qualquer vila.
        if (
          !bestAnimal &&
          goblin.lifeStage !== 'child' &&
          goblin.hp >= goblin.maxHp * 0.35 &&
          camp.food < GOBLIN_EXTENDED_HUNT_FOOD_THRESHOLD
        ) {
          const activeExtHunters = goblins.filter(
            (g) => g.id !== goblin.id && goblinExtendedHuntMap.get(g)?.campId === camp.id
          ).length;
          const alreadyExtHunter = goblinExtendedHuntMap.get(goblin)?.campId === camp.id;
          if (alreadyExtHunter || activeExtHunters < GOBLIN_EXTENDED_HUNT_MAX_HUNTERS_PER_CAMP) {
            let bestExtDist = GOBLIN_EXTENDED_HUNT_RADIUS + 400;
            for (const an of world.animals) {
              if (!canGoblinTargetAnimal(an)) continue;
              const dCamp = Math.hypot(an.x - camp.centerX, an.y - camp.centerY);
              if (dCamp <= 720 || dCamp > GOBLIN_EXTENDED_HUNT_RADIUS) continue;
              if (
                world.villages.length > 0 &&
                getNearestVillageDistance(world, an.x, an.y) < GOBLIN_EXTENDED_HUNT_VILLAGE_BUFFER
              ) {
                continue;
              }
              const dGob = Math.hypot(an.x - goblin.x, an.y - goblin.y);
              if (dGob < bestExtDist) {
                bestExtDist = dGob;
                bestAnimal = an;
                usingExtendedHunt = true;
              }
            }
          }
        }

        if (bestAnimal) {
          if (usingExtendedHunt) {
            goblinExtendedHuntMap.set(goblin, {
              campId: camp.id,
              animalId: bestAnimal.id,
              targetX: bestAnimal.x,
              targetY: bestAnimal.y,
              expiresAtSec: world.elapsedRealSeconds + 45,
            });
          } else {
            goblinExtendedHuntMap.delete(goblin);
          }
          goblin.action = 'hunting';
          goblin.actionLabel = usingExtendedHunt ? 'Em patrulha de caça' : 'Caçando presa';
          goblin.heldItem = goblin.lifeStage === 'child' ? 'dagger' : getGoblinHeldItem(goblin);
          const huntRange =
            goblin.lifeStage === 'child'
              ? 36
              : goblin.goblinRole === 'archer'
                ? 150
                : 42;
          const dAn = moveGoblinToward(
            goblin,
            bestAnimal.x,
            bestAnimal.y,
            goblin.lifeStage === 'child' ? 54 : 58,
            simDt,
            world
          );
          if (dAn <= huntRange) {
            goblin.vx = 0;
            goblin.vy = 0;
            goblin.facing = bestAnimal.x >= goblin.x ? 1 : -1;
            if ((goblin.combatCooldown ?? 0) <= 0) {
              // Guardrail defensivo: melee jamais atinge ave em voo
              if (isAnimalAirborne(bestAnimal) && !isGoblinRangedHunter) {
                continue;
              }
              goblin.combatCooldown = 1.4;
              if (isGoblinRangedHunter) {
                const aimY = bestAnimal.y - 10 - (bestAnimal.altitude ?? 0);
                pushVisualEffectCue(world, {
                  kind: 'arrow_shot',
                  x: goblin.x + goblin.facing * 8,
                  y: goblin.y - 22,
                  toX: bestAnimal.x,
                  toY: aimY,
                  direction: goblin.facing,
                });
              }
              const dmg = goblin.lifeStage === 'child' ? 4 : goblin.goblinRole === 'warrior' ? 9 : 7;
              bestAnimal.health = Math.max(0, bestAnimal.health - dmg);
              bestAnimal.hitAnimTimer = 0.25;
              if (bestAnimal.health <= 0) {
                bestAnimal.state = 'dead';
                bestAnimal.altitude = 0;
                bestAnimal.flightTimer = 0;
                const meatGain = getGoblinAnimalMeatYield(bestAnimal.species);
                const heavyCarcass = isGoblinCarcassCarrySpecies(bestAnimal.species);
                bestAnimal.fadeTimer = heavyCarcass ? 0.2 : 14;
                goblin.carryingFood += meatGain;
                recordLedgerFlow('food', 'created', 'external', 'agent_carry', meatGain, 'goblin_hunt', {
                  entityId: goblin.id,
                  campId: camp.id,
                  time: world.time,
                });
                goblin.carryingMeat = true;
                goblin.needs.hunger = Math.max(0, goblin.needs.hunger - 24);
                goblinExtendedHuntMap.delete(goblin);
                if (heavyCarcass) {
                  goblinCarcassCarryMap.set(goblin, {
                    species: bestAnimal.species,
                    meat: meatGain,
                    speedMult: getGoblinCarcassDragSpeedMult(bestAnimal.species),
                  });
                }
                pushCombatTextCue(world, {
                  x: bestAnimal.x,
                  y: bestAnimal.y - 22,
                  text: `+${meatGain} carne`,
                  outcome: 'hit',
                });
              } else if (isFlightCapableBirdSpecies(bestAnimal.species)) {
                bestAnimal.state = 'fleeing';
                bestAnimal.flightTimer = Math.max(
                  bestAnimal.flightTimer ?? 0,
                  3.2 + rng() * 1.3
                );
                bestAnimal.altitude = Math.max(bestAnimal.altitude ?? 0, 10);
                bestAnimal.stateTimer = 2.6;
              } else if (bestAnimal.species === 'bear' || bestAnimal.species === 'boar') {
                bestAnimal.aggroTargetId = goblin.id;
                bestAnimal.state = 'fighting';
                bestAnimal.stateTimer = 4.5;
              }
            }
          }
          continue;
        } else {
          goblinExtendedHuntMap.delete(goblin);
        }

        // Prioridade 2: Consumo de carcaças frescas em world.corpses (carne proporcional ao subKind/kind)
        const consumedSet = new Set(world.consumedCorpseIds ?? []);
        let bestCorpseIdx = -1;
        let bestCorpseDist = 560;
        const corpsesList = world.corpses ?? [];
        for (let ci = 0; ci < corpsesList.length; ci++) {
          const c = corpsesList[ci];
          const corpseKey = c.entityId || c.id;
          if (consumedSet.has(corpseKey) || consumedSet.has(c.id)) continue;
          const dCamp = Math.hypot(c.x - camp.centerX, c.y - camp.centerY);
          if (dCamp > 560) continue;
          const dGob = Math.hypot(c.x - goblin.x, c.y - goblin.y);
          if (dGob < bestCorpseDist) {
            bestCorpseDist = dGob;
            bestCorpseIdx = ci;
          }
        }

        if (bestCorpseIdx >= 0) {
          const corpse = corpsesList[bestCorpseIdx];
          goblin.action = 'foraging';
          goblin.actionLabel = 'Devorando carcaça';
          goblin.heldItem = 'dagger';
          const dCorpse = moveGoblinToward(goblin, corpse.x, corpse.y, 54, simDt, world);
          if (dCorpse <= 30) {
            corpsesList.splice(bestCorpseIdx, 1);
            world.consumedCorpseIds = world.consumedCorpseIds ?? [];
            const corpseKey = corpse.entityId || corpse.id;
            if (!world.consumedCorpseIds.includes(corpseKey)) {
              world.consumedCorpseIds.push(corpseKey);
              if (world.consumedCorpseIds.length > 32) {
                world.consumedCorpseIds.splice(0, world.consumedCorpseIds.length - 32);
              }
            }
            const corpseMeat = getGoblinCorpseMeatYield(corpse);
            goblin.needs.hunger = Math.max(0, goblin.needs.hunger - 45);
            goblin.carryingFood += corpseMeat;
            recordLedgerFlow('food', 'created', 'external', 'agent_carry', corpseMeat, 'goblin_corpse_harvest', {
              entityId: goblin.id,
              campId: camp.id,
              time: world.time,
            });
            goblin.carryingMeat = true;
            pushCombatTextCue(world, {
              x: corpse.x,
              y: corpse.y - 18,
              text: `+${corpseMeat} carne`,
              outcome: 'hit',
            });
          }
          continue;
        }
      }

      // Prioridade 3 carnívora (100% determinística, sem consumir rng global):
      // Se o acampamento está faminto (camp.food <= 2), goblin adulto com fome >= 75 e sem presas (720px) nem carcaças (560px),
      // caminha até a jaula e canaliza 2.5s (interrompível) para devorar prisioneiro (+GOBLIN_CAPTIVE_DEVOUR_FOOD = 16).
      // Prioridade 4 (v0.41.4): Canibalismo de desespero extremo (camp.food === 0, >= 2 adultos, sem presa/carcaça/cativo,
      // fome >= 90 ou hp <= 60% em inanição, cooldown 4d, +6 com teto <= 10 e bloqueio de recrutamento por 6d).
      if (
        goblin.lifeStage !== 'child' &&
        camp.food <= 2 &&
        goblin.needs.hunger >= 75
      ) {
        const hasNearbyAnimal = world.animals.some(
          (an) =>
            canGoblinTargetAnimal(an) &&
            Math.hypot(an.x - camp.centerX, an.y - camp.centerY) <= 720
        );
        const consumedCorpseSet = new Set(world.consumedCorpseIds ?? []);
        const hasNearbyCorpse = (world.corpses ?? []).some(
          (c) =>
            !consumedCorpseSet.has(c.entityId || c.id) &&
            !consumedCorpseSet.has(c.id) &&
            Math.hypot(c.x - camp.centerX, c.y - camp.centerY) <= 560
        );

        if (!hasNearbyAnimal && !hasNearbyCorpse) {
          const occupiedCages: Array<{ cage: Structure; captive: Agent; daysCaptive: number }> = [];
          for (const st of world.structures) {
            if (st.kind !== 'goblin_cage' || st.villageId !== camp.id || !st.captiveAgentId) continue;
            const cap = world.agents.find((a) => a.id === st.captiveAgentId && a.alive);
            if (!cap) continue;
            const daysCaptive = world.time.totalDays - (st.captiveSinceDay ?? world.time.totalDays);
            occupiedCages.push({ cage: st, captive: cap, daysCaptive });
          }

          if (occupiedCages.length > 0) {
            const adultFemaleCount = occupiedCages.filter(
              (entry) => entry.captive.gender === 'female' && entry.captive.lifeStage === 'adult'
            ).length;

            const graceEligible = occupiedCages.filter(
              (entry) =>
                entry.daysCaptive >= 1 || (camp.food === 0 && goblin.needs.hunger >= 88)
            );

            // Prioriza prisioneiros não-fêmeas / excedentes; única mulher adulta só é devorada em fome crítica (food === 0 && hunger >= 84)
            const nonSoleBreeding = graceEligible.filter(
              (entry) =>
                !(
                  entry.captive.gender === 'female' &&
                  entry.captive.lifeStage === 'adult' &&
                  adultFemaleCount === 1
                )
            );
            const targetPool =
              nonSoleBreeding.length > 0
                ? nonSoleBreeding
                : camp.food === 0 && goblin.needs.hunger >= 84
                  ? graceEligible
                  : [];

            if (targetPool.length > 0) {
              targetPool.sort((a, b) => {
                if (b.daysCaptive !== a.daysCaptive) return b.daysCaptive - a.daysCaptive;
                const dA = Math.hypot(a.cage.x - goblin.x, a.cage.y - goblin.y);
                const dB = Math.hypot(b.cage.x - goblin.x, b.cage.y - goblin.y);
                if (Math.abs(dA - dB) > 0.5) return dA - dB;
                return a.cage.id.localeCompare(b.cage.id);
              });

              const { cage, captive } = targetPool[0];
              goblin.action = 'foraging';
              goblin.actionLabel = 'Devorando prisioneiro';
              goblin.heldItem = 'dagger';
              const dCage = moveGoblinToward(goblin, cage.x, cage.y, 54, simDt, world);
              if (dCage <= 36) {
                goblin.vx = 0;
                goblin.vy = 0;
                goblin.facing = cage.x >= goblin.x ? 1 : -1;
                const prevChannel = goblinDevourChannelMap.get(goblin);
                const nextProgress =
                  prevChannel &&
                  prevChannel.cageId === cage.id &&
                  prevChannel.captiveId === captive.id
                    ? prevChannel.progress + simDt
                    : simDt;
                if (nextProgress >= GOBLIN_DEVOUR_CHANNEL_SECONDS) {
                  for (const gAlly of goblins) {
                    const ch = goblinDevourChannelMap.get(gAlly);
                    if (ch && ch.cageId === cage.id) {
                      goblinDevourChannelMap.delete(gAlly);
                    }
                  }
                  cage.captiveAgentId = null;
                  cage.captiveSinceDay = null;
                  captive.captiveInStructureId = null;
                  captive.alive = false;
                  captive.unconscious = false;
                  captive.deathSaves = null;
                  captive.deathYear = world.time.year;
                  captive.downedByLabel = `Devorado(a) pelos goblins de ${camp.name}`;
                  captive.vx = 0;
                  captive.vy = 0;
                  captive.hp = 0;
                  captive.needs.health = 0;
                  handleAgentLoss(captive, world, emitEvent ? (t, m, tgt, _crest, opts) => emitEvent(t, m, tgt, opts) : undefined, { deathCause: 'captive', rng });
                  onHumanKilled?.(captive, goblin);
                  emitEvent?.(
                    'death',
                    `Famintos e sem caça, os goblins do ${camp.name} devoraram ${captive.name} na jaula!`,
                    { agentId: captive.id, structureId: cage.id, x: cage.x, y: cage.y }
                  );
                  const prevCapFood = camp.food;
                  camp.food = Math.min(80, camp.food + GOBLIN_CAPTIVE_DEVOUR_FOOD);
                  const acceptedCapFood = camp.food - prevCapFood;
                  if (acceptedCapFood > 0) {
                    recordLedgerFlow('food', 'created', 'external', 'camp_stock', acceptedCapFood, 'goblin_captive_devour', {
                      campId: camp.id,
                      entityId: goblin.id,
                      time: world.time,
                    });
                  }
                  goblin.needs.hunger = Math.max(0, goblin.needs.hunger - 55);
                  for (const ally of goblins) {
                    if (ally.id === goblin.id || !ally.alive) continue;
                    if (Math.hypot(ally.x - cage.x, ally.y - cage.y) <= 220) {
                      ally.needs.hunger = Math.max(0, ally.needs.hunger - 30);
                    }
                  }
                  pushCombatTextCue(world, {
                    x: cage.x,
                    y: cage.y - 24,
                    text: `+${GOBLIN_CAPTIVE_DEVOUR_FOOD} carne`,
                    outcome: 'hit',
                  });
                  expireRescueQuestsForLostCage(
                    world,
                    cage,
                    captive.id,
                    captive.name,
                    'prisioneiro devorado pelos goblins famintos',
                    emitEvent
                  );
                  goblin.action = 'wandering';
                  goblin.actionLabel = 'Patrulhando o acampamento';
                } else {
                  goblinDevourChannelMap.set(goblin, {
                    cageId: cage.id,
                    captiveId: captive.id,
                    progress: nextProgress,
                  });
                }
              } else {
                goblinDevourChannelMap.delete(goblin);
              }
              continue;
            }
          } else {
            // Prioridade 4: Canibalismo de desespero extremo (sem presa, sem carcaça, sem cativo)
            const isCriticalFamine =
              goblin.needs.hunger >= 90 ||
              (goblin.hp <= goblin.maxHp * 0.6 &&
                goblin.needs.hunger >= GOBLIN_STARVATION_HUNGER_THRESHOLD);
            const cannibalismCooldownOk =
              camp.lastCannibalismDay == null ||
              world.time.totalDays - camp.lastCannibalismDay >= GOBLIN_CANNIBALISM_COOLDOWN_DAYS;
            const aliveAdultsInCamp = goblins.filter(
              (g) => g.alive && g.lifeStage !== 'child'
            );

            if (
              camp.food === 0 &&
              isCriticalFamine &&
              cannibalismCooldownOk &&
              aliveAdultsInCamp.length >= 2
            ) {
              const victimCandidates = aliveAdultsInCamp.filter(
                (v) =>
                  v.id !== goblin.id &&
                  v.goblinRole !== 'hobgoblin' &&
                  !v.nemesis &&
                  v.goblinRaidState !== 'raiding' &&
                  v.goblinRaidState !== 'retreating' &&
                  v.action !== 'defending' &&
                  v.action !== 'raiding' &&
                  Math.hypot(v.x - camp.centerX, v.y - camp.centerY) <= 320
              );

              if (victimCandidates.length > 0) {
                victimCandidates.sort((a, b) => {
                  const hpRatioA = a.hp / Math.max(1, a.maxHp);
                  const hpRatioB = b.hp / Math.max(1, b.maxHp);
                  if (Math.abs(hpRatioA - hpRatioB) > 0.01) return hpRatioA - hpRatioB;
                  if (Math.abs(b.needs.hunger - a.needs.hunger) > 0.5) {
                    return b.needs.hunger - a.needs.hunger;
                  }
                  return a.id.localeCompare(b.id);
                });

                const victim = victimCandidates[0];
                goblin.action = 'foraging';
                goblin.actionLabel = 'Canibalismo em desespero';
                goblin.heldItem = 'dagger';
                const dVictim = moveGoblinToward(goblin, victim.x, victim.y, 56, simDt, world);
                if (dVictim <= 34) {
                  goblin.vx = 0;
                  goblin.vy = 0;
                  goblin.facing = victim.x >= goblin.x ? 1 : -1;
                  // Abate sem gerar loot_pouch nem crédito de abate para humanos/guilda
                  goblinDevourChannelMap.delete(victim);
                  goblinCarcassCarryMap.delete(victim);
                  goblinExtendedHuntMap.delete(victim);
                  victim.alive = false;
                  victim.hp = 0;
                  victim.needs.health = 0;
                  victim.vx = 0;
                  victim.vy = 0;
                  victim.unconscious = false;
                  victim.deathSaves = null;
                  victim.deathYear = world.time.year;
                  victim.lootDroppedOnDeath = true;
                  if (victim.carryingFood > 0) {
                    recordLedgerFlow('food', 'discarded_overflow', 'agent_carry', 'external', victim.carryingFood, 'cannibalism_victim_carry', {
                      entityId: victim.id,
                      campId: camp.id,
                      time: world.time,
                    });
                  }
                  victim.carryingFood = 0;
                  victim.carryingMeat = false;
                  victim.downedByLabel = `Devorado em fome extrema no ${camp.name}`;

                  const prevCannFood = camp.food;
                  camp.food = Math.min(
                    GOBLIN_CANNIBALISM_FOOD_CAP,
                    camp.food + GOBLIN_CANNIBALISM_FOOD_GAIN
                  );
                  const gainedCannFood = camp.food - prevCannFood;
                  if (gainedCannFood > 0) {
                    recordLedgerFlow('food', 'created', 'external', 'camp_stock', gainedCannFood, 'goblin_cannibalism', {
                      campId: camp.id,
                      entityId: goblin.id,
                      time: world.time,
                    });
                  }
                  camp.lastCannibalismDay = world.time.totalDays;
                  goblin.needs.hunger = Math.max(0, goblin.needs.hunger - 55);
                  for (const ally of goblins) {
                    if (ally.id === goblin.id || ally.id === victim.id || !ally.alive) continue;
                    if (Math.hypot(ally.x - victim.x, ally.y - victim.y) <= 240) {
                      ally.needs.hunger = Math.max(0, ally.needs.hunger - 25);
                    }
                  }
                  pushCombatTextCue(world, {
                    x: victim.x,
                    y: victim.y - 22,
                    text: `+${GOBLIN_CANNIBALISM_FOOD_GAIN} carne`,
                    outcome: 'hit',
                  });
                  withBackstageCause(
                    'goblins',
                    'goblin_cannibalism',
                    {
                      actorId: goblin.id,
                      targetId: victim.id,
                      time: world.time,
                      summary: `${camp.name} recorreu ao canibalismo contra ${victim.name}`,
                      data: { campId: camp.id, foodGain: GOBLIN_CANNIBALISM_FOOD_GAIN },
                    },
                    () => {
                      emitEvent?.(
                        'death',
                        `Em fome extrema e sem caça, o ${camp.name} recorreu ao canibalismo contra ${victim.name} para sobreviver.`,
                        { x: victim.x, y: victim.y }
                      );
                    }
                  );
                  goblin.action = 'wandering';
                  goblin.actionLabel = 'Patrulhando o acampamento';
                }
                continue;
              }
            }
          }
        }
      }
      goblinDevourChannelMap.delete(goblin);

      // Coleta de madeira para tendas (estritamente árvores adultas — jamais frutas, ervas ou minérios)
      // (pausada também para tent_builder quando atinge os limites combinados de fome)
      if (
        goblin.lifeStage !== 'child' &&
        (goblin.goblinRole === 'scavenger' ||
          (goblin.goblinRole === 'tent_builder' && !builderPausedForHunger))
      ) {
        const needWoodForTent =
          Boolean(unfinishedTent) ||
          (tents.length < GOBLIN_CAMP_MAX_TENTS &&
            goblins.length >= tents.length * 2 &&
            camp.wood < GOBLIN_TENT_WOOD_COST);
        const wantsWood =
          needWoodForTent ||
          (goblin.goblinRole === 'tent_builder' && camp.wood < 12) ||
          (goblin.goblinRole === 'scavenger' && camp.food >= minFoodReserve && camp.wood < 12);

        if (wantsWood) {
          const treeRes = world.resources.find(
            (r) =>
              r.amount > 0 &&
              r.kind === 'tree' &&
              r.treeStage === 'adult' &&
              Math.hypot(r.x - camp.centerX, r.y - camp.centerY) <= 460
          );
          if (treeRes) {
            goblin.action = 'chopping';
            goblin.actionLabel = 'Cortando lenha';
            goblin.heldItem = 'axe';
            const dRes = moveGoblinToward(goblin, treeRes.x, treeRes.y + 12, 52, simDt, world);
            if (dRes <= 34) {
              goblin.vx = 0;
              goblin.vy = 0;
              goblin.actionTimer += simDt;
              goblin.actionProgress += simDt * 4.5;
              if (goblin.actionTimer >= 2.8) {
                goblin.actionTimer = 0;
                treeRes.amount = Math.max(0, treeRes.amount - 1);
                goblin.carryingWood += 3;
                recordLedgerFlow('wood', 'created', 'external', 'agent_carry', 3, 'goblin_chop_wood', {
                  entityId: goblin.id,
                  campId: camp.id,
                  time: world.time,
                });
              }
            }
            continue;
          }
        }
      }

      // Patrulha local ao redor do estandarte (evitando subir em tendas, totem ou estandarte)
      goblin.action = 'wandering';
      goblin.actionLabel =
        goblin.lifeStage === 'child' ? 'Rondando o acampamento' : 'Patrulhando o acampamento';
      goblin.heldItem = goblin.lifeStage === 'child' ? 'dagger' : getGoblinHeldItem(goblin);
      if (
        !goblin.targetPos ||
        Math.hypot(goblin.targetPos.x - goblin.x, goblin.targetPos.y - goblin.y) < 16
      ) {
        goblin.targetPos = findGoblinPatrolSpot(camp, world, rng);
      }
      moveGoblinToward(goblin, goblin.targetPos.x, goblin.targetPos.y, 40, simDt, world);
    }
  }

  // 3b. v0.41.0: Rotina autônoma para Goblins foragidos (sem acampamento ativo — pós-Cheated Death ou pós-dissolução)
  for (const fug of fugitiveGoblins) {
    if (fug.goblinRaidState === 'raiding' || fug.goblinRaidState === 'retreating') {
      fug.goblinRaidState = 'idle';
    }
    fug.isInsideHouse = false;
    fug.heldItem = getGoblinHeldItem(fug);

    // Autodefesa contra inimigos próximos (humanos ou bandidos)
    const fugWhisperOv = getActiveWhisperOverride(fug, world);
    const fugAggroRadius = fugWhisperOv?.kind === 'enrage' ? 275 : fugWhisperOv?.kind === 'alert_taunt' ? 215 : 155;
    const nearbyEnemy = world.agents.find(
      (other) =>
        other.alive &&
        !other.unconscious &&
        !other.isInsideHouse &&
        !other.inDungeonId &&
        !other.captiveInStructureId &&
        !isNemesisHidden(other, world) &&
        (other.species === 'human' || other.species === 'bandit') &&
        Math.hypot(other.x - fug.x, other.y - fug.y) <= fugAggroRadius
    );
    if (nearbyEnemy && shouldFactionPersonalityRetreat(world, fug, 1, 0)) {
      fug.action = 'fleeing';
      fug.actionLabel = 'Foragido em fuga';
      const dx = fug.x - nearbyEnemy.x;
      const dy = fug.y - nearbyEnemy.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      moveGoblinToward(fug, fug.x + (dx / dist) * 140, fug.y + (dy / dist) * 140, 62, simDt, world);
      continue;
    }
    if (fugWhisperOv?.kind === 'repel') {
      fug.action = 'fleeing';
      fug.actionLabel = 'Abalado pelo sussurro';
      const awayX = nearbyEnemy?.x ?? fugWhisperOv.anchorX;
      const awayY = nearbyEnemy?.y ?? fugWhisperOv.anchorY;
      const step = computeSafeRepelStep(world, fug.x, fug.y, awayX, awayY, 60 * Math.min(0.25, simDt), {
        waterMargin: 20,
      });
      if (step) {
        fug.x = step.x;
        fug.y = step.y;
        if (Math.abs(step.dx) > 0.5) fug.facing = step.dx >= 0 ? 1 : -1;
      } else {
        fug.vx = 0;
        fug.vy = 0;
      }
      continue;
    }
    if (nearbyEnemy) {
      const dist = Math.hypot(nearbyEnemy.x - fug.x, nearbyEnemy.y - fug.y);
      const isRanged = fug.goblinRole === 'archer' || fug.goblinRole === 'shaman';
      const atkRange = isRanged ? 140 : 34;
      fug.action = 'defending';
      fug.actionLabel = `Emboscando ${nearbyEnemy.name}`;
      fug.facing = nearbyEnemy.x >= fug.x ? 1 : -1;
      if (dist > atkRange) {
        moveGoblinToward(fug, nearbyEnemy.x, nearbyEnemy.y, 56, simDt, world);
      } else if ((fug.combatCooldown ?? 0) <= 0) {
        resolveAgentVsAgentAttack(
          fug,
          nearbyEnemy,
          world,
          rng,
          {
            isRanged: fug.goblinRole === 'archer',
            isMagic: fug.goblinRole === 'shaman',
            onHumanDamaged,
            onHumanKilled,
          },
          emitEvent
        );
        fug.combatCooldown = 1.45;
      }
      continue;
    }
    if (fugWhisperOv?.kind === 'alert_taunt') {
      fug.action = 'wandering';
      fug.actionLabel = 'Em alerta pelo sussurro';
      const dxA = fugWhisperOv.anchorX - fug.x;
      if (Math.abs(dxA) > 2) fug.facing = dxA >= 0 ? 1 : -1;
      fug.vx = 0;
      fug.vy = 0;
      continue;
    }

    // Forrageio básico para não estagnar com fome extrema
    if (fug.needs.hunger >= 75) {
      fug.needs.hunger = Math.max(35, fug.needs.hunger - simDt * 6);
    }

    // Patrulha errante em terra seca
    fug.action = 'wandering';
    fug.actionLabel = 'Foragido na fronteira';
    if (!fug.targetPos || Math.hypot(fug.targetPos.x - fug.x, fug.targetPos.y - fug.y) < 18) {
      let chosenX = fug.x;
      let chosenY = fug.y;
      for (let tries = 0; tries < 8; tries++) {
        const angle = rng() * Math.PI * 2;
        const radius = 80 + rng() * 140;
        const tx = Math.max(180, Math.min(world.map.width - 180, fug.x + Math.cos(angle) * radius));
        const ty = Math.max(MOUNTAIN_BAND_Y + 110, Math.min(world.map.height - 180, fug.y + Math.sin(angle) * radius));
        if (!isPointInWater(tx, ty, world.map, 18) && !isPointInAnyVillageChunk(world, tx, ty, 60)) {
          chosenX = Math.round(tx);
          chosenY = Math.round(ty);
          break;
        }
      }
      fug.targetPos = { x: chosenX, y: chosenY };
    }
    moveGoblinToward(fug, fug.targetPos.x, fug.targetPos.y, 38, simDt, world);
  }

  // 4. Defesa humana reativa a invasões ou encontros em expedição
  updateHumanDefenseVsGoblins(world, simDt, rng, emitEvent);
}

/**
 * Ciclo diário dos acampamentos goblins:
 * - Detecta extinção de acampamento e agenda refundação migratória em 25–30 dias.
 * - Refunda bando nômade em outro chunk periférico ao cumprir o prazo.
 * - Recrutamento orgânico lento (teto 12 goblins).
 * - Dispara Invasões Periódicas (Raids) quando todas as travas de segurança são satisfeitas.
 */
/**
 * Seleção determinística do sucessor a Hobgoblin Chefe de Guerra (v0.40.5):
 * escolhe um goblin adulto que não seja Xamã nem Hobgoblin, ordenando por:
 * nível desc → XP desc → idade desc → id asc.
 */
export function selectHobgoblinSuccessor(alive: Agent[]): Agent | null {
  const candidates = alive.filter(
    (g) =>
      g.alive &&
      g.species === 'goblin' &&
      g.lifeStage === 'adult' &&
      g.goblinRole !== 'shaman' &&
      g.goblinRole !== 'hobgoblin'
  );
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const lvlDiff = (b.level ?? 1) - (a.level ?? 1);
    if (lvlDiff !== 0) return lvlDiff;
    const xpDiff = (b.xp ?? 0) - (a.xp ?? 0);
    if (xpDiff !== 0) return xpDiff;
    const ageDiff = (b.age ?? 0) - (a.age ?? 0);
    if (ageDiff !== 0) return ageDiff;
    return a.id.localeCompare(b.id);
  });
  return candidates[0];
}

export function updateGoblinCampsDaily(
  world: WorldState,
  rng: () => number,
  emitEvent?: GoblinEventEmitter,
  options?: { respectGlobalCrisisGate?: boolean }
): void {
  const rules = getWorldRules(world);
  if (!rules.goblinsEnabled) {
    world.activeGoblinRaid = null;
    return;
  }
  const camps = world.goblinCamps ?? [];
  const initialCampIds = new Set(camps.map((c) => c.id));

  for (let i = 0; i < camps.length; i++) {
    const camp = camps[i];
    if (!initialCampIds.has(camp.id)) continue;

    if (camp.state === 'active') {
      const alive = getAliveCampGoblins(world, camp.id);

      // 1. Checa extinção completa do acampamento (liberta eventual cativo VIVO automaticamente)
      if (alive.length === 0) {
        for (const cage of world.structures) {
          if (cage.kind === 'goblin_cage' && cage.villageId === camp.id && cage.captiveAgentId) {
            const captiveId = cage.captiveAgentId;
            const captive = world.agents.find((a) => a.id === captiveId);
            const wasCaptiveAlive = Boolean(captive && captive.alive);
            cage.captiveAgentId = null;
            cage.captiveSinceDay = null;
            if (wasCaptiveAlive && captive) {
              captive.captiveInStructureId = null;
              captive.action = 'wandering';
              captive.actionLabel = 'Escapou do cativeiro';
              const village = getAgentVillage(world, captive) ?? world.villages[0];
              if (village) captive.targetPos = { x: village.centerX, y: village.centerY };
              // Fronteira Onda 1 (v0.40.1/v0.40.4): só encerra como 'completed' se o cativo VIVO foi libertado
              for (const q of world.guildQuests ?? []) {
                if (
                  q.kind === 'rescue_captive' &&
                  q.targetId === cage.id &&
                  (q.status === 'open' || q.status === 'active') &&
                  (!q.captiveAgentId || q.captiveAgentId === captive.id)
                ) {
                  const assignedId = q.assignedPartyId;
                  q.status = 'completed';
                  q.assignedPartyId = null;
                  if (assignedId) {
                    const activeParty = (world.adventurerParties ?? []).find((p) => p.id === assignedId);
                    if (activeParty && activeParty.state !== 'returning') {
                      activeParty.state = 'returning';
                    }
                    const gp = (world.guildParties ?? []).find((p) => p.id === assignedId);
                    if (gp) {
                      gp.status = 'retreating';
                      const histLine = `Dia ${world.time.totalDays}: Prisioneiro libertado com a queda do acampamento em "${q.title}".`;
                      gp.history = [
                        ...(gp.history ?? []).slice(-11),
                        histLine,
                      ];
                      recordBackstageAttachment('guildParty.history', histLine, {
                        actorId: captive.id,
                        targetId: gp.id,
                        campId: camp.id,
                        time: world.time,
                      });
                    }
                  }
                }
              }
            } else {
              // Cativo já estava morto: extinção posterior do acampamento NUNCA transforma morto em salvo
              expireRescueQuestsForLostCage(
                world,
                cage,
                captiveId,
                captive?.name ?? 'Prisioneiro',
                'prisioneiro já falecido antes da queda do acampamento',
                emitEvent
              );
            }
          }
        }
        camp.state = 'destroyed';
        camp.destroyedDay = world.time.totalDays;
        camp.respawnAfterDays =
          GOBLIN_CAMP_RESPAWN_MIN_DAYS +
          Math.floor(rng() * (GOBLIN_CAMP_RESPAWN_MAX_DAYS - GOBLIN_CAMP_RESPAWN_MIN_DAYS + 1));
        if (world.activeGoblinRaid?.campId === camp.id) {
          world.activeGoblinRaid = null;
        }
        emitEvent?.(
          'raid',
          `O ${camp.name} foi completamente dizimado e silenciou na fronteira.`,
          { x: camp.centerX, y: camp.centerY }
        );
        continue;
      }

      // 1b. Expiração de cativeiro (captiveMaxDays sem resgate)
      for (const cage of world.structures) {
        if (cage.kind !== 'goblin_cage' || cage.villageId !== camp.id || !cage.captiveAgentId) continue;
        const captive = world.agents.find((a) => a.id === cage.captiveAgentId);
        if (!captive || !captive.alive) {
          const deadCaptiveId = cage.captiveAgentId;
          cage.captiveAgentId = null;
          cage.captiveSinceDay = null;
          expireRescueQuestsForLostCage(
            world,
            cage,
            deadCaptiveId,
            captive?.name ?? 'Prisioneiro',
            'prisioneiro já falecido no cativeiro',
            emitEvent
          );
          continue;
        }
        const daysCaptive = world.time.totalDays - (cage.captiveSinceDay ?? world.time.totalDays);
        if (daysCaptive >= rules.captiveMaxDays) {
          cage.captiveAgentId = null;
          cage.captiveSinceDay = null;
          captive.captiveInStructureId = null;
          captive.alive = false;
          captive.unconscious = false;
          captive.deathSaves = null;
          captive.deathYear = world.time.year;
          captive.downedByLabel = `Cativeiro expirado em ${camp.name}`;
          captive.vx = 0;
          captive.vy = 0;
          captive.hp = 0;
          captive.needs.health = 0;
          withBackstageCause(
            'goblins',
            'captive_expired_death',
            {
              actorId: captive.id,
              targetId: cage.id,
              campId: camp.id,
              villageId: captive.villageId,
              time: world.time,
              summary: `${captive.name} morreu em cativeiro após ${daysCaptive} dias`,
              data: { daysCaptive },
            },
            () => {
              handleAgentLoss(captive, world, emitEvent ? (t, m, tgt, _crest, opts) => emitEvent(t, m, tgt, opts) : undefined, { deathCause: 'captive', rng });
              emitEvent?.(
                'death',
                `Sem resgate após ${daysCaptive} dias na jaula do ${camp.name}, ${captive.name} foi perdida nas terras bárbaras.`,
                { agentId: captive.id, structureId: cage.id, x: cage.x, y: cage.y }
              );
              expireRescueQuestsForLostCage(
                world,
                cage,
                captive.id,
                captive.name,
                'cativeiro expirado sem resgate',
                emitEvent
              );
            }
          );
        }
      }

      // 1c. Envelhecimento de filhotes goblins (crescem para adultos após ~16 dias simulados)
      for (const g of alive) {
        if (g.lifeStage === 'child') {
          g.age += 0.25;
          if (g.age >= 8) {
            g.lifeStage = 'adult';
            g.age = 16;
            const roleGear = buildGoblinRoleStatsAndGear(g.goblinRole ?? 'warrior', rng);
            g.equipment = roleGear.equipment;
            syncAgentEquipmentSlots(g, 'all');
            g.heldItem = roleGear.heldItem;
            g.maxHp = Math.max(14, Math.round(computeAgentMaxHp(g) * 0.85));
            g.hp = Math.min(g.maxHp, Math.max(g.hp, Math.round(g.maxHp * 0.85)));
            g.needs.health = Math.round((g.hp / Math.max(1, g.maxHp)) * 100);
          }
        }
      }

      // 1d. Promoção/sucessão determinística a Hobgoblin Chefe de Guerra (Dia >= 14, >= 3 vivos, máx 1 Chefe de Guerra, cooldown 3 dias pós-morte)
      // Um Hobgoblin ascendido por relíquia (`goblinRelicAscended`) coexiste sem substituir nem bloquear o Chefe de Guerra.
      if (world.time.totalDays >= 14 && alive.length >= 3) {
        const hasWarChief = alive.some(
          (g) => g.goblinRole === 'hobgoblin' && !g.goblinRelicAscended
        );
        const nowContinuousDays =
          world.time.totalDays + Math.max(0, Math.min(0.999999, world.time.dayProgress ?? 0));
        const lastDeathRef =
          camp.lastHobgoblinDeathTime != null
            ? camp.lastHobgoblinDeathTime
            : camp.lastHobgoblinDeathDay != null
              ? camp.lastHobgoblinDeathDay
              : null;
        const deathCooldownOk =
          lastDeathRef == null || nowContinuousDays - lastDeathRef >= 3 - 1e-9;
        if (!hasWarChief && deathCooldownOk) {
          const candidate = selectHobgoblinSuccessor(alive);
          if (candidate) {
            const prevMax = candidate.maxHp;
            const preservedRelic =
              candidate.equipment?.specialItem &&
              !candidate.equipment.specialItem.id.startsWith('eff_')
                ? { ...candidate.equipment.specialItem }
                : null;
            const preservedWeapon = candidate.equippedValuableItems?.weapon ?? null;
            const preservedArmor = candidate.equippedValuableItems?.armor ?? null;
            const preservedShield = candidate.equippedValuableItems?.shield ?? null;
            candidate.goblinRole = 'hobgoblin';
            const hobGear = buildGoblinRoleStatsAndGear('hobgoblin', rng);
            candidate.stats = {
              vig: Math.max(candidate.stats.vig, hobGear.stats.vig),
              agi: Math.max(candidate.stats.agi, hobGear.stats.agi),
              ast: Math.max(candidate.stats.ast, hobGear.stats.ast),
              cor: Math.max(candidate.stats.cor, hobGear.stats.cor),
            };
            candidate.equipment = { ...hobGear.equipment };
            if (preservedRelic) {
              candidate.equipment.specialItem = preservedRelic;
            }
            if (preservedWeapon) applyNpcValuableCraftedItemToSlot(candidate, preservedWeapon);
            if (preservedArmor) applyNpcValuableCraftedItemToSlot(candidate, preservedArmor);
            if (preservedShield) applyNpcValuableCraftedItemToSlot(candidate, preservedShield);
            syncAgentEquipmentSlots(candidate, 'all');
            candidate.heldItem = getGoblinHeldItem(candidate);
            candidate.level = Math.max(candidate.level, 3);
            candidate.maxHp = Math.max(36, Math.round(computeAgentMaxHp(candidate) * 1.15));
            const hpGain = Math.max(0, candidate.maxHp - prevMax);
            candidate.hp = Math.min(candidate.maxHp, candidate.hp + hpGain);
            candidate.needs.health = Math.round((candidate.hp / Math.max(1, candidate.maxHp)) * 100);
            candidate.actionLabel = 'Comandando o acampamento';
            candidate.thought = `Assumiu a liderança de guerra do ${camp.name}.`;
            ensureCampCage(world, camp);
            emitEvent?.(
              'raid',
              `Um Hobgoblin Chefe de Guerra ergueu seu estandarte no ${camp.name}: ${candidate.name}!`,
              { agentId: candidate.id, x: candidate.x, y: candidate.y }
            );
          }
        } else {
          // Acampamento maduro com Hobgoblin pode manter até 2 jaulas tribais
          ensureCampCage(world, camp);
        }
      }

      // 2. Recrutamento orgânico lento (até 12 goblins, incluindo filhotes goblins dentro do teto)
      // v0.41.4: Canibalismo bloqueia recrutamento por 6 dias para jamais gerar natalidade.
      const tents = getCampTents(world, camp.id).filter((t) => t.complete);
      const tentCapacity = tents.reduce((sum, t) => sum + t.capacity, 0);
      const cannibalismRecruitLocked =
        camp.lastCannibalismDay != null &&
        world.time.totalDays - camp.lastCannibalismDay < GOBLIN_CANNIBALISM_RECRUIT_LOCK_DAYS;
      if (
        !cannibalismRecruitLocked &&
        alive.length < GOBLIN_CAMP_MAX_POP &&
        alive.length < tentCapacity &&
        camp.food >= 16 &&
        world.time.totalDays - camp.lastSpawnDay >= 3
      ) {
        camp.food -= 5;
        recordLedgerFlow('food', 'consumed', 'camp_stock', 'external', 5, 'goblin_recruit', {
          campId: camp.id,
          time: world.time,
        });
        camp.lastSpawnDay = world.time.totalDays;
        const roleCounts: Record<GoblinRole, number> = {
          scavenger: 0,
          tent_builder: 0,
          warrior: 0,
          archer: 0,
          shaman: 0,
          hobgoblin: 0,
        };
        for (const g of alive) {
          roleCounts[g.goblinRole ?? 'scavenger'] += 1;
        }
        const nextRole: GoblinRole =
          roleCounts.shaman === 0
            ? 'shaman'
            : roleCounts.tent_builder === 0
              ? 'tent_builder'
              : roleCounts.scavenger === 0
                ? 'scavenger'
                : roleCounts.warrior <= roleCounts.archer
                  ? 'warrior'
                  : 'archer';
        const childCount = alive.filter((g) => g.lifeStage === 'child').length;
        const spawnAsChild = alive.length >= 5 && childCount < 3 && rng() < 0.35;
        const homeTent = tents[alive.length % Math.max(1, tents.length)];
        const newcomer = createGoblinAgent(
          world,
          camp,
          nextRole,
          camp.centerX + (rng() - 0.5) * 70,
          camp.centerY + (rng() - 0.5) * 50,
          homeTent?.id ?? null,
          rng,
          spawnAsChild ? 'child' : 'adult'
        );
        world.agents.push(newcomer);
      }

      // 2b. Expansão natural de acampamentos goblins (v0.41.1): ao atingir >= 10 vivos e total ativo < 3
      const postRecruitAlive = getAliveCampGoblins(world, camp.id);
      if (postRecruitAlive.length >= GOBLIN_CAMP_SPLIT_POP_THRESHOLD) {
        trySplitGoblinCamp(world, camp, rng, emitEvent);
      }

      // 3. Gatilho de Invasão Periódica (respeitando travas, 2× em Entardecer/Noite e Narrador)
      const crisisGateOk = !options?.respectGlobalCrisisGate || canStartMajorCrisis(world);
      if (crisisGateOk && canTriggerGoblinRaid(world, camp)) {
        const daysSinceRaid = world.time.totalDays - Math.max(camp.lastRaidDay, world.lastGoblinRaidDay ?? 0);
        const aliveGoblins = getAliveCampGoblins(world, camp.id);
        const warriorCount = aliveGoblins.filter((g) => g.goblinRole === 'warrior').length;
        const shamanCount = aliveGoblins.filter((g) => g.goblinRole === 'shaman').length;
        const opportunisticBonus =
          (world.naturalWeather?.kind === 'severe_storm' ? 0.15 : 0) +
          (warriorCount >= 2 ? 0.12 : 0) +
          (shamanCount >= 1 ? 0.08 : 0);
        const isDuskOrNight =
          world.time.dayPhase === 'Entardecer' || world.time.dayPhase === 'Noite';
        const phaseMultiplier = isDuskOrNight ? 2 : 1;
        const baseChance = Math.min(
          0.95,
          (0.28 + opportunisticBonus) * phaseMultiplier * getCrisisProbabilityMultiplier(world)
        );
        const raidChance =
          daysSinceRaid >= GOBLIN_RAID_MAX_COOLDOWN_DAYS
            ? 1.0
            : baseChance;
        if (rng() < raidChance) {
          const raid = startGoblinRaid(world, camp, rng, emitEvent);
          if (raid && options?.respectGlobalCrisisGate) {
            markMajorCrisisTriggered(world, rng);
          }
        }
      }
    } else if (
      camp.state === 'destroyed' &&
      camp.destroyedDay !== null &&
      world.startingMode !== 'genesis' &&
      world.time.totalDays - camp.destroyedDay >= camp.respawnAfterDays
    ) {
      // Remove estruturas abandonadas do acampamento antigo antes de refundar em outro chunk
      world.structures = world.structures.filter((s) => s.villageId !== camp.id);
      const oldChunk = { col: camp.chunkCol, row: camp.chunkRow };
      camps.splice(i, 1);
      i--;
      foundGoblinCamp(world, rng, oldChunk, emitEvent);
    }
  }
}
