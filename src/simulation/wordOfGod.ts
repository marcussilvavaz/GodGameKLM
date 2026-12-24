import type {
  CouncilRulingFocus,
  HealthConditionKind,
  LostGodAspect,
  Season,
  Village,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import { createRng, isPointInWater } from './mapGenerator';
import {
  castMapControlledStorm,
  castMapFertileRain,
  summonDivineCreature,
  summonDivineWeather,
  type SummonCreatureId,
  type SummonWeatherId,
} from './divinePowers';
import {
  areVillagesAtWar,
  dispatchWarRaidNow,
  forceDiplomaticState,
  triggerSacredLandIncident,
} from './diplomacy';
import {
  LOST_GOD_STATUE_CATALOG,
  damageOrDestroyFaithShrine,
  ensureLostGodStatuesInWorld,
  getVillageFaithShrine,
  getVillageLivingProphet,
  overrideVillagePrimaryFaith,
  replaceOrConsecrateProphet,
  startFaithShrineConstruction,
} from './lostGod';
import {
  MAX_COUNCIL_FAITH_TENSION,
  overthrowVillageCouncil,
  triggerImmediateCouncilClash,
} from './council';
import {
  igniteClanBloodFeud,
  tryDesecrateStatue,
  tryPurifyStatueByProphet,
} from './warfareEthics';
import {
  triggerBloodMoonEvent,
  triggerBountifulSeasonEvent,
  triggerCropBlightEvent,
  triggerWinterFeverOutbreakEvent,
} from './worldEvents';
import { startGoblinRaid } from './goblins';
import { MAX_BANDIT_CAMPS, foundBanditCamp, getActiveBanditCamps } from './bandits';
import { ensureVillageMaterials } from './inventory';
import { reviveOrHealAgent } from './combat';
import { addMoodMemory } from './mood';
import { getActiveClans } from './clans';

export const WORD_OF_GOD_MAX_TEXT_LENGTH = 220;
export const WORD_OF_GOD_MAX_ACTIONS = 4;
export const WORD_OF_GOD_SIMPLE_COST = 20;
export const WORD_OF_GOD_MAJOR_COST = 35;
export const WORD_OF_GOD_MULTI_COST = 45;

const SEASON_ORDER: readonly Season[] = ['Primavera', 'Verão', 'Outono', 'Inverno'];

export const SIMPLE_WORD_OF_GOD_ACTIONS = new Set<WordOfGodActionType>([
  'set_weather',
  'adjust_village_resources',
  'heal_or_afflict_village',
  'adjust_faith_tension',
  'trigger_sacred_land',
  'purify_statue',
]);

export const MAJOR_WORD_OF_GOD_ACTIONS = new Set<WordOfGodActionType>([
  'force_war',
  'force_holy_war',
  'force_peace',
  'force_alliance',
  'dispatch_war_raid',
  'desecrate_statue',
  'consecrate_or_replace_prophet',
  'override_primary_faith',
  'build_or_complete_shrine',
  'damage_or_destroy_shrine',
  'trigger_council_clash',
  'overthrow_council',
  'ignite_blood_feud',
  'set_season',
  'trigger_world_event',
  'summon_creature',
  'trigger_goblin_raid',
  'spawn_bandit_camp',
]);

const MILESTONE_WORD_OF_GOD_ACTIONS = new Set<WordOfGodActionType>([
  'force_war',
  'force_holy_war',
  'force_peace',
  'override_primary_faith',
  'consecrate_or_replace_prophet',
  'set_season',
]);

export type WordOfGodActionType =
  | 'set_weather'
  | 'adjust_village_resources'
  | 'heal_or_afflict_village'
  | 'adjust_faith_tension'
  | 'trigger_sacred_land'
  | 'purify_statue'
  | 'force_war'
  | 'force_holy_war'
  | 'force_peace'
  | 'force_alliance'
  | 'dispatch_war_raid'
  | 'desecrate_statue'
  | 'consecrate_or_replace_prophet'
  | 'override_primary_faith'
  | 'build_or_complete_shrine'
  | 'damage_or_destroy_shrine'
  | 'trigger_council_clash'
  | 'overthrow_council'
  | 'ignite_blood_feud'
  | 'set_season'
  | 'trigger_world_event'
  | 'summon_creature'
  | 'trigger_goblin_raid'
  | 'spawn_bandit_camp';

export type WordOfGodWeatherKind =
  | 'clear'
  | 'fertile_rain'
  | 'controlled_storm'
  | SummonWeatherId;

export type WordOfGodEventKind =
  | 'bountiful_season'
  | 'crop_blight'
  | 'winter_fever_outbreak'
  | 'blood_moon';

export interface WordOfGodAction {
  type: WordOfGodActionType;
  villageId?: string;
  targetVillageId?: string;
  aspect?: LostGodAspect;
  agentId?: string;
  clanAId?: string;
  clanBId?: string;
  weather?: WordOfGodWeatherKind;
  season?: Season;
  eventKind?: WordOfGodEventKind;
  species?: SummonCreatureId;
  mode?: 'heal' | 'afflict' | 'damage' | 'destroy';
  conditionKind?: HealthConditionKind;
  allianceKind?: 'trade_pact' | 'defensive_alliance';
  requestedFocus?: CouncilRulingFocus;
  completeImmediately?: boolean;
  reelect?: boolean;
  truceDays?: number;
  foodDelta?: number;
  woodDelta?: number;
  ironOreDelta?: number;
  faithTensionDelta?: number;
}

export interface WordOfGodPlan {
  actions: WordOfGodAction[];
  unsupportedRequests?: string[];
  narrativeTone?: string;
}

export interface WordOfGodSnapshot {
  time: { year: number; day: number; season: Season };
  villages: Array<{
    id: string;
    name: string;
    race: string;
    pop: number;
    faith?: LostGodAspect;
    hasProphet: boolean;
    hasShrine: boolean;
    focus: CouncilRulingFocus;
    food: number;
    wood: number;
    ironOre: number;
  }>;
  relations: Array<{
    a: string;
    b: string;
    state: string;
    trust: number;
    holyWar?: boolean;
    inTruce?: boolean;
  }>;
  clans: Array<{ id: string; name: string; villageId?: string }>;
  activeEvent?: string | null;
  activeWeather?: string | null;
}

export interface WordOfGodExecutionResult {
  ok: boolean;
  faithCost: number;
  remainingFaith: number;
  manifested: string[];
  rejected: string[];
  unsupported: string[];
  isMilestone: boolean;
  blockedReason?: 'duplicate_request' | 'insufficient_faith' | 'invalid_plan' | 'no_valid_actions';
}

export type WordOfGodEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget,
  options?: { isMilestone?: boolean }
) => void;

export const WORD_OF_GOD_QUICK_CHIPS: ReadonlyArray<{ label: string; text: string }> = [
  { label: 'Chuva Fértil', text: 'Façam cair chuva fértil sobre o vale' },
  { label: 'Lua de Sangue', text: 'Despertem a Lua de Sangue nesta noite' },
  { label: 'Inverno Súbito', text: 'Tragam o Inverno sobre o vale agora' },
  { label: 'Estação Farta', text: 'Abençoem o vale com uma estação farta' },
  { label: 'Invocar Dragão', text: 'Invoquem um dragão sobre o reino' },
  { label: 'Curar Vila', text: 'Curem os feridos e doentes da vila' },
];

