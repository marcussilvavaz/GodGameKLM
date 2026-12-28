import {
  getCenterChunk,
  getFogGridDims,
  getMapGridDims,
  getTrailGridDims,
  type ActiveBossThreat,
  type ActiveDungeonRun,
  type ActiveFestivalState,
  type ActiveWorldEventState,
  type AdventurerParty,
  type Agent,
  type AgentAppearance,
  type AgentGender,
  type AgentInspiration,
  type AgentProphetState,
  type AgentSpecies,
  type AgentStats,
  type Animal,
  type ArmorCategory,
  type BackyardKind,
  type BanditCamp,
  type BanditRole,
  type BanditState,
  type BiomeMaterialId,
  type NemesisDeed,
  type NemesisProfile,
  type NemesisStrengthId,
  type NemesisWeaknessId,
  type BondMemory,
  type BondMemoryCode,
  type ChronicleChapter,
  type ChronicleVignetteKey,
  type CivilizedRace,
  type Clan,
  type ClanRelationEntry,
  type ClanRelationReason,
  type CouncilFaithDispute,
  type CouncilRole,
  type CouncilRulingFocus,
  type CraftedItem,
  type CraftedItemBonuses,
  type DeathSavesState,
  type DiplomaticRelation,
  type DiplomaticState,
  type DiscoveryState,
  type DivineWeatherState,
  type DungeonRoomKind,
  type HolyWarReason,
  type DungeonRoomMonster,
  type StartingMode,
  type DungeonRunPhase,
  type DungeonSite,
  type DungeonTheme,
  type EquipRequirements,
  type FarmPlot,
  type FogOfWarState,
  type FrictionCode,
  type GoblinCamp,
  type GoblinRaidState,
  type GoblinRole,
  type GuildClass,
  type GuildParty,
  type GuildPartyStatus,
  type GuildQuest,
  type GuildRank,
  type HealthCondition,
  type InterVillageCaravan,
  type ItemRarity,
  type LifeGoalKind,
  type LifeGoalState,
  type LootPouch,
  type LostGodAspect,
  type LostGodStatue,
  type MacroDirective,
  type MacroDirectorState,
  type MacroDirectorStatus,
  type MapGridSource,
  type MarketGearInventory,
  type MemorialEntry,
  type MentalBreakState,
  type MerchantCaravanPhase,
  type MerchantCaravanState,
  type Monster,
  type MonsterSpecies,
  type MoodMemory,
  type NaturalWeatherKind,
  type NaturalWeatherState,
  type PrayerContextKind,
  type PrayerRequest,
  type Profession,
  type ProtagonistAlert,
  type ResourceNode,
  type RiverOrientation,
  type Season,
  type ShieldKind,
  type SimulationSpeed,
  type SlimeFieldState,
  type SpecialItem,
  type StorytellerId,
  type Structure,
  type Vec2,
  type Village,
  type VillageCouncilState,
  type WorldEvent,
  type WorldEventPt2Kind,
  type WorldState,
} from '../types/world';
import {
  MAX_PENDING_PRAYERS,
  PRAYER_MAX_PROMPT_LENGTH,
  VALID_PRAYER_CONTEXTS,
} from '../simulation/prayers';
import { createOrganicTrailsForMap, validateOrganicTrails } from '../simulation/trails';
import { createRng, generateTradeRoad, isRiverHorizontal } from '../simulation/mapGenerator';
import { getEraLabel } from '../simulation/discoveries';
import { PREDATOR_HUNGER_SPECIES } from '../simulation/monsters';
import { sanitizeAgentEquipmentSlots } from '../simulation/equipmentSets';
import {
  ALL_DUNGEON_THEMES,
  createDefaultDeepestFloorByTheme,
  generateCurrentDungeonRoom,
  inferDungeonTheme,
} from '../simulation/dungeons';
import {
  MAX_AGENT_LEVEL,
  clampStat,
  computeAgentMaxHp,
  enforceAgentEquipmentProficiency,
  getAnimalCombatProfile,
  getXpForNextLevel,
  hydrateLegacyAgentCombatFields,
} from '../simulation/combat';
import {
  createDefaultEquipment,
  ensureMarketGearInventory,
  FOUNDER_STARTING_COINS,
  MAX_STALL_TENTS,
} from '../simulation/economy';
import {
  createDefaultBag,
  MAX_TRAVEL_RATIONS,
  sanitizeMaterialsRecord,
} from '../simulation/inventory';
import { base64ToUint8Array, createInitialFog } from '../simulation/fogOfWar';
import {
  ensureSlimeFields,
  hydratePeripheralWorld,
  sanitizeSubmergedWorldEntities,
} from '../simulation/monsters';
import { rebalanceVillageHousing } from '../simulation/social';
import { clearOrphanPartyIds, syncNemesisQuestRanks } from '../simulation/guild';
import {
  buildLegacyVillageFoundingEntry,
  FEMALE_HUMAN_NAMES,
  getChunkKeyFromPosition,
  getLifeStage,
  MALE_HUMAN_NAMES,
  MAX_HISTORY_LINE_CHARS,
  MAX_VILLAGE_HISTORY,
} from '../simulation/villages';
import { MAX_CLAN_HISTORY, syncClanBanners } from '../simulation/clans';
import { getGenderAppropriateHairStyle } from '../simulation/traits';
import { MAX_MOOD_MEMORIES } from '../simulation/mood';
import { getWorldRules, sanitizePartialWorldRules } from '../simulation/worldRules';
import {
  MAX_HERBALIST_HERBS,
  MAX_HERBALIST_MEDICINE,
  MAX_HERBALIST_POTIONS,
} from '../simulation/medicine';
import { VALID_MONSTER_SPECIES_SET } from '../simulation/monsterCatalog';
import { compactChroniclesHistory } from '../simulation/storytellers';
import {
  LOST_GOD_ASPECTS,
  LOST_GOD_STATUE_CATALOG,
  ensureLostGodStatuesInWorld,
  isSacredProphet,
} from '../simulation/lostGod';
import {
  NEMESIS_MAX_DEEDS,
  NEMESIS_STRENGTH_IDS,
  NEMESIS_WEAKNESS_IDS,
  inferLegacyFactionPersonality,
  sanitizeFactionPersonality,
  sanitizeNemesisMountKind,
} from '../simulation/nemesis';
import type { DecorProp } from '../types/world';

export const SAVE_VERSION = 1;
export const AUTOSAVE_STORAGE_KEY = 'projetogod:autosave:v1';
export const AUTOSAVE_INTERVAL_MS = 15_000;
export const MAX_SAFE_SAVE_BYTES = 3_500_000;

function sanitizeHistoryLines(raw: unknown, maxItems: number): string[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, MAX_HISTORY_LINE_CHARS);
    if (!trimmed) continue;
    cleaned.push(trimmed);
  }
  if (cleaned.length <= maxItems) return cleaned;
  return [cleaned[0], ...cleaned.slice(cleaned.length - (maxItems - 1))];
}

export interface SavedCameraSnapshot {
  x: number;
  y: number;
  zoom: number;
}

export interface WorldSaveEnvelope {
  saveVersion: number;
  savedAt: string;
  camera?: SavedCameraSnapshot;
  world: WorldState;
}

export type ParseWorldSaveResult =
  | { ok: true; envelope: WorldSaveEnvelope; migrated: boolean }
  | { ok: false; error: string };

export interface SaveWriteResult {
  ok: boolean;
  savedAt: string;
  bytes: number;
  json?: string;
  error?: string;
}

const VALID_FRICTION_CODES = new Set<FrictionCode>([
  'argument',
  'brawl',
  'sabotage',
  'duel',
  'exile',
  'theft',
  'rivalry',
  'trait_clash',
  'culture_clash',
  'ambition_clash',
]);

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

const MAX_AGENT_COMBAT_COOLDOWN_SEC = 120;
const MAX_MONSTER_COMBAT_COOLDOWN_SEC = 60;
const MAX_MONSTER_ANIM_TIMER_SEC = 10;
const MAX_ANIMAL_COMBAT_COOLDOWN_SEC = 60;
const MAX_ANIMAL_CHARGE_TIMER_SEC = 30;
const MAX_ANIMAL_ALTITUDE_PX = 80;
const MAX_ANIMAL_FLIGHT_TIMER_SEC = 15;
const VALID_ANIMAL_SPECIES_SET = new Set<Animal['species']>([
  'deer',
  'rabbit',
  'boar',
  'bear',
  'goat',
  'elk',
  'duck',
  'pheasant',
]);
const MAX_CARAVAN_COMBAT_COOLDOWN_SEC = 60;
const MAX_GOBLIN_DISORDER_TIMER_SEC = 30;

function sanitizeNonNegativeTimer(value: unknown, maxSec: number): number {
  if (!isFiniteNumber(value) || value <= 0) return 0;
  return Math.min(maxSec, value);
}

function roundForCompact(value: number, decimals: number): number {
  const rounded = Number(value.toFixed(decimals));
  return rounded === 0 ? 0 : rounded;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function sanitizeCameraSnapshot(camera?: Partial<SavedCameraSnapshot> | null): SavedCameraSnapshot | undefined {
  if (
    !camera ||
    !isFiniteNumber(camera.x) ||
    !isFiniteNumber(camera.y) ||
    !isFiniteNumber(camera.zoom) ||
    camera.zoom <= 0
  ) {
    return undefined;
  }
  return {
    x: Number(camera.x.toFixed(2)),
    y: Number(camera.y.toFixed(2)),
    zoom: Number(camera.zoom.toFixed(4)),
  };
}

interface CompactDecorTable {
  k: string[];
  c: string[];
  d: number[][];
}

interface CompactMeadowTable {
  t: string[];
  m: number[][];
}

function deterministicSwayOffset(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 628) / 100;
}

function compactResourceNodeForSave(r: ResourceNode): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: r.id,
    kind: r.kind,
    variant: r.variant,
    x: Math.round(r.x),
    y: Math.round(r.y),
    scale: Number((r.scale ?? 1).toFixed(2)),
    flipX: r.flipX,
    amount: r.amount,
    maxAmount: r.maxAmount,
  };
  if (isFiniteNumber(r.regenTimer)) {
    const rounded = roundForCompact(r.regenTimer, 2);
    if (rounded !== 0) out.regenTimer = rounded;
  }
  if (isFiniteNumber(r.hitFlash)) {
    const rounded = roundForCompact(r.hitFlash, 2);
    if (rounded !== 0) out.hitFlash = rounded;
  }
  if (isFiniteNumber(r.shakeTimer)) {
    const rounded = roundForCompact(r.shakeTimer, 2);
    if (rounded !== 0) out.shakeTimer = rounded;
  }
  if (isFiniteNumber(r.fallProgress)) {
    const rounded = roundForCompact(r.fallProgress, 3);
    if (rounded !== 0) out.fallProgress = rounded;
  }
  if (r.fallDirection !== undefined && r.fallDirection !== 1) out.fallDirection = r.fallDirection;
  if (isFiniteNumber(r.growthProgress)) {
    const rounded = roundForCompact(r.growthProgress, 3);
    if (rounded !== 1) out.growthProgress = rounded;
  }
  if (r.treeStage && r.treeStage !== 'adult') out.treeStage = r.treeStage;
  if (r.depletedUntilDay !== undefined) out.depletedUntilDay = Math.floor(r.depletedUntilDay);
  if (r.expiresDay !== undefined) out.expiresDay = Math.floor(r.expiresDay);
  if (r.isTemporaryMeteor) out.isTemporaryMeteor = true;
  return out;
}

function encodeCompactDecor(decor: DecorProp[]): CompactDecorTable {
  const k: string[] = [];
  const c: string[] = [];
  const kindIdx = new Map<string, number>();
  const colorIdx = new Map<string, number>();
  const d: number[][] = [];
  for (let i = 0; i < decor.length; i++) {
    const p = decor[i];
    let ki = kindIdx.get(p.kind);
    if (ki === undefined) {
      ki = k.length;
      kindIdx.set(p.kind, ki);
      k.push(p.kind);
    }
    let ci = -1;
    if (typeof p.color === 'string' && p.color.length > 0) {
      const existing = colorIdx.get(p.color);
      if (existing !== undefined) {
        ci = existing;
      } else {
        ci = c.length;
        colorIdx.set(p.color, ci);
        c.push(p.color);
      }
    }
    const rx = Math.round(p.x);
    const ry = Math.round(p.y);
    const sc = Math.round((p.scale ?? 1) * 100);
    if (p.flipX === -1) {
      d.push([rx, ry, ki, sc, ci, -1]);
    } else if (ci >= 0) {
      d.push([rx, ry, ki, sc, ci]);
    } else {
      d.push([rx, ry, ki, sc]);
    }
  }
  return { k, c, d };
}

function decodeCompactDecor(raw: unknown, shiftX: number, shiftY: number): DecorProp[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.k) || !Array.isArray(raw.d)) return null;
  const k = raw.k as string[];
  const c = Array.isArray(raw.c) ? (raw.c as string[]) : [];
  const rows = raw.d as unknown[];
  const out: DecorProp[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length < 4) continue;
    const x = Number(row[0]);
    const y = Number(row[1]);
    const ki = Number(row[2]);
    const sc = Number(row[3]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !k[ki]) continue;
    const ci = row.length >= 5 ? Number(row[4]) : -1;
    const flip = row.length >= 6 && Number(row[5]) === -1 ? -1 : undefined;
    const item: DecorProp = {
      x: x + shiftX,
      y: y + shiftY,
      kind: k[ki] as DecorProp['kind'],
      color: ci >= 0 && c[ci] ? c[ci] : '',
      scale: Number.isFinite(sc) ? sc / 100 : 1,
      ...(flip === -1 ? { flipX: -1 } : {}),
    };
    out.push(item);
  }
  return out;
}

function encodeCompactMeadow(
  patches: WorldState['map']['meadowPatches']
): CompactMeadowTable {
  const t: string[] = [];
  const toneIdx = new Map<string, number>();
  const m: number[][] = [];
  for (let i = 0; i < patches.length; i++) {
    const p = patches[i];
    let ti = toneIdx.get(p.tone);
    if (ti === undefined) {
      ti = t.length;
      toneIdx.set(p.tone, ti);
      t.push(p.tone);
    }
    m.push([Math.round(p.x), Math.round(p.y), Math.round(p.rx), Math.round(p.ry), ti]);
  }
  return { t, m };
}

function decodeCompactMeadow(
  raw: unknown,
  shiftX: number,
  shiftY: number
): WorldState['map']['meadowPatches'] | null {
  if (!isRecord(raw) || !Array.isArray(raw.t) || !Array.isArray(raw.m)) return null;
  const t = raw.t as string[];
  const rows = raw.m as unknown[];
  const out: WorldState['map']['meadowPatches'] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length < 5) continue;
    const x = Number(row[0]);
    const y = Number(row[1]);
    const rx = Number(row[2]);
    const ry = Number(row[3]);
    const ti = Number(row[4]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !t[ti]) continue;
    out.push({
      x: x + shiftX,
      y: y + shiftY,
      rx: Number.isFinite(rx) ? rx : 100,
      ry: Number.isFinite(ry) ? ry : 60,
      tone: t[ti],
    });
  }
  return out;
}

/**
 * Clona o WorldState limpando apenas filas transitórias de áudio/partículas de frame.
 * Quando `compactDeadDiaries` é verdadeiro, preserva intactos os vivos e memoriais de Protagonistas,
 * reduzindo apenas o histórico de falecidos comuns se o save se aproximar do teto de segurança.
 */
