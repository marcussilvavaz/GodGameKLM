import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import type {
  Agent,
  AdventurerParty,
  CameraState,
  ChronicleChapter,
  Clan,
  DayPhase,
  DivineWeatherState,
  DungeonSite,
  GoblinCamp,
  GuildQuest,
  MacroDirectorState,
  MapSizePreset,
  MerchantCaravanState,
  Monster,
  NaturalWeatherState,
  PrayerRequest,
  PrayerShortcutId,
  Season,
  SelectionTarget,
  SimulationSpeed,
  StartingMode,
  StorytellerId,
  Structure,
  Village,
  WorldEvent,
  WorldRulesConfig,
  WorldRulesPresetId,
  WorldState,
} from './types/world';
import { getChunkBiomeAt } from './simulation/mapGenerator';
import { getVillageLivingProphet } from './simulation/lostGod';
import {
  createWorldState,
  pushWorldEvent,
  setSimulationSpeed,
  stepWorld,
} from './simulation/engine';
import {
  castMapControlledStorm,
  castMapEarthBounty,
  castMapFertileRain,
  canTriggerContinuousSummon,
  DIVINE_COOLDOWN_MS,
  resolveContinuousSummonOutcome,
  summonDivineCreature,
  summonDivineWeather,
  type MapPowerId,
  type SummonCreatureId,
  type SummonWeatherId,
  type WhisperPowerId,
} from './simulation/divinePowers';
import {
  clampCamera,
  createInitialCamera,
  createWorldRenderer,
  DEFAULT_DESKTOP_ZOOM,
  DEFAULT_MOBILE_ZOOM,
  FOLLOW_CLOSEUP_ZOOM,
  isSoftwareRenderer,
  MAX_ZOOM,
  MIN_ZOOM,
  pickEntityAtWorldPos,
  renderWorld,
  resetRendererForWorldChange,
  screenToWorld,
  updateCameraSmoothing,
} from './render/canvasRenderer';
import { preloadOptionalSprites } from './render/spriteAssets';
import { SoundEngine, type AudioWeatherKind } from './audio/soundEngine';
import {
  AUTOSAVE_INTERVAL_MS,
  buildExportFilename,
  buildWorldSaveEnvelope,
  clearAutoSave,
  loadWorldFromLocalStorage,
  parseWorldSaveJson,
  saveWorldToLocalStorage,
  serializeWorldSave,
  type SavedCameraSnapshot,
} from './storage/saveManager';
import {
  clearAutoSaveFromIndexedDB,
  clearIdbPointer,
  createSaveEpochGuard,
  hasIdbPointer,
  IDB_MIRROR_THRESHOLD_BYTES,
  readAutoSaveFromIndexedDB,
  setIdbPointer,
  writeAutoSaveToIndexedDB,
} from './storage/indexedDbSave';
import { usePWAInstall } from './hooks/usePWAInstall';
import { getClanById } from './simulation/clans';
import {
  dismissProtagonistMemorial,
  getUnreadAlertsForAgent,
  getVisibleProtagonists,
  isAgentInDanger,
  isWorldEventHiddenNemesis,
  markProtagonistAlertsRead,
  MAX_PROTAGONISTS,
  resolveSelectableProtagonist,
  toggleProtagonist,
} from './simulation/protagonists';
import { TopBar } from './ui/TopBar';
import {
  ProtagonistsBar,
  type ActiveDungeonRunSummary,
  type ProtagonistSummary,
} from './ui/ProtagonistsBar';
import { DivineToolbar } from './ui/DivineToolbar';
import {
  InspectorPanel,
  type AgentClanSnapshot,
  type AgentRelationsSnapshot,
  type LostGodStatueInspectorData,
  type RelatedAgentLink,
  type RequestedInspectorTab,
} from './ui/InspectorPanel';
import { FollowLifeBar } from './ui/FollowLifeBar';
import { WhisperComposerModal } from './ui/WhisperComposerModal';
import { WorldLog } from './ui/WorldLog';
import { WorldMenuModal } from './ui/WorldMenuModal';
import { ChronicleBookModal } from './ui/ChronicleBookModal';
import { DungeonWatchModal } from './ui/DungeonWatchModal';
import { PrayerModal } from './ui/PrayerModal';
import { WordOfGodModal } from './ui/WordOfGodModal';
import { GeopoliticsModal } from './ui/GeopoliticsModal';
import { RivalsModal } from './ui/RivalsModal';
import {
  getRivalsSnapshot,
  resolveInspectableAgentSelection,
} from './simulation/nemesis';
import { ClanSheet } from './ui/ClanSheet';
import { applyPrayerReply } from './simulation/prayers';
import { requestPrayerReplyAsync } from './services/prayerService';
import {
  executeWordOfGodPlan,
  type WordOfGodExecutionResult,
} from './simulation/wordOfGod';
import {
  createWordOfGodRequestId,
  translateWordOfGodAsync,
} from './services/wordOfGodService';
import {
  resolveWatchedDungeonRun,
  type DungeonDivinePowerResult,
} from './simulation/dungeons';
import {
  applyMacroDirective,
  clearMacroDirectiveBackoffForManualRetry,
  getChronicleBackoffUntilMs,
  requestChronicleRefinementAsync,
  requestMacroDirectiveAsync,
  resetMacroDirectorState,
  shouldWakeMacroDirector,
  wasLastChronicleFailureTransient,
} from './services/macroDirector';
import {
  applyProtagonistDiaryRefinement,
  findNextProtagonistDiaryCandidate,
  requestAiChatterBatchAsync,
  requestProtagonistDiaryRefinementAsync,
  resetChatterServiceState,
  shouldRequestAiChatter,
} from './services/chatterService';
import { computeLiveThought } from './simulation/dialogue';
import {
  canSwitchFollowTarget,
  evaluateFollowTargetStatus,
  isEligibleFollowTarget,
  pickNextFollowTarget,
  resolveSelectableAgentById,
  type FollowTarget,
} from './simulation/followLife';
import {
  executeUniversalWhisper,
  getWhisperTargetCategory,
  LIGHT_WHISPER_COOLDOWN_REAL_MS,
  revalidateWhisperTarget,
  type UniversalWhisperAction,
} from './simulation/whisperUniversal';
import {
  cancelPendingWhisperInterpretation,
  runGuardedFreeTextWhisper,
} from './services/whisperService';
import { STORYTELLER_PROFILES } from './simulation/storytellers';
import {
  applyWorldRulesPreset,
  getWorldRules,
  resetWorldRulesSection,
  setWorldRules,
  type WorldRulesCategoryId,
} from './simulation/worldRules';
import { enforceAgentEquipmentProficiency } from './simulation/combat';

const MAX_SAVE_IMPORT_BYTES = 8 * 1024 * 1024;

export interface VillageSummary {
  id: string;
  name: string;
  population: number;
}

interface HudSnapshot {
  valleyName: string;
  seedCode: string;
  eraLabel: string;
  year: number;
  season: Season;
  dayOfSeason: number;
  dayPhase: DayPhase;
  population: number;
  food: number;
  wood: number;
  coins: number;
  houseCount: number;
  focusedVillageId: string | null;
  focusedVillageName: string | null;
  villages: VillageSummary[];
  speed: SimulationSpeed;
  divineWeather: DivineWeatherState | null;
  naturalWeather: NaturalWeatherState | null;
  divineFaith: number;
  freeFaithMode: boolean;
  events: WorldEvent[];
  protagonists: ProtagonistSummary[];
  activeDungeonRuns: ActiveDungeonRunSummary[];
  selectedAgent: Agent | null;
  selectedAgentRelations: AgentRelationsSnapshot | null;
  selectedAgentClan: AgentClanSnapshot | null;
  selectedStructure: Structure | null;
  selectedMonster: Monster | null;
  selectedDungeon: DungeonSite | null;
  selectedCaravan: MerchantCaravanState | null;
  selectedLostGodStatue: LostGodStatueInspectorData | null;
  selectedDungeonGuardiansAlive: number;
  selectedDungeonBiomeName: string | null;
  selectedGoblinCamp: GoblinCamp | null;
  selectedGoblinCampBiomeName: string | null;
  selectedGoblinCampMembers: Agent[];
  isGoblinRaidActive: boolean;
  selectedVillage: Village | null;
  selectedResidents: Agent[];
  selectedMerchant: Agent | null;
  selectedGuildQuests: GuildQuest[];
  selectedGuildParties: AdventurerParty[];
  selectedCaptiveAgent: Agent | null;
  storytellerId: StorytellerId;
  worldRules: WorldRulesConfig;
  aiChronicleEnabled: boolean;
  macroDirectorEnabled: boolean;
  macroDirector: MacroDirectorState | null;
  chronicles: ChronicleChapter[];
  liveMilestones: WorldEvent[];
  pendingPrayers: PrayerRequest[];
  canSwitchFollowLife: boolean;
}