const VALID_CREATURES = new Set<SummonCreatureId>([
  'wolf',
  'boar',
  'skeleton',
  'zombie',
  'troll',
  'king_slime',
  'alpha_wolf',
  'spider_matriarch',
  'skeleton_knight',
  'golem',
  'dragon',
  'lich',
]);

const VALID_WEATHERS = new Set<WordOfGodWeatherKind>([
  'clear',
  'fertile_rain',
  'controlled_storm',
  'severe_storm',
  'passing_hurricane',
  'heatwave_drought',
]);

const VALID_EVENTS = new Set<WordOfGodEventKind>([
  'bountiful_season',
  'crop_blight',
  'winter_fever_outbreak',
  'blood_moon',
]);

const VALID_ASPECTS = new Set<LostGodAspect>(['light', 'flame', 'nature', 'shadow']);
const VALID_SEASONS = new Set<Season>(SEASON_ORDER);
const VALID_CONDITIONS = new Set<HealthConditionKind>(['winter_fever', 'swamp_rot', 'wound_severe']);
const VALID_FOCUSES = new Set<CouncilRulingFocus>(['expansion', 'defense', 'trade', 'balanced']);

const processedRequestNonces = new WeakMap<WorldState, Set<string>>();
const MAX_PROCESSED_NONCES = 40;

function markAndCheckNonce(world: WorldState, requestId?: string): boolean {
  if (!requestId) return true;
  const normalized = requestId.trim().slice(0, 80);
  if (!normalized) return true;
  let set = processedRequestNonces.get(world);
  if (!set) {
    set = new Set<string>();
    processedRequestNonces.set(world, set);
  }
  if (set.has(normalized)) return false;
  set.add(normalized);
  if (set.size > MAX_PROCESSED_NONCES) {
    const oldest = set.values().next().value;
    if (oldest) set.delete(oldest);
  }
  return true;
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function clampFiniteInt(val: unknown, min: number, max: number): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function sanitizeShortString(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== 'string') return undefined;
  const cleaned = val.replace(/\s+/g, ' ').trim().slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : undefined;
}

/**
 * Calcula o custo único de Fé apenas sobre as ações realmente aplicáveis pós-validação.
 */
export function computeWordOfGodFaithCost(
  validActions: ReadonlyArray<WordOfGodAction>,
  freeFaithMode?: boolean
): number {
  if (freeFaithMode || validActions.length === 0) return 0;
  if (validActions.length >= 2) return WORD_OF_GOD_MULTI_COST;
  return SIMPLE_WORD_OF_GOD_ACTIONS.has(validActions[0].type)
    ? WORD_OF_GOD_SIMPLE_COST
    : WORD_OF_GOD_MAJOR_COST;
}

/**
 * Passo 1 de validação estrita: aceita apenas o schema JSON fechado (`1..4` ações).
 */
export function sanitizeWordOfGodPlan(raw: unknown): {
  plan: WordOfGodPlan | null;
  rejected: string[];
} {
  const rejected: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { plan: null, rejected: ['Plano de decreto inválido.'] };
  }
  const rec = raw as Record<string, unknown>;
  const rawActions = Array.isArray(rec.actions) ? rec.actions : [];
  const actions: WordOfGodAction[] = [];

  for (let i = 0; i < rawActions.length && actions.length < WORD_OF_GOD_MAX_ACTIONS; i++) {
    const item = rawActions[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      rejected.push(`Ação ${i + 1} ignorada (formato inválido).`);
      continue;
    }
    const a = item as Record<string, unknown>;
    const rawType = typeof a.type === 'string' ? a.type : '';
    if (
      !SIMPLE_WORD_OF_GOD_ACTIONS.has(rawType as WordOfGodActionType) &&
      !MAJOR_WORD_OF_GOD_ACTIONS.has(rawType as WordOfGodActionType)
    ) {
      rejected.push(`Ação desconhecida "${rawType.slice(0, 32) || '?'}" não existe neste mundo.`);
      continue;
    }
    const type = rawType as WordOfGodActionType;
    const action: WordOfGodAction = { type };

    const villageId = sanitizeShortString(a.villageId, 48);
    if (villageId) action.villageId = villageId;
    const targetVillageId = sanitizeShortString(a.targetVillageId, 48);
    if (targetVillageId) action.targetVillageId = targetVillageId;
    const agentId = sanitizeShortString(a.agentId, 48);
    if (agentId) action.agentId = agentId;
    const clanAId = sanitizeShortString(a.clanAId, 48);
    if (clanAId) action.clanAId = clanAId;
    const clanBId = sanitizeShortString(a.clanBId, 48);
    if (clanBId) action.clanBId = clanBId;

    if (typeof a.aspect === 'string' && VALID_ASPECTS.has(a.aspect as LostGodAspect)) {
      action.aspect = a.aspect as LostGodAspect;
    }
    if (typeof a.weather === 'string' && VALID_WEATHERS.has(a.weather as WordOfGodWeatherKind)) {
      action.weather = a.weather as WordOfGodWeatherKind;
    }
    if (typeof a.season === 'string' && VALID_SEASONS.has(a.season as Season)) {
      action.season = a.season as Season;
    }
    if (typeof a.eventKind === 'string' && VALID_EVENTS.has(a.eventKind as WordOfGodEventKind)) {
      action.eventKind = a.eventKind as WordOfGodEventKind;
    }
    if (typeof a.species === 'string' && VALID_CREATURES.has(a.species as SummonCreatureId)) {
      action.species = a.species as SummonCreatureId;
    }
    if (a.mode === 'heal' || a.mode === 'afflict' || a.mode === 'damage' || a.mode === 'destroy') {
      action.mode = a.mode;
    }
    if (
      typeof a.conditionKind === 'string' &&
      VALID_CONDITIONS.has(a.conditionKind as HealthConditionKind)
    ) {
      action.conditionKind = a.conditionKind as HealthConditionKind;
    }
    if (a.allianceKind === 'trade_pact' || a.allianceKind === 'defensive_alliance') {
      action.allianceKind = a.allianceKind;
    }
    if (
      typeof a.requestedFocus === 'string' &&
      VALID_FOCUSES.has(a.requestedFocus as CouncilRulingFocus)
    ) {
      action.requestedFocus = a.requestedFocus as CouncilRulingFocus;
    }
    if (typeof a.completeImmediately === 'boolean') {
      action.completeImmediately = a.completeImmediately;
    }
    if (typeof a.reelect === 'boolean') {
      action.reelect = a.reelect;
    }
    const truceDays = clampFiniteInt(a.truceDays, 0, 30);
    if (truceDays !== undefined) action.truceDays = truceDays;
    const foodDelta = clampFiniteInt(a.foodDelta, -500, 500);
    if (foodDelta !== undefined) action.foodDelta = foodDelta;
    const woodDelta = clampFiniteInt(a.woodDelta, -500, 500);
    if (woodDelta !== undefined) action.woodDelta = woodDelta;
    const ironOreDelta = clampFiniteInt(a.ironOreDelta, -200, 200);
    if (ironOreDelta !== undefined) action.ironOreDelta = ironOreDelta;
    const faithTensionDelta = clampFiniteInt(a.faithTensionDelta, -3, 3);
    if (faithTensionDelta !== undefined) action.faithTensionDelta = faithTensionDelta;

    actions.push(action);
  }

  if (rawActions.length > WORD_OF_GOD_MAX_ACTIONS) {
    rejected.push(`Apenas até ${WORD_OF_GOD_MAX_ACTIONS} ações podem ser aplicadas por decreto.`);
  }

  const unsupportedRequests = Array.isArray(rec.unsupportedRequests)
    ? rec.unsupportedRequests
        .map((u) => sanitizeShortString(u, 90))
        .filter((u): u is string => Boolean(u))
        .slice(0, 4)
    : [];

  const narrativeTone = sanitizeShortString(rec.narrativeTone, 60);

  return {
    plan: {
      actions,
      ...(unsupportedRequests.length > 0 ? { unsupportedRequests } : {}),
      ...(narrativeTone ? { narrativeTone } : {}),
    },
    rejected,
  };
}

