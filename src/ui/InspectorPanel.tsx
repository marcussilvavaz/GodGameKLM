import { memo, useEffect, useRef, useState } from 'react';
import {
  ALL_MONSTER_SPECIES,
  MONSTER_CATALOG as MASTER_MONSTER_CATALOG,
} from '../simulation/monsterCatalog';
import {
  Backpack,
  BookOpen,
  Coins,
  Compass,
  Crosshair,
  Crown,
  Droplets,
  Eye,
  Flag,
  Flame,
  Hammer,
  Home,
  Leaf,
  Shield,
  Skull,
  Sparkles,
  Star,
  Store,
  Tent,
  Unlock,
  Users,
  User,
  X,
} from 'lucide-react';
import type {
  AdventurerParty,
  Agent,
  Clan,
  ClanCrest,
  CraftedItem,
  DiplomaticState,
  DungeonSite,
  GoblinCamp,
  GuildQuest,
  LifeStage,
  LostGodStatue,
  MerchantCaravanState,
  Monster,
  MonsterSpecies,
  Season,
  SpecialItem,
  Structure,
  Village,
  WorldState,
} from '../types/world';
import { isSacredProphet, LOST_GOD_STATUE_CATALOG } from '../simulation/lostGod';
import {
  NEMESIS_STRENGTH_CATALOG,
  NEMESIS_WEAKNESS_CATALOG,
  getFactionPersonalityLabel,
  getValidNemesisMountKind,
  isNemesisHidden,
} from '../simulation/nemesis';
import type { WhisperPowerId } from '../simulation/divinePowers';
import {
  getLoadedSpriteUrl,
  getSpriteLoadVersion,
  subscribeSpriteLoads,
  type SpriteKey,
} from '../render/spriteAssets';
import { drawAgentPortraitRig } from '../render/villagerRig';
import {
  getEquipmentSummary,
  getProfessionBadge,
  hasMagicAffinity,
} from '../simulation/traits';
import { getBondMemoryLabel, getLifeGoalLabel } from '../simulation/lifeMilestones';
import {
  formatEquipRequirements,
  getAgentCombatBreakdown,
  getStatModifier,
  getXpForNextLevel,
} from '../simulation/combat';
import { getFrictionLabel } from '../simulation/social';
import {
  EQUIPMENT_SET_DEFS,
  resolveIntactExplicitSetBonuses,
} from '../simulation/equipmentSets';
import {
  getArmorCategoryLabel,
  getMaterialLabel,
  inferArmorCategory,
  isWeaponTwoHanded,
} from '../simulation/economyTable';
import { ALL_BIOME_MATERIAL_IDS } from '../simulation/inventory';
import {
  getMarketStallCatalogItems,
  MAX_STALL_FOOD,
  MAX_STALL_PELTS,
  MAX_STALL_TENTS,
  SPECIAL_ITEM_PRICE,
} from '../simulation/economy';
import {
  FAITH_DISPUTE_UI_RECENCY_DAYS,
  getVillageCouncilFocusLabel,
} from '../simulation/council';
import { findSacredLandDisputes, RACE_PROFILES } from '../simulation/diplomacy';
import { getReadOnlyDiplomaticRelation } from './diplomacyView';
import { getAgentRace, getRaceProfile } from '../simulation/races';
import {
  getRacialHouseLabel,
  getRacialHouseTitle,
  getVillageRealmIdentity,
  isRealmOwnedStructureKind,
} from '../render/realmIdentity';
import {
  getAgentBagCapacity,
  getAgentBagDisplayItems,
  getAgentUsedBagSlots,
} from '../simulation/inventory';
import { MONSTER_CATALOG } from '../simulation/monsters';
import { getGoblinRoleLabel, GOBLIN_CAMP_MAX_POP } from '../simulation/goblins';
import {
  getInspirationLabel,
  getMentalBreakLabel,
  getMoodLabel,
} from '../simulation/mood';
import {
  getConditionLabel,
  MAX_HERBALIST_HERBS,
  MAX_HERBALIST_MEDICINE,
  MAX_HERBALIST_POTIONS,
} from '../simulation/medicine';
import { CARAVAN_FOG_MAP_BASE_PRICE } from '../simulation/caravan';
import {
  DUNGEON_THEME_CATALOG,
  getDungeonHighestVisitedFloor,
  getDungeonShortcutStartFloor,
} from '../simulation/dungeons';
import { ClanCrestSvg } from './ClanCrestSvg';
import { ItemPopover, type InspectableItem } from './ItemPopover';
import { ClanSheet } from './ClanSheet';
import { GuildBoardSection } from './GuildBoardSection';
import {
  getQuickWhisperChipsForTarget,
  getTargetTacticalCooldownRemainingSec,
  type UniversalWhisperAction,
} from '../simulation/whisperUniversal';
import type { FollowTarget } from '../simulation/followLife';

export interface RelatedAgentLink {
  id: string;
  name: string;
  alive: boolean;
  detail?: string;
}

export interface KnownRelationLink {
  id: string;
  name: string;
  alive: boolean;
  affinity: number;
  relation: string;
  lastFriction?: { code: import('../types/world').FrictionCode; day: number };
  isKin?: boolean;
}

export interface AgentRelationsSnapshot {
  parents: RelatedAgentLink[];
  partner: RelatedAgentLink | null;
  children: RelatedAgentLink[];
  bestFriend: RelatedAgentLink | null;
  rival: RelatedAgentLink | null;
  knownLinks?: KnownRelationLink[];
}

export interface AgentClanSnapshot {
  clan: Clan;
  roleLabel: 'Fundador & Líder' | 'Líder' | 'Fundador' | 'Membro';
  originClanName: string | null;
  members: RelatedAgentLink[];
}

export type InspectorTab = 'ficha' | 'relacoes' | 'diario';

export interface RequestedInspectorTab {
  agentId: string;
  tab: InspectorTab;
  nonce: number;
}

export interface LostGodStatueProphetLink {
  villageId: string;
  villageName: string;
  prophetId: string | null;
  prophetName: string | null;
  silenceDaysRemaining: number;
}

export interface LostGodStatueInspectorData {
  statue: LostGodStatue;
  biomeName: string;
  discoveredVillages: LostGodStatueProphetLink[];
}

export interface InspectorPanelProps {
  agent: Agent | null;
  relations: AgentRelationsSnapshot | null;
  clanInfo: AgentClanSnapshot | null;
  season: Season;
  structure: Structure | null;
  monster?: Monster | null;
  dungeon?: DungeonSite | null;
  caravan?: MerchantCaravanState | null;
  lostGodStatue?: LostGodStatueInspectorData | null;
  dungeonGuardiansAlive?: number;
  dungeonBiomeName?: string | null;
  goblinCamp?: GoblinCamp | null;
  goblinCampBiomeName?: string | null;
  goblinCampMembers?: Agent[];
  isGoblinRaidActive?: boolean;
  village: Village | null;
  residents: Agent[];
  merchant?: Agent | null;
  guildQuests?: GuildQuest[];
  adventurerParties?: AdventurerParty[];
  captiveAgent?: Agent | null;
  isFollowing: boolean;
  protagonistCount: number;
  maxProtagonists: number;
  protagonistLimitNotice: string | null;
  requestedTab?: RequestedInspectorTab | null;
  whisperCooldownActive?: boolean;
  whisperNotice?: string | null;
  onToggleFollow: () => void;
  onEnterFollowLife?: () => void;
  onToggleProtagonist: (agentId: string) => void;
  onCastWhisper?: (agentId: string, power: WhisperPowerId) => void;
  onCastUniversalWhisper?: (
    target: FollowTarget,
    action: Exclude<UniversalWhisperAction, 'unsupported'>
  ) => void;
  onOpenWhisperComposer?: () => void;
  onDismissMemorial: (agentId: string) => void;
  onFocusStructure: (x: number, y: number) => void;
  onSelectAgent: (agentId: string) => void;
  onSelectStructure?: (structureId: string) => void;
  onWatchDungeonRun?: (runId: string) => void;
  onOpenGeopolitics?: () => void;
  onClose: () => void;
  world?: WorldState;
}

const LIFE_STAGE_LABEL: Record<LifeStage, string> = {
  child: 'Criança',
  youth: 'Jovem',
  adult: 'Adulto',
  elder: 'Idoso',
};

const MONSTER_SPRITE_BY_SPECIES: Record<MonsterSpecies, string> = Object.fromEntries(
  ALL_MONSTER_SPECIES.map((sp) => [sp, `/sprites/${MASTER_MONSTER_CATALOG[sp].spriteKey}.webp`])
) as Record<MonsterSpecies, string>;

const MONSTER_STATE_LABEL: Record<Monster['state'], string> = {
  idle: 'À espreita no território',
  patrolling: 'Patrulhando o covil',
  chasing: 'Perseguindo intruso',
  fighting: 'Em combate feroz',
  fleeing: 'Recuando ferido',
  feeding: 'Devorando carcaça',
  dead: 'Derrotado',
};

function getHealthText(val: number): string {
  if (val >= 75) return 'Saudável';
  if (val >= 40) return 'Enfraquecido';
  return 'Crítico';
}

function getEnergyText(val: number): string {
  if (val >= 65) return 'Disposto';
  if (val >= 30) return 'Cansado';
  return 'Exausto';
}

function getHungerText(val: number): string {
  if (val < 30) return 'Saciado';
  if (val < 60) return 'Com apetite';
  if (val < 85) return 'Com fome';
  return 'Faminto';
}

export const AgentPortrait = memo(function AgentPortrait({
  agent,
  season,
  isClanLeader = false,
  clanCrest = null,
  sizeClass = 'h-12 w-12',
}: {
  agent: Agent;
  season: Season;
  isClanLeader?: boolean;
  clanCrest?: ClanCrest | null;
  sizeClass?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [spriteVersion, setSpriteVersion] = useState(() => getSpriteLoadVersion());
  const [paperDollReady, setPaperDollReady] = useState(false);

  const spriteKey: SpriteKey =
    agent.lifeStage === 'child'
      ? 'portrait_child'
      : agent.lifeStage === 'elder'
        ? 'portrait_elder'
        : 'portrait_adult';
  const customUrl = getLoadedSpriteUrl(spriteKey);

  useEffect(() => {
    return subscribeSpriteLoads(() => {
      setSpriteVersion(getSpriteLoadVersion());
    });
  }, []);

  const hasScar = agent.acquiredTraits.includes('Cicatrizado');
  const wearsHealerHood = agent.profession === 'Curandeiro' || agent.action === 'healing';
  const isResting = agent.action === 'resting';
  const hasMagic = agent.innateTraits.includes('Afinidade Mágica');
  const armorTier = agent.equipment?.armorTier ?? 'none';

  useEffect(() => {
    if (customUrl && agent.species !== 'goblin') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const cssSize = 96;
    const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 3);
    const backingSize = Math.round(cssSize * dpr);
    if (canvas.width !== backingSize || canvas.height !== backingSize) {
      canvas.width = backingSize;
      canvas.height = backingSize;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const drawn = drawAgentPortraitRig(ctx, agent, season, cssSize, isClanLeader, clanCrest);
    setPaperDollReady(drawn);
  }, [
    customUrl,
    agent.id,
    agent.species,
    agent.goblinRole,
    agent.lifeStage,
    agent.profession,
    agent.action,
    agent.mastery,
    agent.appearance.skinTone,
    agent.appearance.hairColor,
    agent.appearance.hairStyle,
    agent.appearance.beardStyle,
    agent.appearance.tunicColor,
    hasScar,
    wearsHealerHood,
    isResting,
    hasMagic,
    armorTier,
    agent.prophet?.aspect,
    agent.traits.length,
    agent.moodScore,
    agent.unconscious,
    agent.needs.hunger,
    agent.needs.energy,
    agent.needs.health,
    isClanLeader,
    clanCrest,
    season,
    spriteVersion,
  ]);

  if (customUrl && agent.species !== 'goblin') {
    return (
      <img
        src={customUrl}
        alt={`Retrato de ${agent.name}`}
        className={`${sizeClass} shrink-0 rounded-lg border border-[#C9B390] bg-[#EDE5D2] object-cover`}
      />
    );
  }

  const { skinTone, hairColor, tunicColor, tunicAccent, hairStyle, outfitDetail } =
    agent.appearance;
  const isWinter = season === 'Inverno';
  const isFarmer = agent.profession === 'Fazendeiro' && !isWinter && !wearsHealerHood;

  const isTired = agent.action === 'resting' || agent.needs.energy < 28;
  const isHungry = agent.needs.hunger > 75;
  const isFocused =
    agent.action === 'hunting' ||
    agent.action === 'chopping' ||
    agent.action === 'building' ||
    agent.action === 'farming' ||
    agent.action === 'fishing' ||
    agent.action === 'healing' ||
    agent.action === 'discovering';

  return (
    <div className={`relative ${sizeClass} shrink-0 overflow-hidden rounded-lg border border-[#C9B390] bg-[#EDE5D2]`}>
      <canvas
        ref={canvasRef}
        width={96}
        height={96}
        aria-label={`Retrato de ${agent.name}`}
        className={`h-full w-full ${paperDollReady ? 'block' : 'hidden'}`}
      />
      {!paperDollReady && (
        <svg
          viewBox="0 0 48 48"
          className="h-full w-full"
          aria-hidden="true"
        >
      {/* Túnica / Casaco de Inverno */}
      <path
        d="M11 46c1.2-9.5 6.2-13.5 13-13.5S35.8 36.5 37 46z"
        fill={tunicColor}
        stroke="#3B2F24"
        strokeWidth="1.8"
      />

      {isWinter ? (
        <path
          d="M14 35 Q24 39.5 34 35 L33 31.5 Q24 35 15 31.5 Z"
          fill={tunicAccent}
          stroke="#3B2F24"
          strokeWidth="1.2"
        />
      ) : (
        <>
          {outfitDetail === 'vest' && (
            <>
              <path d="M16.5 34.5 L20.5 34.5 L20.5 46 L14.5 46 Z" fill={tunicAccent} />
              <path d="M27.5 34.5 L31.5 34.5 L33.5 46 L27.5 46 Z" fill={tunicAccent} />
            </>
          )}
          {outfitDetail === 'apron' && (
            <rect
              x="18.5"
              y="37"
              width="11"
              height="9"
              rx="1.5"
              fill="#EDE2C8"
              stroke="#3B2F24"
              strokeWidth="1.1"
            />
          )}
          {outfitDetail === 'shawl' && (
            <path
              d="M14 36.5 Q24 41 34 36.5 L32 33 Q24 36 16 33 Z"
              fill={tunicAccent}
              stroke="#3B2F24"
              strokeWidth="1.1"
            />
          )}
          {outfitDetail === 'belt' && (
            <rect x="16" y="40" width="16" height="3.2" rx="1.4" fill="#5A402A" />
          )}
        </>
      )}

      {/* Cabelo traseiro */}
      {(hairStyle === 'long' ||
        hairStyle === 'female_ponytail' ||
        hairStyle === 'female_sidebraid' ||
        hairStyle === 'braids') && <circle cx="24" cy="24" r="11" fill={hairColor} />}
      {hairStyle === 'bun' && (
        <circle cx="14.5" cy="14" r="4.5" fill={hairColor} stroke="#3B2F24" strokeWidth="1.4" />
      )}
      {(hairStyle === 'curly' || hairStyle === 'male_swept') && (
        <>
          <circle cx="15" cy="18" r="4.4" fill={hairColor} />
          <circle cx="33" cy="18" r="4.4" fill={hairColor} />
        </>
      )}

      {/* Cabeça */}
      <circle
        cx="24"
        cy="21"
        r={agent.lifeStage === 'child' ? '10.2' : '9.5'}
        fill={skinTone}
        stroke="#3B2F24"
        strokeWidth="1.8"
      />

      <ellipse cx="18.4" cy="23.4" rx="2.1" ry="1.1" fill="rgba(216, 114, 96, 0.28)" />
      <ellipse cx="29.6" cy="23.4" rx="2.1" ry="1.1" fill="rgba(216, 114, 96, 0.28)" />

      {/* Cabelo frontal */}
      <path
        d="M14.2 19.5c.8-6.2 5-9.5 9.8-9.5s9 3.3 9.8 9.5c-3.5-2.6-6.2-3.4-9.8-3.4s-6.3.8-9.8 3.4z"
        fill={hairColor}
        stroke="#3B2F24"
        strokeWidth="1.4"
      />

      {/* Camada 2 no retrato: Capuz místico / Gorro de Inverno / Chapéu de Palha */}
      {wearsHealerHood && (
        <path
          d="M12.5 22 C12.5 11.5 18 7.5 24 7.5 C30 7.5 35.5 11.5 35.5 22 L33.5 19 C32.5 13 28.8 11 24 11 C19.2 11 15.5 13 14.5 19 Z"
          fill="#43646C"
          stroke="#3B2F24"
          strokeWidth="1.3"
        />
      )}
      {!wearsHealerHood && isWinter && (
        <>
          <path
            d="M14 16.5 C15 10 19 8 24 8 C29 8 33 10 34 16.5 Z"
            fill={tunicAccent}
            stroke="#3B2F24"
            strokeWidth="1.3"
          />
          <rect
            x="13.2"
            y="14.2"
            width="21.6"
            height="3.4"
            rx="1.6"
            fill="#F2E9D8"
            stroke="#3B2F24"
            strokeWidth="1.1"
          />
        </>
      )}
      {isFarmer && (
        <>
          <ellipse
            cx="24"
            cy="13.5"
            rx="15"
            ry="3.2"
            fill="#E4C06C"
            stroke="#3B2F24"
            strokeWidth="1.2"
          />
          <path
            d="M16.5 13 C17.5 8.2 20.4 7 24 7 C27.6 7 30.5 8.2 31.5 13 Z"
            fill="#E4C06C"
            stroke="#3B2F24"
            strokeWidth="1.2"
          />
          <line x1="17" y1="12.2" x2="31" y2="12.2" stroke="#B84E36" strokeWidth="1.6" />
        </>
      )}

      {/* Olhos */}
      {isTired ? (
        <>
          <path
            d="M19 22 Q20.8 23.2 22.4 22"
            fill="none"
            stroke="#3B2F24"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M25.6 22 Q27.2 23.2 29 22"
            fill="none"
            stroke="#3B2F24"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </>
      ) : (
        <>
          <circle cx="20.6" cy="21.6" r="1.4" fill="#2B211B" />
          <circle cx="27.4" cy="21.6" r="1.4" fill="#2B211B" />
          {isFocused && (
            <>
              <path d="M18.6 19.3 L22.4 20" stroke="#3B2F24" strokeWidth="1.1" strokeLinecap="round" />
              <path d="M29.4 19.3 L25.6 20" stroke="#3B2F24" strokeWidth="1.1" strokeLinecap="round" />
            </>
          )}
        </>
      )}

      {/* Boca */}
      {isHungry ? (
        <path
          d="M21.8 26.2c1.2-1 3.2-1 4.4 0"
          fill="none"
          stroke="#3B2F24"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      ) : isFocused ? (
        <path d="M22 25.4 L26 25.4" stroke="#3B2F24" strokeWidth="1.3" strokeLinecap="round" />
      ) : (
        <path
          d="M21.6 25c1.2 1.1 3.6 1.1 4.8 0"
          fill="none"
          stroke="#3B2F24"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      )}
        </svg>
      )}
    </div>
  );
}, (prev, next) => {
  if (
    prev.season !== next.season ||
    prev.isClanLeader !== next.isClanLeader ||
    prev.sizeClass !== next.sizeClass
  ) {
    return false;
  }
  const pc = prev.clanCrest ?? null;
  const nc = next.clanCrest ?? null;
  if (
    pc !== nc &&
    (!pc ||
      !nc ||
      pc.shield !== nc.shield ||
      pc.pattern !== nc.pattern ||
      pc.symbol !== nc.symbol ||
      pc.primaryColor !== nc.primaryColor ||
      pc.secondaryColor !== nc.secondaryColor)
  ) {
    return false;
  }
  const a = prev.agent;
  const b = next.agent;
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.species === b.species &&
    a.goblinRole === b.goblinRole &&
    a.lifeStage === b.lifeStage &&
    a.profession === b.profession &&
    a.action === b.action &&
    a.mastery === b.mastery &&
    a.appearance.skinTone === b.appearance.skinTone &&
    a.appearance.hairColor === b.appearance.hairColor &&
    a.appearance.hairStyle === b.appearance.hairStyle &&
    a.appearance.beardStyle === b.appearance.beardStyle &&
    a.appearance.tunicColor === b.appearance.tunicColor &&
    a.appearance.tunicAccent === b.appearance.tunicAccent &&
    a.appearance.outfitDetail === b.appearance.outfitDetail &&
    a.acquiredTraits.includes('Cicatrizado') === b.acquiredTraits.includes('Cicatrizado') &&
    a.innateTraits.includes('Afinidade Mágica') === b.innateTraits.includes('Afinidade Mágica') &&
    (a.equipment?.armorTier ?? 'none') === (b.equipment?.armorTier ?? 'none') &&
    Boolean(a.unconscious) === Boolean(b.unconscious) &&
    Math.round(a.moodScore ?? 50) === Math.round(b.moodScore ?? 50) &&
    (a.needs.health < 45) === (b.needs.health < 45) &&
    (a.needs.energy < 28) === (b.needs.energy < 28) &&
    (a.needs.hunger > 75) === (b.needs.hunger > 75)
  );
});