function resolveAgentRelations(world: WorldState, agent: Agent): AgentRelationsSnapshot {
  const byId = new Map(world.agents.map((a) => [a.id, a]));
  const toLink = (id: string, detail?: string): RelatedAgentLink | null => {
    const found = byId.get(id);
    if (!found) return null;
    return { id: found.id, name: found.name, alive: found.alive, detail };
  };

  const parents: RelatedAgentLink[] = [];
  if (agent.parents) {
    for (const pid of agent.parents) {
      const link = toLink(pid);
      if (link) parents.push(link);
    }
  }

  const partner = agent.partnerId ? toLink(agent.partnerId) : null;

  const children: RelatedAgentLink[] = [];
  for (const cid of agent.childrenIds) {
    const link = toLink(cid);
    if (link) children.push(link);
  }

  const kinIds = new Set<string>([
    ...(agent.parents ?? []),
    ...(agent.partnerId ? [agent.partnerId] : []),
    ...agent.childrenIds,
  ]);

  let bestFriend: RelatedAgentLink | null = null;
  let bestFriendAff = 24;
  let rival: RelatedAgentLink | null = null;
  let worstRivalAff = -18;

  for (const rel of Object.values(agent.relationships)) {
    if (kinIds.has(rel.targetId)) continue;
    const found = byId.get(rel.targetId);
    if (!found) continue;
    if (rel.affinity > bestFriendAff) {
      bestFriendAff = rel.affinity;
      bestFriend = { id: found.id, name: found.name, alive: found.alive };
    }
    if (rel.affinity < worstRivalAff) {
      worstRivalAff = rel.affinity;
      rival = { id: found.id, name: found.name, alive: found.alive };
    }
  }

  const knownLinks = Object.values(agent.relationships)
    .map((rel) => {
      const found = byId.get(rel.targetId);
      if (!found) return null;
      return {
        id: found.id,
        name: found.name,
        alive: found.alive,
        affinity: Math.round(rel.affinity * 10) / 10,
        relation: rel.relation,
        ...(rel.lastFriction ? { lastFriction: rel.lastFriction } : {}),
        isKin: kinIds.has(rel.targetId),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => {
      const score = (entry: typeof a) => {
        if (entry.id === agent.partnerId) return 10_000;
        let s = 0;
        if (entry.isKin) s += 2_000;
        if (entry.relation === 'rival') s += 1_200;
        if (entry.lastFriction) s += 600;
        if (entry.alive) s += 150;
        s += Math.abs(entry.affinity) * 5;
        return s;
      };
      return score(b) - score(a);
    })
    .slice(0, 16);

  return { parents, partner, children, bestFriend, rival, knownLinks };
}

function resolveAgentClan(world: WorldState, agent: Agent): AgentClanSnapshot | null {
  const clan = getClanById(world, agent.clanId);
  if (!clan) return null;

  const isLeader = clan.leaderId === agent.id;
  const isFounder = clan.founderId === agent.id;
  const roleLabel: AgentClanSnapshot['roleLabel'] =
    isFounder && isLeader
      ? 'Fundador & Líder'
      : isLeader
        ? 'Líder'
        : isFounder
          ? 'Fundador'
          : 'Membro';

  const originClan = clan.originClanId ? getClanById(world, clan.originClanId) : null;

  const members: RelatedAgentLink[] = world.agents
    .filter((a) => a.alive && a.clanId === clan.id && a.id !== agent.id)
    .sort((a, b) => (a.id === clan.leaderId ? -1 : b.id === clan.leaderId ? 1 : b.age - a.age))
    .map((m) => ({
      id: m.id,
      name: m.name,
      alive: m.alive,
      detail: m.id === clan.leaderId ? 'Líder' : undefined,
    }));

  return {
    clan: { ...clan, crest: { ...clan.crest } },
    roleLabel,
    originClanName: originClan?.name ?? null,
    members,
  };
}

function buildHudSnapshot(
  world: WorldState,
  selection: SelectionTarget,
  focusedVillageId: string | null = null
): HudSnapshot {
  const focusedVillage =
    (focusedVillageId ? world.villages.find((v) => v.id === focusedVillageId) : null) ??
    world.villages[0] ??
    null;
  const aliveAgents = world.agents.filter((a) => a.alive);
  const aliveHumans = aliveAgents.filter((a) => a.species === 'human');
  const villages: VillageSummary[] = world.villages.map((v) => ({
    id: v.id,
    name: v.name,
    population: aliveHumans.filter((a) => a.villageId === v.id).length,
  }));
  const focusedHumans =
    focusedVillage && world.villages.length > 1
      ? aliveHumans.filter((a) => a.villageId === focusedVillage.id)
      : aliveHumans;
  const focusedStallCoins = world.structures
    .filter(
      (s) =>
        s.kind === 'market_stall' &&
        s.complete &&
        (!focusedVillage || s.villageId === focusedVillage.id)
    )
    .reduce((sum, s) => sum + (s.stallCoins ?? 0), 0);
  const focusedCoins =
    focusedHumans.reduce((sum, a) => sum + (a.coins ?? 0), 0) + focusedStallCoins;
  const houseCount = world.structures.filter(
    (s) => s.kind === 'house' && (!focusedVillage || s.villageId === focusedVillage.id)
  ).length;

  let selectedAgent: Agent | null = null;
  let selectedAgentRelations: AgentRelationsSnapshot | null = null;
  let selectedAgentClan: AgentClanSnapshot | null = null;
  let selectedStructure: Structure | null = null;
  let selectedMonster: Monster | null = null;
  let selectedDungeon: DungeonSite | null = null;
  let selectedCaravan: MerchantCaravanState | null = null;
  let selectedLostGodStatue: LostGodStatueInspectorData | null = null;
  let selectedDungeonGuardiansAlive = 0;
  let selectedDungeonBiomeName: string | null = null;
  let selectedGoblinCamp: GoblinCamp | null = null;
  let selectedGoblinCampBiomeName: string | null = null;
  let selectedGoblinCampMembers: Agent[] = [];
  let selectedResidents: Agent[] = [];
  let selectedMerchant: Agent | null = null;
  let selectedGuildQuests: GuildQuest[] = [];
  let selectedGuildParties: AdventurerParty[] = [];
  let selectedCaptiveAgent: Agent | null = null;

  if (selection?.type === 'agent') {
    const found = resolveInspectableAgentSelection(world, selection.id);
    if (found) {
      selectedAgent = {
        ...found,
        thought: computeLiveThought(found, world),
        stats: { ...found.stats },
        needs: { ...found.needs },
        appearance: { ...found.appearance },
        equipment: found.equipment
          ? {
              ...found.equipment,
              specialItem: found.equipment.specialItem
                ? { ...found.equipment.specialItem }
                : null,
            }
          : undefined,
        traits: [...found.traits],
        innateTraits: [...found.innateTraits],
        acquiredTraits: [...found.acquiredTraits],
        diary: found.diary.slice(0, 30),
      };
      selectedAgentRelations = resolveAgentRelations(world, found);
      selectedAgentClan = resolveAgentClan(world, found);
      if (found.species === 'goblin' && found.goblinCampId) {
        const camp = (world.goblinCamps ?? []).find((c) => c.id === found.goblinCampId) ?? null;
        if (camp) {
          selectedGoblinCamp = { ...camp };
          selectedGoblinCampBiomeName =
            getChunkBiomeAt(camp.centerX, camp.centerY, world.map)?.name ?? 'Terras Selvagens';
        }
      }
    }
  } else if (selection?.type === 'structure') {
    const found = world.structures.find((s) => s.id === selection.id);
    if (found) {
      selectedStructure = {
        ...found,
        stallSpecialItem: found.stallSpecialItem ? { ...found.stallSpecialItem } : null,
        guildVault: found.guildVault ? [...found.guildVault] : undefined,
      };
      if (found.kind === 'house' || found.kind === 'goblin_tent') {
        selectedResidents = aliveAgents
          .filter((a) => a.homeId === found.id)
          .map((a) => ({ ...a }));
      } else if (found.kind === 'market_stall') {
        const activeMerchant = aliveHumans.find(
          (a) => a.villageId === found.villageId && a.profession === 'Mercador'
        );
        selectedMerchant = activeMerchant ? { ...activeMerchant } : null;
      } else if (found.kind === 'adventurer_guild') {
        selectedGuildQuests = (world.guildQuests ?? []).map((q) => ({ ...q }));
        selectedGuildParties = (world.adventurerParties ?? []).map((p) => ({
          ...p,
          memberIds: [...p.memberIds],
        }));
        selectedResidents = aliveHumans
          .filter((a) => a.guildMember)
          .map((a) => ({ ...a }));
      } else if (found.kind === 'goblin_cage' && found.captiveAgentId) {
        const cap = world.agents.find((a) => a.id === found.captiveAgentId && a.alive) ?? null;
        selectedCaptiveAgent = cap ? { ...cap } : null;
      }
      if (
        found.kind === 'goblin_tent' ||
        found.kind === 'goblin_banner' ||
        found.kind === 'goblin_totem' ||
        found.kind === 'goblin_cage'
      ) {
        const camp =
          (world.goblinCamps ?? []).find(
            (c) => c.id === found.villageId || c.bannerId === found.id
          ) ?? null;
        if (camp) {
          selectedGoblinCamp = { ...camp };
          selectedGoblinCampBiomeName =
            getChunkBiomeAt(camp.centerX, camp.centerY, world.map)?.name ?? 'Terras Selvagens';
          selectedGoblinCampMembers = aliveAgents
            .filter((a) => a.species === 'goblin' && a.goblinCampId === camp.id)
            .map((a) => ({ ...a }));
        }
      }
    }
  } else if (selection?.type === 'monster') {
    const found = (world.monsters ?? []).find(
      (m) => m.id === selection.id && m.state !== 'dead' && m.hp > 0
    );
    if (found) {
      selectedMonster = { ...found, stats: { ...found.stats } };
    }
  } else if (selection?.type === 'dungeon') {
    const found = (world.dungeons ?? []).find((d) => d.id === selection.id);
    if (found) {
      selectedDungeon = {
        ...found,
        chest: {
          ...found.chest,
          specialItem: found.chest.specialItem ? { ...found.chest.specialItem } : null,
        },
      };
      selectedDungeonGuardiansAlive = (world.monsters ?? []).filter(
        (m) => m.dungeonId === found.id && m.state !== 'dead' && m.hp > 0
      ).length;
      selectedDungeonBiomeName =
        getChunkBiomeAt(found.x, found.y, world.map)?.name ?? 'Terras Selvagens';
    }
  } else if (selection?.type === 'caravan') {
    const found = world.merchantCaravan;
    if (found && found.id === selection.id) {
      selectedCaravan = {
        ...found,
        materialsOffer: { ...found.materialsOffer },
        craftedStock: found.craftedStock.map((item) => ({ ...item })),
        fogMapOffer: found.fogMapOffer,
        specialItem: found.specialItem ? { ...found.specialItem } : null,
      };
    }
  } else if (selection?.type === 'lost_god_statue') {
    const found = (world.lostGodStatues ?? []).find((s) => s.id === selection.id);
    if (found) {
      const discoveredVillages = found.discoveredByVillageIds.map((villageId) => {
        const v = world.villages.find((vil) => vil.id === villageId);
        const livingProphet = getVillageLivingProphet(world, villageId);
        const matchingProphet =
          livingProphet && livingProphet.prophet?.aspect === found.aspect ? livingProphet : null;
        const silentUntilDay = found.silentUntilDayByVillage?.[villageId] ?? -1;
        const silenceDaysRemaining =
          silentUntilDay > world.time.totalDays ? silentUntilDay - world.time.totalDays : 0;
        return {
          villageId,
          villageName: v?.name ?? 'Vila',
          prophetId: matchingProphet?.id ?? null,
          prophetName: matchingProphet?.name ?? null,
          silenceDaysRemaining,
        };
      });
      selectedLostGodStatue = {
        statue: {
          ...found,
          discoveredByVillageIds: [...found.discoveredByVillageIds],
          silentUntilDayByVillage: found.silentUntilDayByVillage
            ? { ...found.silentUntilDayByVillage }
            : undefined,
        },
        biomeName: getChunkBiomeAt(found.x, found.y, world.map)?.name ?? 'Terras Selvagens',
        discoveredVillages,
      };
    }
  }

  const protagonists: ProtagonistSummary[] = getVisibleProtagonists(world).map((p) => {
    const clan = getClanById(world, p.clanId);
    const unread = getUnreadAlertsForAgent(world, p.id);
    return {
      id: p.id,
      name: p.name,
      alive: p.alive,
      isInsideHouse: p.isInsideHouse,
      isResting: p.action === 'resting',
      health: p.needs.health,
      inDanger: isAgentInDanger(p),
      tunicColor: p.appearance.tunicColor,
      crest: clan ? { ...clan.crest } : null,
      unreadCount: unread.length,
      latestAlertMessage: unread[0]?.message ?? null,
    };
  });

  const activeDungeonRuns: ActiveDungeonRunSummary[] = [];
  const rawDungeonRuns = world.dungeonRuns ?? [];
  if (rawDungeonRuns.length > 0) {
    const agentById = new Map(world.agents.map((a) => [a.id, a]));
    for (let i = 0; i < rawDungeonRuns.length; i++) {
      const r = rawDungeonRuns[i];
      let hasAlive = false;
      let hasDowned = false;
      for (let j = 0; j < r.memberIds.length; j++) {
        const member = agentById.get(r.memberIds[j]);
        if (!member || !member.alive || member.inDungeonId !== r.dungeonId) continue;
        hasAlive = true;
        if (member.unconscious) hasDowned = true;
      }
      if (!hasAlive) continue;
      activeDungeonRuns.push({
        id: r.id,
        dungeonId: r.dungeonId,
        theme: r.theme,
        floor: r.floor,
        roomIndex: r.roomIndex,
        totalRooms: r.totalRooms,
        hasDowned,
      });
    }
  }

  const inspectedVillage =
    (selectedStructure
      ? world.villages.find((v) => v.id === selectedStructure.villageId)
      : null) ??
    (selectedAgent ? world.villages.find((v) => v.id === selectedAgent.villageId) : null) ??
    focusedVillage;

  return {
    valleyName: world.valleyName,
    seedCode: world.seedCode,
    eraLabel: world.eraLabel,
    year: world.time.year,
    season: world.time.season,
    dayOfSeason: world.time.dayOfSeason,
    dayPhase: world.time.dayPhase,
    population: focusedHumans.length,
    food: focusedVillage ? focusedVillage.food : 0,
    wood: focusedVillage ? focusedVillage.wood : 0,
    coins: focusedCoins,
    houseCount,
    focusedVillageId: focusedVillage?.id ?? null,
    focusedVillageName: focusedVillage?.name ?? null,
    villages,
    speed: world.speed,
    divineWeather: world.divineWeather ? { ...world.divineWeather } : null,
    naturalWeather: world.naturalWeather ? { ...world.naturalWeather } : null,
    divineFaith: world.divineFaith ?? 100,
    freeFaithMode: world.freeFaithMode ?? false,
    events: world.events.slice(0, 10),
    protagonists,
    activeDungeonRuns,
    selectedAgent,
    selectedAgentRelations,
    selectedAgentClan,
    selectedStructure,
    selectedMonster,
    selectedDungeon,
    selectedCaravan,
    selectedLostGodStatue,
    selectedDungeonGuardiansAlive,
    selectedDungeonBiomeName,
    selectedGoblinCamp,
    selectedGoblinCampBiomeName,
    selectedGoblinCampMembers,
    isGoblinRaidActive: Boolean(world.activeGoblinRaid),
    selectedVillage: inspectedVillage
      ? {
          ...inspectedVillage,
          council: inspectedVillage.council ? { ...inspectedVillage.council } : undefined,
        }
      : null,
    selectedResidents,
    selectedMerchant,
    selectedGuildQuests,
    selectedGuildParties,
    selectedCaptiveAgent,
    storytellerId: world.storytellerId ?? 'classic',
    worldRules: getWorldRules(world),
    aiChronicleEnabled: Boolean(world.macroDirector?.aiChronicleEnabled),
    macroDirectorEnabled: Boolean(world.macroDirector?.enabled ?? true),
    macroDirector: world.macroDirector
      ? {
          ...world.macroDirector,
          activeDirective: world.macroDirector.activeDirective
            ? { ...world.macroDirector.activeDirective }
            : null,
        }
      : null,
    chronicles: [...(world.chronicles ?? [])],
    liveMilestones: world.events.filter((e) => e.isMilestone),
    pendingPrayers: (world.pendingPrayers ?? []).map((p) => ({ ...p })),
    canSwitchFollowLife: canSwitchFollowTarget(
      world,
      selectedAgent
        ? { type: 'agent', id: selectedAgent.id }
        : selectedMonster
          ? { type: 'monster', id: selectedMonster.id }
          : null
    ),
  };
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const worldRef = useRef<WorldState | null>(null);
  const cameraRef = useRef<CameraState | null>(null);
  const initialBootSavedAtRef = useRef<string | null>(null);

  const bootIdbCanceledRef = useRef(false);
  const idbSaveEpochRef = useRef(createSaveEpochGuard());
  const bootIdbAttemptedRef = useRef(false);

  if (!worldRef.current) {
    let restored: ReturnType<typeof loadWorldFromLocalStorage> = null;
    if (!hasIdbPointer()) {
      try {
        restored = loadWorldFromLocalStorage();
      } catch {
        restored = null;
      }
    }
    if (restored && restored.ok) {
      worldRef.current = restored.envelope.world;
      initialBootSavedAtRef.current = restored.envelope.savedAt;
      const w = restored.envelope.world;
      const initialW = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const initialH = typeof window !== 'undefined' ? window.innerHeight : 800;
      const savedCam = restored.envelope.camera;
      if (savedCam) {
        const cam: CameraState = {
          x: savedCam.x,
          y: savedCam.y,
          zoom: savedCam.zoom,
          targetX: savedCam.x,
          targetY: savedCam.y,
          targetZoom: savedCam.zoom,
        };
        clampCamera(cam, w.map.width, w.map.height, initialW, initialH);
        cam.x = cam.targetX;
        cam.y = cam.targetY;
        cam.zoom = cam.targetZoom;
        cameraRef.current = cam;
      }
    } else {
      worldRef.current = createWorldState();
      initialBootSavedAtRef.current = null;
    }
  }

  if (!cameraRef.current) {
    const v = worldRef.current.villages[0];
    const initialW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const camX = v ? v.centerX : worldRef.current.map.width * 0.5;
    const camY = v ? v.centerY : worldRef.current.map.height * 0.5;
    cameraRef.current = createInitialCamera(camX, camY, initialW);
  }

  const rendererRef = useRef(createWorldRenderer());
  const soundEngineRef = useRef<SoundEngine | null>(null);
  const selectionRef = useRef<SelectionTarget>(null);
  const followingRef = useRef(false);
  const keysRef = useRef<Set<string>>(new Set());
  const viewportRef = useRef({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  });

  // Suporte multi-touch: arrastar 1 dedo (pan) + pinça 2 dedos (pinch-to-zoom)
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef({
    primaryId: -1,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    moved: false,
    wasPinching: false,
    pinchStartDist: 0,
    pinchStartZoom: 1,
    lastMidX: 0,
    lastMidY: 0,
  });

  const [isFollowing, setIsFollowing] = useState(false);
  const [followLifeMode, setFollowLifeMode] = useState(false);
  const followLifeModeRef = useRef(false);
  const [followLifeNotice, setFollowLifeNotice] = useState<{
    message: string;
    dungeonRunId?: string | null;
  } | null>(null);
  const followLifeNoticeTimerRef = useRef<number | null>(null);
  const [muted, setMuted] = useState(false);
  const [protagonistLimitNotice, setProtagonistLimitNotice] = useState<string | null>(null);
  const [requestedTab, setRequestedTab] = useState<RequestedInspectorTab | null>(null);
  const [activeMapPower, setActiveMapPower] = useState<MapPowerId | null>(null);
  const activeMapPowerRef = useRef<MapPowerId | null>(null);
  const [activeSummonCreature, setActiveSummonCreature] = useState<SummonCreatureId | null>(null);
  const activeSummonCreatureRef = useRef<SummonCreatureId | null>(null);
  const summonCooldownUntilRef = useRef<number>(0);
  const [freeFaithMode, setFreeFaithMode] = useState<boolean>(
    () => worldRef.current?.freeFaithMode ?? false
  );
  const [divineCooldownActive, setDivineCooldownActive] = useState(false);
  const [divineNotice, setDivineNotice] = useState<string | null>(null);
  const [divineEyeActive, setDivineEyeActive] = useState<boolean>(
    () => worldRef.current?.divineEyeActive ?? false
  );
  const [showActionBubbles, setShowActionBubbles] = useState<boolean>(
    () => worldRef.current?.showActionBubbles ?? true
  );
  const [showOrganicTrails, setShowOrganicTrails] = useState<boolean>(
    () => worldRef.current?.showOrganicTrails ?? true
  );
  const [urgentAlert, setUrgentAlert] = useState<WorldEvent | null>(null);
  const urgentAlertTimerRef = useRef<number | null>(null);
  const [whisperNotice, setWhisperNotice] = useState<string | null>(null);
  const [whisperComposerOpen, setWhisperComposerOpen] = useState(false);
  const [whisperAiInFlight, setWhisperAiInFlight] = useState(false);
  const [lightWhisperCooldownActive, setLightWhisperCooldownActive] = useState(false);
  const lastLightWhisperRealMsRef = useRef<number>(0);
  const lightWhisperTimerRef = useRef<number | null>(null);
  const divineCooldownTimerRef = useRef<number | null>(null);
  const divineNoticeTimerRef = useRef<number | null>(null);
  const whisperNoticeTimerRef = useRef<number | null>(null);
  const whisperRequestSeqRef = useRef<number>(0);
  const whisperActiveRequestSeqRef = useRef<number | null>(null);
  const whisperAbortControllerRef = useRef<AbortController | null>(null);
  const lastSavedElapsedRef = useRef<number>(worldRef.current?.elapsedRealSeconds ?? 0);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(
    () => initialBootSavedAtRef.current
  );
  const [worldMenuOpen, setWorldMenuOpen] = useState(false);
  const worldMenuOpenRef = useRef(false);
  const [chronicleBookOpen, setChronicleBookOpen] = useState(false);
  const chronicleBookOpenRef = useRef(false);
  const [watchedDungeonRunId, setWatchedDungeonRunId] = useState<string | null>(null);
  const watchedDungeonRunIdRef = useRef<string | null>(null);
  const [prayerModalOpen, setPrayerModalOpen] = useState(false);
  const prayerModalOpenRef = useRef(false);
  const [prayerSubmitting, setPrayerSubmitting] = useState(false);
  const prayerSubmittingRef = useRef(false);
  const [wordOfGodOpen, setWordOfGodOpen] = useState(false);
  const [wordOfGodSubmitting, setWordOfGodSubmitting] = useState(false);
  const [wordOfGodResult, setWordOfGodResult] = useState<WordOfGodExecutionResult | null>(null);
  const [wordOfGodSource, setWordOfGodSource] = useState<'ai' | 'offline' | null>(null);
  const wordOfGodInFlightRef = useRef(false);
  const wordOfGodActiveRequestIdRef = useRef<string | null>(null);
  const wordOfGodAbortControllerRef = useRef<AbortController | null>(null);
  const worldEpochRef = useRef(0);
  const [worldEpoch, setWorldEpoch] = useState(0);
  const worldAbortControllerRef = useRef<AbortController>(new AbortController());
  const campfireCacheRef = useRef<{
    structuresRef: Structure[] | null;
    structuresLen: number;
    campfires: Array<{ x: number; y: number }>;
  }>({ structuresRef: null, structuresLen: -1, campfires: [] });
  const [geopoliticsOpen, setGeopoliticsOpen] = useState(false);
  const [rivalsOpen, setRivalsOpen] = useState(false);
  const [geoClanSheet, setGeoClanSheet] = useState<Clan | null>(null);
  const macroInFlightRef = useRef(false);
  const chatterInFlightRef = useRef(false);
  const chronicleInFlightRef = useRef(false);
  const protagonistDiaryInFlightRef = useRef(false);
  const macroBootReadyAtRef = useRef<number>(Date.now() + 2_500);
  const [isMacroReevaluating, setIsMacroReevaluating] = useState(false);
  const chronicleAttemptedRef = useRef<Set<string>>(new Set());
  const protagonistDiaryAttemptedRef = useRef<Set<string>>(new Set());
  const pwaInstall = usePWAInstall();
  const focusedVillageIdRef = useRef<string | null>(
    worldRef.current?.villages[0]?.id ?? null
  );
  const [hud, setHud] = useState<HudSnapshot>(() =>
    buildHudSnapshot(worldRef.current!, null, worldRef.current?.villages[0]?.id ?? null)
  );
  const activeDungeonIds = useMemo(
    () =>
      hud.activeDungeonRuns.length > 0
        ? new Set(hud.activeDungeonRuns.map((r) => r.dungeonId))
        : undefined,
    [hud.activeDungeonRuns]
  );

  useEffect(() => {
    worldMenuOpenRef.current = worldMenuOpen;
  }, [worldMenuOpen]);

  useEffect(() => {
    chronicleBookOpenRef.current = chronicleBookOpen;
  }, [chronicleBookOpen]);

  useEffect(() => {
    watchedDungeonRunIdRef.current = watchedDungeonRunId;
  }, [watchedDungeonRunId]);

  useEffect(() => {
    prayerModalOpenRef.current = prayerModalOpen;
  }, [prayerModalOpen]);

  const unlockAudio = useCallback(() => {
    soundEngineRef.current?.unlock();
  }, []);

  const syncHudNow = useCallback(() => {
    const world = worldRef.current;
    if (!world) return;
    if (selectionRef.current?.type === 'agent') {
      const selected = resolveInspectableAgentSelection(world, selectionRef.current.id);
      if (!selected) {
        selectionRef.current = null;
        followingRef.current = false;
        setIsFollowing(false);
      } else if (!selected.alive && followingRef.current) {
        followingRef.current = false;
        setIsFollowing(false);
      }
    }

    const latestEvent = world.events[0];
    const latestEventIsHiddenNemesis = isWorldEventHiddenNemesis(world, latestEvent);
    if (
      latestEvent &&
      !latestEventIsHiddenNemesis &&
      latestEvent.type !== 'dungeon' &&
      (latestEvent.type === 'raid' ||
        latestEvent.message.includes('raptad') ||
        latestEvent.message.includes('Invasão') ||
        latestEvent.message.includes('emboscad'))
    ) {
      setUrgentAlert((prev) => {
        if (prev?.id === latestEvent.id) return prev;
        if (urgentAlertTimerRef.current) window.clearTimeout(urgentAlertTimerRef.current);
        urgentAlertTimerRef.current = window.setTimeout(() => setUrgentAlert(null), 9000);
        return latestEvent;
      });
    } else {
      setUrgentAlert((prev) => (prev && isWorldEventHiddenNemesis(world, prev) ? null : prev));
    }

    if (
      !focusedVillageIdRef.current ||
      !world.villages.some((v) => v.id === focusedVillageIdRef.current)
    ) {
      focusedVillageIdRef.current = world.villages[0]?.id ?? null;
    }

    setHud(buildHudSnapshot(world, selectionRef.current, focusedVillageIdRef.current));
  }, []);

  const performAutoSave = useCallback(
    (force = false): { ok: boolean; error?: string } => {
      const world = worldRef.current;
      const cam = cameraRef.current;
      if (!world) return { ok: false, error: 'Mundo indisponível.' };
      if (!force && world.elapsedRealSeconds === lastSavedElapsedRef.current) {
        return { ok: true };
      }
      const epoch = idbSaveEpochRef.current.current();
      const camPayload = cam ? { x: cam.targetX, y: cam.targetY, zoom: cam.targetZoom } : null;
      const res = saveWorldToLocalStorage(world, camPayload);
      if (res.ok) {
        lastSavedElapsedRef.current = world.elapsedRealSeconds;
        setLastSavedAt(res.savedAt);
        if (res.bytes < IDB_MIRROR_THRESHOLD_BYTES) {
          // Trava (b): remove ponteiro IDB sempre que save mais novo couber com folga no localStorage
          clearIdbPointer();
        } else if (idbSaveEpochRef.current.isCurrent(epoch)) {
          const mirrorJson =
            res.json ?? JSON.stringify(buildWorldSaveEnvelope(world, camPayload, res.savedAt));
          void writeAutoSaveToIndexedDB(mirrorJson, res.savedAt, () =>
            idbSaveEpochRef.current.isCurrent(epoch)
          );
        }
      } else {
        // Fallback assíncrono em IndexedDB quando localStorage atingir cota
        const savedAt = new Date().toISOString();
        const compactJson = JSON.stringify(
          buildWorldSaveEnvelope(world, camPayload, savedAt, true)
        );
        void writeAutoSaveToIndexedDB(compactJson, savedAt, () =>
          idbSaveEpochRef.current.isCurrent(epoch)
        ).then((ok) => {
          if (ok && idbSaveEpochRef.current.isCurrent(epoch)) {
            setIdbPointer();
            clearAutoSave();
            lastSavedElapsedRef.current = world.elapsedRealSeconds;
            setLastSavedAt(savedAt);
          }
        });
      }
      return { ok: res.ok, error: res.error };
    },
    []
  );

  const applyLoadedWorld = useCallback(
    (nextWorld: WorldState, savedCamera?: SavedCameraSnapshot) => {
      bootIdbCanceledRef.current = true;
      idbSaveEpochRef.current.invalidate();

      // Incrementa identidade de sessão de mundo e aborta todas as requisições IA em voo
      worldEpochRef.current += 1;
      setWorldEpoch(worldEpochRef.current);
      worldAbortControllerRef.current.abort();
      worldAbortControllerRef.current = new AbortController();
      if (wordOfGodAbortControllerRef.current) {
        wordOfGodAbortControllerRef.current.abort();
        wordOfGodAbortControllerRef.current = null;
      }

      nextWorld.pendingSounds.length = 0;
      nextWorld.pendingVoices.length = 0;
      nextWorld.pendingEffects.length = 0;
      nextWorld.pendingCombatTexts.length = 0;
      worldRef.current = nextWorld;
      campfireCacheRef.current = { structuresRef: null, structuresLen: -1, campfires: [] };
      macroBootReadyAtRef.current = Date.now() + 2_500;
      macroInFlightRef.current = false;
      chatterInFlightRef.current = false;
      chronicleInFlightRef.current = false;
      protagonistDiaryInFlightRef.current = false;
      chronicleAttemptedRef.current.clear();
      protagonistDiaryAttemptedRef.current.clear();
      resetMacroDirectorState();
      resetChatterServiceState();
      setIsMacroReevaluating(false);
      focusedVillageIdRef.current = nextWorld.villages[0]?.id ?? null;

      selectionRef.current = null;
      followingRef.current = false;
      setIsFollowing(false);
      followLifeModeRef.current = false;
      setFollowLifeMode(false);
      setFollowLifeNotice(null);
      setProtagonistLimitNotice(null);
      setRequestedTab(null);
      activeMapPowerRef.current = null;
      setActiveMapPower(null);
      activeSummonCreatureRef.current = null;
      setActiveSummonCreature(null);
      setFreeFaithMode(nextWorld.freeFaithMode ?? false);
      setDivineNotice(null);
      setWhisperNotice(null);
      setWhisperComposerOpen(false);
      whisperActiveRequestSeqRef.current = null;
      if (whisperAbortControllerRef.current) {
        whisperAbortControllerRef.current.abort();
        whisperAbortControllerRef.current = null;
      }
      cancelPendingWhisperInterpretation();
      setWhisperAiInFlight(false);
      setDivineEyeActive(nextWorld.divineEyeActive ?? false);
      setShowActionBubbles(nextWorld.showActionBubbles ?? true);
      setShowOrganicTrails(nextWorld.showOrganicTrails ?? true);
      if (urgentAlertTimerRef.current !== null) {
        window.clearTimeout(urgentAlertTimerRef.current);
        urgentAlertTimerRef.current = null;
      }
      setUrgentAlert(null);
      setWatchedDungeonRunId(null);
      setPrayerModalOpen(false);
      prayerSubmittingRef.current = false;
      setPrayerSubmitting(false);

      // Fecha e limpa todos os modais/estados residuais do mundo anterior
      setWordOfGodOpen(false);
      setWordOfGodSubmitting(false);
      setWordOfGodResult(null);
      setWordOfGodSource(null);
      wordOfGodInFlightRef.current = false;
      wordOfGodActiveRequestIdRef.current = null;
      setGeopoliticsOpen(false);
      setGeoClanSheet(null);
      setWorldMenuOpen(false);
      setChronicleBookOpen(false);

      // Reset unificado do renderer (inclusive quando o save recarregado possui a mesma seed)
      resetRendererForWorldChange(rendererRef.current);

      if (savedCamera) {
        const cam: CameraState = {
          x: savedCamera.x,
          y: savedCamera.y,
          zoom: savedCamera.zoom,
          targetX: savedCamera.x,
          targetY: savedCamera.y,
          targetZoom: savedCamera.zoom,
        };
        clampCamera(
          cam,
          nextWorld.map.width,
          nextWorld.map.height,
          viewportRef.current.width,
          viewportRef.current.height
        );
        cam.x = cam.targetX;
        cam.y = cam.targetY;
        cam.zoom = cam.targetZoom;
        cameraRef.current = cam;
      } else {
        const v = nextWorld.villages[0];
        cameraRef.current = createInitialCamera(
          v ? v.centerX : nextWorld.map.width * 0.5,
          v ? v.centerY : nextWorld.map.height * 0.5,
          viewportRef.current.width
        );
      }

      document.body.dataset.state = nextWorld.speed === 0 ? 'paused' : 'playing';
      syncHudNow();
    },
    [syncHudNow]
  );

  const handleToggleMute = useCallback(() => {
    const engine = soundEngineRef.current;
    if (!engine) return;
    const nextMuted = engine.toggleMute();
    setMuted(nextMuted);
  }, []);

  const handleChangeSpeed = useCallback(
    (nextSpeed: SimulationSpeed) => {
      unlockAudio();
      const world = worldRef.current;
      if (!world) return;
      setSimulationSpeed(world, nextSpeed);
      document.body.dataset.state = nextSpeed === 0 ? 'paused' : 'playing';
      performAutoSave(true);
      syncHudNow();
    },
    [performAutoSave, syncHudNow, unlockAudio]
  );

  const handleNewWorld = useCallback(
    (
      storytellerId: StorytellerId = 'classic',
      mapSize: MapSizePreset = '7x7',
      startingMode: StartingMode = 'single_village'
    ) => {
      unlockAudio();
      const nextSeed = Math.floor(Math.random() * 0xffffffff) >>> 0;
      const nextWorld = createWorldState(nextSeed, undefined, storytellerId, {
        mapSize,
        startingMode,
      });
      bootIdbCanceledRef.current = true;
      const clearEpoch = idbSaveEpochRef.current.invalidate();
      // Trava (a): limpa ponteiro e registro latest no IndexedDB ao gerar novo mundo
      clearIdbPointer();
      setGeopoliticsOpen(false);
      setGeoClanSheet(null);
      chronicleAttemptedRef.current.clear();
      protagonistDiaryAttemptedRef.current.clear();
      applyLoadedWorld(nextWorld);
      void clearAutoSaveFromIndexedDB().finally(() => {
        if (!idbSaveEpochRef.current.isCurrent(clearEpoch)) return;
        performAutoSave(true);
      });
    },
    [applyLoadedWorld, performAutoSave, unlockAudio]
  );

  useEffect(() => {
    if (bootIdbAttemptedRef.current) return;
    bootIdbAttemptedRef.current = true;
    if (!hasIdbPointer() && initialBootSavedAtRef.current) return;
    void readAutoSaveFromIndexedDB().then((record) => {
      if (!record || bootIdbCanceledRef.current) return;
      const parsed = parseWorldSaveJson(record.json);
      if (!parsed.ok || bootIdbCanceledRef.current) return;
      applyLoadedWorld(parsed.envelope.world, parsed.envelope.camera);
      setLastSavedAt(parsed.envelope.savedAt);
      lastSavedElapsedRef.current = parsed.envelope.world.elapsedRealSeconds;
    });
  }, [applyLoadedWorld]);

  const handleChangeStoryteller = useCallback(
    (nextId: StorytellerId) => {
      unlockAudio();
      const world = worldRef.current;
      if (!world || world.storytellerId === nextId) return;
      world.storytellerId = nextId;
      if (nextId === 'chaos') {
        world.globalCrisisCooldownUntilDay = -999;
      }
      const profile = STORYTELLER_PROFILES[nextId];
      pushWorldEvent(
        world,
        'season',
        `O Narrador do vale passou a ser ${profile.name} (${profile.subtitle}).`
      );
      performAutoSave(true);
      syncHudNow();
    },
    [performAutoSave, syncHudNow, unlockAudio]
  );

  const handleUpdateWorldRule = useCallback(
    <K extends keyof WorldRulesConfig>(key: K, value: WorldRulesConfig[K]) => {
      unlockAudio();
      const world = worldRef.current;
      if (!world) return;
      const updated = setWorldRules(world, { [key]: value } as Partial<WorldRulesConfig>);
      if (key === 'strictClassProficiency' && updated.strictClassProficiency) {
        for (const ag of world.agents) {
          if (ag.alive && ag.species === 'human') {
            enforceAgentEquipmentProficiency(ag, { strictClassProficiency: true });
          }
        }
      }
      performAutoSave(true);
      syncHudNow();
    },
    [performAutoSave, syncHudNow, unlockAudio]
  );

  const handleApplyWorldRulesPreset = useCallback(
    (presetId: WorldRulesPresetId) => {
      unlockAudio();
      const world = worldRef.current;
      if (!world) return;
      const updated = applyWorldRulesPreset(world, presetId);
      if (updated.strictClassProficiency) {
        for (const ag of world.agents) {
          if (ag.alive && ag.species === 'human') {
            enforceAgentEquipmentProficiency(ag, { strictClassProficiency: true });
          }
        }
      }
      performAutoSave(true);
      syncHudNow();
    },
    [performAutoSave, syncHudNow, unlockAudio]
  );

  const handleResetWorldRulesSection = useCallback(
    (sectionId: WorldRulesCategoryId) => {
      unlockAudio();
      const world = worldRef.current;
      if (!world) return;
      const updated = resetWorldRulesSection(world, sectionId);
      if (updated.strictClassProficiency) {
        for (const ag of world.agents) {
          if (ag.alive && ag.species === 'human') {
            enforceAgentEquipmentProficiency(ag, { strictClassProficiency: true });
          }
        }
      }
      performAutoSave(true);
      syncHudNow();
    },
    [performAutoSave, syncHudNow, unlockAudio]
  );

  const handleToggleMacroDirector = useCallback(() => {
    unlockAudio();
    const world = worldRef.current;
    if (!world) return;
    if (!world.macroDirector) {
      world.macroDirector = {
        enabled: true,
        lastEvaluatedDay: world.time.totalDays,
        activeDirective: null,
        aiChronicleEnabled: false,
      };
    } else {
      world.macroDirector.enabled = !world.macroDirector.enabled;
    }
    performAutoSave(true);
    syncHudNow();
  }, [performAutoSave, syncHudNow, unlockAudio]);

  const handleToggleAiChronicle = useCallback(() => {
    unlockAudio();
    const world = worldRef.current;
    if (!world) return;
    if (!world.macroDirector) {
      world.macroDirector = {
        enabled: true,
        lastEvaluatedDay: world.time.totalDays,
        activeDirective: null,
        aiChronicleEnabled: true,
      };
    } else {
      world.macroDirector.aiChronicleEnabled = !world.macroDirector.aiChronicleEnabled;
    }
    performAutoSave(true);
    syncHudNow();
  }, [performAutoSave, syncHudNow, unlockAudio]);

  const triggerMacroEvaluation = useCallback(
    (force = false) => {
      const world = worldRef.current;
      if (!world || macroInFlightRef.current) return;
      if (force) {
        clearMacroDirectiveBackoffForManualRetry();
      }
      macroInFlightRef.current = true;
      setIsMacroReevaluating(true);
      const reqEpoch = worldEpochRef.current;
      const targetWorld = world;
      const signal = worldAbortControllerRef.current.signal;
      if (world.macroDirector) {
        world.macroDirector.lastEvaluatedDay = world.time.totalDays;
      }
      void requestMacroDirectiveAsync(world, { signal })
        .then(({ directive, provider, model, status, reason, cooldownUntilMs }) => {
          if (worldEpochRef.current === reqEpoch && worldRef.current === targetWorld) {
            applyMacroDirective(targetWorld, directive, {
              provider,
              model,
              status,
              reason,
              cooldownUntilMs,
            });
            syncHudNow();
          }
        })
        .finally(() => {
          if (worldEpochRef.current === reqEpoch) {
            macroInFlightRef.current = false;
            setIsMacroReevaluating(false);
          }
        });
    },
    [syncHudNow]
  );

  const clearTargetingState = useCallback(() => {
    activeMapPowerRef.current = null;
    setActiveMapPower(null);
    activeSummonCreatureRef.current = null;
    setActiveSummonCreature(null);
  }, []);

  const handleOpenWorldMenu = useCallback(() => {
    unlockAudio();
    clearTargetingState();
    setWorldMenuOpen(true);
  }, [clearTargetingState, unlockAudio]);

  const handleExportJson = useCallback(() => {
    unlockAudio();
    const world = worldRef.current;
    const cam = cameraRef.current;
    if (!world) return;
    const { json } = serializeWorldSave(
      world,
      cam ? { x: cam.targetX, y: cam.targetY, zoom: cam.targetZoom } : null
    );
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = buildExportFilename(world);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [unlockAudio]);

  const handleImportJsonFile = useCallback(
    async (file: File): Promise<{ ok: boolean; message: string }> => {
      unlockAudio();
      if (file.size > MAX_SAVE_IMPORT_BYTES) {
        return {
          ok: false,
          message: 'Arquivo grande demais (limite máximo: 8 MB).',
        };
      }
      try {
        const text = await file.text();
        const parsed = parseWorldSaveJson(text);
        if (!parsed.ok) {
          return { ok: false, message: parsed.error };
        }
        applyLoadedWorld(parsed.envelope.world, parsed.envelope.camera);
        performAutoSave(true);
        return {
          ok: true,
          message: parsed.migrated
            ? `Vale "${parsed.envelope.world.valleyName}" importado e atualizado.`
            : `Vale "${parsed.envelope.world.valleyName}" importado com sucesso.`,
        };
      } catch {
        return { ok: false, message: 'Não foi possível ler o arquivo selecionado.' };
      }
    },
    [applyLoadedWorld, performAutoSave, unlockAudio]
  );

  const handleRecenter = useCallback(() => {
    unlockAudio();
    clearTargetingState();
    const world = worldRef.current;
    const cam = cameraRef.current;
    if (!world || !cam) return;
    followingRef.current = false;
    setIsFollowing(false);
    const v =
      (focusedVillageIdRef.current
        ? world.villages.find((item) => item.id === focusedVillageIdRef.current)
        : null) ?? world.villages[0];
    cam.targetX = v ? v.centerX : world.map.width * 0.5;
    cam.targetY = v ? v.centerY - 6 : world.map.height * 0.5;
    cam.targetZoom =
      viewportRef.current.width < 640 ? DEFAULT_MOBILE_ZOOM : DEFAULT_DESKTOP_ZOOM;
  }, [clearTargetingState, unlockAudio]);

  const handleSelectVillage = useCallback(
    (villageId: string) => {
      unlockAudio();
      clearTargetingState();
      const world = worldRef.current;
      const cam = cameraRef.current;
      if (!world) return;
      const targetVillage = world.villages.find((v) => v.id === villageId);
      if (!targetVillage) return;
      focusedVillageIdRef.current = targetVillage.id;
      followingRef.current = false;
      setIsFollowing(false);
      if (cam) {
        cam.targetX = targetVillage.centerX;
        cam.targetY = targetVillage.centerY - 6;
        cam.targetZoom = Math.max(
          cam.targetZoom,
          viewportRef.current.width < 640 ? DEFAULT_MOBILE_ZOOM : DEFAULT_DESKTOP_ZOOM
        );
      }
      syncHudNow();
    },
    [clearTargetingState, syncHudNow, unlockAudio]
  );

  const showTransientFollowLifeNotice = useCallback(
    (message: string, dungeonRunId?: string | null) => {
      setFollowLifeNotice({ message, dungeonRunId: dungeonRunId ?? null });
      if (followLifeNoticeTimerRef.current !== null) {
        window.clearTimeout(followLifeNoticeTimerRef.current);
      }
      followLifeNoticeTimerRef.current = window.setTimeout(() => {
        setFollowLifeNotice(null);
        followLifeNoticeTimerRef.current = null;
      }, 6000);
    },
    []
  );

  const handleExitFollowLife = useCallback(
    (opts?: { keepFollowing?: boolean; keepSelection?: boolean }) => {
      followLifeModeRef.current = false;
      setFollowLifeMode(false);
      setWhisperComposerOpen(false);
      if (!opts?.keepFollowing) {
        followingRef.current = false;
        setIsFollowing(false);
      }
      if (!opts?.keepSelection) {
        selectionRef.current = null;
      }
      syncHudNow();
    },
    [syncHudNow]
  );

  const handleEnterFollowLife = useCallback(() => {
    unlockAudio();
    clearTargetingState();
    const world = worldRef.current;
    const cam = cameraRef.current;
    const sel = selectionRef.current;
    if (!world || !sel || (sel.type !== 'agent' && sel.type !== 'monster')) return;
    const followTarget: FollowTarget = { type: sel.type, id: sel.id };
    if (!isEligibleFollowTarget(world, followTarget)) return;

    followingRef.current = true;
    setIsFollowing(true);
    followLifeModeRef.current = true;
    setFollowLifeMode(true);
    setFollowLifeNotice(null);
    setProtagonistLimitNotice(null);
    setWhisperNotice(null);
    if (sel.type === 'agent') {
      const target = world.agents.find((a) => a.id === sel.id);
      if (target && world.villages.some((v) => v.id === target.villageId)) {
        focusedVillageIdRef.current = target.villageId;
      }
      if (target && cam) {
        const isMobile = viewportRef.current.width < 640;
        cam.targetX = target.x;
        cam.targetY = target.y - (isMobile ? 2 : 14);
        cam.targetZoom = Math.max(cam.targetZoom, isMobile ? 2.25 : FOLLOW_CLOSEUP_ZOOM);
      }
    } else {
      const monster = (world.monsters ?? []).find((m) => m.id === sel.id);
      if (monster && cam) {
        const isMobile = viewportRef.current.width < 640;
        cam.targetX = monster.x;
        cam.targetY = monster.y - (monster.isBoss ? 34 : 18);
        cam.targetZoom = Math.max(cam.targetZoom, isMobile ? 2.05 : FOLLOW_CLOSEUP_ZOOM);
      }
    }
    syncHudNow();
  }, [clearTargetingState, syncHudNow, unlockAudio]);

  const handleSwitchFollowLifeTarget = useCallback(() => {
    unlockAudio();
    const world = worldRef.current;
    const cam = cameraRef.current;
    if (!world) return;
    const sel = selectionRef.current;
    const currentTarget: FollowTarget | null =
      sel && (sel.type === 'agent' || sel.type === 'monster')
        ? { type: sel.type, id: sel.id }
        : null;
    const next = pickNextFollowTarget(world, currentTarget, 1);
    if (!next) {
      handleExitFollowLife();
      return;
    }
    selectionRef.current = next;
    followingRef.current = true;
    setIsFollowing(true);
    setWhisperNotice(null);
    if (next.type === 'agent') {
      const nextAgent = world.agents.find((a) => a.id === next.id);
      if (nextAgent && world.villages.some((v) => v.id === nextAgent.villageId)) {
        focusedVillageIdRef.current = nextAgent.villageId;
      }
      if (nextAgent && cam) {
        const isMobile = viewportRef.current.width < 640;
        cam.targetX = nextAgent.x;
        cam.targetY = nextAgent.y - (isMobile ? 2 : 14);
        cam.targetZoom = Math.max(cam.targetZoom, isMobile ? 2.25 : FOLLOW_CLOSEUP_ZOOM);
      }
    } else {
      const nextMonster = (world.monsters ?? []).find((m) => m.id === next.id);
      if (nextMonster && cam) {
        const isMobile = viewportRef.current.width < 640;
        cam.targetX = nextMonster.x;
        cam.targetY = nextMonster.y - (nextMonster.isBoss ? 34 : 18);
        cam.targetZoom = Math.max(cam.targetZoom, isMobile ? 2.05 : FOLLOW_CLOSEUP_ZOOM);
      }
    }
    syncHudNow();
  }, [handleExitFollowLife, syncHudNow, unlockAudio]);

  const handleOpenInspectorFromFollowLife = useCallback(() => {
    unlockAudio();
    // Mantém followingRef.current = true (câmera travada no alvo) enquanto a ficha estiver aberta
    followLifeModeRef.current = false;
    setFollowLifeMode(false);
    setWhisperComposerOpen(false);
    setRequestedTab(null);
    syncHudNow();
  }, [syncHudNow, unlockAudio]);

  const handleCycleFollowLifeSpeed = useCallback(() => {
    const world = worldRef.current;
    if (!world) return;
    const nextSpeed: SimulationSpeed =
      world.speed === 0 ? 1 : world.speed === 1 ? 2 : world.speed === 2 ? 0 : 1;
    handleChangeSpeed(nextSpeed);
  }, [handleChangeSpeed]);

  const handleToggleFollow = useCallback(() => {
    unlockAudio();
    const sel = selectionRef.current;
    if (!sel || (sel.type !== 'agent' && sel.type !== 'monster')) return;
    if (followingRef.current) {
      followingRef.current = false;
      setIsFollowing(false);
      followLifeModeRef.current = false;
      setFollowLifeMode(false);
      setWhisperComposerOpen(false);
      syncHudNow();
      return;
    }
    handleEnterFollowLife();
  }, [handleEnterFollowLife, syncHudNow, unlockAudio]);

  const handleFocusStructure = useCallback(
    (x: number, y: number) => {
      unlockAudio();
      const cam = cameraRef.current;
      if (!cam) return;
      followingRef.current = false;
      setIsFollowing(false);
      cam.targetX = x;
      cam.targetY = y;
      cam.targetZoom = Math.max(cam.targetZoom, DEFAULT_DESKTOP_ZOOM);
    },
    [unlockAudio]
  );

  const handleSelectStructureById = useCallback(
    (structureId: string) => {
      unlockAudio();
      clearTargetingState();
      selectionRef.current = { type: 'structure', id: structureId };
      followingRef.current = false;
      setIsFollowing(false);
      setProtagonistLimitNotice(null);
      setRequestedTab(null);
      const structure = worldRef.current?.structures.find((s) => s.id === structureId);
      if (structure && worldRef.current?.villages.some((v) => v.id === structure.villageId)) {
        focusedVillageIdRef.current = structure.villageId;
      }
      if (structure && cameraRef.current) {
        cameraRef.current.targetX = structure.x;
        cameraRef.current.targetY = structure.y - 8;
        cameraRef.current.targetZoom = Math.max(cameraRef.current.targetZoom, DEFAULT_DESKTOP_ZOOM);
      }
      syncHudNow();
    },
    [clearTargetingState, syncHudNow, unlockAudio]
  );

  const handleToggleShowActionBubbles = useCallback(() => {
    unlockAudio();
    const world = worldRef.current;
    if (!world) return;
    const next = !(world.showActionBubbles ?? true);
    world.showActionBubbles = next;
    setShowActionBubbles(next);
    performAutoSave(true);
  }, [performAutoSave, unlockAudio]);

  const handleToggleShowOrganicTrails = useCallback(() => {
    unlockAudio();
    const world = worldRef.current;
    if (!world) return;
    const next = !(world.showOrganicTrails ?? true);
    world.showOrganicTrails = next;
    setShowOrganicTrails(next);
    rendererRef.current.terrainCache.chunks.forEach((tile) => {
      tile.canvas.width = 0;
      tile.canvas.height = 0;
      tile.key = '';
    });
    rendererRef.current.terrainCache.chunks.clear();
    rendererRef.current.terrainCache.key = '';
    performAutoSave(true);
  }, [performAutoSave, unlockAudio]);

  const handleSelectAgentById = useCallback(
    (agentId: string) => {
      unlockAudio();
      clearTargetingState();
      const world = worldRef.current;
      if (!world) return;
      const agent = resolveSelectableAgentById(world, agentId);
      if (!agent) return;
      selectionRef.current = { type: 'agent', id: agent.id };
      followingRef.current = false;
      setIsFollowing(false);
      followLifeModeRef.current = false;
      setFollowLifeMode(false);
      setWhisperComposerOpen(false);
      setProtagonistLimitNotice(null);
      setRequestedTab(null);
      if (world.villages.some((v) => v.id === agent.villageId)) {
        focusedVillageIdRef.current = agent.villageId;
      }
      if (cameraRef.current) {
        cameraRef.current.targetX = agent.x;
        cameraRef.current.targetY = agent.y - 10;
      }
      syncHudNow();
    },
    [clearTargetingState, syncHudNow, unlockAudio]
  );

  const handleWatchDungeonRun = useCallback(
    (runId: string) => {
      unlockAudio();
      clearTargetingState();
      selectionRef.current = null;
      followingRef.current = false;
      setIsFollowing(false);
      followLifeModeRef.current = false;
      setFollowLifeMode(false);
      setFollowLifeNotice(null);
      setProtagonistLimitNotice(null);
      setRequestedTab(null);
      setWatchedDungeonRunId(runId);
      syncHudNow();
    },
    [clearTargetingState, syncHudNow, unlockAudio]
  );

  const handleDungeonPowerCast = useCallback(
    (_result: DungeonDivinePowerResult) => {
      syncHudNow();
    },
    [syncHudNow]
  );

  const handleToggleProtagonist = useCallback(
    (agentId: string) => {
      unlockAudio();
      const world = worldRef.current;
      if (!world) return;
      const result = toggleProtagonist(world, agentId);
      if (result === 'limit_reached') {
        setProtagonistLimitNotice(
          `Limite de ${MAX_PROTAGONISTS} Protagonistas ativos. Remova um ou dispense um memorial para liberar vaga.`
        );
        return;
      }
      setProtagonistLimitNotice(null);
      syncHudNow();
    },
    [syncHudNow, unlockAudio]
  );

  const handleSelectProtagonist = useCallback(
    (agentId: string, openDiary: boolean) => {
      unlockAudio();
      clearTargetingState();
      const world = worldRef.current;
      const cam = cameraRef.current;
      if (!world) return;
      const agent = resolveSelectableProtagonist(world, agentId);
      if (!agent) return;

      selectionRef.current = { type: 'agent', id: agent.id };
      setProtagonistLimitNotice(null);
      setWhisperComposerOpen(false);
      markProtagonistAlertsRead(world, agent.id);
      if (openDiary) {
        setRequestedTab({ agentId: agent.id, tab: 'diario', nonce: Date.now() });
      } else {
        setRequestedTab(null);
      }

      if (cam) {
        const isMobile = viewportRef.current.width < 640;
        const closeupZoom = isMobile ? 2.15 : FOLLOW_CLOSEUP_ZOOM;
        cam.targetX = agent.x;
        cam.targetY = agent.y - 16;
        cam.targetZoom = Math.max(cam.targetZoom, closeupZoom);
      }

      if (agent.alive && !agent.inDungeonId) {
        followingRef.current = true;
        setIsFollowing(true);
        followLifeModeRef.current = !openDiary;
        setFollowLifeMode(!openDiary);
      } else {
        followingRef.current = false;
        setIsFollowing(false);
        followLifeModeRef.current = false;
        setFollowLifeMode(false);
      }

      syncHudNow();
    },
    [clearTargetingState, syncHudNow, unlockAudio]
  );

  const handleDismissMemorial = useCallback(
    (agentId: string) => {
      unlockAudio();
      clearTargetingState();
      const world = worldRef.current;
      if (!world) return;
      dismissProtagonistMemorial(world, agentId);
      setProtagonistLimitNotice(null);
      if (selectionRef.current?.type === 'agent' && selectionRef.current.id === agentId) {
        selectionRef.current = null;
        followingRef.current = false;
        setIsFollowing(false);
      }
      syncHudNow();
    },
    [clearTargetingState, syncHudNow, unlockAudio]
  );

  const handleSelectWorldEvent = useCallback(
    (event: WorldEvent) => {
      unlockAudio();
      const world = worldRef.current;
      // v0.41.2b (carona): Nunca limpa poder divino/seleção/seguir/câmera ao clicar evento de Nêmesis oculto
      if (world && isWorldEventHiddenNemesis(world, event)) {
        return;
      }
      clearTargetingState();
      const target = event.target;
      const cam = cameraRef.current;
      if (!target || !world || !cam) return;

      followingRef.current = false;
      setIsFollowing(false);
      followLifeModeRef.current = false;
      setFollowLifeMode(false);
      setProtagonistLimitNotice(null);
      setRequestedTab(null);
      const isMobile = viewportRef.current.width < 640;

      // v0.36.13: Se o evento for de dungeon e houver expedição ativa naquela masmorra,
      // abre diretamente o DungeonWatchModal (priorizando dungeonId ativo antes de target.agentId).
      if (event.type === 'dungeon' && target.dungeonId) {
        const candidateRun = (world.dungeonRuns ?? []).find(
          (r) => r.dungeonId === target.dungeonId
        );
        const liveRun = candidateRun ? resolveWatchedDungeonRun(world, candidateRun.id) : null;
        if (liveRun) {
          handleWatchDungeonRun(liveRun.id);
          return;
        }
      }

      if (target.agentId) {
        const candidate = resolveSelectableAgentById(world, target.agentId);
        const agent =
          candidate && (candidate.alive || world.protagonistIds.includes(candidate.id))
            ? candidate
            : null;
        if (agent) {
          selectionRef.current = { type: 'agent', id: agent.id };
          if (world.villages.some((v) => v.id === agent.villageId)) {
            focusedVillageIdRef.current = agent.villageId;
          }
          cam.targetX = agent.x;
          cam.targetY = agent.y - 10;
          cam.targetZoom = Math.max(cam.targetZoom, isMobile ? 1.85 : 2.15);
          syncHudNow();
          return;
        }
      }

      if (target.structureId) {
        const structure = world.structures.find((s) => s.id === target.structureId);
        if (structure) {
          selectionRef.current = { type: 'structure', id: structure.id };
          if (world.villages.some((v) => v.id === structure.villageId)) {
            focusedVillageIdRef.current = structure.villageId;
          }
          cam.targetX = structure.x;
          cam.targetY = structure.y - 8;
          cam.targetZoom = Math.max(cam.targetZoom, isMobile ? 1.75 : 2.05);
          syncHudNow();
          return;
        }
      }

      if (target.monsterId) {
        const monster = (world.monsters ?? []).find(
          (m) => m.id === target.monsterId && m.state !== 'dead' && m.hp > 0
        );
        if (monster) {
          selectionRef.current = { type: 'monster', id: monster.id };
          cam.targetX = monster.x;
          cam.targetY = monster.y - 20;
          cam.targetZoom = Math.max(cam.targetZoom, isMobile ? 1.65 : 1.95);
          syncHudNow();
          return;
        }
      }

      if (target.dungeonId) {
        const dungeon = (world.dungeons ?? []).find((d) => d.id === target.dungeonId);
        if (dungeon) {
          selectionRef.current = { type: 'dungeon', id: dungeon.id };
          cam.targetX = dungeon.x;
          cam.targetY = dungeon.y - 12;
          cam.targetZoom = Math.max(cam.targetZoom, isMobile ? 1.6 : 1.9);
          syncHudNow();
          return;
        }
      }

      // Alvo original não existe mais: move a câmera para a coordenada e fecha qualquer inspetor antigo
      selectionRef.current = null;
      cam.targetX = target.x;
      cam.targetY = target.y;
      cam.targetZoom = Math.max(cam.targetZoom, isMobile ? 1.65 : 1.9);
      syncHudNow();
    },
    [clearTargetingState, handleWatchDungeonRun, syncHudNow, unlockAudio]
  );

  const handleCloseInspector = useCallback(() => {
    clearTargetingState();
    setRequestedTab(null);
    setWhisperNotice(null);
    // v0.41.2: Se estiver em modo Seguir com a Ficha aberta, fechar a ficha retorna para FollowLifeBar sem destravar a câmera
    const world = worldRef.current;
    const sel = selectionRef.current;
    if (
      followingRef.current &&
      world &&
      sel &&
      (sel.type === 'agent' || sel.type === 'monster') &&
      isEligibleFollowTarget(world, { type: sel.type, id: sel.id })
    ) {
      followLifeModeRef.current = true;
      setFollowLifeMode(true);
      syncHudNow();
      return;
    }
    selectionRef.current = null;
    followingRef.current = false;
    setIsFollowing(false);
    followLifeModeRef.current = false;
    setFollowLifeMode(false);
    setWhisperComposerOpen(false);
    setProtagonistLimitNotice(null);
    syncHudNow();
  }, [clearTargetingState, syncHudNow]);

  const startDivineCooldown = useCallback(() => {
    setDivineCooldownActive(true);
    if (divineCooldownTimerRef.current !== null) {
      window.clearTimeout(divineCooldownTimerRef.current);
    }
    divineCooldownTimerRef.current = window.setTimeout(() => {
      setDivineCooldownActive(false);
      divineCooldownTimerRef.current = null;
    }, DIVINE_COOLDOWN_MS);
  }, []);

  const showTransientDivineNotice = useCallback((msg: string) => {
    setDivineNotice(msg);
    if (divineNoticeTimerRef.current !== null) {
      window.clearTimeout(divineNoticeTimerRef.current);
    }
    divineNoticeTimerRef.current = window.setTimeout(() => {
      setDivineNotice(null);
      divineNoticeTimerRef.current = null;
    }, 2800);
  }, []);

  const showTransientWhisperNotice = useCallback((msg: string) => {
    setWhisperNotice(msg);
    if (whisperNoticeTimerRef.current !== null) {
      window.clearTimeout(whisperNoticeTimerRef.current);
    }
    whisperNoticeTimerRef.current = window.setTimeout(() => {
      setWhisperNotice(null);
      whisperNoticeTimerRef.current = null;
    }, 2800);
  }, []);

  const startLightWhisperCooldown = useCallback(() => {
    lastLightWhisperRealMsRef.current = Date.now();
    setLightWhisperCooldownActive(true);
    if (lightWhisperTimerRef.current !== null) {
      window.clearTimeout(lightWhisperTimerRef.current);
    }
    lightWhisperTimerRef.current = window.setTimeout(() => {
      setLightWhisperCooldownActive(false);
      lightWhisperTimerRef.current = null;
    }, LIGHT_WHISPER_COOLDOWN_REAL_MS);
  }, []);

  const handleCastUniversalWhisper = useCallback(
    (
      target: FollowTarget,
      action: Exclude<UniversalWhisperAction, 'unsupported'>,
      customReactionLine?: string
    ) => {
      unlockAudio();
      const world = worldRef.current;
      if (!world) return;
      const emit = (
        type: Parameters<typeof pushWorldEvent>[1],
        message: string,
        eventTarget?: Parameters<typeof pushWorldEvent>[3]
      ) => pushWorldEvent(world, type, message, eventTarget);

      const res = executeUniversalWhisper(world, target, action, {
        customReactionLine,
        nowRealMs: Date.now(),
        lastLightWhisperRealMs: lastLightWhisperRealMsRef.current,
        emitEvent: emit,
      });

      if (!res.silent) {
        showTransientWhisperNotice(res.message);
      }
      if (res.ok && !res.tactical) {
        startLightWhisperCooldown();
      }
      syncHudNow();
    },
    [showTransientWhisperNotice, startLightWhisperCooldown, syncHudNow, unlockAudio]
  );

  const handleSubmitFreeTextWhisper = useCallback(
    async (target: FollowTarget, rawText: string) => {
      unlockAudio();
      const world = worldRef.current;
      if (!world || whisperActiveRequestSeqRef.current !== null) return;
      const initialCheck = revalidateWhisperTarget(world, target, 'inspire');
      if (!initialCheck.valid || !initialCheck.entity || !initialCheck.category) {
        if (!initialCheck.hidden && initialCheck.reason) {
          showTransientWhisperNotice(initialCheck.reason);
        }
        return;
      }

      const targetUnion =
        target.type === 'agent' && 'alive' in initialCheck.entity
          ? ({ type: 'agent', agent: initialCheck.entity } as const)
          : target.type === 'monster' && !('alive' in initialCheck.entity)
            ? ({ type: 'monster', monster: initialCheck.entity } as const)
            : null;
      if (!targetUnion) return;

      const category = getWhisperTargetCategory(targetUnion);
      await runGuardedFreeTextWhisper(
        {
          getWorld: () => worldRef.current,
          getWorldEpoch: () => worldEpochRef.current,
          getActiveRequestSeq: () => whisperActiveRequestSeqRef.current,
          setActiveRequestSeq: (seq) => {
            whisperActiveRequestSeqRef.current = seq;
          },
          nextRequestSeq: () => {
            whisperRequestSeqRef.current += 1;
            return whisperRequestSeqRef.current;
          },
          setInFlight: setWhisperAiInFlight,
          setAbortController: (controller) => {
            whisperAbortControllerRef.current = controller;
          },
          onApply: (_latestWorld, tgt, action, reactionLine) => {
            handleCastUniversalWhisper(tgt, action, reactionLine);
          },
          onUnsupported: (_latestWorld, _tgt, reason) => {
            showTransientWhisperNotice(reason);
          },
          onAfterUnsupported: syncHudNow,
        },
        target,
        category,
        targetUnion,
        rawText
      );
    },
    [handleCastUniversalWhisper, showTransientWhisperNotice, syncHudNow, unlockAudio]
  );

  const handleCastWhisper = useCallback(
    (agentId: string, power: WhisperPowerId) => {
      handleCastUniversalWhisper({ type: 'agent', id: agentId }, power);
    },
    [handleCastUniversalWhisper]
  );

  const handleSelectMapPower = useCallback(
    (power: MapPowerId) => {
      unlockAudio();
      const world = worldRef.current;
      const cam = cameraRef.current;
      if (!world || divineCooldownActive) return;

      if (power === 'fertile_rain') {
        const cx = cam?.x ?? world.villages[0]?.centerX ?? world.map.width * 0.5;
        const cy = cam?.y ?? world.villages[0]?.centerY ?? world.map.height * 0.5;
        const res = castMapFertileRain(world, cx, cy, (type, msg, target) =>
          pushWorldEvent(world, type, msg, target)
        );
        activeMapPowerRef.current = null;
        setActiveMapPower(null);
        showTransientDivineNotice(res.message);
        if (res.ok) {
          startDivineCooldown();
        }
        syncHudNow();
        return;
      }

      activeSummonCreatureRef.current = null;
      setActiveSummonCreature(null);
      activeMapPowerRef.current = power;
      setActiveMapPower(power);
      setDivineNotice(null);
    },
    [
      divineCooldownActive,
      showTransientDivineNotice,
      startDivineCooldown,
      syncHudNow,
      unlockAudio,
    ]
  );

  const handleCancelMapPower = useCallback(() => {
    activeMapPowerRef.current = null;
    setActiveMapPower(null);
  }, []);

  const handleArmSummonCreature = useCallback(
    (creature: SummonCreatureId) => {
      unlockAudio();
      activeMapPowerRef.current = null;
      setActiveMapPower(null);
      activeSummonCreatureRef.current = creature;
      setActiveSummonCreature(creature);
      setDivineNotice(null);
    },
    [unlockAudio]
  );

  const handleCancelSummonCreature = useCallback(() => {
    activeSummonCreatureRef.current = null;
    setActiveSummonCreature(null);
  }, []);

  const handleToggleFreeFaithMode = useCallback(() => {
    unlockAudio();
    const world = worldRef.current;
    const next = !(world?.freeFaithMode ?? false);
    if (world) {
      world.freeFaithMode = next;
    }
    setFreeFaithMode(next);
    performAutoSave(true);
    syncHudNow();
  }, [performAutoSave, syncHudNow, unlockAudio]);

  const handleSummonWeather = useCallback(
    (weatherKind: SummonWeatherId) => {
      unlockAudio();
      const world = worldRef.current;
      if (!world || divineCooldownActive) return;
      const isFree = world.freeFaithMode ?? false;
      const res = summonDivineWeather(
        world,
        weatherKind,
        isFree,
        (type, msg, target) => pushWorldEvent(world, type, msg, target)
      );
      showTransientDivineNotice(res.message);
      if (res.ok) {
        startDivineCooldown();
      }
      syncHudNow();
    },
    [divineCooldownActive, showTransientDivineNotice, startDivineCooldown, syncHudNow, unlockAudio]
  );

  const handleToggleDivineEye = useCallback(() => {
    unlockAudio();
    const world = worldRef.current;
    const next = !(world?.divineEyeActive ?? false);
    if (world) {
      world.divineEyeActive = next;
    }
    setDivineEyeActive(next);
    performAutoSave(true);
  }, [performAutoSave, unlockAudio]);

  const handleZoomStep = useCallback(
    (delta: number) => {
      unlockAudio();
      const cam = cameraRef.current;
      if (!cam) return;
      cam.targetZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.targetZoom + delta));
    },
    [unlockAudio]
  );

  const handleOverviewZoom = useCallback(() => {
    unlockAudio();
    clearTargetingState();
    const cam = cameraRef.current;
    const world = worldRef.current;
    if (!cam || !world) return;
    followingRef.current = false;
    setIsFollowing(false);
    cam.targetX = world.map.width * 0.5;
    cam.targetY = world.map.height * 0.52;
    cam.targetZoom = MIN_ZOOM;
  }, [clearTargetingState, unlockAudio]);

  // Pré-carrega sprites opcionais (/sprites/manifest.json) e inicializa motor de áudio procedural
  useEffect(() => {
    void preloadOptionalSprites();
    const engine = new SoundEngine();
    soundEngineRef.current = engine;
    return () => {
      if (divineCooldownTimerRef.current !== null) window.clearTimeout(divineCooldownTimerRef.current);
      if (divineNoticeTimerRef.current !== null) window.clearTimeout(divineNoticeTimerRef.current);
      if (whisperNoticeTimerRef.current !== null) window.clearTimeout(whisperNoticeTimerRef.current);
      if (lightWhisperTimerRef.current !== null) window.clearTimeout(lightWhisperTimerRef.current);
      if (followLifeNoticeTimerRef.current !== null) window.clearTimeout(followLifeNoticeTimerRef.current);
      if (urgentAlertTimerRef.current !== null) window.clearTimeout(urgentAlertTimerRef.current);
      engine.dispose();
      soundEngineRef.current = null;
    };
  }, []);

  // Loop principal de 60 FPS desacoplado do React + ResizeObserver + atalhos de teclado
  useEffect(() => {
    document.body.dataset.state =
      worldRef.current?.speed === 0 ? 'paused' : 'playing';

    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    const softwareMode = isSoftwareRenderer();

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(1, Math.floor(rect.width));
      const height = Math.max(1, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      viewportRef.current = { width, height };
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        worldMenuOpenRef.current ||
        chronicleBookOpenRef.current ||
        watchedDungeonRunIdRef.current !== null ||
        prayerModalOpenRef.current
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      soundEngineRef.current?.unlock();

      if (e.code === 'Space') {
        e.preventDefault();
        const w = worldRef.current;
        if (!w) return;
        const nextSpeed: SimulationSpeed = w.speed === 0 ? 1 : 0;
        setSimulationSpeed(w, nextSpeed);
        document.body.dataset.state = nextSpeed === 0 ? 'paused' : 'playing';
        performAutoSave(true);
        syncHudNow();
        return;
      }

      if (e.key === '1') {
        handleChangeSpeed(1);
        return;
      }
      if (e.key === '2') {
        handleChangeSpeed(2);
        return;
      }
      if (e.key === '3' || e.key === '5') {
        handleChangeSpeed(5);
        return;
      }
      if (e.key === 'Escape') {
        if (activeMapPowerRef.current) {
          activeMapPowerRef.current = null;
          setActiveMapPower(null);
          return;
        }
        if (activeSummonCreatureRef.current) {
          activeSummonCreatureRef.current = null;
          setActiveSummonCreature(null);
          return;
        }
        if (followLifeModeRef.current) {
          followLifeModeRef.current = false;
          setFollowLifeMode(false);
          followingRef.current = false;
          setIsFollowing(false);
          syncHudNow();
          return;
        }
        selectionRef.current = null;
        followingRef.current = false;
        setIsFollowing(false);
        syncHudNow();
        return;
      }

      keysRef.current.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    const clearInputs = () => {
      keysRef.current.clear();
      pointersRef.current.clear();
      gestureRef.current.primaryId = -1;
    };

    const onVisibilityOrHide = () => {
      clearInputs();
      const hidden = document.visibilityState === 'hidden';
      soundEngineRef.current?.setBackgroundPaused(hidden);
      if (hidden) {
        performAutoSave(true);
      }
    };

    const onPageHide = () => {
      clearInputs();
      soundEngineRef.current?.setBackgroundPaused(true);
      performAutoSave(true);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearInputs);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityOrHide);

    const autoSaveInterval = window.setInterval(() => {
      performAutoSave(false);
    }, AUTOSAVE_INTERVAL_MS);

    let rafId = 0;
    let lastTime = performance.now();
    let hudTimer = 0;
    let aiSchedulerTimer = 0;

    const frame = (now: number) => {
      const rawDt = Math.min(Math.max((now - lastTime) / 1000, 0), 0.05);
      lastTime = now;

      const world = worldRef.current!;
      const cam = cameraRef.current!;
      const { width, height } = viewportRef.current;

      // 1. Atualiza simulação desacoplada do FPS
      stepWorld(world, rawDt);

      // 1b–1d. Agendador assíncrono de IA fora do ritmo de 60 Hz (verifica a cada 1,5s, somente rodando)
      if (world.speed > 0) {
        aiSchedulerTimer += rawDt;
      }
      if (
        world.speed > 0 &&
        aiSchedulerTimer >= 1.5 &&
        Date.now() >= macroBootReadyAtRef.current
      ) {
        aiSchedulerTimer = 0;

        if (!macroInFlightRef.current) {
          const wakeCheck = shouldWakeMacroDirector(world);
          if (wakeCheck.wake) {
            triggerMacroEvaluation(false);
          }
        }

        if (!chatterInFlightRef.current) {
          const chatterCheck = shouldRequestAiChatter(world);
          if (chatterCheck.request) {
            chatterInFlightRef.current = true;
            const reqEpoch = worldEpochRef.current;
            const signal = worldAbortControllerRef.current.signal;
            void requestAiChatterBatchAsync(world, { signal }).finally(() => {
              if (worldEpochRef.current === reqEpoch) {
                chatterInFlightRef.current = false;
              }
            });
          }
        }

        if (
          !chronicleInFlightRef.current &&
          world.macroDirector?.aiChronicleEnabled &&
          world.chronicles?.length &&
          Date.now() >= getChronicleBackoffUntilMs()
        ) {
          for (const ch of world.chronicles) {
            if (ch.aiRefined) continue;
            const attemptKey = `${world.seed}:${ch.id}`;
            if (chronicleAttemptedRef.current.has(attemptKey)) continue;
            chronicleAttemptedRef.current.add(attemptKey);
            chronicleInFlightRef.current = true;
            const reqEpoch = worldEpochRef.current;
            const targetWorld = world;
            const targetChapterId = ch.id;
            const signal = worldAbortControllerRef.current.signal;
            void requestChronicleRefinementAsync(world, ch, { signal })
              .then((refined) => {
                if (worldEpochRef.current !== reqEpoch || worldRef.current !== targetWorld) {
                  return;
                }
                if (!refined) {
                  if (wasLastChronicleFailureTransient()) {
                    chronicleAttemptedRef.current.delete(attemptKey);
                  }
                  return;
                }
                if (!targetWorld.macroDirector?.aiChronicleEnabled) {
                  return;
                }
                const list = targetWorld.chronicles;
                if (!list) return;
                const idx = list.findIndex((item) => item.id === targetChapterId);
                if (idx >= 0) {
                  list[idx] = refined;
                  syncHudNow();
                }
              })
              .finally(() => {
                if (worldEpochRef.current === reqEpoch) {
                  chronicleInFlightRef.current = false;
                }
              });
            break;
          }
        }

        if (!protagonistDiaryInFlightRef.current) {
          const candidate = findNextProtagonistDiaryCandidate(
            world,
            protagonistDiaryAttemptedRef.current,
          );
          if (candidate) {
            const attemptKey = candidate.attemptKey;
            protagonistDiaryAttemptedRef.current.add(attemptKey);
            protagonistDiaryInFlightRef.current = true;
            const reqEpoch = worldEpochRef.current;
            const targetWorld = world;
            const targetAgentId = candidate.agent.id;
            const targetEntryId = candidate.entry.id;
            const signal = worldAbortControllerRef.current.signal;
            void requestProtagonistDiaryRefinementAsync(
              world,
              candidate.agent,
              candidate.entry,
              { signal },
            )
              .then((res) => {
                if (worldEpochRef.current !== reqEpoch || worldRef.current !== targetWorld) {
                  return;
                }
                if (!res.refined || !res.text) {
                  if (res.transientFailure) {
                    protagonistDiaryAttemptedRef.current.delete(attemptKey);
                  }
                  return;
                }
                if (getWorldRules(targetWorld).aiChatterEnabled === false) {
                  return;
                }
                const liveAgent = targetWorld.agents.find((a) => a.id === targetAgentId);
                if (!liveAgent) return;
                const applied = applyProtagonistDiaryRefinement(
                  liveAgent,
                  targetEntryId,
                  res.text,
                );
                if (applied) {
                  syncHudNow();
                }
              })
              .finally(() => {
                if (worldEpochRef.current === reqEpoch) {
                  protagonistDiaryInFlightRef.current = false;
                }
              });
          }
        }
      }

      // 2. Drena sinais sonoros procedurais e atualiza ambiência sensível ao zoom (v0.30.2)
      const audio = soundEngineRef.current;
      if (audio) {
        if (world.pendingSounds.length > 0) {
          for (let i = 0; i < world.pendingSounds.length; i++) {
            audio.playCue(world.pendingSounds[i]);
          }
          world.pendingSounds.length = 0;
        }
        if (world.pendingVoices.length > 0) {
          if (cam.zoom >= 1.65) {
            const voice =
              world.pendingVoices.find(
                (v) => selectionRef.current?.type === 'agent' && v.agentId === selectionRef.current.id
              ) ?? world.pendingVoices[0];
            if (voice && (world.speed <= 2 || selectionRef.current?.id === voice.agentId)) {
              const dist = Math.hypot(cam.x - voice.x, cam.y - voice.y);
              const vol = Math.max(0, 1 - dist / 460);
              if (vol > 0.15) {
                audio.playVoiceMurmur(voice.lifeStage, vol);
              }
            }
          }
          world.pendingVoices.length = 0;
        }
        // Fogueira mais próxima da câmera (cache atualizado só quando world.structures muda de ref/tamanho)
        const cfCache = campfireCacheRef.current;
        if (
          cfCache.structuresRef !== world.structures ||
          cfCache.structuresLen !== world.structures.length
        ) {
          cfCache.structuresRef = world.structures;
          cfCache.structuresLen = world.structures.length;
          cfCache.campfires.length = 0;
          for (let i = 0; i < world.structures.length; i++) {
            const s = world.structures[i];
            if (s.kind === 'campfire') {
              cfCache.campfires.push({ x: s.x, y: s.y });
            }
          }
        }
        const campfires = cfCache.campfires;
        const hasCampfire = campfires.length > 0;
        let nearestCampfireDistSq = Number.POSITIVE_INFINITY;
        for (let i = 0; i < campfires.length; i++) {
          const cf = campfires[i];
          const dx = cam.x - cf.x;
          const dy = cam.y - cf.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < nearestCampfireDistSq) nearestCampfireDistSq = dSq;
        }
        const campfireDist = hasCampfire ? Math.sqrt(nearestCampfireDistSq) : Number.POSITIVE_INFINITY;
        let audioWeather: AudioWeatherKind = 'none';
        const divW = world.divineWeather;
        const natW = world.naturalWeather;
        if (divW && divW.remainingSeconds > 0) {
          audioWeather = divW.kind === 'fertile_rain' ? 'rain' : 'storm';
        } else if (natW && natW.remainingSeconds > 0) {
          audioWeather = natW.kind === 'heatwave_drought' ? 'drought' : 'storm';
        }
        audio.updateZoomAmbience(
          cam.zoom,
          hasCampfire,
          campfireDist,
          world.speed > 0,
          audioWeather,
          rawDt,
        );
      } else {
        if (world.pendingSounds.length > 0) world.pendingSounds.length = 0;
        if (world.pendingVoices.length > 0) world.pendingVoices.length = 0;
      }

      // 3. Movimento da câmera por teclado (WASD / Setas)
      const keys = keysRef.current;
      let moveX = 0;
      let moveY = 0;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) moveX -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) moveX += 1;
      if (keys.has('KeyW') || keys.has('ArrowUp')) moveY -= 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) moveY += 1;

      if (moveX !== 0 || moveY !== 0) {
        if (followingRef.current) {
          followingRef.current = false;
          setIsFollowing(false);
        }
        if (followLifeModeRef.current) {
          followLifeModeRef.current = false;
          setFollowLifeMode(false);
        }
        const panSpeed = (460 / cam.zoom) * rawDt;
        const len = Math.hypot(moveX, moveY);
        cam.targetX += (moveX / len) * panSpeed;
        cam.targetY += (moveY / len) * panSpeed;
      }

      // 4. Modo "Seguir" unificado em close-up (Aldeão, Goblin, Bandido, Nêmesis visível ou Monstro)
      if (
        followingRef.current &&
        selectionRef.current &&
        (selectionRef.current.type === 'agent' || selectionRef.current.type === 'monster')
      ) {
        const followStatus = evaluateFollowTargetStatus(world, {
          type: selectionRef.current.type,
          id: selectionRef.current.id,
        });
        if (followStatus.active) {
          if (followStatus.agent) {
            cam.targetX = followStatus.agent.x;
            cam.targetY = followStatus.agent.y - (width < 640 ? 2 : 14);
          } else if (followStatus.monster) {
            cam.targetX = followStatus.monster.x;
            cam.targetY = followStatus.monster.y - (followStatus.monster.isBoss ? 34 : 18);
          }
        } else {
          const wasBarMode = followLifeModeRef.current;
          followLifeModeRef.current = false;
          setFollowLifeMode(false);
          followingRef.current = false;
          setIsFollowing(false);
          setWhisperComposerOpen(false);
          if (followStatus.reason === 'hidden_nemesis') {
            // Limpeza imediata anti-spoiler quando Nêmesis entra em Cheated Death
            selectionRef.current = null;
          } else if (wasBarMode && followStatus.reason === 'entered_dungeon') {
            showTransientFollowLifeNotice(
              `${followStatus.targetName} desceu para uma masmorra.`,
              followStatus.dungeonRunId
            );
          } else if (wasBarMode && followStatus.reason === 'dead') {
            showTransientFollowLifeNotice(`${followStatus.targetName} partiu deste vale.`);
          }
          syncHudNow();
        }
      }

      updateCameraSmoothing(
        cam,
        rawDt,
        world.map.width,
        world.map.height,
        width,
        height
      );

      // 5. Renderização 2.5D em 60 FPS
      renderWorld(
        ctx,
        world,
        cam,
        rendererRef.current,
        width,
        height,
        selectionRef.current,
        rawDt
      );

      // 6. Atualiza HUD React em ~6Hz (pausado quando speed === 0 para economizar CPU/bateria)
      if (world.speed > 0) {
        hudTimer += rawDt;
        if (hudTimer >= 0.16) {
          hudTimer = 0;
          syncHudNow();
        }
      }

      if (softwareMode) {
        rafId = window.setTimeout(() => {
          rafId = window.requestAnimationFrame(frame);
        }, 32);
      } else {
        rafId = window.requestAnimationFrame(frame);
      }
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.clearTimeout(rafId);
      window.cancelAnimationFrame(rafId);
      window.clearInterval(autoSaveInterval);
      ro.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearInputs);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityOrHide);
    };
  }, [handleChangeSpeed, performAutoSave, showTransientFollowLifeNotice, syncHudNow]);

  // Interações de mouse e multi-touch completo no Canvas (1 dedo pan, 2 dedos pinça, toque preciso)
  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    unlockAudio();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Alguns navegadores podem recusar captura em gestos sintéticos
    }

    const pointers = pointersRef.current;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const g = gestureRef.current;
    if (pointers.size === 1) {
      g.primaryId = e.pointerId;
      g.startX = e.clientX;
      g.startY = e.clientY;
      g.lastX = e.clientX;
      g.lastY = e.clientY;
      g.moved = false;
      g.wasPinching = false;
    } else if (pointers.size === 2 && cameraRef.current) {
      const pts = Array.from(pointers.values());
      g.wasPinching = true;
      g.moved = true;
      g.pinchStartDist = Math.max(
        10,
        Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      );
      g.pinchStartZoom = cameraRef.current.targetZoom;
      g.lastMidX = (pts[0].x + pts[1].x) * 0.5;
      g.lastMidY = (pts[0].y + pts[1].y) * 0.5;
      if (followingRef.current && !followLifeModeRef.current) {
        followingRef.current = false;
        setIsFollowing(false);
      }
    }
  }, [unlockAudio]);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const pointers = pointersRef.current;
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const cam = cameraRef.current;
    const canvas = canvasRef.current;
    if (!cam || !canvas) return;
    const g = gestureRef.current;

    // Pinça com 2 dedos (pinch-to-zoom; no modo "Seguir Vida" altera zoom sem destravar o alvo)
    if (pointers.size >= 2) {
      const pts = Array.from(pointers.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const midY = (pts[0].y + pts[1].y) * 0.5;

      const scaleRatio = dist / Math.max(10, g.pinchStartDist);
      const nextZoom = Math.max(
        MIN_ZOOM,
        Math.min(MAX_ZOOM, g.pinchStartZoom * scaleRatio)
      );
      cam.targetZoom = nextZoom;

      if (!followLifeModeRef.current) {
        const rect = canvas.getBoundingClientRect();
        const sx = midX - rect.left;
        const sy = midY - rect.top;
        const worldBefore = screenToWorld(sx, sy, rect.width, rect.height, cam);

        // Move levemente junto com o deslocamento dos 2 dedos
        const dxMid = midX - g.lastMidX;
        const dyMid = midY - g.lastMidY;
        cam.targetX -= dxMid / cam.zoom;
        cam.targetY -= dyMid / cam.zoom;

        // Mantém foco aproximado sob o centro da pinça
        const afterX = (sx - rect.width * 0.5) / nextZoom + cam.targetX;
        const afterY = (sy - rect.height * 0.5) / nextZoom + cam.targetY;
        cam.targetX += (worldBefore.x - afterX) * 0.55;
        cam.targetY += (worldBefore.y - afterY) * 0.55;
      }

      g.lastMidX = midX;
      g.lastMidY = midY;
      return;
    }

    // Arrastar com 1 dedo ou mouse (pan) — sai automaticamente de Seguir Câmera / Seguir Vida
    if (g.primaryId !== e.pointerId || g.wasPinching) return;
    const dx = e.clientX - g.lastX;
    const dy = e.clientY - g.lastY;
    g.lastX = e.clientX;
    g.lastY = e.clientY;

    const dragThreshold = e.pointerType === 'touch' ? 9 : 6;
    if (!g.moved && Math.hypot(e.clientX - g.startX, e.clientY - g.startY) > dragThreshold) {
      g.moved = true;
      if (followingRef.current) {
        followingRef.current = false;
        setIsFollowing(false);
      }
      if (followLifeModeRef.current) {
        followLifeModeRef.current = false;
        setFollowLifeMode(false);
      }
    }

    if (g.moved) {
      cam.targetX -= dx / cam.zoom;
      cam.targetY -= dy / cam.zoom;
    }
  }, []);

  const handlePointerCancel = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const pointers = pointersRef.current;
    pointers.delete(e.pointerId);
    const g = gestureRef.current;
    if (pointers.size === 2 && cameraRef.current) {
      const pts = Array.from(pointers.values());
      g.pinchStartDist = Math.max(
        10,
        Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      );
      g.pinchStartZoom = cameraRef.current.targetZoom;
      g.lastMidX = (pts[0].x + pts[1].x) * 0.5;
      g.lastMidY = (pts[0].y + pts[1].y) * 0.5;
      g.wasPinching = true;
      g.moved = true;
      return;
    }
    if (pointers.size === 1) {
      const [remainingId, pos] = Array.from(pointers.entries())[0];
      g.primaryId = remainingId;
      g.lastX = pos.x;
      g.lastY = pos.y;
      g.wasPinching = true;
      g.moved = false;
      return;
    }
    g.primaryId = -1;
    g.wasPinching = false;
    g.moved = false;
  }, []);

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const pointers = pointersRef.current;
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);

    const g = gestureRef.current;

    // Se ainda sobraram 2 dedos após soltar o 3º, recalcula referência de pinça sem salto de zoom
    if (pointers.size === 2 && cameraRef.current) {
      const pts = Array.from(pointers.values());
      g.pinchStartDist = Math.max(
        10,
        Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      );
      g.pinchStartZoom = cameraRef.current.targetZoom;
      g.lastMidX = (pts[0].x + pts[1].x) * 0.5;
      g.lastMidY = (pts[0].y + pts[1].y) * 0.5;
      g.wasPinching = true;
      g.moved = true;
      return;
    }

    // Se ainda sobrou 1 dedo após pinça, reinicia referência sem disparar clique
    if (pointers.size === 1) {
      const [remainingId, pos] = Array.from(pointers.entries())[0];
      g.primaryId = remainingId;
      g.lastX = pos.x;
      g.lastY = pos.y;
      g.wasPinching = true;
      return;
    }

    const wasTap =
      pointers.size === 0 &&
      !g.moved &&
      !g.wasPinching &&
      g.primaryId === e.pointerId;

    g.primaryId = -1;
    g.wasPinching = false;

    if (wasTap && canvasRef.current && cameraRef.current && worldRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const worldPos = screenToWorld(
        sx,
        sy,
        rect.width,
        rect.height,
        cameraRef.current
      );

      // Intercepta o toque para invocação divina armada (modo contínuo)
      const armedSummon = activeSummonCreatureRef.current;
      if (armedSummon) {
        const nowMs = Date.now();
        if (!canTriggerContinuousSummon(nowMs, summonCooldownUntilRef.current)) {
          return;
        }
        const world = worldRef.current;
        const isFree = Boolean(world.freeFaithMode);
        const res = summonDivineCreature(
          world,
          armedSummon,
          worldPos.x,
          worldPos.y,
          isFree,
          undefined,
          (type, msg, target) => pushWorldEvent(world, type, msg, target)
        );
        const outcome = resolveContinuousSummonOutcome(
          res,
          nowMs,
          summonCooldownUntilRef.current
        );
        summonCooldownUntilRef.current = outcome.nextCooldownUntilMs;
        if (!outcome.keepArmed) {
          activeSummonCreatureRef.current = null;
          setActiveSummonCreature(null);
        }
        showTransientDivineNotice(res.message);
        syncHudNow();
        return;
      }

      // Intercepta o toque para poderes de mapa armados antes de selecionar entidades
      const armedPower = activeMapPowerRef.current;
      if (armedPower) {
        const world = worldRef.current;
        const emit = (
          type: Parameters<typeof pushWorldEvent>[1],
          message: string,
          target?: Parameters<typeof pushWorldEvent>[3]
        ) => pushWorldEvent(world, type, message, target);
        const res =
          armedPower === 'earth_bounty'
            ? castMapEarthBounty(world, worldPos.x, worldPos.y, emit)
            : armedPower === 'controlled_storm'
              ? castMapControlledStorm(world, worldPos.x, worldPos.y, undefined, emit)
              : castMapFertileRain(world, worldPos.x, worldPos.y, emit);
        activeMapPowerRef.current = null;
        setActiveMapPower(null);
        showTransientDivineNotice(res.message);
        if (res.ok) {
          startDivineCooldown();
        }
        syncHudNow();
        return;
      }

      const extraTouchRadius = e.pointerType === 'touch' ? 14 : 0;
      const picked = pickEntityAtWorldPos(
        worldRef.current,
        worldPos.x,
        worldPos.y,
        extraTouchRadius,
        rendererRef.current ?? undefined
      );

      // No modo "Seguir" unificado: tocar outro alvo elegível (Agent ou Monster) troca o alvo; tocar vazio mantém imersão
      if (followLifeModeRef.current) {
        if (!picked) {
          return;
        }
        if (
          (picked.type === 'agent' || picked.type === 'monster') &&
          isEligibleFollowTarget(worldRef.current, { type: picked.type, id: picked.id })
        ) {
          selectionRef.current = picked;
          if (picked.type === 'agent') {
            const pickedAgent = worldRef.current.agents.find((a) => a.id === picked.id);
            if (pickedAgent && worldRef.current.villages.some((v) => v.id === pickedAgent.villageId)) {
              focusedVillageIdRef.current = pickedAgent.villageId;
            }
          }
          followingRef.current = true;
          setIsFollowing(true);
          syncHudNow();
          return;
        }
        followLifeModeRef.current = false;
        setFollowLifeMode(false);
        setWhisperComposerOpen(false);
      }

      selectionRef.current = picked;
      if (picked?.type === 'structure' && worldRef.current) {
        const pickedStruct = worldRef.current.structures.find((s) => s.id === picked.id);
        if (
          pickedStruct &&
          worldRef.current.villages.some((v) => v.id === pickedStruct.villageId)
        ) {
          focusedVillageIdRef.current = pickedStruct.villageId;
        }
      } else if (picked?.type === 'agent' && worldRef.current) {
        const pickedAgent = worldRef.current.agents.find((a) => a.id === picked.id);
        if (
          pickedAgent &&
          worldRef.current.villages.some((v) => v.id === pickedAgent.villageId)
        ) {
          focusedVillageIdRef.current = pickedAgent.villageId;
        }
      }
      setProtagonistLimitNotice(null);
      setWhisperNotice(null);
      setRequestedTab(null);
      if (!picked || picked.type !== 'agent') {
        followingRef.current = false;
        setIsFollowing(false);
      }
      syncHudNow();
    }
  }, [showTransientDivineNotice, startDivineCooldown, syncHudNow]);

  const handleCloseWorldMenu = useCallback(() => setWorldMenuOpen(false), []);
  const handleOpenChronicleBook = useCallback(() => {
    unlockAudio();
    clearTargetingState();
    setChronicleBookOpen(true);
  }, [clearTargetingState, unlockAudio]);
  const handleCloseChronicleBook = useCallback(() => setChronicleBookOpen(false), []);
  const handleCloseDungeonWatch = useCallback(() => setWatchedDungeonRunId(null), []);
  const handleOpenPrayerModal = useCallback(() => {
    unlockAudio();
    clearTargetingState();
    const world = worldRef.current;
    const cam = cameraRef.current;
    const firstPrayer = world?.pendingPrayers?.[0];
    if (world && cam && firstPrayer) {
      const prayingAgent = world.agents.find((a) => a.id === firstPrayer.agentId && a.alive);
      if (prayingAgent) {
        followingRef.current = false;
        setIsFollowing(false);
        cam.targetX = prayingAgent.x;
        cam.targetY = prayingAgent.y - 12;
        cam.targetZoom = Math.max(
          cam.targetZoom,
          viewportRef.current.width < 640 ? 1.55 : 1.35
        );
      }
    }
    setPrayerModalOpen(true);
  }, [clearTargetingState, unlockAudio]);

  const handleClosePrayerModal = useCallback(() => {
    setPrayerModalOpen(false);
  }, []);

  const handleFocusPrayingAgent = useCallback(
    (agentId: string) => {
      setPrayerModalOpen(false);
      handleSelectAgentById(agentId);
    },
    [handleSelectAgentById]
  );

  const handleSubmitPrayerReply = useCallback(
    async (prayerId: string, playerMessage: string, shortcutId?: PrayerShortcutId) => {
      unlockAudio();
      const world = worldRef.current;
      if (!world || prayerSubmittingRef.current) return;
      const prayer = (world.pendingPrayers ?? []).find((p) => p.id === prayerId);
      if (!prayer) return;

      const reqEpoch = worldEpochRef.current;
      const targetWorld = world;
      const signal = worldAbortControllerRef.current.signal;
      prayerSubmittingRef.current = true;
      setPrayerSubmitting(true);

      try {
        const result = await requestPrayerReplyAsync(world, prayer, playerMessage, shortcutId, {
          signal,
        });
        if (worldEpochRef.current !== reqEpoch || worldRef.current !== targetWorld) return;

        const applied = applyPrayerReply(targetWorld, prayerId, result.reply);
        if (applied?.applied) {
          const ag = targetWorld.agents.find((a) => a.id === applied.agentId && a.alive);
          if (ag && cameraRef.current) {
            cameraRef.current.targetX = ag.x;
            cameraRef.current.targetY = ag.y - 12;
          }
          showTransientDivineNotice(`Prece atendida: ${prayer.agentName} ouviu sua voz.`);
        }
        performAutoSave(true);
        syncHudNow();
        if ((targetWorld.pendingPrayers ?? []).length === 0) {
          setPrayerModalOpen(false);
        }
      } finally {
        if (worldEpochRef.current === reqEpoch) {
          prayerSubmittingRef.current = false;
          setPrayerSubmitting(false);
        }
      }
    },
    [performAutoSave, showTransientDivineNotice, syncHudNow, unlockAudio]
  );

  const handleOpenWordOfGod = useCallback(() => {
    unlockAudio();
    setWordOfGodOpen(true);
  }, [unlockAudio]);

  const handleCloseWordOfGod = useCallback(() => {
    // Invalida e aborta qualquer resposta em voo para evitar mutação tardia com o modal fechado
    if (wordOfGodAbortControllerRef.current) {
      wordOfGodAbortControllerRef.current.abort();
      wordOfGodAbortControllerRef.current = null;
    }
    wordOfGodActiveRequestIdRef.current = null;
    wordOfGodInFlightRef.current = false;
    setWordOfGodSubmitting(false);
    setWordOfGodOpen(false);
  }, []);

  const handleSubmitWordOfGod = useCallback(
    async (text: string) => {
      unlockAudio();
      const world = worldRef.current;
      if (!world || wordOfGodInFlightRef.current) return;

      const trimmed = text.trim();
      if (!trimmed) return;

      const reqEpoch = worldEpochRef.current;
      const targetWorld = world;
      const requestId = createWordOfGodRequestId();
      if (wordOfGodAbortControllerRef.current) {
        wordOfGodAbortControllerRef.current.abort();
      }
      const wogController = new AbortController();
      wordOfGodAbortControllerRef.current = wogController;
      wordOfGodInFlightRef.current = true;
      wordOfGodActiveRequestIdRef.current = requestId;
      setWordOfGodSubmitting(true);

      try {
        const translation = await translateWordOfGodAsync(world, trimmed, {
          requestId,
          signal: wogController.signal,
        });
        if (
          worldEpochRef.current !== reqEpoch ||
          worldRef.current !== targetWorld ||
          wordOfGodActiveRequestIdRef.current !== requestId
        ) {
          return;
        }

        const execution = executeWordOfGodPlan(targetWorld, translation.plan, {
          requestId,
          freeFaithMode: Boolean(targetWorld.freeFaithMode),
          emitEvent: (type, msg, target, opts) =>
            pushWorldEvent(targetWorld, type, msg, target, undefined, opts),
        });

        setWordOfGodSource(translation.source);
        setWordOfGodResult(execution);

        if (execution.ok) {
          showTransientDivineNotice(
            execution.manifested[0] ?? 'A Palavra de Deus se manifestou no vale.'
          );
          performAutoSave(true);
        } else if (execution.blockedReason === 'insufficient_faith') {
          showTransientDivineNotice('Fé insuficiente para pronunciar este decreto.');
        }

        syncHudNow();
      } finally {
        if (
          worldEpochRef.current === reqEpoch &&
          wordOfGodActiveRequestIdRef.current === requestId
        ) {
          wordOfGodInFlightRef.current = false;
          setWordOfGodSubmitting(false);
        }
      }
    },
    [performAutoSave, showTransientDivineNotice, syncHudNow, unlockAudio]
  );

  const handleExitFollowLifeDefault = useCallback(() => {
    handleExitFollowLife({ keepSelection: false, keepFollowing: false });
  }, [handleExitFollowLife]);
  const handleReevaluateMacroClick = useCallback(() => {
    triggerMacroEvaluation(true);
  }, [triggerMacroEvaluation]);
  const handleSaveNow = useCallback(() => performAutoSave(true), [performAutoSave]);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const cam = cameraRef.current;
    const canvas = canvasRef.current;
    if (!cam || !canvas) return;

    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const before = screenToWorld(sx, sy, rect.width, rect.height, cam);
    const factor = e.deltaY < 0 ? 1.13 : 0.885;
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.targetZoom * factor));
    cam.targetZoom = nextZoom;

    if (!followingRef.current) {
      const afterX = (sx - rect.width * 0.5) / nextZoom + cam.targetX;
      const afterY = (sy - rect.height * 0.5) / nextZoom + cam.targetY;
      cam.targetX += before.x - afterX;
      cam.targetY += before.y - afterY;
    }
  };

  return (
    <main className="relative h-dvh w-dvw overflow-hidden bg-[#334131]">
      {/* Superfície Canvas 2.5D isolada */}
      <div ref={containerRef} className="absolute inset-0">
        <canvas
          ref={canvasRef}
          data-testid="world-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onWheel={handleWheel}
          className={`block h-full w-full touch-none ${
            activeMapPower || activeSummonCreature ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
          }`}
        />
      </div>

      {/* Camada de HUD com pointer-events-none no wrapper e safe-area insets */}
      <div className="hud-safe-inset pointer-events-none fixed inset-0 z-10 flex flex-col justify-between">
        {followLifeMode &&
        ((hud.selectedAgent && hud.selectedAgent.alive) ||
          (hud.selectedMonster && hud.selectedMonster.state !== 'dead' && hud.selectedMonster.hp > 0)) ? (
          <>
            <div className="flex flex-col items-center">
              {urgentAlert && (
                <div data-testid="urgent-alert-banner" className="pointer-events-auto max-w-[92dvw]">
                  <button
                    type="button"
                    onClick={() => {
                      handleSelectWorldEvent(urgentAlert);
                      setUrgentAlert(null);
                    }}
                    className="flex items-center gap-2 rounded-full border border-[#D94E34] bg-[#9E2A1B]/95 px-3.5 py-1.5 text-xs font-semibold text-[#FFF5ED] shadow-lg backdrop-blur-sm transition-transform active:scale-95 cursor-pointer"
                  >
                    <span className="flex h-2 w-2 shrink-0 rounded-full bg-[#FFA500] animate-ping" />
                    <span className="truncate max-w-[210px] sm:max-w-[340px]">{urgentAlert.message}</span>
                    <span className="shrink-0 text-[10px] text-[#FED7AA] font-bold">Ver →</span>
                  </button>
                </div>
              )}
            </div>
            <div className="pb-1">
              <FollowLifeBar
                agent={hud.selectedAgent}
                monster={hud.selectedMonster}
                clanInfo={hud.selectedAgentClan}
                speed={hud.speed}
                canSwitch={hud.canSwitchFollowLife}
                whisperOpen={whisperComposerOpen}
                onCycleSpeed={handleCycleFollowLifeSpeed}
                onSwitchTarget={handleSwitchFollowLifeTarget}
                onOpenInspector={handleOpenInspectorFromFollowLife}
                onToggleWhisper={() => setWhisperComposerOpen((prev) => !prev)}
                onExit={handleExitFollowLifeDefault}
              />
            </div>
          </>
        ) : (
          <>
            {/* Topo: TopBar + Barra Rápida de Protagonistas */}
            <div className="flex flex-col">
              <TopBar
                valleyName={hud.valleyName}
                seedCode={hud.seedCode}
                eraLabel={hud.eraLabel}
                year={hud.year}
                season={hud.season}
                dayOfSeason={hud.dayOfSeason}
                dayPhase={hud.dayPhase}
                population={hud.population}
                food={hud.food}
                wood={hud.wood}
                coins={hud.coins}
                houseCount={hud.houseCount}
                villages={hud.villages}
                focusedVillageId={hud.focusedVillageId}
                onSelectVillage={handleSelectVillage}
                speed={hud.speed}
                muted={muted}
                hasAutoSave={Boolean(lastSavedAt)}
                onChangeSpeed={handleChangeSpeed}
                onToggleMute={handleToggleMute}
                onOpenWorldMenu={handleOpenWorldMenu}
                onRecenter={handleRecenter}
                pendingPrayerCount={hud.pendingPrayers.length}
                onOpenPrayerModal={handleOpenPrayerModal}
                showGeopoliticsButton={
                  (worldRef.current?.clans.some((c) => !c.extinct) ?? false) ||
                  hud.villages.length > 1
                }
                onOpenGeopolitics={() => setGeopoliticsOpen(true)}
                rivalsCount={
                  worldRef.current ? getRivalsSnapshot(worldRef.current).active.length : 0
                }
                onOpenRivals={() => setRivalsOpen(true)}
              />
              <ProtagonistsBar
                protagonists={hud.protagonists}
                activeDungeonRuns={hud.activeDungeonRuns}
                selectedAgentId={hud.selectedAgent?.id ?? null}
                onSelectProtagonist={handleSelectProtagonist}
                onDismissMemorial={handleDismissMemorial}
                onWatchDungeonRun={handleWatchDungeonRun}
              />
              {urgentAlert && (
                <div
                  data-testid="urgent-alert-banner"
                  className="pointer-events-auto mt-1.5 self-center max-w-[92dvw]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      handleSelectWorldEvent(urgentAlert);
                      setUrgentAlert(null);
                    }}
                    className="flex items-center gap-2 rounded-full border border-[#D94E34] bg-[#9E2A1B]/95 px-3.5 py-1.5 text-xs font-semibold text-[#FFF5ED] shadow-lg backdrop-blur-sm transition-transform active:scale-95 cursor-pointer"
                  >
                    <span className="flex h-2 w-2 shrink-0 rounded-full bg-[#FFA500] animate-ping" />
                    <span className="truncate max-w-[210px] sm:max-w-[340px]">{urgentAlert.message}</span>
                    <span className="shrink-0 text-[10px] text-[#FED7AA] font-bold">Ver →</span>
                  </button>
                </div>
              )}
            </div>

            {/* Lateral direita no desktop e paisagem / folha inferior compacta no celular retrato */}
            <div className="inspector-slot my-1.5 flex flex-1 items-end justify-center sm:my-2 sm:items-start sm:justify-end pointer-events-none">
              <InspectorPanel
                agent={hud.selectedAgent}
                relations={hud.selectedAgentRelations}
                clanInfo={hud.selectedAgentClan}
                season={hud.season}
                structure={hud.selectedStructure}
                monster={hud.selectedMonster}
                dungeon={hud.selectedDungeon}
                caravan={hud.selectedCaravan}
                lostGodStatue={hud.selectedLostGodStatue}
                dungeonGuardiansAlive={hud.selectedDungeonGuardiansAlive}
                dungeonBiomeName={hud.selectedDungeonBiomeName}
                goblinCamp={hud.selectedGoblinCamp}
                goblinCampBiomeName={hud.selectedGoblinCampBiomeName}
                goblinCampMembers={hud.selectedGoblinCampMembers}
                isGoblinRaidActive={hud.isGoblinRaidActive}
                village={hud.selectedVillage}
                residents={hud.selectedResidents}
                merchant={hud.selectedMerchant}
                guildQuests={hud.selectedGuildQuests}
                adventurerParties={hud.selectedGuildParties}
                captiveAgent={hud.selectedCaptiveAgent}
                isFollowing={isFollowing}
                protagonistCount={hud.protagonists.length}
                maxProtagonists={MAX_PROTAGONISTS}
                protagonistLimitNotice={protagonistLimitNotice}
                requestedTab={requestedTab}
                whisperCooldownActive={lightWhisperCooldownActive}
                whisperNotice={whisperNotice}
                onToggleFollow={handleToggleFollow}
                onEnterFollowLife={handleEnterFollowLife}
                onToggleProtagonist={handleToggleProtagonist}
                onCastWhisper={handleCastWhisper}
                onCastUniversalWhisper={handleCastUniversalWhisper}
                onOpenWhisperComposer={() => setWhisperComposerOpen(true)}
                onDismissMemorial={handleDismissMemorial}
                onFocusStructure={handleFocusStructure}
                onSelectAgent={handleSelectAgentById}
                onSelectStructure={handleSelectStructureById}
                onWatchDungeonRun={handleWatchDungeonRun}
                onOpenGeopolitics={() => setGeopoliticsOpen(true)}
                onClose={handleCloseInspector}
                world={worldRef.current ?? undefined}
              />
            </div>

            {/* Rodapé: Crônica do Vale à esquerda + Ferramentas Divinas & Zoom à direita (oculto no mobile enquanto o Inspetor está aberto) */}
            <div
              className={`${
                hud.selectedAgent ||
                hud.selectedStructure ||
                hud.selectedMonster ||
                hud.selectedDungeon ||
                hud.selectedCaravan ||
                hud.selectedLostGodStatue
                  ? 'hidden sm:flex'
                  : 'flex'
              } items-end justify-between gap-2.5`}
            >
              <WorldLog
                events={hud.events}
                chroniclesCount={hud.chronicles.length}
                activeDungeonIds={activeDungeonIds}
                onOpenChronicleBook={handleOpenChronicleBook}
                onSelectEvent={handleSelectWorldEvent}
                onInteract={clearTargetingState}
              />

              <div className="flex shrink-0 flex-col items-end gap-2 relative z-30 pointer-events-auto">
                <DivineToolbar
                  activePower={activeMapPower}
                  activeSummonCreature={activeSummonCreature}
                  cooldownActive={divineCooldownActive}
                  divineWeather={hud.divineWeather}
                  naturalWeather={hud.naturalWeather}
                  divineFaith={hud.divineFaith}
                  freeFaithMode={hud.freeFaithMode}
                  notice={divineNotice}
                  onSelectPower={handleSelectMapPower}
                  onCancelPower={handleCancelMapPower}
                  onArmSummonCreature={handleArmSummonCreature}
                  onCancelSummonCreature={handleCancelSummonCreature}
                  onSummonWeather={handleSummonWeather}
                  onToggleFreeFaithMode={handleToggleFreeFaithMode}
                  divineEyeActive={divineEyeActive}
                  onToggleDivineEye={handleToggleDivineEye}
                  wordOfGodActive={wordOfGodOpen}
                  onOpenWordOfGod={handleOpenWordOfGod}
                />

                <div
                  className="pointer-events-auto flex flex-col overflow-hidden rounded-xl border border-[#C9B390] bg-[#FAF5E8]/95 text-[#4A3B2F] shadow-[0_6px_18px_rgba(45,36,30,0.18)]"
                  role="group"
                  aria-label="Controles de zoom"
                >
                  <button
                    type="button"
                    onClick={() => handleZoomStep(0.32)}
                    aria-label="Aproximar câmera"
                    title="Aproximar"
                    className="flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center transition-colors hover:bg-[#EDE3CE] hover:text-[#2D241E] cursor-pointer"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleZoomStep(-0.32)}
                    aria-label="Afastar câmera"
                    title="Afastar"
                    className="flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center border-y border-[#E4D7BE] transition-colors hover:bg-[#EDE3CE] hover:text-[#2D241E] cursor-pointer"
                  >
                    <Minus className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={handleOverviewZoom}
                    aria-label="Ver o vale inteiro"
                    title="Ver o vale inteiro"
                    className="flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center transition-colors hover:bg-[#EDE3CE] hover:text-[#2D241E] cursor-pointer"
                  >
                    <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Aviso breve ao sair automaticamente do modo Seguir Vida (ex.: entrada em dungeon ou morte) */}
      {followLifeNotice && (
        <div
          role="status"
          data-testid="follow-life-notice"
          className={`pointer-events-auto fixed left-1/2 z-40 flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-xl border border-[#C9B390] bg-[#FAF5E8]/95 px-3.5 py-2 text-xs font-medium text-[#2D241E] shadow-[0_8px_24px_rgba(32,24,18,0.24)] ${
            hud.selectedAgent ||
            hud.selectedStructure ||
            hud.selectedMonster ||
            hud.selectedDungeon ||
            hud.selectedCaravan ||
            hud.selectedLostGodStatue
              ? 'bottom-[calc(env(safe-area-inset-bottom,0px)+1rem)] sm:bottom-5'
              : 'bottom-[calc(env(safe-area-inset-bottom,0px)+4.75rem)] sm:bottom-5'
          }`}
        >
          <span>{followLifeNotice.message}</span>
          {followLifeNotice.dungeonRunId && (
            <button
              type="button"
              onClick={() => {
                const runId = followLifeNotice.dungeonRunId;
                setFollowLifeNotice(null);
                if (runId) handleWatchDungeonRun(runId);
              }}
              data-testid="follow-life-watch-dungeon-btn"
              className="shrink-0 min-h-[36px] rounded-md bg-[#C25934] px-3 py-1.5 text-[11px] font-semibold text-[#FFFDF8] transition-colors hover:bg-[#AA4B2A] cursor-pointer"
            >
              Assistir
            </button>
          )}
          <button
            type="button"
            onClick={() => setFollowLifeNotice(null)}
            aria-label="Fechar aviso"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[#7A6856] transition-colors hover:bg-[#EDE3CE] hover:text-[#2D241E] cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      <WhisperComposerModal
        open={whisperComposerOpen}
        world={worldRef.current}
        agent={hud.selectedAgent && hud.selectedAgent.alive ? hud.selectedAgent : null}
        monster={
          hud.selectedMonster && hud.selectedMonster.state !== 'dead' && hud.selectedMonster.hp > 0
            ? hud.selectedMonster
            : null
        }
        lightCooldownActive={lightWhisperCooldownActive}
        aiInFlight={whisperAiInFlight}
        notice={whisperNotice}
        onCastChip={(target, action) => handleCastUniversalWhisper(target, action)}
        onSubmitFreeText={(target, txt) => {
          void handleSubmitFreeTextWhisper(target, txt);
        }}
        onClose={() => setWhisperComposerOpen(false)}
      />

      <WorldMenuModal
        isOpen={worldMenuOpen}
        valleyName={hud.valleyName}
        seedCode={hud.seedCode}
        year={hud.year}
        season={hud.season}
        dayOfSeason={hud.dayOfSeason}
        population={hud.population}
        storytellerId={hud.storytellerId}
        worldRules={hud.worldRules}
        aiChronicleEnabled={hud.aiChronicleEnabled}
        macroDirectorEnabled={hud.macroDirectorEnabled}
        macroDirector={hud.macroDirector}
        lastSavedAt={lastSavedAt}
        pwa={pwaInstall}
        muted={muted}
        showActionBubbles={showActionBubbles}
        showOrganicTrails={showOrganicTrails}
        divineEyeActive={divineEyeActive}
        onChangeStoryteller={handleChangeStoryteller}
        onToggleAiChronicle={handleToggleAiChronicle}
        onToggleMacroDirector={handleToggleMacroDirector}
        onReevaluateMacro={handleReevaluateMacroClick}
        isReevaluatingMacro={isMacroReevaluating}
        onUpdateWorldRule={handleUpdateWorldRule}
        onApplyWorldRulesPreset={handleApplyWorldRulesPreset}
        onResetWorldRulesSection={handleResetWorldRulesSection}
        onSaveNow={handleSaveNow}
        onExportJson={handleExportJson}
        onImportJsonFile={handleImportJsonFile}
        onConfirmNewWorld={handleNewWorld}
        onClose={handleCloseWorldMenu}
        onToggleMute={handleToggleMute}
        onToggleShowActionBubbles={handleToggleShowActionBubbles}
        onToggleShowOrganicTrails={handleToggleShowOrganicTrails}
        onToggleDivineEye={handleToggleDivineEye}
      />

      <ChronicleBookModal
        isOpen={chronicleBookOpen}
        valleyName={hud.valleyName}
        currentYear={hud.year}
        eraLabel={hud.eraLabel}
        storytellerId={hud.storytellerId}
        chronicles={hud.chronicles}
        liveMilestones={hud.liveMilestones}
        aiChronicleEnabled={hud.aiChronicleEnabled}
        onClose={handleCloseChronicleBook}
      />

      <DungeonWatchModal
        isOpen={watchedDungeonRunId !== null}
        runId={watchedDungeonRunId}
        world={worldRef.current}
        onClose={handleCloseDungeonWatch}
        onPowerCast={handleDungeonPowerCast}
      />

      <PrayerModal
        isOpen={prayerModalOpen}
        prayers={hud.pendingPrayers}
        world={worldRef.current}
        worldEpoch={worldEpoch}
        isSubmitting={prayerSubmitting}
        onSubmitReply={handleSubmitPrayerReply}
        onFocusAgent={handleFocusPrayingAgent}
        onClose={handleClosePrayerModal}
      />

      <WordOfGodModal
        isOpen={wordOfGodOpen}
        world={worldRef.current}
        worldEpoch={worldEpoch}
        divineFaith={hud.divineFaith}
        freeFaithMode={hud.freeFaithMode}
        isSubmitting={wordOfGodSubmitting}
        lastResult={wordOfGodResult}
        lastSource={wordOfGodSource}
        onSubmitDecree={handleSubmitWordOfGod}
        onClose={handleCloseWordOfGod}
      />

      <GeopoliticsModal
        isOpen={geopoliticsOpen}
        world={worldRef.current}
        worldEpoch={worldEpoch}
        onClose={() => setGeopoliticsOpen(false)}
        onSelectClan={(clan) => {
          setGeopoliticsOpen(false);
          setGeoClanSheet(clan);
        }}
        onSelectAgent={handleSelectAgentById}
        onFocusPos={handleFocusStructure}
      />

      <RivalsModal
        isOpen={rivalsOpen}
        world={worldRef.current}
        onClose={() => setRivalsOpen(false)}
        onSelectRival={(agentId, x, y) => {
          setRivalsOpen(false);
          handleFocusStructure(x, y);
          handleSelectAgentById(agentId);
        }}
      />

      {geoClanSheet && worldRef.current && (
        <ClanSheet
          clan={geoClanSheet}
          world={worldRef.current}
          onClose={() => setGeoClanSheet(null)}
          onSelectAgent={handleSelectAgentById}
          onSelectStructure={handleSelectStructureById}
          onCenterPos={handleFocusStructure}
          onOpenGeopolitics={() => {
            setGeoClanSheet(null);
            setGeopoliticsOpen(true);
          }}
        />
      )}
    </main>
  );
}