/**
 * Snapshot compacto (<= 3 KB) enviado ao tradutor IA sem arrays de agentes/estruturas/eventos.
 */
export function buildWordOfGodSnapshot(world: WorldState): WordOfGodSnapshot {
  const villages = (world.villages ?? []).slice(0, 5).map((v) => ({
    id: v.id,
    name: v.name.slice(0, 28),
    race: v.race ?? 'human',
    pop: world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === v.id).length,
    ...(v.primaryFaith ? { faith: v.primaryFaith } : {}),
    hasProphet: Boolean(getVillageLivingProphet(world, v.id)),
    hasShrine: Boolean(getVillageFaithShrine(world, v.id, true)),
    focus: v.council?.rulingFocus ?? 'balanced',
    food: Math.round(v.food),
    wood: Math.round(v.wood),
    ironOre: Math.round(v.materials?.ironOre ?? 0),
  }));

  const relations = Object.values(world.diplomacy ?? {})
    .slice(0, 10)
    .map((r) => ({
      a: r.villageAId,
      b: r.villageBId,
      state: r.state,
      trust: Math.round(r.trust),
      ...(r.holyWar ? { holyWar: true } : {}),
      ...(world.time.totalDays < r.truceUntilDay ? { inTruce: true } : {}),
    }));

  const clans = getActiveClans(world)
    .slice(0, 12)
    .map((c) => ({
      id: c.id,
      name: c.name.slice(0, 24),
      ...(c.villageId ? { villageId: c.villageId } : {}),
    }));

  return {
    time: {
      year: world.time.year,
      day: world.time.totalDays,
      season: world.time.season,
    },
    villages,
    relations,
    clans,
    activeEvent: world.activeWorldEvent?.kind ?? null,
    activeWeather: world.naturalWeather?.kind ?? world.divineWeather?.kind ?? null,
  };
}

type VillageLookupResult =
  | { status: 'ok'; village: Village }
  | { status: 'missing'; reason: string }
  | { status: 'ambiguous'; reason: string };

function resolveVillageRef(world: WorldState, ref?: string, allowDefaultSingle = false): VillageLookupResult {
  const villages = world.villages ?? [];
  if (villages.length === 0) {
    return { status: 'missing', reason: 'Não há vilas ativas neste mundo.' };
  }
  if (!ref) {
    if (allowDefaultSingle && villages.length === 1) {
      return { status: 'ok', village: villages[0] };
    }
    return allowDefaultSingle
      ? { status: 'ambiguous', reason: 'Há múltiplas vilas — especifique o alvo.' }
      : { status: 'missing', reason: 'Vila-alvo não informada.' };
  }
  const byId = villages.find((v) => v.id === ref);
  if (byId) return { status: 'ok', village: byId };

  const norm = normalizeText(ref);
  const exact = villages.filter((v) => normalizeText(v.name) === norm);
  if (exact.length === 1) return { status: 'ok', village: exact[0] };
  if (exact.length > 1) {
    return { status: 'ambiguous', reason: `Nome de vila ambíguo: "${ref}".` };
  }
  const partial = villages.filter((v) => normalizeText(v.name).includes(norm) && norm.length >= 3);
  if (partial.length === 1) return { status: 'ok', village: partial[0] };
  if (partial.length > 1) {
    return { status: 'ambiguous', reason: `Referência ambígua para vila: "${ref}".` };
  }
  return { status: 'missing', reason: `Vila "${ref}" não existe neste mundo.` };
}

function findSafeSpawnPointNear(world: WorldState, anchor: Village, salt: number): { x: number; y: number } {
  const rng = createRng((world.seed ^ Math.imul(world.time.totalDays + 17 + salt, 0x9e3779b9)) >>> 0);
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2 + rng() * 0.25;
    const dist = 230 + (i % 3) * 65;
    const x = Math.max(120, Math.min(world.map.width - 120, Math.round(anchor.centerX + Math.cos(angle) * dist)));
    const y = Math.max(220, Math.min(world.map.height - 120, Math.round(anchor.centerY + Math.sin(angle) * dist)));
    if (!isPointInWater(x, y, world.map, 24)) return { x, y };
  }
  return { x: anchor.centerX + 80, y: anchor.centerY };
}

interface PreparedWordOfGodAction {
  action: WordOfGodAction;
  run: () => { ok: boolean; message: string; target?: WorldEventTarget };
}