function NeedBar({
  label,
  value,
  statusText,
  barColor,
}: {
  label: string;
  value: number;
  statusText: string;
  barColor: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5 text-xs">
        <span className="shrink-0 font-semibold text-[#3C2F26]">{label}</span>
        <span className="min-w-0 text-right break-words text-[#6B5A49] tabular-nums">
          {clamped}% · {statusText}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E5DAC2]">
        <div
          className="h-full rounded-full transition-all duration-200"
          style={{ width: `${clamped}%`, backgroundColor: barColor }}
        />
      </div>
    </div>
  );
}

function RelationRow({
  label,
  links,
  emptyText,
  onSelectAgent,
}: {
  label: string;
  links: RelatedAgentLink[];
  emptyText: string;
  onSelectAgent: (agentId: string) => void;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 py-1.5 text-xs">
      <span className="shrink-0 font-medium text-[#7A6856]">{label}</span>
      {links.length === 0 ? (
        <span className="text-right text-[#92806C]">{emptyText}</span>
      ) : (
        <div className="flex flex-wrap justify-end gap-1.5">
          {links.map((item) =>
            item.alive ? (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectAgent(item.id)}
                className="rounded-md border border-[#D8C9AE] bg-[#F2E9D6] px-2 py-0.5 font-semibold text-[#2D241E] transition-colors hover:bg-[#E6D9BE] cursor-pointer"
              >
                {item.name}
                {item.detail ? ` (${item.detail})` : ''}
              </button>
            ) : (
              <span key={item.id} className="text-[#7D6C5B]">
                {item.name} (in memoriam)
              </span>
            )
          )}
        </div>
      )}
    </div>
  );
}