export function sanitizeWorldForSave(
  world: WorldState,
  compactDeadDiaries = false
): WorldState {
  const protagonistSet = new Set(world.protagonistIds ?? []);
  const validVillageIds = new Set((world.villages ?? []).map((v) => v.id));
  const aliveHumanIds = new Set(
    (world.agents ?? []).filter((a) => a.alive && a.species === 'human').map((a) => a.id)
  );
  const agents = world.agents.map((agent) => {
    const {
      classSkillCooldown: _csc,
      disadvantageTimer: _dt,
      militiaRallyBannerId: _mrb,
      militiaRallyUntilSec: _mru,
      downedByAgentId: _dba,
      potionCooldownSec: _pcd,
      pendingReply: _pr,
      relentlessEnduranceUsed: rawRelentlessEnduranceUsed,
      goblinDisorderTimer: rawGoblinDisorderTimer,
      nemesis: rawNemesis,
      factionPersonality: rawFactionPersonality,
      ...cleanAgent
    } = agent;
    const normalizedSpecies: AgentSpecies =
      cleanAgent.species === 'goblin'
        ? 'goblin'
        : cleanAgent.species === 'bandit'
          ? 'bandit'
          : 'human';
    const sanitizedCombatCooldown = sanitizeNonNegativeTimer(
      cleanAgent.combatCooldown,
      MAX_AGENT_COMBAT_COOLDOWN_SEC
    );
    const sanitizedRelentlessEnduranceUsed =
      normalizedSpecies === 'human' &&
      cleanAgent.race === 'orc' &&
      typeof rawRelentlessEnduranceUsed === 'boolean'
        ? rawRelentlessEnduranceUsed
        : undefined;
    const sanitizedGoblinDisorderTimer =
      normalizedSpecies === 'goblin' && isFiniteNumber(rawGoblinDisorderTimer)
        ? sanitizeNonNegativeTimer(rawGoblinDisorderTimer, MAX_GOBLIN_DISORDER_TIMER_SEC)
        : undefined;
    const sanitizedNemesis =
      (normalizedSpecies === 'goblin' || normalizedSpecies === 'bandit') && rawNemesis
        ? sanitizeNemesisProfile(rawNemesis, normalizedSpecies)
        : undefined;
    const sanitizedFactionPersonality =
      normalizedSpecies === 'goblin' || normalizedSpecies === 'bandit'
        ? sanitizeFactionPersonality(rawFactionPersonality, normalizedSpecies)
        : undefined;
    const sanitizeDiaryList = (entries: Agent['diary']) =>
      entries.map((d) => ({
        id: d.id,
        day: d.day,
        year: d.year,
        season: d.season,
        category: d.category,
        text: d.text,
        ...(d.aiRefined === true ? { aiRefined: true } : {}),
      }));
    const sanitizedBag =
      cleanAgent.bag && typeof cleanAgent.bag === 'object'
        ? {
            ...cleanAgent.bag,
            materials: sanitizeMaterialsRecord(cleanAgent.bag.materials),
          }
        : cleanAgent.bag;
    if (!cleanAgent.alive) {
      const compactDead = compactDeadDiaries && !protagonistSet.has(cleanAgent.id);
      const trimmedDiary =
        compactDead && cleanAgent.diary.length > 4
          ? cleanAgent.diary.slice(0, 4)
          : cleanAgent.diary;
      return {
        ...cleanAgent,
        ...(sanitizedBag !== undefined ? { bag: sanitizedBag } : {}),
        ...(compactDead ? { relationships: {} } : {}),
        combatCooldown: sanitizedCombatCooldown,
        ...(sanitizedRelentlessEnduranceUsed !== undefined
          ? { relentlessEnduranceUsed: sanitizedRelentlessEnduranceUsed }
          : {}),
        ...(sanitizedGoblinDisorderTimer !== undefined
          ? { goblinDisorderTimer: sanitizedGoblinDisorderTimer }
          : {}),
        ...(sanitizedNemesis ? { nemesis: sanitizedNemesis } : {}),
        ...(sanitizedFactionPersonality ? { factionPersonality: sanitizedFactionPersonality } : {}),
        activeCamp: null,
        condition: null,
        councilRole: null,
        diary: sanitizeDiaryList(trimmedDiary),
        diplomaticMission: undefined,
        vendettaMission: undefined,
        moodMemories: undefined,
        bondMemories: undefined,
        lifeGoal: undefined,
        mentalBreak: null,
        lowMoodSustainedSec: 0,
      };
    }
    const sanitizeRelationships = (
      owner: Agent,
      rawRels: Agent['relationships'],
      compactWeakStrangers: boolean
    ): Agent['relationships'] => {
      const entries = Object.entries(rawRels ?? {});
      if (entries.length === 0) return {};
      const kinIds = new Set<string>([
        ...(owner.parents ?? []),
        ...(owner.partnerId ? [owner.partnerId] : []),
        ...owner.childrenIds,
      ]);
      const result: Agent['relationships'] = {};
      const keepEntries: Array<[string, Agent['relationships'][string]]> = [];
      for (const [targetId, rel] of entries) {
        if (!rel || typeof rel !== 'object') continue;
        const clampedAff = Math.max(
          -100,
          Math.min(100, Number.isFinite(rel.affinity) ? rel.affinity : 0)
        );
        const validFriction =
          rel.lastFriction &&
          typeof rel.lastFriction === 'object' &&
          typeof rel.lastFriction.code === 'string' &&
          VALID_FRICTION_CODES.has(rel.lastFriction.code as FrictionCode) &&
          Number.isFinite(rel.lastFriction.day)
            ? {
                code: rel.lastFriction.code as FrictionCode,
                day: Math.floor(rel.lastFriction.day),
              }
            : undefined;
        const cleanEntry: Agent['relationships'][string] = {
          targetId: typeof rel.targetId === 'string' ? rel.targetId : targetId,
          affinity: Math.round(clampedAff * 10) / 10,
          relation:
            rel.relation === 'partner' ||
            rel.relation === 'friend' ||
            rel.relation === 'rival'
              ? rel.relation
              : 'stranger',
          ...(validFriction ? { lastFriction: validFriction } : {}),
        };
        keepEntries.push([targetId, cleanEntry]);
      }
      if (compactWeakStrangers && keepEntries.length > 20) {
        keepEntries.sort((aEntry, bEntry) => {
          const [idA, rA] = aEntry;
          const [idB, rB] = bEntry;
          const impA =
            (kinIds.has(idA) || protagonistSet.has(idA) ? 1000 : 0) +
            (rA.relation !== 'stranger' ? 200 : 0) +
            (rA.lastFriction ? 60 : 0) +
            Math.abs(rA.affinity);
          const impB =
            (kinIds.has(idB) || protagonistSet.has(idB) ? 1000 : 0) +
            (rB.relation !== 'stranger' ? 200 : 0) +
            (rB.lastFriction ? 60 : 0) +
            Math.abs(rB.affinity);
          return impB - impA;
        });
        for (const [tid, entry] of keepEntries.slice(0, 20)) {
          result[tid] = entry;
        }
        return result;
      }
      for (const [tid, entry] of keepEntries) {
        result[tid] = entry;
      }
      return result;
    };
    const cleanBonds =
      Array.isArray(cleanAgent.bondMemories) && cleanAgent.bondMemories.length > 0
        ? cleanAgent.bondMemories.slice(0, 4)
        : undefined;
    const cleanNickname =
      typeof cleanAgent.nickname === 'string' && cleanAgent.nickname.trim().length > 0
        ? cleanAgent.nickname.trim().slice(0, 20)
        : undefined;
    const validDiplomaticMission =
      normalizedSpecies === 'human' &&
      !cleanAgent.unconscious &&
      !cleanAgent.inDungeonId &&
      !cleanAgent.captiveInStructureId &&
      cleanAgent.diplomaticMission &&
      validVillageIds.has(cleanAgent.diplomaticMission.targetVillageId) &&
      cleanAgent.diplomaticMission.targetVillageId !== cleanAgent.villageId &&
      isFiniteNumber(cleanAgent.diplomaticMission.expiresSec) &&
      cleanAgent.diplomaticMission.expiresSec > 0
        ? cleanAgent.diplomaticMission.expiresSec > 900
          ? { ...cleanAgent.diplomaticMission, expiresSec: 900 }
          : { ...cleanAgent.diplomaticMission }
        : undefined;
    const validVendettaMission =
      normalizedSpecies === 'human' &&
      !cleanAgent.unconscious &&
      !cleanAgent.inDungeonId &&
      !cleanAgent.captiveInStructureId &&
      cleanAgent.vendettaMission &&
      validVillageIds.has(cleanAgent.vendettaMission.targetVillageId) &&
      cleanAgent.vendettaMission.targetAgentId !== cleanAgent.id &&
      aliveHumanIds.has(cleanAgent.vendettaMission.targetAgentId) &&
      isFiniteNumber(cleanAgent.vendettaMission.expiresSec) &&
      cleanAgent.vendettaMission.expiresSec > 0
        ? (() => {
            const { prophetInterceded: rawProphetInterceded, ...restVm } = cleanAgent.vendettaMission;
            return {
              ...restVm,
              expiresSec: Math.min(900, cleanAgent.vendettaMission.expiresSec),
              ...(typeof rawProphetInterceded === 'boolean'
                ? { prophetInterceded: rawProphetInterceded }
                : {}),
            };
          })()
        : undefined;
    const validProfessionMastery = sanitizeProfessionMasteryRecord(cleanAgent.professionMastery);
    const validEquippedValuables = sanitizeEquippedValuableItems(cleanAgent.equippedValuableItems);
    const validStoredValuables = sanitizeValuableCraftedItemsArray(cleanAgent.storedValuableItems);
    const validStoredRelics = sanitizeStoredRelicsArray(cleanAgent.storedRelics);
    const savedAgent: Agent = {
      ...cleanAgent,
      ...(sanitizedBag !== undefined ? { bag: sanitizedBag } : {}),
      combatCooldown: sanitizedCombatCooldown,
      ...(sanitizedRelentlessEnduranceUsed !== undefined
        ? { relentlessEnduranceUsed: sanitizedRelentlessEnduranceUsed }
        : {}),
      ...(sanitizedGoblinDisorderTimer !== undefined
        ? { goblinDisorderTimer: sanitizedGoblinDisorderTimer }
        : {}),
      diplomaticMission: validDiplomaticMission,
      vendettaMission: validVendettaMission,
      relationships: sanitizeRelationships(
        cleanAgent,
        cleanAgent.relationships,
        compactDeadDiaries && !protagonistSet.has(cleanAgent.id)
      ),
      diary: sanitizeDiaryList(cleanAgent.diary),
      bondMemories: cleanBonds ?? undefined,
      lifeGoal: cleanAgent.lifeGoal ?? undefined,
      nickname: cleanNickname ?? undefined,
      professionMastery: validProfessionMastery ?? undefined,
      goblinRelicAscended:
        normalizedSpecies === 'goblin' && cleanAgent.goblinRelicAscended ? true : undefined,
      isUnsettled: normalizedSpecies === 'human' && cleanAgent.isUnsettled ? true : undefined,
      villageId:
        normalizedSpecies === 'human' && cleanAgent.isUnsettled ? '' : cleanAgent.villageId,
      equippedValuableItems: validEquippedValuables ?? undefined,
      storedValuableItems: validStoredValuables ?? undefined,
      storedRelics: validStoredRelics ?? undefined,
      lastAttackerId:
        typeof cleanAgent.lastAttackerId === 'string' && cleanAgent.lastAttackerId.trim().length > 0
          ? cleanAgent.lastAttackerId.trim()
          : undefined,
      nemesisKills:
        typeof cleanAgent.nemesisKills === 'number' &&
        Number.isFinite(cleanAgent.nemesisKills) &&
        cleanAgent.nemesisKills > 0
          ? Math.floor(cleanAgent.nemesisKills)
          : undefined,
      lootDroppedOnDeath: cleanAgent.lootDroppedOnDeath === true ? true : undefined,
      ...(sanitizedNemesis ? { nemesis: sanitizedNemesis } : {}),
      ...(sanitizedFactionPersonality ? { factionPersonality: sanitizedFactionPersonality } : {}),
    };
    return savedAgent;
  });

  const animals = Array.isArray(world.animals)
    ? world.animals.map((animal) => {
        const {
          altitude: rawAlt,
          flightTimer: rawFlight,
          homeX: rawHomeX,
          homeY: rawHomeY,
          isDivineSummon: rawDivine,
          ...baseAnimal
        } = animal;
        const cleanAlt = sanitizeNonNegativeTimer(rawAlt, MAX_ANIMAL_ALTITUDE_PX);
        const cleanFlight = sanitizeNonNegativeTimer(rawFlight, MAX_ANIMAL_FLIGHT_TIMER_SEC);
        const hasHome = isFiniteNumber(rawHomeX) && isFiniteNumber(rawHomeY);
        const savedAnimal: Animal = {
          ...baseAnimal,
          combatCooldown: sanitizeNonNegativeTimer(
            animal.combatCooldown,
            MAX_ANIMAL_COMBAT_COOLDOWN_SEC
          ),
          chargeTimer: sanitizeNonNegativeTimer(animal.chargeTimer, MAX_ANIMAL_CHARGE_TIMER_SEC),
          ...(cleanAlt > 0 ? { altitude: roundForCompact(cleanAlt, 1) } : {}),
          ...(cleanFlight > 0 ? { flightTimer: roundForCompact(cleanFlight, 2) } : {}),
          ...(hasHome
            ? {
                homeX: roundForCompact(rawHomeX as number, 1),
                homeY: roundForCompact(rawHomeY as number, 1),
              }
            : {}),
          ...(rawDivine === true ? { isDivineSummon: true } : {}),
        };
        return savedAnimal;
      })
    : world.animals;

  const monsters = Array.isArray(world.monsters)
    ? world.monsters.map((monster) => {
        const { disadvantageTimer: _mdt, ...cleanMonster } = monster;
        return {
          ...cleanMonster,
          combatCooldown: sanitizeNonNegativeTimer(
            cleanMonster.combatCooldown,
            MAX_MONSTER_COMBAT_COOLDOWN_SEC
          ),
          attackAnimTimer: sanitizeNonNegativeTimer(
            cleanMonster.attackAnimTimer,
            MAX_MONSTER_ANIM_TIMER_SEC
          ),
          hitAnimTimer: sanitizeNonNegativeTimer(
            cleanMonster.hitAnimTimer,
            MAX_MONSTER_ANIM_TIMER_SEC
          ),
        };
      })
    : world.monsters;

  const MAX_SAVE_EVENTS = 85;
  const trimmedEvents =
    world.events.length > MAX_SAVE_EVENTS
      ? (() => {
          const milestones = world.events.filter((e) => e.isMilestone);
          const regular = world.events.filter((e) => !e.isMilestone);
          const keptIds = new Set<string>();
          for (const m of milestones.slice(0, Math.floor(MAX_SAVE_EVENTS * 0.55))) {
            keptIds.add(m.id);
          }
          for (const r of regular) {
            if (keptIds.size >= MAX_SAVE_EVENTS) break;
            keptIds.add(r.id);
          }
          return world.events.filter((e) => keptIds.has(e.id)).slice(0, MAX_SAVE_EVENTS);
        })()
      : world.events;

  const compactedDungeonRuns: ActiveDungeonRun[] | undefined = Array.isArray(world.dungeonRuns)
    ? world.dungeonRuns.map((run) => ({
        id: run.id,
        dungeonId: run.dungeonId,
        theme: run.theme,
        villageId: run.villageId,
        guildPartyId: run.guildPartyId ?? null,
        memberIds: [...run.memberIds],
        floor: run.floor,
        startFloor: run.startFloor,
        roomIndex: run.roomIndex,
        totalRooms: run.totalRooms,
        seed: run.seed,
        phase: run.phase,
        phaseTimerSec: isFiniteNumber(run.phaseTimerSec)
          ? Math.max(0, Number(run.phaseTimerSec.toFixed(2)))
          : 0,
        startedDay: run.startedDay,
        blockLoot: {
          coins: isFiniteNumber(run.blockLoot?.coins)
            ? Math.max(0, Math.floor(run.blockLoot.coins))
            : 0,
          materials: sanitizeMaterialsRecord(run.blockLoot?.materials),
          rarityBoost: isFiniteNumber(run.blockLoot?.rarityBoost)
            ? Math.max(0, Math.floor(run.blockLoot.rarityBoost))
            : 0,
        },
        securedLoot: {
          coins: isFiniteNumber(run.securedLoot?.coins)
            ? Math.max(0, Math.floor(run.securedLoot.coins))
            : 0,
          materials: sanitizeMaterialsRecord(run.securedLoot?.materials),
          items: Array.isArray(run.securedLoot?.items)
            ? run.securedLoot.items
                .filter((it) => isRecord(it) && typeof it.id === 'string' && typeof it.name === 'string')
                .map((it) => ({ ...it }))
            : [],
        },
        ...(isRecord(run.divineModifiers)
          ? {
              divineModifiers: {
                ...(isFiniteNumber(run.divineModifiers.valorUntilSec)
                  ? { valorUntilSec: Math.max(0, run.divineModifiers.valorUntilSec) }
                  : {}),
                ...(isFiniteNumber(run.divineModifiers.curseUntilSec)
                  ? { curseUntilSec: Math.max(0, run.divineModifiers.curseUntilSec) }
                  : {}),
                ...(run.divineModifiers.guardianFury === true ? { guardianFury: true } : {}),
                ...(run.divineModifiers.safeRefuge === true ? { safeRefuge: true } : {}),
              },
            }
          : {}),
        ...(run.roomKind ? { roomKind: run.roomKind } : {}),
        ...(run.roomEventResolved ? { roomEventResolved: true } : {}),
        roomMonsters: Array.isArray(run.roomMonsters)
          ? run.roomMonsters.map((m) => ({
              id: m.id,
              species: m.species,
              hp: m.hp,
              maxHp: m.maxHp,
              ac: m.ac,
              ...(m.attackBonus !== undefined ? { attackBonus: m.attackBonus } : {}),
              ...(m.damageDie !== undefined ? { damageDie: m.damageDie } : {}),
              ...(m.damageBonus !== undefined ? { damageBonus: m.damageBonus } : {}),
              ...(m.isElite ? { isElite: true } : {}),
              ...(m.isBoss ? { isBoss: true } : {}),
              ...(m.enraged ? { enraged: true } : {}),
              ...(m.hasSummoned ? { hasSummoned: true } : {}),
              ...(m.isSummonedMinion ? { isSummonedMinion: true } : {}),
              ...(m.isMimicAmbush ? { isMimicAmbush: true } : {}),
              ...(typeof m.hitCount === 'number' && m.hitCount > 0 ? { hitCount: Math.floor(m.hitCount) } : {}),
            }))
          : [],
      }))
    : undefined;

  const villageIdSet = new Set(world.villages.map((v) => v.id));
  const sanitizedDiplomacy: Record<string, DiplomaticRelation> | undefined = world.diplomacy
    ? Object.fromEntries(
        Object.entries(world.diplomacy).filter(
          ([_key, rel]) =>
            rel &&
            typeof rel === 'object' &&
            villageIdSet.has(rel.villageAId) &&
            villageIdSet.has(rel.villageBId) &&
            rel.villageAId !== rel.villageBId
        )
      )
    : undefined;

  const activeClanIdSet = new Set(world.clans.filter((c) => !c.extinct).map((c) => c.id));
  const aliveAgentIdSet = new Set(world.agents.filter((a) => a.alive).map((a) => a.id));
  const sanitizedClanRelations: Record<string, ClanRelationEntry> | undefined = world.clanRelations
    ? (() => {
        const res: Record<string, ClanRelationEntry> = {};
        for (const [rawKey, entry] of Object.entries(world.clanRelations)) {
          const parts = rawKey.split('::');
          if (parts.length !== 2 || parts[0] === parts[1]) continue;
          if (!activeClanIdSet.has(parts[0]) || !activeClanIdSet.has(parts[1])) continue;
          if (!entry || typeof entry.score !== 'number' || !Number.isFinite(entry.score)) continue;
          const score = Math.round(Math.max(-100, Math.min(100, entry.score)) * 10) / 10;
          if (Math.abs(score) < 0.1) continue;
          const canonical = parts[0] < parts[1] ? `${parts[0]}::${parts[1]}` : `${parts[1]}::${parts[0]}`;
          res[canonical] = {
            score,
            ...(entry.lastReason ? { lastReason: entry.lastReason } : {}),
            ...(typeof entry.lastDay === 'number' && Number.isFinite(entry.lastDay)
              ? { lastDay: Math.floor(entry.lastDay) }
              : {}),
            ...(typeof entry.lastFeudDuelDay === 'number' && Number.isFinite(entry.lastFeudDuelDay)
              ? { lastFeudDuelDay: Math.floor(entry.lastFeudDuelDay) }
              : {}),
            ...(typeof entry.feudInstigatorAgentId === 'string' &&
            aliveAgentIdSet.has(entry.feudInstigatorAgentId)
              ? { feudInstigatorAgentId: entry.feudInstigatorAgentId }
              : {}),
          };
        }
        return Object.keys(res).length > 0 ? res : undefined;
      })()
    : undefined;

  const sanitizedCaravans: InterVillageCaravan[] | undefined = Array.isArray(
    world.interVillageCaravans
  )
    ? world.interVillageCaravans
        .filter((c) => c && villageIdSet.has(c.fromVillageId) && villageIdSet.has(c.toVillageId))
        .slice(0, 3)
    : undefined;

  const cleanRules = sanitizePartialWorldRules(world.rules);
  const {
    rules: _discardRules,
    liveChatterPool: _discardChatter,
    recentRumors: rawRumors,
    villagePets: rawPets,
    miracleMemories: rawMiracles,
    pendingPrayers: rawPendingPrayers,
    lastPrayerDay: rawLastPrayerDay,
    lostGodStatues: rawLostGodStatues,
    ...worldWithoutRules
  } = world;

  const validAspectSet = new Set<string>(LOST_GOD_ASPECTS);
  const sanitizedLostGodStatues: LostGodStatue[] | undefined = Array.isArray(rawLostGodStatues)
    ? (() => {
        const list: LostGodStatue[] = [];
        const seenAspects = new Set<string>();
        for (const s of rawLostGodStatues) {
          if (
            !s ||
            typeof s.id !== 'string' ||
            typeof s.aspect !== 'string' ||
            !validAspectSet.has(s.aspect) ||
            seenAspects.has(s.aspect) ||
            !isFiniteNumber(s.x) ||
            !isFiniteNumber(s.y)
          ) {
            continue;
          }
          seenAspects.add(s.aspect);
          const cleanVillages = Array.isArray(s.discoveredByVillageIds)
            ? Array.from(new Set(s.discoveredByVillageIds.filter((vid) => villageIdSet.has(vid))))
            : [];
          const cleanSilent = s.silentUntilDayByVillage
            ? Object.fromEntries(
                Object.entries(s.silentUntilDayByVillage).filter(
                  ([vid, d]) => villageIdSet.has(vid) && isFiniteNumber(d)
                ).map(([vid, d]) => [vid, Math.floor(d)])
              )
            : undefined;
          const hasValidDesecrator =
            typeof s.desecratedByVillageId === 'string' &&
            villageIdSet.has(s.desecratedByVillageId) &&
            isFiniteNumber(s.desecratedDay) &&
            isFiniteNumber(s.desecratedUntilDay);
          list.push({
            id: s.id.slice(0, 40),
            aspect: s.aspect as LostGodAspect,
            name: (typeof s.name === 'string' && s.name.trim() ? s.name : LOST_GOD_STATUE_CATALOG[s.aspect as LostGodAspect].statueName).slice(0, 48),
            x: Math.round(s.x),
            y: Math.round(s.y),
            discoveredByVillageIds: cleanVillages,
            ...(typeof s.firstDiscovererName === 'string' && s.firstDiscovererName.trim()
              ? { firstDiscovererName: s.firstDiscovererName.trim().slice(0, 32) }
              : {}),
            ...(cleanSilent && Object.keys(cleanSilent).length > 0
              ? { silentUntilDayByVillage: cleanSilent }
              : {}),
            ...(hasValidDesecrator
              ? {
                  desecratedByVillageId: s.desecratedByVillageId,
                  desecratedDay: Math.floor(s.desecratedDay!),
                  desecratedUntilDay: Math.floor(s.desecratedUntilDay!),
                }
              : {}),
          });
        }
        return list.length > 0 ? list : undefined;
      })()
    : undefined;

  const sanitizedPets = Array.isArray(rawPets)
    ? rawPets
        .filter(
          (p) =>
            p &&
            typeof p.id === 'string' &&
            typeof p.villageId === 'string' &&
            villageIdSet.has(p.villageId) &&
            (p.kind === 'dog' || p.kind === 'cat' || p.kind === 'fox') &&
            isFiniteNumber(p.x) &&
            isFiniteNumber(p.y)
        )
        .slice(0, 6)
        .map((p) => ({
          id: p.id.slice(0, 32),
          villageId: p.villageId,
          kind: p.kind,
          name: (typeof p.name === 'string' ? p.name.trim() : 'Bicho').slice(0, 20) || 'Bicho',
          ...(typeof p.ownerId === 'string' && p.ownerId.length > 0 ? { ownerId: p.ownerId } : {}),
          x: Math.round(p.x),
          y: Math.round(p.y),
        }))
    : undefined;

  const sanitizedMiracles = Array.isArray(rawMiracles)
    ? rawMiracles
        .filter(
          (m) =>
            m &&
            (m.k === 'earth_bounty' ||
              m.k === 'fertile_rain' ||
              m.k === 'controlled_storm' ||
              m.k === 'divine_creature' ||
              m.k === 'divine_weather') &&
            isFiniteNumber(m.x) &&
            isFiniteNumber(m.y) &&
            isFiniteNumber(m.day)
        )
        .slice(0, 3)
        .map((m) => ({
          k: m.k,
          x: Math.round(m.x),
          y: Math.round(m.y),
          day: Math.floor(m.day),
          positive: Boolean(m.positive),
        }))
    : undefined;

  const sanitizedRumors = Array.isArray(rawRumors)
    ? rawRumors
        .filter((r) => r && typeof r.text === 'string' && r.text.trim().length > 0 && isFiniteNumber(r.expiresDay))
        .slice(0, 6)
        .map((r) => ({
          id: typeof r.id === 'string' ? r.id : `rum_${Math.round(r.day || 0)}`,
          text: r.text.trim().slice(0, 96),
          day: isFiniteNumber(r.day) ? Number(r.day) : world.time.totalDays,
          expiresDay: Number(r.expiresDay),
          kind: r.kind || 'general',
          ...(Array.isArray(r.witnessIds) && r.witnessIds.length > 0
            ? { witnessIds: r.witnessIds.filter((id) => typeof id === 'string').slice(0, 6) }
            : {}),
        }))
    : undefined;

  const sanitizedMacroDirector = world.macroDirector
    ? (() => {
        const md = { ...world.macroDirector };
        if (md.lastErrorReason === 'timeout') {
          delete md.lastErrorReason;
          delete md.cooldownUntilMs;
        }
        return md;
      })()
    : world.macroDirector;

  const compactedResources = Array.isArray(world.resources)
    ? (world.resources.map((r) => compactResourceNodeForSave(r)) as unknown as ResourceNode[])
    : world.resources;

  const {
    decor: rawMapDecor,
    meadowPatches: rawMapMeadow,
    ...mapWithoutHeavyArrays
  } = world.map;
  const compactedMap = {
    ...mapWithoutHeavyArrays,
    decorC: encodeCompactDecor(Array.isArray(rawMapDecor) ? rawMapDecor : []),
    meadowC: encodeCompactMeadow(Array.isArray(rawMapMeadow) ? rawMapMeadow : []),
  } as unknown as WorldState['map'];

  const compactedChronicles = Array.isArray(world.chronicles)
    ? compactChroniclesHistory(world.chronicles).chronicles.map((ch) => {
        const { aiRefined: rawAiRefined, ...restCh } = ch;
        return {
          ...restCh,
          ...(typeof rawAiRefined === 'boolean' ? { aiRefined: rawAiRefined } : {}),
        };
      })
    : world.chronicles;

  const agentById = new Map(agents.map((a) => [a.id, a]));
  const sanitizedPrayers: PrayerRequest[] | undefined = Array.isArray(rawPendingPrayers)
    ? (() => {
        const seen = new Set<string>();
        const list: PrayerRequest[] = [];
        for (const p of rawPendingPrayers) {
          if (!p || typeof p.id !== 'string' || typeof p.agentId !== 'string') continue;
          if (seen.has(p.agentId)) continue;
          const ag = agentById.get(p.agentId);
          if (!ag || !ag.alive || ag.species !== 'human' || ag.inDungeonId || ag.captiveInStructureId || ag.unconscious) continue;
          if (!villageIdSet.has(p.villageId) || !villageIdSet.has(ag.villageId)) continue;
          if (!isFiniteNumber(p.expiresAtDay) || world.time.totalDays > p.expiresAtDay) continue;
          seen.add(p.agentId);
          const contextKind: PrayerContextKind = VALID_PRAYER_CONTEXTS.has(p.contextKind)
            ? p.contextKind
            : 'devotion';
          // Omite agentName/villageName/race redundantes no JSON em disco (hidratados no load) para garantir < 0,5 KB
          list.push({
            id: p.id.slice(0, 24),
            agentId: p.agentId.slice(0, 24),
            villageId: p.villageId.slice(0, 24),
            contextKind,
            promptText: (typeof p.promptText === 'string' ? p.promptText.trim() : 'Ouvi nossa prece.').slice(0, PRAYER_MAX_PROMPT_LENGTH),
            createdDay: isFiniteNumber(p.createdDay) ? Math.floor(p.createdDay) : world.time.totalDays,
            expiresAtDay: Math.floor(p.expiresAtDay),
          } as PrayerRequest);
          if (list.length >= MAX_PENDING_PRAYERS) break;
        }
        return list.length > 0 ? list : undefined;
      })()
    : undefined;

  const sanitizedVillages = Array.isArray(world.villages)
    ? world.villages.map((v) => {
        const cleanHistory = sanitizeHistoryLines(v.history, MAX_VILLAGE_HISTORY);
        const { history: _discardHistory, ...restVillage } = v;
        const cleanMaterials = sanitizeMaterialsRecord(v.materials);
        return cleanHistory.length > 0
          ? { ...restVillage, materials: cleanMaterials, history: cleanHistory }
          : { ...restVillage, materials: cleanMaterials };
      })
    : world.villages;

  const sanitizedClans = Array.isArray(world.clans)
    ? world.clans.map((c) => {
        const cleanHistory = sanitizeHistoryLines(c.history, MAX_CLAN_HISTORY);
        const { history: _discardHistory, ...restClan } = c;
        return cleanHistory.length > 0
          ? { ...restClan, history: cleanHistory }
          : restClan;
      })
    : world.clans;

  const sanitizedStructures = Array.isArray(world.structures)
    ? world.structures.map((s) =>
        s.kind === 'market_stall' && !s.complete ? sanitizeIncompleteMarketStall(s) : s
      )
    : world.structures;

  const sanitizedMerchantCaravan = normalizeMerchantCaravan(world.merchantCaravan, 0, 0).caravan;

  const sanitizedLootPouches = sanitizeLootPouchesForSave(world.lootPouches);

  const sanitizedGuildParties = Array.isArray(world.guildParties)
    ? world.guildParties.map((gp) => {
        const cleanDeepestByTheme = sanitizeGuildPartyDeepestFloorByTheme(gp.deepestFloorByTheme);
        const { deepestFloorByTheme: _discardDeepestByTheme, ...restGp } = gp;
        return {
          ...restGp,
          activeDungeonRunId:
            typeof gp.activeDungeonRunId === 'string' ? gp.activeDungeonRunId : null,
          ...(cleanDeepestByTheme !== undefined
            ? { deepestFloorByTheme: cleanDeepestByTheme }
            : {}),
        };
      })
    : world.guildParties;

  const sanitizedGoblinCamps = Array.isArray(world.goblinCamps)
    ? world.goblinCamps.map((c) => {
        const { rivalAgentId: rawRivalId, lastInternalDisputeDay: rawDisputeDay, ...rest } = c;
        const cleanRivalId =
          typeof rawRivalId === 'string' && rawRivalId.trim().length > 0
            ? rawRivalId.trim()
            : undefined;
        return {
          ...rest,
          ...(cleanRivalId ? { rivalAgentId: cleanRivalId } : {}),
          ...(isFiniteNumber(rawDisputeDay) && rawDisputeDay >= 0
            ? { lastInternalDisputeDay: Math.floor(rawDisputeDay) }
            : {}),
        };
      })
    : world.goblinCamps;

  const sanitizedBanditCamps = Array.isArray(world.banditCamps)
    ? world.banditCamps.map((c) => {
        const { rivalAgentId: rawRivalId, lastInternalDisputeDay: rawDisputeDay, ...rest } = c;
        const cleanRivalId =
          typeof rawRivalId === 'string' && rawRivalId.trim().length > 0
            ? rawRivalId.trim()
            : undefined;
        return {
          ...rest,
          ...(cleanRivalId ? { rivalAgentId: cleanRivalId } : {}),
          ...(isFiniteNumber(rawDisputeDay) && rawDisputeDay >= 0
            ? { lastInternalDisputeDay: Math.floor(rawDisputeDay) }
            : {}),
        };
      })
    : world.banditCamps;

  return {
    ...worldWithoutRules,
    villages: sanitizedVillages,
    clans: sanitizedClans,
    structures: sanitizedStructures,
    goblinCamps: sanitizedGoblinCamps,
    ...(sanitizedBanditCamps !== undefined ? { banditCamps: sanitizedBanditCamps } : {}),
    merchantCaravan: sanitizedMerchantCaravan,
    lootPouches: sanitizedLootPouches,
    ...(sanitizedGuildParties !== undefined ? { guildParties: sanitizedGuildParties } : {}),
    map: compactedMap,
    resources: compactedResources,
    ...(compactedChronicles !== undefined ? { chronicles: compactedChronicles } : {}),
    ...(sanitizedMacroDirector !== undefined ? { macroDirector: sanitizedMacroDirector } : {}),
    agents,
    animals,
    monsters,
    ...(world.highestVisitedFloorByTheme
      ? {
          highestVisitedFloorByTheme: (() => {
            const clean = createDefaultDeepestFloorByTheme();
            for (const theme of ALL_DUNGEON_THEMES) {
              const v = world.highestVisitedFloorByTheme?.[theme];
              if (isFiniteNumber(v) && v >= 0) {
                clean[theme] = Math.floor(v);
              }
            }
            return clean;
          })(),
        }
      : {}),
    ...(compactedDungeonRuns ? { dungeonRuns: compactedDungeonRuns } : {}),
    events: trimmedEvents,
    ...(sanitizedDiplomacy ? { diplomacy: sanitizedDiplomacy } : {}),
    ...(sanitizedClanRelations ? { clanRelations: sanitizedClanRelations } : {}),
    ...(sanitizedCaravans ? { interVillageCaravans: sanitizedCaravans } : {}),
    ...(Object.keys(cleanRules).length > 0 ? { rules: cleanRules } : {}),
    ...(sanitizedRumors && sanitizedRumors.length > 0 ? { recentRumors: sanitizedRumors } : {}),
    ...(sanitizedPets && sanitizedPets.length > 0 ? { villagePets: sanitizedPets } : {}),
    ...(sanitizedMiracles && sanitizedMiracles.length > 0 ? { miracleMemories: sanitizedMiracles } : {}),
    ...(sanitizedPrayers && sanitizedPrayers.length > 0 ? { pendingPrayers: sanitizedPrayers } : {}),
    ...(isFiniteNumber(rawLastPrayerDay) ? { lastPrayerDay: Math.floor(rawLastPrayerDay) } : {}),
    ...(sanitizedLostGodStatues ? { lostGodStatues: sanitizedLostGodStatues } : {}),
    ...(sanitizeSlimeFieldsRecord(world.slimeFields, villageIdSet)
      ? { slimeFields: sanitizeSlimeFieldsRecord(world.slimeFields, villageIdSet) }
      : { slimeFields: undefined }),
    ...(isFiniteNumber(world.kingSlimeCooldownUntilDay)
      ? { kingSlimeCooldownUntilDay: Math.floor(world.kingSlimeCooldownUntilDay) }
      : { kingSlimeCooldownUntilDay: undefined }),
    ...(world.startingMode === 'single_village' ||
    world.startingMode === 'four_kingdoms' ||
    world.startingMode === 'genesis'
      ? { startingMode: world.startingMode }
      : { startingMode: undefined }),
    ...(world.firstVillageFoundedDay === null
      ? { firstVillageFoundedDay: null }
      : isFiniteNumber(world.firstVillageFoundedDay)
        ? { firstVillageFoundedDay: Math.floor(world.firstVillageFoundedDay) }
        : { firstVillageFoundedDay: undefined }),
    ...(isFiniteNumber(world.lichWaveCursor)
      ? { lichWaveCursor: Math.max(0, Math.floor(world.lichWaveCursor)) }
      : { lichWaveCursor: undefined }),
    ...(sanitizeLastSummonedGenderByRace(world.lastSummonedGenderByRace)
      ? { lastSummonedGenderByRace: sanitizeLastSummonedGenderByRace(world.lastSummonedGenderByRace) }
      : { lastSummonedGenderByRace: undefined }),
    ...(world.peripheralHydrated ? { peripheralHydrated: true } : {}),
    dangerZones: undefined,
    corpses: [],
    consumedCorpseIds: [],
    pendingSounds: [],
    pendingVoices: [],
    pendingEffects: [],
    pendingCombatTexts: [],
    pendingSurfaceVfx: undefined,
  };
}

const VALID_PROFESSIONS_SET: ReadonlySet<string> = new Set<Profession>([
  'Sobrevivente',
  'Caçador',
  'Pescador',
  'Construtor',
  'Fazendeiro',
  'Curandeiro',
  'Mercador',
  'Ferreiro',
]);

function sanitizeProfessionMasteryRecord(
  raw: unknown
): Partial<Record<Profession, number>> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Partial<Record<Profession, number>> = {};
  let hasAny = false;
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'Sobrevivente' || !VALID_PROFESSIONS_SET.has(k)) continue;
    if (isFiniteNumber(v) && v > 0) {
      out[k as Profession] = Math.floor(v);
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

function sanitizeCraftedItemEntry(raw: unknown): CraftedItem | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;
  return raw as unknown as CraftedItem;
}