function prepareActionAgainstWorld(
  world: WorldState,
  action: WordOfGodAction,
  salt: number
): { ok: true; prepared: PreparedWordOfGodAction } | { ok: false; reason: string } {
  const subRng = createRng((world.seed ^ Math.imul(world.nextId + 71 + salt, 0x85ebca6b)) >>> 0);

  switch (action.type) {
    case 'set_weather': {
      if (!action.weather) return { ok: false, reason: 'Clima inválido ou não especificado.' };
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const anchor = world.villages[0];
            const pos = anchor ? { x: anchor.centerX, y: anchor.centerY } : { x: world.map.width * 0.5, y: world.map.height * 0.5 };
            if (action.weather === 'clear') {
              world.naturalWeather = null;
              world.divineWeather = null;
              return { ok: true, message: 'Céu limpo restaurado sobre o vale.', target: pos };
            }
            if (action.weather === 'fertile_rain') {
              const r = castMapFertileRain(world, pos.x, pos.y);
              return { ok: r.ok, message: r.message, target: pos };
            }
            if (action.weather === 'controlled_storm') {
              const r = castMapControlledStorm(world, pos.x, pos.y, subRng);
              return { ok: r.ok, message: r.message, target: pos };
            }
            const weather = action.weather!;
            const r = summonDivineWeather(world, weather, true, undefined, {
              skipFaithCost: true,
              ignoreCooldown: true,
            });
            return { ok: r.ok, message: r.message, target: pos };
          },
        },
      };
    }

    case 'adjust_village_resources': {
      const target = resolveVillageRef(world, action.villageId, true);
      if (target.status !== 'ok') return { ok: false, reason: target.reason };
      if (
        action.foodDelta === undefined &&
        action.woodDelta === undefined &&
        action.ironOreDelta === undefined
      ) {
        return { ok: false, reason: 'Nenhum recurso (comida, madeira ou ferro) informado.' };
      }
      const v = target.village;
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const parts: string[] = [];
            if (action.foodDelta !== undefined && action.foodDelta !== 0) {
              v.food = Math.max(0, Math.round(v.food + action.foodDelta));
              parts.push(`${action.foodDelta > 0 ? '+' : ''}${action.foodDelta} comida`);
            }
            if (action.woodDelta !== undefined && action.woodDelta !== 0) {
              v.wood = Math.max(0, Math.round(v.wood + action.woodDelta));
              parts.push(`${action.woodDelta > 0 ? '+' : ''}${action.woodDelta} madeira`);
            }
            if (action.ironOreDelta !== undefined && action.ironOreDelta !== 0) {
              const mats = ensureVillageMaterials(v);
              mats.ironOre = Math.max(0, Math.round((mats.ironOre ?? 0) + action.ironOreDelta));
              parts.push(`${action.ironOreDelta > 0 ? '+' : ''}${action.ironOreDelta} minério de ferro`);
            }
            return {
              ok: true,
              message: `Estoques de ${v.name} ajustados (${parts.join(', ')}).`,
              target: { x: v.centerX, y: v.centerY },
            };
          },
        },
      };
    }

    case 'heal_or_afflict_village': {
      const target = resolveVillageRef(world, action.villageId, true);
      if (target.status !== 'ok') return { ok: false, reason: target.reason };
      const mode = action.mode === 'afflict' ? 'afflict' : 'heal';
      const v = target.village;
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const residents = world.agents.filter(
              (a) => a.alive && a.species === 'human' && a.villageId === v.id && !a.inDungeonId
            );
            if (mode === 'heal') {
              let healed = 0;
              for (const ag of residents) {
                if (ag.unconscious || ag.condition || ag.hp < ag.maxHp || ag.needs.health < 100) {
                  reviveOrHealAgent(ag, Math.max(1, ag.maxHp - ag.hp));
                  ag.condition = undefined;
                  ag.needs.health = 100;
                  ag.needs.energy = Math.min(100, Math.max(ag.needs.energy, 75));
                  healed++;
                }
              }
              return {
                ok: true,
                message: `Bênção de cura sobre ${v.name} (${healed} morador(es) restaurados).`,
                target: { x: v.centerX, y: v.centerY },
              };
            }
            const cond = action.conditionKind ?? 'winter_fever';
            const victims = residents.filter((a) => a.lifeStage !== 'child' && !a.condition).slice(0, 3);
            for (const ag of victims) {
              ag.condition = { kind: cond, severity: 50, daysLeft: 3 };
              addMoodMemory(ag, 'injured', world.time.totalDays, {
                label: 'Aflição divina',
                delta: -10,
                durationDays: 3,
              });
            }
            return {
              ok: victims.length > 0,
              message:
                victims.length > 0
                  ? `${victims.length} adulto(s) de ${v.name} foram afligidos por ${cond}.`
                  : `Nenhum adulto saudável disponível em ${v.name} para afligir.`,
              target: { x: v.centerX, y: v.centerY },
            };
          },
        },
      };
    }

    case 'adjust_faith_tension': {
      const target = resolveVillageRef(world, action.villageId, true);
      if (target.status !== 'ok') return { ok: false, reason: target.reason };
      const delta = action.faithTensionDelta ?? 1;
      const v = target.village;
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            if (!v.council) {
              return { ok: false, message: `${v.name} ainda não possui Conselho formado.` };
            }
            const next = Math.max(
              0,
              Math.min(MAX_COUNCIL_FAITH_TENSION, (v.council.faithTension ?? 0) + delta)
            );
            v.council.faithTension = next;
            return {
              ok: true,
              message: `Tensão de fé em ${v.name} ajustada para ${next}/${MAX_COUNCIL_FAITH_TENSION}.`,
              target: { x: v.centerX, y: v.centerY },
            };
          },
        },
      };
    }

    case 'trigger_sacred_land': {
      const owner = resolveVillageRef(world, action.villageId);
      const occupier = resolveVillageRef(world, action.targetVillageId);
      if (owner.status !== 'ok') return { ok: false, reason: owner.reason };
      if (occupier.status !== 'ok') return { ok: false, reason: occupier.reason };
      if (owner.village.id === occupier.village.id) {
        return { ok: false, reason: 'Terra Santa exige dois reinos distintos.' };
      }
      if (!owner.village.primaryFaith) {
        return { ok: false, reason: `${owner.village.name} não possui fé ancorada.` };
      }
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const r = triggerSacredLandIncident(world, owner.village.id, occupier.village.id);
            return {
              ok: r.ok,
              message: r.message,
              target: { x: owner.village.centerX, y: owner.village.centerY },
            };
          },
        },
      };
    }

    case 'purify_statue': {
      ensureLostGodStatuesInWorld(world);
      const targetStatue = (world.lostGodStatues ?? []).find(
        (s) => s.desecratedByVillageId && (!action.aspect || s.aspect === action.aspect)
      );
      if (!targetStatue) {
        return { ok: false, reason: 'Não há estátua profanada correspondente para purificar.' };
      }
      const v = action.villageId ? resolveVillageRef(world, action.villageId, true) : null;
      const prophet =
        v?.status === 'ok'
          ? getVillageLivingProphet(world, v.village.id)
          : world.agents.find((a) => a.alive && a.species === 'human' && Boolean(a.prophet));
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            if (prophet && tryPurifyStatueByProphet(world, targetStatue, prophet)) {
              return {
                ok: true,
                message: `${targetStatue.name} purificada por ${prophet.name}.`,
                target: { x: targetStatue.x, y: targetStatue.y },
              };
            }
            delete targetStatue.desecratedByVillageId;
            delete targetStatue.desecratedDay;
            delete targetStatue.desecratedUntilDay;
            return {
              ok: true,
              message: `As marcas profanas de ${targetStatue.name} foram dissipadas.`,
              target: { x: targetStatue.x, y: targetStatue.y },
            };
          },
        },
      };
    }

    case 'force_war':
    case 'force_holy_war':
    case 'force_peace':
    case 'force_alliance': {
      const aRes = resolveVillageRef(world, action.villageId);
      const bRes = resolveVillageRef(world, action.targetVillageId);
      if (aRes.status !== 'ok') return { ok: false, reason: aRes.reason };
      if (bRes.status !== 'ok') return { ok: false, reason: bRes.reason };
      if (aRes.village.id === bRes.village.id) {
        return { ok: false, reason: 'Ação diplomática exige dois reinos distintos.' };
      }
      const vA = aRes.village;
      const vB = bRes.village;
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            if (action.type === 'force_war') {
              const r = forceDiplomaticState(world, vA.id, vB.id, 'war');
              return { ok: r.ok, message: r.message, target: { x: (vA.centerX + vB.centerX) * 0.5, y: (vA.centerY + vB.centerY) * 0.5 } };
            }
            if (action.type === 'force_holy_war') {
              const r = forceDiplomaticState(world, vA.id, vB.id, 'war', {
                holyWar: true,
                holyWarReason: 'divine_decree',
                initiatorId: vA.id,
              });
              return { ok: r.ok, message: r.message, target: { x: (vA.centerX + vB.centerX) * 0.5, y: (vA.centerY + vB.centerY) * 0.5 } };
            }
            if (action.type === 'force_peace') {
              const r = forceDiplomaticState(world, vA.id, vB.id, 'neutral', {
                truceDays: action.truceDays ?? 8,
              });
              return { ok: r.ok, message: r.message, target: { x: (vA.centerX + vB.centerX) * 0.5, y: (vA.centerY + vB.centerY) * 0.5 } };
            }
            const r = forceDiplomaticState(
              world,
              vA.id,
              vB.id,
              action.allianceKind ?? 'defensive_alliance'
            );
            return { ok: r.ok, message: r.message, target: { x: (vA.centerX + vB.centerX) * 0.5, y: (vA.centerY + vB.centerY) * 0.5 } };
          },
        },
      };
    }

    case 'dispatch_war_raid': {
      const aRes = resolveVillageRef(world, action.villageId);
      const bRes = resolveVillageRef(world, action.targetVillageId);
      if (aRes.status !== 'ok') return { ok: false, reason: aRes.reason };
      if (bRes.status !== 'ok') return { ok: false, reason: bRes.reason };
      if (aRes.village.id === bRes.village.id) {
        return { ok: false, reason: 'Incursão exige dois reinos distintos.' };
      }
      if (!areVillagesAtWar(world, aRes.village.id, bRes.village.id)) {
        return {
          ok: false,
          reason: `${aRes.village.name} e ${bRes.village.name} não estão em guerra.`,
        };
      }
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const r = dispatchWarRaidNow(world, aRes.village.id, bRes.village.id);
            return {
              ok: r.ok,
              message: r.message,
              target: { x: aRes.village.centerX, y: aRes.village.centerY },
            };
          },
        },
      };
    }

    case 'desecrate_statue': {
      ensureLostGodStatuesInWorld(world);
      const aRes = resolveVillageRef(world, action.villageId, true);
      if (aRes.status !== 'ok') return { ok: false, reason: aRes.reason };
      const statue = (world.lostGodStatues ?? []).find(
        (s) =>
          (!action.aspect || s.aspect === action.aspect) &&
          s.aspect !== aRes.village.primaryFaith &&
          !s.desecratedByVillageId
      );
      if (!statue) {
        return { ok: false, reason: 'Nenhuma estátua elegível para profanação encontrada.' };
      }
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const ok = tryDesecrateStatue(world, statue, aRes.village.id);
            return {
              ok,
              message: ok
                ? `${statue.name} foi profanada por ${aRes.village.name}.`
                : `${aRes.village.name} não pôde profanar ${statue.name} pelas leis sagradas.`,
              target: { x: statue.x, y: statue.y },
            };
          },
        },
      };
    }

    case 'consecrate_or_replace_prophet': {
      const target = resolveVillageRef(world, action.villageId, true);
      if (target.status !== 'ok') return { ok: false, reason: target.reason };
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const r = replaceOrConsecrateProphet(
              world,
              target.village,
              action.aspect,
              action.agentId
            );
            return {
              ok: r.ok,
              message: r.message,
              target: r.prophet ? { agentId: r.prophet.id, x: r.prophet.x, y: r.prophet.y } : { x: target.village.centerX, y: target.village.centerY },
            };
          },
        },
      };
    }

    case 'override_primary_faith': {
      const target = resolveVillageRef(world, action.villageId, true);
      if (target.status !== 'ok') return { ok: false, reason: target.reason };
      if (!action.aspect) return { ok: false, reason: 'Aspecto de fé não informado.' };
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const r = overrideVillagePrimaryFaith(world, target.village, action.aspect!);
            return {
              ok: r.ok,
              message: r.message,
              target: { x: target.village.centerX, y: target.village.centerY },
            };
          },
        },
      };
    }

    case 'build_or_complete_shrine': {
      const target = resolveVillageRef(world, action.villageId, true);
      if (target.status !== 'ok') return { ok: false, reason: target.reason };
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const shrine = startFaithShrineConstruction(world, target.village, subRng, {
              force: true,
              completeImmediately: action.completeImmediately ?? true,
              aspectOverride: action.aspect,
            });
            return shrine
              ? {
                  ok: true,
                  message: `${shrine.name} ${shrine.complete ? 'erguido' : 'iniciado'} em ${target.village.name}.`,
                  target: { x: shrine.x, y: shrine.y },
                }
              : {
                  ok: false,
                  message: `Não foi possível erguer o Santuário em ${target.village.name}.`,
                };
          },
        },
      };
    }

    case 'damage_or_destroy_shrine': {
      const target = resolveVillageRef(world, action.villageId, true);
      if (target.status !== 'ok') return { ok: false, reason: target.reason };
      if (!getVillageFaithShrine(world, target.village.id, false)) {
        return { ok: false, reason: `${target.village.name} não possui Santuário da Fé.` };
      }
      const mode = action.mode === 'damage' ? 'damage' : 'destroy';
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const r = damageOrDestroyFaithShrine(world, target.village, mode);
            return {
              ok: r.ok,
              message: r.message,
              target: { x: target.village.centerX, y: target.village.centerY },
            };
          },
        },
      };
    }

    case 'trigger_council_clash': {
      const target = resolveVillageRef(world, action.villageId, true);
      if (target.status !== 'ok') return { ok: false, reason: target.reason };
      if (!target.village.council?.chiefAgentId) {
        return { ok: false, reason: `${target.village.name} não possui Conselho constituído.` };
      }
      if (!getVillageLivingProphet(world, target.village.id)) {
        return { ok: false, reason: `${target.village.name} não possui Profeta vivo.` };
      }
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const r = triggerImmediateCouncilClash(world, target.village, action.requestedFocus);
            return {
              ok: r.ok,
              message: r.message,
              target: { x: target.village.centerX, y: target.village.centerY },
            };
          },
        },
      };
    }

    case 'overthrow_council': {
      const target = resolveVillageRef(world, action.villageId, true);
      if (target.status !== 'ok') return { ok: false, reason: target.reason };
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const r = overthrowVillageCouncil(world, target.village, Boolean(action.reelect));
            return {
              ok: r.ok,
              message: r.message,
              target: { x: target.village.centerX, y: target.village.centerY },
            };
          },
        },
      };
    }

    case 'ignite_blood_feud': {
      const vRes = action.villageId ? resolveVillageRef(world, action.villageId, true) : null;
      if (vRes && vRes.status !== 'ok') return { ok: false, reason: vRes.reason };
      const scopedClans = getActiveClans(world, vRes?.status === 'ok' ? vRes.village.id : undefined);
      if (scopedClans.length < 2 && !(action.clanAId && action.clanBId)) {
        return { ok: false, reason: 'São necessários dois clãs ativos para acender Rixa de Sangue.' };
      }
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const r = igniteClanBloodFeud(world, {
              villageId: vRes?.status === 'ok' ? vRes.village.id : undefined,
              clanAId: action.clanAId,
              clanBId: action.clanBId,
            });
            return { ok: r.ok, message: r.message };
          },
        },
      };
    }

    case 'set_season': {
      if (!action.season) return { ok: false, reason: 'Estação inválida ou não informada.' };
      const seasonIndex = SEASON_ORDER.indexOf(action.season);
      if (seasonIndex < 0) return { ok: false, reason: 'Estação desconhecida.' };
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            world.time.season = action.season!;
            world.time.seasonIndex = seasonIndex;
            world.time.dayOfSeason = 1;
            const anchor = world.villages[0];
            return {
              ok: true,
              message: `Estação alterada para ${action.season} (Ano ${world.time.year}, dia 1 da estação).`,
              target: anchor ? { x: anchor.centerX, y: anchor.centerY } : undefined,
            };
          },
        },
      };
    }

    case 'trigger_world_event': {
      if (!action.eventKind) return { ok: false, reason: 'Evento mundial inválido.' };
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            if (action.eventKind === 'bountiful_season') {
              const evt = triggerBountifulSeasonEvent(world, subRng);
              return evt
                ? { ok: true, message: 'Estação Farta iniciada sobre o vale.' }
                : { ok: false, message: 'Não há vila viva para iniciar Estação Farta.' };
            }
            if (action.eventKind === 'crop_blight') {
              const evt = triggerCropBlightEvent(world, subRng, undefined, { force: true });
              return evt
                ? { ok: true, message: 'Praga na Lavoura desencadeada sobre o vale.' }
                : { ok: false, message: 'Não foi possível iniciar Praga na Lavoura.' };
            }
            if (action.eventKind === 'winter_fever_outbreak') {
              const evt = triggerWinterFeverOutbreakEvent(world, subRng, undefined, { force: true });
              return evt
                ? { ok: true, message: 'Surto de Febre de Inverno desencadeado.' }
                : { ok: false, message: 'Não foi possível iniciar Surto de Febre de Inverno.' };
            }
            const evt = triggerBloodMoonEvent(world, subRng, undefined, { force: true });
            return evt
              ? { ok: true, message: 'Lua de Sangue erguida nos céus do vale.' }
              : { ok: false, message: 'Não foi possível iniciar Lua de Sangue.' };
          },
        },
      };
    }

    case 'summon_creature': {
      if (!action.species) return { ok: false, reason: 'Criatura não suportada neste mundo.' };
      const anchorRes = action.villageId
        ? resolveVillageRef(world, action.villageId, true)
        : resolveVillageRef(world, undefined, true);
      const anchor =
        anchorRes.status === 'ok' ? anchorRes.village : world.villages[0] ?? null;
      if (!anchor) return { ok: false, reason: 'Nenhuma vila encontrada para ancorar a invocação.' };
      if (action.villageId && anchorRes.status !== 'ok') {
        return { ok: false, reason: anchorRes.reason };
      }
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const spot = findSafeSpawnPointNear(world, anchor, salt);
            const r = summonDivineCreature(
              world,
              action.species!,
              spot.x,
              spot.y,
              true,
              subRng,
              undefined,
              { skipFaithCost: true, ignoreCooldown: true }
            );
            return { ok: r.ok, message: r.message, target: spot };
          },
        },
      };
    }

    case 'trigger_goblin_raid': {
      if (world.activeGoblinRaid) {
        return { ok: false, reason: 'Já existe uma invasão goblin em andamento.' };
      }
      const activeCamp = (world.goblinCamps ?? []).find((c) => c.state === 'active');
      if (!activeCamp) {
        return { ok: false, reason: 'Não há acampamento goblin ativo para lançar invasão.' };
      }
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const raid = startGoblinRaid(world, activeCamp, subRng, undefined, { force: true });
            return raid
              ? {
                  ok: true,
                  message: `Invasão goblin lançada (${raid.raiderIds.length} saqueadores).`,
                  target: { x: activeCamp.centerX, y: activeCamp.centerY },
                }
              : {
                  ok: false,
                  message: 'O acampamento goblin não possui ao menos 2 guerreiros saudáveis.',
                };
          },
        },
      };
    }

    case 'spawn_bandit_camp': {
      if (getActiveBanditCamps(world).length >= MAX_BANDIT_CAMPS) {
        return { ok: false, reason: `Limite de ${MAX_BANDIT_CAMPS} acampamentos de bandidos atingido.` };
      }
      return {
        ok: true,
        prepared: {
          action,
          run: () => {
            const camp = foundBanditCamp(world, subRng);
            return camp
              ? {
                  ok: true,
                  message: `Bando de bandidos acampou em "${camp.name}".`,
                  target: { x: camp.centerX, y: camp.centerY },
                }
              : { ok: false, message: 'Não há terreno seco livre para novo acampamento de bandidos.' };
          },
        },
      };
    }
  }
}