export function InspectorPanel({
  agent,
  relations,
  clanInfo,
  season,
  structure,
  monster = null,
  dungeon = null,
  caravan = null,
  lostGodStatue = null,
  dungeonGuardiansAlive = 0,
  dungeonBiomeName = null,
  goblinCamp = null,
  goblinCampBiomeName = null,
  goblinCampMembers = [],
  isGoblinRaidActive = false,
  village,
  residents,
  merchant = null,
  guildQuests = [],
  adventurerParties = [],
  captiveAgent = null,
  isFollowing,
  protagonistCount,
  maxProtagonists,
  protagonistLimitNotice,
  requestedTab,
  whisperCooldownActive = false,
  whisperNotice = null,
  onToggleFollow,
  onEnterFollowLife: _onEnterFollowLife,
  onToggleProtagonist,
  onCastWhisper,
  onCastUniversalWhisper,
  onOpenWhisperComposer,
  onDismissMemorial,
  onFocusStructure,
  onSelectAgent,
  onSelectStructure,
  onWatchDungeonRun,
  onOpenGeopolitics,
  onClose,
  world,
}: InspectorPanelProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('ficha');
  const [campfireTab, setCampfireTab] = useState<'reino' | 'diario'>('reino');
  const [inspectingItem, setInspectingItem] = useState<InspectableItem | CraftedItem | SpecialItem | null>(null);
  const [inspectingClan, setInspectingClan] = useState<Clan | null>(null);

  const handleWatchDungeonRun = (runId: string) => {
    setInspectingItem(null);
    setInspectingClan(null);
    onWatchDungeonRun?.(runId);
  };

  useEffect(() => {
    if (agent && requestedTab && requestedTab.agentId === agent.id) {
      setActiveTab(requestedTab.tab);
      return;
    }
    setActiveTab('ficha');
  }, [agent?.id, requestedTab]);

  useEffect(() => {
    setCampfireTab('reino');
  }, [structure?.id]);

  const hiddenSelectedAgent = Boolean(agent && world && isNemesisHidden(agent, world));
  if (
    (!agent || hiddenSelectedAgent) &&
    !structure &&
    !monster &&
    !dungeon &&
    !caravan &&
    !lostGodStatue
  ) {
    return null;
  }

  const atProtagonistLimit = Boolean(
    agent && !agent.isProtagonist && protagonistCount >= maxProtagonists
  );

  const isClanLeader = Boolean(agent && clanInfo && clanInfo.clan.leaderId === agent.id);
  const equipment = agent ? getEquipmentSummary(agent, season, isClanLeader) : null;
  const displayName =
    agent && clanInfo ? `${agent.name} ${clanInfo.clan.surname}` : agent?.name ?? '';

  return (
    <aside
      className="inspector-sheet pointer-events-auto flex flex-col max-h-[46dvh] w-full overflow-hidden rounded-xl border border-[#C9B390] bg-[#FAF5E8]/97 p-3 text-[#2D241E] shadow-[0_8px_24px_rgba(45,36,30,0.2)] sm:max-h-[calc(100dvh-128px)] sm:w-[294px] lg:w-[560px] sm:p-3.5"
      aria-label="Painel inspetor"
      data-testid="inspector-panel"
    >
      {agent ? (
        <div className="flex flex-col h-full min-h-0 space-y-2.5">
          <div className="shrink-0 space-y-2">
            {/* Cabeçalho Compacto Fixo */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <AgentPortrait
                agent={agent}
                season={season}
                isClanLeader={isClanLeader}
                clanCrest={clanInfo?.clan.crest ?? null}
              />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  {clanInfo && (
                    <button
                      type="button"
                      onClick={() => setInspectingClan(clanInfo.clan)}
                      className="hover:scale-105 transition-transform cursor-pointer"
                      title={`Ver clã ${clanInfo.clan.name}`}
                    >
                      <ClanCrestSvg
                        crest={clanInfo.clan.crest}
                        size={18}
                        title={clanInfo.clan.name}
                      />
                    </button>
                  )}
                  <h2
                    className="font-display truncate text-base font-bold leading-tight text-[#2D241E]"
                    data-testid="inspector-name"
                  >
                    {displayName}
                    {agent.nickname ? (
                      <span className="ml-1 text-xs font-semibold italic text-[#8A4D2B]">
                        “{agent.nickname}”
                      </span>
                    ) : null}
                  </h2>
                  <span
                    className={`shrink-0 text-xs font-bold leading-none ${agent.gender === 'female' ? 'text-[#B84E6E]' : 'text-[#3B6E8C]'}`}
                    title={agent.gender === 'female' ? 'Mulher' : 'Homem'}
                    data-testid="inspector-gender"
                  >
                    {agent.gender === 'female' ? '♀' : '♂'}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-[#6B5A49] tabular-nums">
                  {Math.floor(agent.age)} anos · {LIFE_STAGE_LABEL[agent.lifeStage]} ·{' '}
                  {agent.species === 'goblin' || agent.species === 'bandit' ? (
                    <span
                      className="font-semibold text-[#3C2F26]"
                      data-testid="inspector-faction-personality"
                    >
                      Temperamento: {getFactionPersonalityLabel(agent.factionPersonality)}
                    </span>
                  ) : (
                    <span className="font-semibold text-[#3C2F26]">{agent.personality}</span>
                  )}
                </p>
                <p
                  className={`mt-0.5 truncate text-[11px] font-semibold ${
                    agent.species === 'goblin' ? 'text-[#496A34]' : 'text-[#8A4D2B]'
                  }`}
                  data-testid="inspector-profession"
                >
                  {agent.species === 'goblin'
                    ? `Goblin · ${getGoblinRoleLabel(agent.goblinRole)}${goblinCamp ? ` · ${goblinCamp.name}` : ''}`
                    : `${getProfessionBadge(agent)}${clanInfo ? ` · ${clanInfo.roleLabel}` : ''}`}
                </p>
                {agent.species === 'human' && agent.guildMember && (
                  <p className="mt-0.5 truncate text-[10.5px] font-medium text-[#3A5A8C]">
                    Guilda · {agent.guildClass ?? 'Cavaleiro'} · Rank {agent.guildRank ?? 'Bronze'}
                  </p>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              {agent.alive && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onToggleProtagonist(agent.id);
                  }}
                  aria-pressed={agent.isProtagonist}
                  aria-label={
                    agent.isProtagonist
                      ? `Remover ${agent.name} dos Protagonistas`
                      : `Marcar ${agent.name} como Protagonista`
                  }
                  title={
                    agent.isProtagonist
                      ? 'Remover dos Protagonistas'
                      : atProtagonistLimit
                        ? `Limite de ${maxProtagonists}/${maxProtagonists} Protagonistas atingido`
                        : `Marcar como Protagonista (${protagonistCount}/${maxProtagonists})`
                  }
                  data-testid="toggle-protagonist-btn"
                  className={`flex h-11 w-11 -my-2 sm:my-0 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C25934] ${
                    agent.isProtagonist
                      ? 'bg-[#F5E7B8] text-[#B87D14] hover:bg-[#EEDF9F]'
                      : atProtagonistLimit
                        ? 'text-[#A29382] hover:bg-[#EAE0C8]'
                        : 'text-[#6B5A49] hover:bg-[#EAE0C8] hover:text-[#2D241E]'
                  }`}
                >
                  <Star
                    className={`h-4 w-4 ${agent.isProtagonist ? 'fill-[#F2C249]' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Fechar inspetor"
                className="flex h-11 w-11 -my-2 -mr-2 sm:my-0 sm:mr-0 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-md text-[#6B5A49] transition-colors hover:bg-[#EAE0C8] hover:text-[#2D241E] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {protagonistLimitNotice && (
            <div
              role="status"
              data-testid="protagonist-limit-notice"
              className="rounded-lg border border-[#D8B48A] bg-[#F7EBDC] px-2.5 py-1.5 text-[11px] leading-snug text-[#7A3F20]"
            >
              {protagonistLimitNotice}
            </div>
          )}

          {!agent.alive && (
            <div
              data-testid="inspector-memorial-banner"
              className="rounded-lg border border-[#CFC0A6] bg-[#EFE7D5] px-2.5 py-1.5 text-[11px] font-medium text-[#5D4E40]"
            >
              In memoriam · Registro preservado aos {Math.floor(agent.age)} anos
            </div>
          )}

          {/* 3 Abas Compactas (Ficha · Relações · Diário) */}
          <div
            role="tablist"
            aria-label="Seções do habitante"
            className="grid grid-cols-3 gap-1 rounded-lg border border-[#DECFAF] bg-[#EFE6D2] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ficha'}
              data-testid="tab-ficha"
              onClick={() => setActiveTab('ficha')}
              className={`flex items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                activeTab === 'ficha'
                  ? 'bg-[#FAF5E8] text-[#2D241E] shadow-xs'
                  : 'text-[#6B5A49] hover:text-[#2D241E]'
              }`}
            >
              <User className="h-3 w-3" aria-hidden="true" />
              <span>Ficha</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'relacoes'}
              data-testid="tab-relacoes"
              onClick={() => setActiveTab('relacoes')}
              className={`flex items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                activeTab === 'relacoes'
                  ? 'bg-[#FAF5E8] text-[#2D241E] shadow-xs'
                  : 'text-[#6B5A49] hover:text-[#2D241E]'
              }`}
            >
              <Users className="h-3 w-3" aria-hidden="true" />
              <span>Relações</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'diario'}
              data-testid="tab-diario"
              onClick={() => setActiveTab('diario')}
              className={`flex items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                activeTab === 'diario'
                  ? 'bg-[#FAF5E8] text-[#2D241E] shadow-xs'
                  : 'text-[#6B5A49] hover:text-[#2D241E]'
              }`}
            >
              <BookOpen className="h-3 w-3" aria-hidden="true" />
              <span>Diário</span>
            </button>
          </div>
          </div>

          {/* Conteúdo da Aba Ativa */}
          <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-2.5">
          {activeTab === 'ficha' && (
            <div
              className="space-y-2.5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-4 lg:space-y-0"
              role="tabpanel"
              aria-label="Ficha do habitante"
            >
              <div className="space-y-2.5 min-w-0">
              {agent.nemesis && (!world || !isNemesisHidden(agent, world)) && (
                <div
                  data-testid="inspector-nemesis-card"
                  className="rounded-lg border border-[#D4B19C] bg-[#FBF1E8] p-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-bold text-[#7D2415]">
                      Nêmesis · {agent.nemesis.epithet}
                    </span>
                    <span className="shrink-0 rounded border border-[#CFA089] bg-[#F6DFD7] px-1.5 py-0.5 text-[10px] font-bold text-[#7D2415]">
                      {!agent.alive
                        ? 'Morto'
                        : agent.nemesis.scarred
                          ? 'Retornado'
                          : agent.nemesis.fugitive
                            ? 'Foragido'
                            : agent.nemesis.rank === 3
                              ? 'Flagelo'
                              : agent.nemesis.rank === 2
                                ? 'Temido'
                                : 'Notório'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-1 text-[10.5px]">
                    <div className="rounded border border-[#C8D8BE] bg-[#EEF5E9] px-2 py-1 text-[#2E5436]">
                      <span className="font-bold">
                        Forte ({NEMESIS_STRENGTH_CATALOG[agent.nemesis.strength].label}):
                      </span>{' '}
                      {NEMESIS_STRENGTH_CATALOG[agent.nemesis.strength].shortDesc}
                    </div>
                    <div className="rounded border border-[#E1C2BA] bg-[#FAECE8] px-2 py-1 text-[#7D2415]">
                      <span className="font-bold">
                        Fraqueza ({NEMESIS_WEAKNESS_CATALOG[agent.nemesis.weakness].label}):
                      </span>{' '}
                      {NEMESIS_WEAKNESS_CATALOG[agent.nemesis.weakness].shortDesc}
                    </div>
                    {getValidNemesisMountKind(agent) && (
                      <div
                        className="rounded border border-[#D4C3A3] bg-[#F5ECD9] px-2 py-1 text-[#5A3E1B]"
                        data-testid="inspector-nemesis-mount"
                      >
                        <span className="font-bold">Montaria:</span>{' '}
                        {getValidNemesisMountKind(agent) === 'warg'
                          ? 'Warg de Guerra (+20% vel., investida, RD +1)'
                          : 'Cavalo de Guerra (+20% vel., investida, RD +1)'}
                      </div>
                    )}
                  </div>
                  {agent.nemesis.deeds.length > 0 && (
                    <div className="border-t border-[#E6D3C3] pt-1 space-y-0.5">
                      {agent.nemesis.deeds
                        .slice(-5)
                        .reverse()
                        .map((d, idx) => (
                          <div key={`ins_nem_deed_${idx}`} className="text-[10.5px] leading-snug text-[#4F3E32]">
                            <span className="font-semibold text-[#7A6252]">Dia {d.day}:</span> {d.text}
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}
              {/* Ação e Pensamento Vivo */}
              <div className="border-y border-[#E4D7BE] py-2">
                <div
                  className="text-xs font-semibold text-[#2D241E]"
                  data-testid="inspector-action"
                >
                  {agent.actionLabel}
                </div>
                <p
                  className="mt-0.5 text-[11px] italic leading-snug text-[#635243]"
                  data-testid="inspector-thought"
                >
                  “{agent.thought}”
                </p>
                {agent.lifeGoal && (
                  <div
                    className="mt-1 flex items-center justify-between gap-2 text-[10.5px] text-[#5C4B3B]"
                    data-testid="inspector-life-goal"
                  >
                    <span className="truncate">
                      <span className="font-semibold text-[#7A6856]">Meta:</span>{' '}
                      {getLifeGoalLabel(agent.lifeGoal)}
                    </span>
                    {agent.lifeGoal.target && agent.lifeGoal.target > 1 ? (
                      <span className="shrink-0 font-semibold tabular-nums text-[#8A4D2B]">
                        {agent.lifeGoal.p ?? 0}/{agent.lifeGoal.target}
                      </span>
                    ) : null}
                  </div>
                )}
                {(() => {
                  const heirloomFrom =
                    agent.equipment?.weaponHeirloomFrom ??
                    agent.equipment?.armorHeirloomFrom ??
                    agent.equipment?.shieldHeirloomFrom;
                  if (!heirloomFrom) return null;
                  return (
                    <div
                      className="mt-0.5 text-[10.5px] font-medium text-[#8C5B21]"
                      data-testid="inspector-heirloom"
                    >
                      Herança de {heirloomFrom}
                    </div>
                  );
                })()}
                {agent.isInsideHouse && (
                  <div className="mt-1 text-[11px] font-medium text-[#527446]">
                    {agent.species === 'goblin'
                      ? 'Descansando dentro da tenda tribal'
                      : 'Abrigado no interior da casa'}
                  </div>
                )}
                {agent.species === 'goblin' &&
                  (agent.action === 'raiding' || agent.action === 'retreating') && (
                    <div className="mt-1 text-[11px] font-semibold text-[#A63522]">
                      {agent.action === 'raiding'
                        ? 'Bando de saque em incursão'
                        : 'Em retirada para o acampamento'}
                    </div>
                  )}
                {agent.activeCamp && (
                  <div className="mt-1 text-[11px] font-medium text-[#8C5B21]">
                    Acampado na barraca portátil · Descanso Longo
                  </div>
                )}
                {agent.alive && agent.unconscious && (
                  <div
                    data-testid="inspector-unconscious-banner"
                    className="mt-1.5 rounded-md border border-[#D49C82] bg-[#F7E5DC] px-2 py-1 text-[11px] font-semibold text-[#8C2D1B]"
                  >
                    {agent.deathSaves?.stable
                      ? 'Inconsciente · Estabilizado (aguardando resgate)'
                      : `Inconsciente · Death Saves: ${agent.deathSaves?.successes ?? 0}/3 sucessos · ${agent.deathSaves?.failures ?? 0}/3 falhas`}
                  </div>
                )}
                {agent.alive && agent.captiveInStructureId && (
                  <div className="mt-1.5 rounded-md border border-[#C9A06C] bg-[#F5E7CE] px-2 py-1 text-[11px] font-semibold text-[#7A4414]">
                    Prisioneira em acampamento goblin
                  </div>
                )}
                {agent.alive && agent.inDungeonId && (() => {
                  const agentRun =
                    (world?.dungeonRuns ?? []).find(
                      (r) => r.dungeonId === agent.inDungeonId && r.memberIds.includes(agent.id)
                    ) ??
                    (world?.dungeonRuns ?? []).find((r) => r.dungeonId === agent.inDungeonId) ??
                    null;
                  const runThemeLabel = agentRun
                    ? DUNGEON_THEME_CATALOG[agentRun.theme].name
                    : 'Subsolo';
                  return (
                    <div
                      data-testid="inspector-agent-dungeon-banner"
                      className="mt-1.5 space-y-1.5 rounded-md border border-[#D8A852] bg-[#FBF2DC] px-2 py-1.5 text-[11px] text-[#6B4210]"
                    >
                      <div className="font-semibold tabular-nums">
                        {agentRun
                          ? `Em expedição · ${runThemeLabel} · Andar ${agentRun.floor}`
                          : 'Em expedição no subsolo'}
                      </div>
                      {agentRun && onWatchDungeonRun && (
                        <button
                          type="button"
                          data-testid="inspector-agent-watch-btn"
                          onClick={(e) => {
                            e.currentTarget.blur();
                            handleWatchDungeonRun(agentRun.id);
                          }}
                          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[#9E6A20] bg-[#B87B22] px-2.5 py-1.5 text-xs font-semibold text-[#FFF9EE] transition-colors hover:bg-[#9E681A] cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Assistir Expedição</span>
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* Bloco Compacto RPG (Nível, XP, CA, HP e 4 Atributos) */}
              {(() => {
                const stats = agent.stats ?? { vig: 4, agi: 4, ast: 4, cor: 4 };
                const level = agent.level ?? 1;
                const xp = agent.xp ?? 0;
                const nextXp = getXpForNextLevel(level);
                const xpPct = level >= 10 ? 100 : Math.min(100, Math.round((xp / Math.max(1, nextXp)) * 100));
                const maxHp = agent.maxHp ?? 20;
                const curHp = Math.max(0, Math.min(maxHp, Math.ceil(agent.hp ?? (agent.needs.health / 100) * maxHp)));
                const breakdown = getAgentCombatBreakdown(agent);
                const ac = breakdown.ac;
                const coins = Math.max(0, Math.floor(agent.coins ?? 0));
                const statItems: Array<{ code: string; value: number; title: string }> = [
                  { code: 'VIG', value: stats.vig, title: 'Vigor — saúde máxima e força corpo a corpo' },
                  { code: 'AGI', value: stats.agi, title: 'Agilidade — esquiva, CA e precisão com arco' },
                  { code: 'AST', value: stats.ast, title: 'Astúcia — aprendizado, XP e ofícios' },
                  { code: 'COR', value: stats.cor, title: 'Coração — coragem e laços sociais' },
                ];
                return (
                  <div
                    className="space-y-1 border-b border-[#E4D7BE] pb-2"
                    data-testid="inspector-rpg-stats"
                  >
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="shrink-0 font-bold text-[#2D241E]">Nv. {level}</span>
                        <div
                          className="h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-[#E5DAC2]"
                          title={level >= 10 ? 'Nível máximo de combate' : `${xp}/${nextXp} XP de combate`}
                        >
                          <div
                            className="h-full rounded-full bg-[#C89232]"
                            style={{ width: `${xpPct}%` }}
                          />
                        </div>
                        <span className="text-[10px] text-[#7A6856] whitespace-nowrap">
                          {level >= 10 ? 'Máx' : `${xp}/${nextXp}`}
                        </span>
                      </div>
                      <span className="flex min-w-0 flex-wrap items-center gap-1 font-semibold text-[#3C2F26]">
                        <span className="whitespace-nowrap">
                          CA {ac} · HP {curHp}/{maxHp}
                        </span>
                        <span
                          className="inline-flex items-center gap-0.5 text-[#8E6214] whitespace-nowrap"
                          title="Moedas pessoais"
                          data-testid="inspector-coins"
                        >
                          · <Coins className="h-3 w-3 text-[#C28A1C]" aria-hidden="true" />
                          {coins}
                        </span>
                      </span>
                    </div>
                    {agent.species === 'human' &&
                      agent.lifeStage !== 'child' &&
                      agent.profession !== 'Sobrevivente' && (() => {
                        const mXp = Math.max(
                          0,
                          Math.floor(agent.professionMastery?.[agent.profession] ?? agent.masteryXp ?? 0)
                        );
                        const mRank = agent.mastery ?? (mXp >= 360 ? 'Mestre' : mXp >= 120 ? 'Experiente' : 'Aprendiz');
                        const mTarget = mRank === 'Aprendiz' ? 120 : 360;
                        const mPct = mRank === 'Mestre' ? 100 : Math.min(100, Math.round((mXp / mTarget) * 100));
                        return (
                          <div
                            className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] text-[#5C4B3B] tabular-nums"
                            data-testid="inspector-profession-mastery"
                          >
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="shrink-0 font-semibold text-[#4B5E2E]">
                                Ofício: {mRank}
                              </span>
                              <div
                                className="h-1.5 w-11 shrink-0 overflow-hidden rounded-full bg-[#E5DAC2]"
                                title={
                                  mRank === 'Mestre'
                                    ? `${agent.profession} Mestre (${mXp} XP de ofício)`
                                    : `${mXp}/${mTarget} XP de ofício`
                                }
                              >
                                <div
                                  className="h-full rounded-full bg-[#6B8A3E]"
                                  style={{ width: `${mPct}%` }}
                                />
                              </div>
                              <span className="text-[9.5px] text-[#7A6856] whitespace-nowrap">
                                {mRank === 'Mestre' ? 'Máx' : `${mXp}/${mTarget}`}
                              </span>
                            </div>
                            {breakdown.hasWeaponAffinity && (
                              <span
                                className="font-semibold text-[#5E471C] whitespace-nowrap"
                                title={
                                  breakdown.hasMasterDurabilityReduction
                                    ? 'Afinidade de Profissão: +1 ataque com a arma empunhada e ~30% menos desgaste de durabilidade (Mestre)'
                                    : 'Afinidade de Profissão: +1 ataque com a arma empunhada (Experiente+)'
                                }
                                data-testid="inspector-weapon-affinity"
                              >
                                +1 Afinidade{breakdown.hasMasterDurabilityReduction ? ' · -30% desg.' : ''}
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    <div className="grid grid-cols-4 gap-1">
                      {statItems.map((item) => {
                        const mod = getStatModifier(item.value);
                        return (
                          <div
                            key={item.code}
                            title={item.title}
                            className="flex min-w-0 flex-col items-center justify-center rounded-md border border-[#E2D4BA] bg-[#F2E9D6]/85 px-1 py-0.5 text-[10px] leading-tight tabular-nums"
                          >
                            <span className="text-[9px] font-semibold text-[#7A6856]">{item.code}</span>
                            <span className="whitespace-nowrap font-bold text-[#2D241E]">
                              {item.value}
                              <span className="ml-0.5 text-[9px] font-medium text-[#8A4D2B]">
                                ({mod >= 0 ? `+${mod}` : mod})
                              </span>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    {/* Detalhamento de Combate (apenas Desktop >= 1024px) */}
                    <div
                      className="hidden lg:block mt-1.5 min-w-0 overflow-hidden rounded-md border border-[#E0D2B8] bg-[#F4ECDC]/75 px-2 py-1.5 text-[10px] leading-snug text-[#4E3E30] tabular-nums"
                      data-testid="inspector-combat-breakdown"
                    >
                      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                        <span className="shrink-0 font-semibold text-[#3C2F26]">CA {breakdown.ac}</span>
                        <span className="min-w-0 break-words text-[#6B5A49]">
                          Base 10 + Arm {breakdown.armorAcBonus} + Esc {breakdown.shieldAcBonus} + AGI {breakdown.agiAcMod >= 0 ? `+${breakdown.agiAcMod}` : breakdown.agiAcMod}
                          {breakdown.setAndRarityAcBonus > 0 ? ` + Conj/Rar +${breakdown.setAndRarityAcBonus}` : ''}
                          {breakdown.acSoftCapApplied ? ' (teto)' : ''}
                        </span>
                      </div>
                      <div className="mt-0.5 flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                        <span className="shrink-0 font-semibold text-[#3C2F26]">
                          Ataque {breakdown.attackBonus >= 0 ? `+${breakdown.attackBonus}` : breakdown.attackBonus} ({breakdown.attackAttrCode})
                        </span>
                        <span className="min-w-0 break-words font-semibold text-[#6B4A24]">
                          Dano {breakdown.damageFormula}
                          {breakdown.isRanged ? ' · Dist.' : breakdown.isTwoHanded ? ' · 2M' : ''}
                        </span>
                      </div>
                      <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[9.5px] text-[#7A6856]">
                        <span>Crítico {breakdown.critMinRoll}-20</span>
                        {breakdown.hasWeaponAffinity && (
                          <span className="font-semibold text-[#4B5E2E]">
                            +1 Afinidade{breakdown.hasMasterDurabilityReduction ? ' (-30% desg.)' : ''}
                          </span>
                        )}
                        {breakdown.armorPiercing > 0 && <span>Perfuração +{breakdown.armorPiercing}</span>}
                        {breakdown.magicPowerPct > 0 && <span>Poder mágico +{breakdown.magicPowerPct}%</span>}
                        {breakdown.sunbladeEquipped && <span className="font-semibold text-[#9C6512]">Lâmina Solar</span>}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Barras de Necessidades */}
              <div className="space-y-1.5">
                <NeedBar
                  label="Saúde"
                  value={agent.needs.health}
                  statusText={getHealthText(agent.needs.health)}
                  barColor={agent.needs.health >= 50 ? '#558B4C' : '#C84B3B'}
                />
                <NeedBar
                  label="Energia"
                  value={agent.needs.energy}
                  statusText={getEnergyText(agent.needs.energy)}
                  barColor={agent.needs.energy >= 35 ? '#4B82A6' : '#C98A36'}
                />
                <NeedBar
                  label="Fome"
                  value={agent.needs.hunger}
                  statusText={getHungerText(agent.needs.hunger)}
                  barColor={
                    agent.needs.hunger >= 75
                      ? '#C84B3B'
                      : agent.needs.hunger >= 45
                        ? '#D48C34'
                        : '#6C9A52'
                  }
                />
              </div>

              {/* Humor, Inspirações, Colapsos & Condições (Passo 6A.1) */}
              {agent.species === 'human' && agent.alive && (
                <div
                  className="border-t border-[#E4D7BE] pt-2 space-y-1.5"
                  data-testid="inspector-mood"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-[#3C2F26]">Humor</span>
                    <span className="tabular-nums font-semibold text-[#5C4B3C]">
                      {Math.round(agent.moodScore ?? 60)}/100 · {getMoodLabel(agent.moodScore ?? 60)}
                    </span>
                  </div>
                  {(agent.inspiration || agent.mentalBreak || agent.condition) && (
                    <div className="space-y-1 text-[10.5px]">
                      {agent.inspiration && (
                        <div className="rounded-md border border-[#D8BE7A] bg-[#FBF2DA] px-2 py-1 font-semibold text-[#7E5410]">
                          Inspirado: {getInspirationLabel(agent.inspiration.kind)}
                        </div>
                      )}
                      {agent.mentalBreak && (
                        <div className="rounded-md border border-[#D6A6A0] bg-[#FAECE9] px-2 py-1 font-semibold text-[#8C3326]">
                          Colapso leve: {getMentalBreakLabel(agent.mentalBreak.kind)}
                        </div>
                      )}
                      {agent.condition && (
                        <div className="rounded-md border border-[#C6B19A] bg-[#F5EAE0] px-2 py-1 font-semibold text-[#7A3E1E]">
                          Condição: {getConditionLabel(agent.condition.kind)}
                        </div>
                      )}
                    </div>
                  )}
                  {(agent.moodMemories?.length ?? 0) > 0 && (
                    <div className="space-y-0.5 text-[10.5px]">
                      {agent.moodMemories!.slice(0, 4).map((mem) => (
                        <div
                          key={`${mem.kind}-${mem.expiresDay}`}
                          className="flex items-center justify-between gap-2 text-[#5C4B3C]"
                        >
                          <span className="truncate">{mem.label}</span>
                          <span
                            className={`shrink-0 font-semibold tabular-nums ${
                              mem.delta >= 0 ? 'text-[#3F7A48]' : 'text-[#A63D2F]'
                            }`}
                          >
                            {mem.delta >= 0 ? `+${mem.delta}` : mem.delta}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Traços Enxutos (teto visual de ~4, sem excesso de pílulas) */}
              <div className="border-t border-[#E4D7BE] pt-2 space-y-1 text-[11px] text-[#6B5A49]">
                <div>
                  <span className="font-semibold text-[#3C2F26]">Traços: </span>
                  <span>
                    {agent.traits.map((trait, idx) => (
                      <span key={trait}>
                        {idx > 0 ? ' · ' : ''}
                        <span
                          className={
                            trait === 'Iluminado'
                              ? 'font-bold text-[#9C6512]'
                              : undefined
                          }
                        >
                          {trait}
                        </span>
                      </span>
                    ))}
                  </span>
                </div>
                {isSacredProphet(agent) && agent.prophet && (() => {
                  const meta = LOST_GOD_STATUE_CATALOG[agent.prophet.aspect];
                  return (
                    <div
                      data-testid="inspector-prophet-blessing"
                      className="rounded-md border border-[#DFC484] bg-[#FBF2DA] px-2 py-1 text-[10.5px] text-[#6E470B]"
                    >
                      <span className="font-bold">Profeta da {meta.aspectLabel}:</span>{' '}
                      <span>{meta.blessingSummary}</span>
                    </div>
                  );
                })()}
                {agent.species === 'human' && (() => {
                  const raceProfile = getRaceProfile(getAgentRace(agent));
                  return (
                    <div data-testid="inspector-agent-race-trait">
                      <span className="font-semibold text-[#3C2F26]">
                        {raceProfile.label} · {raceProfile.traitName}:{' '}
                      </span>
                      <span>{raceProfile.traitSummary}</span>
                      {raceProfile.race === 'orc' && (
                        <span className="ml-1 text-[10px] font-semibold text-[#8A4D2B]">
                          ({agent.relentlessEnduranceUsed ? 'Vigor usado — recarrega no descanso' : '1 HP disponível'})
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>

              </div>
              <div className="space-y-2.5 min-w-0 lg:border-l lg:border-[#E4D7BE] lg:pl-4">
              {/* Bolsa Individual (v0.19.1) — humanos; oculta para goblins visando ergonomia mobile */}
              {agent.species === 'human' && (() => {
                const usedSlots = getAgentUsedBagSlots(agent);
                const maxSlots = getAgentBagCapacity(agent);
                const isFull = usedSlots >= maxSlots;
                const bagItems = getAgentBagDisplayItems(agent);
                return (
                  <div
                    className="border-t border-[#E4D7BE] pt-2"
                    data-testid="inspector-bag"
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1 font-semibold text-[#3C2F26]">
                        <Backpack className="h-3.5 w-3.5 text-[#7A5634]" aria-hidden="true" />
                        <span>Bolsa</span>
                      </span>
                      <span
                        className={`tabular-nums text-[10px] font-semibold ${
                          isFull ? 'text-[#B65B1C]' : 'text-[#6B5A49]'
                        }`}
                      >
                        {usedSlots}/{maxSlots} {isFull ? '· cheia' : 'espaços'}
                      </span>
                    </div>
                    {bagItems.length === 0 ? (
                      <div className="text-[11px] text-[#7D6C5B]">Bolsa vazia</div>
                    ) : (
                      <div className="flex flex-wrap gap-1 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-1.5">
                        {bagItems.map((item) => (
                          <button
                            type="button"
                            key={item.key}
                            onClick={() =>
                              setInspectingItem({
                                name: item.label,
                                slot: 'Bolsa',
                                description: item.quantityText ? `Quantidade: ${item.quantityText}` : undefined,
                                quantity: item.quantityText ? parseInt(item.quantityText.replace(/\D/g, ''), 10) || 1 : 1,
                              })
                            }
                            className="inline-flex min-w-0 max-w-full items-center justify-between gap-1 rounded-md border border-[#E0D2B8] bg-[#F3EBD8] px-1.5 py-0.5 text-[10px] font-medium text-[#2D241E] tabular-nums hover:bg-[#EAE0C8] cursor-pointer transition-colors lg:w-full lg:px-2 lg:py-1"
                          >
                            <span className="truncate">{item.label}</span>
                            {item.quantityText && (
                              <span className="shrink-0 text-[9px] font-semibold text-[#7A6856]">
                                {item.quantityText}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Sussurros Universais do Observador (v0.41.2: aldeão 2×2, goblin 3+Dom, bandido/Nêmesis 3 táticos + texto livre) */}
              {agent.alive && !agent.inDungeonId && (onCastUniversalWhisper || onCastWhisper) && (() => {
                const target: FollowTarget = { type: 'agent', id: agent.id };
                const chips = getQuickWhisperChipsForTarget({ type: 'agent', agent });
                const tacticalRemainingSec = world
                  ? Math.ceil(getTargetTacticalCooldownRemainingSec(world, agent))
                  : 0;
                const tacticalBlocked = tacticalRemainingSec > 0;
                return (
                  <div
                    className="border-t border-[#E4D7BE] pt-2"
                    data-testid="inspector-whispers"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-1 text-[11px] font-semibold text-[#3C2F26]">
                      <div className="flex items-center gap-1.5">
                        <span>Sussurro de Deus</span>
                        {tacticalBlocked ? (
                          <span className="rounded bg-[#F3E4CE] px-1.5 py-0.5 text-[9.5px] font-semibold tabular-nums text-[#8F4A1E]">
                            Tático {tacticalRemainingSec}s
                          </span>
                        ) : whisperCooldownActive ? (
                          <span className="text-[10px] font-medium text-[#85725F]">Aguarde…</span>
                        ) : null}
                      </div>
                      {onOpenWhisperComposer && (
                        <button
                          type="button"
                          onClick={onOpenWhisperComposer}
                          data-testid="inspector-open-whisper-composer"
                          className="flex items-center gap-1 rounded-md border border-[#C78F6B] bg-[#F4E3CE] px-2 py-0.5 text-[10px] font-semibold text-[#6F3318] transition-colors hover:bg-[#ECD4B6] cursor-pointer"
                        >
                          <Sparkles className="h-3 w-3" aria-hidden="true" />
                          <span>Texto livre</span>
                        </button>
                      )}
                    </div>
                    <div
                      className={`grid gap-1.5 ${chips.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}
                    >
                      {chips.map((chip) => {
                        const disabled = chip.tactical ? tacticalBlocked : whisperCooldownActive;
                        const isGiftActive =
                          chip.action === 'awaken_gift' && hasMagicAffinity(agent);
                        return (
                          <button
                            key={chip.action}
                            type="button"
                            disabled={disabled}
                            aria-pressed={chip.action === 'awaken_gift' ? isGiftActive : undefined}
                            onClick={() => {
                              if (onCastUniversalWhisper) {
                                onCastUniversalWhisper(target, chip.action);
                              } else if (
                                onCastWhisper &&
                                (chip.action === 'inspire' ||
                                  chip.action === 'comfort' ||
                                  chip.action === 'awaken_gift' ||
                                  chip.action === 'induce_meeting')
                              ) {
                                onCastWhisper(agent.id, chip.action);
                              }
                            }}
                            data-testid={`whisper-${chip.action}`}
                            className={`flex min-h-[38px] min-w-0 items-center justify-center gap-1 rounded-lg border px-2 py-1 text-[10.5px] font-semibold transition-colors disabled:opacity-45 cursor-pointer ${
                              isGiftActive
                                ? 'border-[#C89B40] bg-[#F5E7B8] text-[#6E470B] hover:bg-[#EEDF9F]'
                                : 'border-[#D8C9AE] bg-[#F2E9D6] text-[#2D241E] hover:bg-[#E7DBC0]'
                            }`}
                          >
                            <span aria-hidden="true">{chip.icon}</span>
                            <span className="max-w-full truncate">{chip.label}</span>
                          </button>
                        );
                      })}
                    </div>
                    {whisperNotice && (
                      <p
                        role="status"
                        data-testid="whisper-notice"
                        className="mt-1.5 text-[11px] leading-snug text-[#7A3F20]"
                      >
                        {whisperNotice}
                      </p>
                    )}
                  </div>
                );
              })()}

              {/* Equipamento Atual (7 Slots D&D + Bônus de Conjunto 2/4 peças) */}
              {equipment && (() => {
                const eq = agent.equipment;
                const slots = agent.equipmentSlots;
                const twoHanded =
                  agent.species !== 'goblin' &&
                  isWeaponTwoHanded(eq?.weaponKind, eq?.weaponTwoHanded, eq?.weaponSpriteKey);
                const armorCatLabel =
                  eq?.armorTier && eq.armorTier !== 'none'
                    ? getArmorCategoryLabel(
                        inferArmorCategory({
                          armorCategory: eq.armorCategory,
                          spriteKey: eq.armorSpriteKey,
                          tier: eq.armorTier,
                          name: eq.armorName,
                        })
                      )
                    : null;
                const hasCraftedArmor = Boolean(
                  eq?.armorCraftedBy ||
                    (eq?.armorName && eq?.armorTier && eq.armorTier !== 'none')
                );
                const activeSets =
                  agent.species !== 'goblin'
                    ? resolveIntactExplicitSetBonuses(agent)
                    : null;
                const activeSetBadges: string[] = [];
                if (activeSets) {
                  for (const setId of activeSets.activeFourPiece) {
                    const def = EQUIPMENT_SET_DEFS[setId];
                    if (def) {
                      activeSetBadges.push(`${def.label} (4p): ${def.fourPieceLabel}`);
                    }
                  }
                  for (const setId of activeSets.activeTwoPiece) {
                    if (activeSets.activeFourPiece.includes(setId)) continue;
                    const def = EQUIPMENT_SET_DEFS[setId];
                    if (def) {
                      activeSetBadges.push(`${def.label} (2p): ${def.twoPieceLabel}`);
                    }
                  }
                }
                const setLabelFor = (setId?: keyof typeof EQUIPMENT_SET_DEFS) =>
                  setId ? EQUIPMENT_SET_DEFS[setId]?.label ?? setId : null;

                const chestLabel =
                  agent.species === 'goblin'
                    ? 'Couro e trapos tribais'
                    : hasCraftedArmor
                      ? `${eq?.armorName ?? 'Armadura'}${eq?.armorRarity ? ` [${eq.armorRarity}]` : ''}${armorCatLabel ? ` · ${armorCatLabel}` : ''}`
                      : `${equipment.attire}${armorCatLabel ? ` · ${armorCatLabel}` : ''}`;
                const headLabel =
                  agent.species === 'goblin'
                    ? agent.goblinRole === 'shaman'
                      ? 'Cocar de Crânio e Penas'
                      : 'Nenhum'
                    : slots?.head?.setId &&
                        equipment.headgear === 'Descoberto' &&
                        setLabelFor(slots.head.setId)
                      ? `Elmo · ${setLabelFor(slots.head.setId)}`
                      : equipment.headgear;
                const glovesLabel =
                  agent.species === 'goblin'
                    ? 'Nenhuma'
                    : slots?.gloves?.setId
                      ? `Luvas · ${setLabelFor(slots.gloves.setId)}`
                      : 'Padrão';
                const bootsLabel =
                  agent.species === 'goblin'
                    ? 'Descalço'
                    : slots?.boots?.setId
                      ? `Botas · ${setLabelFor(slots.boots.setId)}`
                      : 'Padrão';
                const backLabel =
                  agent.species === 'goblin'
                    ? agent.goblinRole === 'archer'
                      ? 'Aljava de flechas'
                      : 'Nenhum'
                    : slots?.back?.setId === 'armor_elven_cloak'
                      ? 'Manto Élfico'
                      : equipment.backGear;
                const offHandLabel =
                  agent.species === 'goblin'
                    ? 'Livre'
                    : twoHanded
                      ? 'Ocupada (arma de 2 mãos)'
                      : eq?.hasShield
                        ? eq.shieldName
                          ? `${eq.shieldName}${eq.shieldRarity ? ` [${eq.shieldRarity}]` : ''}`
                          : eq.shieldKind === 'buckler' || eq.shieldSpriteKey === 'offhand_buckler'
                            ? 'Broquel'
                            : 'Escudo'
                        : 'Livre';

                return (
                  <div className="border-t border-[#E4D7BE] pt-2 text-[11px] leading-snug text-[#5E4D3F]">
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
                      <span className="font-semibold text-[#3C2F26]">
                        {agent.species === 'goblin'
                          ? 'Equipamento Tribal'
                          : `Equipamento Atual (${season})`}
                      </span>
                      {activeSetBadges.length > 0 && (
                        <span
                          data-testid="active-set-bonus-badge"
                          className="rounded-md border border-[#C9A461] bg-[#FBF1D6] px-1.5 py-0.5 text-[10px] font-semibold text-[#7A5114]"
                        >
                          Conjunto ativo
                        </span>
                      )}
                    </div>

                    {activeSetBadges.length > 0 && (
                      <div className="mb-1.5 flex flex-wrap gap-1">
                        {activeSetBadges.map((txt) => (
                          <span
                            key={txt}
                            className="rounded border border-[#DCC491] bg-[#FAF2DC] px-1.5 py-0.5 text-[10px] font-medium text-[#6B4A24] break-words"
                          >
                            {txt}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="grid min-w-0 grid-cols-[72px_minmax(0,1fr)] gap-x-1.5 gap-y-0.5">
                      <span className="text-[#816E5B]">Cabeça</span>
                      <span className="break-words text-[#2D241E]">{headLabel}</span>

                      <span className="text-[#816E5B]">Peitoral</span>
                      {isSacredProphet(agent) && agent.prophet ? (
                        <span
                          className="break-words font-semibold text-[#7A5114]"
                          data-testid="inspector-sacred-robe"
                        >
                          {LOST_GOD_STATUE_CATALOG[agent.prophet.aspect].robeName}
                          <span className="ml-1 text-[10px] font-medium text-[#8C6422]">
                            (+3 CA · Frio no Inverno · Vinculado)
                          </span>
                        </span>
                      ) : hasCraftedArmor && agent.species !== 'goblin' ? (
                        <button
                          type="button"
                          onClick={() =>
                            setInspectingItem({
                              name: eq?.armorName ?? 'Armadura',
                              rarity: eq?.armorRarity ?? 'Comum',
                              slot: `Peitoral (${armorCatLabel ?? 'Armadura'})`,
                              craftedByName: eq?.armorCraftedBy,
                              requirements: eq?.armorRequirements,
                              bonuses: eq?.armorBonuses ?? {
                                armorClassBonus:
                                  eq?.armorTier === 'iron'
                                    ? 4
                                    : eq?.armorTier === 'stone'
                                      ? 2
                                      : eq?.armorTier === 'wood'
                                        ? 1
                                        : 0,
                              },
                              durability: eq?.armorDurability,
                              maxDurability: eq?.armorMaxDurability,
                            })
                          }
                          className="text-left text-[10.5px] font-medium text-[#6B4A24] break-words cursor-pointer hover:underline transition-colors"
                        >
                          {chestLabel}
                          {eq?.armorCraftedBy ? ` · Forjado por ${eq.armorCraftedBy}` : ''}
                          {typeof eq?.armorDurability === 'number' && typeof eq?.armorMaxDurability === 'number' && eq.armorMaxDurability > 0 ? (
                            <span className="hidden lg:inline ml-1 text-[9.5px] font-semibold tabular-nums text-[#7A6856]">
                              ({Math.round((eq.armorDurability / eq.armorMaxDurability) * 100)}%)
                            </span>
                          ) : null}
                        </button>
                      ) : (
                        <span className="break-words text-[#2D241E]">{chestLabel}</span>
                      )}

                      <span className="text-[#816E5B]">Luvas</span>
                      <span className="break-words text-[#2D241E]">{glovesLabel}</span>

                      <span className="text-[#816E5B]">Botas</span>
                      <span className="break-words text-[#2D241E]">{bootsLabel}</span>

                      <span className="text-[#816E5B]">Costas</span>
                      <span className="break-words text-[#2D241E]">{backLabel}</span>

                      <span className="text-[#816E5B]">Mão Principal</span>
                      {eq?.weaponName ? (
                        <button
                          type="button"
                          onClick={() =>
                            setInspectingItem({
                              name: eq.weaponName ?? equipment.mainHand,
                              rarity: eq.weaponRarity ?? 'Comum',
                              slot: twoHanded
                                ? 'Duas Mãos (Arma)'
                                : 'Mão Principal (Arma)',
                              craftedByName: eq.weaponCraftedBy,
                              requirements: eq.weaponRequirements,
                              bonuses: eq.weaponBonuses ?? {
                                damageBonus:
                                  eq.weaponTier === 'iron'
                                    ? 4
                                    : eq.weaponTier === 'stone'
                                      ? 2
                                      : 1,
                              },
                              durability: eq.weaponDurability,
                              maxDurability: eq.weaponMaxDurability,
                            })
                          }
                          className={`text-left text-[10.5px] font-medium break-words whitespace-normal cursor-pointer hover:underline transition-colors ${
                            eq.weaponRarity === 'Único'
                              ? 'font-bold text-[#B86A0B]'
                              : 'text-[#6B4A24]'
                          }`}
                        >
                          {eq.weaponName}
                          {eq.weaponRarity ? ` [${eq.weaponRarity}]` : ''}
                          {twoHanded ? ' · 2 mãos' : ''}
                          {eq.weaponCraftedBy ? ` · Forjado por ${eq.weaponCraftedBy}` : ''}
                          {typeof eq?.weaponDurability === 'number' && typeof eq?.weaponMaxDurability === 'number' && eq.weaponMaxDurability > 0 ? (
                            <span className="hidden lg:inline ml-1 text-[9.5px] font-semibold tabular-nums text-[#7A6856]">
                              ({Math.round((eq.weaponDurability / eq.weaponMaxDurability) * 100)}%)
                            </span>
                          ) : null}
                        </button>
                      ) : (
                        <span className="break-words text-[#2D241E]">
                          {agent.species === 'goblin' && agent.goblinRole === 'shaman' ? (
                            'Cajado Xamânico (cura + raio esmeralda)'
                          ) : (
                            <>
                              {equipment.mainHand}
                              {twoHanded && (
                                <span className="ml-1 text-[10px] font-semibold text-[#7A5634]">
                                  · 2 mãos
                                </span>
                              )}
                            </>
                          )}
                        </span>
                      )}

                      <span className="text-[#816E5B]">Mão Secund.</span>
                      {eq?.hasShield && !twoHanded && agent.species !== 'goblin' ? (
                        <button
                          type="button"
                          onClick={() =>
                            setInspectingItem({
                              name: offHandLabel,
                              rarity: eq.shieldRarity ?? 'Comum',
                              slot: 'Mão Secundária (Escudo)',
                              craftedByName: eq.shieldCraftedBy,
                              requirements: eq.shieldRequirements,
                              bonuses: eq.shieldBonuses ?? {
                                armorClassBonus:
                                  eq.shieldKind === 'buckler' ||
                                  eq.shieldSpriteKey === 'offhand_buckler'
                                    ? 1
                                    : 2,
                              },
                              durability: eq.shieldDurability,
                              maxDurability: eq.shieldMaxDurability,
                            })
                          }
                          className="text-left text-[10.5px] font-medium text-[#6B4A24] break-words cursor-pointer hover:underline transition-colors"
                        >
                          {offHandLabel}
                          {eq.shieldCraftedBy ? (
                            <span className="hidden lg:inline"> · Forjado por {eq.shieldCraftedBy}</span>
                          ) : null}
                          {typeof eq?.shieldDurability === 'number' && typeof eq?.shieldMaxDurability === 'number' && eq.shieldMaxDurability > 0 ? (
                            <span className="hidden lg:inline ml-1 text-[9.5px] font-semibold tabular-nums text-[#7A6856]">
                              ({Math.round((eq.shieldDurability / eq.shieldMaxDurability) * 100)}%)
                            </span>
                          ) : null}
                        </button>
                      ) : (
                        <span
                          className={`break-words ${
                            twoHanded ? 'italic text-[#7A6248]' : 'text-[#2D241E]'
                          }`}
                        >
                          {offHandLabel}
                        </span>
                      )}

                      {eq?.weaponRequirements &&
                        formatEquipRequirements(eq.weaponRequirements) && (
                          <>
                            <span className="text-[#816E5B]">Exigência</span>
                            <span className="break-words text-[10px] font-semibold text-[#7A5634]">
                              {formatEquipRequirements(eq.weaponRequirements)}
                            </span>
                          </>
                        )}
                      {eq?.specialItem && (
                        <>
                          <span className="text-[#816E5B]">Relíquia</span>
                          <button
                            type="button"
                            onClick={() => setInspectingItem(eq.specialItem!)}
                            className="break-words text-left font-semibold text-[#8A4D2B] cursor-pointer hover:underline transition-colors"
                          >
                            {eq.specialItem.name}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })()}
              </div>
            </div>
          )}

          {activeTab === 'relacoes' && (
            <div
              className="divide-y divide-[#E7DAC1] border-y border-[#E4D7BE] py-0.5"
              role="tabpanel"
              aria-label="Relações e família"
            >
              {clanInfo ? (
                <div className="py-1.5 text-xs space-y-1.5" data-testid="inspector-clan-section">
                  <div className="flex items-center justify-between gap-2">
                    <span className="shrink-0 font-medium text-[#7A6856]">Clã</span>
                    <button
                      type="button"
                      onClick={() => setInspectingClan(clanInfo.clan)}
                      className="flex items-center gap-1.5 min-w-0 hover:underline cursor-pointer text-left"
                      title="Ver detalhes do Clã"
                    >
                      <ClanCrestSvg
                        crest={clanInfo.clan.crest}
                        size={18}
                        title={clanInfo.clan.name}
                      />
                      <span className="truncate font-semibold text-[#2D241E]">
                        {clanInfo.clan.name}
                      </span>
                      <span className="shrink-0 text-[10px] font-semibold text-[#8A4D2B]">
                        · {clanInfo.roleLabel}
                      </span>
                    </button>
                  </div>
                  {clanInfo.originClanName && (
                    <div className="text-right text-[10px] italic text-[#7A6856]">
                      Ramo dissidente da {clanInfo.originClanName}
                    </div>
                  )}
                  {clanInfo.members.length > 0 && (
                    <div className="flex flex-wrap justify-end gap-1">
                      {clanInfo.members.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => onSelectAgent(item.id)}
                          className="rounded-md border border-[#D8C9AE] bg-[#F2E9D6] px-2 py-0.5 text-[11px] font-semibold text-[#2D241E] transition-colors hover:bg-[#E6D9BE] cursor-pointer"
                        >
                          {item.name}
                          {item.detail ? ` (${item.detail})` : ''}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : agent.species === 'goblin' ? (
                <div className="flex items-baseline justify-between gap-2 py-1.5 text-xs">
                  <span className="shrink-0 font-medium text-[#7A6856]">Tribo</span>
                  <span className="text-right font-semibold text-[#496A34]">
                    {goblinCamp?.name ?? 'Bando nômade'}
                  </span>
                </div>
              ) : (
                <div className="flex items-baseline justify-between gap-2 py-1.5 text-xs">
                  <span className="shrink-0 font-medium text-[#7A6856]">Clã</span>
                  <span className="text-right text-[#92806C]">Sem clã</span>
                </div>
              )}
              <RelationRow
                label="Pais"
                links={relations?.parents ?? []}
                emptyText="Fundador do vale"
                onSelectAgent={onSelectAgent}
              />
              <RelationRow
                label="Parceiro(a)"
                links={relations?.partner ? [relations.partner] : []}
                emptyText="Solteiro(a)"
                onSelectAgent={onSelectAgent}
              />
              <RelationRow
                label="Filhos"
                links={relations?.children ?? []}
                emptyText="Sem filhos ainda"
                onSelectAgent={onSelectAgent}
              />
              <RelationRow
                label="Melhor amigo"
                links={relations?.bestFriend ? [relations.bestFriend] : []}
                emptyText="Fazendo amizades"
                onSelectAgent={onSelectAgent}
              />
              <RelationRow
                label="Rival"
                links={relations?.rival ? [relations.rival] : []}
                emptyText="Nenhum rival"
                onSelectAgent={onSelectAgent}
              />
              {agent.bondMemories && agent.bondMemories.length > 0 && (
                <div className="py-1.5 text-[11px]" data-testid="inspector-bond-memories">
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#7A6856]">
                    Memórias de vínculo
                  </div>
                  <ul className="space-y-1">
                    {agent.bondMemories.slice(0, 4).map((m, idx) => {
                      const target = world?.agents.find((a) => a.id === m.t);
                      return (
                        <li
                          key={`${m.t}_${m.k}_${idx}`}
                          className="flex items-baseline justify-between gap-2 text-[#43362B]"
                        >
                          <span className="truncate">
                            {getBondMemoryLabel(m.k, target?.name)}
                          </span>
                          <span className="shrink-0 text-[10px] tabular-nums text-[#85725F]">
                            D{m.d}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {(relations?.knownLinks?.length ?? 0) > 0 && (
                <div
                  className="py-2 space-y-1.5"
                  data-testid="inspector-desktop-relations"
                >
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-[#7A6856]">
                    Afinidades Conhecidas ({relations!.knownLinks!.length})
                  </div>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-3 gap-y-1.5 max-h-48 overflow-y-auto lg:max-h-none lg:overflow-visible pr-0.5 lg:pr-0">
                    {relations!.knownLinks!.map((link) => {
                      const clamped = Math.max(-100, Math.min(100, link.affinity));
                      const pct = Math.round(Math.abs(clamped) / 2);
                      const isPositive = clamped >= 0;
                      return (
                        <div
                          key={link.id}
                          className="rounded-md border border-[#E4D7BE] bg-[#F5EFE0]/70 px-2 py-1 text-[10.5px]"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <button
                              type="button"
                              onClick={() => onSelectAgent(link.id)}
                              className={`truncate font-semibold hover:underline cursor-pointer ${
                                link.alive ? 'text-[#2D241E]' : 'text-[#85725F] line-through'
                              }`}
                            >
                              {link.name}
                            </button>
                            <span
                              className={`shrink-0 font-bold tabular-nums ${
                                clamped <= -20
                                  ? 'text-[#A63D2F]'
                                  : clamped >= 20
                                    ? 'text-[#3F7A48]'
                                    : 'text-[#6B5A49]'
                              }`}
                            >
                              {clamped > 0 ? `+${Math.round(clamped)}` : Math.round(clamped)}
                            </span>
                          </div>
                          <div className="relative mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#E3D7C0]">
                            <div className="absolute left-1/2 top-0 h-full w-px bg-[#9C8B74]" />
                            {clamped !== 0 && (
                              <div
                                className={`absolute top-0 h-full ${
                                  isPositive ? 'bg-[#4E8B52]' : 'bg-[#B84638]'
                                }`}
                                style={
                                  isPositive
                                    ? { left: '50%', width: `${pct}%` }
                                    : { right: '50%', width: `${pct}%` }
                                }
                              />
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-1 text-[9.5px] text-[#7A6856]">
                            <span className="truncate capitalize">
                              {link.relation === 'stranger'
                                ? 'Conhecido'
                                : link.relation === 'friend'
                                  ? 'Amigo'
                                  : link.relation === 'rival'
                                    ? 'Rival'
                                    : link.relation === 'partner'
                                      ? 'Parceiro(a)'
                                      : link.relation === 'family'
                                        ? 'Família'
                                        : link.relation}
                            </span>
                            {link.lastFriction ? (
                              <span
                                className="shrink-0 font-medium text-[#9A3A2C]"
                                title={`Último atrito no dia ${link.lastFriction.day}`}
                              >
                                {getFrictionLabel(link.lastFriction.code)} · D{link.lastFriction.day}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'diario' && (
            <div
              className="border-y border-[#E4D7BE] py-1.5"
              role="tabpanel"
              aria-label="Diário vivo do habitante"
            >
              <ul
                className="warm-scroll max-h-[195px] divide-y divide-[#E7DAC1] overflow-y-auto pr-1 text-xs"
                data-testid="inspector-diary-list"
              >
                {agent.diary.length === 0 ? (
                  <li className="py-2 text-[#7A6856]">
                    Nenhuma memória registrada ainda.
                  </li>
                ) : (
                  agent.diary.map((entry) => (
                    <li key={entry.id} className="py-1.5 leading-snug">
                      <div className="text-[10px] font-medium text-[#85725F] tabular-nums">
                        Ano {entry.year} · {entry.season} · Dia {entry.day}
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#2D241E]">{entry.text}</p>
                    </li>
                  ))
                )}
              </ul>
            </div>
          )}
          </div>

          {/* Rodapé do Inspetor: Botão único Seguir (v0.41.2) ou Dispensar Memorial (falecido) */}
          <div className="shrink-0 pt-2 border-t border-[#E4D7BE]/60">
          {agent.alive ? (
            <button
              type="button"
              disabled={Boolean(agent.inDungeonId)}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleFollow();
              }}
              aria-pressed={isFollowing}
              data-testid="follow-unified-btn"
              className={`flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-45 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C25934] ${
                isFollowing
                  ? 'bg-[#C25934] text-[#FFFDF8] hover:bg-[#AA4B2A]'
                  : 'border border-[#C78F6B] bg-[#F4E3CE] text-[#6F3318] hover:bg-[#ECD4B6]'
              }`}
            >
              {isFollowing ? (
                <Unlock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {agent.inDungeonId
                  ? 'Em masmorra'
                  : isFollowing
                    ? 'Parar de Seguir'
                    : 'Seguir'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onDismissMemorial(agent.id);
              }}
              data-testid="dismiss-memorial-btn"
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#D4C3A3] bg-[#F1E8D5] px-3 py-1.5 text-xs font-semibold text-[#2D241E] transition-colors hover:bg-[#E7DBC0] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C25934]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Dispensar da Barra</span>
            </button>
          )}
          </div>
        </div>
      ) : structure ? (
        <div className="space-y-3">
          {/* Cabeçalho da Estrutura */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#C9B390] bg-[#EDE5D2] text-[#B85832]">
                {structure.kind === 'campfire' ? (
                  <Flame className="h-5 w-5" aria-hidden="true" />
                ) : structure.kind === 'water_well' ? (
                  <Droplets className="h-5 w-5 text-[#437B96]" aria-hidden="true" />
                ) : structure.kind === 'market_stall' ? (
                  <Store className="h-5 w-5 text-[#A56A24]" aria-hidden="true" />
                ) : structure.kind === 'blacksmith_forge' ? (
                  <Hammer className="h-5 w-5 text-[#8A4D2B]" aria-hidden="true" />
                ) : structure.kind === 'adventurer_guild' ? (
                  <Compass className="h-5 w-5 text-[#3A5A8C]" aria-hidden="true" />
                ) : structure.kind === 'herbalist_hut' ? (
                  <Leaf className="h-5 w-5 text-[#3B8258]" aria-hidden="true" />
                ) : structure.kind === 'watchtower_wood' ? (
                  <Shield className="h-5 w-5 text-[#9A5B25]" aria-hidden="true" />
                ) : structure.kind === 'outpost_shelter' ? (
                  <Tent className="h-5 w-5 text-[#7A5434]" aria-hidden="true" />
                ) : structure.kind === 'memorial_family_tomb' ? (
                  <Skull className="h-5 w-5 text-[#8B6B3E]" aria-hidden="true" />
                ) : structure.kind === 'memorial_gravestone' ? (
                  <Skull className="h-5 w-5 text-[#66635C]" aria-hidden="true" />
                ) : structure.kind === 'goblin_cage' ? (
                  <Shield className="h-5 w-5 text-[#8C3D28]" aria-hidden="true" />
                ) : structure.kind === 'goblin_tent' ? (
                  <Tent className="h-5 w-5 text-[#587439]" aria-hidden="true" />
                ) : structure.kind === 'goblin_banner' ? (
                  <Flag className="h-5 w-5 text-[#9E342A]" aria-hidden="true" />
                ) : structure.kind === 'goblin_totem' ? (
                  <Skull className="h-5 w-5 text-[#496A34]" aria-hidden="true" />
                ) : structure.kind === 'clan_banner' ? (
                  <Flag className="h-5 w-5 text-[#B4532A]" aria-hidden="true" />
                ) : structure.kind === 'faith_shrine' ? (
                  <Sparkles
                    className={`h-5 w-5 ${
                      structure.shrineAspect === 'flame'
                        ? 'text-[#B84C28]'
                        : structure.shrineAspect === 'nature'
                          ? 'text-[#3B7A4B]'
                          : structure.shrineAspect === 'shadow'
                            ? 'text-[#5A4B88]'
                            : 'text-[#A57A25]'
                    }`}
                    aria-hidden="true"
                  />
                ) : (
                  <Home className="h-5 w-5" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0">
                <h2
                  className="font-display truncate text-lg font-bold leading-tight text-[#2D241E]"
                  data-testid="inspector-name"
                >
                  {structure.kind === 'house'
                    ? getRacialHouseTitle(village?.race, structure.level, structure.name)
                    : structure.name}
                </h2>
                <p className="mt-0.5 text-xs text-[#6B5A49]">
                  {structure.kind === 'campfire'
                    ? village?.name ?? 'Centro da aldeia'
                    : structure.kind === 'water_well'
                      ? structure.complete
                        ? 'Água limpa · Irriga canteiros próximos'
                        : `Obra do poço · ${Math.round(structure.buildProgress)}%`
                      : structure.kind === 'market_stall'
                        ? structure.complete
                          ? 'Comércio local · Suprimentos e equipamentos'
                          : `Obra da barraquinha · ${Math.round(structure.buildProgress)}%`
                        : structure.kind === 'blacksmith_forge'
                          ? structure.complete
                            ? structure.level >= 2
                              ? 'Forja Rúnica · Nível 2 · Aço e Cristal Arcano'
                              : 'Forja da Aldeia · Nível 1 · Ferro e Reparos'
                            : structure.upgrading
                              ? `Ampliando para Forja Nível ${structure.targetLevel} · ${Math.round(structure.buildProgress)}%`
                              : `Obra da forja · ${Math.round(structure.buildProgress)}%`
                          : structure.kind === 'adventurer_guild'
                            ? structure.complete
                              ? structure.level >= 2
                                ? 'Salão da Guilda · Nível 2 · Grupos T3 e Cofre'
                                : 'Guilda dos Aventureiros · Nível 1 · Mural'
                              : structure.upgrading
                                ? `Ampliando para Salão da Guilda · ${Math.round(structure.buildProgress)}%`
                                : `Obra da guilda · ${Math.round(structure.buildProgress)}%`
                            : structure.kind === 'herbalist_hut'
                              ? structure.complete
                                ? 'Botica do Ervanário · Remédios naturais e tratamento'
                                : `Obra da botica · ${Math.round(structure.buildProgress)}%`
                              : structure.kind === 'watchtower_wood'
                                ? structure.complete
                                  ? 'Torre de Vigia · Alerta antecipado de ameaças'
                                  : `Obra da torre · ${Math.round(structure.buildProgress)}%`
                                : structure.kind === 'outpost_shelter'
                                  ? structure.complete
                                    ? 'Posto Avançado · Abrigo seguro de expedições'
                                    : `Obra do posto · ${Math.round(structure.buildProgress)}%`
                                  : structure.kind === 'memorial_family_tomb'
                                    ? 'Jazigo da Família · Descanso eterno da linhagem'
                                    : structure.kind === 'memorial_gravestone'
                                      ? 'Lápide Comum dos Viajantes · Memória dos caídos'
                                      : structure.kind === 'goblin_cage'
                              ? `${goblinCampBiomeName ?? 'Terras Periféricas'} · Cativeiro Goblin`
                              : structure.kind === 'goblin_tent'
                                ? structure.complete
                                  ? `Tenda Goblin · ${goblinCamp?.name ?? 'Acampamento Goblin'}`
                                  : `Obra da tenda · ${Math.round(structure.buildProgress)}%`
                                : structure.kind === 'goblin_banner'
                                  ? `${goblinCampBiomeName ?? 'Terras Periféricas'} · Facção Goblin`
                                  : structure.kind === 'goblin_totem'
                                    ? `${goblinCampBiomeName ?? 'Terras Periféricas'} · Totem Tribal Goblin`
                                    : structure.kind === 'clan_banner'
                                      ? 'Marco heráldico de clã · Praça da aldeia'
                                      : structure.kind === 'faith_shrine'
                                        ? structure.complete
                                          ? `Santuário da Fé · ${
                                              structure.shrineAspect
                                                ? LOST_GOD_STATUE_CATALOG[structure.shrineAspect].aspectLabel
                                                : 'Culto local'
                                            }`
                                          : `Obra do santuário · ${Math.round(structure.buildProgress)}%`
                                        : structure.complete
                                          ? getRacialHouseLabel(village?.race, structure.level)
                                          : structure.upgrading
                                            ? `Reforma para Nível ${structure.targetLevel} · ${Math.round(structure.buildProgress)}%`
                                            : `Em construção (${structure.targetLevel === 1 ? 'Nível 1' : `Nível ${structure.targetLevel}`}) · ${Math.round(structure.buildProgress)}%`}
                </p>
                {village && isRealmOwnedStructureKind(structure.kind) && (() => {
                  const realmIdentity = getVillageRealmIdentity(village, world?.villages);
                  return (
                    <p
                      className="mt-0.5 flex items-center gap-1.5 text-[11px] font-medium text-[#5C4B3C]"
                      data-testid="structure-realm-owner"
                    >
                      <span
                        className="h-2 w-2 shrink-0 rounded-full border"
                        style={{
                          backgroundColor: realmIdentity.primaryHex,
                          borderColor: realmIdentity.borderHex,
                        }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{village.name}</span>
                    </p>
                  );
                })()}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar inspetor"
              className="flex h-11 w-11 sm:h-7 sm:w-7 -my-2 -mr-2 sm:m-0 shrink-0 items-center justify-center rounded-md text-[#6B5A49] transition-colors hover:bg-[#EAE0C8] hover:text-[#2D241E] cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {structure.kind !== 'campfire' && !structure.complete && (
            <NeedBar
              label={structure.upgrading ? 'Progresso da reforma' : 'Progresso da obra'}
              value={structure.buildProgress}
              statusText={structure.upgrading ? 'Evoluindo' : 'Construindo'}
              barColor="#C48832"
            />
          )}

          {structure.kind === 'campfire' && village && (
            <div className="border-y border-[#E4D7BE] py-2.5 text-xs text-[#5C4B3C] space-y-2.5">
              {/* v0.36.11: 2 mini-abas compactas (Reino | Diário) alinhadas ao padrão da ficha de agente */}
              <div
                role="tablist"
                aria-label="Seções do reino"
                className="grid grid-cols-2 gap-1 rounded-lg border border-[#DECFAF] bg-[#EFE6D2] p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={campfireTab === 'reino'}
                  data-testid="campfire-tab-reino"
                  onClick={() => setCampfireTab('reino')}
                  className={`flex items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    campfireTab === 'reino'
                      ? 'bg-[#FAF5E8] text-[#2D241E] shadow-xs'
                      : 'text-[#6B5A49] hover:text-[#2D241E]'
                  }`}
                >
                  <Crown className="h-3 w-3" aria-hidden="true" />
                  <span>Reino</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={campfireTab === 'diario'}
                  data-testid="campfire-tab-diario"
                  onClick={() => setCampfireTab('diario')}
                  className={`flex items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    campfireTab === 'diario'
                      ? 'bg-[#FAF5E8] text-[#2D241E] shadow-xs'
                      : 'text-[#6B5A49] hover:text-[#2D241E]'
                  }`}
                >
                  <BookOpen className="h-3 w-3" aria-hidden="true" />
                  <span>Diário ({village.history?.length ?? 0})</span>
                </button>
              </div>

              {campfireTab === 'diario' ? (
                <div className="space-y-2" data-testid="campfire-kingdom-diary">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#2D241E]">{village.name}</span>
                    <span className="text-[10px] font-medium text-[#7A6248]">
                      Fundada no Ano {village.foundedYear ?? 1}
                    </span>
                  </div>
                  <div className="max-h-52 overflow-y-auto warm-scroll rounded-lg border border-[#DECFA9] bg-[#FDFBF7] p-2 space-y-1.5">
                    {(!village.history || village.history.length === 0) ? (
                      <p className="text-[11px] italic text-[#8C7A6B]">
                        Nenhum marco histórico registrado ainda para {village.name}.
                      </p>
                    ) : (
                      [...village.history].reverse().map((entry, idx) => (
                        <div
                          key={idx}
                          className="flex items-start gap-1.5 text-[11px] leading-snug text-[#3C2F26]"
                        >
                          <span className="shrink-0 font-bold text-[#A27228]">•</span>
                          <span>{entry}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : (
                <>
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#2D241E]">{village.name}</span>
                  <span className="text-[10px] font-medium text-[#7A6248]">
                    Fundada no Ano {village.foundedYear ?? 1}
                    {(village.claimedChunks?.length ?? 0) > 1
                      ? ` · ${village.claimedChunks?.length} territórios`
                      : ''}
                  </span>
                </div>
                {village.parentVillageId && (() => {
                  const parentVillage = (world?.villages ?? []).find(
                    (v) => v.id === village.parentVillageId
                  );
                  return (
                    <p className="text-[11px] font-medium text-[#8C5B32]">
                      Fundada por cisão de {parentVillage?.name ?? 'outra aldeia'}
                    </p>
                  );
                })()}
                <p>Ponto de encontro, calor noturno e depósito coletivo da aldeia.</p>
                <p className="font-semibold text-[#2D241E] tabular-nums">
                  Estoque: {Math.round(village.food)} comida · {Math.round(village.wood)} madeira
                  {(village.pelts ?? 0) > 0 ? ` · ${Math.round(village.pelts ?? 0)} peles` : ''}
                </p>
                {village.materials &&
                  ALL_BIOME_MATERIAL_IDS.some((k) => (village.materials?.[k] ?? 0) > 0) && (
                    <p className="text-[11px] text-[#6B5A49] tabular-nums">
                      Materiais:{' '}
                      {ALL_BIOME_MATERIAL_IDS.filter((k) => (village.materials?.[k] ?? 0) > 0)
                        .map((k) => `${getMaterialLabel(k)} ×${village.materials?.[k]}`)
                        .join(' · ')}
                    </p>
                  )}
              </div>

              {(() => {
                const council = village.council;
                const allAgents = world?.agents ?? [];
                const allClans = world?.clans ?? [];
                const resolveLivingAgent = (id: string | null | undefined) =>
                  id ? allAgents.find((a) => a.id === id && a.alive) ?? null : null;
                const chief = resolveLivingAgent(council?.chiefAgentId);
                const marshal = resolveLivingAgent(council?.marshalAgentId);
                const treasurer = resolveLivingAgent(council?.treasurerAgentId);
                const chiefClan = council?.chiefClanId
                  ? allClans.find((c) => c.id === council.chiefClanId) ?? null
                  : null;
                const focusLabel = getVillageCouncilFocusLabel(council?.rulingFocus ?? 'balanced');
                const rivalClans = allClans
                  .filter(
                    (c) =>
                      !c.extinct &&
                      (c.villageId === village.id ||
                        (!c.villageId && village.id === world?.villages[0]?.id)) &&
                      ((c.rivalryScore ?? 0) >= 25 || Boolean(c.rivalClanId))
                  )
                  .sort((a, b) => (b.rivalryScore ?? 0) - (a.rivalryScore ?? 0));

                return (
                  <div
                    className="rounded-lg border border-[#DECFA9] bg-[#F6EFE0] p-2 space-y-2"
                    data-testid="inspector-village-council"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-bold text-[#2D241E]">
                        <Crown className="h-3.5 w-3.5 text-[#B87C22] shrink-0" aria-hidden="true" />
                        <span>Conselho da Vila</span>
                      </div>
                      <span className="text-[10px] font-semibold text-[#7A5B2C] tabular-nums">
                        Eleição: Ano {council?.nextElectionYear ?? 2}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] rounded-md border border-[#E5D8BE] bg-[#FAF5E8] px-2 py-1">
                      <span className="text-[#6B5A49]">Foco de Governo</span>
                      <span className="font-semibold text-[#2D241E]">{focusLabel}</span>
                    </div>

                    {(() => {
                      const livingProphet = allAgents.find(
                        (a) =>
                          a.alive &&
                          a.species === 'human' &&
                          (a.villageId ?? world?.villages[0]?.id) === village.id &&
                          isSacredProphet(a)
                      );
                      const faithAspect =
                        village.primaryFaith ??
                        livingProphet?.prophet?.aspect ??
                        village.discoveredStatues?.[0] ??
                        null;
                      const shrine = (world?.structures ?? []).find(
                        (s) => s.villageId === village.id && s.kind === 'faith_shrine'
                      );
                      const shrineDivergent = Boolean(
                        shrine &&
                          village.primaryFaith &&
                          shrine.shrineAspect &&
                          shrine.shrineAspect !== village.primaryFaith
                      );
                      const dispute = council?.lastFaithDispute;
                      const showDispute =
                        Boolean(dispute) &&
                        Boolean(world) &&
                        (world?.time.totalDays ?? 0) - (dispute?.day ?? -999) <=
                          FAITH_DISPUTE_UI_RECENCY_DAYS;
                      const tension = Math.max(0, Math.min(3, council?.faithTension ?? 0));
                      const diplomacyEntries = Object.values(world?.diplomacy ?? {}).filter(
                        (r) => r.villageAId === village.id || r.villageBId === village.id
                      );
                      const holyWarRel = diplomacyEntries.find(
                        (r) => r.state === 'war' && r.holyWar
                      );
                      const pendingRel = diplomacyEntries.find(
                        (r) =>
                          r.pendingSacredCouncilReview &&
                          (!r.pendingSacredVillageId || r.pendingSacredVillageId === village.id)
                      );
                      const recentSacredRel = diplomacyEntries.find(
                        (r) =>
                          r.lastSacredIncidentDay !== undefined &&
                          (world?.time.totalDays ?? 0) - r.lastSacredIncidentDay <=
                            FAITH_DISPUTE_UI_RECENCY_DAYS
                      );
                      if (
                        !faithAspect &&
                        !shrine &&
                        !showDispute &&
                        tension <= 0 &&
                        !holyWarRel &&
                        !pendingRel &&
                        !recentSacredRel
                      ) {
                        return null;
                      }
                      const shrineStatusLabel = !shrine
                        ? 'Sem santuário'
                        : shrineDivergent && shrine.shrineAspect
                          ? `Santuário divergente (${LOST_GOD_STATUE_CATALOG[shrine.shrineAspect].aspectLabel})`
                          : shrine.complete
                            ? 'Santuário ativo'
                            : `Santuário ${Math.round(shrine.buildProgress)}%`;
                      return (
                        <div
                          className="rounded-md border border-[#E2D4B5] bg-[#FBF6EA] px-2 py-1.5 space-y-1 text-[10.5px]"
                          data-testid="inspector-council-faith"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="inline-flex items-center gap-1 font-semibold text-[#4A3B2B]">
                              <Sparkles
                                className={`h-3 w-3 shrink-0 ${
                                  faithAspect === 'flame'
                                    ? 'text-[#B84C28]'
                                    : faithAspect === 'nature'
                                      ? 'text-[#3B7A4B]'
                                      : faithAspect === 'shadow'
                                        ? 'text-[#5A4B88]'
                                        : 'text-[#A57A25]'
                                }`}
                                aria-hidden="true"
                              />
                              <span>
                                {faithAspect
                                  ? `Fé: ${LOST_GOD_STATUE_CATALOG[faithAspect].aspectLabel}`
                                  : 'Sem fé ancorada'}
                              </span>
                            </span>
                            <span
                              className={`text-[10px] font-medium ${
                                shrineDivergent ? 'text-[#9B3B2B]' : 'text-[#7A6856]'
                              }`}
                            >
                              {shrineStatusLabel}
                            </span>
                          </div>
                          {showDispute && dispute && (
                            <div className="border-t border-[#EAE0C8] pt-1 leading-snug text-[#4F4032]">
                              <div className="font-semibold">
                                Profeta × Conselho:{' '}
                                <span
                                  className={
                                    dispute.outcome === 'yielded'
                                      ? 'text-[#2D6248]'
                                      : 'text-[#9B3B2B]'
                                  }
                                >
                                  {dispute.outcome === 'yielded'
                                    ? 'Cedeu'
                                    : `Resistiu · Tensão ${tension}/3`}
                                </span>
                              </div>
                              <div className="truncate text-[10px] text-[#6B5A49]" title={dispute.reason}>
                                {dispute.reason}
                              </div>
                            </div>
                          )}
                          {(holyWarRel || pendingRel || recentSacredRel) && (
                            <div
                              className="border-t border-[#EAE0C8] pt-1 text-[10px] font-medium text-[#7A3524] truncate"
                              data-testid="inspector-sacred-geopolitics"
                            >
                              {holyWarRel
                                ? 'Guerra Santa ativa'
                                : pendingRel
                                  ? 'Agravante sagrado · aguardando avaliação do Conselho'
                                  : 'Tensão sagrada recente (Terra Santa/profanação)'}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    <div className="space-y-1 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#6B5A49] shrink-0">Chefe</span>
                        <div className="flex items-center gap-1.5 min-w-0">
                          {chiefClan && <ClanCrestSvg crest={chiefClan.crest} size={14} />}
                          {chief ? (
                            <button
                              type="button"
                              onClick={() => onSelectAgent(chief.id)}
                              className="truncate font-semibold text-[#2D241E] hover:text-[#C25934] hover:underline cursor-pointer"
                            >
                              {chief.name}
                            </button>
                          ) : (
                            <span className="text-[#8C7A6B] italic">Vago</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#6B5A49] shrink-0">Marechal</span>
                        {marshal ? (
                          <button
                            type="button"
                            onClick={() => onSelectAgent(marshal.id)}
                            className="truncate font-semibold text-[#2D241E] hover:text-[#C25934] hover:underline cursor-pointer"
                            title="Bônus ativo na milícia e alerta defensivo"
                          >
                            {marshal.name}
                          </button>
                        ) : (
                          <span className="text-[#8C7A6B] italic">Vago</span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#6B5A49] shrink-0">Tesoureiro</span>
                        {treasurer ? (
                          <button
                            type="button"
                            onClick={() => onSelectAgent(treasurer.id)}
                            className="truncate font-semibold text-[#2D241E] hover:text-[#C25934] hover:underline cursor-pointer"
                            title="Melhora preços com a Caravana e acelera a Forja"
                          >
                            {treasurer.name}
                          </button>
                        ) : (
                          <span className="text-[#8C7A6B] italic">Vago</span>
                        )}
                      </div>
                    </div>

                    {rivalClans.length > 0 && (
                      <div className="border-t border-[#E4D7BE] pt-1.5 space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-[#8C4A32]">
                          Tensão entre Dinastias
                        </div>
                        {rivalClans.slice(0, 3).map((clan) => {
                          const rivalTarget = clan.rivalClanId
                            ? allClans.find((c) => c.id === clan.rivalClanId)
                            : null;
                          const score = Math.round(clan.rivalryScore ?? 0);
                          return (
                            <div
                              key={clan.id}
                              className="flex items-center justify-between gap-2 text-[11px]"
                            >
                              <div className="flex items-center gap-1 min-w-0">
                                <ClanCrestSvg crest={clan.crest} size={13} />
                                <span className="truncate font-medium text-[#2D241E]">
                                  {clan.surname}
                                  {rivalTarget ? ` × ${rivalTarget.surname}` : ''}
                                </span>
                              </div>
                              <span
                                className={`shrink-0 font-semibold tabular-nums ${
                                  score >= 65 ? 'text-[#B43D2C]' : 'text-[#8C5B32]'
                                }`}
                              >
                                {score}%
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Fase 5C: Relações & Raça */}
              {(() => {
                const race = village.race ?? 'human';
                const profile = RACE_PROFILES[race] ?? RACE_PROFILES.human;
                const otherVillages = (world?.villages ?? []).filter((v) => v.id !== village.id);

                return (
                  <div
                    className="rounded-lg border border-[#DECFA9] bg-[#F6EFE0] p-2 space-y-2 text-xs"
                    data-testid="inspector-village-diplomacy"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-bold text-[#2D241E]">
                        <Users className="h-3.5 w-3.5 text-[#6B5A49] shrink-0" aria-hidden="true" />
                        <span>Relações & Raça</span>
                      </div>
                      <span
                        className="rounded px-2 py-0.5 text-[10px] font-bold text-white shadow-xs"
                        style={{ backgroundColor: profile.badgeColor }}
                      >
                        {profile.label}
                      </span>
                    </div>

                    <div className="space-y-0.5 text-[11px] text-[#6B5A49]">
                      <div>
                        <span className="font-medium text-[#2D241E]">Especialidade: </span>
                        <span className="capitalize">{profile.tradeSpecialty}</span> · {profile.bonusDescription}
                      </div>
                      <div>
                        <span className="font-medium text-[#2D241E]">{profile.traitName}: </span>
                        <span>{profile.traitSummary}</span>
                      </div>
                    </div>

                    {otherVillages.length > 0 ? (
                      <div className="border-t border-[#E4D7BE] pt-1.5 space-y-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-[#7A6248]">
                          Tratados Regionais
                        </div>
                        {otherVillages.map((otherV) => {
                          const rel = world ? getReadOnlyDiplomaticRelation(world, village.id, otherV.id) : null;
                          const state = rel?.state ?? 'neutral';
                          const trust = rel?.trust ?? 0;
                          const isHolyWar = state === 'war' && Boolean(rel?.holyWar);
                          const hasSacredLand = world
                            ? findSacredLandDisputes(world, village, otherV).length > 0
                            : false;
                          const stateBadges: Record<
                            DiplomaticState,
                            { label: string; bg: string; text: string }
                          > = {
                            neutral: { label: 'Neutro', bg: 'bg-[#E8DFC9]', text: 'text-[#5C4B3C]' },
                            trade_pact: { label: 'Pacto Comercial', bg: 'bg-[#D4EDDA]', text: 'text-[#155724]' },
                            defensive_alliance: { label: 'Aliança Defensiva', bg: 'bg-[#D1ECF1]', text: 'text-[#0C5460]' },
                            war: { label: 'Em Guerra', bg: 'bg-[#F8D7DA]', text: 'text-[#721C24]' },
                          };
                          const badge = isHolyWar
                            ? { label: 'Guerra Santa', bg: 'bg-[#F5D2CC]', text: 'text-[#7A1F16]' }
                            : stateBadges[state];
                          const otherRaceProfile = RACE_PROFILES[otherV.race ?? 'human'] ?? RACE_PROFILES.human;

                          return (
                            <div
                              key={otherV.id}
                              className="rounded border border-[#E5D8BE] bg-[#FAF5E8] px-2 py-1 space-y-1 text-[11px]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-semibold text-[#2D241E] truncate">{otherV.name}</span>
                                  <span
                                    className="shrink-0 rounded px-1 py-0.2 text-[8.5px] font-bold text-white"
                                    style={{ backgroundColor: otherRaceProfile.badgeColor }}
                                  >
                                    {otherRaceProfile.label}
                                  </span>
                                </div>
                                <span
                                  className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${badge.bg} ${badge.text}`}
                                >
                                  {badge.label}
                                </span>
                              </div>
                              {hasSacredLand && (
                                <div className="flex items-center gap-1 text-[9.5px] font-semibold text-[#8E3526]">
                                  <Sparkles className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                                  <span>Disputa de Terra Santa</span>
                                </div>
                              )}
                              <div className="flex items-center justify-between text-[10px] text-[#7A6248]">
                                <span>Confiança: <b className="tabular-nums font-semibold">{trust > 0 ? `+${trust}` : trust}</b></span>
                                {state === 'war' && rel && (
                                  <span className="text-[#A93226] font-semibold tabular-nums">
                                    Exaustão: {Math.round(rel.warExhaustion)}%
                                  </span>
                                )}
                                {rel && rel.truceUntilDay > (world?.time.totalDays ?? 0) && (
                                  <span className="text-[#2E86C1] font-medium">
                                    Trégua ({rel.truceUntilDay - (world?.time.totalDays ?? 0)}d)
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[11px] text-[#8C7A6B] italic">Nenhuma outra aldeia no vale ainda.</p>
                    )}
                  </div>
                );
              })()}
                </>
              )}
            </div>
          )}

          {structure.kind === 'water_well' && structure.complete && (
            <div className="border-y border-[#E4D7BE] py-2.5 text-xs text-[#5C4B3C] space-y-1">
              <p>Água fresca para toda a praça da aldeia.</p>
              <p className="font-medium text-[#2D241E]">
                Acelera o cultivo em hortas próximas e melhora o descanso ao redor.
              </p>
            </div>
          )}

          {structure.kind === 'blacksmith_forge' && structure.complete && (
            <div className="border-y border-[#E4D7BE] py-2.5 text-xs text-[#5C4B3C] space-y-1">
              <p>
                {structure.level >= 2
                  ? 'Forja Rúnica capaz de forjar aço temperado, equipamentos raros e peças lendárias.'
                  : 'Forja artesanal que produz armas/armaduras de ferro e realiza reparos rápidos.'}
              </p>
              <p className="font-medium text-[#2D241E]">
                Peças forjadas são expostas na Barraquinha do Mercador com assinatura do Ferreiro.
              </p>
            </div>
          )}

          {structure.kind === 'herbalist_hut' && structure.complete && (
            <div
              className="border-y border-[#E4D7BE] py-2.5 text-xs text-[#5C4B3C] space-y-1.5"
              data-testid="inspector-herbalist"
            >
              <p>Produz remédios naturais e poções de expedição a partir de ervas selvagens (preserva ≥2 remédios clínicos).</p>
              <div className="grid grid-cols-3 gap-1.5 tabular-nums">
                <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1">
                  <div className="text-[10px] font-medium uppercase text-[#786655]">Ervas</div>
                  <div className="text-xs font-bold text-[#2D241E]">
                    {structure.herbStock ?? 0}/{MAX_HERBALIST_HERBS}
                  </div>
                </div>
                <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1">
                  <div className="text-[10px] font-medium uppercase text-[#786655]">Remédios</div>
                  <div className="text-xs font-bold text-[#2D241E]">
                    {structure.medicineStock ?? 0}/{MAX_HERBALIST_MEDICINE}
                  </div>
                </div>
                <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1">
                  <div className="text-[10px] font-medium uppercase text-[#786655]">Poções</div>
                  <div className="text-xs font-bold text-[#1F5E34]">
                    {structure.potionStock ?? 0}/{MAX_HERBALIST_POTIONS}
                  </div>
                </div>
              </div>
            </div>
          )}

          {structure.kind === 'watchtower_wood' && structure.complete && (
            <div className="border-y border-[#E4D7BE] py-2.5 text-xs text-[#5C4B3C] space-y-1">
              <p>Detecta invasões goblins e monstros antes que alcancem o centro da aldeia.</p>
              <p className="font-medium text-[#2D241E]">
                {(() => {
                  const watcher = structure.assignedWatcherId
                    ? residents.find((a) => a.id === structure.assignedWatcherId && a.alive)
                    : undefined;
                  if (watcher) {
                    return `Vigia de turno: ${watcher.name} · Alcance 640px`;
                  }
                  return structure.assignedWatcherId
                    ? 'Vigia de turno ativo · Alcance 640px'
                    : 'Vigilância passiva ativa · Alcance 520px';
                })()}
              </p>
            </div>
          )}

          {structure.kind === 'outpost_shelter' && structure.complete && (
            <div className="border-y border-[#E4D7BE] py-2.5 text-xs text-[#5C4B3C] space-y-1">
              <p>Abrigo periférico erguido por expedicionários para descanso seguro longe da aldeia.</p>
              <p className="font-medium text-[#2D241E]">
                Imune a emboscadas noturnas · Recuperação acelerada de energia e vida.
              </p>
            </div>
          )}

          {structure.kind === 'memorial_family_tomb' && (
            <div className="border-y border-[#E4D7BE] py-2.5 text-xs text-[#5C4B3C] space-y-2" data-testid="inspector-family-tomb">
              {(() => {
                const clan = (world?.clans ?? []).find((c) => c.id === structure.memorialClanId);
                const entries = structure.memorialEntries ?? [];
                return (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {clan && <ClanCrestSvg crest={clan.crest} size={18} />}
                        <span className="font-bold text-[#2D241E] truncate">
                          {clan ? `Clã ${clan.surname}` : 'Linhagem Antiga'}
                        </span>
                      </div>
                      {clan && (
                        <button
                          type="button"
                          onClick={() => setInspectingClan(clan)}
                          className="shrink-0 rounded-md border border-[#D8C9AE] bg-[#F2E9D6] px-2 py-0.5 text-[11px] font-semibold text-[#2D241E] hover:bg-[#E6D9BE] cursor-pointer transition-colors"
                        >
                          Ver Clã
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-[#6B5A49]">
                      Habitantes da família visitam este jazigo sagrado para honrar seus ancestrais.
                    </p>
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold text-[#3C2F26]">
                        Sepultados ({entries.length > 0 ? entries.length : (structure.memorialNames?.length ?? 0)})
                      </div>
                      {entries.length > 0 ? (
                        <div className="space-y-1 max-h-48 overflow-y-auto pr-1">
                          {entries.map((entry, idx) => (
                            <div
                              key={`${entry.name}-${idx}`}
                              className="rounded-md border border-[#E0D2B8] bg-[#F7EFE0] px-2 py-1 text-[11px]"
                            >
                              <div className="flex items-center justify-between gap-1 font-semibold text-[#2D241E]">
                                <span>{entry.name}</span>
                                <span className="text-[10px] text-[#8C6D46]">
                                  {entry.age > 0 ? `${entry.age} anos` : 'Jovem'} · Ano {entry.deathYear}
                                </span>
                              </div>
                              {entry.cause && (
                                <div className="text-[10px] text-[#7A5B2C] italic">{entry.cause}</div>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : structure.memorialNames && structure.memorialNames.length > 0 ? (
                        <p className="font-medium text-[#2D241E]">
                          {structure.memorialNames.join(', ')}
                        </p>
                      ) : (
                        <p className="text-[11px] text-[#8C7A6B]">Nenhum sepultamento registrado ainda.</p>
                      )}
                    </div>
                  </>
                );
              })()}
            </div>
          )}

          {structure.kind === 'memorial_gravestone' && (
            <div className="border-y border-[#E4D7BE] py-2.5 text-xs text-[#5C4B3C] space-y-1.5" data-testid="inspector-gravestone">
              <p>Habitantes sem clã, viajantes e caídos descansam sob esta lápide comum.</p>
              {(() => {
                const entries = structure.memorialEntries ?? [];
                if (entries.length > 0) {
                  return (
                    <div className="space-y-1 max-h-48 overflow-y-auto pr-1">
                      <div className="text-[11px] font-semibold text-[#3C2F26]">
                        Sepultados ({entries.length})
                      </div>
                      {entries.map((entry, idx) => (
                        <div
                          key={`${entry.name}-${idx}`}
                          className="rounded-md border border-[#E0D2B8] bg-[#F7EFE0] px-2 py-1 text-[11px]"
                        >
                          <div className="flex items-center justify-between gap-1 font-semibold text-[#2D241E]">
                            <span>{entry.name}</span>
                            <span className="text-[10px] text-[#8C6D46]">
                              {entry.age > 0 ? `${entry.age} anos` : 'Jovem'} · Ano {entry.deathYear}
                            </span>
                          </div>
                          {entry.cause && (
                            <div className="text-[10px] text-[#7A5B2C] italic">{entry.cause}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  );
                }
                if (structure.memorialNames && structure.memorialNames.length > 0) {
                  return (
                    <p className="font-medium text-[#2D241E]">
                      Em memória de: {structure.memorialNames.join(', ')}
                    </p>
                  );
                }
                return <p className="text-[11px] text-[#8C7A6B]">Nenhum sepultamento registrado ainda.</p>;
              })()}
            </div>
          )}

          {structure.kind === 'clan_banner' && (
            <div className="border-y border-[#E4D7BE] py-2.5 text-xs text-[#5C4B3C] space-y-2" data-testid="inspector-clan-banner">
              <p>Marco heráldico erguido em honra ao clã fundador da aldeia.</p>
              {(() => {
                const clan = (world?.clans ?? []).find(
                  (c) => c.id === (structure.clanId ?? structure.villageId)
                );
                if (!clan) return null;
                return (
                  <div className="rounded-md border border-[#D8C9AE] bg-[#F4ECDC] p-2 space-y-1.5">
                    <div className="flex items-center gap-2">
                      <ClanCrestSvg crest={clan.crest} size={24} />
                      <div>
                        <div className="font-bold text-[#2D241E]">{clan.name}</div>
                        <div className="text-[10px] text-[#6B5A49]">
                          Fundado no Ano {clan.foundedYear}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setInspectingClan(clan)}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#D4C3A3] bg-[#EAE0C8] px-3 py-1.5 text-xs font-semibold text-[#2D241E] hover:bg-[#DFCFA8] cursor-pointer transition-colors"
                    >
                      <Flag className="h-3.5 w-3.5 text-[#B4532A]" aria-hidden="true" />
                      <span>Ver Linhagem, Membros e Jazigo</span>
                    </button>
                  </div>
                );
              })()}
            </div>
          )}

          {structure.kind === 'adventurer_guild' && structure.complete && world && (
            <GuildBoardSection
              structure={structure}
              world={world}
              onSelectAgent={onSelectAgent}
              onCenterPos={onFocusStructure}
              onInspectItem={(item) => setInspectingItem(item)}
              onWatchDungeonRun={onWatchDungeonRun ? handleWatchDungeonRun : undefined}
            />
          )}

          {structure.kind === 'goblin_cage' && (
            <div className="border-y border-[#E4D7BE] py-2.5 text-xs text-[#5C4B3C] space-y-1.5" data-testid="inspector-goblin-cage">
              {captiveAgent ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#8C2D1B]">Prisioneira:</span>
                  <button
                    type="button"
                    onClick={() => onSelectAgent(captiveAgent.id)}
                    className="rounded-md border border-[#D8C9AE] bg-[#F2E9D6] px-2 py-0.5 text-xs font-semibold text-[#2D241E] hover:bg-[#E6D9BE] cursor-pointer"
                  >
                    {captiveAgent.name}
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-[#786655]">Jaula vazia no acampamento.</p>
              )}
            </div>
          )}

          {structure.kind === 'market_stall' && structure.complete && (() => {
            const catalogItems = getMarketStallCatalogItems(structure);
            const totalGear = catalogItems.reduce((acc, item) => acc + item.count, 0);
            return (
              <div className="border-y border-[#E4D7BE] py-2 text-xs text-[#5C4B3C] space-y-2">
                <div className="grid grid-cols-2 gap-1.5 tabular-nums">
                  <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1.5">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-[#786655]">
                      Caixa
                    </div>
                    <div className="text-xs font-bold text-[#2D241E]">
                      {Math.round(structure.stallCoins ?? 0)} moedas
                    </div>
                  </div>
                  <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1.5">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-[#786655]">
                      Rações
                    </div>
                    <div className="text-xs font-bold text-[#2D241E]">
                      {Math.round(structure.stallFood ?? 0)}/{MAX_STALL_FOOD}
                    </div>
                  </div>
                  <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1.5">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-[#786655]">
                      Peles
                    </div>
                    <div className="text-xs font-bold text-[#2D241E]">
                      {Math.round(structure.stallPelts ?? 0)}/{MAX_STALL_PELTS}
                    </div>
                  </div>
                  <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1.5">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-[#786655]">
                      Barracas
                    </div>
                    <div className="text-xs font-bold text-[#2D241E]">
                      {Math.round(structure.stallTents ?? 0)}/{MAX_STALL_TENTS}
                    </div>
                  </div>
                </div>

                <div className="space-y-1 pt-0.5" data-testid="market-stall-catalog">
                  <div className="flex items-center justify-between text-[11px] tabular-nums">
                    <span className="font-semibold text-[#3C2F26]">
                      Equipamentos na banca ({totalGear})
                    </span>
                  </div>
                  {catalogItems.length === 0 ? (
                    <p className="text-[11px] text-[#786655]">
                      Sem equipamentos disponíveis no momento.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1 tabular-nums">
                      {catalogItems.map((item) => (
                        <button
                          type="button"
                          key={item.key}
                          onClick={() =>
                            setInspectingItem({
                              name: item.label,
                              slot: 'Mercado',
                              price: item.price,
                              quantity: item.count,
                              description: `Equipamento disponível na banca do mercador por ${item.price} moedas.`,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[#DFD2B8] bg-[#F6EFE0] px-1.5 py-0.5 text-[11px] text-[#2D241E] hover:bg-[#EDE3CE] cursor-pointer transition-colors"
                        >
                          <span className="font-semibold">
                            {item.label} ×{item.count}
                          </span>
                          <span className="inline-flex items-center gap-0.5 text-[10px] text-[#7A5B2C]">
                            <Coins className="h-2.5 w-2.5 text-[#A77424]" aria-hidden="true" />
                            {item.price}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {(structure.stallCraftedItems?.length ?? 0) > 0 && (
                  <div className="space-y-1 pt-0.5" data-testid="market-stall-crafted">
                    <div className="text-[11px] font-semibold text-[#3C2F26]">
                      Vitrine da Forja ({structure.stallCraftedItems!.length})
                    </div>
                    <div className="space-y-1">
                      {structure.stallCraftedItems!.slice(0, 4).map((crafted) => {
                        const reqLabel = formatEquipRequirements(crafted.requirements);
                        return (
                          <button
                            type="button"
                            key={crafted.id}
                            onClick={() => setInspectingItem(crafted)}
                            className="w-full text-left rounded-md border border-[#DFD2B8] bg-[#F6EFE0] px-2 py-1 text-[10px] leading-snug hover:bg-[#EDE3CE] cursor-pointer transition-colors"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate font-semibold text-[#2D241E]">
                                {crafted.name}{' '}
                                <span
                                  className={
                                    crafted.rarity === 'Único'
                                      ? 'font-bold text-[#B86A0B]'
                                      : crafted.rarity === 'Lendário'
                                        ? 'text-[#B26A0E]'
                                        : crafted.rarity === 'Raro'
                                          ? 'text-[#3A6A9B]'
                                          : 'text-[#6B5A49]'
                                  }
                                >
                                  [{crafted.rarity}]
                                </span>
                              </span>
                              <span className="shrink-0 font-semibold text-[#7A5B2C] tabular-nums">
                                {crafted.price}🪙
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-1 text-[9.5px] text-[#7A6856]">
                              <span className="truncate">
                                {crafted.craftedByName
                                  ? `Forjado por ${crafted.craftedByName}`
                                  : 'Espólio de expedição'}
                              </span>
                              {reqLabel && (
                                <span className="shrink-0 font-semibold text-[#8A4D2B]">
                                  {reqLabel}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[11px] font-medium text-[#6B5A49]">Mercador no balcão</span>
                  {merchant ? (
                    <button
                      type="button"
                      onClick={() => onSelectAgent(merchant.id)}
                      className="rounded-md border border-[#D8C9AE] bg-[#F2E9D6] px-2 py-0.5 text-xs font-semibold text-[#2D241E] transition-colors hover:bg-[#E6D9BE] cursor-pointer"
                    >
                      {merchant.name}
                      {merchant.isInsideHouse
                        ? merchant.action === 'resting'
                          ? ' · zZ'
                          : ' · Em casa'
                        : ''}
                    </button>
                  ) : (
                    <span className="rounded-md border border-[#E1D3B9] bg-[#F4ECE0] px-2 py-0.5 text-[11px] font-medium text-[#8C6D46]">
                      Vaga aberta
                    </span>
                  )}
                </div>

                {structure.stallSpecialItem && (
                  <button
                    type="button"
                    onClick={() => setInspectingItem(structure.stallSpecialItem!)}
                    className="w-full flex items-center justify-between gap-2 rounded-md border border-[#DFC79C] bg-[#F8EED8] px-2 py-1 text-[11px] font-semibold text-[#8A4D2B] tabular-nums hover:bg-[#F2E5C6] cursor-pointer transition-colors"
                  >
                    <span className="truncate">Relíquia: {structure.stallSpecialItem.name}</span>
                    <span className="inline-flex shrink-0 items-center gap-0.5 text-[10px]">
                      <Coins className="h-2.5 w-2.5 text-[#A77424]" aria-hidden="true" />
                      {SPECIAL_ITEM_PRICE}
                    </span>
                  </button>
                )}
              </div>
            );
          })()}

          {(structure.kind === 'house' || structure.kind === 'goblin_tent') && structure.complete && (
            <div className="border-y border-[#E4D7BE] py-2.5 space-y-2">
              <div className="text-xs font-semibold text-[#3C2F26] tabular-nums">
                {structure.kind === 'goblin_tent'
                  ? `Ocupantes (${residents.length}/${structure.capacity})`
                  : `Moradores (${residents.length}/${structure.capacity})`}
              </div>
              {residents.length === 0 ? (
                <p className="text-xs text-[#786655]">
                  {structure.kind === 'goblin_tent'
                    ? 'Nenhum goblin abrigado nesta tenda.'
                    : 'Nenhum morador atribuído ainda.'}
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {residents.map((res) => (
                    <button
                      key={res.id}
                      type="button"
                      onClick={() => onSelectAgent(res.id)}
                      className="rounded-md border border-[#D8C9AE] bg-[#F2E9D6] px-2 py-1 text-xs font-medium text-[#2D241E] transition-colors hover:bg-[#E6D9BE] cursor-pointer"
                    >
                      {res.name}
                      {res.species === 'goblin' ? ` · ${getGoblinRoleLabel(res.goblinRole)}` : ''}
                      {res.isInsideHouse
                        ? res.action === 'resting'
                          ? ' · zZ'
                          : res.species === 'goblin'
                            ? ' · Abrigo'
                            : ' · Em casa'
                        : ''}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {(structure.kind === 'goblin_banner' || structure.kind === 'goblin_totem') && goblinCamp && (
            <div className="border-y border-[#E4D7BE] py-2.5 space-y-2 text-xs" data-testid="inspector-goblin-camp">
              <div className="grid grid-cols-2 gap-1.5 tabular-nums">
                <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1.5">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-[#786655]">
                    Tribo
                  </div>
                  <div className="text-xs font-bold text-[#2D241E]">
                    {goblinCampMembers.length}/{GOBLIN_CAMP_MAX_POP} goblins
                  </div>
                </div>
                <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1.5">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-[#786655]">
                    Postura
                  </div>
                  <div
                    className={`text-xs font-bold ${
                      isGoblinRaidActive
                        ? 'text-[#A63522]'
                        : goblinCamp.state === 'destroyed'
                          ? 'text-[#786655]'
                          : 'text-[#496A34]'
                    }`}
                  >
                    {goblinCamp.state === 'destroyed'
                      ? 'Exterminado'
                      : isGoblinRaidActive
                        ? 'Saque em curso'
                        : 'Ativo'}
                  </div>
                </div>
              </div>
              <div className="text-[11px] font-semibold text-[#3C2F26] tabular-nums">
                Estoque: {Math.round(goblinCamp.food)} comida · {Math.round(goblinCamp.wood)} madeira
                {goblinCamp.plunder > 0 ? ` · ${Math.round(goblinCamp.plunder)} saque` : ''}
              </div>
              {goblinCampMembers.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-[#5C4B3C]">Membros vivos</div>
                  <div className="flex flex-wrap gap-1">
                    {goblinCampMembers.map((gob) => (
                      <button
                        key={gob.id}
                        type="button"
                        onClick={() => onSelectAgent(gob.id)}
                        className="rounded-md border border-[#D4CFAF] bg-[#EEF0DD] px-2 py-0.5 text-[11px] font-medium text-[#2D3624] transition-colors hover:bg-[#E1E6C8] cursor-pointer"
                      >
                        {gob.name} · {getGoblinRoleLabel(gob.goblinRole)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onFocusStructure(structure.x, structure.y);
            }}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#D4C3A3] bg-[#F1E8D5] px-3 py-2 text-xs font-semibold text-[#2D241E] transition-colors hover:bg-[#E7DBC0] cursor-pointer"
          >
            <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Centralizar Câmera</span>
          </button>
        </div>
      ) : monster ? (
        (() => {
          const spec = MONSTER_CATALOG[monster.species];
          const hpPct = Math.max(0, Math.min(100, Math.round((monster.hp / Math.max(1, monster.maxHp)) * 100)));
          const tierStars = '★'.repeat(monster.dangerTier);
          return (
            <div className="space-y-2.5" data-testid="inspector-monster">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#C9B390] bg-[#EDE5D2] p-1">
                    <img
                      src={MONSTER_SPRITE_BY_SPECIES[monster.species]}
                      alt={monster.name}
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Skull
                        className={`h-3.5 w-3.5 shrink-0 ${monster.isBoss ? 'text-[#B43D29]' : 'text-[#8C4F2B]'}`}
                        aria-hidden="true"
                      />
                      <h2 className="font-display truncate text-base font-bold leading-tight text-[#2D241E]">
                        {monster.name}
                      </h2>
                    </div>
                    <p className="mt-0.5 text-[11px] font-medium text-[#6B5A49]">
                      {monster.isBoss ? 'Chefe Regional' : `Ameaça Tier ${monster.dangerTier}`} ·{' '}
                      <span className={monster.isBoss ? 'font-bold text-[#A63522]' : 'text-[#8C5B24]'}>
                        {tierStars}
                      </span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Fechar inspetor"
                  className="flex h-11 w-11 sm:h-7 sm:w-7 -my-2 -mr-2 sm:m-0 shrink-0 items-center justify-center rounded-md text-[#7A6856] transition-colors hover:bg-[#EDE3CE] hover:text-[#2D241E] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="rounded-lg border border-[#E4D7BE] bg-[#F4ECDC]/85 px-2.5 py-2 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-semibold tabular-nums">
                  <span className="text-[#4A3B2F]">
                    PV {Math.ceil(monster.hp)}/{monster.maxHp}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[#5A4837]">
                    <Shield className="h-3 w-3 text-[#8A5A2B]" aria-hidden="true" />
                    CA {monster.armorClass}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#DFD2B8]">
                  <div
                    className={`h-full rounded-full transition-all ${monster.isBoss ? 'bg-[#C4452D]' : 'bg-[#D26A3D]'}`}
                    style={{ width: `${hpPct}%` }}
                  />
                </div>
                <div className="grid grid-cols-4 gap-1 pt-0.5 text-center text-[10px] tabular-nums">
                  {([
                    ['VIG', monster.stats.vig],
                    ['AGI', monster.stats.agi],
                    ['AST', monster.stats.ast],
                    ['COR', monster.stats.cor],
                  ] as const).map(([label, val]) => (
                    <div
                      key={label}
                      className="rounded border border-[#E2D4BA] bg-[#FAF4E6] py-0.5"
                    >
                      <div className="text-[9px] font-semibold text-[#7A6856]">{label}</div>
                      <div className="font-bold text-[#2D241E]">{val}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-1 text-xs text-[#4A3B2F]">
                <p>
                  <span className="font-semibold text-[#2D241E]">Estado:</span>{' '}
                  {MONSTER_STATE_LABEL[monster.state]}
                </p>
                <p className="text-[11px] leading-snug text-[#645343]">{spec.specialSummary}</p>
                {monster.species === 'troll' && monster.fireSuppressedTimer > 0 && (
                  <p className="text-[11px] font-semibold text-[#B45318]">
                    Cauterizado por fogo ({Math.ceil(monster.fireSuppressedTimer)}s sem regenerar)
                  </p>
                )}
              </div>

              {/* Sussurro de Deus em Monstros (v0.41.2: 3 chips táticos + texto livre) */}
              {monster.state !== 'dead' && monster.hp > 0 && monster.dungeonId === null && onCastUniversalWhisper && (() => {
                const target: FollowTarget = { type: 'monster', id: monster.id };
                const chips = getQuickWhisperChipsForTarget({ type: 'monster', monster });
                const tacticalRemainingSec = world
                  ? Math.ceil(getTargetTacticalCooldownRemainingSec(world, monster))
                  : 0;
                const tacticalBlocked = tacticalRemainingSec > 0;
                return (
                  <div
                    className="border-t border-[#E4D7BE] pt-2"
                    data-testid="inspector-monster-whispers"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-1 text-[11px] font-semibold text-[#3C2F26]">
                      <div className="flex items-center gap-1.5">
                        <span>Sussurro de Deus</span>
                        {tacticalBlocked && (
                          <span className="rounded bg-[#F3E4CE] px-1.5 py-0.5 text-[9.5px] font-semibold tabular-nums text-[#8F4A1E]">
                            Tático {tacticalRemainingSec}s
                          </span>
                        )}
                      </div>
                      {onOpenWhisperComposer && (
                        <button
                          type="button"
                          onClick={onOpenWhisperComposer}
                          data-testid="inspector-open-whisper-composer"
                          className="flex items-center gap-1 rounded-md border border-[#C78F6B] bg-[#F4E3CE] px-2 py-0.5 text-[10px] font-semibold text-[#6F3318] transition-colors hover:bg-[#ECD4B6] cursor-pointer"
                        >
                          <Sparkles className="h-3 w-3" aria-hidden="true" />
                          <span>Texto livre</span>
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {chips.map((chip) => (
                        <button
                          key={chip.action}
                          type="button"
                          disabled={tacticalBlocked}
                          onClick={() => onCastUniversalWhisper(target, chip.action)}
                          data-testid={`whisper-monster-${chip.action}`}
                          className="flex min-h-[38px] min-w-0 items-center justify-center gap-1 rounded-lg border border-[#D8C9AE] bg-[#F2E9D6] px-1.5 py-1 text-[10.5px] font-semibold text-[#2D241E] transition-colors hover:bg-[#E7DBC0] disabled:opacity-45 cursor-pointer"
                        >
                          <span aria-hidden="true">{chip.icon}</span>
                          <span className="truncate">{chip.label}</span>
                        </button>
                      ))}
                    </div>
                    {whisperNotice && (
                      <p
                        role="status"
                        data-testid="whisper-notice"
                        className="mt-1.5 text-[11px] leading-snug text-[#7A3F20]"
                      >
                        {whisperNotice}
                      </p>
                    )}
                  </div>
                );
              })()}

              <button
                type="button"
                disabled={monster.state === 'dead' || monster.hp <= 0 || monster.dungeonId !== null}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onToggleFollow();
                }}
                aria-pressed={isFollowing}
                data-testid="follow-unified-btn"
                className={`flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-45 cursor-pointer ${
                  isFollowing
                    ? 'border-[#B4532A] bg-[#C25934] text-[#FFFDF8] hover:bg-[#AA4B2A]'
                    : 'border-[#C78F6B] bg-[#F4E3CE] text-[#6F3318] hover:bg-[#ECD4B6]'
                }`}
              >
                {isFollowing ? (
                  <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{isFollowing ? 'Parar de Seguir' : 'Seguir'}</span>
              </button>
            </div>
          );
        })()
      ) : dungeon ? (
        (() => {
          const activeRun =
            (dungeon.activeRunId
              ? (world?.dungeonRuns ?? []).find((r) => r.id === dungeon.activeRunId)
              : null) ??
            (world?.dungeonRuns ?? []).find((r) => r.dungeonId === dungeon.id) ??
            null;
          const themeInfo = dungeon.theme ? DUNGEON_THEME_CATALOG[dungeon.theme] : null;
          const deepestFloor =
            dungeon.theme && world?.deepestFloorByTheme
              ? Math.max(0, Math.floor(world.deepestFloorByTheme[dungeon.theme] ?? 0))
              : 0;
          const reachedFloor =
            dungeon.theme && world
              ? getDungeonHighestVisitedFloor(world, dungeon.theme, dungeon)
              : Math.max(0, Math.floor(dungeon.deepestReachedFloor ?? 0));
          const shortcutFloor =
            dungeon.theme && world
              ? getDungeonShortcutStartFloor(world, dungeon.theme)
              : 1;
          const portalRecordLabel =
            deepestFloor >= 5 && reachedFloor > deepestFloor
              ? `Recorde: Andar ${reachedFloor} · Atalho: Andar ${shortcutFloor}`
              : deepestFloor >= 5
                ? `Andar ${deepestFloor} (Atalho ${shortcutFloor})`
                : reachedFloor > 0
                  ? `Explorada · Andar ${reachedFloor} (Sem atalho)`
                  : 'Inexplorada';
          return (
            <div className="space-y-2.5" data-testid="inspector-dungeon">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#C9B390] bg-[#EDE5D2] p-1">
                    <img
                      src={dungeon.kind === 'cave' ? '/sprites/dungeon_cave.webp' : '/sprites/dungeon_ruins.webp'}
                      alt={dungeon.name}
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Compass
                        className={`h-3.5 w-3.5 shrink-0 ${dungeon.isBossLair ? 'text-[#B43D29]' : 'text-[#8C5B24]'}`}
                        aria-hidden="true"
                      />
                      <h2 className="font-display truncate text-base font-bold leading-tight text-[#2D241E]">
                        {dungeon.name}
                      </h2>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-[#6B5A49]">
                      {themeInfo ? `${themeInfo.name} · Portal Subsolo` : `${dungeonBiomeName ?? 'Terras Periféricas'} · Tier ${dungeon.dangerTier}`}
                      {dungeon.isBossLair ? ' · Covil de Chefe' : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Fechar inspetor"
                  className="flex h-11 w-11 sm:h-7 sm:w-7 -my-2 -mr-2 sm:m-0 shrink-0 items-center justify-center rounded-md text-[#7A6856] transition-colors hover:bg-[#EDE3CE] hover:text-[#2D241E] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5 border-y border-[#E4D7BE] py-2 text-xs tabular-nums">
                <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1.5">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-[#786655]">
                    {dungeon.isInfinitePortal ? 'Expedição' : 'Situação'}
                  </div>
                  <div className="text-xs font-bold text-[#2D241E]">
                    {activeRun
                      ? `Andar ${activeRun.floor} · Sala ${activeRun.roomIndex + 1}/${activeRun.totalRooms}`
                      : dungeon.isInfinitePortal
                        ? 'Aguardando grupo'
                        : dungeon.state === 'active'
                          ? `Ativo (${dungeonGuardiansAlive} vivo${dungeonGuardiansAlive === 1 ? '' : 's'})`
                          : dungeon.state === 'dormant'
                            ? 'Silenciado'
                            : 'Limpo'}
                  </div>
                </div>
                <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1.5">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-[#786655]">
                    {dungeon.isInfinitePortal ? 'Recorde / Atalho' : 'Baú do Covil'}
                  </div>
                  <div className="text-xs font-bold text-[#2D241E]">
                    {dungeon.isInfinitePortal
                      ? portalRecordLabel
                      : dungeon.chest.opened
                        ? 'Saqueado'
                        : `${dungeon.chest.coins} moedas${dungeon.chest.specialItem ? ' + Relíquia' : ''}`}
                  </div>
                </div>
              </div>

              <p className="text-[11px] leading-snug text-[#5C4B3C]">
                {activeRun
                  ? `Um grupo da Guilda está explorando o Andar ${activeRun.floor} (${activeRun.memberIds.length} aventureiro${activeRun.memberIds.length === 1 ? '' : 's'}).`
                  : dungeon.isInfinitePortal
                    ? 'Portal profundo para masmorra infinita de andares (marcos de descanso e chefes nos andares 5, 10, 15...).'
                    : dungeon.state === 'active'
                      ? `Guardiões de ${MONSTER_CATALOG[dungeon.guardianSpecies].label} protegem este território.`
                      : dungeon.isBossLair
                        ? 'O covil entrou em dormência profunda; após dezenas de dias um novo chefe migrará para outra fronteira.'
                        : 'O covil está limpo por enquanto, mas novas criaturas voltarão a ocupá-lo com o passar dos dias.'}
              </p>

              {activeRun && onWatchDungeonRun && (
                <button
                  type="button"
                  data-testid="inspector-dungeon-watch-btn"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    handleWatchDungeonRun(activeRun.id);
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#9E6A20] bg-[#B87B22] px-3 py-2 text-xs font-semibold text-[#FFF9EE] shadow-xs transition-colors hover:bg-[#9E681A] cursor-pointer"
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Assistir Expedição (Andar {activeRun.floor})</span>
                </button>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onFocusStructure(dungeon.x, dungeon.y);
                }}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#D4C3A3] bg-[#F1E8D5] px-3 py-2 text-xs font-semibold text-[#2D241E] transition-colors hover:bg-[#E7DBC0] cursor-pointer"
              >
                <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Centralizar no Portal</span>
              </button>
            </div>
          );
        })()
      ) : caravan ? (
        (() => {
          const markupPct = Math.round((caravan.markupMultiplier - 1) * 100);
          const materialEntries = Object.entries(caravan.materialsOffer ?? {}).filter(
            ([, qty]) => typeof qty === 'number' && qty > 0
          );
          const allVillages = world?.villages ?? (village ? [village] : []);
          const routeIds = caravan.routeVillageIds ?? [];
          const routeIdx = Math.max(0, caravan.routeIndex ?? 0);
          const targetStopId = caravan.targetVillageId ?? routeIds[routeIdx];
          const targetStopVillage = allVillages.find((v) => v.id === targetStopId) ?? village;
          const isVillageAliveForUi = (vId: string): boolean => {
            if (!allVillages.some((v) => v.id === vId)) return false;
            const hasAnyHuman = world?.agents?.some((a) => a.species === 'human') ?? false;
            if (!hasAnyHuman) return true;
            return world!.agents.some(
              (a) => a.alive && a.species === 'human' && (a.villageId || allVillages[0]?.id) === vId
            );
          };
          const nextRouteId = routeIds.slice(routeIdx + 1).find((id) => isVillageAliveForUi(id));
          const nextStopVillage = nextRouteId
            ? allVillages.find((v) => v.id === nextRouteId) ?? null
            : null;
          const phaseLabel =
            caravan.phase === 'arriving'
              ? routeIdx > 0
                ? `Viajando para ${targetStopVillage?.name ?? 'próxima vila'}`
                : 'Chegando à aldeia'
              : caravan.phase === 'departing'
                ? 'Partindo do vale'
                : `Acampada · Parte no Dia ${caravan.departDay}`;
          const routeSummaryLine =
            routeIds.length > 1
              ? `Rota: Parada ${Math.min(routeIdx + 1, routeIds.length)}/${routeIds.length} · ${
                  nextStopVillage
                    ? `Próxima: ${nextStopVillage.name}`
                    : 'Última parada antes de partir'
                }`
              : null;
          return (
            <div className="space-y-2.5" data-testid="inspector-caravan">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#C9B390] bg-[#EDE5D2] p-1">
                    <img
                      src="/sprites/merchant_wagon.webp"
                      alt={caravan.merchantName}
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Store className="h-3.5 w-3.5 shrink-0 text-[#8C5B24]" aria-hidden="true" />
                      <h2 className="font-display truncate text-base font-bold leading-tight text-[#2D241E]">
                        Caravana Itinerante
                      </h2>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] font-medium text-[#6B5A49]">
                      {caravan.merchantName} · {phaseLabel}
                    </p>
                    {routeSummaryLine && (
                      <p className="mt-0.5 truncate text-[11px] font-medium text-[#7A6248]">
                        {routeSummaryLine}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Fechar inspetor"
                  className="flex h-11 w-11 sm:h-7 sm:w-7 -my-2 -mr-2 sm:m-0 shrink-0 items-center justify-center rounded-md text-[#7A6856] transition-colors hover:bg-[#EDE3CE] hover:text-[#2D241E] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5 border-y border-[#E4D7BE] py-2 text-xs tabular-nums">
                <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1.5">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-[#786655]">
                    Caixa & Ágio
                  </div>
                  <div className="text-xs font-bold text-[#2D241E]">
                    {caravan.coins} moedas · {markupPct > 0 ? `+${markupPct}%` : 'Sem ágio'}
                  </div>
                </div>
                <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1.5">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-[#786655]">
                    Mapa da Névoa
                  </div>
                  <div className="text-xs font-bold text-[#2D241E]">
                    {caravan.fogMapOffer > 0
                      ? `${Math.round(CARAVAN_FOG_MAP_BASE_PRICE * caravan.markupMultiplier)} moedas (${caravan.fogMapOffer})`
                      : 'Adquirido'}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 text-[11px] text-[#4A3B2F]">
                <p className="text-[#5C4B3C]">
                  Compra excedentes e tesouros a <span className="font-semibold text-[#2D241E]">65%</span> do valor.
                </p>

                {caravan.craftedStock.length > 0 && (
                  <div className="rounded-md border border-[#E4D7BE] bg-[#F7EFE0]/80 px-2 py-1.5 space-y-0.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-[#786655]">
                      Itens Forjados Raros ({caravan.craftedStock.length})
                    </div>
                    {caravan.craftedStock.map((item) => (
                      <button
                        type="button"
                        key={item.id}
                        onClick={() => setInspectingItem(item)}
                        className="w-full flex items-center justify-between gap-2 text-[11px] rounded px-1 py-0.5 hover:bg-[#EAE0C8] cursor-pointer transition-colors"
                      >
                        <span className="truncate font-medium text-[#2D241E]">{item.name}</span>
                        <span className="shrink-0 font-semibold text-[#8C5B24]">{item.rarity}</span>
                      </button>
                    ))}
                  </div>
                )}

                {(materialEntries.length > 0 || caravan.medicineOffer > 0 || caravan.specialItem) && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {caravan.medicineOffer > 0 && (
                      <span className="rounded border border-[#D8C7A8] bg-[#F4ECDC] px-1.5 py-0.5 text-[10px] font-medium text-[#3F5E3F]">
                        Remédios ×{caravan.medicineOffer}
                      </span>
                    )}
                    {caravan.specialItem && (
                      <button
                        type="button"
                        onClick={() => setInspectingItem(caravan.specialItem!)}
                        className="rounded border border-[#D8B67A] bg-[#FBF2DC] px-1.5 py-0.5 text-[10px] font-semibold text-[#8A5A16] hover:bg-[#F5E6BF] cursor-pointer transition-colors"
                      >
                        Relíquia: {caravan.specialItem.name}
                      </button>
                    )}
                    {materialEntries.map(([matId, qty]) => (
                      <span
                        key={matId}
                        className="rounded border border-[#D8C7A8] bg-[#F4ECDC] px-1.5 py-0.5 text-[10px] font-medium text-[#4A3B2F]"
                      >
                        {getMaterialLabel(matId as Parameters<typeof getMaterialLabel>[0])} ×{qty}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onFocusStructure(caravan.x, caravan.y);
                }}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#D4C3A3] bg-[#F1E8D5] px-3 py-2 text-xs font-semibold text-[#2D241E] transition-colors hover:bg-[#E7DBC0] cursor-pointer"
              >
                <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Centralizar na Caravana</span>
              </button>
            </div>
          );
        })()
      ) : lostGodStatue ? (
        (() => {
          const { statue, biomeName, discoveredVillages } = lostGodStatue;
          const meta = LOST_GOD_STATUE_CATALOG[statue.aspect];
          const desecratorVillageName = statue.desecratedByVillageId
            ? world?.villages.find((v) => v.id === statue.desecratedByVillageId)?.name ??
              'reino rival'
            : null;
          const desecrationDaysLeft = statue.desecratedByVillageId
            ? Math.max(
                0,
                Math.ceil((statue.desecratedUntilDay ?? 0) - (world?.time.totalDays ?? 0))
              )
            : 0;
          return (
            <div className="space-y-2.5" data-testid="inspector-lost-god-statue">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#C9B390] bg-[#EDE5D2] p-1">
                    <img
                      src={`/sprites/statue_lost_god_${statue.aspect}.webp`}
                      alt={statue.name}
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#9B6B1E]" aria-hidden="true" />
                      <h2 className="font-display truncate text-base font-bold leading-tight text-[#2D241E]">
                        {statue.name}
                      </h2>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] font-medium text-[#6B5A49]">
                      Deus Perdido · {meta.aspectLabel} · {biomeName}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Fechar inspetor"
                  className="flex h-11 w-11 sm:h-7 sm:w-7 -my-2 -mr-2 sm:m-0 shrink-0 items-center justify-center rounded-md text-[#7A6856] transition-colors hover:bg-[#EDE3CE] hover:text-[#2D241E] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {desecratorVillageName && (
                <div
                  data-testid="statue-desecrated-badge"
                  className="rounded-lg border border-[#A86262] bg-[#F7E5E5] px-2.5 py-1.5 text-[11px] font-semibold leading-snug text-[#6E1F25]"
                >
                  Profanada por {desecratorVillageName} · Purificação pendente ({desecrationDaysLeft}d)
                </div>
              )}

              <div className="rounded-lg border border-[#E4D7BE] bg-[#F4ECDC]/85 px-2.5 py-2 space-y-1.5 text-[11px] text-[#4A3B2F]">
                <p className="leading-snug text-[#5C4B3C]">{meta.loreSummary}</p>
                <div className="border-t border-[#E4D7BE] pt-1.5 text-[#6E470B]">
                  <span className="font-semibold">Bênção do Profeta:</span> {meta.blessingSummary}
                </div>
              </div>

              <div className="space-y-1.5 text-[11px] text-[#4A3B2F]">
                <div className="flex items-center justify-between gap-2 text-[#6B5A49]">
                  <span className="font-semibold text-[#3C2F26]">Primeiro a descobrir</span>
                  <span>{statue.firstDiscovererName ?? 'Desconhecido'}</span>
                </div>

                {discoveredVillages.length > 0 ? (
                  <div className="space-y-1">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#786655]">
                      Vilas que veneram esta estátua
                    </div>
                    {discoveredVillages.map((entry) => (
                      <div
                        key={entry.villageId}
                        className="flex items-center justify-between gap-2 rounded-md border border-[#E4D7BE] bg-[#F7EFE0] px-2 py-1"
                      >
                        <span className="truncate font-semibold text-[#2D241E]">
                          {entry.villageName}
                        </span>
                        {entry.prophetId && entry.prophetName ? (
                          <button
                            type="button"
                            onClick={() => onSelectAgent(entry.prophetId!)}
                            className="shrink-0 rounded border border-[#D4B36A] bg-[#FBF1D6] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#7A5114] hover:bg-[#F5E4B8] cursor-pointer"
                          >
                            Profeta: {entry.prophetName}
                          </button>
                        ) : entry.silenceDaysRemaining > 0 ? (
                          <span className="shrink-0 text-[10.5px] font-medium text-[#8C5B24]">
                            Silêncio sagrado ({entry.silenceDaysRemaining}d)
                          </span>
                        ) : (
                          <span className="shrink-0 text-[10.5px] text-[#7A6856]">
                            Santuário descoberto
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[#7A6856]">Nenhuma vila alcançou este santuário ainda.</p>
                )}
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onFocusStructure(statue.x, statue.y);
                }}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#D4C3A3] bg-[#F1E8D5] px-3 py-2 text-xs font-semibold text-[#2D241E] transition-colors hover:bg-[#E7DBC0] cursor-pointer"
              >
                <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Centralizar na Estátua</span>
              </button>
            </div>
          );
        })()
      ) : null}

      {inspectingItem && (
        <ItemPopover item={inspectingItem} onClose={() => setInspectingItem(null)} />
      )}
      {inspectingClan && world && (
        <ClanSheet
          clan={inspectingClan}
          world={world}
          onClose={() => setInspectingClan(null)}
          onSelectAgent={onSelectAgent}
          onSelectStructure={onSelectStructure}
          onCenterPos={onFocusStructure}
          onOpenGeopolitics={onOpenGeopolitics}
        />
      )}
    </aside>
  );
}