function sanitizeEquippedValuableItems(
  raw: unknown
): Partial<Record<'weapon' | 'armor' | 'shield', CraftedItem>> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Partial<Record<'weapon' | 'armor' | 'shield', CraftedItem>> = {};
  let hasAny = false;
  for (const slot of ['weapon', 'armor', 'shield'] as const) {
    const item = sanitizeCraftedItemEntry(raw[slot]);
    if (item) {
      out[slot] = item;
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

function sanitizeValuableCraftedItemsArray(raw: unknown): CraftedItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: CraftedItem[] = [];
  for (const entry of raw) {
    const item = sanitizeCraftedItemEntry(entry);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeStoredRelicsArray(raw: unknown): SpecialItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: SpecialItem[] = [];
  for (const entry of raw) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== 'string' ||
      entry.id.startsWith('eff_') ||
      typeof entry.name !== 'string' ||
      seen.has(entry.id)
    ) {
      continue;
    }
    if (
      entry.effect !== 'lifesteal' &&
      entry.effect !== 'fire_damage' &&
      entry.effect !== 'thorns' &&
      entry.effect !== 'swift'
    ) {
      continue;
    }
    seen.add(entry.id);
    out.push({
      id: entry.id,
      name: entry.name,
      effect: entry.effect,
      ...(entry.weaponKind === 'sword' ||
      entry.weaponKind === 'dagger' ||
      entry.weaponKind === 'mace'
        ? { weaponKind: entry.weaponKind }
        : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

const VALID_NEMESIS_STRENGTHS = new Set<string>(NEMESIS_STRENGTH_IDS);
const VALID_NEMESIS_WEAKNESSES = new Set<string>(NEMESIS_WEAKNESS_IDS);

function sanitizeNemesisProfile(
  raw: unknown,
  species?: Agent['species']
): NemesisProfile | undefined {
  if (!isRecord(raw)) return undefined;
  const strength =
    typeof raw.strength === 'string' && VALID_NEMESIS_STRENGTHS.has(raw.strength)
      ? (raw.strength as NemesisStrengthId)
      : null;
  const weakness =
    typeof raw.weakness === 'string' && VALID_NEMESIS_WEAKNESSES.has(raw.weakness)
      ? (raw.weakness as NemesisWeaknessId)
      : null;
  if (!strength || !weakness) return undefined;
  const epithet =
    typeof raw.epithet === 'string' && raw.epithet.trim().length > 0
      ? raw.epithet.trim().slice(0, 48)
      : 'o Infame';
  const rank: 1 | 2 | 3 = raw.rank === 3 ? 3 : raw.rank === 2 ? 2 : 1;
  const notoriety = isFiniteNumber(raw.notoriety)
    ? Math.max(0, Math.min(200, Math.floor(raw.notoriety)))
    : 0;
  const promotedDay = isFiniteNumber(raw.promotedDay) ? Math.max(1, Math.floor(raw.promotedDay)) : 1;
  const killsCount = isFiniteNumber(raw.killsCount) ? Math.max(0, Math.floor(raw.killsCount)) : 0;
  const guildEncountersSurvived = isFiniteNumber(raw.guildEncountersSurvived)
    ? Math.max(0, Math.floor(raw.guildEncountersSurvived))
    : 0;
  const deeds: NemesisDeed[] = Array.isArray(raw.deeds)
    ? raw.deeds
        .filter((d): d is Record<string, unknown> => isRecord(d))
        .map((d): NemesisDeed | null => {
          const text = typeof d.text === 'string' ? d.text.trim().slice(0, 90) : '';
          if (!text) return null;
          return {
            day: isFiniteNumber(d.day) ? Math.max(1, Math.floor(d.day)) : 1,
            text,
          };
        })
        .filter((d): d is NemesisDeed => d !== null)
        .slice(-NEMESIS_MAX_DEEDS)
    : [];
  const mountKind = species ? sanitizeNemesisMountKind(raw.mountKind, species) : undefined;
  return {
    rank,
    epithet,
    strength,
    weakness,
    promotedDay,
    notoriety,
    killsCount,
    guildEncountersSurvived,
    deeds,
    cheatedDeathUsed: raw.cheatedDeathUsed === true,
    ...(raw.scarred === true ? { scarred: true } : {}),
    ...(isFiniteNumber(raw.hiddenUntilDay) ? { hiddenUntilDay: Math.floor(raw.hiddenUntilDay) } : {}),
    ...(isFiniteNumber(raw.deathDay) ? { deathDay: Math.floor(raw.deathDay) } : {}),
    ...(raw.rewardGranted === true ? { rewardGranted: true } : {}),
    ...(raw.fugitive === true ? { fugitive: true } : {}),
    ...(isFiniteNumber(raw.lastChallengeDay) ? { lastChallengeDay: Math.floor(raw.lastChallengeDay) } : {}),
    ...(typeof raw.lastCampName === 'string' && raw.lastCampName.trim().length > 0
      ? { lastCampName: raw.lastCampName.trim().slice(0, 60) }
      : {}),
    ...(mountKind ? { mountKind } : {}),
  };
}

function sanitizeSlimeFieldsRecord(
  raw: unknown,
  validVillageIds: ReadonlySet<string>,
  shiftX = 0,
  shiftY = 0
): Record<string, SlimeFieldState> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Record<string, SlimeFieldState> = {};
  let hasAny = false;
  for (const [key, entry] of Object.entries(raw)) {
    if (!isRecord(entry)) continue;
    const villageId = typeof entry.villageId === 'string' ? entry.villageId : key;
    if (!validVillageIds.has(villageId)) continue;
    if (
      !isFiniteNumber(entry.chunkCol) ||
      !isFiniteNumber(entry.chunkRow) ||
      !isFiniteNumber(entry.centerX) ||
      !isFiniteNumber(entry.centerY)
    ) {
      continue;
    }
    out[villageId] = {
      villageId,
      chunkCol: Math.max(0, Math.floor(entry.chunkCol)),
      chunkRow: Math.max(0, Math.floor(entry.chunkRow)),
      centerX: Math.round(entry.centerX + shiftX),
      centerY: Math.round(entry.centerY + shiftY),
      kills: isFiniteNumber(entry.kills) ? Math.max(0, Math.floor(entry.kills)) : 0,
      ...(isFiniteNumber(entry.lastRefillDay)
        ? { lastRefillDay: Math.floor(entry.lastRefillDay) }
        : {}),
    };
    hasAny = true;
  }
  return hasAny ? out : undefined;
}

function sanitizeLastSummonedGenderByRace(
  raw: unknown
): Partial<Record<CivilizedRace, AgentGender>> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Partial<Record<CivilizedRace, AgentGender>> = {};
  const validRaces: readonly CivilizedRace[] = ['human', 'elf', 'dwarf', 'orc'];
  for (const r of validRaces) {
    const val = raw[r];
    if (val === 'male' || val === 'female') {
      out[r] = val;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function buildWorldSaveEnvelope(
  world: WorldState,
  camera?: Partial<SavedCameraSnapshot> | null,
  savedAt = new Date().toISOString(),
  compactDeadDiaries = false
): WorldSaveEnvelope {
  const sanitizedCamera = sanitizeCameraSnapshot(camera);
  return {
    saveVersion: SAVE_VERSION,
    savedAt,
    ...(sanitizedCamera ? { camera: sanitizedCamera } : {}),
    world: sanitizeWorldForSave(world, compactDeadDiaries),
  };
}

export function serializeWorldSave(
  world: WorldState,
  camera?: Partial<SavedCameraSnapshot> | null
): { json: string; savedAt: string; bytes: number } {
  const savedAt = new Date().toISOString();
  let json = JSON.stringify(buildWorldSaveEnvelope(world, camera, savedAt, false));
  // localStorage quotas in browsers count UTF-16 code units (2 bytes per char)
  if (json.length * 2 > MAX_SAFE_SAVE_BYTES) {
    json = JSON.stringify(buildWorldSaveEnvelope(world, camera, savedAt, true));
  }
  return { json, savedAt, bytes: json.length * 2 };
}

export function buildExportFilename(world: WorldState): string {
  const safeSeed = (world.seedCode || 'vale')
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-');
  return `projetogod-${safeSeed}-ano${world.time.year}-dia${world.time.totalDays}.json`;
}

function normalizeAgent(
  raw: Record<string, unknown>,
  protagonistSet: Set<string>,
  strictClassProficiency = true
): { agent: Agent; migrated: boolean } | null {
  if (
    typeof raw.id !== 'string' ||
    typeof raw.name !== 'string' ||
    !isFiniteNumber(raw.x) ||
    !isFiniteNumber(raw.y) ||
    !isRecord(raw.needs) ||
    !isRecord(raw.appearance)
  ) {
    return null;
  }

  let migrated = false;
  const base = raw as unknown as Agent;
  const innateTraits = Array.isArray(raw.innateTraits)
    ? (raw.innateTraits as Agent['innateTraits'])
    : [];
  const acquiredTraits = Array.isArray(raw.acquiredTraits)
    ? (raw.acquiredTraits as Agent['acquiredTraits'])
    : [];

  let stats: AgentStats;
  if (
    isRecord(raw.stats) &&
    isFiniteNumber(raw.stats.vig) &&
    isFiniteNumber(raw.stats.agi) &&
    isFiniteNumber(raw.stats.ast) &&
    isFiniteNumber(raw.stats.cor)
  ) {
    stats = {
      vig: clampStat(raw.stats.vig),
      agi: clampStat(raw.stats.agi),
      ast: clampStat(raw.stats.ast),
      cor: clampStat(raw.stats.cor),
    };
  } else {
    stats = hydrateLegacyAgentCombatFields({
      ...base,
      innateTraits,
      acquiredTraits,
    });
    migrated = true;
  }

  const level =
    isFiniteNumber(raw.level) && raw.level >= 1
      ? Math.min(MAX_AGENT_LEVEL, Math.round(raw.level))
      : ((migrated = true), 1);
  const rawXp =
    isFiniteNumber(raw.xp) && raw.xp >= 0
      ? Math.round(raw.xp)
      : ((migrated = true), 0);
  const maxXpForLevel = level >= MAX_AGENT_LEVEL ? 0 : Math.max(0, getXpForNextLevel(level) - 1);
  const xp = Math.min(rawXp, maxXpForLevel);
  if (xp !== rawXp) {
    migrated = true;
  }

  const speciesPre: AgentSpecies =
    raw.species === 'goblin' ? 'goblin' : raw.species === 'bandit' ? 'bandit' : 'human';
  const rawStage = raw.lifeStage;
  const ageVal = isFiniteNumber(raw.age) ? raw.age : 20;
  let lifeStage: Agent['lifeStage'];
  if (
    rawStage === 'child' ||
    rawStage === 'youth' ||
    rawStage === 'adult' ||
    rawStage === 'elder'
  ) {
    // Migração defensiva: humanos legados entre 8 e 14 anos salvos como 'child' passam para 'youth'
    if (speciesPre === 'human' && rawStage === 'child' && ageVal >= 8 && ageVal < 14) {
      lifeStage = 'youth';
      migrated = true;
    } else {
      lifeStage = rawStage;
    }
  } else {
    lifeStage = getLifeStage(ageVal);
    migrated = true;
  }

  const racePre: CivilizedRace | undefined =
    speciesPre === 'human'
      ? raw.race === 'human' || raw.race === 'elf' || raw.race === 'dwarf' || raw.race === 'orc'
        ? raw.race
        : 'human'
      : undefined;

  const computedMaxHp = computeAgentMaxHp({
    stats,
    level,
    innateTraits,
    lifeStage,
    race: racePre,
  });
  const maxHp =
    isFiniteNumber(raw.maxHp) && raw.maxHp > 0
      ? Math.round(raw.maxHp)
      : ((migrated = true), computedMaxHp);

  const rawHealthPct = isFiniteNumber(raw.needs.health)
    ? Math.max(0, Math.min(100, raw.needs.health))
    : 100;
  const hp = isFiniteNumber(raw.hp)
    ? Math.max(0, Math.min(maxHp, raw.hp))
    : ((migrated = true), (rawHealthPct / 100) * maxHp);

  const rawAppearance = raw.appearance as Record<string, unknown>;
  const gender: AgentGender =
    raw.gender === 'male' || raw.gender === 'female'
      ? (raw.gender as AgentGender)
      : ((): AgentGender => {
          migrated = true;
          if (rawAppearance?.beardStyle === 'short') return 'male';
          if (FEMALE_HUMAN_NAMES.includes(raw.name as string)) return 'female';
          if (MALE_HUMAN_NAMES.includes(raw.name as string)) return 'male';
          let hash = 0;
          const idStr = String(raw.id ?? '');
          for (let i = 0; i < idStr.length; i++) {
            hash = (hash * 31 + idStr.charCodeAt(i)) | 0;
          }
          return Math.abs(hash) % 2 === 0 ? 'female' : 'male';
        })();

  const rawHairStyle = rawAppearance?.hairStyle as string | undefined;
  const hairStyle = getGenderAppropriateHairStyle(rawHairStyle, gender, raw.id as string);
  if (hairStyle !== rawHairStyle) {
    migrated = true;
  }
  const beardStyle =
    gender === 'female' || lifeStage === 'child' || lifeStage === 'youth'
      ? 'none'
      : (rawAppearance?.beardStyle ?? 'none');
  const appearance = {
    ...rawAppearance,
    hairStyle,
    beardStyle,
  } as AgentAppearance;
  if (beardStyle !== rawAppearance.beardStyle) {
    migrated = true;
  }

  const species: AgentSpecies =
    raw.species === 'goblin' ? 'goblin' : raw.species === 'bandit' ? 'bandit' : 'human';
  if (raw.species !== 'human' && raw.species !== 'goblin' && raw.species !== 'bandit') {
    migrated = true;
  }
  const goblinRole: GoblinRole | undefined =
    species === 'goblin' &&
    (raw.goblinRole === 'scavenger' ||
      raw.goblinRole === 'tent_builder' ||
      raw.goblinRole === 'warrior' ||
      raw.goblinRole === 'archer' ||
      raw.goblinRole === 'shaman' ||
      raw.goblinRole === 'hobgoblin')
      ? raw.goblinRole
      : species === 'goblin'
        ? 'warrior'
        : undefined;
  const goblinCampId =
    species === 'goblin' && typeof raw.goblinCampId === 'string' ? raw.goblinCampId : undefined;
  const goblinRaidState =
    species === 'goblin' &&
    (raw.goblinRaidState === 'idle' ||
      raw.goblinRaidState === 'raiding' ||
      raw.goblinRaidState === 'retreating')
      ? raw.goblinRaidState
      : species === 'goblin'
        ? 'idle'
        : undefined;
  const banditCampId =
    species === 'bandit' && typeof raw.banditCampId === 'string' ? raw.banditCampId : undefined;
  const banditRole: BanditRole | undefined =
    species === 'bandit' &&
    (raw.banditRole === 'raider' || raw.banditRole === 'archer' || raw.banditRole === 'leader')
      ? raw.banditRole
      : species === 'bandit'
        ? 'raider'
        : undefined;
  const banditState: BanditState | undefined =
    species === 'bandit' &&
    (raw.banditState === 'idle' ||
      raw.banditState === 'patrolling' ||
      raw.banditState === 'extorting' ||
      raw.banditState === 'fighting' ||
      raw.banditState === 'retreating')
      ? raw.banditState
      : species === 'bandit'
        ? 'patrolling'
        : undefined;

  const profession = base.profession ?? 'Sobrevivente';
  const coins =
    isFiniteNumber(raw.coins) && raw.coins >= 0
      ? Math.floor(raw.coins)
      : ((migrated = true),
        species === 'goblin' || lifeStage === 'child' || lifeStage === 'youth'
          ? 0
          : FOUNDER_STARTING_COINS);
  const carryingPelts =
    isFiniteNumber(raw.carryingPelts) && raw.carryingPelts >= 0
      ? Math.floor(raw.carryingPelts)
      : 0;

  let equipment = createDefaultEquipment(profession, lifeStage);
  if (isRecord(raw.equipment)) {
    const rawEq = raw.equipment;
    const weaponKind =
      rawEq.weaponKind === 'spear' ||
      rawEq.weaponKind === 'bow' ||
      rawEq.weaponKind === 'sword' ||
      rawEq.weaponKind === 'dagger' ||
      rawEq.weaponKind === 'mace' ||
      rawEq.weaponKind === 'staff' ||
      rawEq.weaponKind === 'crossbow' ||
      rawEq.weaponKind === 'greataxe'
        ? rawEq.weaponKind
        : equipment.weaponKind;
    const weaponTier =
      rawEq.weaponTier === 'wood' || rawEq.weaponTier === 'stone' || rawEq.weaponTier === 'iron'
        ? rawEq.weaponTier
        : 'wood';
    const armorTier =
      rawEq.armorTier === 'none' ||
      rawEq.armorTier === 'wood' ||
      rawEq.armorTier === 'stone' ||
      rawEq.armorTier === 'iron'
        ? rawEq.armorTier
        : 'none';
    const hasExplicitWeaponTwoHanded = typeof rawEq.weaponTwoHanded === 'boolean';
    const weaponTwoHanded = hasExplicitWeaponTwoHanded
      ? rawEq.weaponTwoHanded
      : weaponKind === 'bow' || weaponKind === 'crossbow' || weaponKind === 'greataxe';
    const hasShield = !weaponTwoHanded && Boolean(rawEq.hasShield);
    const rawSpec = rawEq.specialItem;
    const specialItem: SpecialItem | null =
      isRecord(rawSpec) &&
      typeof rawSpec.id === 'string' &&
      typeof rawSpec.name === 'string' &&
      (rawSpec.effect === 'lifesteal' ||
        rawSpec.effect === 'fire_damage' ||
        rawSpec.effect === 'thorns' ||
        rawSpec.effect === 'swift')
        ? {
            id: rawSpec.id,
            name: rawSpec.name,
            effect: rawSpec.effect,
            ...(rawSpec.weaponKind === 'sword' ||
            rawSpec.weaponKind === 'dagger' ||
            rawSpec.weaponKind === 'mace'
              ? { weaponKind: rawSpec.weaponKind }
              : {}),
          }
        : null;
    const sanitizeRarity = (val: unknown): ItemRarity | undefined =>
      val === 'Comum' || val === 'Raro' || val === 'Lendário' || val === 'Único' ? val : undefined;
    const sanitizeArmorCategory = (val: unknown): ArmorCategory | undefined =>
      val === 'none' || val === 'light' || val === 'medium' || val === 'heavy' ? val : undefined;
    const sanitizeShieldKind = (val: unknown): ShieldKind | undefined =>
      val === 'buckler' || val === 'shield' ? val : undefined;

    equipment = {
      weaponKind,
      weaponTier,
      armorTier,
      hasShield,
      specialItem,
      ...(sanitizeRarity(rawEq.weaponRarity) ? { weaponRarity: sanitizeRarity(rawEq.weaponRarity) } : {}),
      ...(typeof rawEq.weaponName === 'string' ? { weaponName: rawEq.weaponName } : {}),
      ...(typeof rawEq.weaponCraftedBy === 'string' ? { weaponCraftedBy: rawEq.weaponCraftedBy } : {}),
      ...(isFiniteNumber(rawEq.weaponDurability) ? { weaponDurability: Math.max(0, Math.round(rawEq.weaponDurability)) } : {}),
      ...(isFiniteNumber(rawEq.weaponMaxDurability) ? { weaponMaxDurability: Math.max(1, Math.round(rawEq.weaponMaxDurability)) } : {}),
      ...(isRecord(rawEq.weaponBonuses) ? { weaponBonuses: rawEq.weaponBonuses as CraftedItemBonuses } : {}),
      ...(isRecord(rawEq.weaponRequirements) ? { weaponRequirements: rawEq.weaponRequirements as EquipRequirements } : {}),
      ...(typeof rawEq.weaponSpriteKey === 'string' ? { weaponSpriteKey: rawEq.weaponSpriteKey } : {}),
      ...(hasExplicitWeaponTwoHanded
        ? { weaponTwoHanded: rawEq.weaponTwoHanded as boolean }
        : weaponTwoHanded
          ? { weaponTwoHanded: true }
          : {}),
      ...(isFiniteNumber(rawEq.weaponDamageDie) ? { weaponDamageDie: Math.max(4, Math.min(12, Math.round(rawEq.weaponDamageDie))) } : {}),
      ...(sanitizeRarity(rawEq.armorRarity) ? { armorRarity: sanitizeRarity(rawEq.armorRarity) } : {}),
      ...(typeof rawEq.armorName === 'string' ? { armorName: rawEq.armorName } : {}),
      ...(typeof rawEq.armorCraftedBy === 'string' ? { armorCraftedBy: rawEq.armorCraftedBy } : {}),
      ...(isFiniteNumber(rawEq.armorDurability) ? { armorDurability: Math.max(0, Math.round(rawEq.armorDurability)) } : {}),
      ...(isFiniteNumber(rawEq.armorMaxDurability) ? { armorMaxDurability: Math.max(1, Math.round(rawEq.armorMaxDurability)) } : {}),
      ...(isRecord(rawEq.armorBonuses) ? { armorBonuses: rawEq.armorBonuses as CraftedItemBonuses } : {}),
      ...(isRecord(rawEq.armorRequirements) ? { armorRequirements: rawEq.armorRequirements as EquipRequirements } : {}),
      ...(sanitizeArmorCategory(rawEq.armorCategory) ? { armorCategory: sanitizeArmorCategory(rawEq.armorCategory) } : {}),
      ...(typeof rawEq.armorSpriteKey === 'string' ? { armorSpriteKey: rawEq.armorSpriteKey } : {}),
      ...(sanitizeRarity(rawEq.shieldRarity) ? { shieldRarity: sanitizeRarity(rawEq.shieldRarity) } : {}),
      ...(typeof rawEq.shieldName === 'string' ? { shieldName: rawEq.shieldName } : {}),
      ...(typeof rawEq.shieldCraftedBy === 'string' ? { shieldCraftedBy: rawEq.shieldCraftedBy } : {}),
      ...(isFiniteNumber(rawEq.shieldDurability) ? { shieldDurability: Math.max(0, Math.round(rawEq.shieldDurability)) } : {}),
      ...(isFiniteNumber(rawEq.shieldMaxDurability) ? { shieldMaxDurability: Math.max(1, Math.round(rawEq.shieldMaxDurability)) } : {}),
      ...(isRecord(rawEq.shieldBonuses) ? { shieldBonuses: rawEq.shieldBonuses as CraftedItemBonuses } : {}),
      ...(isRecord(rawEq.shieldRequirements) ? { shieldRequirements: rawEq.shieldRequirements as EquipRequirements } : {}),
      ...(sanitizeShieldKind(rawEq.shieldKind) ? { shieldKind: sanitizeShieldKind(rawEq.shieldKind) } : {}),
      ...(typeof rawEq.shieldSpriteKey === 'string' ? { shieldSpriteKey: rawEq.shieldSpriteKey } : {}),
      ...(typeof rawEq.weaponHeirloomFrom === 'string' && rawEq.weaponHeirloomFrom.trim()
        ? { weaponHeirloomFrom: rawEq.weaponHeirloomFrom.trim().slice(0, 32) }
        : {}),
      ...(typeof rawEq.armorHeirloomFrom === 'string' && rawEq.armorHeirloomFrom.trim()
        ? { armorHeirloomFrom: rawEq.armorHeirloomFrom.trim().slice(0, 32) }
        : {}),
      ...(typeof rawEq.shieldHeirloomFrom === 'string' && rawEq.shieldHeirloomFrom.trim()
        ? { shieldHeirloomFrom: rawEq.shieldHeirloomFrom.trim().slice(0, 32) }
        : {}),
    };
  } else {
    migrated = true;
  }

  const equipmentSlots = sanitizeAgentEquipmentSlots(raw.equipmentSlots);

  const defaultBag = createDefaultBag();
  let bag = defaultBag;
  if (isRecord(raw.bag)) {
    const rawSpare = raw.bag.spareRelic;
    const spareRelic: SpecialItem | null =
      isRecord(rawSpare) &&
      typeof rawSpare.id === 'string' &&
      typeof rawSpare.name === 'string' &&
      (rawSpare.effect === 'lifesteal' ||
        rawSpare.effect === 'fire_damage' ||
        rawSpare.effect === 'thorns' ||
        rawSpare.effect === 'swift')
        ? {
            id: rawSpare.id,
            name: rawSpare.name,
            effect: rawSpare.effect,
            ...(rawSpare.weaponKind === 'sword' ||
            rawSpare.weaponKind === 'dagger' ||
            rawSpare.weaponKind === 'mace'
              ? { weaponKind: rawSpare.weaponKind }
              : {}),
          }
        : null;
    const rawSpareCrafted = raw.bag.spareCraftedItem;
    const spareCraftedItem: CraftedItem | null =
      isRecord(rawSpareCrafted) &&
      typeof rawSpareCrafted.id === 'string' &&
      typeof rawSpareCrafted.name === 'string'
        ? (rawSpareCrafted as unknown as CraftedItem)
        : null;
    bag = {
      hasCampTent: Boolean(raw.bag.hasCampTent),
      travelRations:
        isFiniteNumber(raw.bag.travelRations) && raw.bag.travelRations >= 0
          ? Math.min(MAX_TRAVEL_RATIONS, Math.floor(raw.bag.travelRations))
          : 0,
      dungeonLoot:
        isFiniteNumber(raw.bag.dungeonLoot) && raw.bag.dungeonLoot >= 0
          ? Math.floor(raw.bag.dungeonLoot)
          : 0,
      spareRelic,
      materials: sanitizeMaterialsRecord(
        isRecord(raw.bag.materials)
          ? (raw.bag.materials as Partial<Record<BiomeMaterialId, number>>)
          : undefined
      ),
      spareCraftedItem,
      potions:
        isFiniteNumber(raw.bag.potions) && raw.bag.potions >= 0
          ? Math.min(2, Math.floor(raw.bag.potions))
          : 0,
    };
  } else {
    migrated = true;
  }

  const rawCamp = raw.activeCamp;
  const activeCamp =
    base.alive !== false &&
    isRecord(rawCamp) &&
    isFiniteNumber(rawCamp.x) &&
    isFiniteNumber(rawCamp.y)
      ? {
          x: rawCamp.x,
          y: rawCamp.y,
          pitchedDay: isFiniteNumber(rawCamp.pitchedDay) ? Math.floor(rawCamp.pitchedDay) : 1,
          cookedMeal: Boolean(rawCamp.cookedMeal),
        }
      : null;

  const lastAmbushDay = isFiniteNumber(raw.lastAmbushDay) ? Math.floor(raw.lastAmbushDay) : -99;
  const unconscious = Boolean(raw.unconscious);
  const unconsciousTimer = isFiniteNumber(raw.unconsciousTimer) ? Math.max(0, raw.unconsciousTimer) : 0;
  const deathSaves: DeathSavesState | undefined = isRecord(raw.deathSaves)
    ? {
        successes: isFiniteNumber(raw.deathSaves.successes) ? Math.max(0, Math.min(3, Math.floor(raw.deathSaves.successes))) : 0,
        failures: isFiniteNumber(raw.deathSaves.failures) ? Math.max(0, Math.min(3, Math.floor(raw.deathSaves.failures))) : 0,
        stable: Boolean(raw.deathSaves.stable),
        rollTimer: isFiniteNumber(raw.deathSaves.rollTimer) ? Math.max(0, raw.deathSaves.rollTimer) : 2.2,
      }
    : undefined;
  let guildClass: GuildClass | undefined;
  if (
    raw.guildClass === 'Cavaleiro' ||
    raw.guildClass === 'Arqueiro' ||
    raw.guildClass === 'Mago' ||
    raw.guildClass === 'Clérigo' ||
    raw.guildClass === 'Paladino' ||
    raw.guildClass === 'Ladrão'
  ) {
    guildClass = raw.guildClass;
  } else if (raw.guildClass === 'Vanguarda') {
    guildClass = 'Cavaleiro';
    migrated = true;
  } else if (raw.guildClass === 'Patrulheiro') {
    guildClass = 'Arqueiro';
    migrated = true;
  } else if (raw.guildClass === 'Arcanista') {
    guildClass = 'Mago';
    migrated = true;
  } else if (raw.guildClass === 'Curandeiro') {
    guildClass = 'Clérigo';
    migrated = true;
  }

  let guildRank: GuildRank | undefined;
  if (raw.guildRank === 'Bronze' || raw.guildRank === 'Prata' || raw.guildRank === 'Ouro') {
    guildRank = raw.guildRank;
  } else if (raw.guildRank === 'Novato') {
    guildRank = 'Bronze';
    migrated = true;
  }

  const {
    classSkillCooldown: _rawClassCd,
    disadvantageTimer: _rawDisadv,
    militiaRallyBannerId: _rawMilitiaBanner,
    militiaRallyUntilSec: _rawMilitiaUntil,
    relentlessEnduranceUsed: _rawRelentless,
    potionCooldownSec: _rawPotionCd,
    diplomaticMission: rawDiplomaticMission,
    vendettaMission: rawVendettaMission,
    downedByAgentId: _rawDownedByAgentId,
    pendingReply: _rawPendingReply,
    goblinDisorderTimer: _rawGoblinDisorderTimer,
    nemesis: _rawNemesis,
    ...cleanBase
  } = base;

  // v0.40.2: preserva diplomaticMission e vendettaMission válidos (alvos revalidados pós-load sem Math.random)
  const validLostGodAspects = new Set<string>(LOST_GOD_ASPECTS);
  let normalizedDiplomaticMission: Agent['diplomaticMission'] | undefined;
  if (
    species === 'human' &&
    base.alive !== false &&
    isRecord(rawDiplomaticMission) &&
    (rawDiplomaticMission.kind === 'war_raid' || rawDiplomaticMission.kind === 'ally_reinforce') &&
    typeof rawDiplomaticMission.targetVillageId === 'string' &&
    rawDiplomaticMission.targetVillageId.trim().length > 0 &&
    isFiniteNumber(rawDiplomaticMission.expiresSec) &&
    Number(rawDiplomaticMission.expiresSec) > 0
  ) {
    normalizedDiplomaticMission = {
      kind: rawDiplomaticMission.kind,
      targetVillageId: rawDiplomaticMission.targetVillageId.slice(0, 48),
      expiresSec: Math.min(900, Number(rawDiplomaticMission.expiresSec)),
      ...(typeof rawDiplomaticMission.resolved === 'boolean'
        ? { resolved: rawDiplomaticMission.resolved }
        : {}),
      ...(isFiniteNumber(rawDiplomaticMission.initialCount) && Number(rawDiplomaticMission.initialCount) > 0
        ? { initialCount: Math.max(1, Math.min(32, Math.floor(Number(rawDiplomaticMission.initialCount)))) }
        : {}),
      ...(typeof rawDiplomaticMission.arrived === 'boolean'
        ? { arrived: rawDiplomaticMission.arrived }
        : {}),
      ...(typeof rawDiplomaticMission.targetStatueId === 'string' &&
      rawDiplomaticMission.targetStatueId.trim().length > 0
        ? { targetStatueId: rawDiplomaticMission.targetStatueId.slice(0, 48) }
        : {}),
    };
  }

  let normalizedVendettaMission: Agent['vendettaMission'] | undefined;
  if (
    species === 'human' &&
    base.alive !== false &&
    isRecord(rawVendettaMission) &&
    rawVendettaMission.kind === 'duel_challenge' &&
    typeof rawVendettaMission.targetAgentId === 'string' &&
    rawVendettaMission.targetAgentId.trim().length > 0 &&
    typeof rawVendettaMission.targetVillageId === 'string' &&
    rawVendettaMission.targetVillageId.trim().length > 0 &&
    isFiniteNumber(rawVendettaMission.expiresSec) &&
    Number(rawVendettaMission.expiresSec) > 0
  ) {
    normalizedVendettaMission = {
      kind: 'duel_challenge',
      targetAgentId: rawVendettaMission.targetAgentId.slice(0, 48),
      targetVillageId: rawVendettaMission.targetVillageId.slice(0, 48),
      expiresSec: Math.min(900, Number(rawVendettaMission.expiresSec)),
      phase: rawVendettaMission.phase === 'dueling' ? 'dueling' : 'traveling',
      ...(typeof rawVendettaMission.clanRelationKey === 'string' &&
      rawVendettaMission.clanRelationKey.trim().length > 0
        ? { clanRelationKey: rawVendettaMission.clanRelationKey.slice(0, 80) }
        : {}),
      ...(typeof rawVendettaMission.blessedByAspect === 'string' &&
      validLostGodAspects.has(rawVendettaMission.blessedByAspect)
        ? { blessedByAspect: rawVendettaMission.blessedByAspect as LostGodAspect }
        : {}),
      ...(typeof rawVendettaMission.blessedAgentId === 'string' &&
      rawVendettaMission.blessedAgentId.trim().length > 0
        ? { blessedAgentId: rawVendettaMission.blessedAgentId.slice(0, 48) }
        : {}),
      ...(typeof rawVendettaMission.prophetInterceded === 'boolean'
        ? { prophetInterceded: rawVendettaMission.prophetInterceded }
        : {}),
    };
  }

  const race: CivilizedRace | undefined =
    species === 'human'
      ? raw.race === 'human' || raw.race === 'elf' || raw.race === 'dwarf' || raw.race === 'orc'
        ? raw.race
        : 'human'
      : undefined;

  let normalizedProfessionMastery = sanitizeProfessionMasteryRecord(raw.professionMastery);
  if (
    !normalizedProfessionMastery &&
    raw.professionMastery === undefined &&
    profession !== 'Sobrevivente' &&
    isFiniteNumber(raw.masteryXp) &&
    raw.masteryXp > 0
  ) {
    // Migração legada (v0.40.7): preserva maestria acumulada na profissão atual em formato esparso
    normalizedProfessionMastery = { [profession]: Math.floor(raw.masteryXp) };
    migrated = true;
  }
  const normalizedEquippedValuables = sanitizeEquippedValuableItems(raw.equippedValuableItems);
  const normalizedStoredValuables = sanitizeValuableCraftedItemsArray(raw.storedValuableItems);
  const normalizedStoredRelics = sanitizeStoredRelicsArray(raw.storedRelics);
  const normalizedNemesis =
    species === 'goblin' || species === 'bandit'
      ? sanitizeNemesisProfile(raw.nemesis, species)
      : undefined;
  const normalizedFactionPersonality =
    species === 'goblin' || species === 'bandit'
      ? sanitizeFactionPersonality(raw.factionPersonality, species) ??
        inferLegacyFactionPersonality(
          cleanBase.id,
          species,
          species === 'goblin' ? goblinRole : banditRole
        )
      : undefined;
  const normalizedLastAttackerId =
    typeof raw.lastAttackerId === 'string' && raw.lastAttackerId.trim().length > 0
      ? raw.lastAttackerId.trim()
      : undefined;
  const normalizedNemesisKills =
    isFiniteNumber(raw.nemesisKills) && raw.nemesisKills > 0
      ? Math.floor(raw.nemesisKills)
      : undefined;

  const migratedAgent: Agent = {
      ...cleanBase,
      species,
      ...(race ? { race } : {}),
      lifeStage,
      ...(goblinRole ? { goblinRole } : {}),
      ...(species === 'goblin' && raw.goblinRelicAscended === true
        ? { goblinRelicAscended: true }
        : {}),
      ...(species === 'human' && raw.isUnsettled === true
        ? { isUnsettled: true, villageId: '' }
        : {}),
      ...(goblinCampId ? { goblinCampId } : {}),
      ...(goblinRaidState ? { goblinRaidState } : {}),
      ...(species === 'goblin' && isFiniteNumber(_rawGoblinDisorderTimer)
        ? {
            goblinDisorderTimer: sanitizeNonNegativeTimer(
              _rawGoblinDisorderTimer,
              MAX_GOBLIN_DISORDER_TIMER_SEC
            ),
          }
        : {}),
      ...(banditCampId ? { banditCampId } : {}),
      ...(banditRole ? { banditRole } : {}),
      ...(banditState ? { banditState } : {}),
      ...(normalizedProfessionMastery ? { professionMastery: normalizedProfessionMastery } : {}),
      ...(normalizedEquippedValuables ? { equippedValuableItems: normalizedEquippedValuables } : {}),
      ...(normalizedStoredValuables ? { storedValuableItems: normalizedStoredValuables } : {}),
      ...(normalizedStoredRelics ? { storedRelics: normalizedStoredRelics } : {}),
      ...(normalizedLastAttackerId ? { lastAttackerId: normalizedLastAttackerId } : {}),
      ...(normalizedNemesisKills ? { nemesisKills: normalizedNemesisKills } : {}),
      ...(raw.lootDroppedOnDeath === true ? { lootDroppedOnDeath: true } : {}),
      ...(normalizedNemesis ? { nemesis: normalizedNemesis } : {}),
      ...(normalizedFactionPersonality ? { factionPersonality: normalizedFactionPersonality } : {}),
      ...(normalizedDiplomaticMission ? { diplomaticMission: normalizedDiplomaticMission } : {}),
      ...(normalizedVendettaMission ? { vendettaMission: normalizedVendettaMission } : {}),
      gender,
      appearance,
      clanId:
        species === 'goblin' || species === 'bandit'
          ? null
          : typeof raw.clanId === 'string'
            ? raw.clanId
            : null,
      ...(species === 'human' &&
      base.alive !== false &&
      (raw.councilRole === 'chief' ||
        raw.councilRole === 'marshal' ||
        raw.councilRole === 'treasurer')
        ? { councilRole: raw.councilRole as CouncilRole }
        : {}),
      isProtagonist:
        typeof raw.isProtagonist === 'boolean'
          ? raw.isProtagonist
          : protagonistSet.has(raw.id),
      lastDangerAlertDay: isFiniteNumber(raw.lastDangerAlertDay) ? raw.lastDangerAlertDay : -999,
      traits: Array.isArray(raw.traits) ? (raw.traits as Agent['traits']) : [],
      innateTraits,
      acquiredTraits,
      childrenIds: Array.isArray(raw.childrenIds) ? (raw.childrenIds as string[]) : [],
      relationships: isRecord(raw.relationships)
        ? Object.fromEntries(
            Object.entries(raw.relationships)
              .filter(([, val]) => isRecord(val))
              .map(([k, val]) => {
                const rv = val as Record<string, unknown>;
                const aff = isFiniteNumber(rv.affinity)
                  ? Math.max(-100, Math.min(100, rv.affinity))
                  : 0;
                const relType =
                  rv.relation === 'partner' ||
                  rv.relation === 'friend' ||
                  rv.relation === 'rival'
                    ? rv.relation
                    : 'stranger';
                const lf = isRecord(rv.lastFriction)
                  && typeof rv.lastFriction.code === 'string'
                  && VALID_FRICTION_CODES.has(rv.lastFriction.code as FrictionCode)
                  && isFiniteNumber(rv.lastFriction.day)
                  ? {
                      code: rv.lastFriction.code as FrictionCode,
                      day: Math.floor(rv.lastFriction.day),
                    }
                  : undefined;
                return [
                  k,
                  {
                    targetId: typeof rv.targetId === 'string' ? rv.targetId : k,
                    affinity: aff,
                    relation: relType,
                    ...(lf ? { lastFriction: lf } : {}),
                  },
                ];
              })
          ) as Agent['relationships']
        : {},
      diary: Array.isArray(raw.diary)
        ? (raw.diary as Agent['diary'])
            .filter((d) => d && typeof d === 'object' && typeof d.text === 'string')
            .map((d) => ({
              id: typeof d.id === 'string' ? d.id : `dia_${raw.id}_${d.day ?? 1}`,
              day: isFiniteNumber(d.day) ? d.day : 1,
              year: isFiniteNumber(d.year) ? d.year : 1,
              season: d.season,
              category: d.category,
              text: d.text,
              ...(d.aiRefined === true ? { aiRefined: true } : {}),
            }))
        : [],
      stats,
      level,
      xp,
      hp,
      maxHp,
      combatCooldown: sanitizeNonNegativeTimer(raw.combatCooldown, MAX_AGENT_COMBAT_COOLDOWN_SEC),
      ...(species === 'human' && race === 'orc' && typeof raw.relentlessEnduranceUsed === 'boolean'
        ? { relentlessEnduranceUsed: raw.relentlessEnduranceUsed }
        : {}),
      carryingMeat: Boolean(raw.carryingMeat),
      carryingPelts,
      coins,
      equipment,
      equipmentSlots,
      bag,
      activeCamp,
      ...(isFiniteNumber(raw.deathYear) ? { deathYear: Math.floor(raw.deathYear) } : {}),
      lastAmbushDay,
      unconscious,
      unconsciousTimer,
      ...(deathSaves ? { deathSaves } : {}),
      ...(typeof raw.downedByLabel === 'string' ? { downedByLabel: raw.downedByLabel } : {}),
      toughnessXp: isFiniteNumber(raw.toughnessXp) ? Math.max(0, Math.floor(raw.toughnessXp)) : 0,
      guildMember: Boolean(raw.guildMember),
      ...(guildClass ? { guildClass } : {}),
      ...(guildRank ? { guildRank } : {}),
      guildQuestsCompleted: isFiniteNumber(raw.guildQuestsCompleted)
        ? Math.max(0, Math.floor(raw.guildQuestsCompleted))
        : 0,
      ...(isFiniteNumber(raw.guildQuestsFailed)
        ? { guildQuestsFailed: Math.max(0, Math.floor(raw.guildQuestsFailed)) }
        : {}),
      partyId: typeof raw.partyId === 'string' ? raw.partyId : null,
      inDungeonId: typeof raw.inDungeonId === 'string' ? raw.inDungeonId : null,
      ...(isFiniteNumber(raw.dungeonFloor)
        ? { dungeonFloor: Math.max(0, Math.floor(raw.dungeonFloor)) }
        : {}),
      ...(isFiniteNumber(raw.dungeonRetreatDebuffUntilDay)
        ? { dungeonRetreatDebuffUntilDay: Math.floor(raw.dungeonRetreatDebuffUntilDay) }
        : {}),
      ...(isFiniteNumber(raw.defeatMarks)
        ? { defeatMarks: Math.max(0, Math.floor(raw.defeatMarks)) }
        : {}),
      captiveInStructureId:
        typeof raw.captiveInStructureId === 'string' ? raw.captiveInStructureId : null,
      ...(isFiniteNumber(raw.goblinRitualBuffUntilDay)
        ? { goblinRitualBuffUntilDay: Math.floor(raw.goblinRitualBuffUntilDay) }
        : {}),
      moodMemories: Array.isArray(raw.moodMemories)
        ? (raw.moodMemories as MoodMemory[])
            .filter(
              (m) =>
                isRecord(m) &&
                typeof m.kind === 'string' &&
                typeof m.label === 'string' &&
                isFiniteNumber(m.delta) &&
                isFiniteNumber(m.expiresDay)
            )
            .slice(0, MAX_MOOD_MEMORIES)
        : [],
      moodScore: isFiniteNumber(raw.moodScore)
        ? Math.max(0, Math.min(100, Math.round(raw.moodScore)))
        : 60,
      lowMoodSustainedSec: isFiniteNumber(raw.lowMoodSustainedSec)
        ? Math.max(0, raw.lowMoodSustainedSec)
        : 0,
      inspiration:
        isRecord(raw.inspiration) &&
        typeof raw.inspiration.kind === 'string' &&
        isFiniteNumber(raw.inspiration.expiresDay)
          ? (raw.inspiration as unknown as AgentInspiration)
          : null,
      mentalBreak:
        base.alive !== false &&
        isRecord(raw.mentalBreak) &&
        typeof raw.mentalBreak.kind === 'string' &&
        isFiniteNumber(raw.mentalBreak.remainingSec) &&
        raw.mentalBreak.remainingSec > 0
          ? (raw.mentalBreak as unknown as MentalBreakState)
          : null,
      lastMentalBreakDay: isFiniteNumber(raw.lastMentalBreakDay)
        ? Math.floor(raw.lastMentalBreakDay)
        : -999,
      condition:
        base.alive !== false &&
        isRecord(raw.condition) &&
        typeof raw.condition.kind === 'string' &&
        isFiniteNumber(raw.condition.severity)
          ? (raw.condition as unknown as HealthCondition)
          : null,
      magicHealCooldown: isFiniteNumber(raw.magicHealCooldown)
        ? Math.max(0, raw.magicHealCooldown)
        : 0,
      carryingHerbs: isFiniteNumber(raw.carryingHerbs)
        ? Math.max(0, Math.floor(raw.carryingHerbs))
        : 0,
      ...(typeof raw.nickname === 'string' && raw.nickname.trim().length > 0
        ? { nickname: raw.nickname.trim().slice(0, 20) }
        : {}),
      ...(base.alive !== false &&
      isRecord(raw.lifeGoal) &&
      typeof raw.lifeGoal.k === 'string' &&
      (raw.lifeGoal.k === 'master_craft' ||
        raw.lifeGoal.k === 'build_home' ||
        raw.lifeGoal.k === 'raise_family' ||
        raw.lifeGoal.k === 'guild_glory' ||
        raw.lifeGoal.k === 'protect_village' ||
        raw.lifeGoal.k === 'wealth' ||
        raw.lifeGoal.k === 'lore_seeker')
        ? {
            lifeGoal: {
              k: raw.lifeGoal.k as LifeGoalKind,
              ...(isFiniteNumber(raw.lifeGoal.p)
                ? { p: Math.max(0, Math.floor(raw.lifeGoal.p)) }
                : {}),
              ...(isFiniteNumber(raw.lifeGoal.target)
                ? { target: Math.max(1, Math.floor(raw.lifeGoal.target)) }
                : {}),
            } satisfies LifeGoalState,
          }
        : {}),
      ...(base.alive !== false && Array.isArray(raw.bondMemories)
        ? (() => {
            const validCodes = new Set<string>([
              'shared_danger',
              'saved_life',
              'forged_gift',
              'childhood',
              'mentored',
              'married',
              'parent_child',
              'long_talk',
              'rivalry',
              'inherited',
            ]);
            const cleaned: BondMemory[] = (raw.bondMemories as unknown[])
              .filter(
                (m): m is Record<string, unknown> =>
                  isRecord(m) &&
                  typeof m.t === 'string' &&
                  m.t.length > 0 &&
                  typeof m.k === 'string' &&
                  validCodes.has(m.k) &&
                  isFiniteNumber(m.d)
              )
              .slice(0, 4)
              .map((m) => ({
                t: m.t as string,
                k: m.k as BondMemoryCode,
                d: Math.max(1, Math.floor(m.d as number)),
              }));
            return cleaned.length > 0 ? { bondMemories: cleaned } : {};
          })()
        : {}),
      ...(isRecord(raw.prophet) &&
      typeof raw.prophet.aspect === 'string' &&
      (raw.prophet.aspect === 'light' ||
        raw.prophet.aspect === 'flame' ||
        raw.prophet.aspect === 'nature' ||
        raw.prophet.aspect === 'shadow') &&
      typeof raw.prophet.statueId === 'string'
        ? {
            prophet: {
              aspect: raw.prophet.aspect as LostGodAspect,
              statueId: raw.prophet.statueId.slice(0, 40),
              ordainedDay: isFiniteNumber(raw.prophet.ordainedDay)
                ? Math.max(0, Math.floor(raw.prophet.ordainedDay))
                : 1,
              statsGranted: true,
            } satisfies AgentProphetState,
          }
        : {}),
  };

  if (
    species === 'human' &&
    enforceAgentEquipmentProficiency(migratedAgent, { strictClassProficiency })
  ) {
    migrated = true;
  }

  return {
    migrated,
    agent: migratedAgent,
  };
}

function normalizeDivineWeather(raw: unknown): DivineWeatherState | null {
  if (!isRecord(raw)) return null;
  if (raw.kind !== 'fertile_rain' && raw.kind !== 'controlled_storm') return null;
  if (!isFiniteNumber(raw.remainingSeconds) || raw.remainingSeconds <= 0) return null;
  const durationSeconds = isFiniteNumber(raw.durationSeconds)
    ? raw.durationSeconds
    : raw.remainingSeconds;
  const epicenter =
    isRecord(raw.epicenter) && isFiniteNumber(raw.epicenter.x) && isFiniteNumber(raw.epicenter.y)
      ? { x: raw.epicenter.x, y: raw.epicenter.y }
      : undefined;

  return {
    kind: raw.kind,
    remainingSeconds: raw.remainingSeconds,
    durationSeconds,
    ...(epicenter ? { epicenter } : {}),
  };
}

const VALID_MONSTER_SPECIES: ReadonlySet<string> = VALID_MONSTER_SPECIES_SET;

const VALID_DUNGEON_THEMES: ReadonlySet<string> = new Set<DungeonTheme>(ALL_DUNGEON_THEMES);
const VALID_DUNGEON_RUN_PHASES: ReadonlySet<string> = new Set<DungeonRunPhase>([
  'entering',
  'combat',
  'rest_choice',
  'extracting',
]);
const VALID_DUNGEON_ROOM_KINDS: ReadonlySet<string> = new Set<DungeonRoomKind>([
  'combat',
  'altar',
  'chest',
  'fountain',
  'trap',
  'elite',
  'boss',
  'rest',
]);

const VALID_CARAVAN_PHASES: ReadonlySet<string> = new Set<MerchantCaravanPhase>([
  'arriving',
  'parked',
  'departing',
]);

const MIN_CARAVAN_MARKUP_MULTIPLIER = 0.01;
const MAX_CARAVAN_MARKUP_MULTIPLIER = 5;

/**
 * Normaliza `markupMultiplier` para 2 casas decimais dentro de [0.01, 5],
 * garantindo que valores positivos pequenos (ex.: 0.004) nunca virem 0 no round-trip.
 */
function sanitizeCaravanMarkupMultiplier(value: number): number {
  const rounded = Number(value.toFixed(2));
  return Math.max(
    MIN_CARAVAN_MARKUP_MULTIPLIER,
    Math.min(MAX_CARAVAN_MARKUP_MULTIPLIER, rounded)
  );
}

const MARKET_GEAR_INVENTORY_KEYS: ReadonlyArray<keyof MarketGearInventory> = [
  'stoneWeapons',
  'ironWeapons',
  'woodArmor',
  'stoneArmor',
  'ironArmor',
  'shields',
];

/**
 * Sanitiza `stallGearInventory` parcial de uma barraquinha ainda em construção (`complete: false`),
 * preservando zeros e valores válidos presentes sem inventar chaves ausentes.
 */
function sanitizePartialMarketGearInventory(
  raw: unknown
): Partial<MarketGearInventory> | undefined {
  if (!isRecord(raw)) return undefined;
  const clean: Partial<MarketGearInventory> = {};
  for (const key of MARKET_GEAR_INVENTORY_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    const val = raw[key];
    if (isFiniteNumber(val) && val >= 0) {
      clean[key] = Math.floor(val);
    }
  }
  return clean;
}

/**
 * Sanitiza uma `market_stall` incompleta (`complete: false`) campo a campo, sem inventar
 * `stallTents` ou `stallGearInventory` ausentes, sem completar chaves faltantes e sem mutar `base`.
 */
function sanitizeIncompleteMarketStall(base: Structure): Structure {
  const {
    stallCoins: rawCoins,
    stallFood: rawFood,
    stallPelts: rawPelts,
    stallGearStock: rawGearStock,
    stallTents: rawStallTents,
    stallGearInventory: rawStallGearInventory,
    stallSpecialItem: rawSpecialItem,
    stallCraftedItems: rawCraftedItems,
    ...rest
  } = base;
  const sanitizedPartialGear = sanitizePartialMarketGearInventory(rawStallGearInventory);
  return {
    ...rest,
    ...(isFiniteNumber(rawCoins) ? { stallCoins: rawCoins } : {}),
    ...(isFiniteNumber(rawFood) ? { stallFood: rawFood } : {}),
    ...(isFiniteNumber(rawPelts) ? { stallPelts: rawPelts } : {}),
    ...(isFiniteNumber(rawGearStock) ? { stallGearStock: rawGearStock } : {}),
    ...(isFiniteNumber(rawStallTents)
      ? { stallTents: Math.max(0, Math.min(MAX_STALL_TENTS, Math.floor(rawStallTents))) }
      : {}),
    ...(sanitizedPartialGear !== undefined
      ? { stallGearInventory: sanitizedPartialGear as MarketGearInventory }
      : {}),
    ...(rawSpecialItem !== undefined
      ? { stallSpecialItem: isRecord(rawSpecialItem) ? { ...rawSpecialItem } : rawSpecialItem }
      : {}),
    ...(Array.isArray(rawCraftedItems)
      ? {
          stallCraftedItems: rawCraftedItems
            .filter(
              (item) => isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string'
            )
            .map((item) => ({ ...item })),
        }
      : {}),
  };
}

function sanitizeLootPouchesForSave(rawPouches: LootPouch[] | undefined): LootPouch[] {
  if (!Array.isArray(rawPouches)) return [];
  return rawPouches
    .filter(
      (p) =>
        isRecord(p) &&
        typeof p.id === 'string' &&
        isFiniteNumber(p.x) &&
        isFiniteNumber(p.y) &&
        !p.claimed
    )
    .map((p) => ({
      ...p,
      claimed: false,
      ...(p.neverExpires ? { neverExpires: true } : {}),
      ...(p.tornMap ? { tornMap: true } : {}),
      materials: sanitizeMaterialsRecord(p.materials),
    }));
}

function sanitizeGuildPartyDeepestFloorByTheme(
  raw: unknown
): Partial<Record<DungeonTheme, number>> | undefined {
  if (!isRecord(raw)) return undefined;
  const clean: Partial<Record<DungeonTheme, number>> = {};
  for (const theme of ALL_DUNGEON_THEMES) {
    const val = raw[theme];
    if (isFiniteNumber(val) && val >= 0) {
      clean[theme] = Math.floor(val);
    }
  }
  return clean;
}

function normalizeMerchantCaravan(
  raw: unknown,
  shiftX: number,
  shiftY: number
): { caravan: MerchantCaravanState | null; migrated: boolean } {
  if (raw === undefined || raw === null) {
    return { caravan: null, migrated: false };
  }
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    !raw.id ||
    typeof raw.merchantName !== 'string' ||
    !raw.merchantName ||
    typeof raw.phase !== 'string' ||
    !VALID_CARAVAN_PHASES.has(raw.phase) ||
    !isFiniteNumber(raw.x) ||
    !isFiniteNumber(raw.y) ||
    !isFiniteNumber(raw.anchorX) ||
    !isFiniteNumber(raw.anchorY) ||
    !isFiniteNumber(raw.arrivedDay) ||
    !isFiniteNumber(raw.departDay) ||
    !isFiniteNumber(raw.coins) ||
    raw.coins < 0 ||
    !isFiniteNumber(raw.markupMultiplier) ||
    raw.markupMultiplier <= 0 ||
    raw.markupMultiplier > MAX_CARAVAN_MARKUP_MULTIPLIER
  ) {
    return { caravan: null, migrated: true };
  }

  const fogMapOffer = isFiniteNumber(raw.fogMapOffer)
    ? Math.max(0, Math.min(5, Math.floor(raw.fogMapOffer)))
    : 0;

  const craftedStock: CraftedItem[] = Array.isArray(raw.craftedStock)
    ? (raw.craftedStock as CraftedItem[])
        .filter(
          (item) => isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string'
        )
        .map((item) => ({ ...item }))
    : [];

  const rawSpec = raw.specialItem;
  const specialItem: SpecialItem | null =
    isRecord(rawSpec) &&
    typeof rawSpec.id === 'string' &&
    typeof rawSpec.name === 'string' &&
    (rawSpec.effect === 'lifesteal' ||
      rawSpec.effect === 'fire_damage' ||
      rawSpec.effect === 'thorns' ||
      rawSpec.effect === 'swift')
      ? {
          id: rawSpec.id,
          name: rawSpec.name,
          effect: rawSpec.effect,
          ...(rawSpec.weaponKind === 'sword' ||
          rawSpec.weaponKind === 'dagger' ||
          rawSpec.weaponKind === 'mace'
            ? { weaponKind: rawSpec.weaponKind }
            : {}),
        }
      : null;

  const sanitizedRouteVillageIds = Array.isArray(raw.routeVillageIds)
    ? raw.routeVillageIds
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .map((id) => id.trim())
        .slice(0, 16)
    : undefined;
  const sanitizedRouteIndex = isFiniteNumber(raw.routeIndex)
    ? sanitizedRouteVillageIds && sanitizedRouteVillageIds.length > 0
      ? Math.max(0, Math.min(sanitizedRouteVillageIds.length - 1, Math.floor(raw.routeIndex)))
      : Math.max(0, Math.floor(raw.routeIndex))
    : undefined;
  const sanitizedTargetVillageId =
    typeof raw.targetVillageId === 'string' && raw.targetVillageId.trim().length > 0
      ? raw.targetVillageId.trim()
      : undefined;
  const sanitizedFogMapsOfferedThisTour = isFiniteNumber(raw.fogMapsOfferedThisTour)
    ? Math.max(0, Math.min(2, Math.floor(raw.fogMapsOfferedThisTour)))
    : undefined;

  const facing: 1 | -1 = raw.facing === -1 ? -1 : 1;
  return {
    migrated: false,
    caravan: {
      id: raw.id,
      merchantName: raw.merchantName,
      x: raw.x + shiftX,
      y: raw.y + shiftY,
      anchorX: raw.anchorX + shiftX,
      anchorY: raw.anchorY + shiftY,
      facing,
      phase: raw.phase as MerchantCaravanPhase,
      arrivedDay: Math.max(1, Math.floor(raw.arrivedDay)),
      departDay: Math.max(1, Math.floor(raw.departDay)),
      coins: Math.floor(raw.coins),
      markupMultiplier: sanitizeCaravanMarkupMultiplier(raw.markupMultiplier),
      materialsOffer: sanitizeMaterialsRecord(
        isRecord(raw.materialsOffer)
          ? (raw.materialsOffer as Partial<Record<BiomeMaterialId, number>>)
          : undefined
      ),
      craftedStock,
      medicineOffer: isFiniteNumber(raw.medicineOffer) ? Math.max(0, Math.floor(raw.medicineOffer)) : 0,
      ...(isFiniteNumber(raw.potionOffer)
        ? { potionOffer: Math.max(0, Math.min(3, Math.floor(raw.potionOffer))) }
        : {}),
      fogMapOffer,
      specialItem,
      lastTradeDay: isFiniteNumber(raw.lastTradeDay) ? Math.floor(raw.lastTradeDay) : -999,
      ...(isFiniteNumber(raw.roadIndex) ? { roadIndex: Math.max(-1, Math.floor(raw.roadIndex)) } : {}),
      ...(raw.roadDirection === 1 || raw.roadDirection === -1
        ? { roadDirection: raw.roadDirection }
        : {}),
      ...(sanitizedTargetVillageId ? { targetVillageId: sanitizedTargetVillageId } : {}),
      ...(sanitizedRouteVillageIds && sanitizedRouteVillageIds.length > 0
        ? { routeVillageIds: sanitizedRouteVillageIds }
        : {}),
      ...(sanitizedRouteIndex !== undefined ? { routeIndex: sanitizedRouteIndex } : {}),
      ...(sanitizedFogMapsOfferedThisTour !== undefined
        ? { fogMapsOfferedThisTour: sanitizedFogMapsOfferedThisTour }
        : {}),
      travelerAlive: raw.travelerAlive !== false,
      travelerHp: isFiniteNumber(raw.travelerHp) ? Math.max(0, Math.round(raw.travelerHp)) : 36,
      travelerMaxHp: isFiniteNumber(raw.travelerMaxHp) ? Math.max(1, Math.round(raw.travelerMaxHp)) : 36,
      travelerFacing: raw.travelerFacing === -1 ? -1 : raw.travelerFacing === 1 ? 1 : facing,
      travelerCombatCooldown: sanitizeNonNegativeTimer(
        raw.travelerCombatCooldown,
        MAX_CARAVAN_COMBAT_COOLDOWN_SEC
      ),
      travelerWalkPhase:
        typeof raw.travelerWalkPhase === 'number' &&
        Number.isFinite(raw.travelerWalkPhase) &&
        raw.travelerWalkPhase >= 0
          ? Object.is(raw.travelerWalkPhase, -0)
            ? 0
            : raw.travelerWalkPhase
          : 0,
      ...(isFiniteNumber(raw.ambushedDay) ? { ambushedDay: Math.floor(raw.ambushedDay) } : {}),
      ...(typeof raw.escortPartyId === 'string'
        ? { escortPartyId: raw.escortPartyId }
        : raw.escortPartyId === null
          ? { escortPartyId: null }
          : {}),
      ambushActive: Boolean(raw.ambushActive),
    },
  };
}

function validateAndMigrateWorld(rawWorld: unknown): {
  world: WorldState;
  migrated: boolean;
  legacyShiftX: number;
  legacyShiftY: number;
} | null {
  if (!isRecord(rawWorld)) return null;

  if (
    !isFiniteNumber(rawWorld.seed) ||
    typeof rawWorld.seedCode !== 'string' ||
    !rawWorld.seedCode ||
    typeof rawWorld.valleyName !== 'string' ||
    !rawWorld.valleyName ||
    !isFiniteNumber(rawWorld.nextId)
  ) {
    return null;
  }

  const time = rawWorld.time;
  if (
    !isRecord(time) ||
    !isFiniteNumber(time.totalDays) ||
    !isFiniteNumber(time.dayOfSeason) ||
    !isFiniteNumber(time.seasonIndex) ||
    !isFiniteNumber(time.year) ||
    !isFiniteNumber(time.dayProgress) ||
    typeof time.season !== 'string' ||
    typeof time.dayPhase !== 'string'
  ) {
    return null;
  }
  const normalizedYear = Math.max(1, Math.floor(time.year));
  const normalizedSeasonIndex = ((Math.floor(time.seasonIndex) % 4) + 4) % 4;
  const normalizedDayProgress = Math.max(0, Math.min(0.999999, time.dayProgress));
  const normalizedTotalDays = Math.max(1, Math.floor(time.totalDays));
  const normalizedDayOfSeason = Math.max(1, Math.floor(time.dayOfSeason));

  const map = rawWorld.map;
  if (
    !isRecord(map) ||
    !isFiniteNumber(map.width) ||
    map.width <= 0 ||
    !isFiniteNumber(map.height) ||
    map.height <= 0 ||
    !Array.isArray(map.river) ||
    !Array.isArray(map.lakes) ||
    !Array.isArray(map.hills) ||
    !Array.isArray(map.mountains) ||
    (!Array.isArray(map.decor) && !isRecord(map.decorC)) ||
    (!Array.isArray(map.meadowPatches) && !isRecord(map.meadowC)) ||
    !isRecord(map.bridge)
  ) {
    return null;
  }

  const rawStartingMode: StartingMode | undefined =
    rawWorld.startingMode === 'single_village' ||
    rawWorld.startingMode === 'four_kingdoms' ||
    rawWorld.startingMode === 'genesis'
      ? rawWorld.startingMode
      : undefined;
  const allowsEmptyVillages = rawStartingMode === 'genesis';

  if (
    !Array.isArray(rawWorld.villages) ||
    (!allowsEmptyVillages && rawWorld.villages.length === 0) ||
    (rawWorld.villages.length > 0 &&
      (!isRecord(rawWorld.villages[0]) ||
        !isFiniteNumber(rawWorld.villages[0].centerX) ||
        !isFiniteNumber(rawWorld.villages[0].centerY)))
  ) {
    return null;
  }

  if (
    !Array.isArray(rawWorld.structures) ||
    !Array.isArray(rawWorld.resources) ||
    !Array.isArray(rawWorld.animals) ||
    !Array.isArray(rawWorld.agents) ||
    !isRecord(rawWorld.discoveries)
  ) {
    return null;
  }

  const disc = rawWorld.discoveries;
  if (
    typeof disc.fire !== 'boolean' ||
    typeof disc.tools !== 'boolean' ||
    typeof disc.shelter !== 'boolean' ||
    typeof disc.agriculture !== 'boolean'
  ) {
    return null;
  }

  let migrated = false;
  const isLegacy1x1 = (map.width as number) < 7200 || (map.height as number) < 4800;
  const shiftX = isLegacy1x1 ? 2400 : 0;
  const shiftY = isLegacy1x1 ? 1600 : 0;
  if (isLegacy1x1) {
    migrated = true;
  }

  const rawRiver = Array.isArray(map.river)
    ? (map.river as Array<{ x: number; y: number; width: number }>)
    : [];
  const rawLakes = Array.isArray(map.lakes)
    ? (map.lakes as Array<{ x: number; y: number; rx: number; ry: number; rotation: number }>)
    : [];
  const rawHills = Array.isArray(map.hills)
    ? (map.hills as Array<{
        x: number;
        y: number;
        rx: number;
        ry: number;
        rotation: number;
        rockCount?: number;
      }>)
    : [];
  const rawMountains = Array.isArray(map.mountains)
    ? (map.mountains as Array<{
        x: number;
        y: number;
        width: number;
        height: number;
        layer: 0 | 1;
        snowCap: number;
      }>)
    : [];
  const rawDecor = Array.isArray(map.decor)
    ? (map.decor as Array<{
        x: number;
        y: number;
        kind: string;
        color?: string;
        scale: number;
        flipX?: number;
      }>)
    : [];
  const rawMeadow = Array.isArray(map.meadowPatches)
    ? (map.meadowPatches as Array<{ x: number; y: number; rx: number; ry: number; tone: string }>)
    : [];
  const rawBridge = map.bridge as {
    x: number;
    y: number;
    width: number;
    height: number;
    angle?: unknown;
    enabled?: unknown;
  };

  let river = rawRiver.map((pt) => ({ ...pt, x: pt.x + shiftX, y: pt.y + shiftY }));

  const validRiverOrientations = new Set<RiverOrientation>([
    'vertical',
    'horizontal',
    'diagonal_nw_se',
    'diagonal_ne_sw',
    'none',
  ]);
  const validRiverSides = new Set(['left', 'right', 'north', 'south']);
  let riverOrientation: RiverOrientation;
  if (
    typeof map.riverOrientation === 'string' &&
    validRiverOrientations.has(map.riverOrientation as RiverOrientation)
  ) {
    riverOrientation = map.riverOrientation as RiverOrientation;
  } else {
    riverOrientation =
      river.length >= 2 ? (isRiverHorizontal(river) ? 'horizontal' : 'vertical') : 'none';
    migrated = true;
  }
  const riverSide =
    typeof map.riverSide === 'string' && validRiverSides.has(map.riverSide)
      ? (map.riverSide as 'left' | 'right' | 'north' | 'south')
      : undefined;

  if (isLegacy1x1 && river.length >= 2 && riverOrientation !== 'horizontal') {
    const topPt = river[0];
    const botPt = river[river.length - 1];
    river = [
      { x: topPt.x, y: -40, width: topPt.width },
      { x: topPt.x, y: 780, width: topPt.width },
      ...river,
      { x: botPt.x, y: 4000, width: botPt.width },
      { x: botPt.x, y: 4900, width: botPt.width },
    ];
  }

  let mountains = rawMountains.map((m) => ({ ...m, x: m.x + shiftX, y: m.y }));
  if (isLegacy1x1 && mountains.length > 0) {
    const leftMountains = mountains.map((m) => ({ ...m, x: m.x - 2400 }));
    const rightMountains = mountains.map((m) => ({ ...m, x: m.x + 2400 }));
    mountains = [...leftMountains, ...mountains, ...rightMountains].filter(
      (m) => m.x >= -150 && m.x <= 7350
    );
  }

  const lakes = rawLakes.map((lk) => ({ ...lk, x: lk.x + shiftX, y: lk.y + shiftY }));
  const hills = rawHills.map((h) => ({ ...h, x: h.x + shiftX, y: h.y + shiftY }));
  const decodedDecor = isRecord(map.decorC)
    ? decodeCompactDecor(map.decorC, shiftX, shiftY)
    : null;
  const decor = decodedDecor ?? rawDecor.map((d) => ({ ...d, x: d.x + shiftX, y: d.y + shiftY }));
  const decodedMeadow = isRecord(map.meadowC)
    ? decodeCompactMeadow(map.meadowC, shiftX, shiftY)
    : null;
  const meadowPatches =
    decodedMeadow ?? rawMeadow.map((p) => ({ ...p, x: p.x + shiftX, y: p.y + shiftY }));
  const bridgeEnabled =
    typeof rawBridge.enabled === 'boolean' ? rawBridge.enabled : river.length >= 2;
  const bridgeAngle = isFiniteNumber(rawBridge.angle) ? rawBridge.angle : 0;
  if (typeof rawBridge.enabled !== 'boolean' || !isFiniteNumber(rawBridge.angle)) {
    migrated = true;
  }
  const bridge = {
    ...rawBridge,
    x: bridgeEnabled ? rawBridge.x + shiftX : rawBridge.x,
    y: bridgeEnabled ? rawBridge.y + shiftY : rawBridge.y,
    angle: bridgeAngle,
    enabled: bridgeEnabled,
  };
  const islandCenter =
    map.islandCenter &&
    isRecord(map.islandCenter) &&
    isFiniteNumber(map.islandCenter.x) &&
    isFiniteNumber(map.islandCenter.y)
      ? {
          x: (map.islandCenter.x as number) + shiftX,
          y: (map.islandCenter.y as number) + shiftY,
        }
      : map.archetype === 'green_island' && isLegacy1x1
        ? { x: 3600, y: 2544 }
        : undefined;
  const rawIslandRadii =
    map.islandRadii &&
    isRecord(map.islandRadii) &&
    isFiniteNumber(map.islandRadii.rx) &&
    isFiniteNumber(map.islandRadii.ry)
      ? { rx: map.islandRadii.rx as number, ry: map.islandRadii.ry as number }
      : undefined;
  const islandRadii =
    map.archetype === 'green_island'
      ? isLegacy1x1 || !rawIslandRadii || rawIslandRadii.rx < 1800
        ? { rx: 2850, ry: 1850 }
        : rawIslandRadii
      : rawIslandRadii;

  const defaultChunks = [
    { col: 0, row: 0, name: 'Picos do Norte', theme: 'northern_mountains' as const },
    { col: 1, row: 0, name: 'Muralha de Gelo', theme: 'pine_highlands' as const },
    { col: 2, row: 0, name: 'Cume dos Ventos', theme: 'northern_mountains' as const },
    { col: 0, row: 1, name: 'Colinas Ancestrais', theme: 'rocky_ridges' as const },
    {
      col: 1,
      row: 1,
      name: typeof rawWorld.valleyName === 'string' ? rawWorld.valleyName : 'Vale Central',
      theme: 'settled_valley' as const,
    },
    { col: 2, row: 1, name: 'Bosque dos Sussurros', theme: 'whispering_woods' as const },
    { col: 0, row: 2, name: 'Pântano das Brumas', theme: 'sunken_marshes' as const },
    { col: 1, row: 2, name: 'Delta das Águas Claras', theme: 'south_coast' as const },
    { col: 2, row: 2, name: 'Planície Selvagem', theme: 'beast_plains' as const },
  ];

  const rawTradeRoad = Array.isArray(map.tradeRoad)
    ? (map.tradeRoad as Vec2[])
        .filter((p) => isRecord(p) && isFiniteNumber(p.x) && isFiniteNumber(p.y))
        .map((p) => ({ x: Math.round(p.x + shiftX), y: Math.round(p.y + shiftY) }))
    : undefined;

  const { decorC: _dc, meadowC: _mc, ...cleanMapBase } = map;
  const normalizedMap: Record<string, unknown> = {
    ...cleanMapBase,
    width: isLegacy1x1 ? 7200 : (map.width as number),
    height: isLegacy1x1 ? 4800 : (map.height as number),
    river,
    riverOrientation,
    ...(riverSide ? { riverSide } : {}),
    lakes,
    hills,
    mountains,
    decor,
    meadowPatches,
    bridge,
    islandCenter,
    islandRadii,
    chunks: Array.isArray(map.chunks) ? map.chunks : defaultChunks,
    ...(rawTradeRoad && rawTradeRoad.length >= 2 ? { tradeRoad: rawTradeRoad } : {}),
  };
  const hydratedMapGrid = normalizedMap as unknown as MapGridSource;
  const mapGridDims = getMapGridDims(hydratedMapGrid);
  const mapCenterChunk = getCenterChunk(hydratedMapGrid);

  const normalizedRules = sanitizePartialWorldRules(rawWorld.rules);
  const strictClassProficiency = getWorldRules({ rules: normalizedRules }).strictClassProficiency;

  const protagonistIds = Array.isArray(rawWorld.protagonistIds)
    ? rawWorld.protagonistIds.filter((id): id is string => typeof id === 'string')
    : ((migrated = true), []);
  const protagonistSet = new Set(protagonistIds);

  const normalizedAgents: Agent[] = [];
  for (const rawAgent of rawWorld.agents) {
    if (!isRecord(rawAgent)) return null;
    const norm = normalizeAgent(rawAgent, protagonistSet, strictClassProficiency);
    if (!norm) return null;
    if (norm.migrated) migrated = true;
    const ag = norm.agent;
    ag.x += shiftX;
    ag.y += shiftY;
    if (ag.targetPos) {
      ag.targetPos = {
        x: ag.targetPos.x + shiftX,
        y: ag.targetPos.y + shiftY,
      };
    }
    if (ag.activeCamp) {
      ag.activeCamp = {
        ...ag.activeCamp,
        x: ag.activeCamp.x + shiftX,
        y: ag.activeCamp.y + shiftY,
      };
    }
    normalizedAgents.push(ag);
  }

  // Relational pass for legacy couples: ensure opposite genders and zero beard for females
  for (let i = 0; i < normalizedAgents.length; i++) {
    const a = normalizedAgents[i];
    if (!a.partnerId) continue;
    const b = normalizedAgents.find((p) => p.id === a.partnerId);
    if (!b || b.partnerId !== a.id) continue;
    if (a.gender === b.gender) {
      migrated = true;
      b.gender = b.gender === 'male' ? 'female' : 'male';
      if (b.gender === 'female') {
        b.appearance.beardStyle = 'none';
      }
    }
  }

  const normalizedAnimals: Animal[] = [];
  for (const rawAnimal of rawWorld.animals) {
    if (
      !isRecord(rawAnimal) ||
      typeof rawAnimal.id !== 'string' ||
      !isFiniteNumber(rawAnimal.x) ||
      !isFiniteNumber(rawAnimal.y)
    ) {
      migrated = true;
      continue;
    }
    const {
      altitude: _rawAlt,
      flightTimer: _rawFlight,
      homeX: _rawHomeX,
      homeY: _rawHomeY,
      isDivineSummon: _rawDivine,
      ...baseAnimal
    } = rawAnimal as unknown as Animal;
    const rawSpecies = baseAnimal.species;
    const species: Animal['species'] = VALID_ANIMAL_SPECIES_SET.has(rawSpecies)
      ? rawSpecies
      : 'deer';
    const profile = getAnimalCombatProfile(species);
    const hasAc = isFiniteNumber(rawAnimal.armorClass) && rawAnimal.armorClass > 0;
    if (!hasAc) migrated = true;
    const cleanAlt = sanitizeNonNegativeTimer(rawAnimal.altitude, MAX_ANIMAL_ALTITUDE_PX);
    const cleanFlight = sanitizeNonNegativeTimer(
      rawAnimal.flightTimer,
      MAX_ANIMAL_FLIGHT_TIMER_SEC
    );
    const hasHome = isFiniteNumber(rawAnimal.homeX) && isFiniteNumber(rawAnimal.homeY);
    normalizedAnimals.push({
      ...baseAnimal,
      x: baseAnimal.x + shiftX,
      y: baseAnimal.y + shiftY,
      targetPos:
        baseAnimal.targetPos &&
        isRecord(baseAnimal.targetPos) &&
        isFiniteNumber(baseAnimal.targetPos.x) &&
        isFiniteNumber(baseAnimal.targetPos.y)
          ? { x: baseAnimal.targetPos.x + shiftX, y: baseAnimal.targetPos.y + shiftY }
          : null,
      species,
      armorClass: hasAc ? Math.round(rawAnimal.armorClass as number) : profile.armorClass,
      combatCooldown: sanitizeNonNegativeTimer(
        rawAnimal.combatCooldown,
        MAX_ANIMAL_COMBAT_COOLDOWN_SEC
      ),
      aggroTargetId: typeof rawAnimal.aggroTargetId === 'string' ? rawAnimal.aggroTargetId : null,
      chargeTimer: sanitizeNonNegativeTimer(rawAnimal.chargeTimer, MAX_ANIMAL_CHARGE_TIMER_SEC),
      ...(cleanAlt > 0 ? { altitude: cleanAlt } : {}),
      ...(cleanFlight > 0 ? { flightTimer: cleanFlight } : {}),
      ...(hasHome
        ? {
            homeX: (rawAnimal.homeX as number) + shiftX,
            homeY: (rawAnimal.homeY as number) + shiftY,
          }
        : {}),
      ...(rawAnimal.isDivineSummon === true ? { isDivineSummon: true } : {}),
    });
  }

  const rawSpeed = rawWorld.speed;
  const speed: SimulationSpeed =
    rawSpeed === 0 || rawSpeed === 1 || rawSpeed === 2 || rawSpeed === 5 ? rawSpeed : 1;

  const discoveries = disc as unknown as DiscoveryState;
  const eraLabel =
    typeof rawWorld.eraLabel === 'string' && rawWorld.eraLabel
      ? rawWorld.eraLabel
      : ((migrated = true), getEraLabel(discoveries));

  const validVillagesRaw = (rawWorld.villages as unknown[]).filter((v): v is WorldState['villages'][number] => {
    if (
      !isRecord(v) ||
      typeof v.id !== 'string' ||
      !isFiniteNumber(v.centerX) ||
      !isFiniteNumber(v.centerY)
    ) {
      migrated = true;
      return false;
    }
    return true;
  });
  if (!allowsEmptyVillages && validVillagesRaw.length === 0) return null;

  const normalizedVillages = validVillagesRaw.map((v, vIdx) => {
    const rawV = v as unknown as Record<string, unknown>;
    const rawPelts = rawV.pelts;
    const pelts = isFiniteNumber(rawPelts)
      ? Math.max(0, Math.round(rawPelts))
      : ((migrated = true), 0);
    if (!isRecord(rawV.materials)) {
      migrated = true;
    }
    const materials = sanitizeMaterialsRecord(
      isRecord(rawV.materials)
        ? (rawV.materials as Partial<Record<BiomeMaterialId, number>>)
        : undefined
    );
    const shiftedCenterX = v.centerX + shiftX;
    const shiftedCenterY = v.centerY + shiftY;
    const race: CivilizedRace =
      rawV.race === 'human' || rawV.race === 'elf' || rawV.race === 'dwarf' || rawV.race === 'orc'
        ? rawV.race
        : 'human';
    const parentVillageId =
      typeof rawV.parentVillageId === 'string' ? rawV.parentVillageId : null;
    const foundedYear = isFiniteNumber(rawV.foundedYear)
      ? Math.max(1, Math.floor(rawV.foundedYear))
      : 1;
    const foundedDay = isFiniteNumber(rawV.foundedDay)
      ? Math.max(1, Math.floor(rawV.foundedDay))
      : undefined;
    const influence = isFiniteNumber(rawV.influence) ? Math.max(0, Math.round(rawV.influence)) : 0;
    const rawChunks = Array.isArray(rawV.claimedChunks)
      ? rawV.claimedChunks.filter((c): c is string => {
          if (typeof c !== 'string') return false;
          const parts = c.split(',');
          if (parts.length !== 2) return false;
          const col = Number(parts[0]);
          const row = Number(parts[1]);
          return (
            Number.isInteger(col) &&
            Number.isInteger(row) &&
            col >= 0 &&
            col < mapGridDims.cols &&
            row >= 0 &&
            row < mapGridDims.rows &&
            `${col},${row}` === c
          );
        })
      : [];
    const uniqueChunks = Array.from(new Set(rawChunks)).slice(0, mapGridDims.totalChunks);
    const defaultChunk =
      vIdx === 0
        ? `${mapCenterChunk.col},${mapCenterChunk.row}`
        : getChunkKeyFromPosition(shiftedCenterX, shiftedCenterY, hydratedMapGrid);
    const claimedChunks = uniqueChunks.length > 0 ? uniqueChunks : [defaultChunk];
    const worldYear =
      isRecord(rawWorld.time) && isFiniteNumber(rawWorld.time.year)
        ? Math.max(1, Math.floor(rawWorld.time.year))
        : 1;
    const rawCouncil = isRecord(rawV.council) ? rawV.council : null;
    const rawFocus = rawCouncil?.rulingFocus;
    const rulingFocus: CouncilRulingFocus =
      rawFocus === 'expansion' ||
      rawFocus === 'defense' ||
      rawFocus === 'trade' ||
      rawFocus === 'balanced'
        ? rawFocus
        : 'balanced';
    const nextElectionYear =
      rawCouncil && isFiniteNumber(rawCouncil.nextElectionYear)
        ? Math.max(1, Math.floor(rawCouncil.nextElectionYear))
        : Math.max(2, worldYear + 1);
    const aliveVillageAgentIds = new Set(
      normalizedAgents
        .filter((a) => a.alive && a.species === 'human' && a.villageId === v.id)
        .map((a) => a.id)
    );
    const sanitizeCouncilAgentId = (val: unknown): string | null =>
      typeof val === 'string' && aliveVillageAgentIds.has(val) ? val : null;
    const sanitizeFocus = (val: unknown): CouncilRulingFocus | null =>
      val === 'expansion' || val === 'defense' || val === 'trade' || val === 'balanced'
        ? val
        : null;
    const isLostGodAspect = (val: unknown): val is LostGodAspect =>
      typeof val === 'string' && LOST_GOD_ASPECTS.includes(val as LostGodAspect);
    const faithTensionRaw =
      rawCouncil && isFiniteNumber(rawCouncil.faithTension)
        ? Math.max(0, Math.min(3, Math.floor(rawCouncil.faithTension)))
        : 0;
    const lastFaithClashDay =
      rawCouncil && isFiniteNumber(rawCouncil.lastFaithClashDay)
        ? Math.floor(rawCouncil.lastFaithClashDay)
        : undefined;
    const rawDispute = rawCouncil && isRecord(rawCouncil.lastFaithDispute) ? rawCouncil.lastFaithDispute : null;
    let lastFaithDispute: CouncilFaithDispute | undefined;
    if (rawDispute && isFiniteNumber(rawDispute.day) && isLostGodAspect(rawDispute.aspect)) {
      const requestedFocus = sanitizeFocus(rawDispute.requestedFocus);
      const councilFocusBefore = sanitizeFocus(rawDispute.councilFocusBefore);
      const councilFocusAfter = sanitizeFocus(rawDispute.councilFocusAfter);
      const outcome =
        rawDispute.outcome === 'yielded' || rawDispute.outcome === 'resisted'
          ? rawDispute.outcome
          : null;
      if (
        requestedFocus &&
        councilFocusBefore &&
        councilFocusAfter &&
        outcome &&
        typeof rawDispute.reason === 'string'
      ) {
        lastFaithDispute = {
          day: Math.floor(rawDispute.day),
          aspect: rawDispute.aspect,
          prophetName:
            typeof rawDispute.prophetName === 'string' && rawDispute.prophetName.trim().length > 0
              ? rawDispute.prophetName.trim().slice(0, 32)
              : 'Profeta',
          requestedFocus,
          councilFocusBefore,
          councilFocusAfter,
          outcome,
          reason: rawDispute.reason.trim().slice(0, 96),
        };
      }
    }
    const council: VillageCouncilState = {
      chiefAgentId: sanitizeCouncilAgentId(rawCouncil?.chiefAgentId),
      marshalAgentId: sanitizeCouncilAgentId(rawCouncil?.marshalAgentId),
      treasurerAgentId: sanitizeCouncilAgentId(rawCouncil?.treasurerAgentId),
      chiefClanId: typeof rawCouncil?.chiefClanId === 'string' ? rawCouncil.chiefClanId : null,
      nextElectionYear,
      rulingFocus,
      ...(faithTensionRaw > 0 ? { faithTension: faithTensionRaw } : {}),
      ...(lastFaithClashDay !== undefined ? { lastFaithClashDay } : {}),
      ...(lastFaithDispute ? { lastFaithDispute } : {}),
    };
    const settlementOrigin: Village['settlementOrigin'] =
      rawV.settlementOrigin === 'founding' ||
      rawV.settlementOrigin === 'split' ||
      rawV.settlementOrigin === 'racial'
        ? rawV.settlementOrigin
        : vIdx === 0
          ? 'founding'
          : parentVillageId
            ? 'split'
            : race !== 'human'
              ? 'racial'
              : 'founding';
    const rawHistory = sanitizeHistoryLines(rawV.history, MAX_VILLAGE_HISTORY);
    const parentVillageName = parentVillageId
      ? (rawWorld.villages as unknown[])
          .find(
            (pv): pv is Record<string, unknown> =>
              isRecord(pv) && pv.id === parentVillageId && typeof pv.name === 'string'
          )?.name
      : undefined;
    const history =
      rawHistory.length > 0
        ? rawHistory
        : [
            buildLegacyVillageFoundingEntry(
              {
                name: v.name,
                foundedYear,
                settlementOrigin,
                race,
                parentVillageId,
              },
              typeof parentVillageName === 'string' ? parentVillageName : null
            ),
          ];
    const discoveredStatues = Array.isArray(rawV.discoveredStatues)
      ? Array.from(
          new Set(rawV.discoveredStatues.filter((asp): asp is LostGodAspect => isLostGodAspect(asp)))
        )
      : [];
    // Migração zero-RNG: primaryFaith explícito -> Profeta vivo da vila -> 1ª estátua descoberta
    const fallbackFirstVillageId =
      Array.isArray(rawWorld.villages) &&
      isRecord(rawWorld.villages[0]) &&
      typeof rawWorld.villages[0].id === 'string'
        ? rawWorld.villages[0].id
        : undefined;
    const livingVillageProphet = normalizedAgents.find(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        (a.villageId ?? fallbackFirstVillageId) === v.id &&
        isSacredProphet(a) &&
        isLostGodAspect(a.prophet?.aspect)
    );
    const primaryFaith: LostGodAspect | undefined = isLostGodAspect(rawV.primaryFaith)
      ? rawV.primaryFaith
      : livingVillageProphet?.prophet && isLostGodAspect(livingVillageProphet.prophet.aspect)
        ? livingVillageProphet.prophet.aspect
        : discoveredStatues[0];
    return {
      ...v,
      centerX: shiftedCenterX,
      centerY: shiftedCenterY,
      pelts,
      materials,
      race,
      settlementOrigin,
      parentVillageId,
      foundedYear,
      ...(foundedDay !== undefined ? { foundedDay } : {}),
      influence,
      claimedChunks,
      council,
      history,
      ...(discoveredStatues.length > 0 ? { discoveredStatues } : {}),
      ...(primaryFaith ? { primaryFaith } : {}),
    };
  });

  if (!Array.isArray(normalizedMap.tradeRoad) || normalizedMap.tradeRoad.length < 2) {
    const primaryVillage = normalizedVillages[0];
    if (primaryVillage) {
      normalizedMap.tradeRoad = generateTradeRoad(
        { x: primaryVillage.centerX, y: primaryVillage.centerY },
        normalizedMap as unknown as WorldState['map']
      );
      migrated = true;
    }
  }

  const normalizedStructures = (rawWorld.structures as unknown[])
    .filter((s): s is WorldState['structures'][number] => {
      if (
        !isRecord(s) ||
        typeof s.id !== 'string' ||
        typeof s.kind !== 'string' ||
        !isFiniteNumber(s.x) ||
        !isFiniteNumber(s.y)
      ) {
        migrated = true;
        return false;
      }
      return true;
    })
    .map((s) => {
      const base = {
        ...s,
        x: s.x + shiftX,
        y: s.y + shiftY,
      };
    if (base.kind === 'blacksmith_forge') {
      return {
        ...base,
        forgeWorkProgress: isFiniteNumber(base.forgeWorkProgress) ? base.forgeWorkProgress : 0,
        ...(isFiniteNumber(base.lastForgeCycleDay)
          ? { lastForgeCycleDay: Math.floor(base.lastForgeCycleDay) }
          : {}),
      };
    }
    if (base.kind === 'adventurer_guild') {
      return {
        ...base,
        guildVault: Array.isArray(base.guildVault)
          ? base.guildVault.filter(
              (item) => isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string'
            )
          : [],
        guildVaultRelics: Array.isArray(base.guildVaultRelics)
          ? base.guildVaultRelics.filter(
              (item) => isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string'
            )
          : [],
        ...(isFiniteNumber(base.lastQuestRefreshDay)
          ? { lastQuestRefreshDay: Math.floor(base.lastQuestRefreshDay) }
          : {}),
      };
    }
    if (base.kind === 'goblin_cage') {
      return {
        ...base,
        captiveAgentId: typeof base.captiveAgentId === 'string' ? base.captiveAgentId : null,
        ...(isFiniteNumber(base.captiveSinceDay)
          ? { captiveSinceDay: Math.floor(base.captiveSinceDay) }
          : {}),
      };
    }
    if (base.kind === 'herbalist_hut') {
      return {
        ...base,
        herbStock: isFiniteNumber(base.herbStock)
          ? Math.max(0, Math.min(MAX_HERBALIST_HERBS, Math.floor(base.herbStock)))
          : 0,
        medicineStock: isFiniteNumber(base.medicineStock)
          ? Math.max(0, Math.min(MAX_HERBALIST_MEDICINE, Math.floor(base.medicineStock)))
          : 0,
        potionStock: isFiniteNumber(base.potionStock)
          ? Math.max(0, Math.min(MAX_HERBALIST_POTIONS, Math.floor(base.potionStock)))
          : 0,
      };
    }
    if (base.kind === 'watchtower_wood') {
      return {
        ...base,
        assignedWatcherId:
          typeof base.assignedWatcherId === 'string' ? base.assignedWatcherId : null,
      };
    }
    if (base.kind === 'faith_shrine') {
      const rawAspect = base.shrineAspect;
      const validAspect =
        typeof rawAspect === 'string' && LOST_GOD_ASPECTS.includes(rawAspect as LostGodAspect)
          ? (rawAspect as LostGodAspect)
          : normalizedVillages.find((nv) => nv.id === base.villageId)?.primaryFaith;
      const rest = { ...base };
      if (validAspect) {
        rest.shrineAspect = validAspect;
      } else {
        delete rest.shrineAspect;
      }
      return rest;
    }
    if (base.kind === 'memorial_gravestone' || base.kind === 'memorial_family_tomb') {
      const names = Array.isArray(base.memorialNames)
        ? base.memorialNames.filter((n): n is string => typeof n === 'string').slice(0, 64)
        : [];
      const entries: MemorialEntry[] = Array.isArray(base.memorialEntries)
        ? base.memorialEntries
            .filter((e): e is MemorialEntry => isRecord(e) && typeof e.name === 'string')
            .map((e) => ({
              name: e.name,
              age: isFiniteNumber(e.age) ? e.age : 30,
              deathYear: isFiniteNumber(e.deathYear) ? e.deathYear : 1,
              cause: typeof e.cause === 'string' ? e.cause : 'Causas naturais',
              ...(e.protected === true ? { protected: true } : {}),
            }))
            .slice(0, 18)
        : names.map((name) => ({ name, age: 30, deathYear: 1, cause: 'Causas naturais' })).slice(0, 18);
      const flowersCount =
        isFiniteNumber(base.flowersCount) && base.flowersCount > 0
          ? Math.min(2, Math.max(1, Math.floor(base.flowersCount)))
          : 0;
      return {
        ...base,
        memorialClanId: typeof base.memorialClanId === 'string' ? base.memorialClanId : null,
        memorialNames: names.length > 0 ? names : entries.map((e) => e.name),
        memorialEntries: entries,
        ...(flowersCount > 0 ? { flowersCount } : {}),
      };
    }
    if (base.kind === 'clan_banner') {
      const villageIds = new Set(normalizedVillages.map((v) => v.id));
      const rawClans = Array.isArray(rawWorld.clans) ? (rawWorld.clans as Clan[]) : [];
      const clanIdSet = new Set(rawClans.map((c) => c.id));
      let clanId = typeof base.clanId === 'string' && base.clanId ? base.clanId : undefined;
      let villageId = base.villageId;
      // Migração defensiva: saves antigos guardavam clan.id em structure.villageId
      if (!clanId && clanIdSet.has(base.villageId)) {
        clanId = base.villageId;
        migrated = true;
      }
      if (!villageIds.has(villageId)) {
        const matchedClan = clanId ? rawClans.find((c) => c.id === clanId) : undefined;
        const clanLeader = matchedClan
          ? normalizedAgents.find(
              (a) => a.id === matchedClan.leaderId || a.id === matchedClan.founderId
            )
          : undefined;
        if (matchedClan?.villageId && villageIds.has(matchedClan.villageId)) {
          villageId = matchedClan.villageId;
        } else if (clanLeader?.villageId && villageIds.has(clanLeader.villageId)) {
          villageId = clanLeader.villageId;
        } else {
          // Fallback: vila mais próxima
          let bestV = normalizedVillages[0];
          let bestD = Infinity;
          for (const nv of normalizedVillages) {
            const d = Math.hypot(base.x - nv.centerX, base.y - nv.centerY);
            if (d < bestD) {
              bestD = d;
              bestV = nv;
            }
          }
          villageId = bestV?.id ?? villageId;
        }
        migrated = true;
      }
      return {
        ...base,
        villageId,
        ...(clanId ? { clanId } : {}),
      };
    }
    if (base.kind === 'house') {
      const backyardKind: BackyardKind | undefined =
        base.level >= 2 &&
        (base.backyardKind === 'coop' ||
          base.backyardKind === 'garden' ||
          base.backyardKind === 'apiary')
          ? base.backyardKind
          : undefined;
      return {
        ...base,
        ...(backyardKind ? { backyardKind } : {}),
      };
    }
    if (base.kind !== 'market_stall') return base;
    if (!base.complete) {
      return sanitizeIncompleteMarketStall(base);
    }
    const stall: Structure = {
      ...base,
      stallCoins: isFiniteNumber(base.stallCoins) ? base.stallCoins : 25,
      stallFood: isFiniteNumber(base.stallFood) ? base.stallFood : 4,
      stallPelts: isFiniteNumber(base.stallPelts) ? base.stallPelts : 0,
      stallGearStock: isFiniteNumber(base.stallGearStock) ? base.stallGearStock : 2,
      stallTents: isFiniteNumber(base.stallTents)
        ? Math.max(0, Math.min(MAX_STALL_TENTS, Math.floor(base.stallTents)))
        : MAX_STALL_TENTS,
      stallSpecialItem: base.stallSpecialItem ?? null,
      stallCraftedItems: Array.isArray(base.stallCraftedItems)
        ? base.stallCraftedItems.filter(
            (item) => isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string'
          )
        : [],
    };
    if (!base.stallGearInventory) {
      migrated = true;
    }
    ensureMarketGearInventory(stall);
    return stall;
  });

  const normalizedResources = Array.isArray(rawWorld.resources)
    ? (rawWorld.resources as unknown[])
        .filter((r): r is ResourceNode => {
          if (
            !isRecord(r) ||
            typeof r.id !== 'string' ||
            typeof r.kind !== 'string' ||
            !isFiniteNumber(r.x) ||
            !isFiniteNumber(r.y)
          ) {
            migrated = true;
            return false;
          }
          return true;
        })
        .map((r) => ({
          ...r,
          x: r.x + shiftX,
          y: r.y + shiftY,
          scale: isFiniteNumber(r.scale) ? r.scale : 1,
          regenTimer: isFiniteNumber(r.regenTimer) ? r.regenTimer : 0,
          swayOffset: isFiniteNumber(r.swayOffset) ? r.swayOffset : deterministicSwayOffset(r.id),
          hitFlash: isFiniteNumber(r.hitFlash) ? r.hitFlash : 0,
          treeStage: r.treeStage ?? 'adult',
          fallProgress: isFiniteNumber(r.fallProgress) ? r.fallProgress : 0,
          fallDirection: (r.fallDirection === -1 ? -1 : 1) as -1 | 1,
          growthProgress: isFiniteNumber(r.growthProgress) ? r.growthProgress : 1,
          shakeTimer: isFiniteNumber(r.shakeTimer) ? r.shakeTimer : 0,
          ...(isFiniteNumber(r.depletedUntilDay)
            ? { depletedUntilDay: Math.floor(r.depletedUntilDay) }
            : {}),
          ...(isFiniteNumber(r.expiresDay) ? { expiresDay: Math.floor(r.expiresDay) } : {}),
          ...(r.isTemporaryMeteor ? { isTemporaryMeteor: true } : {}),
        }))
    : [];

  const rawWeather = normalizeDivineWeather(rawWorld.divineWeather);
  const divineWeather =
    rawWeather && rawWeather.epicenter
      ? {
          ...rawWeather,
          epicenter: {
            x: rawWeather.epicenter.x + shiftX,
            y: rawWeather.epicenter.y + shiftY,
          },
        }
      : rawWeather;

  const rawNormalizedEvents = Array.isArray(rawWorld.events)
    ? (rawWorld.events as unknown[])
        .filter((evt): evt is WorldEvent => {
          if (
            !isRecord(evt) ||
            typeof evt.id !== 'string' ||
            typeof evt.message !== 'string' ||
            !isFiniteNumber(evt.year)
          ) {
            migrated = true;
            return false;
          }
          return true;
        })
        .map((evt) => ({
          ...evt,
          ...(typeof evt.isMilestone === 'boolean' ? { isMilestone: evt.isMilestone } : {}),
          target:
            evt.target &&
            isRecord(evt.target) &&
            isFiniteNumber(evt.target.x) &&
            isFiniteNumber(evt.target.y)
              ? { ...evt.target, x: evt.target.x + shiftX, y: evt.target.y + shiftY }
              : undefined,
        }))
    : ((migrated = true), []);
  // Preserva todos os marcos do ano corrente até o fechamento da crônica anual
  const normalizedEvents =
    rawNormalizedEvents.length > 85
      ? (() => {
          migrated = true;
          const keptIds = new Set<string>();
          for (const e of rawNormalizedEvents) {
            if (e.isMilestone && e.year >= normalizedYear) keptIds.add(e.id);
          }
          const olderMilestones = rawNormalizedEvents.filter(
            (e) => e.isMilestone && e.year < normalizedYear
          );
          for (const m of olderMilestones) {
            if (keptIds.size >= Math.max(46, keptIds.size)) break;
            keptIds.add(m.id);
          }
          for (const r of rawNormalizedEvents) {
            if (r.isMilestone) continue;
            if (keptIds.size >= 85) break;
            keptIds.add(r.id);
          }
          return rawNormalizedEvents.filter((e) => keptIds.has(e.id));
        })()
      : rawNormalizedEvents;

  const expectedFogDims = getFogGridDims(hydratedMapGrid);
  const fogFocusX = normalizedVillages[0]?.centerX ?? hydratedMapGrid.width * 0.5;
  const fogFocusY = normalizedVillages[0]?.centerY ?? hydratedMapGrid.height * 0.5;
  const normalizedFog = (() => {
    if (isLegacy1x1 || !isRecord(rawWorld.fogOfWar)) {
      migrated = true;
      return createInitialFog(
        fogFocusX,
        fogFocusY,
        undefined,
        hydratedMapGrid
      );
    }
    const rf = rawWorld.fogOfWar;
    const cols = isFiniteNumber(rf.cols) ? Math.floor(rf.cols) : 0;
    const rows = isFiniteNumber(rf.rows) ? Math.floor(rf.rows) : 0;
    const cellSize = isFiniteNumber(rf.cellSize) ? Math.floor(rf.cellSize) : 0;
    const exploredData = typeof rf.exploredData === 'string' ? rf.exploredData : '';
    if (
      cols === expectedFogDims.cols &&
      rows === expectedFogDims.rows &&
      cellSize >= 16 &&
      cellSize <= 256 &&
      exploredData.length > 0
    ) {
      try {
        const bytes = base64ToUint8Array(exploredData);
        const expectedBytes = Math.ceil((cols * rows) / 8);
        if (bytes.length === expectedBytes) {
          const validFog: FogOfWarState = { cols, rows, cellSize, exploredData };
          return validFog;
        }
      } catch {
        // Base64 corrompido: recria névoa limpa centrada na aldeia ou centro do mapa
      }
    }
    migrated = true;
    return createInitialFog(
      fogFocusX,
      fogFocusY,
      undefined,
      hydratedMapGrid
    );
  })();

  const expectedTrailDims = getTrailGridDims(hydratedMapGrid);
  const normalizedOrganicTrails = (() => {
    if (isLegacy1x1) {
      migrated = true;
      return createOrganicTrailsForMap(hydratedMapGrid);
    }
    const validated = validateOrganicTrails(rawWorld.organicTrails);
    if (
      validated &&
      validated.cols === expectedTrailDims.cols &&
      validated.rows === expectedTrailDims.rows
    ) {
      return validated;
    }
    migrated = true;
    return createOrganicTrailsForMap(hydratedMapGrid);
  })();

  const validSeasons: ReadonlySet<string> = new Set(['Primavera', 'Verão', 'Outono', 'Inverno']);
  const normalizedActiveFestival: ActiveFestivalState | null =
    isRecord(rawWorld.activeFestival) &&
    typeof rawWorld.activeFestival.season === 'string' &&
    validSeasons.has(rawWorld.activeFestival.season) &&
    isFiniteNumber(rawWorld.activeFestival.remainingSec) &&
    rawWorld.activeFestival.remainingSec > 0
      ? {
          season: rawWorld.activeFestival.season as Season,
          remainingSec: Math.min(180, Math.max(0, Number(rawWorld.activeFestival.remainingSec))),
          startedDay: isFiniteNumber(rawWorld.activeFestival.startedDay)
            ? Math.floor(rawWorld.activeFestival.startedDay)
            : 1,
        }
      : null;

  const validPt2Events: ReadonlySet<string> = new Set([
    'bountiful_season',
    'crop_blight',
    'winter_fever_outbreak',
    'blood_moon',
  ]);
  const rawActiveWorldEventExpiresDay =
    isRecord(rawWorld.activeWorldEvent) && isFiniteNumber(rawWorld.activeWorldEvent.expiresDay)
      ? Math.floor(rawWorld.activeWorldEvent.expiresDay)
      : null;
  const normalizedActiveWorldEvent: ActiveWorldEventState | null =
    isRecord(rawWorld.activeWorldEvent) &&
    typeof rawWorld.activeWorldEvent.kind === 'string' &&
    validPt2Events.has(rawWorld.activeWorldEvent.kind) &&
    rawActiveWorldEventExpiresDay !== null &&
    normalizedTotalDays < rawActiveWorldEventExpiresDay
      ? {
          kind: rawWorld.activeWorldEvent.kind as WorldEventPt2Kind,
          expiresDay: rawActiveWorldEventExpiresDay,
        }
      : null;
  if (rawWorld.activeWorldEvent && !normalizedActiveWorldEvent) {
    migrated = true;
  }

  const normalizedCaravanResult = normalizeMerchantCaravan(
    rawWorld.merchantCaravan,
    shiftX,
    shiftY
  );
  if (normalizedCaravanResult.migrated) {
    migrated = true;
  }

  const normalizedMonsters: Monster[] = [];
  if (Array.isArray(rawWorld.monsters)) {
    for (const rawM of rawWorld.monsters as Monster[]) {
      if (
        !isRecord(rawM) ||
        typeof rawM.id !== 'string' ||
        typeof rawM.species !== 'string' ||
        !VALID_MONSTER_SPECIES.has(rawM.species) ||
        !isFiniteNumber(rawM.x) ||
        !isFiniteNumber(rawM.y)
      ) {
        migrated = true;
        continue;
      }
      const {
        hunger: rawHunger,
        disadvantageTimer: _rawMonsterDisadv,
        ...restMonster
      } = rawM;
      const isPredator = PREDATOR_HUNGER_SPECIES.has(rawM.species);
      if (isPredator && !isFiniteNumber(rawHunger)) {
        migrated = true;
      }
      if (!isPredator && rawHunger !== undefined) {
        migrated = true;
      }
      normalizedMonsters.push({
        ...restMonster,
        x: rawM.x + shiftX,
        y: rawM.y + shiftY,
        homeX: (isFiniteNumber(rawM.homeX) ? rawM.homeX : rawM.x) + shiftX,
        homeY: (isFiniteNumber(rawM.homeY) ? rawM.homeY : rawM.y) + shiftY,
        targetPos:
          rawM.targetPos && isFiniteNumber(rawM.targetPos.x) && isFiniteNumber(rawM.targetPos.y)
            ? { x: rawM.targetPos.x + shiftX, y: rawM.targetPos.y + shiftY }
            : null,
        attackAnimTimer: sanitizeNonNegativeTimer(
          rawM.attackAnimTimer,
          MAX_MONSTER_ANIM_TIMER_SEC
        ),
        hitAnimTimer: sanitizeNonNegativeTimer(rawM.hitAnimTimer, MAX_MONSTER_ANIM_TIMER_SEC),
        combatCooldown: sanitizeNonNegativeTimer(
          rawM.combatCooldown,
          MAX_MONSTER_COMBAT_COOLDOWN_SEC
        ),
        feedingCorpseId: null,
        feedingTimer: 0,
        state: rawM.state === 'feeding' ? 'patrolling' : rawM.state,
        summonedById: typeof rawM.summonedById === 'string' ? rawM.summonedById : null,
        ...(isPredator
          ? {
              hunger: isFiniteNumber(rawHunger)
                ? Math.max(0, Math.min(100, Number(rawHunger)))
                : 25,
            }
          : {}),
        ...(rawM.isDivineSummon ? { isDivineSummon: true } : {}),
        ...(rawM.canEnterCentralChunk ? { canEnterCentralChunk: true } : {}),
        ...(typeof rawM.slimeFieldVillageId === 'string' && rawM.slimeFieldVillageId.trim().length > 0
          ? { slimeFieldVillageId: rawM.slimeFieldVillageId }
          : {}),
        // v0.40.9: Persistência de marcha de Lich, ciclo independente por Lich e escolta/moral/uivo de lobos
        ...(typeof rawM.targetVillageId === 'string' && rawM.targetVillageId.trim().length > 0
          ? { targetVillageId: rawM.targetVillageId }
          : rawM.targetVillageId === null
            ? { targetVillageId: null }
            : {}),
        ...(rawM.species === 'lich'
          ? {
              lichSpawnedDay: isFiniteNumber(rawM.lichSpawnedDay)
                ? Math.floor(rawM.lichSpawnedDay)
                : normalizedTotalDays,
              // Migração segura de save legado: Lich vivo sem lichLastWaveDay inicia no dia atual (sem onda imediata no load)
              lichLastWaveDay: isFiniteNumber(rawM.lichLastWaveDay)
                ? Math.floor(rawM.lichLastWaveDay)
                : normalizedTotalDays,
              lichNextSpecies:
                rawM.lichNextSpecies === 'zombie' || rawM.lichNextSpecies === 'skeleton'
                  ? rawM.lichNextSpecies
                  : 'skeleton',
              lichVillageCursor: isFiniteNumber(rawM.lichVillageCursor)
                ? Math.max(0, Math.floor(rawM.lichVillageCursor))
                : 0,
            }
          : {}),
        ...(typeof rawM.escortLeaderId === 'string' && rawM.escortLeaderId.trim().length > 0
          ? { escortLeaderId: rawM.escortLeaderId }
          : rawM.escortLeaderId === null
            ? { escortLeaderId: null }
            : {}),
        ...(typeof rawM.moraleCheckedLeaderId === 'string' &&
        rawM.moraleCheckedLeaderId.trim().length > 0
          ? { moraleCheckedLeaderId: rawM.moraleCheckedLeaderId }
          : rawM.moraleCheckedLeaderId === null
            ? { moraleCheckedLeaderId: null }
            : {}),
        ...(isFiniteNumber(rawM.moraleFleeTimer) && rawM.moraleFleeTimer > 0
          ? { moraleFleeTimer: Number(rawM.moraleFleeTimer) }
          : {}),
        ...(isFiniteNumber(rawM.howlCooldown) && rawM.howlCooldown > 0
          ? { howlCooldown: Number(rawM.howlCooldown) }
          : {}),
        ...(isFiniteNumber(rawM.howlActiveTimer) && rawM.howlActiveTimer > 0
          ? { howlActiveTimer: Number(rawM.howlActiveTimer) }
          : {}),
      });
    }
  } else {
    migrated = true;
  }

  const world: WorldState = {
    ...(rawWorld as unknown as WorldState),
    time: {
      totalDays: normalizedTotalDays,
      dayOfSeason: normalizedDayOfSeason,
      seasonIndex: normalizedSeasonIndex,
      season: (validSeasons.has(time.season) ? time.season : 'Primavera') as Season,
      year: normalizedYear,
      dayProgress: normalizedDayProgress,
      dayPhase: time.dayPhase as WorldState['time']['dayPhase'],
    },
    map: normalizedMap as unknown as WorldState['map'],
    villages: normalizedVillages,
    structures: normalizedStructures,
    resources: normalizedResources,
    speed,
    eraLabel,
    farmPlots: Array.isArray(rawWorld.farmPlots)
      ? (rawWorld.farmPlots as unknown[])
          .filter((fp): fp is FarmPlot => {
            if (
              !isRecord(fp) ||
              typeof fp.id !== 'string' ||
              !isFiniteNumber(fp.x) ||
              !isFiniteNumber(fp.y)
            ) {
              migrated = true;
              return false;
            }
            return true;
          })
          .map((fp) => ({
            ...fp,
            x: fp.x + shiftX,
            y: fp.y + shiftY,
          }))
      : ((migrated = true), []),
    clans: Array.isArray(rawWorld.clans)
      ? (() => {
          const villageIds = new Set(normalizedVillages.map((v) => v.id));
          const mapped = (rawWorld.clans as unknown[])
            .filter((c): c is Clan => {
              if (!isRecord(c) || typeof c.id !== 'string' || typeof c.name !== 'string') {
                migrated = true;
                return false;
              }
              return true;
            })
            .map((c) => {
              let villageId =
                typeof c.villageId === 'string' && villageIds.has(c.villageId)
                  ? c.villageId
                  : undefined;
            if (!villageId) {
              const leader = normalizedAgents.find(
                (a) => a.id === c.leaderId || a.id === c.founderId
              );
              villageId =
                leader?.villageId && villageIds.has(leader.villageId)
                  ? leader.villageId
                  : normalizedVillages[0]?.id;
            }
            const rawRivalry = (c as unknown as Record<string, unknown>).rivalryScore;
            const rivalryScore = isFiniteNumber(rawRivalry)
              ? Math.max(0, Math.min(100, Math.round(rawRivalry)))
              : undefined;
            const rawRivalId = (c as unknown as Record<string, unknown>).rivalClanId;
            const rivalClanId = typeof rawRivalId === 'string' ? rawRivalId : null;
            return {
              ...c,
              ...(villageId ? { villageId } : {}),
              ...(rivalryScore !== undefined ? { rivalryScore } : {}),
              ...(rawRivalId !== undefined ? { rivalClanId } : {}),
              history: (() => {
                const cleaned = sanitizeHistoryLines(c.history, MAX_CLAN_HISTORY);
                return cleaned.length > 0
                  ? cleaned
                  : [`Fundado no Ano ${c.foundedYear || 1}`];
              })(),
            };
          });
          // Valida rivalClanId (somente outro clã existente) e chiefClanId nos conselhos das vilas
          const activeClanById = new Map(mapped.map((c) => [c.id, c]));
          for (const clan of mapped) {
            if (clan.rivalClanId) {
              const rival = activeClanById.get(clan.rivalClanId);
              if (!rival || rival.id === clan.id || rival.extinct) {
                clan.rivalClanId = null;
              }
            }
          }
          for (const village of normalizedVillages) {
            if (!village.council) continue;
            if (village.council.chiefClanId) {
              const c = activeClanById.get(village.council.chiefClanId);
              if (!c || c.extinct || (c.villageId && c.villageId !== village.id)) {
                village.council.chiefClanId = null;
              }
            }
            // v0.40.2: Profeta vivo não pode ocupar cadeira do conselho
            const prophetIds = new Set(
              normalizedAgents.filter((a) => isSacredProphet(a)).map((a) => a.id)
            );
            if (village.council.chiefAgentId && prophetIds.has(village.council.chiefAgentId)) {
              village.council.chiefAgentId = null;
              migrated = true;
            }
            if (village.council.marshalAgentId && prophetIds.has(village.council.marshalAgentId)) {
              village.council.marshalAgentId = null;
              migrated = true;
            }
            if (village.council.treasurerAgentId && prophetIds.has(village.council.treasurerAgentId)) {
              village.council.treasurerAgentId = null;
              migrated = true;
            }
            // Sincroniza agent.councilRole defensivamente com o conselho validado da vila
            for (const ag of normalizedAgents) {
              if (ag.villageId !== village.id) continue;
              if (!ag.alive || ag.species !== 'human' || isSacredProphet(ag)) {
                if (ag.councilRole != null) migrated = true;
                ag.councilRole = null;
                continue;
              }
              if (village.council.chiefAgentId === ag.id) ag.councilRole = 'chief';
              else if (village.council.marshalAgentId === ag.id) ag.councilRole = 'marshal';
              else if (village.council.treasurerAgentId === ag.id) ag.councilRole = 'treasurer';
              else ag.councilRole = null;
            }
          }
          return mapped;
        })()
      : ((migrated = true), []),
    lastRebellionDay: isFiniteNumber(rawWorld.lastRebellionDay)
      ? rawWorld.lastRebellionDay
      : ((migrated = true), -999),
    protagonistIds,
    protagonistAlerts: Array.isArray(rawWorld.protagonistAlerts)
      ? (rawWorld.protagonistAlerts as ProtagonistAlert[])
      : ((migrated = true), []),
    divineWeather,
    naturalWeather: (() => {
      if (!isRecord(rawWorld.naturalWeather)) return null;
      const validNaturalKinds: ReadonlySet<string> = new Set<NaturalWeatherKind>([
        'severe_storm',
        'passing_hurricane',
        'heatwave_drought',
      ]);
      const kind = rawWorld.naturalWeather.kind;
      const rem = rawWorld.naturalWeather.remainingSeconds;
      if (
        typeof kind === 'string' &&
        validNaturalKinds.has(kind) &&
        isFiniteNumber(rem) &&
        Number(rem) > 0
      ) {
        return {
          kind: kind as NaturalWeatherKind,
          remainingSeconds: Number(rem),
          durationSeconds: Math.max(1, Number(rawWorld.naturalWeather.durationSeconds || 60)),
          intensity: Math.max(0.1, Number(rawWorld.naturalWeather.intensity || 1.0)),
          startedDay: Number(rawWorld.naturalWeather.startedDay || 0),
        };
      }
      migrated = true;
      return null;
    })(),
    macroDirector:
      isRecord(rawWorld.macroDirector)
        ? (() => {
            const md = rawWorld.macroDirector;
            const clearedTimeout = md.lastErrorReason === 'timeout';
            const rawStatus = md.lastStatus;
            const validStatus =
              rawStatus === 'online' ||
              rawStatus === 'fallback' ||
              rawStatus === 'disabled' ||
              rawStatus === 'cooldown'
                ? (rawStatus as MacroDirectorStatus)
                : undefined;
            const normalizedStatus =
              clearedTimeout && validStatus === 'cooldown' ? 'fallback' : validStatus;
            return {
              enabled: Boolean(md.enabled ?? true),
              lastEvaluatedDay: isFiniteNumber(md.lastEvaluatedDay) ? Number(md.lastEvaluatedDay) : 0,
              activeDirective: isRecord(md.activeDirective)
                ? (md.activeDirective as unknown as MacroDirective)
                : null,
              aiChronicleEnabled: Boolean(md.aiChronicleEnabled ?? false),
              ...(typeof md.lastProvider === 'string' ? { lastProvider: md.lastProvider } : {}),
              ...(typeof md.lastModel === 'string' ? { lastModel: md.lastModel } : {}),
              ...(normalizedStatus ? { lastStatus: normalizedStatus } : {}),
              ...(typeof md.lastErrorReason === 'string' && !clearedTimeout
                ? { lastErrorReason: md.lastErrorReason }
                : {}),
              ...(!clearedTimeout && isFiniteNumber(md.cooldownUntilMs)
                ? { cooldownUntilMs: Number(md.cooldownUntilMs) }
                : {}),
              ...(isFiniteNumber(md.lastAppliedAtDay)
                ? { lastAppliedAtDay: Number(md.lastAppliedAtDay) }
                : {}),
            };
          })()
        : null,
    activeBossThreat:
      isRecord(rawWorld.activeBossThreat) &&
      typeof rawWorld.activeBossThreat.bossId === 'string' &&
      typeof rawWorld.activeBossThreat.species === 'string' &&
      VALID_MONSTER_SPECIES.has(rawWorld.activeBossThreat.species) &&
      isFiniteNumber(rawWorld.activeBossThreat.chunkX) &&
      isFiniteNumber(rawWorld.activeBossThreat.chunkY) &&
      isFiniteNumber(rawWorld.activeBossThreat.riftX) &&
      isFiniteNumber(rawWorld.activeBossThreat.riftY) &&
      isFiniteNumber(rawWorld.activeBossThreat.spawnedDay)
        ? ({
            ...(rawWorld.activeBossThreat as unknown as ActiveBossThreat),
            chunkX: rawWorld.activeBossThreat.chunkX + shiftX,
            chunkY: rawWorld.activeBossThreat.chunkY + shiftY,
            riftX: rawWorld.activeBossThreat.riftX + shiftX,
            riftY: rawWorld.activeBossThreat.riftY + shiftY,
            minionIds: Array.isArray(rawWorld.activeBossThreat.minionIds)
              ? rawWorld.activeBossThreat.minionIds.filter((id): id is string => typeof id === 'string')
              : [],
            lastWaveDay: isFiniteNumber(rawWorld.activeBossThreat.lastWaveDay)
              ? Math.floor(rawWorld.activeBossThreat.lastWaveDay)
              : Math.floor(rawWorld.activeBossThreat.spawnedDay),
          } as ActiveBossThreat)
        : null,
    lastLichDay: isFiniteNumber(rawWorld.lastLichDay)
      ? rawWorld.lastLichDay
      : ((migrated = true), -999),
    firstVillageFoundedDay:
      rawWorld.firstVillageFoundedDay === null
        ? null
        : isFiniteNumber(rawWorld.firstVillageFoundedDay)
          ? Math.floor(rawWorld.firstVillageFoundedDay)
          : rawWorld.startingMode === 'genesis' && normalizedVillages.length === 0
            ? null
            : 1,
    ...(isFiniteNumber(rawWorld.lichWaveCursor)
      ? { lichWaveCursor: Math.max(0, Math.floor(rawWorld.lichWaveCursor)) }
      : {}),
    lastNaturalWeatherDay: isFiniteNumber(rawWorld.lastNaturalWeatherDay)
      ? rawWorld.lastNaturalWeatherDay
      : ((migrated = true), -999),
    events: normalizedEvents,
    elapsedRealSeconds: isFiniteNumber(rawWorld.elapsedRealSeconds)
      ? rawWorld.elapsedRealSeconds
      : ((migrated = true), 0),
    agents: normalizedAgents,
    animals: normalizedAnimals,
    monsters: normalizedMonsters,
    dungeons: Array.isArray(rawWorld.dungeons)
      ? (rawWorld.dungeons as unknown[])
          .filter((d): d is DungeonSite => {
            if (
              !isRecord(d) ||
              typeof d.id !== 'string' ||
              !isFiniteNumber(d.x) ||
              !isFiniteNumber(d.y)
            ) {
              migrated = true;
              return false;
            }
            return true;
          })
          .map((d) => {
            const isLegacyShallowT1 =
              !d.isBossLair &&
              !d.isInfinitePortal &&
              !d.theme &&
              (d.guardianSpecies === 'wolf' || d.guardianSpecies === 'slime');
            // v0.41.2e: protege covis T2 explícitos (`isInfinitePortal: false`) em mapas 5×5/7×7 contra
            // promoção indevida a Portal Infinito; não reverte retroativamente registros já salvos como `true`.
            const isExplicitShallow = d.isInfinitePortal === false;
            const needsPortalTheme =
              !isLegacyShallowT1 &&
              !isExplicitShallow &&
              (!d.theme || d.isInfinitePortal === undefined);
            if (needsPortalTheme) {
              migrated = true;
            }
            const resolvedTheme: DungeonTheme | undefined =
              d.theme && VALID_DUNGEON_THEMES.has(d.theme)
                ? d.theme
                : needsPortalTheme
                  ? inferDungeonTheme(d)
                  : undefined;
            const isInfinitePortal =
              d.isInfinitePortal !== undefined ? Boolean(d.isInfinitePortal) : needsPortalTheme;

            return {
              ...d,
              x: d.x + shiftX,
              y: d.y + shiftY,
              ...(resolvedTheme ? { theme: resolvedTheme } : {}),
              ...(isInfinitePortal ? { isInfinitePortal: true } : { isInfinitePortal: false }),
              activeRunId: typeof d.activeRunId === 'string' ? d.activeRunId : null,
              ...(isFiniteNumber(d.deepestReachedFloor) && d.deepestReachedFloor >= 0
                ? { deepestReachedFloor: Math.floor(d.deepestReachedFloor) }
                : {}),
              chest:
                d.chest &&
                isRecord(d.chest) &&
                isFiniteNumber(d.chest.x) &&
                isFiniteNumber(d.chest.y)
                  ? {
                      ...d.chest,
                      x: d.chest.x + shiftX,
                      y: d.chest.y + shiftY,
                    }
                  : {
                      opened: true,
                      coins: 0,
                      specialItem: null,
                      x: d.x + shiftX,
                      y: d.y + shiftY,
                    },
            };
          })
      : ((migrated = true), []),
    deepestFloorByTheme: (() => {
      const defaults = createDefaultDeepestFloorByTheme();
      if (!isRecord(rawWorld.deepestFloorByTheme)) {
        migrated = true;
        return defaults;
      }
      for (const theme of ALL_DUNGEON_THEMES) {
        const val = rawWorld.deepestFloorByTheme[theme];
        if (isFiniteNumber(val) && val >= 0) {
          defaults[theme] = Math.floor(val);
        }
      }
      return defaults;
    })(),
    highestVisitedFloorByTheme: (() => {
      const defaults = createDefaultDeepestFloorByTheme();
      if (!isRecord(rawWorld.highestVisitedFloorByTheme)) {
        migrated = true;
        return defaults;
      }
      for (const theme of ALL_DUNGEON_THEMES) {
        const val = rawWorld.highestVisitedFloorByTheme[theme];
        if (isFiniteNumber(val) && val >= 0) {
          defaults[theme] = Math.floor(val);
        }
      }
      return defaults;
    })(),
    dungeonRuns: Array.isArray(rawWorld.dungeonRuns)
      ? (rawWorld.dungeonRuns as unknown[])
          .filter(
            (r): r is Record<string, unknown> =>
              isRecord(r) &&
              typeof r.id === 'string' &&
              typeof r.dungeonId === 'string' &&
              typeof r.theme === 'string' &&
              VALID_DUNGEON_THEMES.has(r.theme) &&
              Array.isArray(r.memberIds) &&
              isFiniteNumber(r.floor) &&
              isFiniteNumber(r.seed)
          )
          .map((r) => {
            const rawBlock = isRecord(r.blockLoot) ? r.blockLoot : {};
            const rawSecured = isRecord(r.securedLoot) ? r.securedLoot : {};
            const rawDiv = isRecord(r.divineModifiers) ? r.divineModifiers : null;
            const roomMonsters: DungeonRoomMonster[] = Array.isArray(r.roomMonsters)
              ? (r.roomMonsters as unknown[])
                  .filter(
                    (m): m is Record<string, unknown> =>
                      isRecord(m) &&
                      typeof m.id === 'string' &&
                      typeof m.species === 'string' &&
                      VALID_MONSTER_SPECIES.has(m.species) &&
                      isFiniteNumber(m.hp) &&
                      isFiniteNumber(m.maxHp) &&
                      isFiniteNumber(m.ac)
                  )
                  .map((m) => ({
                    id: m.id as string,
                    species: m.species as MonsterSpecies,
                    hp: Math.max(0, Math.round(m.hp as number)),
                    maxHp: Math.max(1, Math.round(m.maxHp as number)),
                    ac: Math.max(8, Math.min(18, Math.round(m.ac as number))),
                    ...(isFiniteNumber(m.attackBonus) ? { attackBonus: Math.round(m.attackBonus) } : {}),
                    ...(isFiniteNumber(m.damageDie) ? { damageDie: Math.round(m.damageDie) } : {}),
                    ...(isFiniteNumber(m.damageBonus) ? { damageBonus: Math.round(m.damageBonus) } : {}),
                    ...(m.isElite ? { isElite: true } : {}),
                    ...(m.isBoss ? { isBoss: true } : {}),
                    ...(m.enraged ? { enraged: true } : {}),
                    ...(m.hasSummoned ? { hasSummoned: true } : {}),
                    ...(m.isSummonedMinion ? { isSummonedMinion: true } : {}),
                    ...(m.isMimicAmbush ? { isMimicAmbush: true } : {}),
                    ...(isFiniteNumber(m.hitCount) && m.hitCount > 0
                      ? { hitCount: Math.floor(m.hitCount) }
                      : {}),
                  }))
              : [];

            const phase: DungeonRunPhase =
              typeof r.phase === 'string' && VALID_DUNGEON_RUN_PHASES.has(r.phase)
                ? (r.phase as DungeonRunPhase)
                : 'combat';

            const run: ActiveDungeonRun = {
              id: r.id as string,
              dungeonId: r.dungeonId as string,
              theme: r.theme as DungeonTheme,
              villageId:
                typeof r.villageId === 'string'
                  ? r.villageId
                  : normalizedVillages[0]?.id ?? 'village_1',
              guildPartyId: typeof r.guildPartyId === 'string' ? r.guildPartyId : null,
              memberIds: (r.memberIds as unknown[]).filter(
                (id): id is string => typeof id === 'string'
              ),
              floor: Math.max(1, Math.floor(r.floor as number)),
              startFloor: isFiniteNumber(r.startFloor)
                ? Math.max(1, Math.floor(r.startFloor))
                : Math.max(1, Math.floor(r.floor as number)),
              roomIndex: isFiniteNumber(r.roomIndex) ? Math.max(0, Math.floor(r.roomIndex)) : 0,
              totalRooms: isFiniteNumber(r.totalRooms)
                ? Math.max(4, Math.min(6, Math.floor(r.totalRooms)))
                : 4,
              seed: Math.max(1, Math.floor(r.seed as number)),
              phase,
              phaseTimerSec: isFiniteNumber(r.phaseTimerSec) ? Math.max(0, r.phaseTimerSec) : 0,
              startedDay: isFiniteNumber(r.startedDay)
                ? Math.max(1, Math.floor(r.startedDay))
                : isFiniteNumber(time.totalDays)
                  ? Math.max(1, Math.floor(time.totalDays))
                  : 1,
              blockLoot: {
                coins: isFiniteNumber(rawBlock.coins) ? Math.max(0, Math.floor(rawBlock.coins)) : 0,
                materials:
                  sanitizeMaterialsRecord(
                    rawBlock.materials as Partial<Record<BiomeMaterialId, number>> | undefined
                  ) ?? {},
                rarityBoost: isFiniteNumber(rawBlock.rarityBoost)
                  ? Math.max(0, Math.floor(rawBlock.rarityBoost))
                  : 0,
              },
              securedLoot: {
                coins: isFiniteNumber(rawSecured.coins)
                  ? Math.max(0, Math.floor(rawSecured.coins))
                  : 0,
                materials:
                  sanitizeMaterialsRecord(
                    rawSecured.materials as Partial<Record<BiomeMaterialId, number>> | undefined
                  ) ?? {},
                items: Array.isArray(rawSecured.items)
                  ? (rawSecured.items as SpecialItem[]).filter(
                      (it) => isRecord(it) && typeof it.id === 'string' && typeof it.name === 'string'
                    )
                  : [],
              },
              ...(rawDiv
                ? {
                    divineModifiers: {
                      ...(isFiniteNumber(rawDiv.valorUntilSec)
                        ? { valorUntilSec: Math.max(0, rawDiv.valorUntilSec) }
                        : {}),
                      ...(isFiniteNumber(rawDiv.curseUntilSec)
                        ? { curseUntilSec: Math.max(0, rawDiv.curseUntilSec) }
                        : {}),
                      ...(rawDiv.guardianFury ? { guardianFury: true } : {}),
                      ...(rawDiv.safeRefuge ? { safeRefuge: true } : {}),
                    },
                  }
                : {}),
              ...(typeof r.roomKind === 'string' && VALID_DUNGEON_ROOM_KINDS.has(r.roomKind)
                ? { roomKind: r.roomKind as DungeonRoomKind }
                : {}),
              ...(r.roomEventResolved === true ? { roomEventResolved: true } : {}),
              roomMonsters,
            };

            const loadStatMult =
              sanitizePartialWorldRules(rawWorld.rules).monsterStatMultiplier ?? 1;
            // Reconstrói metadados transitórios e posições da sala atual sem regenerar salas já resolvidas/não-combate
            generateCurrentDungeonRoom(run, true, loadStatMult);
            return run;
          })
      : [],
    lootPouches: Array.isArray(rawWorld.lootPouches)
      ? (rawWorld.lootPouches as LootPouch[])
          .filter(
            (p) =>
              isRecord(p) &&
              typeof p.id === 'string' &&
              isFiniteNumber(p.x) &&
              isFiniteNumber(p.y) &&
              !p.claimed
          )
          .map((p) => ({
            ...p,
            x: p.x + shiftX,
            y: p.y + shiftY,
            claimed: false,
            ...(p.neverExpires ? { neverExpires: true } : {}),
            ...(p.tornMap ? { tornMap: true } : {}),
            materials: sanitizeMaterialsRecord(p.materials),
          }))
      : [],
    goblinCamps: Array.isArray(rawWorld.goblinCamps)
      ? (rawWorld.goblinCamps as unknown[])
          .filter((c): c is GoblinCamp => {
            if (
              !isRecord(c) ||
              typeof c.id !== 'string' ||
              !isFiniteNumber(c.centerX) ||
              !isFiniteNumber(c.centerY)
            ) {
              migrated = true;
              return false;
            }
            return true;
          })
          .map((c) => {
            const {
              lastCannibalismDay: rawCannibalismDay,
              rivalAgentId: rawRivalId,
              lastInternalDisputeDay: rawDisputeDay,
              ...restCamp
            } = c;
            const cleanRivalId =
              typeof rawRivalId === 'string' && rawRivalId.trim().length > 0
                ? rawRivalId.trim()
                : undefined;
            return {
              ...restCamp,
              centerX: c.centerX + shiftX,
              centerY: c.centerY + shiftY,
              lastHobgoblinDeathDay: isFiniteNumber(c.lastHobgoblinDeathDay)
                ? Math.floor(c.lastHobgoblinDeathDay)
                : null,
              lastHobgoblinDeathTime:
                isFiniteNumber(c.lastHobgoblinDeathTime) && c.lastHobgoblinDeathTime >= 0
                  ? c.lastHobgoblinDeathTime
                  : null,
              ...(c.isDivineAnchor === true ? { isDivineAnchor: true } : {}),
              ...(isFiniteNumber(rawCannibalismDay) && rawCannibalismDay >= 0
                ? { lastCannibalismDay: Math.floor(rawCannibalismDay) }
                : {}),
              ...(cleanRivalId ? { rivalAgentId: cleanRivalId } : {}),
              ...(isFiniteNumber(rawDisputeDay) && rawDisputeDay >= 0
                ? { lastInternalDisputeDay: Math.floor(rawDisputeDay) }
                : {}),
            };
          })
      : ((migrated = true), []),
    banditCamps: Array.isArray(rawWorld.banditCamps)
      ? (rawWorld.banditCamps as unknown[])
          .filter((c): c is BanditCamp => {
            if (
              !isRecord(c) ||
              typeof c.id !== 'string' ||
              !isFiniteNumber(c.centerX) ||
              !isFiniteNumber(c.centerY)
            ) {
              migrated = true;
              return false;
            }
            return true;
          })
          .map((c) => {
            const {
              lastMigrationDay: rawMigrationDay,
              rivalAgentId: rawRivalId,
              lastInternalDisputeDay: rawDisputeDay,
              ...restBanditCamp
            } = c;
            const cleanRivalId =
              typeof rawRivalId === 'string' && rawRivalId.trim().length > 0
                ? rawRivalId.trim()
                : undefined;
            return {
              ...restBanditCamp,
              centerX: c.centerX + shiftX,
              centerY: c.centerY + shiftY,
              ...(c.isDivineAnchor === true ? { isDivineAnchor: true } : {}),
              ...(isFiniteNumber(c.lastLeaderDeathDay)
                ? { lastLeaderDeathDay: Math.floor(c.lastLeaderDeathDay) }
                : {}),
              ...(isFiniteNumber(rawMigrationDay) && rawMigrationDay >= 0
                ? { lastMigrationDay: Math.floor(rawMigrationDay) }
                : {}),
              ...(cleanRivalId ? { rivalAgentId: cleanRivalId } : {}),
              ...(isFiniteNumber(rawDisputeDay) && rawDisputeDay >= 0
                ? { lastInternalDisputeDay: Math.floor(rawDisputeDay) }
                : {}),
            };
          })
      : [],
    ...(isFiniteNumber(rawWorld.lastBanditRespawnDay)
      ? { lastBanditRespawnDay: Math.floor(rawWorld.lastBanditRespawnDay) }
      : {}),
    activeGoblinRaid:
      isRecord(rawWorld.activeGoblinRaid) &&
      typeof rawWorld.activeGoblinRaid.campId === 'string' &&
      Array.isArray(rawWorld.activeGoblinRaid.raiderIds)
        ? ({
            ...(rawWorld.activeGoblinRaid as unknown as GoblinRaidState),
            raiderIds: rawWorld.activeGoblinRaid.raiderIds.filter(
              (id): id is string => typeof id === 'string'
            ),
            initialRaiderCount: isFiniteNumber(rawWorld.activeGoblinRaid.initialRaiderCount)
              ? Math.max(0, Math.floor(rawWorld.activeGoblinRaid.initialRaiderCount))
              : 0,
            startedDay: isFiniteNumber(rawWorld.activeGoblinRaid.startedDay)
              ? Math.max(1, Math.floor(rawWorld.activeGoblinRaid.startedDay))
              : normalizedTotalDays,
            lootStolen: isFiniteNumber(rawWorld.activeGoblinRaid.lootStolen)
              ? Math.max(0, Math.floor(rawWorld.activeGoblinRaid.lootStolen))
              : 0,
          } as GoblinRaidState)
        : null,
    lastGoblinRaidDay: isFiniteNumber(rawWorld.lastGoblinRaidDay)
      ? rawWorld.lastGoblinRaidDay
      : ((migrated = true), -999),
    guildQuests: Array.isArray(rawWorld.guildQuests)
      ? (rawWorld.guildQuests as unknown[])
          .filter((q): q is GuildQuest => {
            if (
              !isRecord(q) ||
              typeof q.id !== 'string' ||
              !isFiniteNumber(q.targetX) ||
              !isFiniteNumber(q.targetY)
            ) {
              migrated = true;
              return false;
            }
            return true;
          })
          .map((q) => ({
            ...q,
            targetX: q.targetX + shiftX,
            targetY: q.targetY + shiftY,
            ...(q.questRank === 'C' || q.questRank === 'B' || q.questRank === 'A' || q.questRank === 'S'
              ? { questRank: q.questRank }
              : {}),
            ...(q.targetEntityKind === 'monster' ||
            q.targetEntityKind === 'agent' ||
            q.targetEntityKind === 'camp' ||
            q.targetEntityKind === 'dungeon' ||
            q.targetEntityKind === 'resource' ||
            q.targetEntityKind === 'caravan' ||
            q.targetEntityKind === 'zone'
              ? { targetEntityKind: q.targetEntityKind }
              : {}),
            ...(q.hasDealtDamageToTarget ? { hasDealtDamageToTarget: true } : {}),
            ...(q.isGlobalCrisis ? { isGlobalCrisis: true } : {}),
          }))
      : [],
    adventurerParties: Array.isArray(rawWorld.adventurerParties)
      ? (rawWorld.adventurerParties as unknown[])
          .filter((p): p is AdventurerParty => {
            if (
              !isRecord(p) ||
              typeof p.id !== 'string' ||
              !isFiniteNumber(p.targetX) ||
              !isFiniteNumber(p.targetY)
            ) {
              migrated = true;
              return false;
            }
            return true;
          })
          .map((p) => {
            const validPartyState: AdventurerParty['state'] =
              p.state === 'forming' ||
              p.state === 'departing' ||
              p.state === 'executing' ||
              p.state === 'retreating' ||
              p.state === 'returning'
                ? p.state
                : 'executing';
            if (validPartyState !== p.state) {
              migrated = true;
            }
            const safeMemberIds = Array.isArray(p.memberIds)
              ? p.memberIds.filter((id): id is string => typeof id === 'string')
              : [];
            if (!Array.isArray(p.memberIds) || safeMemberIds.length !== p.memberIds.length) {
              migrated = true;
            }
            return {
              ...p,
              state: validPartyState,
              memberIds: safeMemberIds,
              targetX: p.targetX + shiftX,
              targetY: p.targetY + shiftY,
            };
          })
      : [],
    guildParties: Array.isArray(rawWorld.guildParties)
      ? (rawWorld.guildParties as GuildParty[])
          .filter(
            (gp) =>
              isRecord(gp) &&
              typeof gp.id === 'string' &&
              typeof gp.name === 'string' &&
              typeof gp.leaderId === 'string'
          )
          .map((gp) => {
            const validStatus: GuildPartyStatus =
              gp.status === 'idle' ||
              gp.status === 'gathering' ||
              gp.status === 'marching' ||
              gp.status === 'fighting' ||
              gp.status === 'retreating' ||
              gp.status === 'in_dungeon'
                ? gp.status
                : 'idle';
            return {
              id: gp.id,
              name: gp.name,
              villageId:
                typeof gp.villageId === 'string'
                  ? gp.villageId
                  : normalizedVillages[0]?.id ?? 'village_1',
              fame: isFiniteNumber(gp.fame) ? Math.max(0, Math.floor(gp.fame)) : 0,
              history: Array.isArray(gp.history)
                ? gp.history.filter((h): h is string => typeof h === 'string').slice(0, 6)
                : [],
              leaderId: gp.leaderId,
              viceLeaderId: typeof gp.viceLeaderId === 'string' ? gp.viceLeaderId : null,
              contractorIds: Array.isArray(gp.contractorIds)
                ? gp.contractorIds.filter((id): id is string => typeof id === 'string')
                : [],
              activeQuestId: typeof gp.activeQuestId === 'string' ? gp.activeQuestId : null,
              status: validStatus,
              inDungeonId: typeof gp.inDungeonId === 'string' ? gp.inDungeonId : null,
              activeDungeonRunId:
                typeof gp.activeDungeonRunId === 'string' ? gp.activeDungeonRunId : null,
              ...(isFiniteNumber(gp.deepestFloorReached)
                ? { deepestFloorReached: Math.max(0, Math.floor(gp.deepestFloorReached)) }
                : {}),
              ...(() => {
                const cleanDeepest = sanitizeGuildPartyDeepestFloorByTheme(gp.deepestFloorByTheme);
                return cleanDeepest !== undefined ? { deepestFloorByTheme: cleanDeepest } : {};
              })(),
              ...(isFiniteNumber(gp.questsCompleted)
                ? { questsCompleted: Math.max(0, Math.floor(gp.questsCompleted)) }
                : {}),
              ...(isFiniteNumber(gp.questsFailed)
                ? { questsFailed: Math.max(0, Math.floor(gp.questsFailed)) }
                : {}),
              ...(isFiniteNumber(gp.defeatMarks)
                ? { defeatMarks: Math.max(0, Math.floor(gp.defeatMarks)) }
                : {}),
              ...(typeof gp.lastDefeatReason === 'string'
                ? { lastDefeatReason: gp.lastDefeatReason }
                : {}),
            };
          })
      : [],
    uniqueItemsSpawned: Array.isArray(rawWorld.uniqueItemsSpawned)
      ? rawWorld.uniqueItemsSpawned.filter((id): id is string => typeof id === 'string')
      : [],
    lastWorldEventDay: isFiniteNumber(rawWorld.lastWorldEventDay)
      ? rawWorld.lastWorldEventDay
      : -999,
    lastSalvationImmigrationDay: isFiniteNumber(rawWorld.lastSalvationImmigrationDay)
      ? rawWorld.lastSalvationImmigrationDay
      : -999,
    lastStrayHumanDay: isFiniteNumber(rawWorld.lastStrayHumanDay)
      ? rawWorld.lastStrayHumanDay
      : -999,
    storytellerId: (rawWorld.storytellerId === 'classic' ||
    rawWorld.storytellerId === 'serene' ||
    rawWorld.storytellerId === 'chaos'
      ? rawWorld.storytellerId
      : ((migrated = true), 'classic')) as StorytellerId,
    globalCrisisCooldownUntilDay: isFiniteNumber(rawWorld.globalCrisisCooldownUntilDay)
      ? Math.floor(rawWorld.globalCrisisCooldownUntilDay)
      : ((migrated = true), -999),
    chronicles: Array.isArray(rawWorld.chronicles)
      ? compactChroniclesHistory(
          (rawWorld.chronicles as ChronicleChapter[])
            .filter(
              (ch) =>
                isRecord(ch) &&
                typeof ch.id === 'string' &&
                isFiniteNumber(ch.year) &&
                typeof ch.title === 'string' &&
                typeof ch.summary === 'string'
            )
            .map((ch) => ({
              id: ch.id,
              year: Math.max(1, Math.floor(ch.year)),
              eraLabel: typeof ch.eraLabel === 'string' ? ch.eraLabel : eraLabel,
              title: ch.title.slice(0, 80),
              summary: ch.summary.slice(0, 950),
              highlights: Array.isArray(ch.highlights)
                ? ch.highlights.filter((h): h is string => typeof h === 'string').slice(0, 20)
                : [],
              vignetteKind: (typeof ch.vignetteKind === 'string'
                ? ch.vignetteKind
                : 'season') as ChronicleVignetteKey,
              ...(typeof ch.aiRefined === 'boolean' ? { aiRefined: ch.aiRefined } : {}),
              statsSnapshot: isRecord(ch.statsSnapshot)
                ? {
                    population: isFiniteNumber(ch.statsSnapshot.population)
                      ? Math.max(0, Math.floor(ch.statsSnapshot.population))
                      : 0,
                    birthsOrNewcomers: isFiniteNumber(ch.statsSnapshot.birthsOrNewcomers)
                      ? Math.max(0, Math.floor(ch.statsSnapshot.birthsOrNewcomers))
                      : 0,
                    deaths: isFiniteNumber(ch.statsSnapshot.deaths)
                      ? Math.max(0, Math.floor(ch.statsSnapshot.deaths))
                      : 0,
                    houses: isFiniteNumber(ch.statsSnapshot.houses)
                      ? Math.max(0, Math.floor(ch.statsSnapshot.houses))
                      : 0,
                    clans: isFiniteNumber(ch.statsSnapshot.clans)
                      ? Math.max(0, Math.floor(ch.statsSnapshot.clans))
                      : 0,
                  }
                : {
                    population: normalizedAgents.filter((a) => a.alive && a.species === 'human').length,
                    birthsOrNewcomers: 0,
                    deaths: 0,
                    houses: normalizedStructures.filter((s) => s.kind === 'house' && s.complete).length,
                    clans: 0,
                  },
            }))
        ).chronicles
      : [],
    ...(rawStartingMode ? { startingMode: rawStartingMode } : {}),
    ...(sanitizeLastSummonedGenderByRace(rawWorld.lastSummonedGenderByRace)
      ? { lastSummonedGenderByRace: sanitizeLastSummonedGenderByRace(rawWorld.lastSummonedGenderByRace) }
      : {}),
    divineEyeActive: Boolean(rawWorld.divineEyeActive ?? false),
    divineFaith: isFiniteNumber(rawWorld.divineFaith)
      ? Math.max(0, Math.min(100, Number(rawWorld.divineFaith)))
      : 100,
    freeFaithMode: Boolean(rawWorld.freeFaithMode ?? false),
    showActionBubbles: rawWorld.showActionBubbles !== undefined ? Boolean(rawWorld.showActionBubbles) : true,
    showOrganicTrails: rawWorld.showOrganicTrails !== undefined ? Boolean(rawWorld.showOrganicTrails) : true,
    fogOfWar: normalizedFog,
    organicTrails: normalizedOrganicTrails,
    activeFestival: normalizedActiveFestival,
    lastFestivalYear: isFiniteNumber(rawWorld.lastFestivalYear)
      ? Math.max(0, Math.floor(rawWorld.lastFestivalYear))
      : 0,
    activeWorldEvent: normalizedActiveWorldEvent,
    merchantCaravan: normalizedCaravanResult.caravan,
    lastCaravanDay: isFiniteNumber(rawWorld.lastCaravanDay)
      ? Math.floor(rawWorld.lastCaravanDay)
      : -999,
    ...(isFiniteNumber(rawWorld.lastCaravanAmbushEventDay)
      ? { lastCaravanAmbushEventDay: Math.floor(rawWorld.lastCaravanAmbushEventDay) }
      : {}),
    ...(Array.isArray(rawWorld.lastCaravanVisitedIds)
      ? {
          lastCaravanVisitedIds: rawWorld.lastCaravanVisitedIds
            .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
            .map((id) => id.trim())
            .slice(0, 16),
        }
      : {}),
    ...(isFiniteNumber(rawWorld.lastCaravanCooldownExtraDays) &&
    rawWorld.lastCaravanCooldownExtraDays > 0
      ? {
          lastCaravanCooldownExtraDays: Math.max(
            0,
            Math.min(7, Math.floor(rawWorld.lastCaravanCooldownExtraDays))
          ),
        }
      : {}),
    ...(() => {
      if (!isRecord(rawWorld.clanRelations)) return {};
      const validClanReasons = new Set<ClanRelationReason>([
        'marriage',
        'brawl',
        'sabotage',
        'duel',
        'exile',
        'blood_feud',
        'rebellion',
        'coup',
        'rivalry',
        'peace',
      ]);
      const rawClansList = Array.isArray(rawWorld.clans) ? rawWorld.clans : [];
      const activeClanIds = new Set(
        rawClansList
          .filter((c): c is Record<string, unknown> => isRecord(c) && typeof c.id === 'string' && c.extinct !== true)
          .map((c) => c.id as string)
      );
      const parsedClanRels: Record<string, ClanRelationEntry> = {};
      for (const [key, rawEntry] of Object.entries(rawWorld.clanRelations)) {
        if (!isRecord(rawEntry)) continue;
        const parts = key.split('::');
        if (parts.length !== 2 || parts[0] === parts[1]) continue;
        if (!activeClanIds.has(parts[0]) || !activeClanIds.has(parts[1])) continue;
        if (!isFiniteNumber(rawEntry.score)) continue;
        const score = Math.round(Math.max(-100, Math.min(100, Number(rawEntry.score))) * 10) / 10;
        if (Math.abs(score) < 0.1) continue;
        const canonical = parts[0] < parts[1] ? `${parts[0]}::${parts[1]}` : `${parts[1]}::${parts[0]}`;
        const rawReason = typeof rawEntry.lastReason === 'string' ? (rawEntry.lastReason as ClanRelationReason) : undefined;
        parsedClanRels[canonical] = {
          score,
          ...(rawReason && validClanReasons.has(rawReason) ? { lastReason: rawReason } : {}),
          ...(isFiniteNumber(rawEntry.lastDay) ? { lastDay: Math.floor(Number(rawEntry.lastDay)) } : {}),
          ...(isFiniteNumber(rawEntry.lastFeudDuelDay)
            ? { lastFeudDuelDay: Math.floor(Number(rawEntry.lastFeudDuelDay)) }
            : {}),
          ...(typeof rawEntry.feudInstigatorAgentId === 'string' &&
          rawEntry.feudInstigatorAgentId.trim()
            ? { feudInstigatorAgentId: rawEntry.feudInstigatorAgentId.trim() }
            : {}),
        };
      }
      return Object.keys(parsedClanRels).length > 0 ? { clanRelations: parsedClanRels } : {};
    })(),
    diplomacy: (() => {
      const validVillageIds = new Set(normalizedVillages.map((v) => v.id));
      const res: Record<string, DiplomaticRelation> = {};
      const isHolyWarReason = (val: unknown): val is HolyWarReason =>
        val === 'desecration' ||
        val === 'sacred_land' ||
        val === 'zeal' ||
        val === 'divine_decree';
      const currentDay =
        isRecord(rawWorld.time) && isFiniteNumber(rawWorld.time.totalDays)
          ? Math.floor(rawWorld.time.totalDays)
          : 0;
      const villageById = new Map(normalizedVillages.map((nv) => [nv.id, nv]));
      const rawStatuesList = Array.isArray(rawWorld.lostGodStatues) ? rawWorld.lostGodStatues : [];
      const hasLegacySacredOverlap = (vAId: string, vBId: string): boolean => {
        const va = villageById.get(vAId);
        const vb = villageById.get(vBId);
        if (!va?.primaryFaith || !vb?.primaryFaith || va.primaryFaith === vb.primaryFaith) {
          return false;
        }
        const chunksA = new Set(va.claimedChunks ?? []);
        const chunksB = new Set(vb.claimedChunks ?? []);
        if (chunksA.size === 0 && chunksB.size === 0) return false;
        for (const rawS of rawStatuesList) {
          if (!isRecord(rawS) || !isFiniteNumber(rawS.x) || !isFiniteNumber(rawS.y)) continue;
          const asp = rawS.aspect;
          if (asp !== 'light' && asp !== 'flame' && asp !== 'nature' && asp !== 'shadow') continue;
          const key = getChunkKeyFromPosition(rawS.x + shiftX, rawS.y + shiftY, hydratedMapGrid);
          if ((va.primaryFaith === asp && chunksB.has(key)) || (vb.primaryFaith === asp && chunksA.has(key))) {
            return true;
          }
        }
        return false;
      };
      const rawDiplomacyEntries = isRecord(rawWorld.diplomacy)
        ? Object.entries(rawWorld.diplomacy)
        : [];
      for (const [_key, rawRel] of rawDiplomacyEntries) {
        if (!isRecord(rawRel)) continue;
        const vA = typeof rawRel.villageAId === 'string' ? rawRel.villageAId : null;
        const vB = typeof rawRel.villageBId === 'string' ? rawRel.villageBId : null;
        if (!vA || !vB || !validVillageIds.has(vA) || !validVillageIds.has(vB) || vA === vB) continue;
        const [first, second] = vA < vB ? [vA, vB] : [vB, vA];
        const canonicalKey = `${first}::${second}`;
        const rawState = rawRel.state;
        const state: DiplomaticState =
          rawState === 'trade_pact' || rawState === 'defensive_alliance' || rawState === 'war'
            ? rawState
            : 'neutral';
        const trust = isFiniteNumber(rawRel.trust) ? Math.max(-100, Math.min(100, Number(rawRel.trust))) : 0;
        const warExhaustion = isFiniteNumber(rawRel.warExhaustion)
          ? Math.max(0, Math.min(100, Number(rawRel.warExhaustion)))
          : 0;
        const truceUntilDay = isFiniteNumber(rawRel.truceUntilDay) ? Number(rawRel.truceUntilDay) : 0;
        const lastStateChangeDay = isFiniteNumber(rawRel.lastStateChangeDay) ? Number(rawRel.lastStateChangeDay) : 0;
        const lastSkirmishDay = isFiniteNumber(rawRel.lastSkirmishDay) ? Number(rawRel.lastSkirmishDay) : -999;
        const lastCaravanDay = isFiniteNumber(rawRel.lastCaravanDay) ? Number(rawRel.lastCaravanDay) : -999;
        const lastCaravanFromVillageId =
          typeof rawRel.lastCaravanFromVillageId === 'string' &&
          (rawRel.lastCaravanFromVillageId === first || rawRel.lastCaravanFromVillageId === second)
            ? rawRel.lastCaravanFromVillageId
            : undefined;
        // v0.39.0: sanitiza Guerra Santa (força false se state !== 'war')
        const holyWar = state === 'war' && rawRel.holyWar === true;
        const holyWarInitiatorId =
          holyWar &&
          typeof rawRel.holyWarInitiatorId === 'string' &&
          (rawRel.holyWarInitiatorId === first || rawRel.holyWarInitiatorId === second)
            ? rawRel.holyWarInitiatorId
            : undefined;
        const holyWarReason = holyWar && isHolyWarReason(rawRel.holyWarReason)
          ? rawRel.holyWarReason
          : undefined;
        // Migração zero-RNG anti-retroativa (v0.39.1): cobre também saves legados já em guerra
        const needsLegacySacredDay =
          !isFiniteNumber(rawRel.lastSacredIncidentDay) && hasLegacySacredOverlap(first, second);
        if (needsLegacySacredDay) {
          migrated = true;
        }
        const lastSacredIncidentDay = isFiniteNumber(rawRel.lastSacredIncidentDay)
          ? Math.floor(rawRel.lastSacredIncidentDay)
          : needsLegacySacredDay
            ? currentDay
            : undefined;
        const rawPendingSacredReview = rawRel.pendingSacredCouncilReview === true;
        const candidatePendingSacredVillageId =
          rawPendingSacredReview &&
          typeof rawRel.pendingSacredVillageId === 'string' &&
          (rawRel.pendingSacredVillageId === first || rawRel.pendingSacredVillageId === second)
            ? rawRel.pendingSacredVillageId
            : undefined;
        const candidatePendingSacredReason =
          rawPendingSacredReview && isHolyWarReason(rawRel.pendingSacredReason)
            ? rawRel.pendingSacredReason
            : undefined;
        const pendingSacredCouncilReview = Boolean(
          rawPendingSacredReview && candidatePendingSacredVillageId && candidatePendingSacredReason
        );
        const pendingSacredVillageId = pendingSacredCouncilReview
          ? candidatePendingSacredVillageId
          : undefined;
        const pendingSacredReason = pendingSacredCouncilReview
          ? candidatePendingSacredReason
          : undefined;
        if (rawPendingSacredReview && !pendingSacredCouncilReview) {
          migrated = true;
        }
        res[canonicalKey] = {
          villageAId: first,
          villageBId: second,
          state,
          trust,
          warExhaustion,
          truceUntilDay,
          lastStateChangeDay,
          lastSkirmishDay,
          lastCaravanDay,
          ...(lastCaravanFromVillageId ? { lastCaravanFromVillageId } : {}),
          ...(holyWar ? { holyWar: true } : {}),
          ...(holyWarInitiatorId ? { holyWarInitiatorId } : {}),
          ...(holyWarReason ? { holyWarReason } : {}),
          ...(lastSacredIncidentDay !== undefined ? { lastSacredIncidentDay } : {}),
          ...(pendingSacredCouncilReview ? { pendingSacredCouncilReview: true } : {}),
          ...(pendingSacredVillageId ? { pendingSacredVillageId } : {}),
          ...(pendingSacredReason ? { pendingSacredReason } : {}),
        };
      }
      // Migração zero-RNG anti-retroativa (v0.39.1): pares sem relação registrada em save legado com sobreposição sagrada
      for (let i = 0; i < normalizedVillages.length; i++) {
        for (let j = i + 1; j < normalizedVillages.length; j++) {
          const idA = normalizedVillages[i].id;
          const idB = normalizedVillages[j].id;
          const [first, second] = idA < idB ? [idA, idB] : [idB, idA];
          const canonicalKey = `${first}::${second}`;
          if (res[canonicalKey]) continue;
          if (!hasLegacySacredOverlap(first, second)) continue;
          migrated = true;
          res[canonicalKey] = {
            villageAId: first,
            villageBId: second,
            state: 'neutral',
            trust: 0,
            warExhaustion: 0,
            truceUntilDay: 0,
            lastStateChangeDay: currentDay,
            lastSkirmishDay: -999,
            lastCaravanDay: -999,
            lastSacredIncidentDay: currentDay,
          };
        }
      }
      return res;
    })(),
    interVillageCaravans: Array.isArray(rawWorld.interVillageCaravans)
      ? (() => {
          const validVillageIds = new Set(normalizedVillages.map((v) => v.id));
          return rawWorld.interVillageCaravans
            .filter((c): c is InterVillageCaravan => {
              return (
                isRecord(c) &&
                typeof c.id === 'string' &&
                typeof c.fromVillageId === 'string' &&
                typeof c.toVillageId === 'string' &&
                validVillageIds.has(c.fromVillageId) &&
                validVillageIds.has(c.toVillageId) &&
                isFiniteNumber(c.x) &&
                isFiniteNumber(c.y) &&
                isFiniteNumber(c.progress)
              );
            })
            .slice(0, 3)
            .map((c) => ({
              ...c,
              x: c.x + shiftX,
              y: c.y + shiftY,
              progress: Math.max(0, Math.min(1, c.progress)),
            }));
        })()
      : [],
    lastRacialSettlementDay: isFiniteNumber(rawWorld.lastRacialSettlementDay)
      ? Number(rawWorld.lastRacialSettlementDay)
      : -999,
    ...(Object.keys(normalizedRules).length > 0 ? { rules: normalizedRules } : {}),
    ...(Array.isArray(rawWorld.recentRumors)
      ? {
          recentRumors: rawWorld.recentRumors
            .filter(
              (r): r is Record<string, unknown> =>
                isRecord(r) && typeof r.text === 'string' && r.text.trim().length > 0 && isFiniteNumber(r.expiresDay)
            )
            .slice(0, 6)
            .map((r, idx) => ({
              id: typeof r.id === 'string' ? r.id : `rum_loaded_${idx}`,
              text: String(r.text).trim().slice(0, 96),
              day: isFiniteNumber(r.day) ? Number(r.day) : 0,
              expiresDay: Number(r.expiresDay),
              kind: (typeof r.kind === 'string' ? r.kind : 'general') as WorldState['recentRumors'] extends Array<infer U>
                ? U extends { kind: infer K }
                  ? K
                  : never
                : never,
              ...(Array.isArray(r.witnessIds)
                ? { witnessIds: r.witnessIds.filter((id): id is string => typeof id === 'string').slice(0, 6) }
                : {}),
            })),
        }
      : {}),
    ...(Array.isArray(rawWorld.villagePets)
      ? (() => {
          const validVillageIds = new Set(normalizedVillages.map((v) => v.id));
          const pets = rawWorld.villagePets
            .filter(
              (p): p is Record<string, unknown> =>
                isRecord(p) &&
                typeof p.id === 'string' &&
                typeof p.villageId === 'string' &&
                validVillageIds.has(p.villageId) &&
                (p.kind === 'dog' || p.kind === 'cat' || p.kind === 'fox') &&
                isFiniteNumber(p.x) &&
                isFiniteNumber(p.y)
            )
            .slice(0, 6)
            .map((p) => ({
              id: String(p.id).slice(0, 32),
              villageId: String(p.villageId),
              kind: p.kind as 'dog' | 'cat' | 'fox',
              name: (typeof p.name === 'string' ? p.name.trim() : 'Bicho').slice(0, 20) || 'Bicho',
              ...(typeof p.ownerId === 'string' && p.ownerId.length > 0 ? { ownerId: p.ownerId } : {}),
              x: Math.round(Number(p.x) + shiftX),
              y: Math.round(Number(p.y) + shiftY),
            }));
          return pets.length > 0 ? { villagePets: pets } : {};
        })()
      : {}),
    ...(Array.isArray(rawWorld.miracleMemories)
      ? (() => {
          const miracles = rawWorld.miracleMemories
            .filter(
              (m): m is Record<string, unknown> =>
                isRecord(m) &&
                (m.k === 'earth_bounty' ||
                  m.k === 'fertile_rain' ||
                  m.k === 'controlled_storm' ||
                  m.k === 'divine_creature' ||
                  m.k === 'divine_weather') &&
                isFiniteNumber(m.x) &&
                isFiniteNumber(m.y) &&
                isFiniteNumber(m.day)
            )
            .slice(0, 3)
            .map((m) => ({
              k: m.k as 'earth_bounty' | 'fertile_rain' | 'controlled_storm' | 'divine_creature' | 'divine_weather',
              x: Math.round(Number(m.x) + shiftX),
              y: Math.round(Number(m.y) + shiftY),
              day: Math.floor(Number(m.day)),
              positive: Boolean(m.positive),
            }));
          return miracles.length > 0 ? { miracleMemories: miracles } : {};
        })()
      : {}),
    ...(Array.isArray(rawWorld.pendingPrayers)
      ? (() => {
          const validVillageMap = new Map(normalizedVillages.map((v) => [v.id, v]));
          const validAgentMap = new Map(normalizedAgents.map((a) => [a.id, a]));
          const seenAgents = new Set<string>();
          const kept: PrayerRequest[] = [];
          for (const item of rawWorld.pendingPrayers) {
            if (!isRecord(item) || typeof item.id !== 'string' || typeof item.agentId !== 'string') {
              migrated = true;
              continue;
            }
            if (seenAgents.has(item.agentId)) {
              migrated = true;
              continue;
            }
            const ag = validAgentMap.get(item.agentId);
            const vil = typeof item.villageId === 'string' ? validVillageMap.get(item.villageId) : undefined;
            if (
              !ag ||
              !ag.alive ||
              ag.species !== 'human' ||
              ag.inDungeonId ||
              ag.captiveInStructureId ||
              ag.unconscious ||
              !vil ||
              ag.villageId !== vil.id ||
              !isFiniteNumber(item.expiresAtDay) ||
              normalizedTotalDays > Math.floor(Number(item.expiresAtDay))
            ) {
              migrated = true;
              continue;
            }
            seenAgents.add(item.agentId);
            const race: CivilizedRace =
              item.race === 'elf' || item.race === 'dwarf' || item.race === 'orc' || item.race === 'human'
                ? item.race
                : (ag.race ?? vil.race ?? 'human');
            const contextKind: PrayerContextKind =
              typeof item.contextKind === 'string' && VALID_PRAYER_CONTEXTS.has(item.contextKind as PrayerContextKind)
                ? (item.contextKind as PrayerContextKind)
                : 'devotion';
            kept.push({
              id: item.id.slice(0, 24),
              agentId: item.agentId.slice(0, 24),
              agentName: (typeof item.agentName === 'string' ? item.agentName.trim() : ag.name).slice(0, 24),
              villageId: vil.id.slice(0, 24),
              villageName: (typeof item.villageName === 'string' ? item.villageName.trim() : vil.name).slice(0, 24),
              race,
              contextKind,
              promptText: (typeof item.promptText === 'string' ? item.promptText.trim() : 'Ouvi nossa prece.').slice(0, PRAYER_MAX_PROMPT_LENGTH),
              createdDay: isFiniteNumber(item.createdDay) ? Math.floor(Number(item.createdDay)) : normalizedTotalDays,
              expiresAtDay: Math.floor(Number(item.expiresAtDay)),
            });
            if (kept.length >= MAX_PENDING_PRAYERS) {
              if (rawWorld.pendingPrayers.length > MAX_PENDING_PRAYERS) migrated = true;
              break;
            }
          }
          return { pendingPrayers: kept.length > 0 ? kept : undefined };
        })()
      : { pendingPrayers: undefined }),
    ...(isFiniteNumber(rawWorld.lastPrayerDay)
      ? { lastPrayerDay: Math.floor(Number(rawWorld.lastPrayerDay)) }
      : {}),
    ...(Array.isArray(rawWorld.lostGodStatues)
      ? (() => {
          const validVillageIds = new Set(normalizedVillages.map((v) => v.id));
          const validAspects = new Set<string>(LOST_GOD_ASPECTS);
          const seenAspects = new Set<string>();
          const kept: LostGodStatue[] = [];
          for (const rawStatue of rawWorld.lostGodStatues) {
            if (
              !isRecord(rawStatue) ||
              typeof rawStatue.aspect !== 'string' ||
              !validAspects.has(rawStatue.aspect) ||
              seenAspects.has(rawStatue.aspect) ||
              !isFiniteNumber(rawStatue.x) ||
              !isFiniteNumber(rawStatue.y)
            ) {
              migrated = true;
              continue;
            }
            const aspect = rawStatue.aspect as LostGodAspect;
            seenAspects.add(aspect);
            const cleanVillages = Array.isArray(rawStatue.discoveredByVillageIds)
              ? Array.from(
                  new Set(
                    rawStatue.discoveredByVillageIds.filter(
                      (vid): vid is string => typeof vid === 'string' && validVillageIds.has(vid)
                    )
                  )
                )
              : [];
            const cleanSilent = isRecord(rawStatue.silentUntilDayByVillage)
              ? Object.fromEntries(
                  Object.entries(rawStatue.silentUntilDayByVillage)
                    .filter(([vid, d]) => validVillageIds.has(vid) && isFiniteNumber(d))
                    .map(([vid, d]) => [vid, Math.floor(Number(d))])
                )
              : undefined;
            const validDesecrator =
              typeof rawStatue.desecratedByVillageId === 'string' &&
              validVillageIds.has(rawStatue.desecratedByVillageId) &&
              isFiniteNumber(rawStatue.desecratedDay) &&
              isFiniteNumber(rawStatue.desecratedUntilDay);
            kept.push({
              id:
                typeof rawStatue.id === 'string' && rawStatue.id.trim()
                  ? rawStatue.id.slice(0, 40)
                  : `statue_lost_god_${aspect}`,
              aspect,
              name:
                typeof rawStatue.name === 'string' && rawStatue.name.trim()
                  ? rawStatue.name.trim().slice(0, 48)
                  : LOST_GOD_STATUE_CATALOG[aspect].statueName,
              x: Math.round(Number(rawStatue.x) + shiftX),
              y: Math.round(Number(rawStatue.y) + shiftY),
              discoveredByVillageIds: cleanVillages,
              ...(typeof rawStatue.firstDiscovererName === 'string' &&
              rawStatue.firstDiscovererName.trim()
                ? { firstDiscovererName: rawStatue.firstDiscovererName.trim().slice(0, 32) }
                : {}),
              ...(cleanSilent && Object.keys(cleanSilent).length > 0
                ? { silentUntilDayByVillage: cleanSilent }
                : {}),
              ...(validDesecrator
                ? {
                    desecratedByVillageId: rawStatue.desecratedByVillageId as string,
                    desecratedDay: Math.floor(Number(rawStatue.desecratedDay)),
                    desecratedUntilDay: Math.floor(Number(rawStatue.desecratedUntilDay)),
                  }
                : {}),
            });
          }
          return kept.length > 0 ? { lostGodStatues: kept } : {};
        })()
      : {}),
    ...(sanitizeSlimeFieldsRecord(
      rawWorld.slimeFields,
      new Set(normalizedVillages.map((v) => v.id)),
      shiftX,
      shiftY
    )
      ? {
          slimeFields: sanitizeSlimeFieldsRecord(
            rawWorld.slimeFields,
            new Set(normalizedVillages.map((v) => v.id)),
            shiftX,
            shiftY
          ),
        }
      : {}),
    ...(isFiniteNumber(rawWorld.kingSlimeCooldownUntilDay)
      ? { kingSlimeCooldownUntilDay: Math.floor(rawWorld.kingSlimeCooldownUntilDay) }
      : {}),
    dangerZones: [],
    corpses: [],
    consumedCorpseIds: [],
    pendingSounds: [],
    pendingVoices: [],
    pendingEffects: [],
    pendingCombatTexts: [],
    pendingSurfaceVfx: [],
  };

  // v0.41.2i: garante councilRole = null em agentes mortos mesmo fora de vila com conselho ou em saves sem clans
  for (const ag of world.agents) {
    if (!ag.alive) {
      if (ag.councilRole != null) {
        migrated = true;
      }
      ag.councilRole = null;
    }
  }

  // v0.41.2e: Contrato em 2 fases — saves atuais já hidratados não reexecutam repovoamento periférico,
  // mantendo sempre validação estrutural e os 2 invariantes idempotentes (slimeFields e clan_banners).
  const needsLegacyPeripheralHydration =
    rawWorld.peripheralHydrated !== true ||
    isLegacy1x1 ||
    !Array.isArray(rawWorld.monsters) ||
    !Array.isArray(rawWorld.dungeons) ||
    !Array.isArray(rawWorld.goblinCamps);
  if (needsLegacyPeripheralHydration) {
    if (hydratePeripheralWorld(world)) {
      migrated = true;
    }
  } else {
    world.peripheralHydrated = true;
    if (sanitizeSubmergedWorldEntities(world, createRng((world.seed ^ 0x4b71a29d) >>> 0))) {
      migrated = true;
    }
    const hadSlimeFields = Boolean(world.slimeFields);
    const prevSlimeFieldKeys = world.slimeFields ? Object.keys(world.slimeFields).length : 0;
    const spawnedSlimes = ensureSlimeFields(world, createRng((world.seed ^ 0x511a3f27) >>> 0));
    const nextSlimeFieldKeys = world.slimeFields ? Object.keys(world.slimeFields).length : 0;
    if (
      spawnedSlimes > 0 ||
      Boolean(world.slimeFields) !== hadSlimeFields ||
      nextSlimeFieldKeys !== prevSlimeFieldKeys
    ) {
      migrated = true;
    }
    if (syncClanBanners(world, createRng((world.seed ^ 0x190a4f13) >>> 0))) {
      migrated = true;
    }
  }
  if (ensureLostGodStatuesInWorld(world)) {
    migrated = true;
  }
  if (rebalanceVillageHousing(world)) {
    migrated = true;
  }

  // v0.37.0: valida feudInstigatorAgentId contra agentes vivos (sem consumir RNG).
  if (world.clanRelations) {
    const aliveIds = new Set(world.agents.filter((a) => a.alive).map((a) => a.id));
    for (const entry of Object.values(world.clanRelations)) {
      if (entry.feudInstigatorAgentId && !aliveIds.has(entry.feudInstigatorAgentId)) {
        delete entry.feudInstigatorAgentId;
        migrated = true;
      }
    }
  }

  // Migração defensiva v0.27.0a: limpa `inDungeonId` órfãos em agentes, `activeRunId` órfãos em portais
  // e `guildParties` presos em `'in_dungeon'` sem `ActiveDungeonRun` correspondente.
  const activeRuns = world.dungeonRuns ?? [];
  const activeRunIds = new Set(activeRuns.map((r) => r.id));
  const activeMembersByDungeon = new Map<string, Set<string>>();
  for (const run of activeRuns) {
    let set = activeMembersByDungeon.get(run.dungeonId);
    if (!set) {
      set = new Set<string>();
      activeMembersByDungeon.set(run.dungeonId, set);
    }
    for (const memberId of run.memberIds) {
      set.add(memberId);
    }
  }
  for (const ag of world.agents) {
    if (ag.inDungeonId) {
      const validMembers = activeMembersByDungeon.get(ag.inDungeonId);
      if (!validMembers || !validMembers.has(ag.id)) {
        ag.inDungeonId = null;
        ag.dungeonFloor = undefined;
        migrated = true;
      }
    }
  }
  for (const d of world.dungeons ?? []) {
    if (d.activeRunId && !activeRunIds.has(d.activeRunId)) {
      d.activeRunId = null;
      migrated = true;
    }
  }
  for (const gp of world.guildParties ?? []) {
    if (
      gp.status === 'in_dungeon' &&
      (!gp.activeDungeonRunId || !activeRunIds.has(gp.activeDungeonRunId))
    ) {
      gp.status = 'idle';
      gp.inDungeonId = null;
      gp.activeDungeonRunId = null;
      migrated = true;
    }
  }

  // Migração defensiva v0.37.2: limpa `partyId` órfãos apontando para `AdventurerParty` inexistente
  if (clearOrphanPartyIds(world) > 0) {
    migrated = true;
  }

  // v0.40.2: limpeza garantida de councilRole em Profetas vivos e revalidação pós-load (zero-RNG)
  // de diplomaticMission e vendettaMission (descarta apenas alvos inexistentes/inválidos).
  {
    const validVillageIds = new Set(world.villages.map((v) => v.id));
    const aliveHumanIds = new Set(
      world.agents.filter((a) => a.alive && a.species === 'human').map((a) => a.id)
    );
    const validStatueIds = new Set((world.lostGodStatues ?? []).map((s) => s.id));
    const prophetIds = new Set(
      world.agents.filter((a) => isSacredProphet(a)).map((a) => a.id)
    );

    for (const v of world.villages) {
      if (!v.council) continue;
      if (v.council.chiefAgentId && prophetIds.has(v.council.chiefAgentId)) {
        v.council.chiefAgentId = null;
        migrated = true;
      }
      if (v.council.marshalAgentId && prophetIds.has(v.council.marshalAgentId)) {
        v.council.marshalAgentId = null;
        migrated = true;
      }
      if (v.council.treasurerAgentId && prophetIds.has(v.council.treasurerAgentId)) {
        v.council.treasurerAgentId = null;
        migrated = true;
      }
    }

    for (const ag of world.agents) {
      if (isSacredProphet(ag) && ag.councilRole) {
        ag.councilRole = null;
        migrated = true;
      }
      if (ag.diplomaticMission) {
        const dm = ag.diplomaticMission;
        const invalidAgentState =
          !ag.alive ||
          ag.species !== 'human' ||
          ag.unconscious ||
          Boolean(ag.inDungeonId) ||
          Boolean(ag.captiveInStructureId);
        const invalidTarget =
          !validVillageIds.has(dm.targetVillageId) || dm.targetVillageId === ag.villageId;
        if (invalidAgentState || invalidTarget) {
          delete ag.diplomaticMission;
          migrated = true;
        } else if (dm.targetStatueId && !validStatueIds.has(dm.targetStatueId)) {
          delete dm.targetStatueId;
          migrated = true;
        }
      }
      if (ag.vendettaMission) {
        const vm = ag.vendettaMission;
        const invalidAgentState =
          !ag.alive ||
          ag.species !== 'human' ||
          ag.unconscious ||
          Boolean(ag.inDungeonId) ||
          Boolean(ag.captiveInStructureId);
        const invalidTarget =
          !validVillageIds.has(vm.targetVillageId) ||
          vm.targetAgentId === ag.id ||
          !aliveHumanIds.has(vm.targetAgentId);
        if (invalidAgentState || invalidTarget) {
          delete ag.vendettaMission;
          migrated = true;
        } else if (vm.blessedAgentId && !aliveHumanIds.has(vm.blessedAgentId)) {
          delete vm.blessedAgentId;
          migrated = true;
        }
      }
    }
  }

  // v0.36.13: Migração determinística zero-RNG de `highestVisitedFloorByTheme` e `dungeon.deepestReachedFloor`
  // usando `deepestFloorByTheme`, expedições ativas e histórico de `guildParties.deepestFloorByTheme`.
  const visitedByTheme = world.highestVisitedFloorByTheme ?? createDefaultDeepestFloorByTheme();
  const activeFloorByDungeon = new Map<string, number>();
  for (const theme of ALL_DUNGEON_THEMES) {
    let best = Math.max(
      Math.floor(visitedByTheme[theme] ?? 0),
      Math.floor(world.deepestFloorByTheme?.[theme] ?? 0)
    );
    for (const gp of world.guildParties ?? []) {
      const gpFloor = gp.deepestFloorByTheme?.[theme];
      if (isFiniteNumber(gpFloor) && gpFloor > best) {
        best = Math.floor(gpFloor);
      }
    }
    if (visitedByTheme[theme] !== best) {
      visitedByTheme[theme] = best;
      migrated = true;
    }
  }
  for (const run of activeRuns) {
    const rf = Math.max(0, Math.floor(run.floor));
    if (rf > (visitedByTheme[run.theme] ?? 0)) {
      visitedByTheme[run.theme] = rf;
      migrated = true;
    }
    const prevRunFloor = activeFloorByDungeon.get(run.dungeonId) ?? 0;
    if (rf > prevRunFloor) {
      activeFloorByDungeon.set(run.dungeonId, rf);
    }
  }
  world.highestVisitedFloorByTheme = visitedByTheme;
  for (const d of world.dungeons ?? []) {
    if (!d.isInfinitePortal || !d.theme) continue;
    const prev = Math.max(0, Math.floor(d.deepestReachedFloor ?? 0));
    const best = Math.max(
      prev,
      visitedByTheme[d.theme] ?? 0,
      activeFloorByDungeon.get(d.id) ?? 0
    );
    if (best > 0 && d.deepestReachedFloor !== best) {
      d.deepestReachedFloor = best;
      migrated = true;
    }
  }

  // v0.41.1: Alinha contratos antigos de Nêmesis ao nemesis.rank preservando grupos que já aceitaram a missão
  if (syncNemesisQuestRanks(world)) {
    migrated = true;
  }

  return { world, migrated, legacyShiftX: shiftX, legacyShiftY: shiftY };
}

const MAX_SAVE_RAW_BYTES = 12 * 1024 * 1024;

export function parseWorldSaveJson(rawJson: string): ParseWorldSaveResult {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return { ok: false, error: 'O arquivo está vazio.' };
  }
  if (rawJson.length * 2 > MAX_SAVE_RAW_BYTES) {
    return { ok: false, error: 'O arquivo de save excede o tamanho máximo suportado (12 MB).' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'O arquivo não é um JSON válido.' };
  }

  if (!isRecord(parsed)) {
    return { ok: false, error: 'Estrutura de save inválida.' };
  }

  // Suporta envelope { saveVersion, world, camera } ou um snapshot direto de WorldState
  const hasWrapper = 'world' in parsed;
  const rawVersion = parsed.saveVersion;
  let migrated = !hasWrapper;

  if (rawVersion !== undefined) {
    if (!isFiniteNumber(rawVersion) || rawVersion < 1) {
      return { ok: false, error: 'Versão de save inválida.' };
    }
    if (rawVersion > SAVE_VERSION) {
      return {
        ok: false,
        error: `Save de versão mais nova (v${rawVersion}) não suportada por esta versão.`,
      };
    }
    if (rawVersion < SAVE_VERSION) {
      migrated = true;
    }
  }

  const rawWorld = hasWrapper ? parsed.world : parsed;
  let validated: ReturnType<typeof validateAndMigrateWorld> = null;
  try {
    validated = validateAndMigrateWorld(rawWorld);
  } catch {
    return {
      ok: false,
      error: 'O arquivo de save está corrompido ou incompatível.',
    };
  }
  if (!validated) {
    return {
      ok: false,
      error: 'O arquivo não contém um mundo válido de ProjetoGod.',
    };
  }

  const camera =
    hasWrapper && isRecord(parsed.camera)
      ? sanitizeCameraSnapshot(parsed.camera as Partial<SavedCameraSnapshot>)
      : undefined;

  if (camera && validated.legacyShiftX > 0) {
    camera.x += validated.legacyShiftX;
    camera.y += validated.legacyShiftY;
  }

  const savedAt =
    hasWrapper && typeof parsed.savedAt === 'string' && parsed.savedAt
      ? parsed.savedAt
      : new Date().toISOString();

  return {
    ok: true,
    migrated: migrated || validated.migrated,
    envelope: {
      saveVersion: SAVE_VERSION,
      savedAt,
      ...(camera ? { camera } : {}),
      world: validated.world,
    },
  };
}

export function saveWorldToLocalStorage(
  world: WorldState,
  camera?: Partial<SavedCameraSnapshot> | null,
  storage: StorageLike | null = getDefaultStorage()
): SaveWriteResult {
  if (!storage) {
    return {
      ok: false,
      savedAt: '',
      bytes: 0,
      error: 'Armazenamento local indisponível neste navegador.',
    };
  }

  try {
    const { json, savedAt, bytes } = serializeWorldSave(world, camera);
    storage.setItem(AUTOSAVE_STORAGE_KEY, json);
    return { ok: true, savedAt, bytes, json };
  } catch (err) {
    const isQuota =
      err instanceof Error &&
      (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED');
    if (isQuota) {
      try {
        const savedAt = new Date().toISOString();
        const compact = JSON.stringify(buildWorldSaveEnvelope(world, camera, savedAt, true));
        storage.setItem(AUTOSAVE_STORAGE_KEY, compact);
        return { ok: true, savedAt, bytes: compact.length * 2, json: compact };
      } catch {
        return {
          ok: false,
          savedAt: '',
          bytes: 0,
          error: 'Espaço local insuficiente para gravar o auto-save.',
        };
      }
    }
    return {
      ok: false,
      savedAt: '',
      bytes: 0,
      error: 'Não foi possível gravar o auto-save local.',
    };
  }
}

export function loadWorldFromLocalStorage(
  storage: StorageLike | null = getDefaultStorage()
): ParseWorldSaveResult | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(AUTOSAVE_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  return parseWorldSaveJson(raw);
}

export function clearAutoSave(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(AUTOSAVE_STORAGE_KEY);
  } catch {
    // Falha silenciosa em modo privado restritivo
  }
}