/**
 * Executa um plano da Palavra de Deus com validação em 2 passos, cobrança única de Fé,
 * idempotência por requestId e 1 único evento consolidado na Crônica.
 */
export function executeWordOfGodPlan(
  world: WorldState,
  rawPlan: unknown,
  options?: {
    requestId?: string;
    freeFaithMode?: boolean;
    emitEvent?: WordOfGodEventEmitter;
  }
): WordOfGodExecutionResult {
  const currentFaith = Math.max(0, Math.floor(world.divineFaith ?? 100));
  const freeMode = Boolean(options?.freeFaithMode ?? world.freeFaithMode);

  if (!markAndCheckNonce(world, options?.requestId)) {
    return {
      ok: false,
      faithCost: 0,
      remainingFaith: currentFaith,
      manifested: [],
      rejected: ['Este decreto já foi processado (reenvio bloqueado).'],
      unsupported: [],
      isMilestone: false,
      blockedReason: 'duplicate_request',
    };
  }

  const { plan, rejected: schemaRejected } = sanitizeWordOfGodPlan(rawPlan);
  if (!plan) {
    return {
      ok: false,
      faithCost: 0,
      remainingFaith: currentFaith,
      manifested: [],
      rejected: schemaRejected,
      unsupported: [],
      isMilestone: false,
      blockedReason: 'invalid_plan',
    };
  }

  const unsupported = [...(plan.unsupportedRequests ?? [])];
  const rejected = [...schemaRejected];
  const preparedActions: PreparedWordOfGodAction[] = [];

  for (let i = 0; i < plan.actions.length; i++) {
    const check = prepareActionAgainstWorld(world, plan.actions[i], i + 1);
    if (check.ok) {
      preparedActions.push(check.prepared);
    } else {
      rejected.push(check.reason);
    }
  }

  if (preparedActions.length === 0) {
    return {
      ok: false,
      faithCost: 0,
      remainingFaith: currentFaith,
      manifested: [],
      rejected,
      unsupported,
      isMilestone: false,
      blockedReason: 'no_valid_actions',
    };
  }

  const faithCost = computeWordOfGodFaithCost(
    preparedActions.map((p) => p.action),
    freeMode
  );
  if (!freeMode && currentFaith < faithCost) {
    return {
      ok: false,
      faithCost,
      remainingFaith: currentFaith,
      manifested: [],
      rejected: [
        ...rejected,
        `Fé insuficiente (${currentFaith}/${faithCost} Fé necessária). Nada foi alterado.`,
      ],
      unsupported,
      isMilestone: false,
      blockedReason: 'insufficient_faith',
    };
  }

  // Debita Fé uma única vez antes da execução das ações validadas
  if (!freeMode && faithCost > 0) {
    world.divineFaith = Math.max(0, currentFaith - faithCost);
  }

  const manifested: string[] = [];
  let isMilestone = false;
  let primaryTarget: WorldEventTarget | undefined;

  for (const p of preparedActions) {
    const r = p.run();
    if (r.ok) {
      manifested.push(r.message);
      if (!primaryTarget && r.target) primaryTarget = r.target;
      if (
        MILESTONE_WORD_OF_GOD_ACTIONS.has(p.action.type) ||
        (p.action.type === 'damage_or_destroy_shrine' && p.action.mode !== 'damage') ||
        (p.action.type === 'summon_creature' &&
          (p.action.species === 'dragon' || p.action.species === 'lich' || p.action.species === 'golem'))
      ) {
        isMilestone = true;
      }
    } else {
      rejected.push(r.message);
    }
  }

  // Caso nenhuma ação tenha se concretizado no fim, devolve a Fé debitada
  if (manifested.length === 0) {
    if (!freeMode && faithCost > 0) {
      world.divineFaith = currentFaith;
    }
    return {
      ok: false,
      faithCost: 0,
      remainingFaith: currentFaith,
      manifested,
      rejected,
      unsupported,
      isMilestone: false,
      blockedReason: 'no_valid_actions',
    };
  }

  const summary = `Palavra de Deus: ${manifested.join(' · ')}`.slice(0, 240);
  options?.emitEvent?.('divine', summary, primaryTarget, { isMilestone });

  return {
    ok: true,
    faithCost,
    remainingFaith: Math.round(world.divineFaith ?? 100),
    manifested,
    rejected,
    unsupported,
    isMilestone,
  };
}

function detectAspect(norm: string): LostGodAspect | undefined {
  if (/\b(luz|solar|sol|dourad)\b/.test(norm)) return 'light';
  if (/\b(chama|fogo|brasa|ardente)\b/.test(norm)) return 'flame';
  if (/\b(natureza|bosque|floresta|folha|terra)\b/.test(norm)) return 'nature';
  if (/\b(sombra|treva|noite|escurid)\b/.test(norm)) return 'shadow';
  return undefined;
}

function findMentionedVillages(world: WorldState, normText: string): Village[] {
  const hits: Array<{ v: Village; pos: number }> = [];
  for (const v of world.villages ?? []) {
    const vn = normalizeText(v.name);
    if (vn.length >= 3) {
      const idx = normText.indexOf(vn);
      if (idx >= 0) {
        hits.push({ v, pos: idx });
        continue;
      }
    }
  }
  hits.sort((a, b) => a.pos - b.pos);
  return hits.map((h) => h.v);
}

/**
 * Fallback determinístico offline em PT-BR: segue a mesma regra de não adivinhar alvos ambíguos
 * e reportar explicitamente pedidos que não existem no motor.
 */
export function parseWordOfGodOffline(world: WorldState, rawText: string): WordOfGodPlan {
  const text = rawText.trim().slice(0, WORD_OF_GOD_MAX_TEXT_LENGTH);
  const norm = normalizeText(text);
  const actions: WordOfGodAction[] = [];
  const unsupportedRequests: string[] = [];

  if (!norm) {
    return { actions: [], unsupportedRequests: ['Decreto vazio.'] };
  }

  const mentioned = findMentionedVillages(world, norm);
  const singleVillage =
    mentioned.length === 1
      ? mentioned[0].id
      : world.villages.length === 1
        ? world.villages[0].id
        : undefined;
  const aspect = detectAspect(norm);

  // Pedidos sabidamente inexistentes no motor
  const unsupportedChecks: Array<[RegExp, string]> = [
    [/\bvulcao|vulcoes|erupcao|lava\b/, 'Vulcões e erupções não existem neste mundo.'],
    [/\bterremoto|sismo|tremor\b/, 'Terremotos não existem neste mundo.'],
    [/\btsunami|maremoto|diluvio\b/, 'Tsunamis não existem neste mundo.'],
    [/\bmeteor[oi]s?\s+de\s+ouro|chuva\s+de\s+ouro\b/, 'Chuva de ouro não existe neste mundo.'],
    [/\bnave|alien|ovni|carro|aviao|arma\s+de\s+fogo\b/, 'Tecnologia moderna não existe neste mundo.'],
  ];
  for (const [rx, msg] of unsupportedChecks) {
    if (rx.test(norm)) unsupportedRequests.push(msg);
  }

  // Geopolítica
  if (/\bguerra\s+santa|cruzada|jihad\b/.test(norm)) {
    if (mentioned.length >= 2) {
      actions.push({ type: 'force_holy_war', villageId: mentioned[0].id, targetVillageId: mentioned[1].id });
    } else if (world.villages.length === 2) {
      actions.push({ type: 'force_holy_war', villageId: world.villages[0].id, targetVillageId: world.villages[1].id });
    } else {
      unsupportedRequests.push('Guerra Santa precisa citar dois reinos distintos.');
    }
  } else if (/\bguerra\b/.test(norm)) {
    if (mentioned.length >= 2) {
      actions.push({ type: 'force_war', villageId: mentioned[0].id, targetVillageId: mentioned[1].id });
    } else if (world.villages.length === 2) {
      actions.push({ type: 'force_war', villageId: world.villages[0].id, targetVillageId: world.villages[1].id });
    } else {
      unsupportedRequests.push('Declaração de guerra precisa citar dois reinos distintos.');
    }
  }

  if (/\b(paz|tregua|armisticio)\b/.test(norm)) {
    if (mentioned.length >= 2) {
      actions.push({ type: 'force_peace', villageId: mentioned[0].id, targetVillageId: mentioned[1].id, truceDays: 8 });
    } else if (world.villages.length === 2) {
      actions.push({ type: 'force_peace', villageId: world.villages[0].id, targetVillageId: world.villages[1].id, truceDays: 8 });
    } else {
      unsupportedRequests.push('Paz precisa citar dois reinos distintos.');
    }
  }

  if (/\balianca|pacto\s+comercial\b/.test(norm)) {
    const kind = /pacto\s+comercial/.test(norm) ? 'trade_pact' : 'defensive_alliance';
    if (mentioned.length >= 2) {
      actions.push({ type: 'force_alliance', villageId: mentioned[0].id, targetVillageId: mentioned[1].id, allianceKind: kind });
    } else if (world.villages.length === 2) {
      actions.push({ type: 'force_alliance', villageId: world.villages[0].id, targetVillageId: world.villages[1].id, allianceKind: kind });
    } else {
      unsupportedRequests.push('Aliança precisa citar dois reinos distintos.');
    }
  }

  // Religião & política interna
  if (/\bprofeta|iluminado\b/.test(norm)) {
    actions.push({
      type: 'consecrate_or_replace_prophet',
      ...(singleVillage ? { villageId: singleVillage } : {}),
      ...(aspect ? { aspect } : {}),
    });
  }
  if (/\b(destruir|derrubar|demolir)\s+(o\s+)?(santuario|templo)\b/.test(norm)) {
    actions.push({
      type: 'damage_or_destroy_shrine',
      ...(singleVillage ? { villageId: singleVillage } : {}),
      mode: 'destroy',
    });
  } else if (/\b(erguer|construir|criar)\s+(um\s+)?(santuario|templo)\b/.test(norm)) {
    actions.push({
      type: 'build_or_complete_shrine',
      ...(singleVillage ? { villageId: singleVillage } : {}),
      ...(aspect ? { aspect } : {}),
      completeImmediately: true,
    });
  }
  if (/\b(derrubar|dissolver|renovar)\s+(o\s+)?conselho\b/.test(norm)) {
    actions.push({
      type: 'overthrow_council',
      ...(singleVillage ? { villageId: singleVillage } : {}),
      reelect: /\brenovar\b/.test(norm),
    });
  }
  if (/\brixa\s+de\s+sangue|vendetta|duelo\s+de\s+clas\b/.test(norm)) {
    actions.push({
      type: 'ignite_blood_feud',
      ...(singleVillage ? { villageId: singleVillage } : {}),
    });
  }
  if (/\b(mudar|trocar|alterar)\s+(a\s+)?fe\b/.test(norm) && aspect) {
    actions.push({
      type: 'override_primary_faith',
      ...(singleVillage ? { villageId: singleVillage } : {}),
      aspect,
    });
  }

  // Estações
  if (/\bprimavera\b/.test(norm)) actions.push({ type: 'set_season', season: 'Primavera' });
  else if (/\bverao\b/.test(norm)) actions.push({ type: 'set_season', season: 'Verão' });
  else if (/\boutono\b/.test(norm)) actions.push({ type: 'set_season', season: 'Outono' });
  else if (/\binverno\b/.test(norm)) actions.push({ type: 'set_season', season: 'Inverno' });

  // Eventos globais
  if (/\blua\s+de\s+sangue\b/.test(norm)) actions.push({ type: 'trigger_world_event', eventKind: 'blood_moon' });
  else if (/\bestacao\s+farta|colheita\s+farta|abundancia\b/.test(norm)) {
    actions.push({ type: 'trigger_world_event', eventKind: 'bountiful_season' });
  } else if (/\bpraga\b/.test(norm)) {
    actions.push({ type: 'trigger_world_event', eventKind: 'crop_blight' });
  } else if (/\bfebre\s+de\s+inverno|epidemia\b/.test(norm)) {
    actions.push({ type: 'trigger_world_event', eventKind: 'winter_fever_outbreak' });
  }

  // Clima
  if (/\bchuva\s+fertil|chuva\b/.test(norm)) actions.push({ type: 'set_weather', weather: 'fertile_rain' });
  else if (/\bfuracao\b/.test(norm)) actions.push({ type: 'set_weather', weather: 'passing_hurricane' });
  else if (/\bseca|onda\s+de\s+calor\b/.test(norm)) actions.push({ type: 'set_weather', weather: 'heatwave_drought' });
  else if (/\btempestade\s+severa\b/.test(norm)) actions.push({ type: 'set_weather', weather: 'severe_storm' });
  else if (/\btempestade\b/.test(norm)) actions.push({ type: 'set_weather', weather: 'controlled_storm' });
  else if (/\bceu\s+limpo|parar\s+chuva\b/.test(norm)) actions.push({ type: 'set_weather', weather: 'clear' });

  // Recursos / Cura
  if (/\b(comida|alimento|fome)\b/.test(norm)) {
    const delta = /\b(tirar|drenar|secar|retirar|reduzir|sem)\b/.test(norm) ? -40 : 60;
    actions.push({
      type: 'adjust_village_resources',
      ...(singleVillage ? { villageId: singleVillage } : {}),
      foodDelta: delta,
    });
  } else if (/\b(ferro|minerio)\b/.test(norm)) {
    const delta = /\b(tirar|drenar|retirar|reduzir)\b/.test(norm) ? -10 : 12;
    actions.push({
      type: 'adjust_village_resources',
      ...(singleVillage ? { villageId: singleVillage } : {}),
      ironOreDelta: delta,
    });
  } else if (/\bmadeira\b/.test(norm)) {
    const delta = /\b(tirar|drenar|retirar|reduzir)\b/.test(norm) ? -25 : 40;
    actions.push({
      type: 'adjust_village_resources',
      ...(singleVillage ? { villageId: singleVillage } : {}),
      woodDelta: delta,
    });
  }

  if (/\b(curar|curem|cura|sanar|restaurar)\b/.test(norm)) {
    actions.push({
      type: 'heal_or_afflict_village',
      ...(singleVillage ? { villageId: singleVillage } : {}),
      mode: 'heal',
    });
  } else if (/\b(adoecer|ferir|amaldiçoar|amaldicoar)\b/.test(norm)) {
    actions.push({
      type: 'heal_or_afflict_village',
      ...(singleVillage ? { villageId: singleVillage } : {}),
      mode: 'afflict',
      conditionKind: 'winter_fever',
    });
  }

  // Ameaças e criaturas
  const creatureMap: Array<[RegExp, SummonCreatureId]> = [
    [/\bdragao|dragoes\b/, 'dragon'],
    [/\blich\b/, 'lich'],
    [/\bgolem\b/, 'golem'],
    [/\btroll\b/, 'troll'],
    [/\blobo\s+alfa\b/, 'alpha_wolf'],
    [/\blobo\b/, 'wolf'],
    [/\bjavali\b/, 'boar'],
    [/\bcavaleiro\s+esqueleto\b/, 'skeleton_knight'],
    [/\besqueleto\b/, 'skeleton'],
    [/\bzumbi\b/, 'zombie'],
    [/\brei\s+slime\b/, 'king_slime'],
    [/\baranha\s+matriarca\b/, 'spider_matriarch'],
  ];
  for (const [rx, species] of creatureMap) {
    if (rx.test(norm)) {
      actions.push({
        type: 'summon_creature',
        species,
        ...(singleVillage ? { villageId: singleVillage } : {}),
      });
      break;
    }
  }
  if (/\b(invasao|ataque|raid)\s+(de\s+)?goblin|goblins\b/.test(norm)) {
    actions.push({ type: 'trigger_goblin_raid' });
  }
  if (/\bbando\s+(de\s+)?bandid|bandidos\b/.test(norm)) {
    actions.push({ type: 'spawn_bandit_camp' });
  }

  const deduped = actions.slice(0, WORD_OF_GOD_MAX_ACTIONS);
  if (deduped.length === 0 && unsupportedRequests.length === 0) {
    unsupportedRequests.push('Nenhuma ordem reconhecida offline para o motor atual.');
  }

  return {
    actions: deduped,
    ...(unsupportedRequests.length > 0 ? { unsupportedRequests } : {}),
  };
}

export const LOST_GOD_ASPECT_LABEL_MAP = LOST_GOD_STATUE_CATALOG;
